import { config } from "../config";
import type { Case } from "../types";
import type { DiscoverResult, InspectResult } from "./client";

export type NeedId =
  | "official_rules"
  | "real_contact"
  | "script_reports"
  | "recent_alerts"
  | "number_check"
  | "legit_crosscheck"
  | "stt"
  | "tts"
  | "scam_weather";

export interface NeedSpec {
  id: NeedId;
  label: string;
  discoverQuery: string;
  /** Relevance gate: only discover results whose "provider endpoint" matches this are eligible. */
  match?: RegExp;
  /** Known-good tools for this need ("provider endpoint"), tried first if discover returns them. Verified live 2026-12-20. */
  prefer?: string[];
  /** The claim this evidence belongs to (resolved against the case at run time). */
  claimFor: (c: Case) => string;
  /** Desired input fields. The engine fits them to the inspected inputSchema. */
  desired: (c: Case, extra?: Record<string, string>) => Record<string, unknown>;
  /** Which claim kinds trigger the investigation needs (empty = utility need, run on demand). */
  investigation?: { claims: string[] };
  /** Produce an evidence card from live provider output. */
  summarize: (output: unknown, c: Case) => { summary: string; sourceUrl?: string; sourceLabel?: string; quote?: string };
  /** Empty provider output is a valid, honest result for this need. */
  emptyIsValid?: (output: unknown) => boolean;
  /** Background needs may be cached/preloaded in demo mode. Investigation needs always run live. */
  cacheable?: boolean;
  /** STT/TTS/weather are utility runs: they appear in the dossier and console, not as evidence cards. */
  producesEvidence?: boolean;
}

function flatStrings(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 8 || v == null) return out;
  if (typeof v === "string") {
    if (v.length > 1) out.push(v);
    return out;
  }
  if (typeof v === "number" || typeof v === "boolean") {
    out.push(String(v));
    return out;
  }
  if (Array.isArray(v)) {
    for (const x of v) flatStrings(x, out, depth + 1);
    return out;
  }
  if (typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      // Skip noisy metadata keys
      if (["usage", "billing", "requestId", "request_id", "id", "raw"].includes(k)) continue;
      flatStrings(x, out, depth + 1);
    }
  }
  return out;
}

function findUrl(v: unknown): string | undefined {
  for (const s of flatStrings(v)) if (/^https?:\/\//i.test(s)) return s;
  return undefined;
}

function findArrays(v: unknown, predicateKeys: string[], out: unknown[][] = [], depth = 0): unknown[][] {
  if (depth > 8 || v == null || typeof v !== "object") return out;
  if (Array.isArray(v)) {
    if (v.length > 0 && v[0] && typeof v[0] === "object") out.push(v);
    for (const x of v.slice(0, 3)) findArrays(x, predicateKeys, out, depth + 1);
    return out;
  }
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (predicateKeys.some((p) => k.toLowerCase().includes(p))) {
      if (Array.isArray(x)) {
        if (x.length > 0) out.push(x);
        continue;
      }
    }
    findArrays(x, predicateKeys, out, depth + 1);
  }
  return out;
}

function pickStr(obj: unknown, keys: string[]): string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const o = obj as Record<string, unknown>;
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number") return String(v);
  }
  for (const v of Object.values(o)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const nested = pickStr(v, keys);
      if (nested) return nested;
    }
  }
  return undefined;
}

export function callerNumberFromTranscript(c: Case): string | null {
  const all = c.transcript.segments.map((s) => s.text).join(" ") + " " + c.transcript.live;
  const m = all.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/);
  return m ? m[0].trim() : null;
}

function identitySet(c: Case): string[] {
  return c.claims.filter((cl) => cl.kind === "identity").map((cl) => cl.id);
}

const IRS_URL = "https://www.irs.gov/help/tax-scams/recognize-tax-scams-and-fraud";

