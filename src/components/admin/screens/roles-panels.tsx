"use client";

import { useState } from "react";
import { toast } from "sonner";
import { KeyRound, Pencil, Plus, ShieldOff, UserMinus, UserPlus } from "lucide-react";
import { ConfirmDialog } from "@/components/admin/ui/confirm-dialog";
import { Guarded } from "@/components/admin/ui/locked";
import { useAdminAction } from "@/components/admin/ui/use-admin-action";
import { ADMIN_PERMISSIONS, SUPER_ADMIN } from "@/lib/admin/permissions";
import { confirmPhrases } from "@/lib/admin/confirmations";

export type RoleOption = { id: string; key: string; name: string; permissions: readonly string[]; system: boolean };

const CATEGORIES = [...new Set(ADMIN_PERMISSIONS.map((permission) => permission.category))];

/**
 * Checkboxes for every permission, grouped. Restricted ones are marked: added
 * to a role, they wait for a second approver instead of applying.
 */
function PermissionPicker({ value, onChange, idPrefix }: { value: ReadonlySet<string>; onChange: (next: Set<string>) => void; idPrefix: string }) {
  return <div className="adm-stack" style={{ gap: 14 }}>
    {CATEGORIES.map((category) => <fieldset key={category} style={{ border: 0, margin: 0, padding: 0 }}>
      <legend className="adm-muted" style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>{category}</legend>
      <ul className="adm-perm-list">
        {ADMIN_PERMISSIONS.filter((permission) => permission.category === category).map((permission) => {
          const id = `${idPrefix}-${permission.key}`;
          return <li key={permission.key}><label htmlFor={id}>
            <input id={id} type="checkbox" checked={value.has(permission.key)} onChange={(event) => {
              const next = new Set(value);
              if (event.target.checked) next.add(permission.key); else next.delete(permission.key);
              onChange(next);
            }} />
            <span><span className="adm-mono">{permission.key}</span>{permission.restricted && <span className="adm-badge adm-badge-warn" style={{ marginLeft: 6 }}>approval</span>}<br /><span className="adm-muted">{permission.label}</span></span>
          </label></li>;
        })}
      </ul>
    </fieldset>)}
  </div>;
}

/** Edits one role. Own role and Super Admin are shown locked with why; the server refuses both regardless. */
export function EditRoleButton({ role, allowed, ownRole }: { role: RoleOption; allowed: boolean; ownRole: boolean }) {
  const { run } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(role.permissions));
  if (role.key === SUPER_ADMIN) return <span className="adm-muted" style={{ fontSize: 12 }} title="Super Admin is changed from the command line only">Immutable</span>;
  if (ownRole) return <span className="adm-muted" style={{ fontSize: 12 }} title="Nobody edits the role they hold">Your role</span>;
  const added = [...selected].filter((key) => !role.permissions.includes(key));
  const restrictedAdded = added.filter((key) => ADMIN_PERMISSIONS.find((permission) => permission.key === key)?.restricted);
  return <>
    <Guarded allowed={allowed} permission="roles.manage" label="Edit">
      <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={() => { setSelected(new Set(role.permissions)); setOpen(true); }} aria-label={`Edit ${role.name}`}><Pencil aria-hidden="true" />Edit</button>
    </Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} wide title={`Edit ${role.name}`}
      description={restrictedAdded.length ? <>{restrictedAdded.length} restricted permission{restrictedAdded.length > 1 ? "s" : ""} will wait for another admin&apos;s approval; the rest apply when you save.</> : "Removals and ordinary additions apply when you save. Everyone holding this role is affected."}
      confirmLabel="Save role"
      onConfirm={async ({ reason }) => {
        const result = await run<{ pendingApproval: string[] }>(`/api/admin/roles/${role.id}`, { method: "PATCH", body: { permissions: [...selected].sort(), reason } });
        if (!result.ok) return result.error;
        toast.success(result.data.pendingApproval.length ? `Saved. ${result.data.pendingApproval.length} waiting for approval.` : "Role saved.");
        return null;
      }}>
      <PermissionPicker value={selected} onChange={setSelected} idPrefix={`edit-${role.key}`} />
    </ConfirmDialog>
  </>;
}

