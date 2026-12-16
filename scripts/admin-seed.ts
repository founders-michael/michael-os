/**
 * Fictional LifestyleOS accounts for working on the admin console locally.
 *
 *     npx tsx scripts/admin-seed.ts           # replaces the seed accounts with a fresh set
 *     npx tsx scripts/admin-seed.ts --clean   # removes them and everything they made
 *
 * 720 people with Indian names and @example.test addresses, on IST, with dated tasks, habit check-ins, goals,
 * memories, AI consent, support tickets and 30 days of Michael's usage counts. Enough people that the
 * engagement screens show their groups and weekly cohorts (50 is the floor). Everything is invented and generated from a fixed
 * seed, so a second run gives the same data.
 *
 * Kept apart from real data: every account is `seed-NNN@example.test` with id `seed_user_NNN`, usage rows carry
 * the prompt version `seed`, and `--clean` removes exactly those. Refuses to run in production. Nothing here
 * sends an email or a notification; no audit row is written because no admin acted.
 */
import dotenv from "dotenv";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";

dotenv.config({ path: ".env.local", quiet: true });
if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
  console.error("[admin-seed] Refusing to run in production.");
  process.exit(1);
}
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not configured locally.");
const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString }) });

const PEOPLE = 720;
/** Eight people join every day for twelve weeks (56 a week, over the 50 a cohort needs); the rest earlier. */
const DAILY_JOINERS = 8, RECENT_DAYS = 84;
const SEED_VERSION = "seed";
const DAY = 86_400_000;
const IST_OFFSET = 330 * 60_000;
const userId = (index: number) => `seed_user_${String(index + 1).padStart(3, "0")}`;
const emailOf = (index: number) => `seed-${String(index + 1).padStart(3, "0")}@example.test`;
/** Every seed address, whatever size an earlier run made. */
const SEED_EMAIL = { startsWith: "seed-", endsWith: "@example.test" } as const;

const FIRST = ["Aarav", "Ananya", "Vihaan", "Diya", "Arjun", "Saanvi", "Reyansh", "Ishita", "Kabir", "Meera", "Rohan", "Kavya", "Aditya", "Priya", "Siddharth", "Nandini", "Karthik", "Aditi", "Farhan", "Lakshmi", "Neel", "Tanvi", "Harsh", "Pooja", "Vikram", "Sneha", "Dev", "Riya", "Manish", "Zoya", "Pranav", "Gauri"];
const LAST = ["Sharma", "Iyer", "Reddy", "Nair", "Patel", "Mehta", "Gupta", "Das", "Khan", "Menon", "Bose", "Kulkarni", "Joshi", "Rao", "Singh", "Chatterjee", "Pillai", "Desai", "Banerjee", "Verma"];
const CITIES = ["Bengaluru", "Mumbai", "Pune", "Chennai", "Hyderabad", "Delhi", "Kolkata", "Kochi", "Ahmedabad", "Jaipur"];
const TASKS = ["Pay the electricity bill", "Book a dentist appointment", "Renew vehicle insurance", "Plan Sunday meal prep", "Call the bank about the FD", "Finish the online course module", "Clean the balcony garden", "Send rent receipt to HR", "Buy groceries for the week", "Fix the leaking tap", "Read two chapters", "Update the resume", "File the ITR documents", "Order a birthday gift", "Back up phone photos"];
const HABITS = ["Morning walk", "Read for 20 minutes", "Drink 8 glasses of water", "Yoga", "No phone after 10 pm", "Journal", "Practise guitar", "Meditate for 10 minutes"];
const GOALS = ["Run a 10K", "Save ₹1,00,000 for a trip", "Learn conversational Tamil", "Read 24 books this year", "Finish the AWS certification", "Cook at home five days a week"];
const MEMORIES = ["Prefers workouts before 8 am.", "Works from home on Mondays and Fridays.", "Visits parents every second weekend.", "Wants reminders in the evening, not the morning.", "Is training for a half marathon in February."];
const TICKETS: Array<{ subject: string; category: "ACCOUNT" | "BILLING" | "BUG" | "FEATURE_REQUEST" | "AI" | "PRIVACY" | "OTHER"; priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT"; status: "OPEN" | "IN_PROGRESS" | "WAITING" | "RESOLVED"; message: string }> = [
  { subject: "Cannot verify my email", category: "ACCOUNT", priority: "HIGH", status: "OPEN", message: "The verification link says it has expired every time." },
  { subject: "Habit streak reset by itself", category: "BUG", priority: "MEDIUM", status: "IN_PROGRESS", message: "I checked in yesterday but my streak shows zero." },
  { subject: "Can Michael plan around my gym time?", category: "AI", priority: "LOW", status: "WAITING", message: "It keeps putting tasks at 7 am when I am at the gym." },
  { subject: "Export my data", category: "PRIVACY", priority: "MEDIUM", status: "OPEN", message: "Please send me a copy of everything you hold about me." },
  { subject: "Dark mode on the calendar", category: "FEATURE_REQUEST", priority: "LOW", status: "RESOLVED", message: "The calendar is too bright at night." },
  { subject: "Reminder came an hour late", category: "BUG", priority: "HIGH", status: "RESOLVED", message: "My 9 am reminder arrived at 10." },
  { subject: "When will paid plans start?", category: "BILLING", priority: "LOW", status: "WAITING", message: "I would like to pay for Pro when it is available." },
  { subject: "Change the name on my account", category: "ACCOUNT", priority: "LOW", status: "OPEN", message: "My preferred name is spelt wrong." },
  { subject: "Michael answered in Hindi", category: "AI", priority: "MEDIUM", status: "IN_PROGRESS", message: "I wrote in English but got a Hindi reply." },
  { subject: "Goal progress not updating", category: "BUG", priority: "URGENT", status: "OPEN", message: "My goal stays at 40% after completing milestones." },
];

