import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";

/**
 * The `batches` / `user_roles` tables come from supabase/manual/001_roles_and_batch_tracker.sql.
 * The generated `types.ts` doesn't know about them until it is regenerated, so we talk to the
 * client through an untyped handle and describe the rows ourselves below.
 */
const db = supabase as unknown as SupabaseClient;

export type AppRole = "society_admin" | "processing_operator" | "buyer";

export type BatchStatus =
  | "processing"
  | "pending_inspection"
  | "inspected"
  | "approved"
  | "rejected"
  | "in_inventory"
  | "listed"
  | "sold";

export interface Batch {
  batch_id: string;
  waste_types: string[];
  status: BatchStatus;
  started_at: string;
  completed_at: string | null;
  final_weight_kg: number | null;
  avg_temperature: number | null;
  avg_moisture: number | null;
  inspection_result: "pass" | "fail" | null;
  inspection_notes: string | null;
  inspection_snapshot: { temperature?: number; moisture?: number; weight_kg?: number } | null;
  inspected_at: string | null;
  approval_decision: "approved" | "rejected" | null;
  approval_notes: string | null;
  approved_at: string | null;
  inventory_at: string | null;
  listed_at: string | null;
  price_per_kg: number | null;
  sold_at: string | null;
}

export const ROLE_LABEL: Record<AppRole, string> = {
  society_admin: "Society admin",
  processing_operator: "Processing operator",
  buyer: "Buyer",
};

const ROLE_RANK: AppRole[] = ["society_admin", "processing_operator", "buyer"];

/** A user can hold several roles; the app acts on the most privileged one. */
export function highestRole(roles: AppRole[]): AppRole {
  return ROLE_RANK.find((role) => roles.includes(role)) ?? "buyer";
}

export const isStaff = (role: AppRole) =>
  role === "society_admin" || role === "processing_operator";

export const STATUS_LABEL: Record<BatchStatus, string> = {
  processing: "Processing",
  pending_inspection: "Awaiting inspection",
  inspected: "Awaiting approval",
  approved: "Approved",
  rejected: "Rejected",
  in_inventory: "In inventory",
  listed: "Listed",
  sold: "Sold",
};

export type BatchAction =
  "complete" | "inspect" | "approve" | "reject" | "to_inventory" | "list" | "unlist" | "sold";

export const ACTION_LABEL: Record<BatchAction, string> = {
  complete: "Mark processing complete",
  inspect: "Record inspection",
  approve: "Approve",
  reject: "Reject",
  to_inventory: "Move to inventory",
  list: "List on marketplace",
  unlist: "Remove listing",
  sold: "Mark as sold",
};

/** Mirrors the rules enforced in the database functions, so the UI only offers valid steps. */
export function availableActions(
  status: BatchStatus,
  role: AppRole,
  inspectionResult: Batch["inspection_result"],
): BatchAction[] {
  const admin = role === "society_admin";
  const staff = isStaff(role);

  switch (status) {
    case "processing":
      return staff ? ["complete"] : [];
    case "pending_inspection":
      return staff ? ["inspect"] : [];
    case "inspected":
      if (!admin) return [];
      return inspectionResult === "pass" ? ["approve", "reject"] : ["reject"];
    case "approved":
      return admin ? ["to_inventory"] : [];
    case "in_inventory":
      return admin ? ["list"] : [];
    case "listed":
      return admin ? ["sold", "unlist"] : [];
    default:
      return [];
  }
}

/** Who the batch is waiting on, shown when the current user can't act on it. */
export function waitingOn(status: BatchStatus): string | null {
  switch (status) {
    case "processing":
      return "Waiting for the operator to finish processing";
    case "pending_inspection":
      return "Waiting for the operator to inspect the readings";
    case "inspected":
      return "Waiting for the society admin to approve or reject";
    case "approved":
      return "Waiting for the society admin to move it to inventory";
    case "in_inventory":
      return "Waiting for the society admin to list it on the marketplace";
    default:
      return null;
  }
}

export function inspectionApprovalLabel(
  batch: Pick<Batch, "status" | "inspection_result" | "approval_decision">,
) {
  const inspection =
    batch.inspection_result === "pass"
      ? "Inspection passed"
      : batch.inspection_result === "fail"
        ? "Inspection failed"
        : "Not inspected";
  const approval =
    batch.approval_decision === "approved"
      ? "Approved"
      : batch.approval_decision === "rejected"
        ? "Rejected"
        : "Approval pending";
  return { inspection, approval };
}

export function marketplaceLabel(status: BatchStatus): string {
  switch (status) {
    case "in_inventory":
      return "In inventory";
    case "listed":
      return "Listed";
    case "sold":
      return "Sold";
    case "rejected":
      return "Not eligible";
    default:
      return "—";
  }
}

export function normalizeBatchId(value: string) {
  return value.trim().toUpperCase();
}

/* ------------------------------ data access ----------------------------- */

function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

export async function fetchUserRoles(): Promise<AppRole[]> {
  const rows = unwrap(await db.from("user_roles").select("role")) as { role: AppRole }[] | null;
  return (rows ?? []).map((row) => row.role);
}

/** The five most recently completed batches. */
export async function fetchPastBatches(): Promise<Batch[]> {
  const rows = unwrap(
    await db
      .from("batches")
      .select("*")
      .not("completed_at", "is", null)
      .order("completed_at", { ascending: false })
      .limit(5),
  ) as Batch[] | null;
  return rows ?? [];
}

export async function fetchBatch(batchId: string): Promise<Batch | null> {
  const row = unwrap(
    await db.from("batches").select("*").eq("batch_id", normalizeBatchId(batchId)).maybeSingle(),
  ) as Batch | null;
  return row;
}

/** Batches buyers may see: listed and not yet sold (the database enforces this too). */
export async function fetchMarketplaceBatches(): Promise<Batch[]> {
  const rows = unwrap(
    await db
      .from("batches")
      .select("*")
      .eq("status", "listed")
      .order("listed_at", { ascending: false }),
  ) as Batch[] | null;
  return rows ?? [];
}

async function rpc(name: string, args: Record<string, unknown>) {
  unwrap(await db.rpc(name, args));
}

export const batchApi = {
  register: (batchId: string, wasteTypes: string[]) =>
    rpc("register_batch", { p_batch_id: normalizeBatchId(batchId), p_waste_types: wasteTypes }),
  complete: (batchId: string) => rpc("complete_batch", { p_batch_id: batchId }),
  inspect: (batchId: string, result: "pass" | "fail", notes: string) =>
    rpc("submit_inspection", { p_batch_id: batchId, p_result: result, p_notes: notes }),
  decide: (batchId: string, decision: "approved" | "rejected", notes: string) =>
    rpc("decide_batch", { p_batch_id: batchId, p_decision: decision, p_notes: notes }),
  toInventory: (batchId: string) => rpc("move_to_inventory", { p_batch_id: batchId }),
  list: (batchId: string, pricePerKg: number) =>
    rpc("list_on_marketplace", { p_batch_id: batchId, p_price_per_kg: pricePerKg }),
  unlist: (batchId: string) => rpc("unlist_batch", { p_batch_id: batchId }),
  sold: (batchId: string) => rpc("mark_sold", { p_batch_id: batchId }),
};
