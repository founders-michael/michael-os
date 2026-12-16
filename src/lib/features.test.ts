import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { allowedWhileOff, decide, decideFeature, dependsOnPerson, FEATURES, featureAccess, forPlan, featureForPath, rolloutBucket, type FeatureRule, type FeatureRules } from "@/lib/features";
import { getWorkspaceNavigationItems } from "@/lib/workspace-navigation";

const rule = (change: Partial<FeatureRule> = {}): FeatureRule => ({ enabled: true, rolloutPercent: 100, environment: "all", beta: false, allowUserIds: [], blockUserIds: [], ...change });
const on = (value: FeatureRule | undefined, userId: string | null = "u1", extra = {}) => decide("goals", value, { userId, environment: "production", ...extra });

test("a feature nobody changed is on; a flag nobody created is off", () => {
  assert.deepEqual(on(undefined), { on: true });
  assert.deepEqual(on(undefined, "u1", { fallback: false }), { on: false, why: "off" });
});

test("blocked beats everything, off beats the named list, the named list beats the rollout and the plan", () => {
  assert.deepEqual(on(rule({ allowUserIds: ["u1"], blockUserIds: ["u1"] })), { on: false, why: "blocked" });
  assert.deepEqual(on(rule({ enabled: false, allowUserIds: ["u1"] })), { on: false, why: "off" });
  assert.deepEqual(on(rule({ rolloutPercent: 0, allowUserIds: ["u1"] }), "u1", { excludedFromPlan: true }), { on: true });
  assert.deepEqual(on(rule(), "u1", { excludedFromPlan: true }), { on: false, why: "plan" });
  assert.deepEqual(on(rule({ rolloutPercent: 0 })), { on: false, why: "rollout" });
});

test("a rule for another environment does not apply: the feature stays on", () => {
  assert.deepEqual(on(rule({ enabled: false, environment: "preview" })), { on: true });
  assert.deepEqual(on(rule({ environment: "preview" }), "u1", { fallback: false }), { on: false, why: "off" });
});

test("a growing rollout only adds people, and lands near its share", () => {
  const people = Array.from({ length: 4000 }, (_, index) => `user-${index}`);
  const within = (share: number) => new Set(people.filter((id) => rolloutBucket("goals", id) < share));
  const ten = within(10), fifty = within(50);
  assert.ok([...ten].every((id) => fifty.has(id)));
  assert.ok(Math.abs(ten.size / people.length - 0.1) < 0.02, `10% was ${ten.size / people.length}`);
  assert.ok(Math.abs(fifty.size / people.length - 0.5) < 0.03, `50% was ${fifty.size / people.length}`);
  // Different features reach different people first.
  const sameInBoth = [...ten].filter((id) => rolloutBucket("habits", id) < 10).length;
  assert.ok(sameInBoth < ten.size * 0.2);
});

test("a path belongs to the most specific feature, by whole segments", () => {
  assert.deepEqual(featureForPath("/api/calendar/plan/apply"), { key: "dailyPlanning", api: true });
  assert.deepEqual(featureForPath("/api/calendar/events"), { key: "calendar", api: true });
  assert.deepEqual(featureForPath("/projects/abc"), { key: "projects", api: false });
  assert.deepEqual(featureForPath("/api/life-areas/x"), { key: "lifeOverview", api: true });
  assert.equal(featureForPath("/api/lifestyle/classifications"), null);
  assert.equal(featureForPath("/work/org/projects"), null);
  assert.equal(featureForPath("/api/ai/chat"), null, "chat serves both products, so its route decides");
  assert.equal(featureForPath("/settings"), null);
});

test("every feature's pages exist, so a typo cannot leave one ungated", () => {
  for (const feature of FEATURES) {
    for (const page of feature.pages) assert.ok(existsSync(`src/app/(workspace)${page}/page.tsx`), page);
    for (const api of feature.apis) assert.ok(existsSync(`src/app${api}`), api);
  }
});

test("an off feature can still be read and emptied, never added to", () => {
  assert.ok(allowedWhileOff("GET") && allowedWhileOff("delete"));
  assert.ok(!allowedWhileOff("POST") && !allowedWhileOff("PATCH") && !allowedWhileOff("PUT"));
});

test("the session is looked up only when the answer depends on the person", () => {
  const rules = (goals: FeatureRule, excludedFromPlan: string[] = []): FeatureRules => ({ rules: { goals }, excludedFromPlan });
  assert.equal(dependsOnPerson("goals", { rules: {}, excludedFromPlan: [] }), false);
  assert.equal(dependsOnPerson("goals", rules(rule({ enabled: false, allowUserIds: ["a"] }))), false);
  assert.equal(dependsOnPerson("goals", rules(rule({ rolloutPercent: 40 }))), true);
  assert.equal(dependsOnPerson("goals", rules(rule({ blockUserIds: ["a"] }))), true);
  assert.equal(dependsOnPerson("goals", rules(rule({ allowUserIds: ["a"] }), ["goals"])), true);
  assert.equal(decideFeature("goals", rules(rule(), ["goals"]), "b", "production").on, false);
});

test("a plan's exclusions apply to the people on that plan only", () => {
  const rules: FeatureRules = { rules: {}, excludedFromPlan: ["knowledge"], planExclusions: { free: ["knowledge"], plus: [] } };
  assert.equal(dependsOnPerson("knowledge", rules), true);
  assert.equal(dependsOnPerson("goals", rules), false);
  assert.equal(decideFeature("knowledge", rules, null, "production").on, false);
  assert.equal(decideFeature("knowledge", forPlan(rules, "plus"), "u1", "production").on, true);
  assert.equal(decideFeature("knowledge", forPlan(rules, "free"), "u1", "production").on, false);
  // A plan with no published limits (a new one) leaves nothing out.
  assert.equal(decideFeature("knowledge", forPlan(rules, "promax"), "u1", "production").on, true);
  // Only Pro Max leaves it out: someone without a subscription still has it, but whose plan it is matters.
  assert.equal(dependsOnPerson("goals", { rules: {}, excludedFromPlan: [], planExclusions: { promax: ["goals"] } }), true);
  // Switched off everywhere: nobody's plan changes that.
  assert.equal(dependsOnPerson("knowledge", { ...rules, rules: { knowledge: rule({ enabled: false, environment: "all" }) } }), false);
});

test("the sidebar drops a switched-off feature and marks a beta one", () => {
  const access = featureAccess({ rules: { calendar: rule({ enabled: false }), whatIf: rule({ beta: true }), dailyPlanning: rule() }, excludedFromPlan: ["knowledge"] }, "u1", "production");
  assert.deepEqual(access, { off: ["calendar", "knowledge"], beta: ["whatIf"] });
  const items = getWorkspaceNavigationItems("/", [], access);
  const links = items.map((item) => item.href);
  assert.ok(!links.includes("/calendar") && !links.includes("/calendar#planner-heading") && !links.includes("/knowledge"));
  assert.equal(items.find((item) => item.href === "/scenarios")?.beta, true);
  assert.equal(items.find((item) => item.href === "/tasks")?.beta, undefined);
  assert.deepEqual(getWorkspaceNavigationItems("/work", [], access).map((item) => item.href), ["/work"], "WorkOS is untouched");
});