/** Mulberry32: the same numbers on every run. */
function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const random = generator(20_261_216);
const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));

/** Today's IST date at UTC midnight, the way @db.Date columns hold a local date. */
const now = Date.now();
const todayIst = Math.floor((now + IST_OFFSET) / DAY) * DAY;
const istDate = (daysAgo: number) => new Date(todayIst - daysAgo * DAY);
/** An instant on an IST day at an IST clock time. */
const istAt = (daysAgo: number, hour: number, minute = 0) => new Date(todayIst - daysAgo * DAY + (hour * 60 + minute) * 60_000 - IST_OFFSET);

async function clean() {
  const tickets = await prisma.supportTicket.deleteMany({ where: { requesterEmail: SEED_EMAIL } });
  const usage = await prisma.aiUsageHour.deleteMany({ where: { promptVersion: SEED_VERSION } });
  // Personal records (tasks, history, habits, check-ins, goals, memories, consent, profile) cascade from the user.
  const users = await prisma.user.deleteMany({ where: { id: { startsWith: "seed_user_" }, email: SEED_EMAIL } });
  return { users: users.count, tickets: tickets.count, usage: usage.count };
}

async function seed() {
  const users: Prisma.UserCreateManyInput[] = [];
  const profiles: Prisma.UserProfileCreateManyInput[] = [];
  const permissions: Prisma.UserProductPermissionCreateManyInput[] = [];
  const consents: Prisma.AiConsentCreateManyInput[] = [];
  const tasks: Prisma.TaskCreateManyInput[] = [];
  const history: Prisma.TaskStatusHistoryCreateManyInput[] = [];
  const habits: Prisma.HabitCreateManyInput[] = [];
  const checkIns: Prisma.HabitCheckInCreateManyInput[] = [];
  const goals: Prisma.GoalCreateManyInput[] = [];
  const memories: Prisma.MemoryItemCreateManyInput[] = [];

  for (let index = 0; index < PEOPLE; index += 1) {
    const id = userId(index);
    const first = FIRST[index % FIRST.length]!, last = pick(LAST);
    const joinedDaysAgo = index < DAILY_JOINERS * RECENT_DAYS ? 1 + Math.floor(index / DAILY_JOINERS) : between(RECENT_DAYS + 1, 200);
    // About a third stop coming back after a few weeks, so retention has a shape.
    const lastActiveDaysAgo = random() < 0.33 ? Math.max(0, joinedDaysAgo - between(7, 40)) : between(0, 2);
    const active = (daysAgo: number) => daysAgo <= joinedDaysAgo && daysAgo >= lastActiveDaysAgo;
    const joined = istAt(joinedDaysAgo, between(8, 22), between(0, 59));
    users.push({ id, name: `${first} ${last}`, email: emailOf(index), emailVerified: random() < 0.9, createdAt: joined, updatedAt: joined });
    profiles.push({ userId: id, preferredName: first, timeZone: "Asia/Kolkata", locationLabel: `${pick(CITIES)}, India`, onboardingCompleted: random() < 0.8, onboardingStep: 4, createdAt: joined, updatedAt: joined });
    permissions.push({ userId: id, permission: "LIFESTYLE_OS_ACCESS", grantedAt: joined });
    if (random() < 0.7) consents.push({ userId: id, provider: "gemini", grantedAt: istAt(Math.max(lastActiveDaysAgo, joinedDaysAgo - 1), 10) });

    for (let task = 0, count = between(3, 8); task < count; task += 1) {
      const taskId = `${id}_task_${task}`;
      const createdDaysAgo = between(lastActiveDaysAgo, joinedDaysAgo);
      const created = istAt(createdDaysAgo, between(7, 21), between(0, 59));
      const done = random() < 0.55 && createdDaysAgo > lastActiveDaysAgo;
      const doneDaysAgo = done ? between(lastActiveDaysAgo, createdDaysAgo) : null;
      const completed = doneDaysAgo === null ? null : istAt(doneDaysAgo, between(9, 22), between(0, 59));
      const finished = completed && completed > created ? completed : null;
      tasks.push({ id: taskId, userId: id, title: pick(TASKS), status: finished ? "COMPLETED" : random() < 0.25 ? "IN_PROGRESS" : "TODO", priority: pick(["LOW", "MEDIUM", "HIGH"] as const), estimatedDurationMinutes: pick([15, 30, 45, 60, 90]), dueDate: random() < 0.6 ? istDate(createdDaysAgo - between(1, 10)) : null, completedAt: finished, createdAt: created, updatedAt: finished ?? created });
      history.push({ userId: id, taskId, previousStatus: null, status: "TODO", changedAt: created });
      if (finished) history.push({ userId: id, taskId, previousStatus: "TODO", status: "COMPLETED", changedAt: finished });
    }

    for (let habit = 0, count = between(1, 3); habit < count; habit += 1) {
      const habitId = `${id}_habit_${habit}`;
      habits.push({ id: habitId, userId: id, title: pick(HABITS), frequency: "DAILY", startTime: pick(["06:30", "07:00", "21:00", null]), createdAt: joined, updatedAt: joined });
      const keeps = 0.35 + random() * 0.55;
      for (let daysAgo = Math.min(joinedDaysAgo, 90); daysAgo >= 0; daysAgo -= 1) {
        if (!active(daysAgo) || random() > keeps) continue;
        const at = istAt(daysAgo, between(6, 22), between(0, 59));
        checkIns.push({ habitId, localDate: istDate(daysAgo), completedAt: at, createdAt: at });
      }
    }

    if (random() < 0.75) goals.push({ userId: id, title: pick(GOALS), status: random() < 0.15 ? "COMPLETED" : "ACTIVE", progress: between(0, 90), targetDate: istDate(-between(20, 180)), createdAt: joined, updatedAt: joined });
    for (let memory = 0, count = between(0, 3); memory < count; memory += 1) {
      memories.push({ userId: id, content: pick(MEMORIES), sensitivity: pick(["STANDARD", "STANDARD", "PERSONAL", "SENSITIVE"] as const), source: "USER_INPUT", recordedAt: istAt(between(lastActiveDaysAgo, joinedDaysAgo), 20) });
    }
  }

  // Parents first; the rest in batches small enough for one round trip each.
  await prisma.user.createMany({ data: users });
  await prisma.userProfile.createMany({ data: profiles });
  await prisma.userProductPermission.createMany({ data: permissions });
  await prisma.aiConsent.createMany({ data: consents });
  await prisma.task.createMany({ data: tasks });
  await prisma.habit.createMany({ data: habits });
  await prisma.goal.createMany({ data: goals });
  await prisma.memoryItem.createMany({ data: memories });
  for (let start = 0; start < history.length; start += 1_000) await prisma.taskStatusHistory.createMany({ data: history.slice(start, start + 1_000) });
  for (let start = 0; start < checkIns.length; start += 1_000) await prisma.habitCheckIn.createMany({ data: checkIns.slice(start, start + 1_000) });

  for (const [index, ticket] of TICKETS.entries()) {
    const person = index * 5;
    const opened = istAt(between(0, 12), between(9, 20), between(0, 59));
    const resolved = ticket.status === "RESOLVED" ? new Date(opened.getTime() + between(2, 30) * 3_600_000) : null;
    await prisma.supportTicket.create({
      data: {
        userId: userId(person), requesterEmail: emailOf(person), subject: ticket.subject, category: ticket.category, priority: ticket.priority, status: ticket.status,
        slaDueAt: new Date(opened.getTime() + { URGENT: 4, HIGH: 8, MEDIUM: 24, LOW: 72 }[ticket.priority] * 3_600_000),
        firstResponseAt: ticket.status === "OPEN" ? null : new Date(opened.getTime() + between(1, 6) * 3_600_000),
        waitingSince: ticket.status === "WAITING" ? new Date(opened.getTime() + 6 * 3_600_000) : null,
        resolvedAt: resolved, resolution: resolved ? "Fixed in the latest release; confirmed with the person." : null,
        createdAt: opened, updatedAt: resolved ?? opened,
        messages: { create: [{ kind: "USER_MESSAGE", body: ticket.message, createdAt: opened }] },
      },
    });
  }

  // Michael's usage counts: daytime IST hours over the last 30 days, chat and a little capture.
  const usage: Prisma.AiUsageHourCreateManyInput[] = [];
  for (let daysAgo = 29; daysAgo >= 0; daysAgo -= 1) {
    for (let hour = 7; hour <= 23; hour += 1) {
      const hourStart = istAt(daysAgo, hour);
      if (hourStart.getTime() > now) continue;
      const busy = hour >= 8 && hour <= 10 ? 1.6 : hour >= 19 && hour <= 22 ? 1.4 : 0.7;
      for (const [feature, route, share] of [["CHAT", "general", 1], ["CHAT", "planning", 0.35], ["CAPTURE", "quick", 0.2]] as const) {
        const runs = Math.round((2 + random() * 6) * busy * share);
        if (runs === 0) continue;
        const failures = random() < 0.12 ? 1 : 0;
        const totalMs = runs * between(1_400, 4_200);
        usage.push({
          hour: hourStart, feature, plan: "free", provider: "gemini", model: "gemini-2.5-flash", promptVersion: SEED_VERSION, route, runs, failures,
          corrected: random() < 0.05 ? 1 : 0, withheld: random() < 0.03 ? 1 : 0, modelCalls: runs + between(0, runs), toolCalls: feature === "CHAT" ? runs * between(1, 2) : 0, toolFailures: random() < 0.04 ? 1 : 0,
          inputTokens: runs * between(2_600, 4_800), outputTokens: runs * between(140, 420), totalMs, maxMs: Math.round((totalMs / runs) * 2.2),
          under2s: Math.round(runs * 0.35), under5s: Math.round(runs * 0.85), under10s: runs, under20s: runs,
        });
      }
    }
  }
  await prisma.aiUsageHour.createMany({ data: usage });

  return { users: users.length, tasks: tasks.length, history: history.length, habits: habits.length, checkIns: checkIns.length, goals: goals.length, memories: memories.length, consents: consents.length, tickets: TICKETS.length, usageHours: usage.length };
}

async function main() {
  const removed = await clean();
  console.log(`[admin-seed] Removed ${removed.users} seed accounts, ${removed.tickets} tickets and ${removed.usage} usage rows.`);
  if (process.argv.includes("--clean")) return;
  const made = await seed();
  console.log(`[admin-seed] Made ${Object.entries(made).map(([name, count]) => `${count} ${name}`).join(", ")}.`);
}

main().catch((error: unknown) => { console.error("[admin-seed] Failed:", error instanceof Error ? error.message : "unknown error"); process.exitCode = 1; }).finally(() => prisma.$disconnect());
