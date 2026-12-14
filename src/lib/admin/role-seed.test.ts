import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ROLE_SEED_MARKER, systemRoleSeedSql } from "@/lib/admin/role-seed";

test("the newest system-role seed in prisma/migrations equals the code's defaults", () => {
  const root = join(process.cwd(), "prisma", "migrations");
  const seeds = readdirSync(root).sort().map((folder) => {
    try { return readFileSync(join(root, folder, "migration.sql"), "utf8"); } catch { return ""; }
  }).filter((sql) => sql.includes(SYSTEM_ROLE_SEED_MARKER));
  assert.ok(seeds.length > 0, "no migration seeds the system roles");
  const newest = seeds.at(-1)!;
  const statement = newest.slice(newest.indexOf(SYSTEM_ROLE_SEED_MARKER));
  assert.equal(statement.slice(0, systemRoleSeedSql().length), systemRoleSeedSql());
});
