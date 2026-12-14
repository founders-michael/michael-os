/** Compares two published configurations field by field, for the version history and the confirm step. Pure. */
export type ConfigChange = { key: string; before: string; after: string };

/** A list of named things (the models) compares name by name. */
const named = (value: unknown): Record<string, unknown> | null => Array.isArray(value) && value.length > 0 && value.every((item) => item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string")
  ? Object.fromEntries(value.map((item) => { const { name, ...rest } = item as { name: string }; return [name, rest]; })) : null;

/** "quietHours.start" style keys; other arrays compare and print as one value. */
export function flattenConfig(input: unknown, prefix = ""): Record<string, unknown> {
  const values = named(input) ?? input;
  if (!values || typeof values !== "object" || Array.isArray(values)) return prefix ? { [prefix]: values } : {};
  return Object.entries(values).reduce<Record<string, unknown>>((all, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === "object" && (!Array.isArray(value) || named(value)) ? { ...all, ...flattenConfig(value, path) } : { ...all, [path]: value };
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
    // A list that gained its first named entry (or lost its last) is reported by its entries.
    .filter((key) => !(Array.isArray(was[key] ?? now[key]) && (was[key] === undefined || now[key] === undefined)))
    .sort()
    .map((key) => ({ key, before: printConfigValue(was[key]), after: printConfigValue(now[key]) }));
}
