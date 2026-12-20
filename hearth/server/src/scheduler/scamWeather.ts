import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { config, paths } from "../config";
import { CaseBudget, dailySpent, recordLedger } from "../monid/budget";
import { cacheGet, cacheSet } from "../monid/cache";
import { loadFixture, monid } from "../monid/client";
import { monidEngine } from "../monid/engine";
import type { DossierRun, ScamWeather } from "../types";
import { buildInputFromSchema, NEEDS, rankCandidates } from "../monid/needs";
import { redactJson } from "../monid/redact";

/**
 * Weekly "Scam Weather" watcher (BUILD_SPEC §9.3, P1).
 * Monid news + social sweep → one short card → photo frame + iPad.
 * Manual trigger from the console for the demo. The cron only auto-runs in live mode
 * (MONID_LIVE=1) once a week when budget and wallet allow — it never loops paid calls.
 */

export const WEATHER_NEED = NEEDS.scam_weather;

export function readWeather(): ScamWeather | null {
  try {
    if (existsSync(paths.weather)) return JSON.parse(readFileSync(paths.weather, "utf8")) as ScamWeather;
  } catch {
    // ignore
  }
  return null;
}

function writeWeather(w: ScamWeather) {
  mkdirSync(dirname(paths.weather), { recursive: true });
  writeFileSync(paths.weather, JSON.stringify(w, null, 2));
}

function escapeOui(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\s+/g, " ").trim();
}

/** Deterministic 9-word-max body from real headline text (keyword triage, never invented facts). */
export function weatherBodyFrom(text: string): string {
  const t = text.toLowerCase();
  const clauses: string[] = [];
  if (/gift.?card/.test(t)) clauses.push("Gift-card scams rising");
  if (/voice|clone|grandparent|grandchild|grandson/.test(t)) clauses.push("AI grandparent calls spreading");
  if (/irs|tax|impersonat/.test(t)) clauses.push("Fake IRS calls surging");
  if (/toll|text|smish/.test(t)) clauses.push("Fake toll texts");
  if (/medicare|health/.test(t)) clauses.push("Medicare scams");
  if (clauses.length === 0) {
    // fall back to a short quote of the first real headline (<= 9 words)
    const first = text.replace(/^[^A-Za-z0-9]+/, "").split(/\s+/).slice(0, 9).join(" ");
    clauses.push(first || "New scam alerts this week");
  }
  return clauses.slice(0, 2).join(" · ");
}

