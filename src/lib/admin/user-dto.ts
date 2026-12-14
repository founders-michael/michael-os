import type { Prisma } from "@/generated/prisma/client";

/**
 * Pure helpers for what the console shows about an account. Kept apart from
 * users-service so tests can check them without a database.
 */

/** 203.0.113.42 → 203.0.113.x; 2001:db8:85a3::8a2e → 2001:db8:85a3::x. Enough to tell networks apart, not to locate a person. */
export function maskIp(ip: string | null | undefined) {
  if (!ip) return null;
  const value = ip.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return value.replace(/\.\d{1,3}$/, ".x");
  if (value.includes(":")) return `${value.split(":").filter(Boolean).slice(0, 3).join(":")}::x`;
  return "hidden";
}

/** "Chrome on macOS", "MichaelOS app on iOS" — a device label, never the raw user-agent string. */
export function describeUserAgent(userAgent: string | null | undefined) {
  if (!userAgent) return "Unknown device";
  const ua = userAgent.toLowerCase();
  const os = /iphone|ipad|ios/.test(ua) ? "iOS" : /android/.test(ua) ? "Android" : /mac os x|macintosh/.test(ua) ? "macOS" : /windows/.test(ua) ? "Windows" : /linux/.test(ua) ? "Linux" : "an unknown system";
  if (/michaelos|okhttp|cfnetwork|dart|expo/.test(ua)) return `MichaelOS app on ${os}`;
  const browser = /edg\//.test(ua) ? "Edge" : /firefox\//.test(ua) ? "Firefox" : /chrome\//.test(ua) ? "Chrome" : /safari\//.test(ua) ? "Safari" : "A browser";
  return `${browser} on ${os}`;
}

/**
 * Column names that hold what a person wrote or said. The admin data layer
 * must never select them; `user-dto.test.ts` walks every admin select object
 * and fails if one appears.
 */
export const PRIVATE_CONTENT_FIELDS = [
  "title", "description", "notes", "note", "content", "body", "text", "message", "reply", "summary", "values",
  "priorities", "preferredName", "locationLabel", "wakeUpTime", "bedtime", "about", "context", "rawText", "excerpt",
] as const;

/** Every key in a Prisma select object, at any depth, with its path. */
export function selectedFields(select: unknown, path = ""): string[] {
  if (!select || typeof select !== "object") return [];
  return Object.entries(select as Record<string, unknown>).flatMap(([key, value]) => {
    const here = path ? `${path}.${key}` : key;
    if (key === "select" || key === "include") return selectedFields(value, path);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const nested = value as Record<string, unknown>;
      if ("select" in nested || "_count" in nested) return [here, ...selectedFields(nested.select ?? nested, here)];
      if (key === "orderBy" || key === "where" || key === "take") return [];
      return [here, ...selectedFields(nested, here)];
    }
    return value === true ? [here] : [];
  });
}

/** A row of the Users list: identity and operational metadata only. */
export const USER_ROW_SELECT = {
  id: true, name: true, email: true, emailVerified: true, createdAt: true,
  suspension: { select: { suspendedAt: true } },
  profile: { select: { onboardingCompleted: true, timeZone: true } },
  accounts: { select: { providerId: true } },
  productPermissionsReceived: { select: { permission: true } },
  adminAssignment: { select: { role: { select: { name: true } } } },
  sessions: { orderBy: { updatedAt: "desc" }, take: 1, select: { updatedAt: true } },
} as const satisfies Prisma.UserSelect;

/** One account's page. Relations are counted (`_count`), never read. */
export const USER_DETAIL_SELECT = {
  ...USER_ROW_SELECT,
  updatedAt: true,
  suspension: { select: { suspendedAt: true, reason: true, suspendedById: true } },
  profile: { select: { onboardingCompleted: true, onboardingStep: true, timeZone: true, createdAt: true } },
  accounts: { select: { providerId: true, createdAt: true } },
  productPermissionsReceived: { select: { permission: true, grantedAt: true } },
  aiConsent: { select: { grantedAt: true, provider: true } },
  sessions: { orderBy: { updatedAt: "desc" }, take: 20, select: { id: true, createdAt: true, updatedAt: true, expiresAt: true, ipAddress: true, userAgent: true } },
  _count: { select: { tasks: true, goals: true, habits: true, calendarEvents: true, memories: true, aiConversations: true, focusSessions: true, captures: true, lifeProjects: true, knowledgeEntries: true, supportTickets: true } },
} as const satisfies Prisma.UserSelect;