/** A custom role from a base role, minus every restricted permission (granted later through approval). */
export function CreateRoleButton({ roles, allowed }: { roles: readonly RoleOption[]; allowed: boolean }) {
  const { run } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const bases = roles.filter((role) => role.key !== SUPER_ADMIN);
  const [base, setBase] = useState(bases[0]?.key ?? "");
  return <>
    <Guarded allowed={allowed} permission="roles.manage" label="New role">
      <button type="button" className="adm-btn adm-btn-primary" onClick={() => { setName(""); setDescription(""); setBase(bases[0]?.key ?? ""); setOpen(true); }}><Plus aria-hidden="true" />New role</button>
    </Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} title="New role"
      description="Starts from a base role without its restricted permissions. Add those afterwards; each goes to a second approver."
      confirmLabel="Create role"
      onConfirm={async ({ reason }) => {
        const result = await run("/api/admin/roles", { body: { name: name.trim(), description: description.trim(), baseRoleKey: base, reason }, success: "Role created." });
        return result.ok ? null : result.error;
      }}>
      <div className="adm-field"><label htmlFor="adm-role-name">Name</label><input id="adm-role-name" className="adm-input" value={name} onChange={(event) => setName(event.target.value)} minLength={3} maxLength={60} required /></div>
      <div className="adm-field"><label htmlFor="adm-role-desc">What it is for</label><input id="adm-role-desc" className="adm-input" value={description} onChange={(event) => setDescription(event.target.value)} minLength={8} maxLength={280} required /></div>
      <div className="adm-field"><label htmlFor="adm-role-base">Start from</label>
        <select id="adm-role-base" className="adm-select" value={base} onChange={(event) => setBase(event.target.value)}>
          {bases.map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}
        </select>
      </div>
    </ConfirmDialog>
  </>;
}

