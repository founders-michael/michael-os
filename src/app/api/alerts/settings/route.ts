import { authenticatedLifestyleUserId } from "@/lib/product-authorization";
import { getAlertSettings, setAlertSettings } from "@/lib/proactive-service";
import { alertSettingsSchema } from "@/lib/proactive-model";
import { invalidRequest, lifeErrorResponse, readJson } from "@/lib/life-api";
import { privateJson } from "@/lib/private-api-response";

export const instant = false;

/** Whether proactive alerts run, at what time, which triggers are muted, and whether the bell shows them. */
export async function GET() {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to see your alert settings." }, { status: 401 });
  try { return privateJson(await getAlertSettings(userId)); }
  catch (error) { return lifeErrorResponse(error, "alerts", "We couldn't load your alert settings. Please try again."); }
}

export async function PUT(request: Request) {
  const userId = await authenticatedLifestyleUserId();
  if (!userId) return Response.json({ error: "Sign in to change your alerts." }, { status: 401 });
  const json = await readJson(request);
  if (!json.ok) return invalidRequest("Send the settings as valid JSON.");
  const parsed = alertSettingsSchema.safeParse(json.body);
  if (!parsed.success) return invalidRequest("Check the settings and try again.", parsed.error.flatten().fieldErrors);
  try { return privateJson(await setAlertSettings(userId, parsed.data)); }
  catch (error) { return lifeErrorResponse(error, "alerts", "We couldn't save your alert settings. Please try again."); }
}