export function weatherFooter(at: number): string {
  return `Hearth · ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

export function weatherOui(w: ScamWeather): string {
  return `root = Screen("calm", [card])\ncard = FrameCard("${escapeOui(w.headline)}", "${escapeOui(w.body)}", "${escapeOui(w.footer)}")`;
}

export interface WeatherRunResult {
  ok: boolean;
  weather?: ScamWeather;
  oui?: string;
  error?: string;
  run?: DossierRun;
}

function sourcesFromOutput(output: unknown): { title: string; url: string; outlet?: string }[] {
  const out: { title: string; url: string; outlet?: string }[] = [];
  const walk = (v: unknown, depth = 0) => {
    if (depth > 7 || v == null) return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      const title = typeof o.title === "string" ? o.title : typeof o.headline === "string" ? o.headline : undefined;
      const url = typeof o.url === "string" ? o.url : typeof o.link === "string" ? o.link : undefined;
      if (title && url) {
        const outlet = [o.outlet, o.author, o.source, o.subreddit, o.publisher].find((x) => typeof x === "string") as string | undefined;
        out.push({ title, url, outlet });
      }
      for (const x of Object.values(o)) walk(x, depth + 1);
    }
  };
  walk(output);
  return out.slice(0, 4);
}

export async function runScamWeather(opts: { skipCache?: boolean } = {}): Promise<WeatherRunResult> {
  const client = monid;
  const need = WEATHER_NEED;
  const live = client.live;
  const fixture = !live;
  return monidEngine.enqueue(async (): Promise<WeatherRunResult> => {
    try {
      if (live) {
        const wallet = await client.walletBalance();
        if (wallet !== null && wallet < config.monid.minWalletUsd) return { ok: false, error: `wallet below $${config.monid.minWalletUsd.toFixed(2)}` };
        if (live && dailySpent(false) >= config.monid.dailyCapUsd) return { ok: false, error: "daily cap reached" };
      }
      const budget = new CaseBudget(config.monid.caseBudgetUsd, 0);
      const discovered = await client.discover(need.discoverQuery, 8, "scam_weather");
      const ranked = rankCandidates(discovered, budget.remainingUsd, need, live);
      if (ranked.length === 0) return { ok: false, error: `no affordable healthy candidate (${discovered.length} discovered)` };
      let lastErr = "no candidate ran";
      for (let i = 0; i < Math.min(2, ranked.length); i++) {
        const cand = ranked[i];
        let inspect;
        try {
          inspect = await client.inspect(cand.provider, cand.endpoint, "scam_weather");
        } catch (err) {
          lastErr = `inspect failed: ${(err as Error).message}`;
          continue;
        }
        const price = inspect.price?.amount?.value ?? cand.price?.amount?.value ?? 0;
        const built = buildInputFromSchema(inspect, need.desired({} as never));
        if (built.missing.length > 0) {
          lastErr = `schema misfit: missing ${built.missing.join(", ")}`;
          continue;
        }
        const input = redactJson(built.input).value as Record<string, unknown>;
        if (!opts.skipCache) {
          const hit = cacheGet(cand.provider, cand.endpoint, input, { allowFixture: fixture });
          if (hit) {
            const val = hit.value as { runId?: string; evidence?: { summary?: string; sources?: { title: string; url: string; outlet?: string }[] }; output?: unknown };
            const at = Date.now();
            const summary = val.evidence?.summary ?? need.summarize(val.output, {} as never).summary;
            const sources = val.evidence?.sources ?? sourcesFromOutput(val.output);
            const w: ScamWeather = {
              headline: "Scam Weather",
              body: weatherBodyFrom(summary),
              footer: weatherFooter(at),
              sources,
              generatedAt: at,
              fixture: Boolean(hit.fixture),
              runs: [{ runId: val.runId ?? "cached_scam_weather", needId: "scam_weather", provider: cand.provider, endpoint: cand.endpoint, tag: "hearth:scam_weather", status: "COMPLETED", costActual: 0, priceQuoted: price, costState: "cached-not-charged", fixture: Boolean(hit.fixture), t: at }],
            };
            writeWeather(w);
            return { ok: true, weather: w, oui: weatherOui(w), run: w.runs[0] };
          }
        }
        const res = budget.reserve(price);
        if (!res.ok) return { ok: false, error: `budget blocked (${res.reason})` };
        const tag = "hearth:scam_weather";
        const run = await client.run({ provider: cand.provider, endpoint: cand.endpoint, input, maxCost: res.amount, tag, idempotencyKey: `scam_weather:${new Date().toISOString().slice(0, 10)}:${cand.provider}:${i}`, needId: "scam_weather", caseId: "scam_weather" });
        const actual = Math.max(0, run.costActual ?? 0);
        if (run.status === "COMPLETED" && (run.httpStatus ?? 200) < 400) {
          budget.settle(res.amount, actual);
          recordLedger({ t: Date.now(), date: new Date().toISOString().slice(0, 10), caseId: "scam_weather", needId: "scam_weather", provider: cand.provider, endpoint: cand.endpoint, runId: run.runId, priceQuoted: price, costActual: actual, fixture });
          const f = fixture ? loadFixture("scam_weather") : null;
          const summaryObj = f?.evidence?.summary ? f.evidence : need.summarize(run.output, {} as never);
          const sources = f?.evidence?.sources ?? sourcesFromOutput(run.output);
          const dossier: DossierRun = { runId: run.runId, needId: "scam_weather", provider: cand.provider, endpoint: cand.endpoint, tag, status: run.status, httpStatus: run.httpStatus, costActual: actual, priceQuoted: price, costState: "billed", fixture, t: Date.now() };
          const at = Date.now();
          const w: ScamWeather = {
            headline: "Scam Weather",
            body: weatherBodyFrom(summaryObj.summary ?? ""),
            footer: weatherFooter(at),
            sources,
            generatedAt: at,
            fixture,
            runs: [dossier],
          };
          cacheSet(cand.provider, cand.endpoint, input, { runId: run.runId, costActual: actual, evidence: { summary: summaryObj.summary, sources }, output: run.output }, { needId: "scam_weather", fixture });
          writeWeather(w);
          return { ok: true, weather: w, oui: weatherOui(w), run: dossier };
        }
        budget.release(res.amount);
        lastErr = `run ${run.status}${run.errorCode ? ` (${run.errorCode})` : ""}`;
      }
      return { ok: false, error: lastErr };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  });
}

/**
 * Cron loop. In fixture mode this never fires automatically (no simulated spend on a timer).
 * In live mode it runs at most once per 7 days and only when budget + wallet allow.
 */
export function startScamWeatherScheduler(onUpdate: (w: ScamWeather, run?: DossierRun) => void): NodeJS.Timeout {
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  let checking = false;
  const tick = async () => {
    if (!config.monid.live || checking) return;
    checking = true;
    try {
      const last = readWeather();
      if (last && Date.now() - last.generatedAt < WEEK) return;
      const res = await runScamWeather();
      if (res.ok && res.weather) onUpdate(res.weather, res.run);
    } finally {
      checking = false;
    }
  };
  const timer = setInterval(() => void tick(), 30 * 60 * 1000);
  timer.unref?.();
  return timer;
}
