// src/components/compost-extras.tsx
// Drop-in additions for the CompostIQ dashboard route.
import { useCallback, useEffect, useState } from "react";
import { Apple, Droplets, Leaf, Thermometer, Weight, Brain, type LucideIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { CompostReading } from "@/lib/compost-metrics";

/* ------------------------------------------------------------------ */
/* 1. Sensor health                                                    */
/* ------------------------------------------------------------------ */

export type SensorId = "ds18b20" | "moisture" | "hx711";
export type SensorStatus = "online" | "offline" | "error" | "manual";

export type SensorRow = {
  id: SensorId;
  name: string;
  purpose: string;
  icon: LucideIcon;
  status: SensorStatus;
  lastSeen: number | null;
  error?: string | undefined;
};

const SENSOR_META: Record<SensorId, { name: string; purpose: string; icon: LucideIcon }> = {
  ds18b20: { name: "DS18B20", purpose: "Temperature probe", icon: Thermometer },
  moisture: { name: "Moisture sensor", purpose: "Pile moisture", icon: Droplets },
  hx711: { name: "HX711", purpose: "Load cell", icon: Weight },
};

const STALE_AFTER_MS = 20_000;

/** Detects the values these sensors really output when something is wrong. */
export function checkReading(r: CompostReading): Record<SensorId, string | undefined> {
  const t = r.temperature,
    m = r.moisture,
    w = r.weight;
  return {
    ds18b20: !Number.isFinite(t)
      ? "No temperature value received"
      : t <= -100
        ? "Reads -127 °C — probe disconnected or data wire loose"
        : t === 85
          ? "Reads 85 °C — sensor stuck at power-on default"
          : t < -10 || t > 90
            ? `Reading ${t} °C is outside the plausible range`
            : undefined,
    moisture: !Number.isFinite(m)
      ? "No moisture value received"
      : m < 0 || m > 100
        ? `Reading ${m}% is outside 0–100% — check wiring/calibration`
        : undefined,
    hx711: !Number.isFinite(w)
      ? "No weight value received — check HX711 DT/SCK wiring"
      : w < 0
        ? "Negative weight — re-tare the load cell"
        : undefined,
  };
}

export function useSensorHealth(
  source: "supabase" | "manual" | "esp32" | "mqtt",
  connectionState: "idle" | "connected" | "offline",
) {
  const [snap, setSnap] = useState(() => {
    const t = Date.now();
    return {
      seen: { ds18b20: t, moisture: t, hx711: t } as Record<SensorId, number | null>,
      errors: {} as Record<SensorId, string | undefined>,
    };
  });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  /**
   * Call from recordReading(). A sensor's "last seen" only moves if its value is valid.
   * `deviceErrors` carries faults the device reported itself (for example a disconnected probe).
   */
  const onReading = useCallback(
    (reading: CompostReading, deviceErrors?: Partial<Record<SensorId, string>>) => {
      const errors = { ...checkReading(reading), ...deviceErrors };
      const t = Date.now();
      setSnap((prev) => ({
        errors,
        seen: {
          ds18b20: errors.ds18b20 ? prev.seen.ds18b20 : t,
          moisture: errors.moisture ? prev.seen.moisture : t,
          hx711: errors.hx711 ? prev.seen.hx711 : t,
        },
      }));
    },
    [],
  );

  const sensors: SensorRow[] = (Object.keys(SENSOR_META) as SensorId[]).map((id) => {
    const lastSeen = snap.seen[id];
    const error = snap.errors[id];
    let status: SensorStatus = "online";
    if (source === "manual") status = "manual";
    else if (
      (source === "supabase" || source === "esp32" || source === "mqtt") &&
      connectionState !== "connected"
    )
      status = "offline";
    else if (error) status = "error";
    else if (lastSeen !== null && now - lastSeen > STALE_AFTER_MS) status = "offline";
    return { id, ...SENSOR_META[id], status, lastSeen, error };
  });

  const sensorAlerts = sensors
    .filter((s) => s.status === "error" || (s.status === "offline" && source !== "manual"))
    .map((s) => ({
      title: s.status === "error" ? `${s.name} error` : `${s.name} not transmitting`,
      detail: s.error ?? "No data received recently. Check power and wiring.",
      severity: "warning" as const,
    }));

  return { sensors, sensorAlerts, onReading, now };
}

export function agoLabel(ts: number | null, now: number) {
  if (ts === null) return "Never";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return "Just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

const STATUS_STYLE: Record<SensorStatus, { label: string; dot: string }> = {
  online: { label: "Online", dot: "bg-primary" },
  offline: { label: "Offline", dot: "bg-destructive" },
  error: { label: "Error", dot: "bg-warning" },
  manual: { label: "Manual entry", dot: "bg-soil" },
};

export function SensorHealthCard({ sensors, now }: { sensors: SensorRow[]; now: number }) {
  const bad = sensors.filter((s) => s.status === "offline" || s.status === "error").length;
  const manual = sensors.every((s) => s.status === "manual");
  return (
    <div className="rounded-lg border border-border bg-card p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">Sensor health</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {manual
              ? "Values entered manually"
              : bad === 0
                ? "All sensor channels reporting"
                : `${bad} of ${sensors.length} need attention`}
          </p>
        </div>
        <Badge variant={bad > 0 ? "destructive" : "secondary"}>
          {manual ? "Manual" : bad > 0 ? "Attention" : "Healthy"}
        </Badge>
      </div>
      <ul className="mt-4 divide-y divide-border">
        {sensors.map(({ id, name, purpose, icon: Icon, status, lastSeen, error }) => (
          <li key={id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{name}</p>
                  <p className="text-xs text-muted-foreground">
                    {purpose} ·{" "}
                    {status === "manual" ? "no live data" : `last data ${agoLabel(lastSeen, now)}`}
                  </p>
                </div>
              </div>
              <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                <span className={`size-1.5 rounded-full ${STATUS_STYLE[status].dot}`} />
                {STATUS_STYLE[status].label}
              </span>
            </div>
            {error && status === "error" && (
              <p className="mt-2 pl-11 text-xs text-warning">{error}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Human-readable recommended action                                */
/* ------------------------------------------------------------------ */

// Labels for the model's `recommended_action` classes. Adjust keys to match
// the exact values in compost_maturity_staged.csv.
const ACTION_COPY: Record<string, { title: string; detail: string }> = {
  monitor_curing: {
    title: "Keep monitoring the curing pile",
    detail: "Temperature has dropped and the pile is stabilising. Check again in a few days.",
  },
  monitor: {
    title: "Keep monitoring",
    detail: "Conditions are healthy. No action needed right now.",
  },
  add_water: {
    title: "Add water",
    detail: "Moisture is below the target range. Sprinkle water and mix.",
  },
  turn_pile: {
    title: "Turn the pile",
    detail: "Mixing adds oxygen and evens out heat and moisture.",
  },
  aerate: {
    title: "Improve aeration",
    detail: "Turn or loosen the pile to let heat escape and oxygen in.",
  },
  add_dry_material: {
    title: "Add dry leaves or sawdust",
    detail: "The pile is too wet. Dry carbon material will absorb the excess.",
  },
  ready_for_harvest: {
    title: "Schedule a harvest inspection",
    detail: "Compost looks mature. Check smell, texture and colour before harvesting.",
  },
};

export function describeAction(key: string) {
  return (
    ACTION_COPY[key] ?? {
      title: key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
      detail: "Recommended by the model for the current conditions.",
    }
  );
}

/* ------------------------------------------------------------------ */
/* 3. Waste category indicators                                        */
/* ------------------------------------------------------------------ */

const WASTE_STYLE: Record<string, { label: string; icon: LucideIcon; cls: string }> = {
  kitchen_scraps: {
    label: "Kitchen scraps",
    icon: Apple,
    cls: "bg-soil-soft text-soil-foreground",
  },
  fruit_peels: { label: "Fruit peels", icon: Apple, cls: "bg-soil-soft text-soil-foreground" },
  dry_leaves: { label: "Dry leaves", icon: Leaf, cls: "bg-leaf-soft text-primary" },
};

export function WasteTypeChips({ types }: { types: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {types.map((t) => {
        const s = WASTE_STYLE[t] ?? {
          label: t.replace(/_/g, " "),
          icon: Leaf,
          cls: "bg-muted text-muted-foreground",
        };
        const Icon = s.icon;
        return (
          <span
            key={t}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${s.cls}`}
          >
            <Icon className="size-3" aria-hidden="true" />
            {s.label}
          </span>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 4. Batch dates                                                      */
/* ------------------------------------------------------------------ */

const fmtDate = (d: Date) =>
  d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function batchDates(dayNumber: number, daysToHarvest: number, now = new Date()) {
  const DAY = 86_400_000;
  const created = new Date(now.getTime() - dayNumber * DAY);
  const done = daysToHarvest === 0 ? now : new Date(now.getTime() + daysToHarvest * DAY);
  return {
    created: fmtDate(created),
    completion: daysToHarvest === 0 ? "Ready now" : `~${fmtDate(done)} (estimated)`,
  };
}

/* ------------------------------------------------------------------ */
/* 5. AI explanation panel                                             */
/* ------------------------------------------------------------------ */

type Tone = "good" | "watch" | "bad";
const TONE: Record<Tone, string> = {
  good: "bg-primary",
  watch: "bg-warning",
  bad: "bg-destructive",
};

export function ExplanationPanel({
  stageLabel,
  reading,
  weightLossPct,
  maturity,
  actionKey,
}: {
  stageLabel: string;
  reading: CompostReading;
  weightLossPct: number;
  maturity: number;
  actionKey: string;
}) {
  const t = reading.temperature,
    m = reading.moisture;
  const factors: { label: string; value: string; note: string; tone: Tone }[] = [
    {
      label: "Moisture",
      value: `${m.toFixed(0)}%`,
      note:
        m < 40
          ? "Too dry — slows microbes"
          : m > 65
            ? "Too wet — risks odour"
            : "Inside the 40–65% target",
      tone: m < 40 || m > 65 ? "bad" : "good",
    },
    {
      label: "Temperature",
      value: `${t.toFixed(0)}°C`,
      note:
        t > 65
          ? "Too hot — check aeration"
          : t >= 45
            ? "Hot, microbes very active"
            : t >= 35
              ? "Cooling — typical of late decomposition/curing"
              : "Cool — pile is stable or just started",
      tone: t > 65 ? "bad" : "good",
    },
    {
      label: "Weight loss",
      value: `${weightLossPct.toFixed(1)}%`,
      note:
        weightLossPct < 10
          ? "Early — little mass lost yet"
          : weightLossPct < 40
            ? "Steady decomposition"
            : "Mass has largely stabilised",
      tone: "good",
    },
  ];
  const action = describeAction(actionKey);

  return (
    <section
      className="rounded-lg border border-border bg-card p-5 shadow-sm sm:p-6"
      aria-labelledby="why-heading"
    >
      <div className="flex items-center gap-2">
        <Brain className="size-4 text-primary" aria-hidden="true" />
        <h2 id="why-heading" className="text-base font-semibold">
          Why this estimate
        </h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">AI prediction explanation</p>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-md bg-muted/70 px-3 py-3">
          <dt className="text-xs text-muted-foreground">Compost stage</dt>
          <dd className="mt-1 text-sm font-semibold">{stageLabel}</dd>
        </div>
        <div className="rounded-md bg-muted/70 px-3 py-3">
          <dt className="text-xs text-muted-foreground">Maturity score</dt>
          <dd className="mt-1 text-sm font-semibold">{maturity}%</dd>
          <p className="mt-0.5 text-xs text-muted-foreground">
            How far along the batch is — not how confident the model is.
          </p>
        </div>
      </dl>

      <ul className="mt-4 divide-y divide-border">
        {factors.map((f) => (
          <li key={f.label} className="flex items-center justify-between gap-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <span className={`size-2 shrink-0 rounded-full ${TONE[f.tone]}`} />
              <div>
                <p className="text-sm font-medium">
                  {f.label}: <span className="tabular-nums">{f.value}</span>
                </p>
                <p className="text-xs text-muted-foreground">{f.note}</p>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-4 rounded-md border border-primary/20 bg-leaf-soft px-4 py-3">
        <p className="text-xs font-medium text-primary">Recommended action</p>
        <p className="mt-1 text-sm font-semibold">{action.title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{action.detail}</p>
      </div>
    </section>
  );
}
