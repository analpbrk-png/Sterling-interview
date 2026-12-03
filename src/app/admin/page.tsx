"use client";
import { useProgressRows } from "@/components/admin/use-progress-rows";
import { useAction } from "@/lib/use-action";
import { useFlash } from "@/lib/flash";
import { useAiMode } from "@/components/admin/local-ai";
import { DashboardView } from "@/components/admin/dashboard-view";
import { LoadError, Loading } from "@/components/ui";

export default function AdminDashboard() {
  const { mode } = useAiMode();
  const [pageFlash] = useFlash();
  const { run, busy, flash } = useAction();
  const { data: rows, error, loading, reload } = useProgressRows();
  if (loading && !rows) return <Loading />;
  if (error || !rows) return <LoadError error={error ?? "Not found"} onRetry={reload} />;
  return <DashboardView rows={rows} mode={mode} flash={flash ?? pageFlash} busy={busy}
    run={(fn) => run(async () => { const m = await fn(); await reload(); return m; })} />;
}

