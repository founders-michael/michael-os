import { expect, test, type Page } from "@playwright/test";

/**
 * The Michael AI and revenue screens doing their work, through the real
 * buttons. What is published here never reaches anyone: the model added is
 * used for nothing, the tool switched off is switched on again, and the run
 * ends on the values it began with. Parts that need Michael's engine are
 * skipped when it is not running; no test calls a model.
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
  await expect(dialog).toBeHidden();
}

async function engineIsUp(page: Page) {
  await page.goto("/admin/ai");
  return (await page.getByText("Engine not reachable").count()) === 0;
}

test("a message is read by the engine, routed and checked, without a model", async ({ page }) => {
  test.skip(!(await engineIsUp(page)), "Michael's engine is not running.");
  await page.goto("/admin/ai?tab=routing");
  await page.getByLabel("Message", { exact: true }).fill("Plan my week around gym and reading");
  await page.getByLabel("A reply to check (optional)").fill("I've added the gym to your calendar.");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const card = page.locator("section", { has: page.getByRole("heading", { name: "Try a message" }) }).first();
  await expect(card.getByText(/Asking for a plan for their time/)).toBeVisible();
  await expect(card.getByText("Planning", { exact: true })).toBeVisible();
  await expect(card.getByText("Claims a save")).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/ai-routing-test.png", fullPage: true });
});

test("a model is added, priced, switched off and removed, each as a version", async ({ page }) => {
  const name = `e2e-model-${Date.now()}`;
  await page.goto("/admin/ai/models");
  await page.getByRole("button", { name: "Add a model" }).click();
  const form = page.getByRole("dialog", { name: "Add a model" });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("₹ per 10 lakh tokens read").fill("25");
  await form.getByLabel("₹ per 10 lakh tokens written").fill("210");
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/ai-add-model.png" });
  await confirm(page, "Add model", { title: "Add a model" });
  const card = page.getByRole("article", { name });
  await expect(card).toContainText("₹25.00 read");
  await card.getByRole("switch", { name }).click();
  await confirm(page, "Switch off");
  await expect(card.getByText("Off", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: `Remove ${name}` }).click();
  await confirm(page, "Remove");
  await expect(page.getByRole("article", { name })).toHaveCount(0);
  await page.goto("/admin/ai/usage?tab=versions");
  await expect(page.getByText(new RegExp(name)).first()).toBeVisible();
});

test("switching off a tool needs its phrase, and it comes back", async ({ page, request }) => {
  const refused = await request.post("/api/admin/ai/tools", { data: { tool: "get_my_habits", enabled: false, reason: REASON, confirmation: "DISABLE" } });
  expect(refused.status()).toBe(400);
  await page.goto("/admin/ai?tab=tools");
  const control = page.getByRole("switch", { name: "Your habits" });
  await expect(control).toHaveAttribute("aria-checked", "true");
  await control.click();
  await confirm(page, "Switch off", { phrase: "DISABLE GET_MY_HABITS" });
  await expect(control).toHaveAttribute("aria-checked", "false");
  await control.click();
  await confirm(page, "Switch on");
  await expect(control).toHaveAttribute("aria-checked", "true");
});

test("a budget that cannot work is refused, and one that can is published", async ({ page, request }) => {
  const wrong = await request.post("/api/admin/ai/budget", { data: { changes: { throttle: true }, reason: REASON } });
  expect(wrong.status()).toBe(400);
  expect((await wrong.json()).error).toContain("budget");
  await page.goto("/admin/ai/usage?tab=policy");
  await page.getByLabel("Monthly budget", { exact: true }).fill("5000");
  await page.getByRole("button", { name: "Review and publish" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Monthly budget: 0 → 5000");
  await confirm(page, "Publish");
  await page.goto("/admin/ai/usage");
  await expect(page.getByText(/of ₹5,000/).first()).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/ai-usage-budget.png", fullPage: true });
  const back = await request.post("/api/admin/ai/budget", { data: { changes: { monthlyBudgetInr: 0 }, reason: REASON } });
  expect(back.status()).toBe(200);
});

test("a prompt draft is compared, cannot skip evaluation, and is withdrawn", async ({ page, request }) => {
  test.skip(!(await engineIsUp(page)), "Michael's engine is not running.");
  await page.goto("/admin/ai?tab=prompts");
  const box = page.getByLabel("Text", { exact: true });
  const live = await box.inputValue();
  await box.fill(`${live} Costs $5.`);
  await expect(page.getByText("Write $$ for a dollar sign")).toBeVisible();
  await box.fill(`${live} Keep answers short.`);
  await expect(page.getByRole("region", { name: "Draft text" }).locator("ins")).toContainText("Keep answers short.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/draft=/);
  await expect(page.getByRole("button", { name: "Propose for release" })).toBeDisabled();
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/ai-prompt-draft.png", fullPage: true });
  const id = new URL(page.url()).searchParams.get("draft")!;
  const early = await request.patch(`/api/admin/ai/prompts/${id}`, { data: { action: "propose", reason: REASON } });
  expect(early.status(), "proposing before evaluating").toBe(409);
  await page.getByRole("button", { name: "Withdraw" }).click();
  await confirm(page, "Withdraw");
  await expect(page).not.toHaveURL(/draft=/);

  await page.goto("/admin/ai?tab=safety");
  await page.getByRole("button", { name: "Check the engine" }).click();
  await expect(page.getByText(/\d+ of \d+ prepared answers went through/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("cell", { name: "Engine check" }).first()).toBeVisible();
});

test("memories are erased only with the phrase, for an account that has some", async ({ page, request }) => {
  await page.goto("/admin/ai/memory?tab=deletion");
  await page.getByRole("button", { name: "Erase memories" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Account email").fill("admin-e2e@example.test");
  await dialog.getByLabel("Ticket or request").fill("E2E-1");
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByLabel(/^Type/).fill("PURGE MEMORIES");
  await dialog.getByRole("button", { name: "Erase now" }).click();
  await expect(dialog.getByRole("alert")).toContainText("nothing for Michael to remember");
  const noPhrase = await request.post("/api/admin/ai/memory-purge", { data: { email: "admin-e2e@example.test", reference: "E2E-1", reason: REASON, confirmation: "yes" } });
  expect(noPhrase.status()).toBe(400);
});

test("billing is marked as sample, and its buttons change nothing for good", async ({ page }) => {
  await page.goto("/admin/billing?tab=coupons");
  await expect(page.getByText("Nothing on this screen is real")).toBeVisible();
  await page.getByRole("button", { name: "New coupon" }).click();
  const dialog = page.getByRole("dialog", { name: "New coupon" });
  await dialog.getByLabel("Code").fill("E2ETEST");
  await dialog.getByLabel("Percent", { exact: true }).fill("200");
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("over 100");
  await dialog.getByLabel("Percent", { exact: true }).fill("20");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText(/Sample only\. No coupon was created/)).toBeVisible();
  await expect(page.getByRole("row", { name: /E2ETEST/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("row", { name: /DIWALI26/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /E2ETEST/ })).toHaveCount(0);

  await page.goto("/admin/referrals?tab=rewards");
  await page.getByRole("button", { name: "Approve all that can be" }).click();
  await expect(page.getByRole("dialog")).toContainText(/left out: flagged, held or already approved/);
  await confirm(page, "Approve");
  await expect(page.getByRole("cell", { name: "Held" }).first()).toBeVisible();
});
