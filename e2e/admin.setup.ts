import { execFileSync } from "node:child_process";
import { expect, test as setup } from "@playwright/test";
import { totp } from "../src/lib/admin/totp";

export const ADMIN_STATE = "e2e/.auth/admin.json";

/** Signs in as the run's Super Admin through the real endpoints and passes the TOTP step, then saves the cookies. */
setup("sign in as the e2e Super Admin and pass MFA", async ({ request, baseURL }) => {
  const output = execFileSync("npx", ["tsx", "scripts/e2e-admin.ts", "setup"], { encoding: "utf8" });
  const { email, password, totpSecret } = JSON.parse(output) as { email: string; password: string; totpSecret: string };
  const headers = { origin: baseURL! };

  const signIn = await request.post("/api/auth/sign-in/email", { data: { email, password }, headers });
  expect(signIn.status(), "password sign-in").toBe(200);

  const blocked = await request.get("/api/admin/users?limit=1");
  expect(blocked.status(), "admin API before MFA").toBe(403);

  const mfa = await request.post("/api/admin/mfa", { data: { code: totp(totpSecret, Date.now()) }, headers });
  expect(mfa.status(), "TOTP step").toBe(200);

  const allowed = await request.get("/api/admin/users?limit=1");
  expect(allowed.status(), "admin API after MFA").toBe(200);
  await request.storageState({ path: ADMIN_STATE });
});
