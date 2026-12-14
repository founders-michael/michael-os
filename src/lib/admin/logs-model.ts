/** The sources the operations log is built from. There is no log store: each is a record LifestyleOS keeps anyway. Pure. */
export const LOG_SOURCES = [
  { value: "app", label: "App errors" },
  { value: "jobs", label: "Background jobs" },
  { value: "services", label: "Service checks" },
  { value: "michael", label: "Michael's tools" },
  { value: "console", label: "Admin console" },
] as const;
export type LogSource = (typeof LOG_SOURCES)[number]["value"];
export type LogSeverity = "error" | "warning";
export type LogEvent = { id: string; at: string; severity: LogSeverity; source: LogSource; title: string; detail: string; ref: string | null; frames: string[] };
