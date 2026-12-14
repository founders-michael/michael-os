/**
 * The admin console's permission rules. Pure: no database, no session.
 *
 * Every admin API handler checks one of these keys on the server, and the UI
 * reads the same `can()` so a locked control and a refused request always
 * agree. Roles are rows (`AdminRole`); the seven system roles are inserted by
 * migration from `ADMIN_ROLE_DEFAULTS`, and `admin-permissions.test.ts` keeps
 * the migration equal to this file.
 */

export const ADMIN_PERMISSIONS = [
  { key: "users.read", category: "People", label: "View users", restricted: false },
  { key: "users.suspend", category: "People", label: "Suspend and reactivate users", restricted: false },
  { key: "users.impersonate", category: "People", label: "Read-only view as a user", restricted: true },
  { key: "users.export", category: "People", label: "Export user lists", restricted: true },
  { key: "support.manage", category: "People", label: "Answer and manage support tickets", restricted: false },
  { key: "features.manage", category: "Product", label: "Manage features and entitlements", restricted: false },
  { key: "config.manage", category: "Product", label: "Publish product and platform configuration", restricted: true },
  { key: "ai.read", category: "Michael Intelligence", label: "View AI operations", restricted: false },
  { key: "ai.prompts", category: "Michael Intelligence", label: "Edit and publish prompts", restricted: false },
  { key: "ai.models", category: "Michael Intelligence", label: "Change providers and model routing", restricted: true },
  { key: "ai.tools", category: "Michael Intelligence", label: "Enable tools and set approval policy", restricted: false },
  { key: "ai.budget", category: "Michael Intelligence", label: "Set AI budgets and throttling", restricted: false },
  { key: "billing.read", category: "Business", label: "View subscriptions and billing", restricted: false },
  { key: "billing.refund", category: "Business", label: "Approve refunds", restricted: true },
  { key: "billing.plans", category: "Business", label: "Change plans and prices", restricted: true },
  { key: "notify.send", category: "Engagement", label: "Send notifications and campaigns", restricted: false },
  { key: "templates.publish", category: "Engagement", label: "Publish email templates", restricted: false },
  { key: "ops.jobs", category: "Operations", label: "Run, retry and pause jobs", restricted: false },
  { key: "ops.integrations", category: "Operations", label: "Test, rotate and disconnect integrations", restricted: true },
  { key: "ops.incidents", category: "Operations", label: "Declare and manage incidents", restricted: false },
  { key: "audit.read", category: "Trust", label: "View the audit log and sign-in history", restricted: false },
  { key: "sessions.revoke", category: "Trust", label: "Revoke admin sessions", restricted: true },
  { key: "privacy.requests", category: "Trust", label: "Approve data export and deletion requests", restricted: true },
  { key: "roles.manage", category: "Trust", label: "Manage roles and administrators", restricted: true },
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number]["key"];

export const ADMIN_PERMISSION_KEYS: readonly AdminPermission[] = ADMIN_PERMISSIONS.map((permission) => permission.key);

const RESTRICTED = new Set<string>(ADMIN_PERMISSIONS.filter((permission) => permission.restricted).map((permission) => permission.key));

export function isAdminPermission(value: string): value is AdminPermission {
  return (ADMIN_PERMISSION_KEYS as readonly string[]).includes(value);
}

export function isRestrictedPermission(permission: string) {
  return RESTRICTED.has(permission);
}

export const SUPER_ADMIN = "SUPER_ADMIN";

export const ADMIN_ROLE_DEFAULTS = [
  {
    key: SUPER_ADMIN,
    name: "Super Admin",
    description: "Every permission. Created from the command line only; the console cannot change or remove it.",
    permissions: [...ADMIN_PERMISSION_KEYS],
  },
  {
    key: "PLATFORM_ADMIN",
    name: "Platform Admin",
    description: "Runs the product: users, features, configuration, operations and messaging.",
    permissions: ["users.read", "users.suspend", "support.manage", "features.manage", "config.manage", "ai.read", "billing.read", "notify.send", "templates.publish", "ops.jobs", "ops.integrations", "ops.incidents", "audit.read"],
  },
  {
    key: "SUPPORT_ADMIN",
    name: "Support Admin",
    description: "Helps users: account lookups, suspensions and read-only view-as tied to a ticket.",
    permissions: ["users.read", "users.suspend", "users.impersonate", "support.manage", "billing.read", "notify.send"],
  },
  {
    key: "FINANCE_ADMIN",
    name: "Finance Admin",
    description: "Owns plans, prices, refunds and revenue reporting.",
    permissions: ["users.read", "billing.read", "billing.refund", "billing.plans"],
  },
  {
    key: "AI_ADMIN",
    name: "AI Admin",
    description: "Operates Michael: routing, prompts, tools, budgets and evaluation.",
    permissions: ["ai.read", "ai.prompts", "ai.models", "ai.tools", "ai.budget"],
  },
  {
    key: "SECURITY_ADMIN",
    name: "Security Admin",
    description: "Audit, sessions, privacy requests and administrator access.",
    permissions: ["users.read", "users.suspend", "users.export", "audit.read", "sessions.revoke", "privacy.requests", "roles.manage"],
  },
  {
    key: "ANALYST",
    name: "Analyst",
    description: "Read-only aggregates: engagement, AI operations and revenue.",
    permissions: ["ai.read", "billing.read"],
  },
] as const satisfies ReadonlyArray<{ key: string; name: string; description: string; permissions: readonly AdminPermission[] }>;

