"use client";

import { useState } from "react";
import { Eraser } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { TextField } from "@/components/admin/ui/fields";
import { Guarded } from "@/components/admin/ui/locked";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { confirmPhrases } from "@/lib/admin/confirmations";

/** Erases what one person asked Michael to remember. Nothing about it is shown before or after, only how much there was. */
export function PurgeMemories({ allowed }: { allowed: boolean }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [reference, setReference] = useState("");
  const { run } = useAdminAction();
  return <>
    <Guarded allowed={allowed} permission="privacy.requests" label="Erase memories"><button type="button" className="adm-btn adm-btn-danger" onClick={() => { setEmail(""); setReference(""); setOpen(true); }}><Eraser aria-hidden="true" />Erase memories</button></Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} title="Erase what Michael remembers about someone" tone="danger" confirmLabel="Erase now" phrase={confirmPhrases.purgeMemories()}
      consequences={["Every memory they saved, with all earlier versions, and their My Context", "At once, with no grace period and no way back", "Their tasks, goals, habits and conversations stay"]}
      onConfirm={async ({ reason, confirmation }) => {
        if (!email.trim() || !reference.trim()) return "Give the account's email and the ticket or request it came with.";
        const result = await run<{ memories: number; context: boolean }>("/api/admin/ai/memory-purge", { body: { email: email.trim(), reference: reference.trim(), reason, confirmation } });
        if (!result.ok) return result.error;
        toast.success(`Erased ${result.data.memories} ${result.data.memories === 1 ? "memory version" : "memory versions"}${result.data.context ? " and their My Context" : ""}.`);
        return null;
      }}>
      <TextField label="Account email" type="email" value={email} onChange={setEmail} maxLength={320} autoComplete="off" />
      <TextField label="Ticket or request" value={reference} onChange={setReference} maxLength={80} placeholder="Ticket #1042" help="The person has to have asked. This is kept in the audit log." />
    </ConfirmDialog>
  </>;
}
