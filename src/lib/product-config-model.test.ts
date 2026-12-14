import assert from "node:assert/strict";
import test from "node:test";
import { PRODUCT_DEFAULTS, productConfigSchema, readProductConfig, routineDefaults, scheduleDefaults } from "@/lib/product-config-model";
import { defaultProfileFormData, profileProgressSchema } from "@/lib/profile-validation";

test("the defaults are valid, and are what setup used before they could be changed", () => {
  assert.equal(productConfigSchema.safeParse(PRODUCT_DEFAULTS).success, true);
  assert.deepEqual(defaultProfileFormData("Asha", routineDefaults(PRODUCT_DEFAULTS)), defaultProfileFormData("Asha"));
});

test("a field that does not validate falls back alone", () => {
  const read = readProductConfig({ wakeUpTime: "6am", bedtime: "23:15", timeZone: "Mars/Olympus", maxAlertsPerDay: 99, readNotificationDays: 5, focusSessionMinutes: 25 });
  assert.equal(read.wakeUpTime, PRODUCT_DEFAULTS.wakeUpTime);
  assert.equal(read.bedtime, "23:15");
  assert.equal(read.timeZone, "Asia/Kolkata");
  assert.equal(read.maxAlertsPerDay, 3);
  assert.equal(read.readNotificationDays, 0, "5 days is neither keep nor a real retention period");
  assert.equal(read.focusSessionMinutes, 25);
  assert.deepEqual(readProductConfig(null), PRODUCT_DEFAULTS);
});

test("whatever is published, a new account's setup can be saved as it stands", () => {
  for (const workWeek of ["MON_FRI", "MON_SAT", "SUN_THU"] as const) {
    const data = defaultProfileFormData("Asha", routineDefaults({ ...PRODUCT_DEFAULTS, workWeek, timeZone: "Europe/London", planningStyle: "FLEXIBLE" }));
    assert.equal(profileProgressSchema.safeParse({ ...data, onboardingStep: 0 }).success, true, workWeek);
  }
  assert.equal(scheduleDefaults(PRODUCT_DEFAULTS).alertsEnabled, true);
});
