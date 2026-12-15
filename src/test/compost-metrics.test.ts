import { describe, expect, it } from "vitest";

import {
  calculateCompostMetrics,
  estimateCompostYield,
  getCompostAlerts,
  parseEsp32Reading,
} from "@/lib/compost-metrics";

describe("CompostIQ estimates", () => {
  it("calculates maturity, lifecycle stage, and harvest estimate from temperature and moisture", () => {
    const metrics = calculateCompostMetrics({ temperature: 49, moisture: 46, weight: 128 });

    expect(metrics.maturity).toBe(88);
    expect(metrics.stage).toBe("curing");
    expect(metrics.daysToHarvest).toBe(3);
  });

  it("estimates compost yield at 35 percent of batch weight", () => {
    expect(estimateCompostYield(128)).toBe(44.8);
  });

  it("recommends adding water below 40 percent moisture", () => {
    const alerts = getCompostAlerts({ temperature: 49, moisture: 39, weight: 128 }, "curing");

    expect(alerts.some((alert) => alert.title === "Moisture too low" && alert.detail === "Add water.")).toBe(
      true,
    );
  });

  it("recommends checking aeration above 65 degrees Celsius", () => {
    const alerts = getCompostAlerts({ temperature: 66, moisture: 50, weight: 128 }, "curing");

    expect(alerts.some((alert) => alert.title === "Temperature too high" && alert.detail === "Check aeration.")).toBe(
      true,
    );
  });

  it("reads ESP32 temperature, moisture, and weight aliases from nested sensor JSON", () => {
    expect(
      parseEsp32Reading({ sensors: { temp_c: "49", moisture_pct: 46, weight_kg: 128 } }),
    ).toEqual({ temperature: 49, moisture: 46, weight: 128 });
  });
});