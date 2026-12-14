/** Compares two published configurations field by field, for the version history and the confirm step. Pure. */
export type ConfigChange = { key: string; before: string; after: string };

/** "quietHours.start" style keys; arrays compare and print as one value. */
export function flattenConfig(values: unknown, prefix = ""): Record<string, unknown> {
  if (!values || typeof values !== "object" || Array.isArray(values)) return prefix ? { [prefix]: values } : {};
  return Object.entries(values).reduce<Record<string, unknown>>((all, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === "object" && !Array.isArray(value) ? { ...all, ...flattenConfig(value, path) } : { ...all, [path]: value };
  }, {});
}

export function printConfigValue(value: unknown): string {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "on" : "off";
  if (Array.isArray(value)) return value.length ? value.map((item) => printConfigValue(item)).join(", ") : "none";
  return String(value);
}

export function diffConfig(before: unknown, after: unknown): ConfigChange[] {
  const was = flattenConfig(before);
  const now = flattenConfig(after);
  return [...new Set([...Object.keys(was), ...Object.keys(now)])]
    .filter((key) => JSON.stringify(was[key]) !== JSON.stringify(now[key]))
    .sort()
    .map((key) => ({ key, before: printConfigValue(was[key]), after: printConfigValue(now[key]) }));
}
