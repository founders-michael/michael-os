import assert from "node:assert/strict";
import test from "node:test";
import { platformGate } from "@/lib/platform-gate";

const off = { maintenanceMode: false, readOnlyMode: false };
const decide = (pathname: string, method = "GET", settings = off) => platformGate({ pathname, method }, settings);

test("nothing is gated while both switches are off", () => {
  for (const path of ["/", "/tasks", "/api/tasks", "/admin"]) assert.equal(decide(path, "POST"), "pass");
});

test("maintenance closes pages and APIs but never the console, sign-in or the scheduler", () => {
  const on = { ...off, maintenanceMode: true };
  assert.equal(decide("/tasks", "GET", on), "maintenance-page");
  assert.equal(decide("/api/tasks", "GET", on), "maintenance-api");
  for (const path of ["/admin", "/admin/settings", "/api/admin/settings", "/api/auth/sign-in/email", "/api/internal/reminders/run", "/maintenance"]) assert.equal(decide(path, "POST", on), "pass", path);
  // A path that only starts like an exempt one is not exempt.
  assert.equal(decide("/administrator", "GET", on), "maintenance-page");
  assert.equal(decide("/api/administer", "GET", on), "maintenance-api");
});

test("read-only refuses saves and lets reads through", () => {
  const on = { ...off, readOnlyMode: true };
  assert.equal(decide("/api/tasks", "GET", on), "pass");
  for (const method of ["POST", "patch", "PUT", "DELETE"]) assert.equal(decide("/api/tasks", method, on), "read-only", method);
  assert.equal(decide("/api/admin/settings", "POST", on), "pass");
});
