"use client";

import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";

export function RunChecksButton() {
  const { run, pending } = useAdminAction();
  return <button type="button" className="adm-btn" disabled={pending} onClick={async () => {
    const result = await run("/api/admin/health", { success: "Checked every service." });
    if (!result.ok) toast.error(result.error);
  }}><RefreshCw aria-hidden="true" />{pending ? "Checking…" : "Run checks now"}</button>;
}
