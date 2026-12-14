import assert from "node:assert/strict";
import test from "node:test";
import { safeFrames, serverErrorRecord } from "@/lib/server-error-model";

test("an error's message never reaches the record, even one shaped like a stack", () => {
  const error = new Error("Could not save \"Call the divorce lawyer\"\n    at my house (private)");
  error.stack = `Error: ${error.message}\n    at saveTask (/srv/app/src/lib/task-service.ts:120:9)\n    at async POST (file:///srv/app/src/app/api/tasks/route.ts:30:3)`;
  const record = serverErrorRecord(error, { method: "POST" }, { routePath: "/api/tasks/[taskId]", routeType: "route" })!;
  assert.deepEqual(record.frames, ["saveTask src/lib/task-service.ts:120", "POST src/app/api/tasks/route.ts:30"]);
  assert.doesNotMatch(JSON.stringify(record), /lawyer|house|private/);
  assert.equal(record.route, "/api/tasks/[taskId]");
});

test("redirects and prerender bail-outs are not errors", () => {
  assert.equal(serverErrorRecord(Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;replace;/login;307;" }), {}, {}), null);
  assert.equal(serverErrorRecord(Object.assign(new Error("x"), { digest: "HANGING_PROMISE_REJECTION" }), {}, {}), null);
  assert.equal(serverErrorRecord("boom", {}, {})!.errorName, "Error");
});

test("frames are capped, and a query string on a module path is dropped", () => {
  const stack = Array.from({ length: 12 }, (_, index) => `    at f${index} (/x/src/a.ts?token=abc:${index + 1}:1)`).join("\n");
  const frames = safeFrames(`Error: x\n${stack}`);
  assert.equal(frames.length, 6);
  assert.ok(frames.every((frame) => !frame.includes("token")));
});
