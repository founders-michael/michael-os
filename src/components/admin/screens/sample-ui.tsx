"use client";

import { toast } from "sonner";
import { ConfirmDialog, type ConfirmDialogProps } from "@/components/admin/ui/confirm-dialog";
import { Callout, SampleBadge } from "@/components/admin/ui/primitives";

/** At the top of a screen whose source does not exist yet: what is missing, and that nothing here is real. */
export function SampleNotice({ needs, what }: { needs: string; what: string }) {
  return <Callout tone="warn" title={<span className="adm-row" style={{ gap: 8 }}>Nothing on this screen is real <SampleBadge source={needs} /></span>}>{what} The names are invented. Buttons show how each step will work: nothing is charged, sent, saved or written to the audit log, and a reload puts everything back. It needs {needs}.</Callout>;
}

/** The console's confirmation on sample data. It says so where the reason would be recorded, because here it is not. */
export function SampleConfirm({ done, onDone, ...dialog }: Omit<ConfirmDialogProps, "onConfirm" | "reasonLabel"> & { done: string; onDone: (reason: string) => string | null | void }) {
  return <ConfirmDialog {...dialog} reasonLabel="Reason (sample: not recorded)" onConfirm={async ({ reason }) => {
    const problem = onDone(reason);
    if (problem) return problem;
    toast.info(`Sample only. ${done}`);
    return null;
  }} />;
}
