import type { Case, ScamWeather } from "../types";

/** Browser mirror of the server's `fillPlaceholders` (server/src/ui/generate.ts). Live values are bound at render time. */

export interface HouseholdInfo {
  name: string;
  city?: string;
  lang: string;
  family: { papa: string; rohan: string; grandma: string };
}

export const DEFAULT_HOUSEHOLD: HouseholdInfo = {
  name: "Martha",
  city: "Columbus, OH",
  lang: "en",
  family: { papa: "David", rohan: "Rohan", grandma: "Martha" },
};

export function placeholderValues(c: Case | null, h: HouseholdInfo = DEFAULT_HOUSEHOLD): Record<string, string> {
  let amount = "money";
  const debt = c?.claims.find((cl) => cl.kind === "debt");
  const m = debt?.text.match(/\$[\d,]+(?:\.\d{1,2})?/);
  if (m) amount = m[0];
  return {
    name: h.family.grandma || h.name,
    papa: h.family.papa,
    rohan: h.family.rohan,
    grandma: h.family.grandma || h.name,
    amount,
    lang: h.lang === "hi" ? "hi" : "en",
  };
}

export function fillPlaceholders(text: string, c: Case | null, h: HouseholdInfo = DEFAULT_HOUSEHOLD): string {
  const vals = placeholderValues(c, h);
  return text.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (whole, key: string) => vals[key] ?? whole);
}

/** Weather card placeholders used by the frame's weather screen. */
export function fillWeatherPlaceholders(text: string, w: ScamWeather | null | undefined): string {
  if (!w) return text;
  const map: Record<string, string> = { weatherHeadline: w.headline, weatherBody: w.body, weatherFooter: w.footer ?? "Hearth · Scam Weather" };
  return text.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (whole, key: string) => map[key] ?? whole);
}

export function fillAll(text: string, c: Case | null, h: HouseholdInfo, w?: ScamWeather | null): string {
  return fillWeatherPlaceholders(fillPlaceholders(text, c, h), w);
}

export function formatUsd(n: number): string {
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

export function formatCost(n: number): string {
  if (!Number.isFinite(n)) return "$0.00";
  return "$" + n.toFixed(n !== 0 && Math.abs(n) < 0.01 ? 4 : 2);
}

export function timeAgo(t: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m ago`;
}

export function clockTime(t: number): string {
  try {
    return new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "";
  }
}
