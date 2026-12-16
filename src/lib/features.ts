/**
 * The LifestyleOS features an admin can switch, roll out or label as beta,
 * and the rules that decide whether one is on for someone. Pure: the request
 * gate (proxy.ts), the sidebar, the chat route and the admin console all read
 * this one definition.
 *
 * `pages` and `apis` are path prefixes matched by whole segments. `nav` lists
 * the sidebar links that disappear with the feature. A feature with no row in
 * the database is on for everyone.
 */
export const FEATURES = [
  { key: "tasks", name: "Tasks", description: "The task list, due dates, repeats and reminders.", pages: ["/tasks"], apis: ["/api/tasks"], nav: ["/tasks"] },
  { key: "goals", name: "Goals", description: "Goals, milestones and forecasts.", pages: ["/goals"], apis: ["/api/goals"], nav: ["/goals"] },
  { key: "habits", name: "Habits", description: "Habits, check-ins and streaks.", pages: ["/habits"], apis: ["/api/habits"], nav: ["/habits"] },
  { key: "calendar", name: "Calendar", description: "Events, availability and conflicts.", pages: ["/calendar"], apis: ["/api/calendar"], nav: ["/calendar", "/calendar#planner-heading"] },
  { key: "dailyPlanning", name: "Daily planning", description: "Michael's schedule proposals and replanning the rest of today.", pages: [], apis: ["/api/calendar/plan", "/api/planning/replan"], nav: ["/calendar#planner-heading"] },
  { key: "weeklyPlanning", name: "Weekly planning", description: "Time set aside for projects by week and month.", pages: ["/plan"], apis: ["/api/planning/week", "/api/planning/month"], nav: ["/plan"] },
  { key: "timeline", name: "Timeline", description: "The day's schedule on My Day.", pages: [], apis: [], nav: [] },
  { key: "michael", name: "Michael AI", description: "Chat with Michael in LifestyleOS. Organizations have their own.", pages: ["/assistant"], apis: [], nav: ["/assistant"] },
  { key: "insights", name: "Insights", description: "Patterns, reviews and what Michael has learned.", pages: ["/insights"], apis: ["/api/learning"], nav: ["/insights"] },
  { key: "personalContext", name: "Personal Context", description: "What people tell Michael about themselves, and his memories.", pages: ["/settings/context"], apis: ["/api/account/context", "/api/memories"], nav: [] },
  { key: "inbox", name: "Inbox", description: "Quick capture, sorted later.", pages: ["/inbox"], apis: ["/api/captures"], nav: ["/inbox"] },
  { key: "focus", name: "Focus", description: "Focus sessions and their history.", pages: ["/focus"], apis: ["/api/focus"], nav: ["/focus"] },
  { key: "projects", name: "Projects", description: "Personal projects with tasks and milestones.", pages: ["/projects"], apis: ["/api/projects"], nav: ["/projects"] },
  { key: "lifeOverview", name: "Life overview", description: "Life areas and the overview of them.", pages: ["/life"], apis: ["/api/life", "/api/life-areas"], nav: ["/life"] },
  { key: "whatIf", name: "What if", description: "The scenario simulator.", pages: ["/scenarios"], apis: ["/api/scenarios"], nav: ["/scenarios"] },
  { key: "knowledge", name: "Knowledge", description: "Saved notes and references.", pages: ["/knowledge"], apis: ["/api/knowledge"], nav: ["/knowledge"] },
  { key: "dailyReview", name: "Daily Review", description: "Looking back on a day.", pages: ["/review"], apis: ["/api/lifestyle/daily-review"], nav: ["/review"] },
  { key: "checkIn", name: "Check-in", description: "Accountability check-ins.", pages: ["/check-in"], apis: ["/api/check-ins"], nav: ["/check-in"] },
] as const satisfies readonly Feature[];

type Feature = { key: string; name: string; description: string; pages: readonly string[]; apis: readonly string[]; nav: readonly string[] };
export type FeatureKey = (typeof FEATURES)[number]["key"];
export const FEATURE_KEYS = FEATURES.map((feature) => feature.key) as [FeatureKey, ...FeatureKey[]];
export const isFeatureKey = (value: string | null | undefined): value is FeatureKey => FEATURES.some((feature) => feature.key === value);
export const featureName = (key: FeatureKey) => FEATURES.find((feature) => feature.key === key)!.name;

/** A stored rule, for a feature or a flag. */
export type FeatureRule = { enabled: boolean; rolloutPercent: number; environment: string; beta: boolean; allowUserIds: readonly string[]; blockUserIds: readonly string[] };
/**
 * Every feature's rule, plus what plans leave out. `excludedFromPlan` is the list for the person asked about
 * (someone without a subscription until `forPlan` says otherwise); `planExclusions` is every plan's list, so the
 * request gate knows when the answer depends on whose plan it is. Missing key: on for everyone.
 */
