import assert from "node:assert/strict";
import test from "node:test";
import { membersForModel } from "@/lib/ai/tool-results";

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
