import { EventEmitter } from "node:events";
import { config } from "../config";
import { store } from "../hub/caseStore";
import type { Case, CostState, DossierRun, Evidence, MonidTimelineStep } from "../types";
import { CaseBudget, recordLedger } from "./budget";
import { cacheGet, cacheSet } from "./cache";
import { fixtureWalletRead, loadFixture, MonidClient, monid, type DiscoverResult, type InspectResult, type MonidRunResult } from "./client";
import { buildInputFromSchema, NEEDS, rankCandidates, type NeedId, type NeedSpec } from "./needs";
import { redactJson } from "./redact";

/**
 * Monid engine (BUILD_SPEC §9.2): runtime discover → inspect → run, with schema fit,
 * budget reservation, idempotency keys, fallback chains, cache, receipts from billing,
 * PII redaction and a tagged evidence dossier.
 */

interface RoutingDecision {
  t: number;
  needId: NeedId;
  query: string;
  candidates: DiscoverResult[];
}

const ROUTING_TTL_MS = 6 * 60 * 60 * 1000;

export interface NeedOutcome {
  needId: NeedId;
  ok: boolean;
  reason?: string;
  evidence?: Evidence;
  fixture?: boolean;
  runId?: string;
  output?: unknown;
}

/** Run a utility need (stt / tts / scam_weather) through the engine, bound to the active case. */
export function monidUtilityRun(needId: NeedId, extra: Record<string, string>, caseId: string): Promise<NeedOutcome> {
  if (store.case?.id !== caseId) return Promise.resolve({ needId, ok: false, reason: "case changed" });
  return monidEngine.runUtility(needId, extra);
}

