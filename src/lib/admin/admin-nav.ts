import type { AdminPermission } from "@/lib/admin/permissions";

/**
 * The console's navigation, in the spec's groups. `anyOf` is the permission
 * set that opens a screen (null: every admin); the sidebar shows a lock on
 * items the admin cannot open, and the screen itself renders its locked state
 * — the server decides either way. `ready` hides a screen until its phase
 * ships. Pure, shared by the sidebar, the command palette and the e2e test.
 */

export type AdminNavIcon =
  | "dashboard" | "health" | "users" | "support" | "engagement" | "analytics" | "features" | "config" | "notifications" | "templates"
  | "ai" | "models" | "usage" | "memory" | "billing" | "referrals" | "jobs" | "integrations" | "infrastructure"
  | "incidents" | "security" | "roles" | "settings";

export type AdminNavItem = {
  href: string;
  label: string;
  icon: AdminNavIcon;
  anyOf: readonly AdminPermission[] | null;
  description: string;
  ready: boolean;
};

export type AdminNavGroup = { label: string; items: readonly AdminNavItem[] };

/** Any one of these opens the screens that show how the platform is running. */
export const OPS_PERMISSIONS: readonly AdminPermission[] = ["ops.jobs", "ops.incidents", "ops.integrations"];

/** Any one of these opens Engagement and Analytics: aggregates only. The list of inactive accounts inside needs `users.read`. */
export const ENGAGEMENT_PERMISSIONS: readonly AdminPermission[] = ["users.read", "ai.read", "billing.read"];

/** Either opens Email Templates: one edits the words, the other sends messages written with them. */
export const TEMPLATE_PERMISSIONS: readonly AdminPermission[] = ["templates.publish", "notify.send"];

/** Either may pause Michael: the people who run him, and the people who run the platform. */
export const SWITCH_PERMISSIONS: readonly AdminPermission[] = ["ai.models", "config.manage"];

export const ADMIN_NAV: readonly AdminNavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/admin", label: "Dashboard", icon: "dashboard", anyOf: null, description: "Growth, engagement, Michael and operations at a glance", ready: true },
      { href: "/admin/health", label: "Platform Health", icon: "health", anyOf: OPS_PERMISSIONS, description: "Live service checks, jobs and open incidents", ready: true },
    ],
  },
  {
    label: "People",
    items: [
      { href: "/admin/users", label: "Users", icon: "users", anyOf: ["users.read"], description: "Accounts, access, suspension and data requests", ready: true },
      { href: "/admin/support", label: "Customer Support", icon: "support", anyOf: ["users.read"], description: "Tickets, replies and internal notes", ready: true },
      { href: "/admin/engagement", label: "User Engagement", icon: "engagement", anyOf: ENGAGEMENT_PERMISSIONS, description: "Activity, segments, retention and feature adoption", ready: true },
      { href: "/admin/analytics", label: "Analytics", icon: "analytics", anyOf: ENGAGEMENT_PERMISSIONS, description: "Registration, activation and upgrade funnels", ready: true },
    ],
  },
  {
    label: "Product",
    items: [
      { href: "/admin/features", label: "Features & Entitlements", icon: "features", anyOf: ["features.manage", "config.manage"], description: "Feature switches, rollout, plan limits, flags and betas", ready: true },
      { href: "/admin/config", label: "Product Configuration", icon: "config", anyOf: ["config.manage"], description: "New-account defaults, limits and retention, in versions", ready: true },
      { href: "/admin/notifications", label: "Notifications", icon: "notifications", anyOf: ["notify.send"], description: "Channels, opt-in and announcements", ready: true },
      { href: "/admin/templates", label: "Email Templates", icon: "templates", anyOf: TEMPLATE_PERMISSIONS, description: "The words, preview and versions of every email", ready: true },
    ],
  },
  {
    label: "Michael AI",
    items: [
      { href: "/admin/ai", label: "AI Control Center", icon: "ai", anyOf: ["ai.read"], description: "Routing, prompts, tools, checks and the kill switch", ready: true },
      { href: "/admin/ai/models", label: "Models & Tools", icon: "models", anyOf: ["ai.read"], description: "Providers, the model catalogue and the tool registry", ready: true },
      { href: "/admin/ai/usage", label: "AI Usage & Budgets", icon: "usage", anyOf: ["ai.read"], description: "Tokens, spend, alerts and throttling", ready: true },
      { href: "/admin/ai/memory", label: "Memory & Context", icon: "memory", anyOf: ["ai.read"], description: "How much Michael remembers, consent and erasure", ready: true },
    ],
  },
  {
    label: "Revenue",
    items: [
      { href: "/admin/billing", label: "Subscriptions & Billing", icon: "billing", anyOf: ["billing.read"], description: "Plans, MRR, payments and refunds", ready: true },
      { href: "/admin/referrals", label: "Referrals & Rewards", icon: "referrals", anyOf: ["billing.read"], description: "Referral programme and rewards", ready: true },
    ],
  },
  {
    label: "Operations",
    items: [
      { href: "/admin/jobs", label: "Background Jobs", icon: "jobs", anyOf: ["ops.jobs"], description: "Scheduled runs, failures and manual runs", ready: true },
      { href: "/admin/integrations", label: "Integrations", icon: "integrations", anyOf: ["ops.integrations"], description: "Email, sign-in, cache and AI providers", ready: true },
      { href: "/admin/infrastructure", label: "Infrastructure", icon: "infrastructure", anyOf: OPS_PERMISSIONS, description: "Environment, services and deployment", ready: true },
      { href: "/admin/incidents", label: "Logs & Incidents", icon: "incidents", anyOf: ["ops.incidents"], description: "Incidents, updates and error logs", ready: true },
    ],
  },
  {
    label: "Trust & Admin",
    items: [
      { href: "/admin/security", label: "Security & Audit", icon: "security", anyOf: ["audit.read", "privacy.requests"], description: "Audit log, admin sessions, sign-ins and data requests", ready: true },
      { href: "/admin/roles", label: "Roles & Permissions", icon: "roles", anyOf: null, description: "Roles, administrators and approvals", ready: true },
      { href: "/admin/settings", label: "Platform Settings", icon: "settings", anyOf: ["config.manage"], description: "Maintenance mode, Michael switch and policies", ready: true },
    ],
  },
];

export function adminNavItems(groups: readonly AdminNavGroup[] = ADMIN_NAV) {
  return groups.flatMap((group) => group.items.filter((item) => item.ready));
}

export function canOpen(item: Pick<AdminNavItem, "anyOf">, permissions: readonly string[]) {
  return item.anyOf === null || item.anyOf.some((permission) => permissions.includes(permission));
}

/** Whether a link may be shown: its screen is built. The unbuilt ones stay out of the sidebar, buttons and notifications alike. */
export function screenReady(href: string, groups: readonly AdminNavGroup[] = ADMIN_NAV) {
  const path = href.split("?")[0]!;
  const owner = activeNavHref(path, groups.flatMap((group) => group.items));
  return owner !== null && adminNavItems(groups).some((item) => item.href === owner);
}

/** The item a path belongs to: the longest matching href, so /admin/ai/models is not "AI Control Center". */
export function activeNavHref(pathname: string, items: readonly Pick<AdminNavItem, "href">[] = adminNavItems()) {
  let best: string | null = null;
  for (const item of items) {
    const matches = pathname === item.href || (item.href !== "/admin" && pathname.startsWith(`${item.href}/`));
    if (matches && (!best || item.href.length > best.length)) best = item.href;
  }
  return best;
}
