import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { openSecret, sealSecret, secretBoxKey } from "@/lib/admin/secret-box";

test("seals and opens; each seal is different", () => {
  const key = randomBytes(32);
  const a = sealSecret("JBSWY3DPEHPK3PXP", key);
  const b = sealSecret("JBSWY3DPEHPK3PXP", key);
  assert.notEqual(a, b);
  assert.ok(!a.includes("JBSWY3DPEHPK3PXP"));
  assert.equal(openSecret(a, key), "JBSWY3DPEHPK3PXP");
});

test("a tampered seal or the wrong key fails to open", () => {
  const key = randomBytes(32);
  const sealed = sealSecret("secret", key);
  const parts = sealed.split(".");
  const flipped = Buffer.from(parts[3]!, "base64url");
  flipped[0] = flipped[0]! ^ 1;
  assert.throws(() => openSecret([parts[0], parts[1], parts[2], flipped.toString("base64url")].join("."), key));
  assert.throws(() => openSecret(sealed, randomBytes(32)));
  assert.throws(() => openSecret("v0.a.b.c", key));
});

test("the key comes from ADMIN_MFA_ENCRYPTION_KEY, else from BETTER_AUTH_SECRET", () => {
  const explicit = randomBytes(32);
  assert.deepEqual(secretBoxKey({ ADMIN_MFA_ENCRYPTION_KEY: explicit.toString("base64") }), explicit);
  assert.throws(() => secretBoxKey({ ADMIN_MFA_ENCRYPTION_KEY: randomBytes(16).toString("base64") }));
  const derived = secretBoxKey({ BETTER_AUTH_SECRET: "x".repeat(40) });
  assert.equal(derived.length, 32);
  assert.deepEqual(secretBoxKey({ BETTER_AUTH_SECRET: "x".repeat(40) }), derived);
  assert.notDeepEqual(secretBoxKey({ BETTER_AUTH_SECRET: "y".repeat(40) }), derived);
  assert.throws(() => secretBoxKey({}));
});
