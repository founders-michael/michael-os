import assert from "node:assert/strict";
import test from "node:test";
import { INTEGRATIONS, integrationState, judgeOAuthProbe } from "@/lib/admin/integrations-model";
import { DISCONNECTABLE } from "@/lib/admin/platform-settings-model";

test("every disconnectable integration has exactly one card", () => {
  assert.deepEqual(INTEGRATIONS.flatMap((item) => (item.disconnect ? [item.disconnect] : [])).sort(), [...DISCONNECTABLE].sort());
});

test("a key is masked only from a variable the card names, and never from a URL", () => {
  for (const item of INTEGRATIONS) {
    if (item.secretEnv) { assert.ok(item.env.includes(item.secretEnv), item.key); assert.doesNotMatch(item.secretEnv, /URL$/); }
  }
});

test("a state says the most useful thing first", () => {
  const base = { configured: true, disconnected: false, lastTestOk: true, answering: null };
  assert.equal(integrationState(base), "connected");
  assert.equal(integrationState({ ...base, lastTestOk: null }), "unchecked");
  assert.equal(integrationState({ ...base, lastTestOk: false, answering: true }), "connected");
  assert.equal(integrationState({ ...base, lastTestOk: false }), "failing");
  assert.equal(integrationState({ ...base, answering: false }), "failing");
  assert.equal(integrationState({ ...base, disconnected: true, answering: false }), "disconnected");
  assert.equal(integrationState({ ...base, configured: false, disconnected: true }), "not_configured");
});

test("an OAuth probe passes only when the provider complains about the code, not the client", () => {
  assert.equal(judgeOAuthProbe("invalid_grant").ok, true);
  assert.equal(judgeOAuthProbe("bad_verification_code").ok, true);
  assert.equal(judgeOAuthProbe("invalid_client").ok, false);
  assert.equal(judgeOAuthProbe(null).ok, false);
});
