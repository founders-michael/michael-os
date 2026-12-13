import { z } from "zod";
import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { getCheckIn } from "@/lib/check-in-service";
import { invalidRequest, lifeErrorResponse, userClock } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;
const querySchema = z.object({
  period: z.enum(["daily", "weekly"]).default("daily"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => new Date(`${value}T12:00:00.000Z`).toISOString().slice(0, 10) === value).optional(),
}).strict();

/**
 * The caller's check-in for a day (or the seven days ending on it): facts from their reviews, kept apart from
 * suggestions. Computed on request from saved data; nothing is stored and no model is called.
 */
export async function GET(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your check-in." }, { status: 401 });
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
  if (!query.success) return invalidRequest("Check the period and date and try again.", query.error.flatten().fieldErrors);
  try {
    const day = query.data.date ?? (await userClock(userId)).today;
    return privateJson({ checkIn: await getCheckIn(userId, query.data.period, day) });
  } catch (error) { return lifeErrorResponse(error, "check-ins", "We couldn't put your check-in together. Please try again."); }
}
