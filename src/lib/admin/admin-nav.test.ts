import assert from "node:assert/strict";
import test from "node:test";
import { ADMIN_NAV, activeNavHref, adminNavItems, canOpen, screenReady } from "@/lib/admin/admin-nav";

test("a link is shown only when the screen that owns its path is built", () => {
  const built = { ...ADMIN_NAV[0]!, items: [{ ...ADMIN_NAV[0]!.items[0]!, href: "/admin/a", ready: true }, { ...ADMIN_NAV[0]!.items[0]!, href: "/admin/a/b", ready: false }] };
  assert.equal(screenReady("/admin/a?tab=x", [built]), true);
  assert.equal(screenReady("/admin/a/123", [built]), true);
  assert.equal(screenReady("/admin/a/b", [built]), false);
  assert.equal(screenReady("/admin/unknown", [built]), false);
});

test("the sidebar lists only built screens, and the longest href owns a path", () => {
  assert.ok(adminNavItems().every((item) => item.ready));
  assert.equal(activeNavHref("/admin/users/abc"), "/admin/users");
  assert.equal(activeNavHref("/admin"), "/admin");
});

test("a screen opens with any one of its permissions", () => {
  assert.equal(canOpen({ anyOf: null }, []), true);
  assert.equal(canOpen({ anyOf: ["audit.read", "privacy.requests"] }, ["privacy.requests"]), true);
  assert.equal(canOpen({ anyOf: ["audit.read"] }, ["users.read"]), false);
});
