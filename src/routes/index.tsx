import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  Cable,
  Check,
  CheckCircle2,
  Clock3,
  Cog,
  Droplets,
  Fan,
  Flame,
  Gauge,
  Leaf,
  LoaderCircle,
  LogOut,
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
import { Switch } from "@/components/ui/switch";
import { AuthScreen } from "@/components/auth-screen";
import { BatchTracker } from "@/components/batch-tracker";
import { MarketplaceView } from "@/components/marketplace-view";
import { useAuth } from "@/hooks/use-auth";
import { ROLE_LABEL, type AppRole } from "@/lib/batches";
import {
  ExplanationPanel,
  SensorHealthCard,
  WasteTypeChips,
  batchDates,
  useSensorHealth,
} from "@/components/compost-extras";
import { useCompostTelemetry, type TelemetryRow } from "@/hooks/use-compost-telemetry";
import { useMqttFeed, type MqttConfig } from "@/hooks/use-mqtt-feed";
import {
  DEFAULT_BROKER_URL,
  DEFAULT_TOPIC_BASE,
  TIMELAPSE_START_WEIGHT_KG,
  TIMELAPSE_TOTAL_DAYS,
  applyDeviceContext,
  formatSeconds,
  type ActuatorKey,
  type DeviceStatus,
  type DeviceTelemetry,
  type SensorKey,
  mapDeviceStage,
} from "@/lib/mqtt-feed";
import {
  calculateCompostMetrics,
  estimateCompostYield,
  getCompostAlerts,
  parseEsp32Reading,
  type CompostReading,
  type CompostStage,
} from "@/lib/compost-metrics";

type FeedSource = "supabase" | "manual" | "esp32" | "mqtt";
type ConnectionState = "idle" | "connected" | "offline";
type ChartField = "temperature" | "moisture" | "weight";
type HistoryPoint = CompostReading & { time: string };

const initialReading: CompostReading = { temperature: 0, moisture: 0, weight: 0 };

// Waste types are not stored in compost_telemetry, so they stay fixed here.
const BATCH = { id: "B001", wasteTypes: ["kitchen_scraps", "dry_leaves"] };
// Pump and shredder commands go over MQTT; the table has no column for them.
const CONTROL_CONFIG: MqttConfig = {
  url: DEFAULT_BROKER_URL,
  base: "compostiq/B001",
  username: "",
  password: "",
};
const STALE_MS = 30_000;
const ignoreTelemetry = () => {};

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

/** Gate: sign-in first, then buyers get the marketplace and staff get the dashboard. */
function Index() {
  const auth = useAuth();

  if (auth.loading) {
    return (
      <main className="grid min-h-screen place-items-center bg-background text-sm text-muted-foreground">
        Loading…
      </main>
    );
  }
  if (!auth.session) return <AuthScreen />;
  if (auth.role === "buyer") {
    return <MarketplaceView email={auth.email} onSignOut={() => void auth.signOut()} />;
  }
  return <Dashboard role={auth.role} email={auth.email} onSignOut={() => void auth.signOut()} />;
}

