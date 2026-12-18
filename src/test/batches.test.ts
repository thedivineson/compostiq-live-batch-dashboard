import { describe, expect, it } from "vitest";

import {
  availableActions,
  highestRole,
  inspectionApprovalLabel,
  isStaff,
  normalizeBatchId,
  type BatchStatus,
} from "@/lib/batches";

describe("roles", () => {
  it("uses the most privileged role", () => {
    expect(highestRole(["buyer", "society_admin"])).toBe("society_admin");
    expect(highestRole(["buyer", "processing_operator"])).toBe("processing_operator");
    expect(highestRole([])).toBe("buyer");
  });

  it("treats admin and operator as staff, buyers as not", () => {
    expect(isStaff("society_admin")).toBe(true);
    expect(isStaff("processing_operator")).toBe(true);
    expect(isStaff("buyer")).toBe(false);
  });
});

describe("availableActions", () => {
  it("lets operators process and inspect but never approve or sell", () => {
    expect(availableActions("processing", "processing_operator", null)).toEqual(["complete"]);
    expect(availableActions("pending_inspection", "processing_operator", null)).toEqual([
      "inspect",
    ]);
    for (const status of ["inspected", "approved", "in_inventory", "listed"] as BatchStatus[]) {
      expect(availableActions(status, "processing_operator", "pass")).toEqual([]);
    }
  });

  it("gives buyers no actions at all", () => {
    const statuses: BatchStatus[] = [
      "processing",
      "pending_inspection",
      "inspected",
      "approved",
      "rejected",
      "in_inventory",
      "listed",
      "sold",
    ];
    for (const status of statuses) expect(availableActions(status, "buyer", "pass")).toEqual([]);
  });

  it("walks the admin through approval, inventory and listing", () => {
    expect(availableActions("inspected", "society_admin", "pass")).toEqual(["approve", "reject"]);
    expect(availableActions("approved", "society_admin", "pass")).toEqual(["to_inventory"]);
    expect(availableActions("in_inventory", "society_admin", "pass")).toEqual(["list"]);
    expect(availableActions("listed", "society_admin", "pass")).toEqual(["sold", "unlist"]);
    expect(availableActions("sold", "society_admin", "pass")).toEqual([]);
  });

  it("only allows rejecting a batch that failed inspection", () => {
    expect(availableActions("inspected", "society_admin", "fail")).toEqual(["reject"]);
  });
});

describe("helpers", () => {
  it("normalizes batch ids typed by hand", () => {
    expect(normalizeBatchId("  b001 ")).toBe("B001");
  });

  it("summarizes inspection and approval for the tracker column", () => {
    expect(
      inspectionApprovalLabel({
        status: "inspected",
        inspection_result: "pass",
        approval_decision: null,
      }),
    ).toEqual({ inspection: "Inspection passed", approval: "Approval pending" });
    expect(
      inspectionApprovalLabel({
        status: "rejected",
        inspection_result: "fail",
        approval_decision: "rejected",
      }),
    ).toEqual({ inspection: "Inspection failed", approval: "Rejected" });
  });
});
