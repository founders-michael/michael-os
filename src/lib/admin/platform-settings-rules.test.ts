import assert from "node:assert/strict";
import test from "node:test";
import { diffConfig } from "@/lib/admin/config-diff";
import { PLATFORM_DEFAULTS, readPlatformSettings } from "@/lib/admin/platform-settings-model";
import { publishNeeds } from "@/lib/admin/platform-settings-rules";

const change = (values: Partial<typeof PLATFORM_DEFAULTS>) => publishNeeds(PLATFORM_DEFAULTS, { ...PLATFORM_DEFAULTS, ...values });

test("an ordinary setting needs no phrase; every switch needs its own", () => {
  assert.deepEqual(change({ supportEmail: "help@example.test" }), { ok: true, phrase: null });
  assert.deepEqual(change({ maintenanceMode: true }), { ok: true, phrase: "ENABLE MAINTENANCE" });
  assert.deepEqual(change({ michaelPaused: true }), { ok: true, phrase: "PAUSE MICHAEL" });
  assert.deepEqual(change({ signupsOpen: false }), { ok: true, phrase: "CLOSE SIGN-UPS" });
  assert.deepEqual(change({ disabledIntegrations: ["resend"] }), { ok: true, phrase: "DISCONNECT RESEND" });
  assert.deepEqual(publishNeeds({ ...PLATFORM_DEFAULTS, disabledIntegrations: ["resend"] }, PLATFORM_DEFAULTS), { ok: true, phrase: "CONNECT RESEND" });
});

test("two switches in one publish are refused", () => {
  assert.equal(change({ maintenanceMode: true, michaelPaused: true }).ok, false);
  assert.equal(change({ disabledIntegrations: ["resend", "planner"] }).ok, false);
});

test("a bad stored value falls back to its default and leaves the others alone", () => {
  const read = readPlatformSettings({ maintenanceMode: "yes", readOnlyMode: true, disabledIntegrations: ["nope"], impersonationMinutes: 600 });
  assert.equal(read.maintenanceMode, false);
  assert.equal(read.readOnlyMode, true);
  assert.deepEqual(read.disabledIntegrations, []);
  assert.equal(read.impersonationMinutes, 15);
});

test("the diff names each changed field in words, nested ones by path", () => {
  assert.deepEqual(diffConfig({ a: true, quiet: { start: "22:00", end: "07:00" }, list: [] }, { a: false, quiet: { start: "23:00", end: "07:00" }, list: ["x"] }), [
    { key: "a", before: "on", after: "off" }, { key: "list", before: "none", after: "x" }, { key: "quiet.start", before: "22:00", after: "23:00" },
  ]);
  assert.deepEqual(diffConfig({ a: 1 }, { a: 1 }), []);
});
