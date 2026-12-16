import { describe, expect, it } from "vitest";

import { calculateCompostMetrics } from "@/lib/compost-metrics";
import {
  applyDeviceContext,
  buildCommand,
  formatSeconds,
  mapDeviceStage,
  parseStatus,
  parseTelemetry,
  topicsFor,
} from "@/lib/mqtt-feed";

const sample = JSON.stringify({
  batch: "B001",
  mode: "timelapse",
  day: 14.5,
  temp: 54.25,
  moisture: 54.0,
  weight_g: 8400,
  fan: false,
  stage: "COOLING",
  sensor_status: { temperature: "simulated", moisture: "simulated", weight: "simulated" },
  cycle: { last_s: 42, next_s: 18 },
});

describe("MQTT telemetry parsing", () => {
  it("maps the sketch's field names and converts grams to kilograms", () => {
    const t = parseTelemetry(sample);

    expect(t.reading).toEqual({ temperature: 54.25, moisture: 54, weight: 8.4 });
    expect(t.day).toBe(14.5);
    expect(t.mode).toBe("timelapse");
    expect(t.stage).toBe("active");
    expect(t.sensorErrors).toEqual({});
    expect(t.cycle).toEqual({ lastS: 42, nextS: 18 });
  });

  it("flags a disconnected DS18B20 reading -127 without using it as a temperature", () => {
    const t = parseTelemetry({ temp: -127, moisture: 50, weight_g: 9000 });

    expect(t.reading.temperature).toBeUndefined();
    expect(t.sensorErrors.ds18b20).toMatch(/-127/);
    expect(t.reading.moisture).toBe(50);
  });

  it("treats a null temperature with a disconnected status as a probe error", () => {
    const t = parseTelemetry({
      temp: null,
      moisture: 50,
      weight_g: 9000,
      sensor_status: { temperature: "disconnected" },
    });

    expect(t.reading.temperature).toBeUndefined();
    expect(t.sensorErrors.ds18b20).toMatch(/disconnected/i);
  });

  it("reports HX711 and moisture faults", () => {
    const t = parseTelemetry({
      temp: 40,
      moisture: 130,
      weight_g: null,
      sensor_status: { weight: "not_ready" },
    });

    expect(t.sensorErrors.hx711).toMatch(/not ready/i);
    expect(t.sensorErrors.moisture).toMatch(/outside/i);
    expect(t.reading.weight).toBeUndefined();
  });

  it("rejects payloads that are not JSON objects", () => {
    expect(() => parseTelemetry("[1,2]")).toThrow();
  });
});

describe("MQTT status, commands and topics", () => {
  it("parses actuator state and mode", () => {
    expect(
      parseStatus(
        '{"online":true,"fan":false,"pump":true,"shredder":false,"pump_mode":"manual","shredder_mode":"auto"}',
      ),
    ).toEqual({
      online: true,
      fan: false,
      pump: true,
      shredder: false,
      pumpMode: "manual",
      shredderMode: "auto",
    });
  });

  it("builds single-device commands", () => {
    expect(JSON.parse(buildCommand("pump", true))).toEqual({ pump: true });
    expect(JSON.parse(buildCommand("shredder", false))).toEqual({ shredder: false });
  });

  it("derives the three topics from the base", () => {
    expect(topicsFor("compostiq/b001-k7q2x9/")).toEqual({
      telemetry: "compostiq/b001-k7q2x9/telemetry",
      status: "compostiq/b001-k7q2x9/status",
      cmd: "compostiq/b001-k7q2x9/cmd",
    });
  });

  it("maps device stages onto the four lifecycle stages", () => {
    expect(mapDeviceStage("MESOPHILIC")).toBe("collection");
    expect(mapDeviceStage("THERMOPHILIC")).toBe("active");
    expect(mapDeviceStage("COOLING")).toBe("active");
    expect(mapDeviceStage("CURING")).toBe("curing");
    expect(mapDeviceStage("READY")).toBe("ready");
    expect(mapDeviceStage("???")).toBeNull();
  });
});

describe("device context for metrics", () => {
  const base = calculateCompostMetrics({ temperature: 32, moisture: 45.5, weight: 6.5 });

  it("uses cycle progress and the device stage in timelapse mode", () => {
    const m = applyDeviceContext(base, { mode: "timelapse", day: 15, stage: "active" });
    expect(m.maturity).toBe(50);
    expect(m.stage).toBe("active");
    expect(m.daysToHarvest).toBe(15);
  });

  it("shows ready batches as ready for inspection", () => {
    const m = applyDeviceContext(base, { mode: "timelapse", day: 30, stage: "ready" });
    expect(m.maturity).toBe(100);
    expect(m.daysToHarvest).toBe(0);
  });

  it("keeps the rule-based score in live mode but trusts the device stage", () => {
    const m = applyDeviceContext(base, { mode: "live", day: 0, stage: "curing" });
    expect(m.maturity).toBe(base.maturity);
    expect(m.stage).toBe("curing");
  });

  it("formats cycle times", () => {
    expect(formatSeconds(42, "ago")).toBe("42 s ago");
    expect(formatSeconds(18, "in")).toBe("In 18 s");
    expect(formatSeconds(null, "ago")).toBe("Not reported");
  });
});
