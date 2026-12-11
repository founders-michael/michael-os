import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  alertClock, alertDedupeKey, alertSettingsSchema, evaluateProactive, inQuietHours, knownTriggers, MAX_ALERTS_PER_DAY, nextAlertAt,
  PROACTIVE_TRIGGER_LABELS, PROACTIVE_TRIGGERS, selectAlerts, type ProactiveInput,
} from "./proactive-model";

// Wednesday 2026-12-09, 18:00 local; the week runs Monday 12-07 to Sunday 12-13.
const quiet: ProactiveInput = {
  today: "2026-12-09", clock: "18:00", weekStart: "2026-12-07", weekEnd: "2026-12-13",
  goals: [], milestones: [], tasksThisWeek: [], overdueHigh: [], plannedTaskIds: [], eventsTomorrow: [], availableMinutes: null, habits: [],
};
const input = (patch: Partial<ProactiveInput>): ProactiveInput => ({ ...quiet, ...patch });
const event = (id: string, title: string, start: string, end: string, eventType: "TASK_SESSION" | "COMMITMENT" | "UNAVAILABLE" = "COMMITMENT") => ({
  id, title, eventType, startAt: `2026-12-10T${start}:00.000Z`, endAt: `2026-12-10T${end}:00.000Z`, startClock: start, endClock: end,
});
const triggers = (data: ProactiveInput) => evaluateProactive(data).map(({ trigger }) => trigger);

