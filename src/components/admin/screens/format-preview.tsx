"use client";

import { useState } from "react";
import { SelectField } from "@/components/admin/ui/fields";
import { KeyValue } from "@/components/admin/ui/primitives";

/** How one moment reads for someone in a zone. It changes nothing: people's own zone is in their profile. */
export function FormatPreview({ zones, initial, now }: { zones: readonly string[]; initial: string; now: string }) {
  const [timeZone, setTimeZone] = useState(initial);
  const at = new Date(now);
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone, ...options }).format(at);
  return <div className="adm-stack" style={{ gap: 14 }}>
    <div style={{ maxWidth: 320 }}><SelectField label="Preview for someone in" value={timeZone} onChange={setTimeZone} options={zones.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))} /></div>
    <div aria-live="polite"><KeyValue items={[
      ["Date", format({ weekday: "long", day: "numeric", month: "long", year: "numeric" })],
      ["Time", format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" })],
      ["Short date", format({ day: "numeric", month: "short" })],
      ["Numbers", new Intl.NumberFormat("en-IN").format(1234567)],
    ]} /></div>
  </div>;
}
