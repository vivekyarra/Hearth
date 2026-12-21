import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, HEARTH_ROOT, paths } from "../config";

/**
 * Monid client: plain fetch against https://api.monid.ai.
 * Request patterns follow the official cookbook client
 * (thesysdev/burn-the-chat-cookbook/monid/reddit-times/src/monid.ts, credited in README).
 *
 * Transport is selected by config: MONID_LIVE=1 + key → live API; otherwise replays the bundled
 * bundled offline fixtures and labels every receipt "fixture-not-billed".
 */

export interface DiscoverResult {
  provider: string;
  providerName?: string;
  endpoint: string;
  description?: string;
  score: number;
  price?: { type?: string; amount?: { value: number; currency: string } };
  metrics?: { status?: string; runTimeMs?: { p50?: number; p95?: number } };
  tags?: string[];
}

export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchema & { default?: unknown; description?: string }>;
  required?: string[];
  [k: string]: unknown;
}

export interface InspectResult {
  provider: string;
  providerName?: string;
  endpoint: string;
  description?: string;
  method?: string;
  price?: { type?: string; amount?: { value: number; currency: string } };
  metrics?: { status?: string; runTimeMs?: { p50?: number; p95?: number } };
  notes?: string[];
  input?: { body?: JsonSchema; queryParams?: JsonSchema; pathParams?: JsonSchema };
}

export interface MonidRunResult {
  runId: string;
  provider: string;
  endpoint: string;
  status: string; // COMPLETED | FAILED | BLOCKED | TIMED_OUT | STOPPED | RUNNING ...
  output?: unknown;
  httpStatus?: number;
  providerError?: unknown;
  costActual?: number;
  priceQuoted?: number;
  resultCount?: number;
  priceType?: string;
  errorCode?: string;
  blockedReason?: string;
  uncertain?: boolean;
  raw?: unknown;
}

export interface RunRequest {
  provider: string;
  endpoint: string;
  input: Record<string, unknown>;
  maxCost: number;
  tag: string;
  idempotencyKey: string;
  needId: string;
  caseId: string;
}

export class MonidError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "MonidError";
  }
}

interface FixtureFile {
  fixture: true;
  needId: string;
  discover: { response: { results: DiscoverResult[]; query: string; count: number } };
  chosenKey: string;
  inspects: Record<string, InspectResult>;
  runs: Record<string, { request?: unknown; statusCode: number; response: Record<string, unknown> }>;
  evidence?: {
    summary?: string;
    sourceUrl?: string;
    sourceLabel?: string;
    quote?: string;
    sources?: { title: string; url: string; outlet?: string }[];
  };
  webhook?: boolean;
}

const BUNDLED_FIXTURES = join(HEARTH_ROOT, "server", "fixtures", "monid");

/** Copy bundled offline fixtures into data/monid-fixtures on first boot (non-destructive). */
export function ensureFixturesCopied() {
  try {
    mkdirSync(paths.fixtures, { recursive: true });
    if (!existsSync(BUNDLED_FIXTURES)) return;
    for (const f of readdirSync(BUNDLED_FIXTURES)) {
      const dest = join(paths.fixtures, f);
      if (!existsSync(dest)) copyFileSync(join(BUNDLED_FIXTURES, f), dest);
    }
  } catch (err) {
    console.warn("[monid] could not copy fixtures:", (err as Error).message);
  }
}