describe("proactive alerts — triggers", () => {
  it("fires nothing on a quiet day", () => {
    assert.deepEqual(evaluateProactive(quiet), []);
  });

  it("flags overlapping entries tomorrow, but not two unavailable blocks", () => {
    const [alert] = evaluateProactive(input({ eventsTomorrow: [event("a", "Dentist", "09:00", "10:00"), event("b", "Write report", "09:30", "11:00", "TASK_SESSION")] }));
    assert.equal(alert.trigger, "SCHEDULE_CONFLICT");
    assert.match(alert.body, /Dentist.*09:00–10:00.*Write report/);
    assert.equal(alert.action.href, "/calendar?date=2026-12-10");
    assert.deepEqual(triggers(input({ eventsTomorrow: [event("a", "Sleep", "00:00", "07:00", "UNAVAILABLE"), event("b", "Away", "06:00", "08:00", "UNAVAILABLE")] })), []);
    assert.deepEqual(triggers(input({ eventsTomorrow: [event("a", "A", "09:00", "10:00"), event("b", "B", "10:00", "11:00")] })), [], "touching is not overlapping (half-open)");
  });

  it("flags tasks due tomorrow with no time planned, and stays quiet once they are planned", () => {
    const due = [{ id: "t1", title: "Send invoice", dueDate: "2026-12-10", remainingMinutes: 30 }];
    const [alert] = evaluateProactive(input({ tasksThisWeek: due }));
    assert.equal(alert.trigger, "NO_PLAN_TOMORROW");
    assert.match(alert.body, /Send invoice/);
    assert.deepEqual(triggers(input({ tasksThisWeek: due, plannedTaskIds: ["t1"] })), []);
  });

  it("checks tomorrow's plan on a Sunday too, without counting Monday's tasks in this week", () => {
    const sunday = input({ today: "2026-12-13", weekStart: "2026-12-07", weekEnd: "2026-12-13", availableMinutes: { tomorrow: 480, restOfWeek: 60 } });
    const monday = [{ id: "t1", title: "Send invoice", dueDate: "2026-12-14", remainingMinutes: 120 }];
    assert.deepEqual(triggers({ ...sunday, tasksThisWeek: monday }), ["NO_PLAN_TOMORROW"], "Monday's two hours are not this week's overload");
  });

  it("flags tomorrow when its estimates exceed tomorrow's availability, even if planned", () => {
    const due = [{ id: "t1", title: "A", dueDate: "2026-12-10", remainingMinutes: 300 }, { id: "t2", title: "B", dueDate: "2026-12-10", remainingMinutes: 120 }];
    const [alert] = evaluateProactive(input({ tasksThisWeek: due, plannedTaskIds: ["t1", "t2"], availableMinutes: { tomorrow: 240, restOfWeek: 2_000 } }));
    assert.equal(alert.trigger, "NO_PLAN_TOMORROW");
    assert.match(alert.body, /7 h.*4 h/);
    assert.ok(alert.why.some((item) => item.kind === "estimated"), "a sum of estimates is an estimate");
  });

  it("flags a milestone due within three days, not one due later", () => {
    const owner = { kind: "project" as const, id: "p1", name: "Kitchen" };
    const [alert] = evaluateProactive(input({ milestones: [{ id: "m1", title: "Order cabinets", targetDate: "2026-12-10", owner }] }));
    assert.equal(alert.trigger, "MILESTONE_APPROACHING");
    assert.match(alert.title, /tomorrow/);
    assert.equal(alert.action.href, "/projects/p1");
    assert.deepEqual(triggers(input({ milestones: [{ id: "m1", title: "Later", targetDate: "2026-12-13", owner }] })), []);
  });

  it("flags an open habit with a streak of three or more, only from midday", () => {
    const habit = { id: "h1", title: "Walk", scheduledToday: true, doneToday: false, currentStreak: 5 };
    assert.deepEqual(triggers(input({ habits: [habit] })), ["HABIT_AT_RISK"]);
    assert.deepEqual(triggers(input({ habits: [habit], clock: "08:00" })), []);
    assert.deepEqual(triggers(input({ habits: [{ ...habit, currentStreak: 2 }] })), []);
    assert.deepEqual(triggers(input({ habits: [{ ...habit, doneToday: true }] })), []);
    assert.deepEqual(triggers(input({ habits: [{ ...habit, scheduledToday: false }] })), []);
  });

  it("flags a high-priority task past its date, oldest first, and offers choices rather than blame", () => {
    const [alert] = evaluateProactive(input({ overdueHigh: [{ id: "t9", title: "Tax form", dueDate: "2026-12-01" }, { id: "t8", title: "Renew", dueDate: "2026-12-05" }] }));
    assert.equal(alert.trigger, "IMPORTANT_TASK_OVERDUE");
    assert.match(alert.body, /Tax form.*2026-12-01.*1 other high-priority task/);
    assert.match(alert.body, /move the date/);
    assert.equal(alert.key, "alert:important-task-overdue:t9:2026-12-07");
  });

  it("flags an overloaded week only when availability is set, and says what it could not count", () => {
    const tasks = [
      { id: "t1", title: "A", dueDate: "2026-12-11", remainingMinutes: 600 },
      { id: "t2", title: "B", dueDate: "2026-12-12", remainingMinutes: null },
    ];
    assert.deepEqual(triggers(input({ tasksThisWeek: tasks })), [], "no availability, no capacity claim");
    const [alert] = evaluateProactive(input({ tasksThisWeek: tasks, availableMinutes: { tomorrow: 600, restOfWeek: 480 } }));
    assert.equal(alert.trigger, "WEEK_OVERLOADED");
    assert.match(alert.body, /10 h.*8 h.*1 task without an estimate isn't counted/);
    assert.deepEqual(triggers(input({ tasksThisWeek: tasks, availableMinutes: { tomorrow: 600, restOfWeek: 600 } })), [], "exactly full is not over");
  });

  it("flags a goal only when its forecast says behind, quoting the forecast's own figures", () => {
    const goal = { id: "g1", title: "Run a 10k", targetDate: "2027-02-01", forecast: { status: "behind", requiredPace: 2, observedPace: 0.5, estimatedCompletion: "2027-06-01", unit: "task" as const } };
    const [alert] = evaluateProactive(input({ goals: [goal] }));
    assert.equal(alert.trigger, "GOAL_BEHIND_PACE");
    assert.match(alert.body, /2 tasks a week.*0\.5/);
    assert.deepEqual(alert.why.map((item) => item.kind), ["measured", "estimated", "measured", "estimated"]);
    for (const status of ["on_track", "insufficient_data", "no_target", "done", "target_passed"]) {
      assert.deepEqual(triggers(input({ goals: [{ ...goal, forecast: { ...goal.forecast, status } }] })), [], status);
    }
  });

  it("returns at most one alert per trigger, in trigger order, each with an in-app action", () => {
    const all = evaluateProactive(input({
      eventsTomorrow: [event("a", "A", "09:00", "10:00"), event("b", "B", "09:30", "10:30"), event("c", "C", "09:45", "11:00")],
      tasksThisWeek: [{ id: "t1", title: "T", dueDate: "2026-12-10", remainingMinutes: 60 }, { id: "t2", title: "U", dueDate: "2026-12-10", remainingMinutes: 60 }],
      overdueHigh: [{ id: "o1", title: "O", dueDate: "2026-12-01" }, { id: "o2", title: "P", dueDate: "2026-12-02" }],
      habits: [{ id: "h1", title: "H", scheduledToday: true, doneToday: false, currentStreak: 4 }],
    }));
    assert.deepEqual(all.map(({ trigger }) => trigger), ["SCHEDULE_CONFLICT", "NO_PLAN_TOMORROW", "HABIT_AT_RISK", "IMPORTANT_TASK_OVERDUE"]);
    for (const alert of all) {
      assert.ok(alert.action.href.startsWith("/") && !alert.action.href.startsWith("//"), "in-app path only (Notification.link CHECK)");
      assert.ok(alert.key.length <= 120 && alert.title.length <= 200 && alert.body.length <= 500);
      assert.ok(alert.why.length > 0, "every alert shows what it fired on");
    }
  });

  it("speaks in facts, without blame", () => {
    const words = ["fail", "failed", "lazy", "disappoint", "should have", "you missed", "streak broken"];
    const all = evaluateProactive(input({
      eventsTomorrow: [event("a", "A", "09:00", "10:00"), event("b", "B", "09:30", "10:30")],
      tasksThisWeek: [{ id: "t1", title: "T", dueDate: "2026-12-10", remainingMinutes: 900 }],
      availableMinutes: { tomorrow: 60, restOfWeek: 60 },
      milestones: [{ id: "m", title: "M", targetDate: "2026-12-09", owner: { kind: "goal", id: "g", name: "G" } }],
      overdueHigh: [{ id: "o1", title: "O", dueDate: "2026-12-01" }],
      habits: [{ id: "h1", title: "H", scheduledToday: true, doneToday: false, currentStreak: 4 }],
      goals: [{ id: "g1", title: "G", targetDate: "2027-01-01", forecast: { status: "behind", requiredPace: 3, observedPace: 1, estimatedCompletion: null, unit: "milestone" } }],
    }));
    assert.equal(all.length, PROACTIVE_TRIGGERS.length);
    for (const alert of all) {
      const text = `${alert.title} ${alert.body}`.toLowerCase();
      for (const word of words) assert.doesNotMatch(text, new RegExp(`\\b${word}\\b`), `"${word}" in ${alert.trigger}`);
    }
  });
});

describe("proactive alerts — frequency, dedupe and opt-out", () => {
  const alerts = evaluateProactive(input({
    eventsTomorrow: [event("a", "A", "09:00", "10:00"), event("b", "B", "09:30", "10:30")],
    tasksThisWeek: [{ id: "t1", title: "T", dueDate: "2026-12-10", remainingMinutes: 60 }],
    milestones: [{ id: "m", title: "M", targetDate: "2026-12-10", owner: { kind: "goal", id: "g", name: "G" } }],
    habits: [{ id: "h1", title: "H", scheduledToday: true, doneToday: false, currentStreak: 4 }],
    overdueHigh: [{ id: "o1", title: "O", dueDate: "2026-12-01" }],
  }));

  it("sends at most three a day, counting what was already sent today", () => {
    assert.equal(alerts.length, 5);
    assert.equal(selectAlerts(alerts, { muted: [], sentKeys: new Set(), sentToday: 0 }).deliver.length, MAX_ALERTS_PER_DAY);
    const later = selectAlerts(alerts, { muted: [], sentKeys: new Set(), sentToday: 2 });
    assert.equal(later.deliver.length, 1);
    assert.equal(later.held.length, 4);
    assert.equal(selectAlerts(alerts, { muted: [], sentKeys: new Set(), sentToday: 7 }).deliver.length, 0);
  });

  it("never resends a key, and lets the next alert take its place", () => {
    const { deliver } = selectAlerts(alerts, { muted: [], sentKeys: new Set([alerts[0].key]), sentToday: 0 });
    assert.deepEqual(deliver.map(({ trigger }) => trigger), ["NO_PLAN_TOMORROW", "MILESTONE_APPROACHING", "HABIT_AT_RISK"]);
  });

  it("drops muted triggers", () => {
    const { deliver, held } = selectAlerts(alerts, { muted: ["SCHEDULE_CONFLICT", "NO_PLAN_TOMORROW", "HABIT_AT_RISK"], sentKeys: new Set(), sentToday: 0 });
    assert.deepEqual(deliver.map(({ trigger }) => trigger), ["MILESTONE_APPROACHING", "IMPORTANT_TASK_OVERDUE"]);
    assert.deepEqual(held, []);
  });

  it("keys each subject by its period, so the same alert comes back only when the period turns", () => {
    assert.equal(alertDedupeKey("GOAL_BEHIND_PACE", "g1", "2026-12-07"), "alert:goal-behind-pace:g1:2026-12-07");
    const habit = (today: string, weekStart: string) => evaluateProactive(input({ today, weekStart, habits: [{ id: "h1", title: "H", scheduledToday: true, doneToday: false, currentStreak: 4 }] }))[0].key;
    assert.equal(habit("2026-12-09", "2026-12-07"), habit("2026-12-10", "2026-12-07"), "a habit at most once a week");
    assert.notEqual(habit("2026-12-09", "2026-12-07"), habit("2026-12-14", "2026-12-14"));
  });

  it("validates settings strictly and ignores unknown stored triggers", () => {
    assert.equal(alertSettingsSchema.safeParse({ enabled: true, time: "18:00", muted: ["HABIT_AT_RISK", "HABIT_AT_RISK"], inApp: true }).data?.muted.length, 1);
    assert.equal(alertSettingsSchema.safeParse({ enabled: true, time: "25:00", muted: [], inApp: true }).success, false);
    assert.equal(alertSettingsSchema.safeParse({ enabled: true, time: "18:00", muted: ["NOPE"], inApp: true }).success, false);
    assert.equal(alertSettingsSchema.safeParse({ enabled: true, time: "18:00", muted: [], inApp: true, userId: "x" }).success, false, "no extra fields");
    assert.deepEqual(knownTriggers(["HABIT_AT_RISK", "REMOVED_TRIGGER"]), ["HABIT_AT_RISK"]);
    for (const trigger of PROACTIVE_TRIGGERS) assert.ok(PROACTIVE_TRIGGER_LABELS[trigger].label);
  });
});

describe("proactive alerts — quiet hours and schedule", () => {
  const sleep = { bedtime: "22:30", wakeUpTime: "07:00" };

  it("knows sleep hours across midnight and within a day", () => {
    assert.equal(inQuietHours("23:00", sleep), true);
    assert.equal(inQuietHours("03:00", sleep), true);
    assert.equal(inQuietHours("07:00", sleep), false);
    assert.equal(inQuietHours("18:00", sleep), false);
    const dayShift = { bedtime: "08:00", wakeUpTime: "16:00" };
    assert.equal(inQuietHours("12:00", dayShift), true);
    assert.equal(inQuietHours("20:00", dayShift), false);
    assert.equal(inQuietHours("12:00", { bedtime: "07:00", wakeUpTime: "07:00" }), false);
  });

  it("moves a check that falls in sleep hours to wake-up", () => {
    assert.equal(alertClock({ time: "18:00" }, sleep), "18:00");
    assert.equal(alertClock({ time: "23:30" }, sleep), "07:00");
  });

  it("schedules the next check on the user's clock, and none when off", () => {
    const zone = "Asia/Kolkata"; // UTC+5:30
    assert.equal(nextAlertAt({ enabled: true, time: "18:00" }, sleep, zone, new Date("2026-12-09T10:00:00.000Z"))?.toISOString(), "2026-12-09T12:30:00.000Z");
    assert.equal(nextAlertAt({ enabled: true, time: "18:00" }, sleep, zone, new Date("2026-12-09T12:30:00.000Z"))?.toISOString(), "2026-12-10T12:30:00.000Z", "strictly after");
    assert.equal(nextAlertAt({ enabled: true, time: "23:30" }, sleep, zone, new Date("2026-12-09T10:00:00.000Z"))?.toISOString(), "2026-12-10T01:30:00.000Z", "wake-up next morning");
    assert.equal(nextAlertAt({ enabled: false, time: "18:00" }, sleep, zone, new Date("2026-12-09T10:00:00.000Z")), null);
  });
});
