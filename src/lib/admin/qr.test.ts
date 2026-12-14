import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { qrMatrix, qrPath } from "@/lib/admin/qr";
import { otpauthUri } from "@/lib/admin/totp";

const digest = (text: string) => createHash("sha256").update(qrMatrix(text)!.map((row) => row.map(Number).join("")).join("\n")).digest("hex").slice(0, 16);

test("the size follows the text, and text that does not fit gives null", () => {
  assert.equal(qrMatrix("A")!.length, 21);
  assert.equal(qrMatrix("x".repeat(14))!.length, 21, "14 bytes is the most version 1 holds at level M");
  assert.equal(qrMatrix("x".repeat(15))!.length, 25);
  assert.equal(qrMatrix("x".repeat(412))!.length, 77);
  assert.equal(qrMatrix("x".repeat(413)), null);
  assert.equal(qrPath("x".repeat(413)), null);
});

test("the three finder patterns are where scanners look", () => {
  const grid = qrMatrix("A")!;
  for (const [x, y] of [[0, 0], [14, 0], [0, 14]] as const) {
    assert.equal(grid[y]!.slice(x, x + 7).every(Boolean), true);
    assert.deepEqual(grid[y + 1]!.slice(x, x + 7), [true, false, false, false, false, false, true]);
  }
});

// Pinned after an independent decoder (Apple Vision) read codes of versions 1 to 15 back exactly.
test("the encoder's output has not changed since it was decoded", () => {
  const uri = otpauthUri({ secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", account: "admin@example.test", issuer: "MichaelOS Admin" });
  assert.deepEqual([digest("A"), digest(uri), digest("x".repeat(412))], ["bc9009ae87ca68f1", "e6ba0cdc9b889609", "1545cdf36ca5be9f"]);
});

test("the path keeps the four-module quiet zone", () => {
  const { side, path } = qrPath("A")!;
  assert.equal(side, 29);
  assert.ok(path.startsWith("M4 4h1v1h-1z"));
});
