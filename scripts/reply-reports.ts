/**
 * Reports of Michael's replies, for the team (S9), newest first. They hold what the user saw and wrote, so read
 * them only to answer the report; never paste them elsewhere.
 *
 *     npm run report:replies            # last 7 days
 *     npm run report:replies -- 30      # last 30 days
 */
import dotenv from "dotenv";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client";

dotenv.config({ path: ".env.local" });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not configured locally.");
const prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString }) });
const days = Math.max(1, Math.min(365, Number(process.argv[2] ?? 7) || 7));
const since = new Date(Date.now() - days * 86_400_000);
const excerpt = (text: string | null, limit: number) => (text ? (text.length > limit ? `${text.slice(0, limit)}…` : text) : "—").replace(/\s+/g, " ");

try {
  const reports = await prisma.aiReplyReport.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, createdAt: true, product: true, reason: true, note: true, reply: true, message: true, conversationId: true, user: { select: { email: true } } },
  });
  console.log(`Reply reports — last ${days} days (since ${since.toISOString().slice(0, 10)}): ${reports.length}${reports.length === 200 ? " (newest 200)" : ""}\n`);
  for (const report of reports) {
    console.log(`${report.createdAt.toISOString()}  ${report.reason.padEnd(16)} ${report.product.toLowerCase()}  ${report.user.email}  ${report.id}`);
    console.log(`  asked:  ${excerpt(report.message, 200)}`);
    console.log(`  reply:  ${excerpt(report.reply, 400)}`);
    if (report.note) console.log(`  note:   ${excerpt(report.note, 400)}`);
    if (report.conversationId) console.log(`  conversation ${report.conversationId}`);
    console.log("");
  }
} finally {
  await prisma.$disconnect();
}
