import assert from "node:assert/strict";
import test from "node:test";
import { judgeDns, senderDomain } from "@/lib/admin/email-dns-model";

test("the sending domain is read from either address form", () => {
  assert.equal(senderDomain("MichaelOS <hello@mail.example.com>"), "mail.example.com");
  assert.equal(senderDomain("hello@example.com"), "example.com");
  assert.equal(senderDomain("not an address"), null);
  assert.equal(senderDomain(undefined), null);
});

test("each record is judged by what it says, not only that it exists", () => {
  const states = (answers: Parameters<typeof judgeDns>[1]) => judgeDns("example.com", answers).map((check) => check.state);
  assert.deepEqual(states({ spfHost: "send.example.com", spf: ["v=spf1 include:amazonses.com ~all"], dkim: ["p=MIGfMA0GCSq"], dmarc: ["v=DMARC1; p=reject"] }), ["ok", "ok", "ok"]);
  assert.deepEqual(states({ spfHost: "send.example.com", spf: ["google-site-verification=x"], dkim: ["p="], dmarc: ["v=DMARC1; p=none;"] }), ["bad", "bad", "warn"]);
  assert.deepEqual(states({ spfHost: "send.example.com", spf: [], dkim: [], dmarc: [] }), ["bad", "bad", "bad"]);
});
