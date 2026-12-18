-- =====================================================================
-- CompostIQ: role-based access + batch tracker
-- Run once in Supabase Dashboard -> SQL Editor (project nisxcpjjnvhsjmrtxozs).
-- Safe to re-run: every statement is guarded.
-- Does NOT touch compost_telemetry, so ESP32 / MQTT inserts keep working.
-- =====================================================================

-- ---------- 1. Roles --------------------------------------------------
do $$ begin
  create type public.app_role as enum ('society_admin', 'processing_operator', 'buyer');
exception when duplicate_object then null; end $$;

create table if not exists public.user_roles (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);
alter table public.user_roles enable row level security;

-- Role checks run as SECURITY DEFINER so policies never recurse into user_roles.
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;

create or replace function public.is_staff(_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles
    where user_id = _user_id and role in ('society_admin', 'processing_operator')
  )
$$;

drop policy if exists "read own role or admin reads all" on public.user_roles;
create policy "read own role or admin reads all" on public.user_roles
  for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(), 'society_admin'));

drop policy if exists "admin manages roles" on public.user_roles;
create policy "admin manages roles" on public.user_roles
  for all to authenticated
  using (public.has_role(auth.uid(), 'society_admin'))
  with check (public.has_role(auth.uid(), 'society_admin'));

-- Everyone who signs up starts as a buyer (least privilege). Admin promotes later.
create or replace function public.assign_default_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.user_roles (user_id, role) values (new.id, 'buyer')
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created_assign_role on auth.users;
create trigger on_auth_user_created_assign_role
  after insert on auth.users
  for each row execute function public.assign_default_role();

-- Existing users (if any) also become buyers.
insert into public.user_roles (user_id, role)
select id, 'buyer' from auth.users
on conflict do nothing;

-- ---------- 2. Batches ------------------------------------------------
do $$ begin
  create type public.batch_status as enum (
    'processing', 'pending_inspection', 'inspected',
    'approved', 'rejected', 'in_inventory', 'listed', 'sold'
  );
exception when duplicate_object then null; end $$;

create table if not exists public.batches (
  batch_id            text primary key,
  waste_types         text[] not null default '{}',
  status              public.batch_status not null default 'processing',
  started_at          timestamptz not null default now(),
  completed_at        timestamptz,
  final_weight_kg     numeric,
  avg_temperature     numeric,
  avg_moisture        numeric,
  -- inspection (processing operator)
  inspection_result   text check (inspection_result in ('pass', 'fail')),
  inspection_notes    text,
  inspection_snapshot jsonb,
  inspected_by        uuid references auth.users(id),
  inspected_at        timestamptz,
  -- approval (society admin)
  approval_decision   text check (approval_decision in ('approved', 'rejected')),
  approval_notes      text,
  approved_by         uuid references auth.users(id),
  approved_at         timestamptz,
  -- inventory + marketplace (society admin)
  inventory_at        timestamptz,
  listed_at           timestamptz,
  price_per_kg        numeric check (price_per_kg is null or price_per_kg >= 0),
  sold_at             timestamptz,
  created_by          uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists batches_started_at_idx on public.batches (started_at desc);
create index if not exists batches_status_idx on public.batches (status);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists batches_touch_updated_at on public.batches;
create trigger batches_touch_updated_at before update on public.batches
  for each row execute function public.touch_updated_at();

alter table public.batches enable row level security;

-- Staff see everything. Buyers only see batches that are listed (unsold) on the marketplace.
drop policy if exists "staff read all batches" on public.batches;
create policy "staff read all batches" on public.batches
  for select to authenticated using (public.is_staff(auth.uid()));

drop policy if exists "buyers read listed batches" on public.batches;
create policy "buyers read listed batches" on public.batches
  for select to authenticated
  using (status = 'listed' and public.has_role(auth.uid(), 'buyer'));

-- No INSERT/UPDATE/DELETE policies on purpose: every change goes through the
-- functions below, which enforce who may do what and in which order.

-- ---------- 3. Workflow functions -------------------------------------
create or replace function public._require_staff()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_staff(auth.uid()) then
    raise exception 'Only the society admin or a processing operator can do this' using errcode = '42501';
  end if;
end $$;

create or replace function public._require_admin()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'society_admin') then
    raise exception 'Only the society admin can do this' using errcode = '42501';
  end if;
end $$;

