"use client";

import { useState, type ReactNode } from "react";
import { Tooltip } from "radix-ui";
import { Lock, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { ADMIN_PERMISSIONS, type AdminPermission } from "@/lib/admin/permissions";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";

const permissionLabel = (permission: AdminPermission) => ADMIN_PERMISSIONS.find((item) => item.key === permission)?.label ?? permission;

/**
 * Asks for a permission to be added to the requester's role. It becomes an
 * approval request that another admin with roles.manage — who does not hold
 * this role — must decide. Nothing is granted here.
 */
export function RequestAccess({ permission, variant = "button" }: { permission: AdminPermission; variant?: "button" | "link" }) {
  const [open, setOpen] = useState(false);
  const { run } = useAdminAction();
  return <>
    <button type="button" className={variant === "link" ? "adm-btn adm-btn-ghost adm-btn-sm" : "adm-btn"} onClick={() => setOpen(true)}>
      <KeyRound aria-hidden="true" />Request access
    </button>
    <ConfirmDialog open={open} onOpenChange={setOpen} title={`Request ${permission}`}
      description={<>Ask for <strong>{permissionLabel(permission)}</strong> to be added to your role. Another admin with roles.manage, outside your role, decides; you are notified in the console.</>}
      confirmLabel="Send request"
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/access-requests", { body: { permission, reason }, refresh: false });
        if (!result.ok) return result.error;
        toast.success("Request sent for approval.");
        return null;
      }} />
  </>;
}

/** A whole screen the admin cannot open: what it needs, and how to ask. */
export function LockedScreen({ title, permissions, roleName }: { title: string; permissions: readonly AdminPermission[]; roleName: string }) {
  return <div className="adm-card"><div className="adm-locked" role="status">
    <span className="adm-icon-tile"><Lock aria-hidden="true" /></span>
    <h2>{title} is locked for your role</h2>
    <p>Your role, <strong>{roleName}</strong>, does not include {permissions.length > 1 ? "any of " : ""}{permissions.map((permission, index) => <span key={permission}>{index ? ", " : ""}<code className="adm-mono">{permission}</code></span>)}. This attempt was recorded in the audit log.</p>
    {permissions[0] && <RequestAccess permission={permissions[0]} />}
  </div></div>;
}

/**
 * An action the admin may or may not take. Allowed: the action as given.
 * Not allowed: a dashed, disabled-looking button that explains what is needed
 * and offers the request path — the server refuses the action either way.
 */
export function Guarded({ allowed, permission, children, label }: { allowed: boolean; permission: AdminPermission; children: ReactNode; label: string }) {
  const [open, setOpen] = useState(false);
  const { run } = useAdminAction();
  if (allowed) return <>{children}</>;
  return <>
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button type="button" className="adm-btn adm-btn-locked" aria-label={`${label} — needs ${permission}. Request access`} onClick={() => setOpen(true)}>
            <Lock aria-hidden="true" />{label}
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="adm-tooltip adm-layer" sideOffset={6}>Needs {permission}. Click to request access.</Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
    <ConfirmDialog open={open} onOpenChange={setOpen} title={`${label} needs ${permission}`}
      description={<>Your role cannot {label.toLowerCase()}. Ask for <strong>{permissionLabel(permission)}</strong>; another admin decides.</>}
      confirmLabel="Request access"
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/access-requests", { body: { permission, reason }, refresh: false });
        if (!result.ok) return result.error;
        toast.success("Request sent for approval.");
        return null;
      }} />
  </>;
}
