"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

export type AdminActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string; code?: string; status: number };

/**
 * Calls an admin API and refreshes the server-rendered page on success. Never
 * optimistic: every admin write can be refused on authorization, and the
 * screen must not show a change the server did not make (CLAUDE.md §9.5).
 */
export function useAdminAction() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [, startTransition] = useTransition();

  const run = useCallback(async <T,>(url: string, init: { method?: "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown; success?: string; refresh?: boolean } = {}): Promise<AdminActionResult<T>> => {
    setPending(true);
    try {
      const response = await fetch(url, {
        method: init.method ?? "POST",
        headers: { "content-type": "application/json" },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = typeof payload?.error === "string" ? payload.error : "The action was not completed.";
        return { ok: false, error, code: payload?.code, status: response.status };
      }
      if (init.success) toast.success(init.success);
      if (init.refresh !== false) startTransition(() => router.refresh());
      return { ok: true, data: payload as T };
    } catch {
      return { ok: false, error: "Could not reach the server. Check your connection and try again.", status: 0 };
    } finally {
      setPending(false);
    }
  }, [router]);

  return { run, pending };
}
