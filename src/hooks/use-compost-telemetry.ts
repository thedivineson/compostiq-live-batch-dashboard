import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export type TelemetryRow = Tables<"compost_telemetry">;

/** Polls the newest rows for a batch (realtime is not enabled on this table). Oldest first. */
export function useCompostTelemetry(batchId: string, enabled: boolean) {
  const [rows, setRows] = useState<TelemetryRow[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      const { data, error } = await supabase
        .from("compost_telemetry")
        .select("*")
        .eq("batch_id", batchId)
        .order("received_at", { ascending: false })
        .limit(30);
      if (cancelled) return;
      setError(error?.message ?? "");
      if (data) setRows([...data].reverse());
    };
    void load();
    const id = window.setInterval(() => void load(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [batchId, enabled]);

  return { rows, error };
}