export type AdminActor = {
  userId: string;
  roleKey: string;
  permissions: readonly string[];
};

export function can(actor: Pick<AdminActor, "permissions"> | null | undefined, permission: AdminPermission) {
  return Boolean(actor?.permissions.includes(permission));
}

/** Which permissions a role edit adds and removes. */
export function permissionChanges(before: readonly string[], after: readonly string[]) {
  const was = new Set(before);
  const now = new Set(after);
  return {
    added: [...now].filter((key) => !was.has(key)).sort(),
    removed: [...was].filter((key) => !now.has(key)).sort(),
  };
}

export type RoleEditDecision =
  | { ok: true; apply: string[]; needsApproval: string[] }
  | { ok: false; code: "SUPER_ADMIN_IMMUTABLE" | "OWN_ROLE" | "FORBIDDEN" | "UNKNOWN_PERMISSION"; message: string };

/**
 * Whether `actor` may change `role`'s permissions to `next`.
 *
 * Super Admin never changes from the console, nobody edits the role they hold
 * (so nobody widens their own access), and an added restricted permission is
 * not applied: it goes to a second approver. Removals and ordinary additions
 * apply at once.
 */
export function decideRoleEdit(actor: AdminActor, role: { key: string; permissions: readonly string[] }, next: readonly string[]): RoleEditDecision {
  if (role.key === SUPER_ADMIN) return { ok: false, code: "SUPER_ADMIN_IMMUTABLE", message: "Super Admin cannot be changed from the console." };
  if (role.key === actor.roleKey) return { ok: false, code: "OWN_ROLE", message: "You cannot change the role you hold." };
  if (!can(actor, "roles.manage")) return { ok: false, code: "FORBIDDEN", message: "Changing roles needs roles.manage." };
  const unknown = next.find((key) => !isAdminPermission(key));
  if (unknown) return { ok: false, code: "UNKNOWN_PERMISSION", message: `Unknown permission: ${unknown}` };
  const { added } = permissionChanges(role.permissions, next);
  const needsApproval = added.filter(isRestrictedPermission);
  const apply = [...new Set(next)].filter((key) => !needsApproval.includes(key)).sort();
  return { ok: true, apply, needsApproval };
}

export type AssignmentDecision = { ok: true } | { ok: false; code: "OWN_ROLE" | "SUPER_ADMIN_IMMUTABLE" | "FORBIDDEN"; message: string };

/**
 * Whether `actor` may give `targetUserId` the role `nextRoleKey` (or remove
 * their admin access when it is null). Nobody changes their own assignment;
 * nobody gives, changes or removes Super Admin from the console.
 */
export function decideAssignment(actor: AdminActor, targetUserId: string, currentRoleKey: string | null, nextRoleKey: string | null): AssignmentDecision {
  if (targetUserId === actor.userId) return { ok: false, code: "OWN_ROLE", message: "You cannot change your own role or access." };
  if (currentRoleKey === SUPER_ADMIN || nextRoleKey === SUPER_ADMIN) return { ok: false, code: "SUPER_ADMIN_IMMUTABLE", message: "Super Admin is assigned from the command line only." };
  if (!can(actor, "roles.manage")) return { ok: false, code: "FORBIDDEN", message: "Changing administrators needs roles.manage." };
  return { ok: true };
}

/**
 * An approval is decided by someone other than the person who asked, who
 * holds the permission, and who does not hold the role being widened — or an
 * approver could grant themselves access by approving a colleague's request.
 */
export function canDecideApproval(actor: AdminActor, request: { requestedById: string; roleKey?: string | null }, permission: AdminPermission = "roles.manage") {
  if (actor.userId === request.requestedById) return false;
  if (request.roleKey && request.roleKey === actor.roleKey) return false;
  return can(actor, permission);
}

/**
 * A new role starts from a base role's permissions minus every restricted
 * one: restricted access is never copied, it is granted through approval.
 */
export function permissionsForNewRole(basePermissions: readonly string[]) {
  return basePermissions.filter((key) => isAdminPermission(key) && !isRestrictedPermission(key)).sort();
}

export const ADMIN_ROLE_LABEL: Record<string, string> = Object.fromEntries(ADMIN_ROLE_DEFAULTS.map((role) => [role.key, role.name]));
