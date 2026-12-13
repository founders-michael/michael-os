import assert from "node:assert/strict";
import test from "node:test";
import { calendarEventsForModel, localMoment, localWhen, membersForModel, planNotMadeForModel, proposalForModel, sessionsForModel } from "@/lib/ai/tool-results";

const proposal = {
  solverStatus: "OPTIMAL",
  horizon: { from: "2026-12-08T03:30:00.000Z", to: "2026-12-08T18:30:00.000Z" },
  summary: { tasksRequested: 2, tasksScheduled: 1, tasksUnscheduled: 1, minutesScheduled: 120, minutesAvailable: 420, minutesRequired: 210 },
  proposedActivities: [{ taskId: "task-cuid-1", selectionId: "8b1d0c8e-0000-4000-8000-000000000001", startAt: "2026-12-08T08:30:00.000Z", endAt: "2026-12-08T10:30:00.000Z", durationMinutes: 120 }],
  unscheduledTasks: [{ taskId: "task-cuid-2", reason: "No free time remains inside configured availability." }],
  explanations: [{ taskId: "task-cuid-1", message: "Ranked 1 of 2 in Michael's priority order. It finishes before its due date." }, { taskId: null, message: "The times you set for your habits are kept free." }],
  warnings: [{ code: "TASK_ESTIMATE_REQUIRED", message: "1 task(s) need an estimated duration before they can be planned." }],
  taskDetails: [{ id: "task-cuid-1", title: "Write the grant application" }, { id: "task-cuid-2", title: "Update the CRM" }],
  approvalToken: "eyJzZWNyZXQiOnRydWV9.signature",
};

test("a proposal reaches Michael in the user's local time, with the planner's reasons and nothing to identify a record", () => {
  const result = proposalForModel(proposal, "Asia/Kolkata");
  assert.deepEqual(result.dates, { from: "2026-12-08", to: "2026-12-08" });
  assert.deepEqual(result.sessions, [{ task: "Write the grant application", date: "2026-12-08", when: "Tue, Dec 8, 2:00 PM – 4:00 PM", durationMinutes: 120 }]);
  assert.deepEqual(result.unscheduled, [{ task: "Update the CRM", reason: "No free time remains inside configured availability." }]);
  assert.deepEqual(result.explanations.map((item) => item.task), ["Write the grant application", null]);
  const sent = JSON.stringify(result);
  for (const secret of ["task-cuid-1", "task-cuid-2", "8b1d0c8e", "eyJzZWNyZXQ", "signature", "T08:30"]) assert.equal(sent.includes(secret), false, secret);
});

test("a plan the planner could not make is explained, not hidden", () => {
  // The note on how to explain it is the declaration's guidance, added by the engine for this status.
  assert.deepEqual(planNotMadeForModel("PLANNER_TIMEOUT", "The planner reached its time limit."), {
    status: "not_planned", code: "PLANNER_TIMEOUT", reason: "The planner reached its time limit.",
  });
});

test("calendar events and session times are labelled on the user's own clock", () => {
  assert.equal(localWhen("2026-12-10T05:30:00.000Z", "2026-12-10T06:30:00.000Z", "Asia/Kolkata"), "Thu, Dec 10, 11:00 AM – 12:00 PM");
  assert.equal(localWhen("2026-12-10T05:30:00.000Z", "2026-12-10T06:30:00.000Z", "Europe/London"), "Thu, Dec 10, 5:30 AM – 6:30 AM");
  const [event] = calendarEventsForModel([{ title: "Dentist", description: null, eventType: "COMMITMENT", schedulingMode: "FIXED", startAt: new Date("2026-12-10T05:30:00.000Z"), endAt: "2026-12-10T06:30:00.000Z" }], "Asia/Kolkata");
  assert.deepEqual(event, { title: "Dentist", description: null, eventType: "COMMITMENT", schedulingMode: "FIXED", date: "2026-12-10", when: "Thu, Dec 10, 11:00 AM – 12:00 PM", taskTitle: null });
});

const rows = [
  { id: "membership-1", name: "Priya Shah", email: "priya@acme.example", image: "https://cdn.example/p.png", role: "OWNER", status: "ACTIVE", joinedAt: "2026-10-02T09:00:00.000Z" },
  { id: "membership-2", name: "Leo Park", email: "leo@acme.example", image: null, role: "MEMBER", status: "ACTIVE", joinedAt: "2026-10-20T09:00:00.000Z" },
];

test("the member directory Michael reads carries names and roles, never emails, ids or images", () => {
  const members = membersForModel(rows);
  assert.deepEqual(members, [
    { name: "Priya Shah", role: "OWNER", status: "ACTIVE", joinedAt: "2026-10-02T09:00:00.000Z" },
    { name: "Leo Park", role: "MEMBER", status: "ACTIVE", joinedAt: "2026-10-20T09:00:00.000Z" },
  ]);
  const sent = JSON.stringify(members);
  assert.equal(/[\w.+-]+@[\w-]+\.[\w.-]+/.test(sent), false, "an email address reached the model");
  for (const identifier of ["membership-1", "membership-2", "cdn.example"]) assert.equal(sent.includes(identifier), false, identifier);
});

test("the directory is bounded", () => {
  const many = Array.from({ length: 150 }, (_, index) => ({ ...rows[1]!, name: `Member ${index}` }));
  assert.equal(membersForModel(many).length, 100);
  assert.equal(membersForModel(many, 5).length, 5);
});

test("a review's sessions and completions are told on the user's clock, never as UTC instants", () => {
  assert.equal(localMoment("2026-12-07T09:10:00.000Z", "Asia/Kolkata"), "Mon, Dec 7, 2:40 PM");
  assert.equal(localMoment(new Date("2026-12-07T23:30:00.000Z"), "Asia/Kolkata"), "Tue, Dec 8, 5:00 AM");
  assert.deepEqual(sessionsForModel([{ startAt: new Date("2026-12-07T08:30:00.000Z"), endAt: "2026-12-07T10:30:00.000Z" }], "Asia/Kolkata"), ["Mon, Dec 7, 2:00 PM – 4:00 PM"]);
  assert.deepEqual(sessionsForModel([], "Asia/Kolkata"), []);
});
