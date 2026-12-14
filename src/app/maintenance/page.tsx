import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { getPlatformSettings } from "@/lib/admin/platform-settings";

export const metadata: Metadata = { title: "Maintenance", robots: { index: false, follow: false } };

/** The admin's message, read per request: it is written at the moment maintenance starts, never at build time. */
async function Message() {
  await connection();
  const settings = await getPlatformSettings();
  return <>
    <p>{settings.maintenanceMessage}</p>
    <p className="m-muted">Your data is safe. Need something urgent? Email <a href={`mailto:${settings.supportEmail}`}>{settings.supportEmail}</a>.</p>
  </>;
}

/** What every app page shows while an admin has maintenance mode on (src/proxy.ts rewrites to it). */
export default function MaintenancePage() {
  return <main className="m-page m-account-deleted">
    <section className="m-card m-account-deleted-card" aria-labelledby="maintenance-heading">
      <h1 id="maintenance-heading">MichaelOS is down for maintenance</h1>
      <Suspense fallback={<p>Your data is safe. Please try again shortly.</p>}><Message /></Suspense>
    </section>
  </main>;
}
