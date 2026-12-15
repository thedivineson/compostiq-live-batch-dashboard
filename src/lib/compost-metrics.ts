export interface CompostReading {
  temperature: number;
  moisture: number;
  weight: number;
}

export type CompostStage = "collection" | "active" | "curing" | "ready";

export interface CompostMetrics {
  maturity: number;
  stage: CompostStage;
  daysToHarvest: number;
  compostYieldKg: number;
}

export interface CompostAlert {
  title: string;
  detail: string;
  severity: "warning" | "info" | "success";
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function estimateCompostYield(weightKg: number) {
  return Number((Math.max(0, weightKg) * 0.35).toFixed(1));
}

export function calculateCompostMetrics(reading: CompostReading): CompostMetrics {
  const score = Math.round(
    clamp(100 - Math.abs(reading.temperature - 45) * 1.5 - Math.abs(reading.moisture - 55) * 0.65, 0, 100),
  );
  const stage: CompostStage =
    score >= 92 ? "ready" : score >= 58 ? "curing" : score >= 28 ? "active" : "collection";

  return {
    maturity: score,
    stage,
    daysToHarvest: stage === "ready" ? 0 : Math.ceil((100 - score) / 4),
    compostYieldKg: estimateCompostYield(reading.weight),
  };
}

export function getCompostAlerts(reading: CompostReading, stage: CompostStage): CompostAlert[] {
  const alerts: CompostAlert[] = [];

  if (reading.temperature > 65) {
    alerts.push({
      title: "Temperature too high",
      detail: "Check aeration.",
      severity: "warning",
    });
  } else if (reading.temperature < 35) {
    alerts.push({
      title: "Temperature below target",
      detail: "Check the pile's insulation.",
      severity: "warning",
    });
  }

  if (reading.moisture < 40) {
    alerts.push({ title: "Moisture too low", detail: "Add water.", severity: "warning" });
  } else if (reading.moisture > 65) {
    alerts.push({ title: "Moisture too high", detail: "Add dry browns.", severity: "warning" });
  }

  if (stage === "ready") {
    alerts.push({ title: "Compost ready", detail: "Schedule an inspection.", severity: "success" });
  }

  if (alerts.length === 0) {
    alerts.push({
      title: "Conditions look steady",
      detail: "Keep monitoring the current batch.",
      severity: "info",
    });
  }

  return alerts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberFrom(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    if (Number.isFinite(number)) return number;
  }

  return undefined;
}

export function parseEsp32Reading(payload: unknown): CompostReading {
  if (!isRecord(payload)) {
    throw new Error("The ESP32 response must be a JSON object.");
  }

  const source = isRecord(payload.data)
    ? payload.data
    : isRecord(payload.sensors)
      ? payload.sensors
      : payload;
  const temperature = numberFrom(source, ["temperature", "temp", "temp_c", "temperature_c"]);
  const moisture = numberFrom(source, ["moisture", "moisture_percent", "moisture_pct"]);
  const weight = numberFrom(source, ["weight", "weight_kg", "batch_weight"]);

  if (temperature === undefined || moisture === undefined || weight === undefined) {
    throw new Error("The response needs temperature, moisture, and weight readings.");
  }
  if (temperature < -10 || temperature > 100 || moisture < 0 || moisture > 100 || weight < 0) {
    throw new Error("One or more ESP32 readings are outside the expected range.");
  }

  return { temperature, moisture, weight };
}