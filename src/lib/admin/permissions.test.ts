import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN_PERMISSION_KEYS, ADMIN_ROLE_DEFAULTS, can, canDecideApproval, decideAssignment, decideRoleEdit, isRestrictedPermission, permissionChanges, permissionsForNewRole, SUPER_ADMIN, type AdminActor } from "@/lib/admin/permissions";
import { effectivePermissions } from "@/lib/admin/role-seed";

const security: AdminActor = { userId: "u-sec", roleKey: "SECURITY_ADMIN", permissions: effectivePermissions(ADMIN_ROLE_DEFAULTS.find((role) => role.key === "SECURITY_ADMIN")!) };
const support: AdminActor = { userId: "u-sup", roleKey: "SUPPORT_ADMIN", permissions: effectivePermissions(ADMIN_ROLE_DEFAULTS.find((role) => role.key === "SUPPORT_ADMIN")!) };
const superAdmin: AdminActor = { userId: "u-super", roleKey: SUPER_ADMIN, permissions: effectivePermissions({ key: SUPER_ADMIN, permissions: [] }) };

test("the spec's 23 permission keys and support.manage, each once", () => {
  // The spec has a Customer Support screen but no key for answering it, so one was added.
  const spec = ADMIN_PERMISSION_KEYS.filter((key) => key !== "support.manage");
  assert.equal(spec.length, 23);
  assert.equal(new Set(ADMIN_PERMISSION_KEYS).size, 24);
  for (const key of ["users.read", "users.impersonate", "roles.manage", "privacy.requests", "sessions.revoke"]) assert.ok(ADMIN_PERMISSION_KEYS.includes(key as never));
});

test("seven roles; Super Admin holds every permission, including ones added later", () => {
  assert.deepEqual(ADMIN_ROLE_DEFAULTS.map((role) => role.key), ["SUPER_ADMIN", "PLATFORM_ADMIN", "SUPPORT_ADMIN", "FINANCE_ADMIN", "AI_ADMIN", "SECURITY_ADMIN", "ANALYST"]);
  assert.deepEqual(effectivePermissions({ key: SUPER_ADMIN, permissions: [] }), [...ADMIN_PERMISSION_KEYS]);
  assert.ok(ADMIN_PERMISSION_KEYS.every((key) => can(superAdmin, key)));
});

test("a stored permission the code no longer knows grants nothing", () => {
  assert.deepEqual(effectivePermissions({ key: "ANALYST", permissions: ["ai.read", "everything.please"] }), ["ai.read"]);
});

test("can() is false for a missing actor and a missing permission", () => {
  assert.equal(can(null, "users.read"), false);
  assert.equal(can(support, "roles.manage"), false);
  assert.equal(can(support, "users.impersonate"), true);
});

test("no self-escalation: nobody edits the role they hold, even with roles.manage", () => {
  const decision = decideRoleEdit(security, { key: "SECURITY_ADMIN", permissions: security.permissions }, [...security.permissions, "billing.refund"]);
  assert.deepEqual(decision.ok ? null : decision.code, "OWN_ROLE");
});

test("no self-escalation: nobody changes their own assignment", () => {
  const decision = decideAssignment(security, security.userId, "SECURITY_ADMIN", "PLATFORM_ADMIN");
  assert.equal(decision.ok ? null : decision.code, "OWN_ROLE");
  const removal = decideAssignment(security, security.userId, "SECURITY_ADMIN", null);
  assert.equal(removal.ok ? null : removal.code, "OWN_ROLE");
});

test("Super Admin is immutable from the console, even for a Super Admin", () => {
  const edit = decideRoleEdit(superAdmin, { key: SUPER_ADMIN, permissions: [] }, []);
  assert.equal(edit.ok ? null : edit.code, "SUPER_ADMIN_IMMUTABLE");
  assert.equal((decideAssignment(superAdmin, "u-other", null, SUPER_ADMIN) as { code?: string }).code, "SUPER_ADMIN_IMMUTABLE");
  assert.equal((decideAssignment(superAdmin, "u-other", SUPER_ADMIN, "ANALYST") as { code?: string }).code, "SUPER_ADMIN_IMMUTABLE");
  assert.equal((decideAssignment(superAdmin, "u-other", SUPER_ADMIN, null) as { code?: string }).code, "SUPER_ADMIN_IMMUTABLE");
});

test("editing roles needs roles.manage", () => {
  const decision = decideRoleEdit(support, { key: "ANALYST", permissions: ["ai.read"] }, ["ai.read", "billing.read"]);
  assert.equal(decision.ok ? null : decision.code, "FORBIDDEN");
  assert.equal((decideAssignment(support, "u-other", null, "ANALYST") as { code?: string }).code, "FORBIDDEN");
});

test("an added restricted permission waits for a second approver; ordinary changes apply", () => {
  const decision = decideRoleEdit(security, { key: "ANALYST", permissions: ["ai.read", "billing.read"] }, ["ai.read", "audit.read", "billing.refund"]);
  assert.ok(decision.ok);
  assert.deepEqual(decision.needsApproval, ["billing.refund"]);
  assert.deepEqual(decision.apply, ["ai.read", "audit.read"]);
});

test("a restricted permission the role already has is kept without approval", () => {
  const decision = decideRoleEdit(security, { key: "FINANCE_ADMIN", permissions: ["billing.read", "billing.refund"] }, ["billing.read", "billing.refund"]);
  assert.ok(decision.ok);
  assert.deepEqual(decision.needsApproval, []);
  assert.deepEqual(decision.apply, ["billing.read", "billing.refund"]);
});

test("unknown permission keys are refused", () => {
  const decision = decideRoleEdit(security, { key: "ANALYST", permissions: [] }, ["root"]);
  assert.equal(decision.ok ? null : decision.code, "UNKNOWN_PERMISSION");
});

test("an approval needs someone else, with the permission, outside the role being widened", () => {
  assert.equal(canDecideApproval(security, { requestedById: security.userId, roleKey: "ANALYST" }), false);
  assert.equal(canDecideApproval(support, { requestedById: "u-other", roleKey: "ANALYST" }), false);
  assert.equal(canDecideApproval(security, { requestedById: "u-other", roleKey: "SECURITY_ADMIN" }), false);
  assert.equal(canDecideApproval(security, { requestedById: "u-other", roleKey: "ANALYST" }), true);
});

test("a new role never copies a restricted permission", () => {
  const fromSecurity = permissionsForNewRole(security.permissions);
  assert.ok(fromSecurity.every((key) => !isRestrictedPermission(key)));
  assert.ok(fromSecurity.includes("users.read"));
  assert.ok(!fromSecurity.includes("roles.manage"));
});

test("permissionChanges lists additions and removals", () => {
  assert.deepEqual(permissionChanges(["a", "b"], ["b", "c"]), { added: ["c"], removed: ["a"] });
});
