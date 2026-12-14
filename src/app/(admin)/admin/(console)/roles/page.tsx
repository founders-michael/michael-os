import { cache } from "react";
import { Check, Minus } from "lucide-react";
import { recordDenied, requireAdminPage, resolveAdmin, currentRequestMeta } from "@/lib/admin/admin-context";
import { ADMIN_PERMISSIONS, can, canDecideApproval, SUPER_ADMIN } from "@/lib/admin/permissions";
import { approvalQuerySchema, listAdmins, listApprovals, listRoles } from "@/lib/admin/roles-service";
import { formatDate, formatDateTime, formatRelative } from "@/lib/admin/format";
import { PageHeader, Tabs, activeTab } from "@/components/admin/ui/page-header";
import { Badge, Callout, Card, EmptyState } from "@/components/admin/ui/primitives";
import { LockedScreen, RequestAccess } from "@/components/admin/ui/locked";
import { UrlSelect } from "@/components/admin/ui/filters";
import { AdminRowActions, ApprovalActions, AssignAdminButton, CreateRoleButton, EditRoleButton } from "@/components/admin/screens/roles-panels";

export const instant = false;
export const metadata = { title: "Roles & Permissions" };

const TABS = [
  { key: "roles", label: "Roles" },
  { key: "admins", label: "Administrators" },
  { key: "approvals", label: "Approvals" },
  { key: "mine", label: "My permissions" },
] as const;
const CATEGORIES = [...new Set(ADMIN_PERMISSIONS.map((permission) => permission.category))];
const MFA_TONE = { enrolled: "ok", pending: "warn", locked: "bad" } as const;

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function AdminRolesPage({ searchParams }: PageProps) {
  const { actor } = await requireAdminPage();
  const params = await searchParams;
  const tab = activeTab(TABS, params.tab);
  const manage = can(actor, "roles.manage");
  // Who holds console access, and their MFA state, is for those who manage or audit it.
  const oversight = manage || can(actor, "audit.read");
  const pendingCount = oversight ? (await listApprovals(approvalQuerySchema.parse({ limit: 1 }))).total : undefined;
  const header = <>
    <PageHeader title="Roles & Permissions" description="Who may do what in the console. Nobody changes their own access, Super Admin is set from the command line only, and restricted permissions need a second approver."
      actions={tab === "roles" ? <CreateRoleButton roles={await listRolesOnce()} allowed={manage} /> : tab === "admins" ? <AssignAdminButton roles={await listRolesOnce()} allowed={manage} /> : undefined} />
    <Tabs label="Roles sections" basePath="/admin/roles" active={tab} tabs={TABS.map((item) => item.key === "approvals" && pendingCount !== undefined ? { ...item, count: pendingCount } : item)} />
  </>;

  if ((tab === "admins" || tab === "approvals") && !oversight) {
    await recordDenied(await resolveAdmin(), `admin.screen.roles.${tab}`, "access", await currentRequestMeta(), { permission: "roles.manage" });
    return <>{header}<LockedScreen title={tab === "admins" ? "Administrators" : "Approvals"} permissions={["roles.manage", "audit.read"]} roleName={actor.roleName} /></>;
  }

  if (tab === "roles") {
    const roles = await listRolesOnce();
    return <>
      {header}
      <Card title="Roles" flush>
        <div className="adm-table-wrap"><table className="adm-table">
          <caption className="adm-sr">Roles</caption>
          <thead><tr><th>Role</th><th className="adm-hide-sm">Type</th><th className="adm-right">Admins</th><th className="adm-right">Permissions</th><th className="adm-hide-sm">Changed</th><th><span className="adm-sr">Actions</span></th></tr></thead>
          <tbody>{roles.map((role) => <tr key={role.id}>
            <td><span className="adm-cell-main"><strong>{role.name}{role.key === actor.roleKey && <> <Badge tone="brand">yours</Badge></>}</strong><span>{role.description}</span></span></td>
            <td className="adm-hide-sm">{role.system ? <Badge>system</Badge> : <Badge tone="info">custom{role.baseRoleKey ? ` · from ${roles.find((item) => item.key === role.baseRoleKey)?.name ?? role.baseRoleKey}` : ""}</Badge>}</td>
            <td className="adm-right adm-num">{role.members}</td>
            <td className="adm-right adm-num">{role.permissions.length} / {ADMIN_PERMISSIONS.length}</td>
            <td className="adm-hide-sm adm-muted adm-nowrap">{formatDate(role.updatedAt)}</td>
            <td className="adm-right"><EditRoleButton role={role} allowed={manage} ownRole={role.key === actor.roleKey} /></td>
          </tr>)}</tbody>
        </table></div>
      </Card>
      <Card title="Permission matrix" description="Restricted permissions are marked; adding one to a role waits for a second approver." flush>
        <div className="adm-matrix-wrap"><table className="adm-matrix">
          <caption className="adm-sr">Permissions held by each role</caption>
          <thead><tr><th scope="col">Permission</th>{roles.map((role) => <th key={role.id} scope="col">{role.name}</th>)}</tr></thead>
          <tbody>{CATEGORIES.map((category) => [
            <tr key={category} className="adm-group-row"><th scope="rowgroup" colSpan={roles.length + 1}>{category}</th></tr>,
            ...ADMIN_PERMISSIONS.filter((permission) => permission.category === category).map((permission) => <tr key={permission.key}>
              <th scope="row"><span className="adm-cell-main"><strong className="adm-mono">{permission.key}{permission.restricted && <> <Badge tone="warn">restricted</Badge></>}</strong><span>{permission.label}</span></span></th>
              {roles.map((role) => {
                const has = role.permissions.includes(permission.key);
                return <td key={role.id}>{has ? <Check size={16} className="adm-matrix-yes" aria-label={`${role.name} has ${permission.key}`} /> : <Minus size={16} className="adm-matrix-no" aria-label={`${role.name} does not have ${permission.key}`} />}</td>;
              })}
            </tr>),
          ])}</tbody>
        </table></div>
      </Card>
    </>;
  }

  if (tab === "admins") {
    const [admins, roles] = await Promise.all([listAdmins(), listRolesOnce()]);
    const pending = admins.filter((admin) => admin.mfa !== "enrolled").length;
    return <>
      {header}
      {pending > 0 && <Callout tone="warn" title={`${pending} admin${pending > 1 ? "s" : ""} without a working authenticator`}>They cannot open the console until they set one up on their next visit.</Callout>}
      <Card flush>
        {admins.length === 0 ? <EmptyState title="No administrators" /> : <div className="adm-table-wrap"><table className="adm-table">
          <caption className="adm-sr">Administrators</caption>
          <thead><tr><th>Admin</th><th>Role</th><th>MFA</th><th className="adm-hide-sm">Last verified</th><th className="adm-hide-sm">Since</th><th><span className="adm-sr">Actions</span></th></tr></thead>
          <tbody>{admins.map((admin) => <tr key={admin.userId}>
            <td><span className="adm-cell-main"><strong>{admin.name || admin.email}</strong><span>{admin.email}</span></span></td>
            <td><Badge tone={admin.roleKey === SUPER_ADMIN ? "brand" : "neutral"}>{admin.roleName}</Badge></td>
            <td><Badge tone={MFA_TONE[admin.mfa]} dot>{admin.mfa === "pending" ? "not set up" : admin.mfa}</Badge></td>
            <td className="adm-hide-sm">{admin.lastVerifiedAt ? <span title={formatDateTime(admin.lastVerifiedAt)}>{formatRelative(admin.lastVerifiedAt)}</span> : <span className="adm-muted">never</span>}</td>
            <td className="adm-hide-sm adm-muted adm-nowrap">{formatDate(admin.assignedAt)}{admin.viaCli ? " · CLI" : ""}</td>
            <td className="adm-right"><AdminRowActions admin={admin} roles={roles} allowed={manage} self={admin.userId === actor.userId} /></td>
          </tr>)}</tbody>
        </table></div>}
      </Card>
    </>;
  }

  if (tab === "approvals") {
    const parsed = approvalQuerySchema.safeParse({ status: one(params.status) || undefined, page: one(params.page) || undefined });
    const approvals = await listApprovals(parsed.success ? parsed.data : approvalQuerySchema.parse({}));
    const blocked = (row: (typeof approvals.rows)[number]) => {
      if (row.requestedById === actor.userId) return "Your request";
      if (row.subjectId === actor.userId) return "About your access";
      if (row.roleKey && row.roleKey === actor.roleKey) return "Your role: someone outside it decides";
      return canDecideApproval(actor, { requestedById: row.requestedById, roleKey: row.roleKey }) ? null : "Needs roles.manage";
    };
    return <>
      {header}
      <Card flush>
        <div className="adm-toolbar"><UrlSelect param="status" label="Status" allLabel="Pending" options={[{ value: "APPROVED", label: "Approved" }, { value: "REJECTED", label: "Rejected" }, { value: "CANCELLED", label: "Cancelled" }]} /></div>
        {approvals.rows.length === 0 ? <EmptyState title="Nothing here">Requests for restricted permissions and roles appear here for a second admin to decide.</EmptyState> : <div className="adm-table-wrap"><table className="adm-table">
          <caption className="adm-sr">Approval requests</caption>
          <thead><tr><th>Request</th><th className="adm-hide-sm">Asked by</th><th className="adm-hide-sm">Reason</th><th>When</th><th>{approvals.rows[0]?.status === "PENDING" ? <span className="adm-sr">Actions</span> : "Decision"}</th></tr></thead>
          <tbody>{approvals.rows.map((row) => <tr key={row.id}>
            <td><span className="adm-cell-main"><strong>{row.summary}</strong><span>{row.kind === "ADMIN_ASSIGNMENT" ? "Administrator role" : <span className="adm-mono">{row.permission}</span>}</span></span></td>
            <td className="adm-hide-sm">{row.requestedBy}</td>
            <td className="adm-hide-sm"><span className="adm-clamp">{row.reason}</span></td>
            <td title={formatDateTime(row.createdAt)}>{formatRelative(row.createdAt)}</td>
            <td className="adm-right">{row.status === "PENDING"
              ? <ApprovalActions approval={{ id: row.id, summary: row.summary }} allowed={manage} blockedReason={blocked(row)} />
              : <span className="adm-cell-main" style={{ textAlign: "left" }}><Badge tone={row.status === "APPROVED" ? "ok" : "neutral"}>{row.status.toLowerCase()}</Badge><span>{row.decidedBy ?? "—"}{row.decisionNote ? ` · ${row.decisionNote}` : ""}</span></span>}</td>
          </tr>)}</tbody>
        </table></div>}
      </Card>
    </>;
  }

  const held = new Set(actor.permissions);
  return <>
    {header}
    <Card title={`${actor.roleName}: ${held.size} of ${ADMIN_PERMISSIONS.length} permissions`} description="What your role allows. Ask for anything else: another admin, outside your role, decides.">
      <div className="adm-stack" style={{ gap: 18 }}>{CATEGORIES.map((category) => <section key={category}>
        <h3 className="adm-muted" style={{ fontSize: 12, fontWeight: 600, margin: "0 0 6px" }}>{category}</h3>
        <ul className="adm-list" style={{ margin: 0 }}>{ADMIN_PERMISSIONS.filter((permission) => permission.category === category).map((permission) => <li key={permission.key}>
          <div className="adm-list-main"><strong style={{ fontWeight: 500 }} className="adm-mono">{permission.key}{permission.restricted && <> <Badge tone="warn">restricted</Badge></>}</strong><span>{permission.label}</span></div>
          {held.has(permission.key) ? <Badge tone="ok" dot>granted</Badge> : <RequestAccess permission={permission.key} variant="link" />}
        </li>)}</ul>
      </section>)}</div>
    </Card>
  </>;
}

/** One roles read per request, shared by the header action and the tab (React's per-request cache). */
const listRolesOnce = cache(listRoles);