/** Makes an account an admin, or moves an admin to another role. Restricted roles wait for approval (202). */
export function AssignAdminButton({ roles, allowed, target }: { roles: readonly RoleOption[]; allowed: boolean; target?: { email: string; roleKey: string } }) {
  const { run } = useAdminAction();
  const [open, setOpen] = useState(false);
  const choices = roles.filter((role) => role.key !== SUPER_ADMIN && role.key !== target?.roleKey);
  const [email, setEmail] = useState(target?.email ?? "");
  const [roleKey, setRoleKey] = useState(choices[0]?.key ?? "");
  const chosen = roles.find((role) => role.key === roleKey);
  const restricted = chosen ? chosen.permissions.filter((key) => ADMIN_PERMISSIONS.find((permission) => permission.key === key)?.restricted) : [];
  const label = target ? "Change role" : "Add admin";
  return <>
    <Guarded allowed={allowed} permission="roles.manage" label={label}>
      <button type="button" className={target ? "adm-btn adm-btn-sm adm-btn-ghost" : "adm-btn adm-btn-primary"} aria-label={target ? `Change the role of ${target.email}` : undefined}
        onClick={() => { setEmail(target?.email ?? ""); setRoleKey(choices[0]?.key ?? ""); setOpen(true); }}>
        {target ? <KeyRound aria-hidden="true" /> : <UserPlus aria-hidden="true" />}{label}
      </button>
    </Guarded>
    <ConfirmDialog open={open} onOpenChange={setOpen} title={target ? `Change the role of ${target.email}` : "Add an administrator"}
      description={target ? undefined : "The account must already exist. On their next visit to /admin they set up an authenticator app before anything else."}
      consequences={restricted.length ? [`${chosen?.name} includes restricted permissions (${restricted.join(", ")}), so this waits for another admin's approval`] : undefined}
      confirmLabel={restricted.length ? "Request approval" : target ? "Change role" : "Add admin"}
      onConfirm={async ({ reason }) => {
        const result = await run<{ applied: boolean }>("/api/admin/admins", { body: { email: email.trim(), roleKey, reason } });
        if (!result.ok) return result.error;
        toast.success(result.data.applied ? "Role assigned." : "Sent for approval. Nothing changes until another admin approves.");
        return null;
      }}>
      {!target && <div className="adm-field"><label htmlFor="adm-assign-email">Account email</label><input id="adm-assign-email" className="adm-input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={320} required autoComplete="off" /></div>}
      <div className="adm-field"><label htmlFor="adm-assign-role">Role</label>
        <select id="adm-assign-role" className="adm-select" value={roleKey} onChange={(event) => setRoleKey(event.target.value)}>
          {choices.map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}
        </select>
      </div>
    </ConfirmDialog>
  </>;
}

/** Reset authenticator and remove admin, for one row of the administrators list. */
export function AdminRowActions({ admin, roles, allowed, self }: { admin: { userId: string; email: string; roleKey: string; roleName: string }; roles: readonly RoleOption[]; allowed: boolean; self: boolean }) {
  const { run } = useAdminAction();
  const [dialog, setDialog] = useState<"mfa" | "remove" | null>(null);
  if (self) return <span className="adm-muted" style={{ fontSize: 12 }}>You</span>;
  if (admin.roleKey === SUPER_ADMIN) return <span className="adm-muted" style={{ fontSize: 12 }} title="Super Admin is changed from the command line only">Command line only</span>;
  const close = (open: boolean) => { if (!open) setDialog(null); };
  return <span className="adm-row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "nowrap" }}>
    <AssignAdminButton roles={roles} allowed={allowed} target={{ email: admin.email, roleKey: admin.roleKey }} />
    <Guarded allowed={allowed} permission="roles.manage" label="Reset MFA">
      <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={() => setDialog("mfa")} aria-label={`Reset the authenticator of ${admin.email}`}><ShieldOff aria-hidden="true" />Reset MFA</button>
    </Guarded>
    <Guarded allowed={allowed} permission="roles.manage" label="Remove">
      <button type="button" className="adm-btn adm-btn-sm adm-btn-danger" onClick={() => setDialog("remove")} aria-label={`Remove ${admin.email} as an admin`}><UserMinus aria-hidden="true" />Remove</button>
    </Guarded>
    <ConfirmDialog open={dialog === "mfa"} onOpenChange={close} title="Reset authenticator"
      description={<>Clears the authenticator of {admin.email} (a lost phone) and ends their console sessions. They set up a new one on their next visit. Check who is asking before you do this.</>}
      confirmLabel="Reset authenticator"
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/admins/${admin.userId}/mfa-reset`, { body: { reason }, success: "Authenticator reset." });
        return result.ok ? null : result.error;
      }} />
    <ConfirmDialog open={dialog === "remove"} onOpenChange={close} tone="danger" title="Remove administrator"
      description={<>{admin.email} loses console access ({admin.roleName}) now. Their LifestyleOS account is not affected.</>}
      consequences={["Their console sessions and view-as windows end", "Recorded in the audit log with your reason"]}
      phrase={confirmPhrases.removeAdmin()} confirmLabel="Remove admin"
      onConfirm={async ({ reason, confirmation }) => {
        const result = await run(`/api/admin/admins/${admin.userId}`, { method: "DELETE", body: { reason, confirmation }, success: "Administrator removed." });
        return result.ok ? null : result.error;
      }} />
  </span>;
}

/** Approve or reject one request. Shown locked when the actor may not decide it, with the reason. */
export function ApprovalActions({ approval, allowed, blockedReason }: { approval: { id: string; summary: string }; allowed: boolean; blockedReason: string | null }) {
  const { run } = useAdminAction();
  const [decision, setDecision] = useState<"APPROVE" | "REJECT" | null>(null);
  if (allowed && blockedReason) return <span className="adm-muted" style={{ fontSize: 12 }}>{blockedReason}</span>;
  return <span className="adm-row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "nowrap" }}>
    <Guarded allowed={allowed} permission="roles.manage" label="Approve">
      <button type="button" className="adm-btn adm-btn-sm adm-btn-primary" onClick={() => setDecision("APPROVE")}>Approve</button>
    </Guarded>
    {allowed && <button type="button" className="adm-btn adm-btn-sm adm-btn-ghost" onClick={() => setDecision("REJECT")}>Reject</button>}
    <ConfirmDialog open={decision !== null} onOpenChange={(open) => { if (!open) setDecision(null); }} tone={decision === "REJECT" ? "danger" : "primary"}
      title={decision === "APPROVE" ? "Approve this request" : "Reject this request"} description={approval.summary}
      consequences={decision === "APPROVE" ? ["Applies the change now", "Your note is stored with the decision and in the audit log"] : undefined}
      confirmLabel={decision === "APPROVE" ? "Approve" : "Reject"}
      onConfirm={async ({ reason }) => {
        const result = await run(`/api/admin/approvals/${approval.id}`, { body: { decision, note: reason }, success: decision === "APPROVE" ? "Approved and applied." : "Rejected." });
        return result.ok ? null : result.error;
      }} />
  </span>;
}