export function loadFixture(needId: string): FixtureFile | null {
  for (const dir of [paths.fixtures, BUNDLED_FIXTURES]) {
    const file = join(dir, `${needId}.json`);
    if (!existsSync(file)) continue;
    try {
      return JSON.parse(readFileSync(file, "utf8")) as FixtureFile;
    } catch {
      // try next
    }
  }
  return null;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function microToUsd(v: number, unit?: string): number {
  if (unit === "MICRO_DOLLAR") return v / 1_000_000;
  if (unit === "CENT") return v / 100;
  return v;
}

function priceAmount(p: unknown): number | undefined {
  const price = p as { amount?: { value?: number } | number } | undefined;
  if (!price) return undefined;
  if (typeof price.amount === "number") return price.amount;
  if (price.amount && typeof price.amount.value === "number") return price.amount.value;
  return undefined;
}

// ---------------------------------------------------------------------------
// Fixture wallet (clearly labelled "simulated wallet (fixture mode)" on screen)
// ---------------------------------------------------------------------------
interface FixtureWallet {
  balance: number;
  starting: number;
}

export function fixtureWalletRead(): FixtureWallet {
  try {
    if (existsSync(paths.wallet)) {
      const w = JSON.parse(readFileSync(paths.wallet, "utf8")) as FixtureWallet;
      if (typeof w.balance === "number") return w;
    }
  } catch {
    // reset below
  }
  const w: FixtureWallet = { balance: 10, starting: 10 };
  mkdirSync(paths.wallet.replace(/[\\/][^\\/]+$/, ""), { recursive: true });
  writeFileSync(paths.wallet, JSON.stringify(w, null, 2));
  return w;
}

export function fixtureWalletReset() {
  mkdirSync(paths.wallet.replace(/[\\/][^\\/]+$/, ""), { recursive: true });
  writeFileSync(paths.wallet, JSON.stringify({ balance: 10, starting: 10 } satisfies FixtureWallet, null, 2));
}

function fixtureWalletSpend(cost: number) {
  const w = fixtureWalletRead();
  w.balance = Math.max(0, Math.round((w.balance - cost) * 1e6) / 1e6);
  writeFileSync(paths.wallet, JSON.stringify(w, null, 2));
}

// ---------------------------------------------------------------------------
// Live HTTP
// ---------------------------------------------------------------------------
async function liveFetch(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 60_000);
  try {
    const res = await fetch(`${config.monid.baseUrl}${path}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers: {
        Authorization: `Bearer ${config.monid.apiKey}`,
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, ok: res.ok, json: json as Record<string, unknown> | null };
  } catch (err) {
    const aborted = (err as Error).name === "AbortError";
    throw new MonidError(aborted ? "Monid request timed out" : `Monid request failed: ${(err as Error).message}`, aborted ? "TIMEOUT" : "NETWORK");
  } finally {
    clearTimeout(timer);
  }
}

function mapRun(json: Record<string, unknown> | null, fallbackProvider: string, fallbackEndpoint: string): MonidRunResult {
  const j = json ?? {};
  const billing = j.billing as { reportedCost?: { value?: number; unit?: string } } | undefined;
  const cost = j.cost as { value?: number } | undefined;
  const vendor = j.vendorReportedCost as { value?: number; unit?: string } | { amount?: number; currency?: string } | number | undefined;
  let costActual: number | undefined;
  if (cost && typeof cost.value === "number") costActual = cost.value;
  else if (billing?.reportedCost && typeof billing.reportedCost.value === "number") costActual = microToUsd(billing.reportedCost.value, billing.reportedCost.unit);
  else if (typeof vendor === "number") costActual = vendor;
  else if (vendor && typeof vendor === "object" && "value" in vendor && typeof vendor.value === "number") costActual = microToUsd(vendor.value, (vendor as { unit?: string }).unit);
  const pr = (j.providerResponse ?? {}) as { httpStatus?: number; error?: unknown };
  return {
    runId: String(j.runId ?? ""),
    provider: String(j.provider ?? fallbackProvider),
    endpoint: String(j.endpoint ?? fallbackEndpoint),
    status: String(j.status ?? "FAILED"),
    output: j.output,
    httpStatus: pr.httpStatus,
    providerError: pr.error,
    costActual,
    priceQuoted: priceAmount(j.price),
    resultCount: typeof j.resultCount === "number" ? j.resultCount : undefined,
    priceType: (j.price as { type?: string } | undefined)?.type,
    errorCode: typeof j.errorCode === "string" ? j.errorCode : undefined,
    blockedReason: typeof j.reason === "string" ? j.reason : undefined,
    raw: j,
  };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------
export class MonidClient {
  readonly live: boolean;

  constructor(live = config.monid.live) {
    this.live = live;
  }

  get modeLabel(): string {
    if (this.live) return "live";
    return config.monid.liveRequested ? "fixture (MONID_LIVE=1 but no MONID_API_KEY)" : "fixture";
  }

  private fixture(needId: string): FixtureFile {
    const f = loadFixture(needId);
    if (!f) throw new MonidError(`No fixture for need "${needId}"`, "NO_FIXTURE");
    return f;
  }

  async discover(query: string, limit: number, needId: string): Promise<DiscoverResult[]> {
    if (!this.live) {
      await sleep(160);
      return this.fixture(needId).discover.response.results;
    }
    const res = await liveFetch("/v1/discover", { body: { query, limit, readonly: true } });
    if (!res.ok) throw new MonidError(`discover failed (${res.status})`, String(res.json?.errorCode ?? "DISCOVER_FAILED"), res.status);
    const results = (res.json?.results ?? []) as DiscoverResult[];
    return results;
  }

  async inspect(provider: string, endpoint: string, needId: string): Promise<InspectResult> {
    if (!this.live) {
      await sleep(120);
      const f = this.fixture(needId);
      const key = `${provider}|${endpoint}`;
      const insp = f.inspects[key];
      if (!insp) throw new MonidError(`No inspect fixture for ${key}`, "NOT_FOUND", 404);
      return insp;
    }
    const res = await liveFetch("/v1/inspect", { body: { provider, endpoint } });
    if (!res.ok) throw new MonidError(`inspect failed (${res.status})`, String(res.json?.errorCode ?? "INSPECT_FAILED"), res.status);
    return res.json as unknown as InspectResult;
  }

  async run(req: RunRequest): Promise<MonidRunResult> {
    if (!this.live) {
      await sleep(320);
      const f = this.fixture(req.needId);
      const key = `${req.provider}|${req.endpoint}`;
      const r = f.runs[key];
      if (!r) {
        return { runId: "", provider: req.provider, endpoint: req.endpoint, status: "FAILED", httpStatus: 404, providerError: "fixture: endpoint not available", costActual: 0, errorCode: "PROVIDER_UNAVAILABLE" };
      }
      const raw = JSON.parse(JSON.stringify(r.response).replaceAll("<caseId>", req.caseId).replaceAll("fixture_", `fixture_${req.caseId.replace(/^case_/, "")}_`)) as Record<string, unknown>;
      raw.tag = req.tag;
      raw.provider = req.provider;
      raw.endpoint = req.endpoint;
      const mapped = mapRun(raw, req.provider, req.endpoint);
      if (mapped.status === "COMPLETED" && (mapped.httpStatus ?? 200) < 400) fixtureWalletSpend(mapped.costActual ?? 0);
      return mapped;
    }

    // ---- LIVE ----
    let res: { status: number; ok: boolean; json: Record<string, unknown> | null };
    try {
      res = await liveFetch("/v1/run", {
        body: { provider: req.provider, endpoint: req.endpoint, input: req.input, maxCost: Math.round(req.maxCost * 1e6) / 1e6, tag: req.tag },
        headers: { "idempotency-key": req.idempotencyKey.slice(0, 255) },
        timeoutMs: 90_000,
      });
    } catch (err) {
      if (err instanceof MonidError) {
        // Uncertain: the provider may still have executed and charged. Never retried silently.
        return { runId: "", provider: req.provider, endpoint: req.endpoint, status: "TIMED_OUT", uncertain: true, errorCode: err.code };
      }
      throw err;
    }

    if (res.status === 202) {
      const runId = String(res.json?.runId ?? "");
      return this.pollRun(runId, req.provider, req.endpoint);
    }
    if (res.status === 408) {
      const mapped = mapRun(res.json, req.provider, req.endpoint);
      return { ...mapped, status: "TIMED_OUT", uncertain: true };
    }
    if (res.status === 402) {
      return { runId: String(res.json?.runId ?? ""), provider: req.provider, endpoint: req.endpoint, status: "FAILED", errorCode: String(res.json?.errorCode ?? "WALLET_INSUFFICIENT_FUNDS"), httpStatus: 402 };
    }
    if (res.status === 400 || res.status === 409 || res.status === 422) {
      return { runId: String(res.json?.runId ?? ""), provider: req.provider, endpoint: req.endpoint, status: "FAILED", errorCode: String(res.json?.errorCode ?? "BAD_REQUEST"), httpStatus: res.status };
    }
    if (res.status === 404) {
      return { runId: "", provider: req.provider, endpoint: req.endpoint, status: "FAILED", errorCode: String(res.json?.errorCode ?? "NOT_FOUND"), httpStatus: 404 };
    }
    if (res.status === 429) {
      // 429 may carry a RunCompleted per OpenAPI.
      if (res.json && typeof res.json.status === "string" && res.json.runId) return mapRun(res.json, req.provider, req.endpoint);
      return { runId: "", provider: req.provider, endpoint: req.endpoint, status: "FAILED", errorCode: "RATE_LIMITED", httpStatus: 429 };
    }
    if (res.status >= 500) {
      if (res.json && typeof res.json.runId === "string" && res.json.status) {
        const mapped = mapRun(res.json, req.provider, req.endpoint);
        if (mapped.runId) return this.pollRun(mapped.runId, req.provider, req.endpoint);
      }
      return { runId: "", provider: req.provider, endpoint: req.endpoint, status: "FAILED", errorCode: String(res.json?.errorCode ?? `HTTP_${res.status}`), httpStatus: res.status };
    }
    const mapped = mapRun(res.json, req.provider, req.endpoint);
    if (mapped.status === "BLOCKED") return mapped;
    return mapped;
  }

  async pollRun(runId: string, provider: string, endpoint: string, maxWaitMs = 50_000): Promise<MonidRunResult> {
    const started = Date.now();
    const terminal = new Set(["COMPLETED", "FAILED", "BLOCKED", "STOPPED", "TIMED_OUT"]);
    let last: MonidRunResult | null = null;
    while (Date.now() - started < maxWaitMs) {
      try {
        const res = await liveFetch(`/v1/runs/${encodeURIComponent(runId)}`, { method: "GET", timeoutMs: 15_000 });
        if (res.ok && res.json) {
          last = mapRun(res.json, provider, endpoint);
          if (terminal.has(last.status)) return last;
        }
      } catch {
        // keep polling until deadline (fallback when webhook has not arrived)
      }
      await sleep(1200);
    }
    return last ?? { runId, provider, endpoint, status: "TIMED_OUT", uncertain: true, errorCode: "POLL_TIMEOUT" };
  }

  async getRun(runId: string): Promise<MonidRunResult> {
    if (!this.live) throw new MonidError("getRun is not available in fixture mode", "FIXTURE_MODE");
    const res = await liveFetch(`/v1/runs/${encodeURIComponent(runId)}`, { method: "GET" });
    if (!res.ok) throw new MonidError(`getRun failed (${res.status})`, String(res.json?.errorCode ?? "GET_RUN_FAILED"), res.status);
    return mapRun(res.json, "", "");
  }

  /** Evidence dossier: all runs tagged hearth:<caseId>. Fixture mode returns the local dossier. */
  async listRuns(tag: string): Promise<UnknownRun[]> {
    if (!this.live) return [];
    const out: UnknownRun[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({ tag, limit: "100" });
      if (cursor) qs.set("cursor", cursor);
      const res = await liveFetch(`/v1/runs?${qs.toString()}`, { method: "GET" });
      if (!res.ok) throw new MonidError(`listRuns failed (${res.status})`, String(res.json?.errorCode ?? "LIST_RUNS_FAILED"), res.status);
      const items = (res.json?.items ?? []) as UnknownRun[];
      out.push(...items);
      cursor = typeof res.json?.cursor === "string" ? res.json.cursor : undefined;
      if (!cursor) break;
    }
    return out;
  }

  async walletBalance(): Promise<number | null> {
    if (!this.live) return fixtureWalletRead().balance;
    try {
      const res = await liveFetch("/v1/wallet/balance", { method: "GET", timeoutMs: 10_000 });
      if (!res.ok) return null;
      const bal = res.json?.balance as { value?: number } | number | undefined;
      if (typeof bal === "number") return bal;
      if (bal && typeof bal.value === "number") return bal.value;
      return null;
    } catch {
      return null;
    }
  }
}

export interface UnknownRun {
  runId: string;
  provider?: string;
  providerName?: string;
  endpoint?: string;
  tag?: string;
  status?: string;
  cost?: { value?: number };
  price?: unknown;
  providerResponse?: { httpStatus?: number };
  createdAt?: string;
  completedAt?: string;
  [k: string]: unknown;
}

export const monid = new MonidClient();
