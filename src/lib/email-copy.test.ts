import assert from "node:assert/strict";
import test from "node:test";
import { brokenBraces, EMAIL_COPY_LIMITS, EMAIL_TEMPLATES, fillCopy, sampleValues, unknownVariables } from "@/emails/template-copy";
import { renderBrandedEmail } from "@/emails/render";
import { describeLifetime } from "@/lib/verification-email";

const logo = { kind: "cid" as const, contentId: "logo" };

test("every email's built-in words could be published as they are", () => {
  for (const template of EMAIL_TEMPLATES) {
    assert.deepEqual(unknownVariables(template.defaults, template), [], template.key);
    assert.equal(brokenBraces(template.defaults), false, template.key);
    for (const [field, max] of Object.entries(EMAIL_COPY_LIMITS)) {
      const text = template.defaults[field as keyof typeof EMAIL_COPY_LIMITS];
      assert.ok(text.trim().length > 0 && text.length <= max, `${template.key}.${field}`);
    }
    const filled = Object.values(fillCopy(template.defaults, sampleValues(template))).join(" ");
    assert.doesNotMatch(filled, /\{\{|\}\}/, template.key);
  }
});

test("a variable the email does not have, and braces that are not one, are found before publishing", () => {
  const spec = EMAIL_TEMPLATES.find((template) => template.key === "welcome")!;
  assert.deepEqual(unknownVariables({ ...spec.defaults, subject: "Hi {{taskTitle}}" }, spec), ["taskTitle"]);
  assert.equal(brokenBraces({ ...spec.defaults, body: "Hi {{first name}}" }), true);
  assert.equal(brokenBraces({ ...spec.defaults, body: "Hi {{ firstName }}" }), false);
});

test("a value that looks like a variable is shown as written, and markup is escaped", async () => {
  const { html, subject } = await renderBrandedEmail("announcement", { greetingName: null, values: { title: "{{firstName}} <b>", message: "First\n\nSecond <script>", buttonLabel: "Go" }, url: "https://app.example/x", settingsUrl: "https://app.example/s" }, logo);
  assert.equal(subject, "{{firstName}} <b>");
  assert.doesNotMatch(html, /<script>|<b>/);
  assert.match(html, /Hi there,/);
});

test("the verification email keeps its link in full, for a client that blocks buttons", async () => {
  const url = "https://app.example/api/auth/verify-email?token=abc";
  const { html, text } = await renderBrandedEmail("emailVerification", { greetingName: "Asha", values: { expiresIn: describeLifetime() }, url, showUrl: true, settingsUrl: "https://app.example/s" }, logo);
  assert.ok(html.includes(url) && text.includes(url));
  assert.match(text, /expires in 1 hour/);
});