export type FeatureRules = { rules: Partial<Record<string, FeatureRule>>; excludedFromPlan: readonly string[]; planExclusions?: Readonly<Record<string, readonly string[]>> };
export const NO_RULES: FeatureRules = { rules: {}, excludedFromPlan: [] };

/** The rules as they apply to someone on `planKey`. A plan with no published limits leaves nothing out. */
export const forPlan = (rules: FeatureRules, planKey: string): FeatureRules => ({ ...rules, excludedFromPlan: rules.planExclusions?.[planKey] ?? [] });

/** Whether some plan leaves the feature out, so whose plan it is can change the answer. */
export const planDecides = (key: FeatureKey, rules: FeatureRules) => rules.excludedFromPlan.includes(key) || Object.values(rules.planExclusions ?? {}).some((without) => without.includes(key));

export type FeatureDecision = { on: true } | { on: false; why: "off" | "blocked" | "plan" | "rollout" };

/**
 * The same person always lands in the same 1 % of a given feature, and in
 * unrelated ones across features, so raising a rollout only ever adds people.
 */
export function rolloutBucket(key: string, userId: string) {
  let hash = 2166136261;
  for (const char of `${key}:${userId}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) % 100;
}

/**
 * In order: blocked people never have it; a feature switched off is off for
 * everyone; named people always have it; a plan may leave it out; the rest
 * depends on the rollout. `fallback` is what applies with no rule, or in an
 * environment the rule is not for: on for a feature, off for a flag.
 */
export function decide(key: string, rule: FeatureRule | undefined, input: { userId: string | null; environment: string; excludedFromPlan?: boolean; fallback?: boolean }): FeatureDecision {
  const { userId, environment, excludedFromPlan = false, fallback = true } = input;
  const applies = rule && (rule.environment === "all" || rule.environment === environment) ? rule : undefined;
  if (applies && userId && applies.blockUserIds.includes(userId)) return { on: false, why: "blocked" };
  if (applies && !applies.enabled) return { on: false, why: "off" };
  if (applies && userId && applies.allowUserIds.includes(userId)) return { on: true };
  if (excludedFromPlan) return { on: false, why: "plan" };
  if (!applies) return fallback ? { on: true } : { on: false, why: "off" };
  if (applies.rolloutPercent >= 100) return { on: true };
  if (!userId) return applies.rolloutPercent <= 0 ? { on: false, why: "rollout" } : { on: true };
  return rolloutBucket(key, userId) < applies.rolloutPercent ? { on: true } : { on: false, why: "rollout" };
}

export function decideFeature(key: FeatureKey, rules: FeatureRules, userId: string | null, environment: string) {
  return decide(key, rules.rules[key], { userId, environment, excludedFromPlan: rules.excludedFromPlan.includes(key) });
}

/** Whether the answer depends on who asks. The request gate resolves the session only then. */
export function dependsOnPerson(key: FeatureKey, rules: FeatureRules) {
  const rule = rules.rules[key];
  if (rule && !rule.enabled && rule.environment === "all") return false;
  if (planDecides(key, rules)) return true;
  return Boolean(rule && rule.enabled && (rule.rolloutPercent < 100 || rule.blockUserIds.length > 0));
}

const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The feature a request belongs to: the longest matching prefix, so /api/calendar/plan is planning, not the calendar. */
export function featureForPath(pathname: string): { key: FeatureKey; api: boolean } | null {
  const api = pathname.startsWith("/api/");
  let best: { key: FeatureKey; length: number } | null = null;
  for (const feature of FEATURES) for (const prefix of api ? feature.apis : feature.pages) {
    if (under(pathname, prefix) && (!best || prefix.length > best.length)) best = { key: feature.key, length: prefix.length };
  }
  return best ? { key: best.key, api } : null;
}

/**
 * What an off feature still answers: reading, because other screens read
 * through it, and deleting, because people can always remove their own data.
 */
export const allowedWhileOff = (method: string) => ["GET", "HEAD", "OPTIONS", "DELETE"].includes(method.toUpperCase());

/** For one person: what the app hides, and what it labels Beta. */
export function featureAccess(rules: FeatureRules, userId: string, environment: string) {
  return {
    off: FEATURES.filter((feature) => !decideFeature(feature.key, rules, userId, environment).on).map((feature) => feature.key as FeatureKey),
    beta: FEATURES.filter((feature) => rules.rules[feature.key]?.beta).map((feature) => feature.key as FeatureKey),
  };
}
export type FeatureAccess = ReturnType<typeof featureAccess>;
export const FULL_ACCESS: FeatureAccess = { off: [], beta: [] };

/** What someone sees when they reach a feature they do not have. */
export function unavailableMessage(key: FeatureKey, why: "off" | "blocked" | "plan" | "rollout") {
  const name = featureName(key);
  if (why === "plan") return `${name} is not part of your plan.`;
  if (why === "rollout") return `${name} is not available on your account yet. We are opening it gradually.`;
  return `${name} is switched off at the moment. What you saved in it is kept.`;
}