function Dashboard({
  role,
  email,
  onSignOut,
}: {
  role: AppRole;
  email: string;
  onSignOut: () => void;
}) {
  const [reading, setReading] = useState(initialReading);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [source, setSource] = useState<FeedSource>("supabase");
  const [connectionState, setConnectionState] = useState<ConnectionState>("idle");
  const [lastReceived, setLastReceived] = useState("Waiting for data");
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
  const [connectMode, setConnectMode] = useState<"mqtt" | "http">("mqtt");
  const [mqttDraft, setMqttDraft] = useState({
    url: DEFAULT_BROKER_URL,
    base: DEFAULT_TOPIC_BASE,
    username: "",
    password: "",
  });
  const [mqttConfig, setMqttConfig] = useState<MqttConfig | null>(null);
  const [device, setDevice] = useState<DeviceTelemetry | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatus | null>(null);
  const [pending, setPending] = useState<Partial<Record<ActuatorKey, boolean>>>({});
  const [commandError, setCommandError] = useState("");
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const firstWeight = useRef<number | null>(null);
  const latestReading = useRef(reading);
  latestReading.current = reading;

  const { rows, error: dbError } = useCompostTelemetry(BATCH.id, source === "supabase");
  const row = source === "supabase" ? (rows.at(-1) ?? null) : null;
  const noData = source === "supabase" && !row;

  const health = useSensorHealth(source, connectionState);
  const { onReading: onSensorReading } = health;

  const baseMetrics = useMemo(() => calculateCompostMetrics(reading), [reading]);
  const metrics = useMemo(() => {
    const context = row
      ? {
          mode: row.mode === "timelapse" ? ("timelapse" as const) : ("live" as const),
          day: row.compost_day,
          stage: mapDeviceStage(row.stage),
        }
      : source === "mqtt"
        ? device
        : null;
    return applyDeviceContext(baseMetrics, context);
  }, [baseMetrics, device, row, source]);
  const alerts = useMemo(() => getCompostAlerts(reading, metrics.stage), [reading, metrics.stage]);
  const currentStageIndex = lifecycleStages.findIndex((stage) => stage.key === metrics.stage);
  const stageLabel = lifecycleStages[currentStageIndex]?.label ?? "Active decomposition";
  const isDeviceFeed = source === "esp32" || source === "mqtt";
  const feedLabel =
    source === "supabase"
      ? connectionState === "connected"
        ? "Supabase live"
        : "Supabase stale"
      : source === "manual"
        ? "Manual readings"
        : source === "mqtt"
          ? connectionState === "connected"
            ? "MQTT live"
            : "MQTT offline"
          : connectionState === "connected"
            ? "ESP32 live"
            : "ESP32 offline";

  const displayedAlerts = [
    ...(connectionError
      ? [
          {
            title: source === "mqtt" ? "MQTT connection issue" : "ESP32 connection issue",
            detail: connectionError,
            severity: "warning" as const,
          },
        ]
      : []),
    ...(commandError
      ? [{ title: "Command not confirmed", detail: commandError, severity: "warning" as const }]
      : []),
    ...(source === "supabase" && dbError
      ? [{ title: "Could not read Supabase", detail: dbError, severity: "warning" as const }]
      : []),
    ...(row?.alert
      ? [
          {
            title: "Device alert",
            detail: "The controller flagged this batch.",
            severity: "warning" as const,
          },
        ]
      : []),
    ...(noData ? [] : [...health.sensorAlerts, ...alerts]),
  ];

  // Weight loss is measured from the oldest of the loaded readings.
  const startWeightKg =
    source === "supabase"
      ? rows[0]?.weight_g != null
        ? rows[0].weight_g / 1000
        : reading.weight
      : source === "mqtt" && device?.mode === "timelapse"
        ? TIMELAPSE_START_WEIGHT_KG
        : (firstWeight.current ?? reading.weight);
  const weightLossPct = Math.max(
    0,
    startWeightKg ? ((startWeightKg - reading.weight) / startWeightKg) * 100 : 0,
  );
  const actionKey = deriveActionKey(reading, metrics.stage);
  const rawDay = row ? row.compost_day : source === "mqtt" ? device?.day : null;
  const dayNumber = Math.floor(rawDay ?? 0);
  const dayLabel =
    rawDay == null
      ? "—"
      : (row?.mode ?? device?.mode) === "timelapse"
        ? `${dayNumber} of ${TIMELAPSE_TOTAL_DAYS} (timelapse)`
        : String(dayNumber);
  const dates = batchDates(dayNumber, metrics.daysToHarvest);

  const recordReading = useCallback(
    (next: CompostReading, deviceErrors?: Partial<Record<SensorKey, string>>) => {
      setReading(next);
      setLastReceived("Just now");
      setHistory((current) => [...current.slice(-10), { ...next, time: clockLabel(new Date()) }]);
      onSensorReading(next, deviceErrors);
    },
    [onSensorReading],
  );

  const leaveMqtt = useCallback(() => {
    setMqttConfig(null);
    setDevice(null);
    setDeviceStatus(null);
    setPending({});
    setCommandError("");
  }, []);

  const handleTelemetry = useCallback(
    (telemetry: DeviceTelemetry) => {
      const current = latestReading.current;
      const next: CompostReading = {
        temperature: telemetry.reading.temperature ?? current.temperature,
        moisture: telemetry.reading.moisture ?? current.moisture,
        weight: telemetry.reading.weight ?? current.weight,
      };
      if (telemetry.reading.weight !== undefined && firstWeight.current === null) {
        firstWeight.current = telemetry.reading.weight;
      }
      setDevice(telemetry);
      recordReading(next, telemetry.sensorErrors);
    },
    [recordReading],
  );

  const handleStatus = useCallback((status: DeviceStatus) => {
    setDeviceStatus(status);
    const waiting = pendingRef.current;
    const confirmed = (Object.keys(waiting) as ActuatorKey[]).filter(
      (key) => status[key] === waiting[key],
    );
    if (confirmed.length > 0) {
      setPending((current) => {
        const next = { ...current };
        for (const key of confirmed) delete next[key];
        return next;
      });
      setCommandError("");
    }
  }, []);

  const {
    brokerState,
    error: mqttError,
    sendCommand,
  } = useMqttFeed({ config: mqttConfig, onTelemetry: handleTelemetry, onStatus: handleStatus });

  const control = useMqttFeed({
    config: source === "supabase" ? CONTROL_CONFIG : null,
    onTelemetry: ignoreTelemetry,
    onStatus: handleStatus,
  });
  const controlReady =
    source === "supabase"
      ? control.brokerState === "connected" && deviceStatus?.online !== false
      : connectionState === "connected";

  // Show the newest Supabase row, and mark the feed stale if the device stops sending.
  useEffect(() => {
    if (source !== "supabase" || !rows.length) return;
    const toReading = (x: TelemetryRow) => ({
      temperature: Number(x.temperature ?? NaN),
      moisture: Number(x.moisture ?? NaN),
      weight: x.weight_g == null ? NaN : x.weight_g / 1000,
    });
    const last = rows[rows.length - 1]!;
    const at = new Date(last.received_at ?? 0);
    const fresh = Date.now() - at.getTime() < STALE_MS;
    setReading(toReading(last));
    setHistory(
      rows.map((x) => ({ ...toReading(x), time: clockLabel(new Date(x.received_at ?? 0)) })),
    );
    setLastReceived(at.toLocaleString("en-IN"));
    setConnectionState(fresh ? "connected" : "offline");
    if (fresh) onSensorReading(toReading(last));
  }, [rows, source, onSensorReading]);

  // Mirror the broker + device state into the shared connection state used by the UI.
  useEffect(() => {
    if (source !== "mqtt") return;
    if (brokerState === "connected") {
      if (deviceStatus?.online === false) {
        setConnectionState("offline");
        setConnectionError("The device reported that it went offline.");
      } else {
        setConnectionState("connected");
        setConnectionError("");
      }
    } else if (brokerState === "offline") {
      setConnectionState("offline");
      setConnectionError(mqttError || "Lost the connection to the broker. Retrying…");
    }
  }, [brokerState, deviceStatus, mqttError, source]);

  // Close the dialog on success, or stop and report if the first attempt fails.
  useEffect(() => {
    if (!isConnecting || source !== "mqtt") return;
    if (brokerState === "connected") {
      setIsConnecting(false);
      setEsp32Open(false);
    } else if (brokerState === "offline") {
      setIsConnecting(false);
      leaveMqtt();
      setSource("supabase");
      setConnectionState("idle");
      setConnectionError(mqttError || "Could not reach the broker. Check the address and login.");
    }
  }, [brokerState, isConnecting, leaveMqtt, mqttError, source]);

  const handleActuator = (key: ActuatorKey, on: boolean) => {
    setCommandError("");
    if (!(source === "supabase" ? control.sendCommand : sendCommand)(key, on)) {
      setCommandError("Not connected to the broker, so the command was not sent.");
      return;
    }
    setPending((current) => ({ ...current, [key]: on }));
    window.setTimeout(() => {
      if (pendingRef.current[key] === undefined) return;
      setPending((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      setCommandError(
        `The ${key === "pump" ? "water pump" : key} did not confirm the command. Is the device running?`,
      );
    }, 6000);
  };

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

    leaveMqtt();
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
      leaveMqtt();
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

  const handleMqttSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setConnectionError("");
    const url = mqttDraft.url.trim();
    const base = mqttDraft.base.trim().replace(/\/+$/, "");

    if (!/^wss?:\/\//i.test(url)) {
      setConnectionError("Use a WebSocket address that starts with wss:// (or ws://).");
      return;
    }
    if (window.location.protocol === "https:" && /^ws:\/\//i.test(url)) {
      setConnectionError("This page uses HTTPS, so the broker address must start with wss://.");
      return;
    }
    if (!base) {
      setConnectionError("Enter the topic base the device publishes under.");
      return;
    }

    firstWeight.current = null;
    setHistory([]);
    setDevice(null);
    setDeviceStatus(null);
    setPending({});
    setCommandError("");
    setConnectionState("idle");
    setIsConnecting(true);
    setSource("mqtt");
    setMqttConfig({ url, base, username: mqttDraft.username.trim(), password: mqttDraft.password });
  };

  const useSupabaseFeed = () => {
    leaveMqtt();
    setSource("supabase");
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
            <Badge variant="outline" className="hidden font-medium sm:inline-flex" title={email}>
              {ROLE_LABEL[role]}
            </Badge>
            <Badge
              variant="secondary"
              className="gap-1.5 px-2.5 py-1 text-xs font-medium"
              aria-live="polite"
            >
              <span
                className={`size-1.5 rounded-full ${(isDeviceFeed || source === "supabase") && connectionState !== "connected" ? "bg-destructive" : "bg-primary"}`}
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
              <span className="hidden sm:inline">Connect device</span>
              <span className="sm:hidden">Connect</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={onSignOut} aria-label="Sign out">
              <LogOut aria-hidden="true" />
              <span className="hidden lg:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 pb-10 pt-7 sm:px-6 sm:pt-9 lg:px-8">
        <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-muted-foreground">Live batch</p>
              <span className="text-muted-foreground" aria-hidden="true">
                /
              </span>
              <p className="text-sm font-semibold text-soil">{BATCH.id}</p>
            </div>
            <h1 className="mt-2 text-3xl font-semibold text-foreground sm:text-4xl">
              Your compost, at a glance.
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Day {dayLabel} <span className="px-1">·</span> {stageLabel}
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
            {source !== "supabase" && (
              <Button variant="ghost" size="sm" onClick={useSupabaseFeed}>
                <Activity aria-hidden="true" />
                Use Supabase feed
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
            value={noData ? "—" : reading.temperature.toFixed(1)}
            unit="°C"
            detail="Active range · 35–60°C"
          />
          <MetricTile
            icon={Droplets}
            label="Moisture"
            value={noData ? "—" : reading.moisture.toFixed(1)}
            unit="%"
            detail="Target · 40–65%"
          />
          <MetricTile
            icon={Weight}
            label="Batch weight"
            value={noData ? "—" : reading.weight.toFixed(1)}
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
              {source === "mqtt" && device?.mode === "timelapse"
                ? `In the timelapse simulation the score is the share of the ${TIMELAPSE_TOTAL_DAYS}-day cycle completed. It is not the model's confidence.`
                : "The maturity score shows how far along the batch is. It is not the model's confidence. It compares temperature with 45°C and moisture with 55%, and harvest timing is an estimate."}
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
                  {source === "mqtt"
                    ? "Live from the device. Manual overrides return to auto after 30 s."
                    : source === "supabase"
                      ? "Readings from Supabase. Pump, shredder and stirrer commands go over MQTT."
                      : "Actuator status"}
                </p>
              </div>
              <Activity className="size-4 text-primary" aria-hidden="true" />
            </div>
            <div className="mt-4 space-y-3">
              {source === "mqtt" || source === "supabase" ? (
                [
                  {
                    key: "fan" as const,
                    label: "Aeration fan",
                    icon: Fan,
                    on: row ? row.fan : (deviceStatus?.fan ?? device?.fan ?? null),
                    note: "Automatic (turns on above 65°C)",
                  },
                  {
                    key: "pump" as const,
                    label: "Water pump",
                    icon: Droplets,
                    on: deviceStatus?.pump ?? null,
                    note: deviceStatus?.pumpMode === "manual" ? "Manual override" : "Automatic",
                  },
                  {
                    key: "shredder" as const,
                    label: "Shredder",
                    icon: Cog,
                    on: deviceStatus?.shredder ?? row?.shredder ?? null,
                    note: deviceStatus?.shredderMode === "manual" ? "Manual override" : "Automatic",
                  },
                  {
                    key: "stirrer" as const,
                    label: "Stirrer",
                    icon: Wind,
                    on: deviceStatus?.stirrer ?? row?.stirrer ?? null,
                    note: deviceStatus?.stirrerMode === "manual" ? "Manual override" : "Automatic",
                  },
                ].map(({ key, label, icon: Icon, on, note }) => {
                  const controllable = key !== "fan";
                  const waiting = key !== "fan" && pending[key] !== undefined;
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-md bg-muted/70 px-3 py-3"
                    >
                      <div className="min-w-0">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                          {label}
                        </span>
                        <p className="mt-0.5 pl-6 text-xs text-muted-foreground">
                          {waiting
                            ? "Waiting for the device…"
                            : on === null
                              ? "Waiting for status…"
                              : note}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <Badge variant={on ? "default" : "secondary"}>
                          {on === null ? "—" : on ? "ON" : "OFF"}
                        </Badge>
                        {controllable && (
                          <Switch
                            checked={pending[key as ActuatorKey] ?? on ?? false}
                            disabled={
                              !deviceStatus ||
                              (key === "stirrer" && deviceStatus.stirrer === undefined) ||
                              waiting ||
                              !controlReady
                            }
                            onCheckedChange={(checked) =>
                              handleActuator(key as ActuatorKey, checked)
                            }
                            aria-label={`Turn the ${label.toLowerCase()} on or off`}
                          />
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-sm text-muted-foreground">
                  Actuator status is not reported by this feed.
                </p>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4">
              <div>
                <p className="text-xs text-muted-foreground">Last shredder cycle</p>
                <p className="mt-1 text-sm font-medium">
                  {source === "mqtt"
                    ? formatSeconds(device?.cycle.lastS ?? null, "ago")
                    : "Not reported"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Next operation</p>
                <p className="mt-1 text-sm font-medium">
                  {source === "mqtt"
                    ? formatSeconds(device?.cycle.nextS ?? null, "in")
                    : "Not reported"}
                </p>
              </div>
            </div>
          </div>
        </section>

        <BatchTracker role={role} liveBatchId={BATCH.id} />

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
              {source === "mqtt" && connectionState === "connected"
                ? "MQTT readings"
                : source === "esp32" && connectionState === "connected"
                  ? "ESP32 readings"
                  : source === "manual"
                    ? "Manual snapshot"
                    : "Supabase history"}
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <TrendCard
              title="Temperature"
              value={noData ? "—" : reading.temperature.toFixed(1)}
              unit="°C"
              field="temperature"
              stroke="var(--chart-1)"
              history={history}
            />
            <TrendCard
              title="Moisture"
              value={noData ? "—" : reading.moisture.toFixed(1)}
              unit="%"
              field="moisture"
              stroke="var(--chart-2)"
              history={history}
            />
            <TrendCard
              title="Batch weight"
              value={noData ? "—" : reading.weight.toFixed(1)}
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
          {source === "supabase"
            ? "Reading batch B001 from Supabase every 5 seconds."
            : source === "manual"
              ? "Showing the readings entered for this batch."
              : source === "mqtt"
                ? `Reading from ${mqttConfig?.url ?? "the broker"} · ${mqttConfig?.base ?? ""}`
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
            <DialogTitle>Connect device</DialogTitle>
            <DialogDescription>
              {connectMode === "mqtt"
                ? "Read live data from the broker your ESP32 publishes to."
                : "Use the address that returns the current sensor readings."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2" role="group" aria-label="Connection type">
            <Button
              type="button"
              size="sm"
              variant={connectMode === "mqtt" ? "default" : "outline"}
              onClick={() => {
                setConnectMode("mqtt");
                setConnectionError("");
              }}
            >
              MQTT (HiveMQ)
            </Button>
            <Button
              type="button"
              size="sm"
              variant={connectMode === "http" ? "default" : "outline"}
              onClick={() => {
                setConnectMode("http");
                setConnectionError("");
              }}
            >
              HTTP address
            </Button>
          </div>
          {connectMode === "mqtt" ? (
            <form onSubmit={handleMqttSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="mqtt-url">Broker address (WebSocket)</Label>
                <Input
                  id="mqtt-url"
                  required
                  value={mqttDraft.url}
                  onChange={(event) => setMqttDraft((d) => ({ ...d, url: event.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="mqtt-base">Topic base</Label>
                <Input
                  id="mqtt-base"
                  required
                  value={mqttDraft.base}
                  onChange={(event) => setMqttDraft((d) => ({ ...d, base: event.target.value }))}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="mqtt-user">Username (optional)</Label>
                  <Input
                    id="mqtt-user"
                    autoComplete="off"
                    value={mqttDraft.username}
                    onChange={(event) =>
                      setMqttDraft((d) => ({ ...d, username: event.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mqtt-pass">Password (optional)</Label>
                  <Input
                    id="mqtt-pass"
                    type="password"
                    autoComplete="off"
                    value={mqttDraft.password}
                    onChange={(event) =>
                      setMqttDraft((d) => ({ ...d, password: event.target.value }))
                    }
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                The public broker needs no login. Anything you type here stays in this browser tab
                and is never saved.
              </p>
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
          ) : (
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
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}