-- Operator/admin: start tracking a new batch.
create or replace function public.register_batch(p_batch_id text, p_waste_types text[] default '{}')
returns public.batches language plpgsql security definer set search_path = public as $$
declare b public.batches;
begin
  perform public._require_staff();
  if p_batch_id is null or btrim(p_batch_id) = '' then
    raise exception 'Batch ID is required';
  end if;
  insert into public.batches (batch_id, waste_types, created_by)
  values (upper(btrim(p_batch_id)), coalesce(p_waste_types, '{}'), auth.uid())
  returning * into b;
  return b;
exception when unique_violation then
  raise exception 'Batch % already exists', upper(btrim(p_batch_id));
end $$;

-- Operator/admin: processing finished -> freeze averages and queue for inspection.
create or replace function public.complete_batch(p_batch_id text)
returns public.batches language plpgsql security definer set search_path = public as $$
declare b public.batches; t record; w numeric;
begin
  perform public._require_staff();
  select avg(temperature) as temp, avg(moisture) as moist into t
    from public.compost_telemetry where batch_id = p_batch_id;
  select weight_g / 1000.0 into w from public.compost_telemetry
    where batch_id = p_batch_id order by received_at desc nulls last limit 1;
  update public.batches set
      status = 'pending_inspection', completed_at = now(),
      avg_temperature = round(t.temp::numeric, 1),
      avg_moisture = round(t.moist::numeric, 1),
      final_weight_kg = round(w, 2)
    where batch_id = p_batch_id and status = 'processing'
    returning * into b;
  if not found then raise exception 'Batch % is not in processing', p_batch_id; end if;
  return b;
end $$;

-- Operator/admin: record the inspection, with a snapshot of the latest sensor reading.
create or replace function public.submit_inspection(p_batch_id text, p_result text, p_notes text default null)
returns public.batches language plpgsql security definer set search_path = public as $$
declare b public.batches; snap jsonb;
begin
  perform public._require_staff();
  if p_result not in ('pass', 'fail') then raise exception 'Result must be pass or fail'; end if;
  select to_jsonb(s) into snap from (
    select temperature, moisture, weight_g / 1000.0 as weight_kg, received_at
    from public.compost_telemetry where batch_id = p_batch_id
    order by received_at desc nulls last limit 1
  ) s;
  update public.batches set
      status = 'inspected', inspection_result = p_result, inspection_notes = nullif(btrim(p_notes), ''),
      inspection_snapshot = snap, inspected_by = auth.uid(), inspected_at = now()
    where batch_id = p_batch_id and status = 'pending_inspection'
    returning * into b;
  if not found then raise exception 'Batch % is not waiting for inspection', p_batch_id; end if;
  return b;
end $$;

-- Admin: approve (only after a passed inspection) or reject.
create or replace function public.decide_batch(p_batch_id text, p_decision text, p_notes text default null)
returns public.batches language plpgsql security definer set search_path = public as $$
declare b public.batches;
begin
  perform public._require_admin();
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected';
  end if;
  update public.batches set
      status = p_decision::public.batch_status, approval_decision = p_decision,
      approval_notes = nullif(btrim(p_notes), ''), approved_by = auth.uid(), approved_at = now()
    where batch_id = p_batch_id and status = 'inspected'
      and (p_decision = 'rejected' or inspection_result = 'pass')
    returning * into b;
  if not found then
    raise exception 'Batch % cannot be % (it must be inspected, and only a passed inspection can be approved)',
      p_batch_id, p_decision;
  end if;
  return b;
end $$;

-- Admin: approved -> inventory.
create or replace function public.move_to_inventory(p_batch_id text)
returns public.batches language plpgsql security definer set search_path = public as $$
declare b public.batches;
begin
  perform public._require_admin();
  update public.batches set status = 'in_inventory', inventory_at = now()
    where batch_id = p_batch_id and status = 'approved' returning * into b;
  if not found then raise exception 'Batch % is not approved', p_batch_id; end if;
  return b;
end $$;

-- Admin: inventory -> marketplace listing (visible to buyers).
create or replace function public.list_on_marketplace(p_batch_id text, p_price_per_kg numeric)
returns public.batches language plpgsql security definer set search_path = public as $$
declare b public.batches;
begin
  perform public._require_admin();
  if p_price_per_kg is null or p_price_per_kg < 0 then raise exception 'Enter a valid price per kg'; end if;
  update public.batches set status = 'listed', listed_at = now(), price_per_kg = p_price_per_kg
    where batch_id = p_batch_id and status = 'in_inventory' returning * into b;
  if not found then raise exception 'Batch % is not in inventory', p_batch_id; end if;
  return b;
