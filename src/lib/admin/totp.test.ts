import test from "node:test";
import assert from "node:assert/strict";
import { base32Decode, base32Encode, generateTotpSecret, hotp, otpauthUri, totp, totpDriftSeconds, totpStep, verifyTotp } from "@/lib/admin/totp";

// RFC 6238 Appendix B, SHA-1: the ASCII secret "12345678901234567890", eight digits.
const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");
const RFC_VECTORS: Array<[number, string]> = [
  [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
  [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"],
];

test("matches the RFC 6238 SHA-1 test vectors", () => {
  for (const [seconds, expected] of RFC_VECTORS) assert.equal(hotp(RFC_SECRET, totpStep(seconds * 1000), 8), expected, `T=${seconds}`);
});

test("matches the RFC 4226 HOTP vectors", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  expected.forEach((code, counter) => assert.equal(hotp(RFC_SECRET, BigInt(counter)), code));
});

test("base32 round-trips and ignores spacing and case", () => {
  const bytes = Buffer.from("12345678901234567890", "ascii");
  const encoded = base32Encode(bytes);
  assert.equal(encoded, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(base32Decode(encoded.toLowerCase().replace(/(.{4})/g, "$1 ")), bytes);
  assert.throws(() => base32Decode("not-base32!"));
});

test("a generated secret is 160 bits", () => {
  const secret = generateTotpSecret();
  assert.equal(secret.length, 32);
  assert.equal(base32Decode(secret).length, 20);
});

test("accepts the current code and one step of drift either side, nothing further", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_000_000;
  assert.ok(verifyTotp(secret, totp(secret, now), now).ok);
  assert.ok(verifyTotp(secret, totp(secret, now - 30_000), now).ok);
  assert.ok(verifyTotp(secret, totp(secret, now + 30_000), now).ok);
  assert.equal(verifyTotp(secret, totp(secret, now - 90_000), now).ok, false);
  assert.equal(verifyTotp(secret, "12345", now).ok, false);
  assert.equal(verifyTotp(secret, "abcdef", now).ok, false);
});

test("a used step never works again, nor an earlier one", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_000_000;
  const first = verifyTotp(secret, totp(secret, now), now);
  assert.ok(first.ok);
  assert.equal(verifyTotp(secret, totp(secret, now), now, first.step).ok, false);
  assert.equal(verifyTotp(secret, totp(secret, now - 30_000), now, first.step).ok, false);
  assert.ok(verifyTotp(secret, totp(secret, now + 30_000), now + 30_000, first.step).ok);
});

test("otpauth URI names the issuer and account", () => {
  const uri = otpauthUri({ secret: "ABC", account: "admin@example.test", issuer: "MichaelOS Admin" });
  assert.match(uri, /^otpauth:\/\/totp\/MichaelOS%20Admin%3Aadmin%40example\.test\?/);
  assert.match(uri, /secret=ABC/);
  assert.match(uri, /issuer=MichaelOS%20Admin/);
});

test("the otpauth URI spells spaces as %20, so apps do not show a plus in the issuer", () => {
  const uri = otpauthUri({ secret: "ABC", account: "admin@example.test", issuer: "MichaelOS Admin" });
  assert.ok(uri.includes("issuer=MichaelOS%20Admin"));
  assert.ok(!uri.includes("+"));
  assert.equal(new URL(uri).searchParams.get("secret"), "ABC");
});

test("drift names how far a right code's clock is off, and is null for another key's code", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_000_000;
  assert.equal(totpDriftSeconds(secret, totp(secret, now - 600_000), now), -600);
  assert.equal(totpDriftSeconds(secret, totp(secret, now + 5.5 * 3_600_000), now), 5.5 * 3600);
  assert.equal(totpDriftSeconds(secret, totp(base32Encode(Buffer.from("another-secret-bytes")), now), now), null);
  assert.equal(totpDriftSeconds(secret, "12345", now), null);
  assert.equal(verifyTotp(secret, totp(secret, now - 600_000), now).ok, false, "explaining a code never admits it");
});
