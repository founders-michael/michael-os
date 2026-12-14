import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * The operations screens doing their work, through the real buttons: an
 * incident from declared to resolved, a job run and paused, an integration
 * tested. The teardown removes what this makes. The platform switches stop
 * every user of the database the server points at, so they run only with
 * E2E_PLATFORM_SWITCHES=1 and are always switched back.
 */
const REASON = "End-to-end test of the console";
test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

async function confirm(page: Page, button: string, phrase?: string) {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: button, exact: true })).toBeDisabled();
  await dialog.getByLabel(/^Reason/).fill(REASON);
  if (phrase) await dialog.getByLabel(/^Type/).fill(phrase);
  await dialog.getByRole("button", { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("an incident is declared, updated and resolved", async ({ page }) => {
  const title = `E2E: reminders are late ${Date.now()}`;
  await page.goto("/admin/incidents");
  await page.getByRole("button", { name: "Declare incident" }).click();
  const declare = page.getByRole("dialog");
  await declare.getByLabel("Title").fill(title);
  await declare.getByLabel("Severity").selectOption("SEV2");
  await declare.getByLabel("Impact").fill("Reminders are up to 20 minutes late.");
  await declare.getByRole("button", { name: "Declare", exact: true }).click();

  const drawer = page.getByRole("dialog", { name: title });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/incident=/);
  await drawer.getByLabel("Status").selectOption("IDENTIFIED");
  await drawer.getByLabel("What changed").fill("The host's cron was switched off.");
  await drawer.getByRole("button", { name: "Post update" }).click();
  await expect(drawer.getByRole("listitem").filter({ hasText: "The host's cron was switched off." })).toBeVisible();

  await drawer.getByLabel("Status").selectOption("RESOLVED");
  await drawer.getByLabel("What changed").fill("Reminders are on time again.");
  await expect(drawer.getByRole("button", { name: "Resolve incident" })).toBeDisabled();
  await drawer.getByLabel("Resolution").fill("Cron is back on and alerts if it stops.");
  await drawer.getByRole("button", { name: "Resolve incident" }).click();
  await expect(drawer.getByRole("listitem").filter({ hasText: "Reminders are on time again." })).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/incident-drawer.png" });
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/incident=/);
  await expect(page.getByRole("row", { name: new RegExp(title) })).toContainText("Resolved");
});

test("a job runs on request, and a paused one refuses to", async ({ page, request }) => {
  await page.goto("/admin/jobs");
  await page.getByRole("button", { name: "Run now: Retry-key clean-up" }).click();
  await confirm(page, "Run now");
  await expect(page.getByText(/Retry-key clean-up(: \d+ handled\.| ran\. Nothing was due\.)/)).toBeVisible();

  await page.getByRole("button", { name: "Pause Retry-key clean-up" }).click();
  await confirm(page, "Pause");
  await expect(page.getByRole("row", { name: /Retry-key clean-up/ })).toContainText(REASON);
  const refused = await request.post("/api/admin/jobs/retry-key-cleanup/run", { data: { reason: REASON } });
  expect(refused.status()).toBe(409);
  const critical = await request.post("/api/admin/jobs/task-reminders/pause", { data: { paused: true, reason: REASON } });
  expect(critical.status()).toBe(409);

  await page.getByRole("button", { name: "Resume Retry-key clean-up" }).click();
  await confirm(page, "Resume");
  await expect(page.getByRole("button", { name: "Pause Retry-key clean-up" })).toBeVisible();
  await page.goto("/admin/jobs?tab=history");
  await expect(page.getByRole("row", { name: /Retry-key clean-up/ }).first()).toContainText("Started by an admin");
});

test("an integration is tested with the provider, and no key reaches the page", async ({ page }) => {
  await page.goto("/admin/integrations");
  const card = page.getByRole("article", { name: "Neon PostgreSQL" });
  await card.getByRole("button", { name: "Test Neon PostgreSQL" }).click();
  await expect(card.getByText("Answering normally.")).toBeVisible();
  const html = await page.content();
  for (const name of ["RESEND_API_KEY", "GOOGLE_CLIENT_SECRET", "UPSTASH_REDIS_REST_TOKEN", "CRON_SECRET", "DATABASE_URL"]) {
    const value = process.env[name];
    if (value) expect(html.includes(value), `${name} in the page`).toBe(false);
  }
});

test("a switch needs its phrase, and a wrong one changes nothing", async ({ request }) => {
  const wrong = await request.post("/api/admin/settings", { data: { changes: { maintenanceMode: true }, reason: REASON, confirmation: "yes" } });
  expect(wrong.status()).toBe(400);
  const none = await request.post("/api/admin/settings", { data: { changes: { maintenanceMode: true }, confirmation: "ENABLE MAINTENANCE" } });
  expect(none.status()).toBe(400);
  expect((await request.get("/api/tasks")).status()).not.toBe(503);
});

/** The proxy keeps settings for ten seconds, so a change is awaited, not assumed. */
async function statusOf(request: APIRequestContext, method: "get" | "post", path: string) {
  return (await request[method](path, method === "post" ? { data: {} } : undefined)).status();
}

test.describe("platform switches", () => {
  test.skip(!process.env.E2E_PLATFORM_SWITCHES, "Stops every user of this database; set E2E_PLATFORM_SWITCHES=1 to run it.");

  test("read-only refuses saves, maintenance replaces the app, and both leave the console up", async ({ page, request }) => {
    const set = (changes: Record<string, boolean>, confirmation: string) => request.post("/api/admin/settings", { data: { changes, reason: REASON, confirmation } });
    const wait = { timeout: 30_000, intervals: [1_000] };
    try {
      await page.goto("/admin/settings?tab=maintenance");
      await page.getByRole("switch", { name: "Read-only mode" }).click();
      await confirm(page, "Make read-only", "ENABLE READ ONLY");
      await expect(page.getByRole("switch", { name: "Read-only mode" })).toHaveAttribute("aria-checked", "true");
      await expect.poll(() => statusOf(request, "post", "/api/tasks"), wait).toBe(503);
      expect(await statusOf(request, "get", "/api/tasks"), "reads still work").not.toBe(503);
      expect((await set({ readOnlyMode: false }, "DISABLE READ ONLY")).status(), "the console can still save").toBe(200);

      expect((await set({ maintenanceMode: true }, "ENABLE MAINTENANCE")).status()).toBe(200);
      await expect.poll(() => statusOf(request, "get", "/api/tasks"), wait).toBe(503);
      expect(await (await request.get("/api/tasks")).json()).toMatchObject({ code: "MAINTENANCE" });
      await page.goto("/tasks");
      await expect(page.getByRole("heading", { name: "MichaelOS is down for maintenance" })).toBeVisible();
      await expect(page.getByText("We'll be back shortly.")).toBeVisible();
      if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/maintenance.png" });
      expect(await statusOf(request, "get", "/api/auth/get-session"), "sign-in stays up").toBe(200);
      expect((await page.goto("/admin/settings?tab=maintenance"))?.status(), "the console stays up").toBe(200);
      await expect(page.getByRole("switch", { name: "Maintenance mode" })).toHaveAttribute("aria-checked", "true");
    } finally {
      await set({ readOnlyMode: false }, "DISABLE READ ONLY");
      await set({ maintenanceMode: false }, "DISABLE MAINTENANCE");
    }
    await expect.poll(() => statusOf(request, "get", "/api/tasks"), wait).not.toBe(503);
  });
});
