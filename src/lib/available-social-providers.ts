import "server-only";

import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { enabledSocialProviders } from "@/lib/social-providers";

/** The sign-in buttons to show: configured in the environment and not disconnected by an admin. `auth.ts` refuses a disconnected one regardless. */
export async function availableSocialProviders() {
  const { disabledIntegrations } = await getPlatformSettings();
  return enabledSocialProviders(process.env).filter((provider) => !disabledIntegrations.includes(provider));
}
