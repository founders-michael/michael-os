import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests of the admin console against a running dev server (one is
 * started when none is up). The browser is the installed Google Chrome with a
 * fresh temporary profile, so no browser download is needed and the
 * developer's own profile is never touched. The setup project makes a
 * throwaway Super Admin for the run; the teardown project removes it.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: { baseURL, channel: "chrome", trace: "retain-on-failure" },
  projects: [
    { name: "setup", testMatch: /admin\.setup\.ts/, teardown: "teardown" },
    { name: "teardown", testMatch: /admin\.teardown\.ts/ },
    { name: "admin", testMatch: /.*\.spec\.ts/, dependencies: ["setup"], use: { storageState: "e2e/.auth/admin.json" } },
  ],
  webServer: { command: "npm run dev", url: baseURL, reuseExistingServer: true, timeout: 180_000 },
});
