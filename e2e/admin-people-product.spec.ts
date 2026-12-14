import { expect, test, type Page } from "@playwright/test";

/**
 * The people and product screens doing their work, through the real buttons.
 * Nothing here reaches a real person: the ticket is from a test address, the
 * announcement goes to a beta programme holding only this run's admin and is
 * cancelled before its time, and the email edited is one nothing sends yet.
 * The teardown removes what this makes.
 */
const REASON = "End-to-end test of the console";
test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

async function confirm(page: Page, button: string, options: { phrase?: string; title?: string | RegExp } = {}) {
  const dialog = page.getByRole("dialog", options.title ? { name: options.title } : undefined).last();
  await expect(dialog.getByRole("button", { name: button, exact: true })).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill(REASON);
  if (options.phrase) await dialog.getByLabel(/^Type/).fill(options.phrase);
  await dialog.getByRole("button", { name: button, exact: true }).click();
}

test("a ticket is logged, answered, noted and resolved", async ({ page }) => {
  const subject = `E2E: reminders arrive twice ${Date.now()}`;
  await page.goto("/admin/support");
  await page.getByRole("button", { name: "New ticket" }).click();
  const create = page.getByRole("dialog", { name: "New ticket" });
  await create.getByLabel("From").fill("customer-e2e@example.test");
  await create.getByLabel("Subject").fill(subject);
  await create.getByLabel("Priority").selectOption("HIGH");
  await create.getByLabel("What they wrote").fill("Since yesterday my reminders arrive twice.");
  await create.getByRole("button", { name: "Create ticket" }).click();

  const drawer = page.getByRole("dialog", { name: new RegExp(subject) });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText("No LifestyleOS account uses this address.")).toBeVisible();
  await drawer.getByLabel("Answer", { exact: true }).fill("Thanks. We are looking into it.");
  await drawer.getByRole("button", { name: "Send answer" }).click();
  // A test address can never receive mail, and the console says so instead of claiming it was sent.
  await expect(drawer.getByText("Not emailed")).toBeVisible();
  await drawer.getByRole("button", { name: "Internal note" }).click();
  await drawer.getByLabel("Internal note", { exact: true }).fill("Two copies of the same task.");
  await drawer.getByRole("button", { name: "Add note" }).click();
  await expect(drawer.getByRole("listitem").filter({ hasText: "Two copies of the same task." })).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/ticket-drawer.png" });

  await drawer.getByRole("button", { name: "Mark resolved" }).click();
  const resolve = page.getByRole("dialog", { name: /^Resolve #/ });
  await resolve.getByLabel("How it was solved").fill("The copied task was removed.");
  await resolve.getByRole("button", { name: "Mark resolved" }).click();
  await expect(resolve).toBeHidden();
  await page.goto("/admin/support?tab=done");
  await expect(page.getByRole("row", { name: new RegExp(subject) })).toContainText("Resolved");
});

test("a beta programme is made, and its members can be written to, once", async ({ page, request }) => {
  const key = `e2e-${Date.now()}`;
  await page.goto("/admin/features?tab=beta");
  await page.getByRole("button", { name: "New programme" }).click();
  const form = page.getByRole("dialog", { name: "New beta programme" });
  await form.getByLabel("Name").fill("E2E pilot");
  await form.getByLabel("Key").fill(key);
  await form.getByLabel("What it is for").fill("Made and removed by the end-to-end test.");
  await form.getByRole("textbox", { name: "Members" }).fill("admin-e2e@example.test");
  await confirm(page, "Create", { title: "New beta programme" });
  await expect(page.getByRole("row", { name: new RegExp(key) })).toContainText("1");

  await page.goto("/admin/notifications?compose=new&audience=beta");
  const compose = page.getByRole("dialog", { name: "New announcement" });
  await compose.getByLabel("Name").fill("E2E announcement");
  await compose.getByLabel("Programme").selectOption(key);
  await expect(compose.getByText("1 person would get it")).toBeVisible();
  await compose.getByRole("button", { name: "Review" }).click();
  await expect(compose.getByRole("alert")).toContainText("title");
  await compose.getByLabel("Title").fill("Plan your month in a minute");
  await compose.getByLabel("Message").fill("Month planning now splits each goal into weeks.");
  await expect(compose.getByLabel("In the app", { exact: true })).toContainText("Plan your month in a minute");
  await compose.getByRole("button", { name: "Schedule", exact: true }).click();
  const tomorrow = new Date(Date.now() + 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 16);
  await compose.getByLabel("Date and time (IST)").fill(tomorrow);
  await compose.getByRole("button", { name: "Review" }).click();
  await confirm(page, "Schedule", { title: "Schedule this announcement" });

  const drawer = page.getByRole("dialog", { name: "E2E announcement" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText("1 person when it was written")).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/campaign-drawer.png" });
  const id = new URL(page.url()).searchParams.get("campaign")!;
  const approve = await request.patch(`/api/admin/notifications/campaigns/${id}`, { data: { decision: "approve", reason: REASON } });
  expect(approve.status(), "one that needs no approval cannot be approved").toBe(409);
  await drawer.getByRole("button", { name: "Cancel announcement" }).click();
  await confirm(page, "Cancel announcement", { title: "Cancel this announcement" });
  await expect(page.getByRole("dialog", { name: "E2E announcement" }).getByText("Cancelled", { exact: true })).toBeVisible();

  const outside = await request.post("/api/admin/notifications/campaigns", { data: { name: "E2E link", inApp: true, email: false, title: "Go here", body: "Somewhere else.", ctaLabel: null, link: "https://example.com", audience: "beta", audienceKey: key, scheduledFor: null, reason: REASON } });
  expect(outside.status(), "a link out of the app").toBe(400);
});

test("a type is paused with its phrase and resumed", async ({ page, request }) => {
  const refused = await request.patch("/api/admin/notifications/types/taskReminder", { data: { channel: "email", on: false, reason: REASON } });
  expect(refused.status(), "pausing without the phrase").toBe(400);
  const fixed = await request.patch("/api/admin/notifications/types/emailVerification", { data: { channel: "email", on: false, reason: REASON, confirmation: "PAUSE EMAIL VERIFICATION" } });
  expect(fixed.status(), "verification cannot be paused").toBe(400);

  await page.goto("/admin/notifications");
  const toggle = page.getByRole("switch", { name: "Announcements, Email" });
  await toggle.click();
  await confirm(page, "Pause", { phrase: "PAUSE ANNOUNCEMENTS" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await confirm(page, "Resume");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
});

test("an email's words are drafted, checked, published and restored", async ({ page, request }) => {
  await page.goto("/admin/templates");
  await page.getByLabel("Search emails").fill("streak");
  await page.getByRole("link", { name: /Habit streak/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Habit streak" })).toBeVisible();
  const subject = page.getByLabel("Subject");
  await subject.fill("Well done, {{nobody}}");
  await expect(page.getByText("This email does not have {{nobody}}.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeDisabled();
  await subject.fill("Well done, ");
  await page.getByRole("button", { name: "{{firstName}}" }).click();
  await expect(subject).toHaveValue("Well done, {{firstName}}");
  await expect(page.getByText("Well done, Asha")).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("You are editing the shared draft.", { exact: false })).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/template-editor.png", fullPage: true });
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await confirm(page, "Publish", { title: "Publish Habit streak, version 1" });
  await expect(page.getByText("Version 1", { exact: true }).first()).toBeVisible();

  const html = await request.post("/api/admin/templates/habitStreak/preview", { data: {} });
  expect(await html.json()).toMatchObject({ subject: "Well done, Asha" });
  const outsider = await request.post("/api/admin/templates/habitStreak/test", { data: { adminId: "not-an-admin" } });
  expect(outsider.status(), "a test to somebody who is not an admin").toBe(400);

  await page.getByRole("button", { name: "Restore the built-in words" }).click();
  await confirm(page, "Restore", { phrase: "ROLLBACK TO V0", title: "Restore the built-in words" });
  await expect(page.getByText("Version 2", { exact: true }).first()).toBeVisible();
  await expect(page.getByLabel("Subject")).toHaveValue("{{streakDays}} days of {{habitName}}");
});

test("a default is published as a version and rolled back", async ({ page, request }) => {
  await page.goto("/admin/config");
  const focus = page.getByLabel("Focus session");
  const before = Number(await focus.inputValue());
  const next = before === 55 ? 50 : 55;
  await focus.fill(String(next));
  await page.getByRole("button", { name: "Review and publish" }).click();
  await confirm(page, "Publish");
  await expect(page.getByText("Published.")).toBeVisible();
  const stale = await request.post("/api/admin/product-config", { data: { changes: { focusSessionMinutes: 60 }, reason: REASON, expectedVersion: 0 } });
  expect(stale.status(), "a page opened before someone else published").toBe(409);
  const wrong = await request.post("/api/admin/product-config", { data: { changes: { focusSessionMinutes: 5000 }, reason: REASON } });
  expect(wrong.status()).toBe(400);
  await page.goto("/admin/config?tab=versions");
  await expect(page.getByRole("listitem").filter({ hasText: "Live" }).first()).toContainText(String(next));
  const back = await request.post("/api/admin/product-config", { data: { changes: { focusSessionMinutes: before }, reason: REASON } });
  expect(back.status()).toBe(200);
});