function meaningfulCount(v: unknown, depth = 0): number {
  if (depth > 8 || v == null) return 0;
  if (typeof v === "string") return v.trim().length > 0 ? 1 : 0;
  if (typeof v === "number") return 1;
  if (typeof v === "boolean") return 0;
  if (Array.isArray(v)) return v.reduce((s: number, x) => s + meaningfulCount(x, depth + 1), 0);
  if (typeof v === "object") {
    let n = 0;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (["success", "ok", "status", "usage", "billing", "requestId", "request_id", "meta", "cost", "price"].includes(k)) continue;
      n += meaningfulCount(x, depth + 1);
    }
    return n;
  }
  return 0;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export class MonidEngine extends EventEmitter {
  private routing = new Map<string, RoutingDecision>();
  private running = new Set<string>(); // `${caseId}:${needId}`
  private chain: Promise<void> = Promise.resolve();
  private currentCaseId: string | null = null;

  constructor(readonly client: MonidClient = monid) {
    super();
  }

  /** Public entry for utility needs (stt / tts / scam_weather) used by audio, scheduler and routes. */
  async runUtility(needId: NeedId, extra?: Record<string, string>): Promise<NeedOutcome> {
    const need = NEEDS[needId];
    if (!need) return { needId, ok: false, reason: "unknown need" };
    if (need.producesEvidence !== false) return { needId, ok: false, reason: "not a utility need" };
    return this.enqueue(() => this.runNeed(needId, { extra }));
  }

  /** Queue investigation needs for a case. Needs already in the case (or in flight) are skipped. */
  investigate(caseId: string, needs: NeedId[]): Promise<void> {
    this.chain = this.chain.then(() => this.runQueue(caseId, needs)).catch((err) => {
      console.error("[monid] investigate error", (err as Error).message);
    });
    return this.chain;
  }

  /** Serialise every runNeed call through the same chain (used by approve_monid, stt, tts, weather). */
  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async runQueue(caseId: string, needs: NeedId[]) {
    for (const needId of needs) {
      const c = store.case;
      if (!c || c.id !== caseId) return;
      const spec = NEEDS[needId];
      if (spec.producesEvidence !== false && c.evidence.some((e) => e.needId === needId)) continue;
      if (this.running.has(`${caseId}:${needId}`)) continue;
      try {
        await this.runNeed(needId, { caseId });
      } catch (err) {
        console.error(`[monid] need ${needId} failed:`, (err as Error).message);
      }
      if (config.monid.live) await new Promise((r) => setTimeout(r, 150));
    }
  }

  private emitStep(step: MonidTimelineStep) {
    const c = store.case;
    if (!c) return;
    store.mutate("monid", "monid_step", (cc) => {
      const i = cc.monidTimeline.findIndex((s) => s.id === step.id);
      if (i >= 0) cc.monidTimeline[i] = { ...cc.monidTimeline[i], ...step };
      else cc.monidTimeline.push(step);
    });
    this.emit("step", step);
  }

  private async route(need: NeedSpec, caseId: string, remainingUsd: number, fresh = false): Promise<{ decision: RoutingDecision | null; reason?: string }> {
    const cacheKey = need.id;
    const cached = this.routing.get(cacheKey);
    const isBackground = Boolean(need.cacheable);
    let decision: RoutingDecision;
    if (!fresh && cached && Date.now() - cached.t < ROUTING_TTL_MS && cached.candidates.some((r) => (r.price?.amount?.value ?? 0) <= remainingUsd + 1e-9)) {
      decision = cached;
    } else {
      const t0 = Date.now();
      let results: DiscoverResult[];
      try {
        results = await this.client.discover(need.discoverQuery, 15, need.id);
      } catch (err) {
        return { decision: null, reason: `discover failed: ${(err as Error).message}` };
      }
      decision = { t: Date.now(), needId: need.id, query: need.discoverQuery, candidates: results };
      if (!isBackground || !cached) this.routing.set(cacheKey, decision);
      this.emitStep({
        id: `${need.id}-routing-discover-${t0}`,
        needId: need.id,
        phase: "discover",
        count: results.length,
        ms: Date.now() - t0,
        detail: `${results.length} candidates for “${need.discoverQuery.slice(0, 64)}”`,
        fixture: !this.client.live,
        t: t0,
      });
    }
    void caseId;
    const ranked = rankCandidates(decision.candidates, remainingUsd, need, this.client.live);
    if (ranked.length === 0) {
      return { decision: null, reason: decision.candidates.length === 0 ? "discover returned no tools" : `no affordable healthy candidate within remaining budget $${remainingUsd.toFixed(4)}` };
    }
    return { decision: { ...decision, candidates: ranked } };
  }

  private async runNeed(
    needId: NeedId,
    opts: { caseId?: string; extra?: Record<string, string>; attemptOffset?: number; skipCache?: boolean; fixtureNeedId?: NeedId } = {},
  ): Promise<NeedOutcome> {
    const c = store.case;
    if (!c) return { needId, ok: false, reason: "no active case" };
    const caseId = opts.caseId ?? c.id;
    if (caseId !== c.id) return { needId, ok: false, reason: "case changed" };
    const runKey = `${caseId}:${needId}`;
    if (this.running.has(runKey)) return { needId, ok: false, reason: "already running" };
    this.running.add(runKey);
    try {
      return await this.runNeedInner(needId, c, opts);
    } finally {
      this.running.delete(runKey);
    }
  }

  private async runNeedInner(needId: NeedId, c: Case, opts: { extra?: Record<string, string>; skipCache?: boolean }): Promise<NeedOutcome> {
    const need = NEEDS[needId];
    const caseId = c.id;
    const tag = `hearth:${caseId}`;
    const fixtureMode = !this.client.live;

    // Wallet floor: block paid runs below $1.00 (live only; fixture mode has no real money).
    if (this.client.live) {
      if (c.monid.walletNow !== undefined && c.monid.walletNow < config.monid.minWalletUsd) {
        this.emitStep({ id: `${need.id}-skipped`, needId: need.id, phase: "discover", detail: `Blocked: wallet below $${config.monid.minWalletUsd.toFixed(2)}`, t: Date.now() });
        this.emit("skipped", need.id, "wallet_below_minimum");
        return { needId, ok: false, reason: "wallet_below_minimum" };
      }
    }
    const budget: CaseBudget = store.budget ?? new CaseBudget(config.monid.caseBudgetUsd, c.monid.spentUsd);
    if (!store.budget) store.budget = budget;
    budget.spentUsd = Math.max(budget.spentUsd, c.monid.spentUsd);

    let decision: RoutingDecision | null = null;
    let routeReason: string | undefined;
    const MAX_ATTEMPTS = 3; // first try + 2 fallbacks
    let attempt = 0;
    let lastFailure = "no candidate ran";

    for (let candidateIdx = 0; candidateIdx < MAX_ATTEMPTS; candidateIdx++) {
      if (store.case?.id !== caseId) return { needId, ok: false, reason: "case changed" };

      // ---- 1. Route (discover) ----
      if (candidateIdx === 0) {
        const r = await this.route(need, caseId, budget.remainingUsd);
        decision = r.decision;
        routeReason = r.reason;
        if (!decision) break;
      } else {
        // Refresh discover (Skipping the candidates already tried).
        const cached = this.routing.get(need.id);
        if (!cached) break;
        const ranked = rankCandidates(cached.candidates, budget.remainingUsd, need, this.client.live);
        const tried = candidateIdx;
        decision = { ...cached, candidates: ranked.slice(tried) };
        if (decision.candidates.length === 0) break;
      }
      const cand = decision.candidates[0];
      if (!cand) break;
      const provider = cand.provider;
      const endpoint = cand.endpoint;
      const candLabel = `${provider}${endpoint}`;
      const tInspect = Date.now();

      // ---- 2. Inspect (free) ----
      let inspect: InspectResult;
      try {
        inspect = await this.client.inspect(provider, endpoint, need.id);
      } catch (err) {
        lastFailure = `inspect failed for ${candLabel}: ${(err as Error).message}`;
        this.emitStep({
          id: `${need.id}-try${candidateIdx}-inspect`,
          needId: need.id,
          phase: "inspect",
          provider,
          endpoint,
          detail: `${candLabel} — inspect failed, trying next candidate`,
          ms: Date.now() - tInspect,
          fixture: fixtureMode,
          t: tInspect,
        });
        continue;
      }
      const priceQuoted = inspect.price?.amount?.value ?? cand.price?.amount?.value ?? 0;
      const p50 = inspect.metrics?.runTimeMs?.p50 ?? cand.metrics?.runTimeMs?.p50;
      this.emitStep({
        id: `${need.id}-try${candidateIdx}-inspect`,
        needId: need.id,
        phase: "inspect",
        provider,
        endpoint,
        price: priceQuoted,
        ms: Date.now() - tInspect,
        detail: `${cand.providerName ?? provider}${endpoint} · $${priceQuoted.toFixed(4)} · p50 ${p50 ? Math.round(p50) + "ms" : "n/a"}`,
        fixture: fixtureMode,
        t: tInspect,
      });

      // ---- 3. Build input from inspected schema, redact, and check completeness ----
      const desiredRaw = need.desired(c, opts.extra);
      const built = buildInputFromSchema(inspect, desiredRaw);
      // Redact PII before anything leaves the house; the egress preview shows the exact redacted JSON.
      const red = redactJson(built.input);
      const redactedInput = red.value as Record<string, unknown>;
      if (built.missing.length > 0) {
        lastFailure = `${candLabel} requires fields we cannot fill honestly: ${built.missing.join(", ")}`;
        this.emitStep({
          id: `${need.id}-try${candidateIdx}-schema`,
          needId: need.id,
          phase: "inspect",
          provider,
          endpoint,
          detail: `Schema fit failed — missing required: ${built.missing.join(", ")}. Not running.`,
          fixture: fixtureMode,
          t: Date.now(),
        });
        continue;
      }
      const egressJson = JSON.stringify({ input: redactedInput, maxCost: round6(priceQuoted * config.monid.priceSafetyFactor), tag }, null, 2);
      if (store.case?.id !== caseId) return { needId, ok: false, reason: "case changed" };
      store.mutate("monid", "egress", (cc) => {
        const preview = { needId: need.id, provider, endpoint, json: egressJson, redacted: red.redacted };
        const i = cc.egress.findIndex((e) => e.needId === need.id);
        if (i >= 0) cc.egress[i] = preview;
        else cc.egress.push(preview);
        if (cc.egress.length > 24) cc.egress.splice(0, cc.egress.length - 24);
      });

      // ---- 4. Cache (background needs only; investigation needs always run live) ----
      if (need.cacheable && !opts.skipCache) {
        const hit = cacheGet(provider, endpoint, redactedInput, { allowFixture: !this.client.live || fixtureMode });
        if (hit) {
          const hv = hit.value as { evidence?: Evidence["monid"] extends never ? never : { summary: string; sourceUrl?: string; sourceLabel?: string; quote?: string }; runId?: string; costActual?: number; output?: unknown };
          const runId = hv.runId ?? `cached_${need.id}`;
          const summaryObj = hv.evidence ?? need.summarize(hv.output ?? hit.value, c);
          const cacheCostState: CostState = hit.fixture ? "fixture-not-billed" : "cached-not-charged";
          const ev: Evidence = {
            id: `ev-${need.id}`,
            needId: need.id,
            claimId: need.claimFor(c),
            summary: summaryObj.summary,
            sourceUrl: summaryObj.sourceUrl,
            sourceLabel: summaryObj.sourceLabel,
            quote: summaryObj.quote,
            monid: { provider, endpoint, runId, priceQuoted, costActual: 0, costState: cacheCostState, tag, fixture: Boolean(hit.fixture) },
          };
          this.finishEvidence(c, need, ev, { runId, needId: need.id, provider, endpoint, tag, status: "COMPLETED", httpStatus: 200, costActual: 0, priceQuoted, costState: cacheCostState, fixture: Boolean(hit.fixture), t: Date.now() }, { webhook: false, cached: true });
          return { needId, ok: true, evidence: need.producesEvidence === false ? undefined : ev, fixture: Boolean(hit.fixture), runId, output: hv.output };
        }
      }

      // ---- 5. Re-check price and reserve price × 1.5 ----
      const reservation = budget.reserve(priceQuoted);
      if (!reservation.ok) {
        lastFailure = reservation.reason === "daily_cap" ? `daily cap $${config.monid.dailyCapUsd.toFixed(2)} reached` : `case budget $${budget.budgetUsd.toFixed(2)} would be exceeded`;
        this.emitStep({
          id: `${need.id}-try${candidateIdx}-blocked`,
          needId: need.id,
          phase: "inspect",
          provider,
          endpoint,
          price: priceQuoted,
          detail: `Budget blocked (${reservation.reason}): needs $${reservation.amount.toFixed(4)} reserved, only $${budget.remainingUsd.toFixed(4)} left. Not running.`,
          fixture: fixtureMode,
          t: Date.now(),
        });
        this.emit("skipped", need.id, reservation.reason);
        break;
      }
      store.mutate("monid", "noop", () => {});

      // ---- 6. Run with idempotency key caseId:needId:attempt ----
      const idempotencyKey = `${caseId}:${need.id}:${attempt}`;
      attempt++;
      const tRun = Date.now();
      const run: MonidRunResult = await this.client.run({
        provider,
        endpoint,
        input: redactedInput,
        maxCost: reservation.amount,
        tag,
        idempotencyKey,
        needId: need.id,
        caseId,
      });
      const ms = Date.now() - tRun;
      const actual = round6(Math.max(0, run.costActual ?? 0));

      // ---- 7. Interpret result ----
      const httpOk = (run.httpStatus ?? 200) < 400;
      if (run.status === "COMPLETED" && httpOk) {
        budget.settle(reservation.amount, actual);
        recordLedger({ t: Date.now(), date: new Date().toISOString().slice(0, 10), caseId, needId: need.id, provider, endpoint, runId: run.runId, priceQuoted, costActual: actual, fixture: fixtureMode });
        // In fixture mode nothing is billed: the receipt says so everywhere (card, dossier, ledger).
        const billedState: CostState = fixtureMode ? "fixture-not-billed" : "billed";
        const empty = meaningfulCount(run.output) === 0;
        const emptyValid = empty && need.emptyIsValid ? need.emptyIsValid(run.output) : false;
        this.emitStep({
          id: `${need.id}-try${candidateIdx}-run`,
          needId: need.id,
          phase: "run",
          provider,
          endpoint,
          price: priceQuoted,
          ms,
          detail: `runId ${run.runId} · ${ms}ms · ${fixtureMode ? "fixture replay — not billed" : `billed $${actual.toFixed(4)}`}${empty && !emptyValid ? " · empty result → fallback" : ""}`,
          fixture: fixtureMode,
          t: tRun,
        });
        if (empty && !emptyValid) {
          lastFailure = `${candLabel} returned an empty result`;
          continue; // fallback to next candidate
        }
        // Evidence summary: fixture evidence is bundled synthetic data; live uses deterministic summarizer.
        let summaryObj = need.summarize(run.output, c);
        if (fixtureMode) {
          const f = loadFixture(need.id);
          if (f?.evidence?.summary) summaryObj = { summary: f.evidence.summary, sourceUrl: f.evidence.sourceUrl, sourceLabel: f.evidence.sourceLabel, quote: f.evidence.quote };
        }
        const ev: Evidence | undefined =
          need.producesEvidence === false
            ? undefined
            : {
                id: `ev-${need.id}`,
                needId: need.id,
                claimId: need.claimFor(c),
                summary: summaryObj.summary,
                sourceUrl: summaryObj.sourceUrl,
                sourceLabel: summaryObj.sourceLabel,
                quote: summaryObj.quote,
                monid: { provider, endpoint, runId: run.runId, priceQuoted, costActual: actual, costState: billedState, tag, fixture: fixtureMode },
              };
        const dossier: DossierRun = { runId: run.runId, needId: need.id, provider, endpoint, tag, status: run.status, httpStatus: run.httpStatus, costActual: actual, priceQuoted, costState: billedState, fixture: fixtureMode, t: tRun };
        if (need.cacheable) {
          cacheSet(provider, endpoint, redactedInput, { runId: run.runId, costActual: actual, evidence: summaryObj, output: run.output }, { needId: need.id, fixture: fixtureMode });
        }
        const webhookDetail = fixtureMode
          ? loadFixture(need.id)?.webhook
            ? "webhook ✓ (simulated — fixture mode)"
            : "fixture replay (no webhook)"
          : run.status === "COMPLETED"
            ? "sync result in hand · awaiting Monid webhook (if delivered it will be ticked here)"
            : "polled";
        this.finishEvidence(c, need, ev, dossier, { webhook: true, webhookDetail, cached: false });
        return { needId, ok: true, evidence: ev, fixture: fixtureMode, runId: run.runId, output: run.output };
      }

      if (run.status === "TIMED_OUT" || run.uncertain) {
        // Never repeated silently: record "timeout — may have charged" and fall back to the NEXT candidate.
        budget.settle(reservation.amount, priceQuoted);
        recordLedger({ t: Date.now(), date: new Date().toISOString().slice(0, 10), caseId, needId: need.id, provider, endpoint, runId: run.runId || "timeout", priceQuoted, costActual: priceQuoted, fixture: fixtureMode });
        const costState: CostState = fixtureMode ? "fixture-not-billed" : "timeout-may-have-charged";
        const ev: Evidence | undefined =
          need.producesEvidence === false
            ? undefined
            : {
                id: `ev-${need.id}-timeout`,
                needId: need.id,
                claimId: need.claimFor(c),
                summary: `Timeout calling ${cand.providerName ?? provider}${endpoint} — the run may have charged. Not retried silently; trying the next provider.`,
                monid: { provider, endpoint, runId: run.runId || "unknown", priceQuoted, costActual: priceQuoted, costState, tag, fixture: fixtureMode },
              };
        this.emitStep({
          id: `${need.id}-try${candidateIdx}-run`,
          needId: need.id,
          phase: "run",
          provider,
          endpoint,
          price: priceQuoted,
          ms,
          detail: `${fixtureMode ? "fixture timeout — not billed" : `timeout — may have charged (~$${priceQuoted.toFixed(4)})`}. Trying next candidate.`,
          fixture: fixtureMode,
          t: tRun,
        });
        if (ev) {
          if (store.case?.id === caseId) store.mutate("monid", "evidence_added", (cc) => {
            cc.evidence.push(ev);
            cc.dossier.push({ runId: run.runId || "timeout", needId: need.id, provider, endpoint, tag, status: "TIMED_OUT", costActual: priceQuoted, priceQuoted, costState, fixture: fixtureMode, t: tRun });
          }, { needId: need.id, summary: ev.summary, costState });
          this.emit("evidence", ev);
        }
        lastFailure = `${candLabel} timed out`;
        continue;
      }

      if (run.status === "BLOCKED") {
        budget.release(reservation.amount);
        this.emitStep({
          id: `${need.id}-try${candidateIdx}-blocked-run`,
          needId: need.id,
          phase: "run",
          provider,
          endpoint,
          detail: `Monid blocked the run: ${run.blockedReason ?? "workspace control"}`,
          fixture: fixtureMode,
          t: tRun,
        });
        lastFailure = `blocked: ${run.blockedReason ?? "workspace control"}`;
        if (/wallet/i.test(run.blockedReason ?? "") || run.errorCode === "WALLET_INSUFFICIENT_FUNDS") break;
        continue;
      }

      // FAILED (infrastructure / provider / max cost)
      budget.release(reservation.amount);
      this.emitStep({
        id: `${need.id}-try${candidateIdx}-run`,
        needId: need.id,
        phase: "run",
        provider,
        endpoint,
        ms,
        detail: `failed (${run.errorCode ?? run.status}${run.httpStatus ? ` · HTTP ${run.httpStatus}` : ""}) → fallback`,
        fixture: fixtureMode,
        t: tRun,
      });
      lastFailure = `${candLabel} failed: ${run.errorCode ?? run.status}`;
      if (run.errorCode === "WALLET_INSUFFICIENT_FUNDS" || run.errorCode === "MAX_COST_EXCEEDED" && priceQuoted > budget.remainingUsd) continue;
    }

    // Nothing worked: record a skip for the console, never fabricate evidence.
    const reason = routeReason ?? lastFailure;
    this.emitStep({
      id: `${need.id}-skipped`,
      needId: need.id,
      phase: "discover",
      detail: `No evidence for ${need.label}: ${reason}`,
      fixture: fixtureMode,
      t: Date.now(),
    });
    store.mutate("monid", "monid_skipped", () => {}, { needId: need.id, reason });
    this.emit("skipped", need.id, reason);
    return { needId, ok: false, reason };
  }

  private finishEvidence(
    c: Case,
    need: NeedSpec,
    ev: Evidence | undefined,
    dossier: DossierRun,
    opts: { webhook: boolean; webhookDetail?: string; cached: boolean },
  ) {
    if (store.case?.id !== c.id) return; // the case was reset or replaced while this run was in flight
    const now = Date.now();
    store.mutate(
      "monid",
      "monid_run",
      (cc) => {
        if (ev) {
          const i = cc.evidence.findIndex((e) => e.id === ev.id);
          if (i >= 0) cc.evidence[i] = ev;
          else cc.evidence.push(ev);
        }
        cc.dossier.push(dossier);
        if (!cc.monid.runs.includes(dossier.runId)) cc.monid.runs.push(dossier.runId);
        cc.monid.spentUsd = store.budget?.spentUsd ?? cc.monid.spentUsd;
        cc.monid.reservedUsd = store.budget?.reservedUsd ?? 0;
        if (opts.webhook) {
          const step: MonidTimelineStep = {
            id: `${need.id}-tryX-webhook-${dossier.runId}`,
            needId: need.id,
            phase: "webhook",
            provider: dossier.provider,
            endpoint: dossier.endpoint,
            detail: opts.webhookDetail ?? (opts.cached ? "cache hit — not charged" : "sync result"),
            fixture: dossier.fixture,
            t: now,
          };
          cc.monidTimeline.push(step);
        }
      },
      { needId: need.id, provider: dossier.provider, endpoint: dossier.endpoint, runId: dossier.runId, costActual: dossier.costActual, costState: dossier.costState, fixture: dossier.fixture },
    );
    if (ev) {
      this.emit("evidence", ev);
      if (need.producesEvidence !== false) {
        store.mutate("monid", "evidence_added", () => {}, { needId: need.id, summary: ev.summary, claimId: ev.claimId });
      }
    }
    this.emit("needDone", { needId: need.id, ok: true, evidence: ev });
    void c;
  }

  /** Called by POST /webhooks/monid when a real Monid webhook arrives. */
  onWebhook(runId: string, eventType: string) {
    const c = store.case;
    if (!c) return false;
    let found = false;
    store.mutate("monid", "monid_webhook", (cc) => {
      const runStep = cc.monidTimeline.find((s) => s.phase === "run" && s.detail?.includes(runId));
      if (runStep) {
        found = true;
        const wh = [...cc.monidTimeline].reverse().find((s) => s.phase === "webhook" && (s.needId === runStep.needId));
        if (wh) wh.detail = `webhook ✓ ${eventType}`;
        else
          cc.monidTimeline.push({ id: `${runStep.needId}-webhook-${runId}`, needId: runStep.needId, phase: "webhook", provider: runStep.provider, endpoint: runStep.endpoint, detail: `webhook ✓ ${eventType}`, t: Date.now() });
      }
    }, { runId, eventType });
    this.emit("webhook", { runId, eventType, matched: found });
    return found;
  }

  /** Force a fresh routing decision next time (demo reset). */
  clearRouting() {
    this.routing.clear();
  }

  resetForDemo() {
    this.routing.clear();
    this.currentCaseId = null;
  }

  /** True while any run is executing (console/checklist). */
  get busy(): boolean {
    return this.running.size > 0;
  }

  /** Wallet snapshot for fixture mode (simulated). */
  fixtureWallet() {
    return fixtureWalletRead();
  }
}

export const monidEngine = new MonidEngine();
