/** The audit log's categories. Pure, so the browser's filters can list them without the writer's server imports. */
export const AUDIT_CATEGORIES = ["access", "users", "features", "config", "ai", "billing", "notifications", "templates", "ops", "security", "privacy", "roles", "support"] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];
