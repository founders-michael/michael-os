import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { getCheckInSettings, setCheckInSettings } from "@/lib/check-in-service";
import { checkInSettingsSchema } from "@/lib/check-in-schedule";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** When check-ins arrive (off, daily, weekly or both), a pause, and whether the bell shows them. */
export async function GET() {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your check-in settings." }, { status: 401 });
  try { return privateJson(await getCheckInSettings(userId)); }
  catch (error) { return lifeErrorResponse(error, "check-ins", "We couldn't load your check-in settings. Please try again."); }
}

export async function PUT(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to change your check-ins." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the settings as valid JSON.");
  const parsed = checkInSettingsSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the settings and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson(await setCheckInSettings(userId, parsed.data)); }
  catch (error) { return lifeErrorResponse(error, "check-ins", "We couldn't save your check-in settings. Please try again."); }
}
