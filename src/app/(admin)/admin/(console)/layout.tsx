import { requireAdminPage } from "@/lib/admin/admin-context";
import { activeImpersonation, getAdminInbox } from "@/lib/admin/inbox-service";
import { getPlatformSettings } from "@/lib/admin/platform-settings";
import { AdminShell } from "@/components/admin/ui/admin-shell";

export const instant = false;

/**
 * The console frame. The gate runs here and again in every page (a layout is
 * not re-rendered on every navigation, so a page never relies on it).
 */
export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const { actor } = await requireAdminPage();
  const [inbox, impersonation, settings] = await Promise.all([getAdminInbox(actor), activeImpersonation(actor), getPlatformSettings()]);
  return <AdminShell
    actor={{ name: actor.name, email: actor.email, roleKey: actor.roleKey, roleName: actor.roleName, permissions: actor.permissions }}
    inbox={inbox}
    banners={{ maintenance: settings.maintenanceMode, michaelPaused: settings.michaelPaused, readOnly: settings.readOnlyMode, impersonation }}
  >{children}</AdminShell>;
}
