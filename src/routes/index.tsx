import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  Cable,
  Check,
  CheckCircle2,
  Clock3,
  Droplets,
  Flame,
  Gauge,
  Leaf,
  LoaderCircle,
  Radio,
  Sprout,
  Thermometer,
  Weight,
  Wind,
  type LucideIcon,
} from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  ExplanationPanel,
  SensorHealthCard,
  WasteTypeChips,
  batchDates,
  useSensorHealth,
} from "@/components/compost-extras";
import {
  calculateCompostMetrics,
  estimateCompostYield,
  getCompostAlerts,
  parseEsp32Reading,
  type CompostReading,
  type CompostStage,
} from "@/lib/compost-metrics";

type FeedSource = "demo" | "manual" | "esp32";
type ConnectionState = "idle" | "connected" | "offline";
type ChartField = "temperature" | "moisture" | "weight";
type HistoryPoint = CompostReading & { time: string };

const initialReading: CompostReading = { temperature: 49, moisture: 46, weight: 128 };

// Demo batch details. Replace with real batch data when you have a backend.
const BATCH = {
  id: "Batch 024",
  dayNumber: 18,
  startWeightKg: 140,
  wasteTypes: ["kitchen_scraps", "dry_leaves"],
};

const initialHistory: HistoryPoint[] = [
  { time: "08:00", temperature: 44, moisture: 52, weight: 127.4 },
  { time: "08:30", temperature: 45, moisture: 51, weight: 127.6 },
  { time: "09:00", temperature: 46, moisture: 50, weight: 127.7 },
  { time: "09:30", temperature: 47, moisture: 49, weight: 127.8 },
  { time: "10:00", temperature: 48, moisture: 48, weight: 127.9 },
  { time: "10:30", temperature: 49, moisture: 47, weight: 128 },
  { time: "11:00", temperature: 49, moisture: 46, weight: 128 },
];

const lifecycleStages: { key: CompostStage; label: string; icon: LucideIcon }[] = [
  { key: "collection", label: "Waste collection", icon: Leaf },
  { key: "active", label: "Active decomposition", icon: Flame },
  { key: "curing", label: "Curing", icon: Wind },
  { key: "ready", label: "Ready for harvest", icon: CheckCircle2 },
];

const demoImpact = { processedKg: 2460, completedBatches: 12 };