export const NEEDS: Record<NeedId, NeedSpec> = {
  official_rules: {
    id: "official_rules",
    label: "Official IRS rules",
    discoverQuery: "scrape webpage to markdown",
    match: /(scrape|markdown|content-parsing|fetch|extract|crawl)/i,
    prefer: ["context.dev /web/scrape/markdown", "dataforseo /onpage/content-parsing", "anyapi /web.scrape"],
    claimFor: (c) => identitySet(c)[0] ?? "claim-identity",
    desired: () => ({ url: IRS_URL, format: "markdown" }),
    investigation: { claims: ["identity"] },
    summarize: (output) => {
      const strs = flatStrings(output);
      const joined = strs.join(" ").replace(/\s+/g, " ");
      // Quote the real sentence(s) from IRS.gov — never paraphrase into claims the page doesn't make.
      const m = joined.match(/Impersonators want you to pay[^.]*\.[^.]*(?:arrest|deport)[^.]*\./i)
        ?? joined.match(/[^.]{0,120}threaten(?:s)? arrest[^.]*\./i)
        ?? joined.match(/[^.]{0,160}(?:will never|never (?:call|demand|ask))[^.]*\./i);
      const snippet = m ? m[0].trim().replace(/[\u201c\u201d]/g, '"') : "";
      return {
        summary: snippet
          ? `IRS.gov warns: "${snippet.slice(0, 220)}"`
          : "IRS.gov tax-scam page retrieved, but the warning sentence was not found in this copy — see the source link.",
        sourceUrl: findUrl(output) ?? IRS_URL,
        sourceLabel: "IRS.gov · Tax Scams / Consumer Alerts",
        quote: snippet || undefined,
      };
    },
  },
  real_contact: {
    id: "real_contact",
    label: "Real IRS contact",
    discoverQuery: "google maps places search",
    match: /(maps|places)/i,
    prefer: ["crawl4ai /google/maps-places", "litescrape /google/maps"],
    claimFor: (c) => identitySet(c)[0] ?? "claim-identity",
    desired: (c) => ({ query: "IRS Taxpayer Assistance Center", location: c.household === "martha-home" ? config.household.city : config.household.city, limit: 3 }),
    investigation: { claims: ["identity"] },
    summarize: (output) => {
      const strs = flatStrings(output);
      const joined = strs.join(" · ");
      const phones = [...new Set(joined.match(/(?<!\d)(?:\+1[\s.-]?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}|\(\d{3}\)[\s.-]?\d{3}[\s.-]\d{4}|\d{3}[\s.-]\d{3}[\s.-]\d{4})(?!\d)/g) ?? [])].slice(0, 3);
      const place = strs.find((s) => /assistance center|taxpayer assistance/i.test(s)) ?? strs[0] ?? "nearest IRS office";
      return {
        summary: `IRS main line (IRS.gov): 800-829-1040. Nearest office (Google Maps): ${place}${phones.length ? ` · ${phones.join(" / ")}` : ""}. Call the real IRS, never the caller back.`,
        sourceUrl: findUrl(output) ?? "https://www.irs.gov/help/contact-your-local-irs-office",
        sourceLabel: "IRS.gov · Contact your local IRS office",
        quote: place,
      };
    },
  },
  script_reports: {
    id: "script_reports",
    label: "Known scam script reports",
    discoverQuery: "reddit search posts",
    match: /reddit.*search/i,
    prefer: ["litescrape /reddit/search", "sft /free/reddit/search", "crawl4ai /reddit/search"],
    claimFor: (c) => c.claims.find((cl) => cl.kind === "payment")?.id ?? c.claims.find((cl) => cl.kind === "identity")?.id ?? "claim-identity",
    desired: () => ({ query: "IRS scam call gift cards arrest", filter: "posts", sort: "relevance" }),
    investigation: { claims: ["identity", "payment", "secrecy"] },
    summarize: (output) => {
      const arrs = findArrays(output, ["posts", "results", "items"]);
      const posts = arrs[0] ?? [];
      const first = posts[0] as Record<string, unknown> | undefined;
      const title = first ? pickStr(first, ["title", "selftext", "text"]) : undefined;
      const url = first ? pickStr(first, ["url", "link", "permalink"]) : findUrl(output);
      const n = posts.length;
      return {
        summary: n > 0 ? `${n} public Reddit post${n === 1 ? "" : "s"} match this script (IRS + gift cards + arrest). Top: “${(title ?? "").slice(0, 110)}”.` : "No public Reddit posts matched this script.",
        sourceUrl: url,
        sourceLabel: "Reddit · public scam reports",
        quote: (pickStr(first, ["selftext", "text"]) ?? title ?? "").slice(0, 200) || undefined,
      };
    },
    emptyIsValid: () => false,
  },
  recent_alerts: {
    id: "recent_alerts",
    label: "Recent scam alerts",
    discoverQuery: "google news search",
    match: /news/i,
    prefer: ["crawl4ai /google/news", "litescrape /google/news", "everyinfra /google_news/search", "search1api /news"],
    claimFor: (c) => c.claims.find((cl) => cl.kind === "secrecy")?.id ?? c.claims.find((cl) => cl.kind === "identity")?.id ?? "claim-identity",
    desired: () => ({
      query: "IRS impersonation scam",
      category: "news",
      numResults: 5,
      startPublishedDate: new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10),
    }),
    investigation: { claims: ["identity", "payment", "secrecy"] },
    summarize: (output) => {
      const arrs = findArrays(output, ["results", "articles", "news"]);
      const items = arrs[0] ?? [];
      const matching = items.filter((it) => /IRS|tax|impersonat|scam/i.test(pickStr(it, ["title", "headline", "name"]) ?? ""));
      const first = matching[0] as Record<string, unknown> | undefined;
      if (!first) {
        return {
          summary: "No recent IRS-scam news found.",
          sourceLabel: "Recent news alert",
        };
      }
      const title = pickStr(first, ["title", "headline", "name"]);
      const outlet = pickStr(first, ["author", "outlet", "source", "publisher", "domain"]);
      const date = pickStr(first, ["publishedDate", "published_date", "publishedAt", "date"]);
      const url = pickStr(first, ["url", "link"]) ?? findUrl(output);
      const more = Math.max(0, matching.length - 1);
      return {
        summary: title
          ? `${outlet ? outlet + " · " : ""}${title}${date ? ` (${String(date).slice(0, 10)})` : ""}${more ? ` — plus ${more} more recent alert${more === 1 ? "" : "s"}.` : ""}`
          : "No recent IRS-scam news found.",
        sourceUrl: url,
        sourceLabel: outlet ? `${outlet} · recent alert` : "Recent news alert",
        quote: title,
      };
    },
    emptyIsValid: () => true,
  },
  number_check: {
    id: "number_check",
    label: "Caller number check",
    discoverQuery: "web search results",
    match: /(web\/search|^\S+ \/search$|\/v1\/search)/i,
    prefer: ["search1api /search", "everyinfra /web/search", "parallel /search"],
    claimFor: (c) => identitySet(c)[0] ?? "claim-identity",
    desired: (c) => {
      const num = callerNumberFromTranscript(c) ?? "unknown";
      return { query: `${num} scam reports`, search_queries: [`${num} scam reports`, `${num} IRS scam`], max_results: 5 };
    },
    investigation: { claims: ["identity"] },
    summarize: (output, c) => {
      const arrs = findArrays(output, ["results", "items", "hits"]);
      const all = (arrs[0] ?? []) as Record<string, unknown>[];
      // Only count results that actually contain the caller's digits — a generic
      // "scam tracker" search page is not a report about THIS number.
      const num = (callerNumberFromTranscript(c) ?? "").replace(/\D/g, "").slice(-10);
      const items = num.length === 10
        ? all.filter((it) => JSON.stringify(it).replace(/\D/g, "").includes(num))
        : [];
      const first = items[0] as Record<string, unknown> | undefined;
      const title = first ? pickStr(first, ["title", "name"]) : undefined;
      const url = first ? pickStr(first, ["url", "link"]) : undefined;
      if (items.length === 0) {
        return {
          summary: "No reports for this number — scammers rotate numbers. A clean number check does not make the call real.",
          sourceLabel: "Web search · no hits",
        };
      }
      return {
        summary: `${items.length} public page${items.length === 1 ? "" : "s"} mention this exact number${title ? `: “${title.slice(0, 100)}”` : ""}.`,
        sourceUrl: url,
        sourceLabel: "Web search · number reports",
        quote: title,
      };
    },
    emptyIsValid: () => true,
  },
  legit_crosscheck: {
    id: "legit_crosscheck",
    label: "Legit cross-check (second provider)",
    discoverQuery: "web search results",
    match: /(exa \/search|parallel \/search|tavily \/search|keenable \/v1\/search|context\.dev \/web\/search)/i,
    prefer: ["exa /search", "parallel /search", "tavily /search", "keenable /v1/search"],
    claimFor: (c) => identitySet(c)[0] ?? "claim-identity",
    desired: () => ({
      q: "is this a legitimate IRS contact official phone call policy",
      objective: "Find any evidence that an unsolicited IRS phone call demanding immediate payment with gift cards is legitimate.",
      search_queries: ["legitimate IRS phone call policy", "IRS official contact verification"],
      mode: "fast",
      count: 5,
    }),
    investigation: { claims: ["identity"] },
    summarize: (output) => {
      const arrs = findArrays(output, ["results", "items", "web"]);
      const items = arrs[0] ?? [];
      const first = items[0] as Record<string, unknown> | undefined;
      const title = first ? pickStr(first, ["title", "name"]) : undefined;
      const url = first ? pickStr(first, ["url", "link"]) : undefined;
      const desc = first ? pickStr(first, ["description", "snippet", "text"]) : undefined;
      // Report what the independent search actually returned — no canned conclusion.
      return {
        summary: items.length > 0
          ? `Independent search asked "is this a legitimate IRS contact?" — top result: “${(title ?? "").slice(0, 90)}”${desc ? ` — ${desc.slice(0, 120)}` : ""}`
          : "Independent search found nothing supporting this caller as a real IRS contact.",
        sourceUrl: url,
        sourceLabel: title ? `${title.slice(0, 60)} · cross-check` : "Independent cross-check",
        quote: desc?.slice(0, 180),
      };
    },
    emptyIsValid: () => false,
  },
  stt: {
    id: "stt",
    label: "Speech-to-text (evidence transcript)",
    discoverQuery: "speech to text transcribe audio",
    match: /speech-to-text/i,
    prefer: ["elevenlabs /v1/speech-to-text", "fishaudio /speech-to-text"],
    claimFor: () => "",
    desired: (_c, extra) => ({ audioUrl: extra?.audioUrl ?? "", model: "scribe_v1" }),
    summarize: (output) => {
      const strs = flatStrings(output);
      const text = pickStr(output, ["text", "transcript"]) ?? strs.find((s) => s.length > 40) ?? "";
      return { summary: text.slice(0, 240), quote: text.slice(0, 240) };
    },
    cacheable: true,
    producesEvidence: false,
  },
  tts: {
    id: "tts",
    label: "Text-to-speech (cached voice assets)",
    discoverQuery: "text to speech",
    match: /\/text-to-speech$/i,
    prefer: ["elevenlabs /text-to-speech", "fishaudio /text-to-speech", "heygen /text-to-speech"],
    claimFor: () => "",
    desired: (_c, extra) => ({
      text: extra?.text ?? "",
      voice_id: extra?.voice_id ?? (extra?.voice === "warm-female" ? "EXAVITQu4vr4xnSDxMaL" : "pNInz6obpgDQGcFmaJgB"),
      model_id: extra?.model_id ?? "eleven_flash_v2_5",
    }),
    summarize: (output) => ({ summary: /audio|mp3|base64|https?:\/\//i.test(JSON.stringify(output ?? "").slice(0, 4000)) ? "Generated speech audio." : "Provider returned no audio." }),
    emptyIsValid: () => false,
    cacheable: true,
    producesEvidence: false,
  },
  scam_weather: {
    id: "scam_weather",
    label: "Scam weather (weekly watcher)",
    discoverQuery: "google news search",
    match: /news/i,
    prefer: ["crawl4ai /google/news", "litescrape /google/news", "everyinfra /google_news/search"],
    claimFor: () => "",
    desired: () => ({ query: "IRS impersonation scam", category: "news" }),
    summarize: (output) => {
      const arrs = findArrays(output, ["results", "articles", "news", "posts"]);
      const items = (arrs[0] ?? []) as Record<string, unknown>[];
      const matching = items.filter((it) => /IRS|tax|impersonat|scam/i.test(pickStr(it, ["title", "headline", "name"]) ?? ""));
      const titles = matching.map((it) => pickStr(it, ["title", "headline", "name"]) ?? "").filter(Boolean);
      return {
        summary: titles.length ? `This week: ${titles.slice(0, 3).join(" · ")}` : "No recent IRS-scam news found.",
        sourceUrl: matching[0] ? pickStr(matching[0], ["url", "link"]) : undefined,
        quote: titles[0],
      };
    },
    cacheable: true,
    producesEvidence: false,
  },
};

/** Which investigation needs to run for a case, in the order evidence cards should arrive. */
export function needsForCase(c: Case): NeedId[] {
  const kinds = new Set(c.claims.map((cl) => cl.kind));
  const list: NeedId[] = [];
  if (c.scenario === "irs" || kinds.has("identity")) {
    list.push("official_rules", "real_contact", "script_reports", "recent_alerts", "legit_crosscheck");
    if (callerNumberFromTranscript(c)) list.push("number_check");
  } else if (c.scenario === "grandson") {
    list.push("script_reports", "recent_alerts", "legit_crosscheck");
  } else {
    list.push("legit_crosscheck", "recent_alerts");
  }
  return list;
}

/** Schema-fit check + input assembly. Returns null if a required field cannot be filled honestly. */
export function buildInputFromSchema(
  inspect: InspectResult,
  desired: Record<string, unknown>,
): { input: { body?: Record<string, unknown>; queryParams?: Record<string, unknown>; pathParams?: Record<string, unknown> }; missing: string[]; used: string[] } {
  const inputSchema = inspect.input ?? {};
  const result: { body?: Record<string, unknown>; queryParams?: Record<string, unknown>; pathParams?: Record<string, unknown> } = {};
  const missing: string[] = [];
  const used: string[] = [];
  const locs: ("body" | "queryParams" | "pathParams")[] = ["pathParams", "queryParams", "body"];
  const aliases: Record<string, string[]> = {
    q: ["query", "q"],
    query: ["query", "q", "keywords"],
    url: ["url", "link"],
    location: ["location", "city", "near"],
    count: ["count", "numResults", "limit", "max_results"],
    max_results: ["max_results", "numResults", "count", "limit"],
    limit: ["limit", "count", "max_results"],
  };
  let usedAnySchema = false;
  for (const loc of locs) {
    const schema = inputSchema[loc];
    if (!schema || typeof schema !== "object") continue;
    usedAnySchema = true;
    const props = schema.properties ?? {};
    const required = schema.required ?? [];
    const out: Record<string, unknown> = {};
    const take = (key: string): { ok: boolean } => {
      if (key in out) return { ok: true };
      const names = [key, ...(aliases[key] ?? [])];
      for (const n of names) {
        if (desired[n] !== undefined && desired[n] !== null && desired[n] !== "") {
          out[key] = desired[n];
          used.push(key);
          return { ok: true };
        }
      }
      return { ok: false };
    };
    for (const req of required) {
      const r = take(req);
      if (!r.ok) missing.push(`${loc}.${req}`);
    }
    for (const key of Object.keys(props)) {
      if (key in out) continue;
      // optional fields are included when we have a value and the schema accepts the type
      if (desired[key] !== undefined && desired[key] !== null && desired[key] !== "") {
        const t = props[key]?.type;
        const v = desired[key];
        if (!t || t === typeof v || (t === "integer" && typeof v === "number") || (t === "array" && Array.isArray(v))) {
          if (!required.includes(key) && !(aliases[key] ?? []).some((n) => required.includes(n))) {
            out[key] = v;
            used.push(key);
          }
        }
      }
    }
    if (Object.keys(out).length > 0) result[loc] = out;
  }
  if (!usedAnySchema) {
    // Provider didn't publish an input schema; send desired fields as body.
    result.body = { ...desired };
    used.push(...Object.keys(desired));
  }
  return { input: result, missing, used };
}


/**
 * Rank discovered tools for a need.
 * 1. Relevance gate (need.match) — the cheapest tool is useless if it does the wrong job.
 * 2. Known-good preferred tools first (need.prefer order).
 * 3. Then Monid's relevance score, then price, then p50 latency.
 */
export function rankCandidates(results: DiscoverResult[], remainingBudget: number, need?: NeedSpec, applyMatch = true): DiscoverResult[] {
  const key = (r: DiscoverResult) => `${r.provider} ${r.endpoint}`;
  const prefer = need?.prefer ?? [];
  const prefIdx = (r: DiscoverResult) => {
    const i = prefer.indexOf(key(r));
    return i < 0 ? prefer.length : i;
  };
  return results
    .filter((r) => {
      const status = r.metrics?.status ?? "unknown";
      if (status === "outage") return false;
      if (applyMatch && need?.match && !need.match.test(key(r))) return false;
      const p = r.price?.amount?.value ?? 0;
      return p <= remainingBudget + 1e-9;
    })
    .sort((a, b) => {
      const ia = prefIdx(a), ib = prefIdx(b);
      if (ia !== ib) return ia - ib;
      const sa = Math.round((a.score ?? 0) * 100), sb = Math.round((b.score ?? 0) * 100);
      if (sa !== sb) return sb - sa;
      const pa = a.price?.amount?.value ?? 0;
      const pb = b.price?.amount?.value ?? 0;
      if (pa !== pb) return pa - pb;
      const la = a.metrics?.runTimeMs?.p50 ?? 999_999;
      const lb = b.metrics?.runTimeMs?.p50 ?? 999_999;
      return la - lb;
    });
}
