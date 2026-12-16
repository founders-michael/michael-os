import { execFileSync } from "node:child_process";
import { expect, test as setup } from "@playwright/test";
import { generateTotpSecret, totp } from "../src/lib/admin/totp";

export const ADMIN_STATE = "e2e/.auth/admin.json";

/**
 * Signs in as the run's Super Admin through the real endpoints and sets up an
 * authenticator on the real screen, reading the key from the page as a person
 * would: a code from another key and one from a wrong clock are refused with
 * what to fix, then the right one, pasted with the space apps show, gets in.
 */
setup("sign in as the e2e Super Admin and set up an authenticator", async ({ page, baseURL }) => {
  const output = execFileSync("npx", ["tsx", "scripts/e2e-admin.ts", "setup"], { encoding: "utf8" });
  const { email, password } = JSON.parse(output) as { email: string; password: string };

  const signIn = await page.request.post("/api/auth/sign-in/email", { data: { email, password }, headers: { origin: baseURL! } });
  expect(signIn.status(), "password sign-in").toBe(200);
  expect((await page.request.get("/api/admin/users?limit=1")).status(), "admin API before MFA").toBe(403);

  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Set up your authenticator" })).toBeVisible();
  await expect(page.getByRole("img", { name: "QR code with your setup key" })).toBeVisible();
  const secret = (await page.locator(".adm-secret").innerText()).replace(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: "test-results/screens/mfa-setup.png", fullPage: true });

  const code = page.getByLabel("6-digit code");
  const submit = page.getByRole("button", { name: "Confirm and continue" });
  const alert = page.locator(".adm-error-text");
  // A code from another key, chosen so it matches no step of the right key within two days either way: the
  // screen looks that far for a wrong clock, and a random code otherwise matches one about 1 run in 300.
  const steps = new Set(Array.from({ length: 2 * 5_760 + 1 }, (_, index) => totp(secret, Date.now() + (index - 5_760) * 30_000)));
  let wrong = totp(generateTotpSecret(), Date.now());
  while (steps.has(wrong)) wrong = totp(generateTotpSecret(), Date.now());
  await code.fill(wrong);
  await submit.click();
  await expect(alert).toContainText("different key");
  await code.fill(totp(secret, Date.now() - 10 * 60_000));
  await submit.click();
  // A new 30-second step may start before the server reads the code, which makes it 10½ minutes: "11".
  await expect(alert).toContainText(/clock is about 1[01] minutes behind/);

  const right = totp(secret, Date.now());
  await code.fill(`${right.slice(0, 3)} ${right.slice(3)}`);
  await expect(code).toHaveValue(right);
  await submit.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Ishaan");
  expect((await page.request.get("/api/admin/users?limit=1")).status(), "admin API after MFA").toBe(200);
  await page.context().storageState({ path: ADMIN_STATE });
});
