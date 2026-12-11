import assert from "node:assert/strict";
import test from "node:test";
import { approvalIdempotencyKey, issueApprovalToken, MAX_APPROVAL_LIFETIME_MS, verifyApprovalToken, type ApprovalPurpose } from "./approval-token";
import { canonicalJson, decideExisting, IDEMPOTENCY_PENDING_MS, requestHash, validIdempotencyKey } from "./idempotency-model";
import { toolAuditRows } from "./tool-audit-model";
import { buildDraft, draftRequestBody, missingRequiredFields } from "./ai/draft-model";

process.env.BETTER_AUTH_SECRET ??= "test-secret-that-is-long-enough-for-hmac-signing";

const parseScenario = (payload: unknown) => (payload && typeof payload === "object" && "minutes" in payload ? payload as { minutes: number } : null);
const now = Date.UTC(2026, 11, 10, 9, 0);

// ---------------------------------------------------------------- approval tokens

test("an approval verifies for the same purpose, user and payload, within its lifetime", () => {
  const { token, nonce } = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: { minutes: 600 }, now });
  const verified = verifyApprovalToken(token, { purpose: "scenario-commit", userId: "user-a", now: now + 60_000 }, parseScenario);
  assert.deepEqual(verified?.payload, { minutes: 600 });
  assert.equal(verified?.nonce, nonce);
});

test("another user's approval is refused", () => {
  const { token } = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: { minutes: 600 }, now });
  assert.equal(verifyApprovalToken(token, { purpose: "scenario-commit", userId: "user-b", now }, parseScenario), null);
});

test("an approval for one purpose never verifies for another (purpose-derived keys)", () => {
  const { token } = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: { minutes: 600 }, now });
  assert.equal(verifyApprovalToken(token, { purpose: "calendar-plan" as ApprovalPurpose, userId: "user-a", now }, parseScenario), null);
});

test("an expired approval is refused, and no lifetime can exceed the maximum", () => {
  const { token } = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: { minutes: 600 }, now, lifetimeMs: 60_000 });
  assert.equal(verifyApprovalToken(token, { purpose: "scenario-commit", userId: "user-a", now: now + 60_000 }, parseScenario), null);
  const long = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: { minutes: 1 }, now, lifetimeMs: 24 * 60 * 60 * 1000 });
  assert.equal(Date.parse(long.expiresAt) - now, MAX_APPROVAL_LIFETIME_MS);
});

