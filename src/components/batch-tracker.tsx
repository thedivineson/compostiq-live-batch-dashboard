import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, Search } from "lucide-react";
import { useState, type FormEvent } from "react";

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
import {
  ACTION_LABEL,
  STATUS_LABEL,
  availableActions,
  batchApi,
  fetchBatch,
  fetchPastBatches,
  inspectionApprovalLabel,
  isStaff,
  marketplaceLabel,
  normalizeBatchId,
  waitingOn,
  type AppRole,
  type Batch,
  type BatchAction,
} from "@/lib/batches";

const fmtDate = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";
const fmtNum = (value: number | null, unit: string, digits = 1) =>
  value === null || value === undefined ? "—" : `${Number(value).toFixed(digits)} ${unit}`;

const inspectionTone = (result: Batch["inspection_result"]) =>
  result === "pass"
    ? "text-leaf"
    : result === "fail"
      ? "text-destructive"
      : "text-muted-foreground";

function StatusBadge({ status }: { status: Batch["status"] }) {
  const tone =
    status === "rejected"
      ? "bg-destructive/10 text-destructive"
      : status === "listed" ||
          status === "sold" ||
          status === "in_inventory" ||
          status === "approved"
        ? "bg-leaf-soft text-leaf"
        : "bg-soil-soft text-soil";
  return (
    <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${tone}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

type DialogKind = "inspect" | "approve" | "reject" | "list" | "register" | null;

export function BatchTracker({ role, liveBatchId }: { role: AppRole; liveBatchId: string }) {
  const queryClient = useQueryClient();
  const staff = isStaff(role);

  const [lookupInput, setLookupInput] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [notes, setNotes] = useState("");
  const [inspectionResult, setInspectionResult] = useState<"pass" | "fail">("pass");
  const [price, setPrice] = useState("");
  const [newBatchId, setNewBatchId] = useState("");
  const [newWaste, setNewWaste] = useState("kitchen_scraps, dry_leaves");
  const [actionError, setActionError] = useState("");

  const past = useQuery({
    queryKey: ["batches", "past"],
    queryFn: fetchPastBatches,
    refetchInterval: 15_000,
  });
  const selected = useQuery({
    queryKey: ["batches", "one", selectedId],
    queryFn: () => fetchBatch(selectedId ?? ""),
    enabled: Boolean(selectedId),
    refetchInterval: 15_000,
  });
  const batch = selected.data ?? null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["batches"] });

  const lookup = async (event: FormEvent) => {
    event.preventDefault();
    const id = normalizeBatchId(lookupInput);
    if (!id) return;
    setLookupError("");
    try {
      const found = await fetchBatch(id);
      if (!found) {
        setSelectedId(null);
        setLookupError(`No batch found with ID ${id}.`);
        return;
      }
      queryClient.setQueryData(["batches", "one", id], found);
      setSelectedId(id);
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : "Could not fetch that batch.");
    }
  };

  const closeDialog = () => {
    setDialog(null);
    setNotes("");
    setPrice("");
    setActionError("");
  };

  const run = useMutation({
    mutationFn: async (job: () => Promise<void>) => job(),
    onSuccess: async () => {
      closeDialog();
      await refresh();
    },
    onError: (error: Error) => setActionError(error.message),
  });

  const startAction = (action: BatchAction) => {
    if (!batch) return;
    setActionError("");
    const id = batch.batch_id;
    switch (action) {
      case "complete":
        return run.mutate(() => batchApi.complete(id));
      case "to_inventory":
        return run.mutate(() => batchApi.toInventory(id));
      case "unlist":
        return run.mutate(() => batchApi.unlist(id));
      case "sold":
        return run.mutate(() => batchApi.sold(id));
      case "inspect":
        setInspectionResult("pass");
        return setDialog("inspect");
      case "approve":
        return setDialog("approve");
      case "reject":
        return setDialog("reject");
      case "list":
        return setDialog("list");
    }
  };

  const submitDialog = (event: FormEvent) => {
    event.preventDefault();
    setActionError("");
    if (dialog === "register") {
      const waste = newWaste
        .split(",")
        .map((item) => item.trim().replace(/\s+/g, "_"))
        .filter(Boolean);
      const id = normalizeBatchId(newBatchId);
      return run.mutate(async () => {
        await batchApi.register(id, waste);
        setSelectedId(id);
      });
    }
    if (!batch) return;
    const id = batch.batch_id;
    if (dialog === "inspect")
      return run.mutate(() => batchApi.inspect(id, inspectionResult, notes));
    if (dialog === "approve") return run.mutate(() => batchApi.decide(id, "approved", notes));
    if (dialog === "reject") return run.mutate(() => batchApi.decide(id, "rejected", notes));
    if (dialog === "list") {
      const value = Number(price);
      if (!Number.isFinite(value) || value < 0 || price.trim() === "") {
        return setActionError("Enter a valid price per kg.");
      }
      return run.mutate(() => batchApi.list(id, value));
    }
  };

  const actions = batch ? availableActions(batch.status, role, batch.inspection_result) : [];
  const hint = batch && actions.length === 0 ? waitingOn(batch.status) : null;

  return (
    <section className="mt-4" aria-labelledby="batch-tracker-heading">
      <div className="rounded-lg border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-leaf-soft text-leaf">
              <ClipboardCheck className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id="batch-tracker-heading" className="text-base font-semibold">
                Batch tracker
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Last five completed batches, with inspection and approval status
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <form onSubmit={lookup} className="flex gap-2" role="search">
              <Input
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="Enter batch ID, e.g. B101"
                aria-label="Batch ID"
                className="w-full sm:w-48"
              />
              <Button type="submit" variant="outline" size="sm">
                <Search aria-hidden="true" />
                Fetch
              </Button>
            </form>
            {staff && (
              <Button variant="outline" size="sm" onClick={() => setDialog("register")}>
                Register batch
              </Button>
            )}
          </div>
        </div>
        {lookupError && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {lookupError}
          </p>
        )}

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-4 font-medium">Batch</th>
                <th className="py-2 pr-4 font-medium">Completed</th>
                <th className="py-2 pr-4 font-medium">Weight</th>
                <th className="py-2 pr-4 font-medium">Avg temp</th>
                <th className="py-2 pr-4 font-medium">Avg moisture</th>
                <th className="py-2 pr-4 font-medium">Inspection &amp; approval</th>
                <th className="py-2 font-medium">Inventory &amp; marketplace</th>
              </tr>
            </thead>
            <tbody>
              {past.isLoading && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-muted-foreground">
                    Loading batches…
                  </td>
                </tr>
              )}
              {past.error && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-destructive">
                    {(past.error as Error).message}
                  </td>
                </tr>
              )}
              {past.data?.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-muted-foreground">
                    No completed batches yet. Finish processing {liveBatchId} to see it here.
                  </td>
                </tr>
              )}
              {past.data?.map((row) => {
                const label = inspectionApprovalLabel(row);
                return (
                  <tr
                    key={row.batch_id}
                    onClick={() => {
                      setSelectedId(row.batch_id);
                      setLookupInput(row.batch_id);
                      setLookupError("");
                    }}
                    className={`cursor-pointer border-b border-border/60 transition-colors hover:bg-muted/50 ${
                      selectedId === row.batch_id ? "bg-muted/50" : ""
                    }`}
                  >
                    <td className="py-3 pr-4 font-semibold text-soil">{row.batch_id}</td>
                    <td className="py-3 pr-4">{fmtDate(row.completed_at)}</td>
                    <td className="py-3 pr-4">{fmtNum(row.final_weight_kg, "kg")}</td>
                    <td className="py-3 pr-4">{fmtNum(row.avg_temperature, "°C")}</td>
                    <td className="py-3 pr-4">{fmtNum(row.avg_moisture, "%")}</td>
                    <td className="py-3 pr-4">
                      <p className={`font-medium ${inspectionTone(row.inspection_result)}`}>
                        {label.inspection}
                      </p>
                      <p className="text-xs text-muted-foreground">{label.approval}</p>
                    </td>
                    <td className="py-3">
                      <p className="font-medium">{marketplaceLabel(row.status)}</p>
                      {row.status === "listed" && row.price_per_kg !== null && (
                        <p className="text-xs text-muted-foreground">₹{row.price_per_kg}/kg</p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {selectedId && (
          <div
            className="mt-5 rounded-lg border border-border bg-background p-4 sm:p-5"
            aria-live="polite"
          >
            {selected.isLoading && (
              <p className="text-sm text-muted-foreground">Loading {selectedId}…</p>
            )}
            {selected.error && (
              <p className="text-sm text-destructive">{(selected.error as Error).message}</p>
            )}
            {batch && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="text-lg font-semibold text-soil">{batch.batch_id}</h3>
                    <StatusBadge status={batch.status} />
                    {batch.waste_types.map((type) => (
                      <Badge key={type} variant="secondary" className="font-normal">
                        {type.replace(/_/g, " ")}
                      </Badge>
                    ))}
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedId(null)}>
                    Close
                  </Button>
                </div>

                <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <Detail label="Started" value={fmtDate(batch.started_at)} />
                  <Detail label="Completed" value={fmtDate(batch.completed_at)} />
                  <Detail label="Final weight" value={fmtNum(batch.final_weight_kg, "kg")} />
                  <Detail
                    label="Avg temp / moisture"
                    value={`${fmtNum(batch.avg_temperature, "°C")} · ${fmtNum(batch.avg_moisture, "%")}`}
                  />
                  <Detail
                    label="Inspection"
                    value={
                      batch.inspection_result
                        ? `${batch.inspection_result === "pass" ? "Passed" : "Failed"} · ${fmtDate(batch.inspected_at)}`
                        : "Not inspected"
                    }
                    note={batch.inspection_notes}
                  />
                  <Detail
                    label="Sensor snapshot at inspection"
                    value={
                      batch.inspection_snapshot
                        ? `${fmtNum(batch.inspection_snapshot.temperature ?? null, "°C")} · ${fmtNum(batch.inspection_snapshot.moisture ?? null, "%")} · ${fmtNum(batch.inspection_snapshot.weight_kg ?? null, "kg")}`
                        : "—"
                    }
                  />
                  <Detail
                    label="Admin decision"
                    value={
                      batch.approval_decision
                        ? `${batch.approval_decision === "approved" ? "Approved" : "Rejected"} · ${fmtDate(batch.approved_at)}`
                        : "Pending"
                    }
                    note={batch.approval_notes}
                  />
                  <Detail
                    label="Inventory / marketplace"
                    value={
                      batch.status === "sold"
                        ? `Sold · ${fmtDate(batch.sold_at)}`
                        : batch.status === "listed"
                          ? `Listed · ₹${batch.price_per_kg}/kg`
                          : batch.inventory_at
                            ? `In inventory · ${fmtDate(batch.inventory_at)}`
                            : "—"
                    }
                  />
                </dl>

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  {actions.map((action) => (
                    <Button
                      key={action}
                      size="sm"
                      variant={action === "reject" || action === "unlist" ? "outline" : "default"}
                      disabled={run.isPending}
                      onClick={() => startAction(action)}
                    >
                      {ACTION_LABEL[action]}
                    </Button>
                  ))}
                  {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
                </div>
                {!dialog && actionError && (
                  <p role="alert" className="mt-3 text-sm text-destructive">
                    {actionError}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent>
          <form onSubmit={submitDialog} className="space-y-4">
            <DialogHeader>
              <DialogTitle>
                {dialog === "register" && "Register a new batch"}
                {dialog === "inspect" && `Inspect ${batch?.batch_id ?? ""}`}
                {dialog === "approve" && `Approve ${batch?.batch_id ?? ""}`}
                {dialog === "reject" && `Reject ${batch?.batch_id ?? ""}`}
                {dialog === "list" && `List ${batch?.batch_id ?? ""} on the marketplace`}
              </DialogTitle>
              <DialogDescription>
                {dialog === "register" &&
                  "Start tracking a batch. Its sensor readings are matched by batch ID."}
                {dialog === "inspect" &&
                  "The latest sensor reading is saved with your inspection. Check it against the targets first."}
                {dialog === "approve" && "Approving lets you move this batch into inventory."}
                {dialog === "reject" && "A rejected batch cannot be sold."}
                {dialog === "list" && "Buyers will see this batch and its price."}
              </DialogDescription>
            </DialogHeader>

            {dialog === "register" && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="new-batch-id">Batch ID</Label>
                  <Input
                    id="new-batch-id"
                    required
                    value={newBatchId}
                    onChange={(e) => setNewBatchId(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-batch-waste">Waste types (comma separated)</Label>
                  <Input
                    id="new-batch-waste"
                    value={newWaste}
                    onChange={(e) => setNewWaste(e.target.value)}
                  />
                </div>
              </>
            )}

            {dialog === "inspect" && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Result</legend>
                {(["pass", "fail"] as const).map((value) => (
                  <label key={value} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="inspection-result"
                      checked={inspectionResult === value}
                      onChange={() => setInspectionResult(value)}
                    />
                    {value === "pass"
                      ? "Pass — readings are within targets"
                      : "Fail — readings are out of range"}
                  </label>
                ))}
              </fieldset>
            )}

            {dialog === "list" && (
              <div className="space-y-1.5">
                <Label htmlFor="list-price">Price per kg (₹)</Label>
                <Input
                  id="list-price"
                  type="number"
                  min="0"
                  step="0.5"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
            )}

            {(dialog === "inspect" || dialog === "approve" || dialog === "reject") && (
              <div className="space-y-1.5">
                <Label htmlFor="action-notes">Notes (optional)</Label>
                <textarea
                  id="action-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </div>
            )}

            {actionError && (
              <p role="alert" className="text-sm text-destructive">
                {actionError}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={run.isPending}
                variant={dialog === "reject" ? "destructive" : "default"}
              >
                {run.isPending ? "Saving…" : dialog === "register" ? "Register" : "Confirm"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Detail({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium">{value}</dd>
      {note && <dd className="mt-0.5 text-xs text-muted-foreground">“{note}”</dd>}
    </div>
  );
}
