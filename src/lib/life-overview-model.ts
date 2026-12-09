/**
 * The Life overview's pure rules (PR 2, Feature C): which widgets a person shows, in what order, and the lines
 * Michael notices across their areas, tasks, projects, inbox and habits. Every line is computed from saved data by
 * these tested rules, never by a model on page load (CLAUDE.md §7, design system), and every figure in it is a
 * count the page also shows.
 */

export const LIFE_WIDGETS = ["notices", "areas", "tasks", "goals", "projects", "habits", "inbox"] as const;
export type LifeWidget = (typeof LIFE_WIDGETS)[number];

export const LIFE_WIDGET_LABELS: Record<LifeWidget, { title: string; description: string }> = {
  notices: { title: "Michael notices", description: "What needs attention across your life, from your own records." },
  areas: { title: "Life areas", description: "Active goals and projects in each part of your life." },
  tasks: { title: "Tasks", description: "Due today, overdue and open." },
  goals: { title: "Goals", description: "Active goals and how far along they are." },
  projects: { title: "Projects", description: "Open projects and their progress." },
  habits: { title: "Habits", description: "Today's habits and streaks." },
  inbox: { title: "Inbox", description: "Captures waiting to be organised." },
};

const KNOWN = new Set<string>(LIFE_WIDGETS);

/** The layout to show: the saved order with unknown and repeated keys dropped, or every widget when none is saved. */
export function lifeWidgetLayout(saved: readonly string[] | null | undefined): LifeWidget[] {
  const kept = [...new Set((saved ?? []).filter((key): key is LifeWidget => KNOWN.has(key)))];
  return kept.length ? kept : [...LIFE_WIDGETS];
}

/** Moves one widget up or down in a layout; the ends stay put. */
export function moveWidget(layout: readonly LifeWidget[], widget: LifeWidget, direction: -1 | 1): LifeWidget[] {
  const index = layout.indexOf(widget);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= layout.length) return [...layout];
  const next = [...layout];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export type LifeNotice = { key: string; tone: "warn" | "info"; text: string; href: string; action: string };

export type LifeNoticeInput = {
  areas: Array<{ name: string; archived: boolean; activeGoals: number; openProjects: number }>;
  tasks: { overdue: number; dueToday: number };
  projects: Array<{ flags: { overdue: boolean; overdueMilestones: number } }>;
  inbox: { open: number; needsInput: number };
  habits: { scheduledToday: number; completedToday: number };
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function joinNames(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** At most four lines, most pressing first: overdue work, then what is waiting, then balance across areas. */
export function lifeNotices(input: LifeNoticeInput): LifeNotice[] {
  const notices: LifeNotice[] = [];
  if (input.tasks.overdue > 0) {
    notices.push({ key: "tasks-overdue", tone: "warn", text: `${plural(input.tasks.overdue, "task is", "tasks are")} overdue.`, href: "/tasks", action: "Review tasks" });
  }
  const lateProjects = input.projects.filter((project) => project.flags.overdue).length;
  if (lateProjects > 0) {
    notices.push({ key: "projects-late", tone: "warn", text: `${plural(lateProjects, "project is", "projects are")} past the target date.`, href: "/projects", action: "Open projects" });
  }
  const lateMilestones = input.projects.reduce((sum, project) => sum + project.flags.overdueMilestones, 0);
  if (lateMilestones > 0) {
    notices.push({ key: "milestones-late", tone: "warn", text: `${plural(lateMilestones, "project milestone is", "project milestones are")} overdue.`, href: "/projects", action: "Open projects" });
  }
  if (input.inbox.needsInput > 0) {
    notices.push({ key: "inbox-details", tone: "info", text: `${plural(input.inbox.needsInput, "capture needs", "captures need")} a detail before it can be organised.`, href: "/inbox", action: "Open inbox" });
  } else if (input.inbox.open > 0) {
    notices.push({ key: "inbox-waiting", tone: "info", text: `${plural(input.inbox.open, "capture is", "captures are")} waiting in your inbox.`, href: "/inbox", action: "Open inbox" });
  }
  const quiet = input.areas.filter((area) => !area.archived && area.activeGoals === 0 && area.openProjects === 0).map((area) => area.name);
  if (quiet.length > 0) {
    const shown = quiet.slice(0, 3);
    const more = quiet.length - shown.length;
    notices.push({ key: "areas-quiet", tone: "info", text: `Nothing is active in ${joinNames(more > 0 ? [...shown, plural(more, "other area", "other areas")] : shown)}.`, href: "/goals", action: "Set a goal" });
  }
  const habitsLeft = input.habits.scheduledToday - input.habits.completedToday;
  if (habitsLeft > 0) {
    notices.push({ key: "habits-left", tone: "info", text: `${plural(habitsLeft, "habit is", "habits are")} still open today.`, href: "/habits", action: "Open habits" });
  }
  return notices.slice(0, 4);
}
