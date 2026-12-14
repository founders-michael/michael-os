import test from "node:test";
import assert from "node:assert/strict";
import { describeUserAgent, maskIp, PRIVATE_CONTENT_FIELDS, selectedFields, USER_DETAIL_SELECT, USER_ROW_SELECT } from "@/lib/admin/user-dto";

const leaf = (path: string) => path.split(".").at(-1)!;

test("the Users list selects no private content", () => {
  const fields = selectedFields(USER_ROW_SELECT);
  assert.ok(fields.includes("email") && fields.includes("createdAt"), "the walker found the identity fields");
  for (const field of fields) assert.ok(!PRIVATE_CONTENT_FIELDS.includes(leaf(field) as never), `USER_ROW_SELECT selects ${field}`);
});

test("a user's page selects no private content, and reads related records only as counts", () => {
  const fields = selectedFields(USER_DETAIL_SELECT);
  for (const field of fields) assert.ok(!PRIVATE_CONTENT_FIELDS.includes(leaf(field) as never), `USER_DETAIL_SELECT selects ${field}`);
  for (const relation of ["tasks", "goals", "habits", "calendarEvents", "memories", "aiConversations", "knowledgeEntries", "captures"]) {
    assert.ok(!Object.hasOwn(USER_DETAIL_SELECT, relation), `${relation} must not be selected as rows`);
    assert.ok(fields.includes(`_count.${relation}`), `${relation} is counted`);
  }
  assert.ok(!Object.hasOwn(USER_DETAIL_SELECT, "context"), "My Context is never read");
});

test("the walker catches a content field at any depth", () => {
  const leaky = { id: true, tasks: { select: { id: true, title: true } } };
  assert.ok(selectedFields(leaky).includes("tasks.title"));
});

test("IP addresses are shown to the network only", () => {
  assert.equal(maskIp("203.0.113.42"), "203.0.113.x");
  assert.equal(maskIp("2001:db8:85a3:0:0:8a2e:370:7334"), "2001:db8:85a3::x");
  assert.equal(maskIp(null), null);
  assert.equal(maskIp("garbage"), "hidden");
});

test("user agents become device labels", () => {
  assert.equal(describeUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"), "Chrome on macOS");
  assert.equal(describeUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"), "Safari on iOS");
  assert.equal(describeUserAgent("okhttp/4.12.0"), "MichaelOS app on an unknown system");
  assert.equal(describeUserAgent(null), "Unknown device");
});
