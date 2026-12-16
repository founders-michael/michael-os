import { expect, test, type Page } from "@playwright/test";
import { adminNavItems } from "../src/lib/admin/admin-nav";

/**
 * Every built admin screen and tab, in light and dark: it renders its heading
 * and logs no console error and no uncaught exception. E2E_SCREENSHOTS=1 also
 * saves a full-page screenshot of each to test-results/screens/.
 */

const TABS: Record<string, readonly string[]> = {
  "/admin/users": ["active", "suspended", "unverified"],
  "/admin/support": ["waiting", "mine", "done", "all"],
  "/admin/engagement": ["funnels", "retention", "adoption", "segments"],
  "/admin/analytics": ["retention"],
  "/admin/features": ["plans", "flags", "beta"],
  "/admin/config": ["notifications", "region", "limits", "retention", "versions"],
  "/admin/notifications": ["scheduled", "log", "preferences"],
  "/admin/ai": ["routing", "prompts", "tools", "usage", "safety"],
  "/admin/ai/models": ["providers", "tools"],
  "/admin/ai/usage": ["policy", "limits", "versions"],
  "/admin/ai/memory": ["retrieval", "access", "deletion"],
  "/admin/billing": ["plans", "subscribers", "transactions", "coupons", "refunds"],
  "/admin/referrals": ["referrers", "rewards", "fraud", "payouts", "rules"],
  "/admin/security": ["sessions", "signins", "privacy"],
  "/admin/roles": ["admins", "approvals", "mine"],
  "/admin/jobs": ["failed", "history"],
  "/admin/incidents": ["logs"],
  "/admin/settings": ["michael", "maintenance", "email", "privacy", "versions"],
};

function routes(userId: string) {
  const ready = adminNavItems().filter((item) => item.ready).map((item) => item.href);
  const tabbed = Object.entries(TABS).flatMap(([href, tabs]) => (ready.includes(href) ? tabs.map((tab) => `${href}?tab=${tab}`) : []));
  return [...ready, ...tabbed, "/admin/ai?tab=tools&tool=get_my_tasks", "/admin/billing?tab=transactions&payment=pay_sample_1", "/admin/templates/taskReminder", "/admin/notifications?channel=push", "/admin/notifications?type=habitDigest", "/admin/notifications?compose=new&audience=inactive", `/admin/users/${userId}`, `/admin/users/${userId}?tab=sessions`, `/admin/users/${userId}?tab=support`, `/admin/users/${userId}?tab=history`];
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test.describe.configure({ mode: "serial" });
// One test walks about twenty pages, so the budget is per page; a page that hangs still fails by itself.
const PAGE_BUDGET_MS = 30_000;

for (const theme of ["light", "dark"] as const) {
  test(`every admin route renders in ${theme} without console errors`, async ({ page, request }) => {
    const users = await request.get("/api/admin/users?limit=1");
    expect(users.status()).toBe(200);
    const { rows } = await users.json() as { rows: Array<{ id: string }> };
    expect(rows.length).toBeGreaterThan(0);

    const all = routes(rows[0]!.id);
    test.setTimeout(all.length * PAGE_BUDGET_MS);
    page.setDefaultNavigationTimeout(PAGE_BUDGET_MS);
    // The top page only: an email preview is a sandboxed frame, where storage is refused.
    await page.addInitScript((value) => { if (window === window.top) localStorage.setItem("michael-theme", value); }, theme);
    for (const route of all) {
      await test.step(route, async () => {
        const errors = watchErrors(page);
        const started = Date.now();
        await page.goto(route);
        await expect(page.locator("h1").first(), route).toBeVisible();
        await expect(page.locator("html"), route).toHaveClass(new RegExp(`m-${theme}`));
        await page.waitForLoadState("networkidle");
        if (process.env.E2E_TIMINGS) console.log(`${String(Date.now() - started).padStart(6)} ms  ${theme}  ${route.replace(/[0-9a-f-]{36}/, ":id")}`);
        if (process.env.E2E_SCREENSHOTS) {
          const name = route.replace(/^\/admin\/?/, "").replace(/[^a-z0-9]+/gi, "-").replace(/-$/, "") || "dashboard";
          await page.screenshot({ path: `test-results/screens/${theme}-${name}.png`, fullPage: true });
        }
        expect(errors, `${route} console errors`).toEqual([]);
        page.removeAllListeners("console");
        page.removeAllListeners("pageerror");
      });
    }
  });
}

/**
 * On a phone (390 px): no page scrolls sideways (a wide table scrolls inside its own box), and every visible
 * control has a name a screen reader can say. Reports the elements at fault, not just the page.
 */
test("every admin route fits a phone and names its controls", async ({ page, request }) => {
  const users = await request.get("/api/admin/users?limit=1");
  const { rows } = await users.json() as { rows: Array<{ id: string }> };
  const all = routes(rows[0]!.id);
  test.setTimeout(all.length * PAGE_BUDGET_MS);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of all) {
    await test.step(route, async () => {
      await page.goto(route);
      await expect(page.locator("h1").first(), route).toBeVisible();
      await page.waitForLoadState("networkidle");
      const problems = await page.evaluate(() => {
        const found: string[] = [];
        const describe = (element: Element) => `${element.tagName.toLowerCase()}${element.className && typeof element.className === "string" ? "." + element.className.trim().split(/\s+/).slice(0, 2).join(".") : ""} "${(element.textContent ?? "").trim().slice(0, 30)}"`;
        const visible = (element: Element) => { const box = element.getBoundingClientRect(); const style = getComputedStyle(element); return box.width > 0 && box.height > 0 && style.visibility !== "hidden"; };
        const clipped = (element: Element) => {
          for (let parent = element.parentElement; parent; parent = parent.parentElement) {
            const overflow = getComputedStyle(parent).overflowX;
            if (overflow === "auto" || overflow === "scroll" || overflow === "hidden" || overflow === "clip") return true;
          }
          return false;
        };
        if (document.documentElement.scrollWidth > window.innerWidth + 1) {
          const wide = [...document.querySelectorAll("body *")].filter((element) => visible(element) && element.getBoundingClientRect().right > window.innerWidth + 1 && !clipped(element));
          // The outermost offenders only: their children are wide because they are.
          const outer = wide.filter((element) => !wide.some((other) => other !== element && other.contains(element)));
          found.push(`scrolls sideways (${document.documentElement.scrollWidth}px): ${outer.slice(0, 4).map(describe).join(", ")}`);
        }
        const nameOf = (element: Element) => {
          const labelled = element.getAttribute("aria-labelledby");
          if (labelled) return labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
          const label = element.getAttribute("aria-label") ?? (element.id ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`)?.textContent : null) ?? element.closest("label")?.textContent ?? element.getAttribute("title");
          if (label?.trim()) return label.trim();
          if (element.matches("input, select, textarea")) return "";
          const text = (element.textContent ?? "").trim() || [...element.querySelectorAll("img[alt], svg[aria-label]")].map((node) => node.getAttribute("alt") ?? node.getAttribute("aria-label")).join(" ").trim();
          return text;
        };
        const unnamed = [...document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=switch], [role=tab]")].filter((element) => visible(element) && !element.closest("[aria-hidden=true]") && !nameOf(element));
        if (unnamed.length) found.push(`unnamed controls: ${unnamed.slice(0, 4).map((element) => element.outerHTML.slice(0, 90)).join(" | ")}`);
        return found;
      });
      expect.soft(problems, route).toEqual([]);
    });
  }
});
