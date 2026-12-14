import { ADMIN_PERMISSION_KEYS, ADMIN_ROLE_DEFAULTS, isAdminPermission, SUPER_ADMIN } from "@/lib/admin/permissions";

/** Marks the migration statement that seeds the system roles; the newest one must equal `systemRoleSeedSql()`. */
export const SYSTEM_ROLE_SEED_MARKER = "-- admin-system-roles";

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

/**
 * The INSERT that creates the seven system roles. Generated, never hand-edited:
 * `admin-permissions.test.ts` fails if the newest seed in prisma/migrations
 * differs. Re-running it is harmless (ON CONFLICT DO NOTHING), so a later
 * default only reaches roles created after it — existing roles are edited in
 * the console, through approval where a permission is restricted.
 */
export function systemRoleSeedSql() {
  const rows = ADMIN_ROLE_DEFAULTS.map((role) => `  (${[
    quote(`system-${role.key.toLowerCase().replaceAll("_", "-")}`),
    quote(role.key),
    quote(role.name),
    quote(role.description),
    `ARRAY[${role.permissions.map(quote).join(", ")}]::TEXT[]`,
    "true",
  ].join(", ")}, CURRENT_TIMESTAMP)`);
  return `${SYSTEM_ROLE_SEED_MARKER}\nINSERT INTO "AdminRole" ("id", "key", "name", "description", "permissions", "system", "updatedAt") VALUES\n${rows.join(",\n")}\nON CONFLICT ("key") DO NOTHING;\n`;
}

/** What a role may do. Super Admin is every permission, including ones added after it was seeded. */
export function effectivePermissions(role: { key: string; permissions: readonly string[] }): string[] {
  if (role.key === SUPER_ADMIN) return [...ADMIN_PERMISSION_KEYS];
  return role.permissions.filter(isAdminPermission);
}
