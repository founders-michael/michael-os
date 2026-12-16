/**
 * The console's number, money and time formats: INR with Indian digit
 * grouping (₹1,24,500), lakh and crore for large sums (₹28.2 L, ₹1.2 Cr),
 * en-IN dates and IST clock times. Pure; every screen formats through here.
 */

export const IST = "Asia/Kolkata";

const integer = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });

export function formatNumber(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return integer.format(Math.round(value));
}

/** 1,240 → 1,240; 1,24,500 → 1.2 L; 1,20,00,000 → 1.2 Cr. Below a lakh, grouped in full. */
export function formatCompact(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value < 0 ? "−" : "";
  const abs = Math.abs(value);
  if (abs >= 1e7) return `${sign}${oneDecimal.format(abs / 1e7)} Cr`;
  if (abs >= 1e5) return `${sign}${oneDecimal.format(abs / 1e5)} L`;
  if (abs >= 1e4) return `${sign}${oneDecimal.format(abs / 1e3)}K`;
  return `${sign}${integer.format(Math.round(abs))}`;
}

/** Rupees from paise when `paise` is set, else from rupees. ₹1,24,500 or ₹1,24,500.50 when there are paise. */
export function formatInr(amount: number | null | undefined, options: { fromPaise?: boolean; decimals?: boolean } = {}) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "—";
  const rupees = options.fromPaise ? amount / 100 : amount;
  const sign = rupees < 0 ? "−" : "";
  const formatter = new Intl.NumberFormat("en-IN", { minimumFractionDigits: options.decimals ? 2 : 0, maximumFractionDigits: options.decimals ? 2 : 0 });
  return `${sign}₹${formatter.format(Math.abs(rupees))}`;
}

/** ₹28.2 L, ₹1.2 Cr; amounts under a lakh in full. */
export function formatInrCompact(amount: number | null | undefined, options: { fromPaise?: boolean } = {}) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "—";
  const rupees = options.fromPaise ? amount / 100 : amount;
  const sign = rupees < 0 ? "−" : "";
  const abs = Math.abs(rupees);
  if (abs >= 1e7) return `${sign}₹${oneDecimal.format(abs / 1e7)} Cr`;
  if (abs >= 1e5) return `${sign}₹${oneDecimal.format(abs / 1e5)} L`;
  return `${sign}₹${integer.format(Math.round(abs))}`;
}

/** What some tokens cost. One message can cost a fraction of a paisa, which must not read as free. */
export function formatCost(inr: number | null | undefined) {
  if (inr === null || inr === undefined || !Number.isFinite(inr)) return "—";
  if (inr > 0 && inr < 0.01) return "under ₹0.01";
  return formatInr(inr, { decimals: inr > 0 && inr < 100 });
}

/** USD for model prices, which providers quote in dollars. */
export function formatUsd(amount: number | null | undefined, decimals = 2) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(amount);
}

export function formatPercent(value: number | null | undefined, decimals = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: decimals, minimumFractionDigits: 0 }).format(value * 100)}%`;
}

/** The change from `previous` to `current` as a fraction, or null when there is nothing to compare with. */
export function changeRatio(current: number, previous: number | null | undefined) {
  if (previous === null || previous === undefined || !Number.isFinite(previous) || previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

const toDate = (value: Date | string | number) => (value instanceof Date ? value : new Date(value));

/** 14 Dec 2026 */
export function formatDate(value: Date | string | number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST }).format(toDate(value));
}

/** 14 Dec, 3:05 pm IST (the year only when it is not this year's). */
export function formatDateTime(value: Date | string | number | null | undefined, now = new Date()) {
  if (value === null || value === undefined) return "—";
  const date = toDate(value);
  const sameYear = new Intl.DateTimeFormat("en-IN", { year: "numeric", timeZone: IST }).format(date) === new Intl.DateTimeFormat("en-IN", { year: "numeric", timeZone: IST }).format(now);
  const formatted = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST }).format(date);
  return `${formatted.replace(/\b(AM|PM)\b/, (match) => match.toLowerCase())} IST`;
}

/** 3:05 pm IST */
export function formatTime(value: Date | string | number | null | undefined) {
  if (value === null || value === undefined) return "—";
  const formatted = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST }).format(toDate(value));
  return `${formatted.replace(/\b(AM|PM)\b/, (match) => match.toLowerCase())} IST`;
}

/** "just now", "5 min ago", "3 h ago", "2 d ago", then the date. Future times read "in 5 min". */
export function formatRelative(value: Date | string | number | null | undefined, now = new Date()) {
  if (value === null || value === undefined) return "—";
  const diff = toDate(value).getTime() - now.getTime();
  const abs = Math.abs(diff);
  const future = diff > 0;
  const say = (amount: number, unit: string) => (future ? `in ${amount} ${unit}` : `${amount} ${unit} ago`);
  if (abs < 45_000) return "just now";
  if (abs < 3_600_000) return say(Math.round(abs / 60_000), "min");
  if (abs < 86_400_000) return say(Math.round(abs / 3_600_000), "h");
  if (abs < 7 * 86_400_000) return say(Math.round(abs / 86_400_000), "d");
  return formatDate(value);
}

/** 1 h 05 min, 42 s, 3 d 4 h */
export function formatDuration(ms: number | null | undefined) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min${seconds % 60 ? ` ${String(seconds % 60).padStart(2, "0")} s` : ""}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h${minutes % 60 ? ` ${String(minutes % 60).padStart(2, "0")} min` : ""}`;
  const days = Math.floor(hours / 24);
  return `${days} d${hours % 24 ? ` ${hours % 24} h` : ""}`;
}

/** Shows at most the last four characters of a credential, never more. */
export function maskSecret(value: string | null | undefined) {
  if (!value) return null;
  if (value.length <= 8) return "••••••••";
  return `••••••••${value.slice(-4)}`;
}

/** Initials for an avatar: the first letters of the first two words, else of the email. */
export function initials(name: string | null | undefined, email?: string | null) {
  const source = (name?.trim() || email?.split("@")[0] || "?").replace(/[^\p{L}\p{N} ]/gu, " ").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}
