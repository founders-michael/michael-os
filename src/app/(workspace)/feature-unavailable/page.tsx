import Link from "next/link";
import type { Metadata } from "next";
import { featureName, isFeatureKey, unavailableMessage } from "@/lib/features";

export const metadata: Metadata = { title: "Not available", robots: { index: false, follow: false } };
export const instant = false;

const REASONS = ["off", "blocked", "plan", "rollout"] as const;

/** What a switched-off feature's pages show (src/proxy.ts rewrites to it). The message comes from a fixed list, never from the address. */
export default async function FeatureUnavailablePage({ searchParams }: { searchParams: Promise<{ feature?: string; why?: string }> }) {
  const { feature, why } = await searchParams;
  const key = isFeatureKey(feature) ? feature : null;
  const reason = REASONS.find((item) => item === why) ?? "off";
  return <main className="m-page m-account-deleted">
    <section className="m-card m-account-deleted-card" aria-labelledby="unavailable-heading">
      <h1 id="unavailable-heading">{key ? `${featureName(key)} is not available` : "This page is not available"}</h1>
      <p>{key ? unavailableMessage(key, reason) : "Go back to My Day and try another page."}</p>
      <p><Link className="m-btn m-btn-p" href="/">Back to My Day</Link></p>
    </section>
  </main>;
}
