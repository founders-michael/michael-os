import { execFileSync } from "node:child_process";
import { test as teardown } from "@playwright/test";

teardown("remove the e2e Super Admin", () => {
  execFileSync("npx", ["tsx", "scripts/e2e-admin.ts", "teardown"], { encoding: "utf8" });
});
