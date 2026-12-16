import type { CompostMetrics, CompostReading, CompostStage } from "@/lib/compost-metrics";

/** Browser connections need a WebSocket address; the ESP32 itself uses port 1883. */
export const DEFAULT_BROKER_URL = "wss://broker.hivemq.com:8884/mqtt";
export const DEFAULT_TOPIC_BASE = "compostiq/b001-k7q2x9";

/** Must match the Wokwi sketch (TOTAL_DAYS and the 10 kg starting batch). */
export const TIMELAPSE_TOTAL_DAYS = 30;
export const TIMELAPSE_START_WEIGHT_KG = 10;

export type SensorKey = "ds18b20" | "moisture" | "hx711";
export type ActuatorKey = "pump" | "shredder" | "stirrer";
export type DeviceMode = "timelapse" | "live";
export type ActuatorMode = "auto" | "manual";

export function topicsFor(base: string) {
  const clean = base.trim().replace(/\/+$/, "");
  return { telemetry: `${clean}/telemetry`, status: `${clean}/status`, cmd: `${clean}/cmd` };
}

export interface DeviceTelemetry {
  /** Only the values that arrived and were plausible. Weight is in kg. */
  reading: Partial<CompostReading>;
  day: number | null;
  mode: DeviceMode | null;
  stage: CompostStage | null;
  fan: boolean | null;
  sensorErrors: Partial<Record<SensorKey, string>>;
  cycle: { lastS: number | null; nextS: number | null };
}

export interface DeviceStatus {
  online: boolean | null;
  fan: boolean | null;
  pump: boolean | null;
  shredder: boolean | null;
  stirrer?: boolean | null;
  stirrerMode?: ActuatorMode | null;
  pumpMode: ActuatorMode | null;
  shredderMode: ActuatorMode | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function actuatorMode(value: unknown): ActuatorMode | null {
  return value === "auto" || value === "manual" ? value : null;
}

/** Maps the sketch's stage names onto the dashboard's four lifecycle stages. */
export function mapDeviceStage(stage: unknown): CompostStage | null {
  switch (typeof stage === "string" ? stage.toUpperCase() : "") {
    case "MESOPHILIC":
      return "collection";
    case "THERMOPHILIC":
    case "COOLING":
      return "active";
    case "CURING":
      return "curing";
    case "READY":
      return "ready";
    default:
      return null;
  }
}

export function parseJsonPayload(payload: unknown): unknown {
  if (typeof payload === "string") return JSON.parse(payload);
  return payload;
}

export function parseTelemetry(payload: unknown): DeviceTelemetry {
  const data = parseJsonPayload(payload);
  if (!isRecord(data)) throw new Error("Telemetry must be a JSON object.");

  const reading: Partial<CompostReading> = {};
  const sensorErrors: Partial<Record<SensorKey, string>> = {};
  const status = isRecord(data["sensor_status"]) ? data["sensor_status"] : {};

  // Temperature (DS18B20)
  const temperature = num(data["temperature"] ?? data["temp"]);
  if (status["temperature"] === "disconnected") {
    sensorErrors.ds18b20 = "DS18B20 disconnected — check the probe and its data wire";
  } else if (temperature === undefined) {
    sensorErrors.ds18b20 = "No temperature value received";
  } else if (temperature <= -100) {
    sensorErrors.ds18b20 = "Reads -127 °C — probe disconnected or data wire loose";
  } else if (temperature < -55 || temperature > 125) {
    sensorErrors.ds18b20 = `Reading ${temperature} °C is outside the DS18B20 range`;
  } else {
    reading.temperature = temperature;
  }

  // Moisture
  const moisture = num(data["moisture"]);
  if (moisture === undefined) {
    sensorErrors.moisture = "No moisture value received";
  } else if (moisture < 0 || moisture > 100) {
    sensorErrors.moisture = `Reading ${moisture}% is outside 0–100% — check wiring or calibration`;
  } else {
    reading.moisture = moisture;
  }

  // Weight (HX711): the device sends grams, the dashboard shows kilograms.
  const grams = num(data["weight_g"]);
  const kilos = grams !== undefined ? grams / 1000 : num(data["weight_kg"] ?? data["weight"]);
  if (status["weight"] === "not_ready") {
    sensorErrors.hx711 = "HX711 not ready — check the DT and SCK wiring";
  } else if (kilos === undefined) {
    sensorErrors.hx711 = "No weight value received";
  } else if (kilos < 0) {
    sensorErrors.hx711 = "Negative weight — re-tare the load cell";
  } else {
    reading.weight = Math.round(kilos * 1000) / 1000;
  }

  const cycle = isRecord(data["cycle"]) ? data["cycle"] : {};

  return {
    reading,
    day: num(data["day"]) ?? null,
    mode: data["mode"] === "timelapse" || data["mode"] === "live" ? data["mode"] : null,
    stage: mapDeviceStage(data["stage"]),
    fan: bool(data["fan"]),
    sensorErrors,
    cycle: { lastS: num(cycle["last_s"]) ?? null, nextS: num(cycle["next_s"]) ?? null },
  };
}

export function parseStatus(payload: unknown): DeviceStatus {
  const data = parseJsonPayload(payload);
  if (!isRecord(data)) throw new Error("Status must be a JSON object.");
  return {
    online: bool(data["online"]),
    fan: bool(data["fan"]),
    pump: bool(data["pump"]),
    shredder: bool(data["shredder"]),
    ...("stirrer" in data
      ? { stirrer: bool(data["stirrer"]), stirrerMode: actuatorMode(data["stirrer_mode"]) }
      : {}),
    pumpMode: actuatorMode(data["pump_mode"]),
    shredderMode: actuatorMode(data["shredder_mode"]),
  };
}

export function buildCommand(device: ActuatorKey, on: boolean) {
  return JSON.stringify({ [device]: on });
}

/**
 * In the timelapse simulation the device knows exactly how far along the batch is,
 * so cycle progress replaces the temperature/moisture estimate. In live mode the
 * rule-based estimate stays, but the device's own stage wins when it sends one.
 */
export function applyDeviceContext(
  base: CompostMetrics,
  device: Pick<DeviceTelemetry, "mode" | "day" | "stage"> | null,
): CompostMetrics {
  if (!device) return base;
  const stage = device.stage ?? base.stage;

  if (device.mode === "timelapse" && device.day !== null) {
    const progress = Math.min(1, Math.max(0, device.day / TIMELAPSE_TOTAL_DAYS));
    return {
      ...base,
      stage,
      maturity: Math.round(progress * 100),
      daysToHarvest:
        stage === "ready" ? 0 : Math.max(0, Math.ceil(TIMELAPSE_TOTAL_DAYS - device.day)),
    };
  }

  return { ...base, stage };
}

export function formatSeconds(seconds: number | null, direction: "ago" | "in") {
  if (seconds === null) return "Not reported";
  const s = Math.max(0, Math.round(seconds));
  const text = s < 90 ? `${s} s` : `${Math.round(s / 60)} min`;
  return direction === "ago" ? `${text} ago` : `In ${text}`;
}