test("a tampered payload or signature is refused", () => {
  const { token } = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: { minutes: 600 }, now });
  const [encoded, signature] = token.split(".") as [string, string];
  const forged = Buffer.from(Buffer.from(encoded, "base64url").toString("utf8").replace('"minutes":600', '"minutes":6000')).toString("base64url");
  assert.equal(verifyApprovalToken(`${forged}.${signature}`, { purpose: "scenario-commit", userId: "user-a", now }, parseScenario), null);
  const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "Q" : "A"}`;
  assert.equal(verifyApprovalToken(`${encoded}.${flipped}`, { purpose: "scenario-commit", userId: "user-a", now }, parseScenario), null);
  assert.equal(verifyApprovalToken(`${encoded}.${signature}.extra`, { purpose: "scenario-commit", userId: "user-a", now }, parseScenario), null);
  assert.equal(verifyApprovalToken("not-a-token", { purpose: "scenario-commit", userId: "user-a", now }, parseScenario), null);
});

test("a signed payload of the wrong shape is refused by the caller's parser", () => {
  const { token } = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: { other: true }, now });
  assert.equal(verifyApprovalToken(token, { purpose: "scenario-commit", userId: "user-a", now }, parseScenario), null);
});

test("an approval's idempotency key is a valid key, so it can be used at most once", () => {
  const { nonce } = issueApprovalToken({ purpose: "scenario-commit", userId: "user-a", payload: { minutes: 1 }, now });
  assert.equal(validIdempotencyKey(approvalIdempotencyKey(nonce)), true);
});

// ---------------------------------------------------------------- idempotency

test("idempotency keys are opaque and bounded", () => {
  assert.equal(validIdempotencyKey("draft_0123456789abcdef"), true);
  assert.equal(validIdempotencyKey("short"), false);
  assert.equal(validIdempotencyKey("has spaces in it here"), false);
  assert.equal(validIdempotencyKey("x".repeat(101)), false);
  assert.equal(validIdempotencyKey(null), false);
});

test("the same body hashes the same regardless of key order; a different body does not", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [1, 2], c: null } }), '{"a":{"c":null,"d":[1,2]},"b":1}');
  assert.equal(requestHash({ title: "Run", priority: "HIGH" }), requestHash({ priority: "HIGH", title: "Run" }));
  assert.notEqual(requestHash({ title: "Run" }), requestHash({ title: "Walk" }));
});

const stored = { operation: "POST /api/tasks", requestHash: requestHash({ title: "Run" }), responseStatus: 201, responseBody: { task: { id: "t1" } }, createdAt: new Date(now) };

test("a retry with the same key and body replays the stored response", () => {
  assert.deepEqual(decideExisting(stored, "POST /api/tasks", requestHash({ title: "Run" }), new Date(now + 1000)), { action: "replay", status: 201, body: { task: { id: "t1" } } });
});

test("a key reused for another body or operation is refused, never run again", () => {
  const otherBody = decideExisting(stored, "POST /api/tasks", requestHash({ title: "Walk" }));
  assert.equal(otherBody.action === "refuse" && otherBody.code, "IDEMPOTENCY_KEY_REUSED");
  const otherOperation = decideExisting(stored, "POST /api/goals", stored.requestHash);
  assert.equal(otherOperation.action === "refuse" && otherOperation.status, 422);
});

test("a request still running is refused as in progress, and a stuck one says so without inviting a blind retry", () => {
  const pending = { ...stored, responseStatus: null, responseBody: null };
  const running = decideExisting(pending, stored.operation, stored.requestHash, new Date(now + 1000));
  assert.equal(running.action === "refuse" && running.code, "IDEMPOTENCY_IN_PROGRESS");
  const stuck = decideExisting(pending, stored.operation, stored.requestHash, new Date(now + IDEMPOTENCY_PENDING_MS + 1));
  // Past the pending window the outcome was never recorded: its own code, not "still being saved" until pruning.
  assert.equal(stuck.action === "refuse" && stuck.code, "IDEMPOTENCY_UNFINISHED");
  assert.match(stuck.action === "refuse" ? stuck.message : "", /Check whether it was saved/);
});

// ---------------------------------------------------------------- tool audit

const trace = {
  correlationId: `turn_${"a".repeat(32)}`,
  tools: [
    { name: "get_my_tasks", status: "completed" as const, ms: 41.6 },
    { name: "draft_task", status: "invalid_arguments" as const, ms: 2 },
    { name: "Bad Name; DROP", status: "failed" as const, ms: 1 },
  ],
};

test("a personal turn's audit rows carry the tool, status, time and correlation id only", () => {
  const rows = toolAuditRows({ product: "lifestyle", userId: "user-a" }, trace);
  assert.deepEqual(rows, [
    { userId: "user-a", organizationId: null, product: "LIFESTYLE", tool: "get_my_tasks", status: "COMPLETED", durationMs: 42, correlationId: trace.correlationId },
    { userId: "user-a", organizationId: null, product: "LIFESTYLE", tool: "draft_task", status: "INVALID_ARGUMENTS", durationMs: 2, correlationId: trace.correlationId },
  ]);
});

test("a WorkOS turn is attributed to its authorized organization, and never without one", () => {
  assert.equal(toolAuditRows({ product: "work", userId: "user-a", organizationId: "org-1" }, trace)[0]?.organizationId, "org-1");
  assert.deepEqual(toolAuditRows({ product: "work", userId: "user-a" }, trace), []);
  assert.deepEqual(toolAuditRows({ product: "lifestyle", userId: "user-a", organizationId: "org-1" }, trace)[0]?.organizationId, null);
});

test("a malformed correlation id writes nothing", () => {
  assert.deepEqual(toolAuditRows({ product: "lifestyle", userId: "user-a" }, { ...trace, correlationId: "turn_x" }), []);
});

// ---------------------------------------------------------------- reminder and repeat proposals

test("a repeating task draft needs a due date, and saves the repeat anchored on it", () => {
  const draft = buildDraft("task", { title: "Water the plants", repeat: "weekly" }, "Asia/Kolkata");
  assert.deepEqual(draft.missing, ["dueDate"]);
  assert.equal(draftRequestBody(draft), null);
  const ready = buildDraft("task", { title: "Water the plants", repeat: "WEEKLY", dueDate: "2026-12-11" }, "Asia/Kolkata");
  assert.deepEqual(draftRequestBody(ready)?.recurrence, { frequency: "WEEKLY", interval: 1, weekdays: [5], monthDay: null, endsOn: null });
  const monthly = buildDraft("task", { title: "Pay rent", repeat: "MONTHLY", dueDate: "2026-12-01" }, "Asia/Kolkata");
  assert.deepEqual(draftRequestBody(monthly)?.recurrence, { frequency: "MONTHLY", interval: 1, weekdays: [], monthDay: 1, endsOn: null });
});

test("a reminder needs both its day and its time before the draft can be saved", () => {
  assert.deepEqual(missingRequiredFields("task", { title: "Call mum", priority: "MEDIUM", reminderDate: "2026-12-11" }), ["reminderTime"]);
  assert.deepEqual(missingRequiredFields("task", { title: "Call mum", priority: "MEDIUM", reminderTime: "18:00" }), ["reminderDate"]);
  const ready = buildDraft("task", { title: "Call mum", reminderDate: "2026-12-11", reminderTime: "6:00" }, "Asia/Kolkata");
  assert.deepEqual(draftRequestBody(ready)?.reminder, { date: "2026-12-11", time: "06:00" });
});

test("an unknown repeat value is dropped, not guessed", () => {
  const draft = buildDraft("task", { title: "Stretch", repeat: "HOURLY" }, "Asia/Kolkata");
  assert.equal(draft.values.repeat, undefined);
  assert.equal(draftRequestBody(draft)?.recurrence, undefined);
});
