import test from "node:test";
import assert from "node:assert/strict";
import { auditHash, canonicalJson, findChainBreak, type AuditChainFields, type ChainRow } from "@/lib/admin/audit-chain";

const fields = (action: string, minute: number): AuditChainFields => ({
  occurredAt: new Date(Date.UTC(2026, 11, 14, 9, minute)), actorId: "admin-1", actorEmail: "admin@example.test", actorRole: "SECURITY_ADMIN",
  action, category: "users", targetType: "user", targetId: `user-${minute}`, result: "SUCCESS", reason: "Ticket 42", details: { count: 1 },
  ipAddress: "203.0.113.4", userAgent: "test",
});

function chain(count: number): ChainRow[] {
  const rows: ChainRow[] = [];
  let prevHash: string | null = null;
  for (let index = 0; index < count; index++) {
    const row = fields(`users.action${index}`, index);
    const hash = auditHash(prevHash, row);
    rows.push({ ...row, id: BigInt(index + 1), prevHash, hash });
    prevHash = hash;
  }
  return rows;
}

test("canonical JSON ignores key order and undefined", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } }), canonicalJson({ a: { d: [1, { y: 2, z: 1 }] }, b: 1 }));
});

test("an untouched chain is intact", () => {
  assert.equal(findChainBreak(chain(5)), null);
  assert.equal(findChainBreak([]), null);
});

test("an edited field breaks that row's hash", () => {
  const rows = chain(5);
  rows[2] = { ...rows[2]!, reason: "edited" };
  assert.deepEqual(findChainBreak(rows), { id: "3", reason: "hash" });
});

test("a removed row breaks the link after it", () => {
  const rows = chain(5);
  rows.splice(2, 1);
  assert.deepEqual(findChainBreak(rows), { id: "4", reason: "link" });
});

test("a re-hashed forgery still breaks the next link", () => {
  const rows = chain(4);
  const forged = { ...rows[1]!, result: "DENIED" };
  rows[1] = { ...forged, hash: auditHash(forged.prevHash, forged) };
  assert.deepEqual(findChainBreak(rows), { id: "3", reason: "link" });
});

test("a run checked from its middle uses its anchor", () => {
  const rows = chain(5);
  assert.equal(findChainBreak(rows.slice(2), rows[1]!.hash), null);
  assert.deepEqual(findChainBreak(rows.slice(2), "0".repeat(64)), { id: "3", reason: "link" });
});
