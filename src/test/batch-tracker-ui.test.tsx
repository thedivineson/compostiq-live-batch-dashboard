import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Batch } from "@/lib/batches";

const base: Batch = {
  batch_id: "B101",
  waste_types: ["kitchen_scraps"],
  status: "inspected",
  started_at: "2026-10-01T00:00:00Z",
  completed_at: "2026-11-01T00:00:00Z",
  final_weight_kg: 24.6,
  avg_temperature: 47.3,
  avg_moisture: 55.2,
  inspection_result: "pass",
  inspection_notes: null,
  inspection_snapshot: null,
  inspected_at: "2026-11-02T00:00:00Z",
  approval_decision: null,
  approval_notes: null,
  approved_at: null,
  inventory_at: null,
  listed_at: null,
  price_per_kg: null,
  sold_at: null,
};

vi.mock("@/lib/batches", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/batches")>()),
  fetchPastBatches: async () => [base, { ...base, batch_id: "B102", status: "listed", price_per_kg: 14 }],
  fetchBatch: async () => base,
  fetchMarketplaceBatches: async () => [{ ...base, batch_id: "B102", status: "listed", price_per_kg: 14 }],
}));

import { BatchTracker } from "@/components/batch-tracker";
import { MarketplaceView } from "@/components/marketplace-view";

const wrap = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {ui}
  </QueryClientProvider>
);

describe("batch tracker", () => {
  it("shows the two extra columns and the past batches", async () => {
    render(wrap(<BatchTracker role="society_admin" liveBatchId="B001" />));
    expect(await screen.findByText("B102")).toBeTruthy();
    expect(screen.getByText(/Inspection & approval/)).toBeTruthy();
    expect(screen.getByText(/Inventory & marketplace/)).toBeTruthy();
    expect(screen.getByText("₹14/kg")).toBeTruthy();
  });

  it("offers Approve to the admin but not to the operator", async () => {
    const { unmount } = render(wrap(<BatchTracker role="society_admin" liveBatchId="B001" />));
    (await screen.findByText("B101")).click();
    expect(await screen.findByRole("button", { name: "Approve" })).toBeTruthy();
    unmount();

    render(wrap(<BatchTracker role="processing_operator" liveBatchId="B001" />));
    (await screen.findByText("B101")).click();
    await screen.findByText(/Waiting for the society admin/);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

describe("marketplace", () => {
  it("shows buyers only listed batches, with no action buttons", async () => {
    render(wrap(<MarketplaceView email="b@x.com" onSignOut={() => {}} />));
    await waitFor(() => expect(screen.getByText("B102")).toBeTruthy());
    expect(screen.queryByText("B101")).toBeNull();
    expect(screen.queryByRole("button", { name: /approve|list|sold/i })).toBeNull();
  });
});
