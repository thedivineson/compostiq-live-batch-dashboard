import { useQuery } from "@tanstack/react-query";
import { LogOut, Sprout, Store } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchMarketplaceBatches, ROLE_LABEL } from "@/lib/batches";

/** What a buyer sees: only unsold batches the society admin has listed. Read-only. */
export function MarketplaceView({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["batches", "marketplace"],
    queryFn: fetchMarketplaceBatches,
    refetchInterval: 15_000,
  });

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Sprout className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-lg font-semibold leading-tight">compostIQ</p>
              <p className="text-xs text-muted-foreground">Marketplace</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-muted-foreground sm:inline">{email}</span>
            <Badge variant="secondary">{ROLE_LABEL.buyer}</Badge>
            <Button variant="outline" size="sm" onClick={onSignOut}>
              <LogOut aria-hidden="true" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl px-4 pb-10 pt-8 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-md bg-leaf-soft text-leaf">
            <Store className="size-4" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold">Available compost</h1>
            <p className="text-sm text-muted-foreground">
              Inspected and approved batches that are still unsold
            </p>
          </div>
        </div>

        {isLoading && <p className="mt-8 text-sm text-muted-foreground">Loading batches…</p>}
        {error && <p className="mt-8 text-sm text-destructive">{(error as Error).message}</p>}
        {data?.length === 0 && (
          <p className="mt-8 rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            Nothing is listed right now. Check back soon.
          </p>
        )}

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data?.map((batch) => (
            <article
              key={batch.batch_id}
              className="rounded-lg border border-border bg-card p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-lg font-semibold text-soil">{batch.batch_id}</h2>
                <p className="text-right text-lg font-semibold text-leaf">
                  ₹{batch.price_per_kg}
                  <span className="text-xs font-normal text-muted-foreground"> /kg</span>
                </p>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {batch.final_weight_kg !== null
                  ? `${Number(batch.final_weight_kg).toFixed(1)} kg available`
                  : "Quantity on request"}
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {batch.waste_types.map((type) => (
                  <Badge key={type} variant="secondary" className="font-normal">
                    {type.replace(/_/g, " ")}
                  </Badge>
                ))}
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-3 text-xs">
                <div>
                  <dt className="text-muted-foreground">Avg temp</dt>
                  <dd className="font-medium">
                    {batch.avg_temperature !== null
                      ? `${Number(batch.avg_temperature).toFixed(1)} °C`
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Avg moisture</dt>
                  <dd className="font-medium">
                    {batch.avg_moisture !== null
                      ? `${Number(batch.avg_moisture).toFixed(1)} %`
                      : "—"}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-leaf">Inspected &amp; approved</p>
            </article>
          ))}
        </div>
      </div>
    </main>
  );
}
