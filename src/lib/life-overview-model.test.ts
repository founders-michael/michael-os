import assert from "node:assert/strict";
import test from "node:test";
import { LIFE_WIDGETS, lifeNotices, lifeWidgetLayout, moveWidget, type LifeNoticeInput } from "@/lib/life-overview-model";
import { lifeWidgetsSchema } from "@/lib/life-validation";

const calm: LifeNoticeInput = {
  areas: [{ name: "Career", archived: false, activeGoals: 1, openProjects: 0 }],
  tasks: { overdue: 0, dueToday: 2 },
  projects: [{ flags: { overdue: false, overdueMilestones: 0 } }],
  inbox: { open: 0, needsInput: 0 },
  habits: { scheduledToday: 2, completedToday: 2 },
};

test("no saved layout shows every widget; a saved one keeps its order and drops unknown or repeated keys", () => {
  assert.deepEqual(lifeWidgetLayout([]), [...LIFE_WIDGETS]);
  assert.deepEqual(lifeWidgetLayout(null), [...LIFE_WIDGETS]);
  assert.deepEqual(lifeWidgetLayout(["inbox", "weather", "tasks", "inbox"]), ["inbox", "tasks"]);
});

test("moving a widget swaps it with its neighbour and leaves the ends in place", () => {
  assert.deepEqual(moveWidget(["tasks", "goals", "inbox"], "goals", -1), ["goals", "tasks", "inbox"]);
  assert.deepEqual(moveWidget(["tasks", "goals", "inbox"], "inbox", 1), ["tasks", "goals", "inbox"]);
  assert.deepEqual(moveWidget(["tasks", "goals"], "habits", 1), ["tasks", "goals"]);
});

test("the layout schema takes known, unique widgets only, at least one", () => {
  assert.equal(lifeWidgetsSchema.safeParse({ widgets: ["tasks", "goals"] }).success, true);
  assert.equal(lifeWidgetsSchema.safeParse({ widgets: [] }).success, false);
  assert.equal(lifeWidgetsSchema.safeParse({ widgets: ["tasks", "tasks"] }).success, false);
  assert.equal(lifeWidgetsSchema.safeParse({ widgets: ["weather"] }).success, false);
  assert.equal(lifeWidgetsSchema.safeParse({ widgets: ["tasks"], userId: "x" }).success, false);
});

test("a calm day notices nothing", () => {
  assert.deepEqual(lifeNotices(calm), []);
});

test("overdue work comes first, then what is waiting, then balance; at most four lines", () => {
  const notices = lifeNotices({
    areas: [
      { name: "Health & fitness", archived: false, activeGoals: 0, openProjects: 0 },
      { name: "Finance", archived: false, activeGoals: 0, openProjects: 0 },
      { name: "Old", archived: true, activeGoals: 0, openProjects: 0 },
    ],
    tasks: { overdue: 3, dueToday: 1 },
    projects: [{ flags: { overdue: true, overdueMilestones: 2 } }, { flags: { overdue: false, overdueMilestones: 1 } }],
    inbox: { open: 4, needsInput: 1 },
    habits: { scheduledToday: 3, completedToday: 1 },
  });
  assert.deepEqual(notices.map((notice) => notice.key), ["tasks-overdue", "projects-late", "milestones-late", "inbox-details"]);
  assert.equal(notices[0].text, "3 tasks are overdue.");
  assert.equal(notices[1].text, "1 project is past the target date.");
  assert.equal(notices[2].text, "3 project milestones are overdue.");
  assert.equal(notices[3].text, "1 capture needs a detail before it can be organised.");
});

test("quiet areas are named (archived ones never), and more than three are summarised", () => {
  const two = lifeNotices({ ...calm, areas: [{ name: "Health & fitness", archived: false, activeGoals: 0, openProjects: 0 }, { name: "Finance", archived: false, activeGoals: 0, openProjects: 0 }, { name: "Old", archived: true, activeGoals: 0, openProjects: 0 }] });
  assert.equal(two[0].text, "Nothing is active in Health & fitness and Finance.");
  const five = lifeNotices({ ...calm, areas: ["A", "B", "C", "D", "E"].map((name) => ({ name, archived: false, activeGoals: 0, openProjects: 0 })) });
  assert.equal(five[0].text, "Nothing is active in A, B, C and 2 other areas.");
});

test("a waiting inbox and open habits are noticed when nothing is late", () => {
  const notices = lifeNotices({ ...calm, inbox: { open: 2, needsInput: 0 }, habits: { scheduledToday: 3, completedToday: 2 } });
  assert.deepEqual(notices.map((notice) => notice.text), ["2 captures are waiting in your inbox.", "1 habit is still open today."]);
});