function clockLabel(date: Date) {
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** Rule-based stand-in for the model's `recommended_action`. Swap for the real model output later. */
function deriveActionKey(r: CompostReading, stage: CompostStage) {
  if (r.moisture < 40) return "add_water";
  if (r.moisture > 65) return "add_dry_material";
  if (r.temperature > 60) return "aerate";
  if (stage === "ready") return "ready_for_harvest";
  if (stage === "curing") return "monitor_curing";
  return "monitor";
}

function MetricTile({
  icon: Icon,
  label,
  value,
  unit,
  detail,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  unit: string;
  detail: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <span className="grid size-9 place-items-center rounded-md bg-leaf-soft text-leaf">
          <Icon className="size-4" aria-hidden="true" />
        </span>
      </div>
      <div className="mt-5 flex items-baseline gap-2">
        <p className="text-3xl font-semibold tabular-nums text-foreground">{value}</p>
        <span className="text-sm text-muted-foreground">{unit}</span>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function TrendCard({
  title,
  value,
  unit,
  field,
  stroke,
  history,
}: {
  title: string;
  value: string;
  unit: string;
  field: ChartField;
  stroke: string;
  history: HistoryPoint[];
}) {
  return (
    <section
      className="rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5"
      aria-label={`${title} trend`}
    >
      <div className="flex items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <p className="mt-1 text-xs text-muted-foreground">Recent sensor readings</p>
        </div>
        <p className="text-lg font-semibold tabular-nums text-foreground">
          {value}
          <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span>
        </p>
      </div>
      <div className="mt-4 h-36 w-full" role="img" aria-label={`${title} over recent readings`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={history} margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
            <XAxis
              dataKey="time"
              axisLine={false}
              tickLine={false}
              tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
              tickMargin={8}
              minTickGap={24}
            />
            <YAxis hide domain={["dataMin - 2", "dataMax + 2"]} />
            <Tooltip />
            <Line
              dataKey={field}
              type="monotone"
              stroke={stroke}
              strokeWidth={2.5}
              dot={false}
              activeDot={{ r: 4, fill: stroke, strokeWidth: 0 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "CompostIQ | Live compost batch dashboard" },
      {
        name: "description",
        content:
          "Track compost temperature, moisture, batch weight, sensor health, and harvest progress in CompostIQ.",
      },
      { property: "og:title", content: "CompostIQ | Live compost batch dashboard" },
      {
        property: "og:description",
        content:
          "Track compost temperature, moisture, batch weight, sensor health, and harvest progress in CompostIQ.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  const [reading, setReading] = useState(initialReading);
  const [history, setHistory] = useState(initialHistory);
  const [source, setSource] = useState<FeedSource>("demo");
  const [connectionState, setConnectionState] = useState<ConnectionState>("idle");
  const [lastReceived, setLastReceived] = useState("Just now");
  const [connectionError, setConnectionError] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [esp32Open, setEsp32Open] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [manualDraft, setManualDraft] = useState({
    temperature: String(initialReading.temperature),
    moisture: String(initialReading.moisture),
    weight: String(initialReading.weight),
  });
  const [endpointDraft, setEndpointDraft] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const latestReading = useRef(reading);
  latestReading.current = reading;

  const health = useSensorHealth(source, connectionState);
  const { onReading: onSensorReading } = health;

  const metrics = useMemo(() => calculateCompostMetrics(reading), [reading]);
  const alerts = useMemo(() => getCompostAlerts(reading, metrics.stage), [reading, metrics.stage]);
  const currentStageIndex = lifecycleStages.findIndex((stage) => stage.key === metrics.stage);
  const stageLabel = lifecycleStages[currentStageIndex]?.label ?? "Active decomposition";
  const feedLabel =
    source === "demo"
      ? "Demo feed"
      : source === "manual"
        ? "Manual readings"
        : connectionState === "connected"
          ? "ESP32 live"
          : "ESP32 offline";

  const displayedAlerts = [
    ...(connectionError
      ? [{ title: "ESP32 connection issue", detail: connectionError, severity: "warning" as const }]
      : []),
    ...health.sensorAlerts,
    ...alerts,
  ];

  const weightLossPct = Math.max(
    0,
    ((BATCH.startWeightKg - reading.weight) / BATCH.startWeightKg) * 100,
  );
  const actionKey = deriveActionKey(reading, metrics.stage);
  const dates = batchDates(BATCH.dayNumber, metrics.daysToHarvest);

  const recordReading = useCallback(
    (next: CompostReading) => {
      setReading(next);
      setLastReceived("Just now");
      setHistory((current) => [...current.slice(-10), { ...next, time: clockLabel(new Date()) }]);
      onSensorReading(next);
    },
    [onSensorReading],
  );

  useEffect(() => {
    if (source !== "demo") return;

    const interval = window.setInterval(() => {
      const current = latestReading.current;
      const next = {
        temperature: Math.max(
          35,
          Math.min(60, Math.round((current.temperature + (Math.random() - 0.5) * 1.2) * 10) / 10),
        ),
        moisture: Math.max(
          35,
          Math.min(65, Math.round((current.moisture + (Math.random() - 0.5) * 1.4) * 10) / 10),
        ),
        weight: current.weight,
      };
      recordReading(next);
    }, 5000);

    return () => window.clearInterval(interval);
  }, [recordReading, source]);

  useEffect(() => {
    if (source !== "esp32" || !endpoint) return;

    const pollEsp32 = async () => {
      try {
        const response = await fetch(endpoint, { cache: "no-store" });
        if (!response.ok) throw new Error(`Request failed (${response.status}).`);
        const next = parseEsp32Reading(await response.json());
        recordReading(next);
        setConnectionState("connected");
        setConnectionError("");
      } catch (error) {
        setConnectionState("offline");
        setConnectionError(
          error instanceof Error ? error.message : "Could not read the sensor data.",
        );
      }
    };

    const interval = window.setInterval(() => void pollEsp32(), 4000);
    return () => window.clearInterval(interval);
  }, [endpoint, recordReading, source]);

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = {
      temperature: Number(manualDraft.temperature),
      moisture: Number(manualDraft.moisture),
      weight: Number(manualDraft.weight),
    };
    if (!Object.values(next).every((value) => Number.isFinite(value))) return;

    setSource("manual");
    setConnectionError("");
    setConnectionState("idle");
    recordReading(next);
    setManualOpen(false);
  };

  const handleEsp32Submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsConnecting(true);
    setConnectionError("");

    try {
      const address = new URL(endpointDraft.trim());
      if (address.protocol !== "http:" && address.protocol !== "https:") {
        throw new Error("Use an HTTP or HTTPS address.");
      }

      const response = await fetch(address.toString(), { cache: "no-store" });
      if (!response.ok) throw new Error(`Request failed (${response.status}).`);
      const next = parseEsp32Reading(await response.json());

      setEndpoint(address.toString());
      setConnectionState("connected");
      setConnectionError("");
      setSource("esp32");
      recordReading(next);
      setEsp32Open(false);
    } catch (error) {
      setConnectionState("offline");
      setConnectionError(
        error instanceof Error ? error.message : "Could not read the sensor data.",
      );
    } finally {
      setIsConnecting(false);
    }
  };

  const startDemoFeed = () => {
    setSource("demo");
    setConnectionState("idle");
    setConnectionError("");
  };

  const impactYieldKg = estimateCompostYield(demoImpact.processedKg);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Sprout className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-lg font-semibold leading-tight">compostIQ</p>
              <p className="text-xs text-muted-foreground">Compost monitoring</p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <Badge
              variant="secondary"
              className="gap-1.5 px-2.5 py-1 text-xs font-medium"
              aria-live="polite"
            >
              <span
                className={`size-1.5 rounded-full ${source === "esp32" && connectionState !== "connected" ? "bg-destructive" : "bg-primary"}`}
              />
              {feedLabel}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setManualOpen(true)}
              className="hidden sm:inline-flex"
            >
              Enter readings
            </Button>
            <Button size="sm" onClick={() => setEsp32Open(true)}>
              <Cable aria-hidden="true" />
              <span className="hidden sm:inline">Connect ESP32</span>
              <span className="sm:hidden">Connect</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 pb-10 pt-7 sm:px-6 sm:pt-9 lg:px-8">
        <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-muted-foreground">Demonstration batch</p>
              <span className="text-muted-foreground" aria-hidden="true">
                /
              </span>
              <p className="text-sm font-semibold text-soil">{BATCH.id}</p>
            </div>
            <h1 className="mt-2 text-3xl font-semibold text-foreground sm:text-4xl">
              Your compost, at a glance.
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Day {BATCH.dayNumber} <span className="px-1">·</span> {stageLabel}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <WasteTypeChips types={BATCH.wasteTypes} />
              <p className="text-xs text-muted-foreground">
                Started {dates.created} <span className="px-1">·</span> Completion{" "}
                {dates.completion}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {source !== "demo" && (
              <Button variant="ghost" size="sm" onClick={startDemoFeed}>
                <Activity aria-hidden="true" />
                Use demo feed
              </Button>
            )}
            <span className="text-xs text-muted-foreground">Last reading: {lastReceived}</span>
          </div>
        </section>

        <section
          className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          aria-label="Current batch readings"
        >
          <MetricTile
            icon={Thermometer}
            label="Temperature"
            value={reading.temperature.toFixed(1)}
            unit="°C"
            detail="Active range · 35–60°C"
          />
          <MetricTile
            icon={Droplets}
            label="Moisture"
            value={reading.moisture.toFixed(1)}
            unit="%"
            detail="Target · 40–65%"
          />
          <MetricTile
            icon={Weight}
            label="Batch weight"
            value={reading.weight.toFixed(1)}
            unit="kg"
            detail="Current load-cell reading"
          />
          <MetricTile
            icon={Gauge}
            label="Maturity score"
            value={String(metrics.maturity)}
            unit="%"
            detail="Batch progress, not model confidence"
          />
        </section>

        <section className="mt-4 grid gap-4 xl:grid-cols-[1.35fr_0.9fr]">
          <div className="rounded-lg border border-border bg-card p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Leaf className="size-4 text-primary" aria-hidden="true" />
                  <h2 className="text-base font-semibold">Compost lifecycle</h2>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">Current stage: {stageLabel}</p>
              </div>
              <Badge variant="outline" className="border-primary/20 bg-leaf-soft text-primary">
                Stage {currentStageIndex + 1} of {lifecycleStages.length}
              </Badge>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-4">
              {lifecycleStages.map((stage, index) => {
                const Icon = stage.icon;
                const complete = index < currentStageIndex;
                const current = index === currentStageIndex;
                return (
                  <div
                    key={stage.key}
                    className="flex items-center gap-2 sm:flex-col sm:gap-2"
                    aria-current={current ? "step" : undefined}
                  >
                    <span
                      className={`grid size-9 shrink-0 place-items-center rounded-full ${complete || current ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                    >
                      {complete ? (
                        <Check className="size-4" aria-hidden="true" />
                      ) : (
                        <Icon className="size-4" aria-hidden="true" />
                      )}
                    </span>
                    <span
                      className={`text-xs sm:text-center ${current ? "font-semibold text-primary" : complete ? "text-foreground" : "text-muted-foreground"}`}
                    >
                      {stage.label}
                    </span>
                  </div>
                );
              })}
            </div>
            <Progress
              value={Math.round((currentStageIndex / (lifecycleStages.length - 1)) * 100)}
              className="mt-6"
              aria-label="Lifecycle progress"
            />
          </div>

          <div className="rounded-lg border border-border bg-card p-5 shadow-sm sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Sprout className="size-4 text-soil" aria-hidden="true" />
                  <h2 className="text-base font-semibold">Maturity outlook</h2>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">Rule-based estimate</p>
              </div>
              <span className="text-3xl font-semibold tabular-nums text-primary">
                {metrics.maturity}%
              </span>
            </div>
            <Progress
              value={metrics.maturity}
              className="mt-5"
              aria-label={`Maturity ${metrics.maturity} percent`}
            />
            <div className="mt-5 flex items-center justify-between gap-4 rounded-md bg-soil-soft px-4 py-3">
              <div>
                <p className="text-xs font-medium text-soil-foreground">
                  Estimated time to harvest
                </p>
                <p className="mt-1 text-sm font-semibold text-soil-foreground">
                  {metrics.daysToHarvest === 0
                    ? "Ready for inspection"
                    : `About ${metrics.daysToHarvest} days`}
                </p>
              </div>
              <Clock3 className="size-5 text-soil" aria-hidden="true" />
            </div>
            <p className="mt-4 text-xs leading-5 text-muted-foreground">
              The maturity score shows how far along the batch is. It is not the model&apos;s
              confidence. It compares temperature with 45°C and moisture with 55%, and harvest
              timing is an estimate.
            </p>
          </div>
        </section>

        <div className="mt-4">
          <ExplanationPanel
            stageLabel={stageLabel}
            reading={reading}
            weightLossPct={weightLossPct}
            maturity={metrics.maturity}
            actionKey={actionKey}
          />
        </div>

        <section className="mt-4 grid gap-4 lg:grid-cols-3">
          <SensorHealthCard sensors={health.sensors} now={health.now} />

          <div className="rounded-lg border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Alerts & actions</h2>
                <p className="mt-1 text-sm text-muted-foreground">Batch and sensor conditions</p>
              </div>
              <span className="grid size-9 place-items-center rounded-md bg-warning-soft text-warning">
                <AlertTriangle className="size-4" aria-hidden="true" />
              </span>
            </div>
            <ul className="mt-4 space-y-3" aria-live="polite">
              {displayedAlerts.map((alert) => (
                <li
                  key={alert.title}
                  className="flex gap-3 rounded-md border border-border px-3 py-3"
                >
                  <span
                    className={`mt-0.5 size-2 shrink-0 rounded-full ${alert.severity === "warning" ? "bg-warning" : alert.severity === "success" ? "bg-primary" : "bg-soil"}`}
                  />
                  <div>
                    <p className="text-sm font-medium">{alert.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{alert.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border border-border bg-card p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Automation status</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {source === "demo" ? "Demonstration controls" : "Actuator status"}
                </p>
              </div>
              <Activity className="size-4 text-primary" aria-hidden="true" />
            </div>
            <div className="mt-4 space-y-3">
              {[
                { label: "Stirrer", on: source === "demo" && reading.temperature > 58, icon: Wind },
                {
                  label: "Water pump",
                  on: source === "demo" && reading.moisture < 40,
                  icon: Droplets,
                },
              ].map(({ label, on, icon: Icon }) => (
                <div
                  key={label}
                  className="flex items-center justify-between gap-3 rounded-md bg-muted/70 px-3 py-3"
                >
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                    {label}
                  </span>
                  <Badge variant={on ? "default" : "secondary"}>
                    {source === "demo" ? (on ? "ON" : "OFF") : "Not reported"}
                  </Badge>
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4">
              <div>
                <p className="text-xs text-muted-foreground">Last stirring cycle</p>
                <p className="mt-1 text-sm font-medium">
                  {source === "demo" ? "42 min ago" : "Not reported"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Next operation</p>
                <p className="mt-1 text-sm font-medium">
                  {source === "demo" ? "In 18 min" : "Not reported"}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-4" aria-labelledby="sensor-trends-heading">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 id="sensor-trends-heading" className="text-base font-semibold">
                Batch history
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">Separate trends for each sensor</p>
            </div>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Radio className="size-3.5 text-primary" aria-hidden="true" />
              {source === "esp32" && connectionState === "connected"
                ? "ESP32 readings"
                : source === "manual"
                  ? "Manual snapshot"
                  : "Demo history"}
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <TrendCard
              title="Temperature"
              value={reading.temperature.toFixed(1)}
              unit="°C"
              field="temperature"
              stroke="var(--chart-1)"
              history={history}
            />
            <TrendCard
              title="Moisture"
              value={reading.moisture.toFixed(1)}
              unit="%"
              field="moisture"
              stroke="var(--chart-2)"
              history={history}
            />
            <TrendCard
              title="Batch weight"
              value={reading.weight.toFixed(1)}
              unit="kg"
              field="weight"
              stroke="var(--chart-3)"
              history={history}
            />
          </div>
        </section>

        <section
          className="mt-4 rounded-lg border border-border bg-card p-5 shadow-sm sm:p-6"
          aria-labelledby="impact-heading"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Sprout className="size-4 text-primary" aria-hidden="true" />
                <h2 id="impact-heading" className="text-base font-semibold">
                  Society impact
                </h2>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Illustrative history for the dashboard demo
              </p>
            </div>
            <Badge variant="outline" className="border-soil/20 bg-soil-soft text-soil-foreground">
              {demoImpact.completedBatches} completed batches
            </Badge>
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: "Waste processed",
                value: `${demoImpact.processedKg.toLocaleString()} kg`,
                detail: "Across sample batches",
                icon: Weight,
              },
              {
                label: "Compost produced",
                value: `${impactYieldKg.toLocaleString()} kg`,
                detail: "Estimated at 35% yield",
                icon: Sprout,
              },
              {
                label: "Waste diverted",
                value: `${demoImpact.processedKg.toLocaleString()} kg`,
                detail: "Kept from landfill",
                icon: Leaf,
              },
              {
                label: "Batches completed",
                value: String(demoImpact.completedBatches),
                detail: "Society total",
                icon: CheckCircle2,
              },
            ].map(({ label, value, detail, icon: Icon }) => (
              <div
                key={label}
                className="flex items-start gap-3 border-t border-border pt-4 sm:border-t-0 sm:pt-0"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-soil-soft text-soil">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          {source === "demo"
            ? "Demo readings are simulated and update periodically."
            : source === "manual"
              ? "Showing the readings entered for this batch."
              : `Reading from ${endpoint}`}
        </p>
      </div>

      <Dialog open={manualOpen} onOpenChange={setManualOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Enter batch readings</DialogTitle>
            <DialogDescription>Provide temperature, moisture, and batch weight.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleManualSubmit} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="manual-temperature">Temperature (°C)</Label>
                <Input
                  id="manual-temperature"
                  type="number"
                  min="0"
                  max="85"
                  step="0.1"
                  required
                  value={manualDraft.temperature}
                  onChange={(event) =>
                    setManualDraft((draft) => ({ ...draft, temperature: event.target.value }))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="manual-moisture">Moisture (%)</Label>
                <Input
                  id="manual-moisture"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  required
                  value={manualDraft.moisture}
                  onChange={(event) =>
                    setManualDraft((draft) => ({ ...draft, moisture: event.target.value }))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="manual-weight">Batch weight (kg)</Label>
                <Input
                  id="manual-weight"
                  type="number"
                  min="0"
                  max="5000"
                  step="0.1"
                  required
                  value={manualDraft.weight}
                  onChange={(event) =>
                    setManualDraft((draft) => ({ ...draft, weight: event.target.value }))
                  }
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setManualOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Update dashboard</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={esp32Open} onOpenChange={setEsp32Open}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Connect ESP32</DialogTitle>
            <DialogDescription>
              Use the address that returns the current sensor readings.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEsp32Submit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="esp32-endpoint">ESP32 address</Label>
              <Input
                id="esp32-endpoint"
                type="url"
                inputMode="url"
                placeholder="http://192.168.1.42/status"
                required
                value={endpointDraft}
                onChange={(event) => setEndpointDraft(event.target.value)}
              />
            </div>
            {connectionError && (
              <p
                role="alert"
                className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                {connectionError}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEsp32Open(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isConnecting}>
                {isConnecting ? (
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                ) : (
                  <Cable aria-hidden="true" />
                )}
                {isConnecting ? "Connecting…" : "Connect"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}