end $$;

-- Admin: take a listing back to inventory.
create or replace function public.unlist_batch(p_batch_id text)
returns public.batches language plpgsql security definer set search_path = public as $$
declare b public.batches;
begin
  perform public._require_admin();
  update public.batches set status = 'in_inventory', listed_at = null
    where batch_id = p_batch_id and status = 'listed' returning * into b;
  if not found then raise exception 'Batch % is not listed', p_batch_id; end if;
  return b;
end $$;

-- Admin: record a sale (batch leaves the buyers' unsold view).
create or replace function public.mark_sold(p_batch_id text)
returns public.batches language plpgsql security definer set search_path = public as $$
declare b public.batches;
begin
  perform public._require_admin();
  update public.batches set status = 'sold', sold_at = now()
    where batch_id = p_batch_id and status = 'listed' returning * into b;
  if not found then raise exception 'Batch % is not listed', p_batch_id; end if;
  return b;
end $$;

-- Only signed-in users may call the workflow functions (they check roles themselves).
do $$
declare f text;
begin
  foreach f in array array[
    'register_batch(text,text[])', 'complete_batch(text)', 'submit_inspection(text,text,text)',
    'decide_batch(text,text,text)', 'move_to_inventory(text)', 'list_on_marketplace(text,numeric)',
    'unlist_batch(text)', 'mark_sold(text)', '_require_staff()', '_require_admin()',
    'has_role(uuid,public.app_role)', 'is_staff(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- 4. Backfill from existing telemetry -----------------------
insert into public.batches (batch_id, started_at, status)
select batch_id, min(received_at), 'processing'
from public.compost_telemetry
group by batch_id
on conflict (batch_id) do nothing;

-- ---------- 5. OPTIONAL demo history (delete this block for real data) --
-- Gives the "past five batches" card something to show during the demo.
insert into public.batches
  (batch_id, waste_types, status, started_at, completed_at, final_weight_kg, avg_temperature, avg_moisture,
   inspection_result, inspected_at, approval_decision, approved_at, inventory_at, listed_at, price_per_kg, sold_at)
values
  ('B100', '{kitchen_scraps,dry_leaves}', 'rejected',           now()-interval '70 days', now()-interval '40 days', 18.2, 41.0, 71.5, 'fail', now()-interval '39 days', 'rejected', now()-interval '38 days', null, null, null, null),
  ('B101', '{kitchen_scraps,garden_waste}', 'sold',             now()-interval '60 days', now()-interval '30 days', 24.6, 47.3, 55.2, 'pass', now()-interval '29 days', 'approved', now()-interval '28 days', now()-interval '27 days', now()-interval '26 days', 12, now()-interval '20 days'),
  ('B102', '{dry_leaves,garden_waste}', 'listed',               now()-interval '50 days', now()-interval '24 days', 31.0, 46.1, 54.0, 'pass', now()-interval '23 days', 'approved', now()-interval '22 days', now()-interval '21 days', now()-interval '19 days', 14, null),
  ('B103', '{kitchen_scraps}', 'in_inventory',                  now()-interval '40 days', now()-interval '16 days', 22.4, 48.0, 57.3, 'pass', now()-interval '15 days', 'approved', now()-interval '14 days', now()-interval '13 days', null, null, null),
  ('B104', '{kitchen_scraps,dry_leaves}', 'inspected',          now()-interval '30 days', now()-interval '9 days',  27.8, 45.5, 53.9, 'pass', now()-interval '8 days', null, null, null, null, null, null),
  ('B105', '{garden_waste}', 'pending_inspection',              now()-interval '20 days', now()-interval '2 days',  19.9, 44.2, 56.8, null, null, null, null, null, null, null, null)
on conflict (batch_id) do nothing;

-- ---------- 6. Make yourself the society admin ------------------------
-- 1) Sign up in the app with your email.  2) Run this with YOUR email:
--
--   insert into public.user_roles (user_id, role)
--   select id, 'society_admin' from auth.users where email = 'you@example.com'
--   on conflict do nothing;
--
-- For a processing operator, use 'processing_operator' instead.
-- The app uses the highest role a user has (admin > operator > buyer).
