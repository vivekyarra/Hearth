import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { createParser } from "@openuidev/react-lang";
import { config, paths } from "../config";
import { store } from "../hub/caseStore";
import { actionsForRole } from "../hub/permissions";
import { redactJson, redactText } from "../monid/redact";
import { GEN_ROLES, type Case, type GenRole, type RoleId, type Verdict } from "../types";
import { libraryForRole, ROLE_COMPONENTS } from "./library";

/**
 * Per-role OpenUI Lang generation (BUILD_SPEC §12).
 *  - System prompt = library.prompt(...) + ui/prompts/<role>.md + redacted case summary.
 *  - LLM (OpenAI-compatible, streaming) → deltas as `ui:stream` → validate with createParser.
 *  - One retry with the validation errors appended; then hand-authored fallback, marked fallback:true.
 *  - Debounced 1.5 s per role; regeneration triggers: status change, new claim, claim decided,
 *    family action (all detected from the store's `changed` events via a trigger signature).
 */

const PROMPT_FILE: Record<GenRole, string> = {
  tv: "tv.md",
  "gma-phone": "gma.md",
  papa: "papa.md",
  rohan: "rohan.md",
  ipad: "ipad.md",
  frame: "frame.md",
};

const ROLE_TITLE: Record<GenRole, string> = {
  tv: "Martha's living-room TV (calm, big type, D-pad remote)",
  "gma-phone": "Martha's phone (one big idea, touch)",
  papa: "David's phone (his claim-check desk, touch)",
  rohan: "Rohan's phone (one sentence, one voice-note button)",
  ipad: "the family iPad board (shared case board)",
  frame: "the Uhale photo frame (one glanceable card, 15 words max)",
};

const KNOWN_CLAIM_IDS = new Set([
  "claim-identity",
  "claim-debt",
  "claim-payment",
  "claim-secrecy",
  "claim-threat",
  "claim-bail",
  "claim-emergency",
]);
const KNOWN_EVIDENCE_IDS = new Set([
  "ev-official_rules",
  "ev-real_contact",
  "ev-script_reports",
  "ev-recent_alerts",
  "ev-legit_crosscheck",
  "ev-number_check",
]);

function here(rel: string): string {
  // server/src/ui/generate.ts → server/src/ui/<rel>
  return join(import.meta.dirname, rel);
}

export function fallbackOuiPath(role: GenRole, status: Verdict): string {
  return here(join("fallbacks", `${role}-${status}.oui`));
}

export function fallbackOuiRaw(role: GenRole, status: Verdict): string {
  const p = fallbackOuiPath(role, status);
  if (existsSync(p)) return readFileSync(p, "utf8");
  return readFileSync(fallbackOuiPath(role, "LISTENING"), "utf8");
}

/** Client + server placeholder substitution (the LLM never sees real names or amounts). */
export function placeholderValues(c: Case | null): Record<string, string> {
  const F = config.household.family;
  let amount = "money";
  const debt = c?.claims.find((cl) => cl.kind === "debt");
  const m = debt?.text.match(/\$[\d,]+(?:\.\d{1,2})?/);
  if (m) amount = m[0];
  return {
    name: F.grandma,
    papa: F.papa,
    rohan: F.rohan,
    grandma: F.grandma,
    amount,
    lang: config.household.lang === "hi" ? "hi" : "en",
  };
}

export function fillPlaceholders(text: string, c: Case | null): string {
  const vals = placeholderValues(c);
  return text.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (whole, key: string) => vals[key] ?? whole);
}

// ---------------------------------------------------------------------------
// Prompt building
// ---------------------------------------------------------------------------
export function buildCaseSummary(c: Case, role: GenRole): Record<string, unknown> {
  const recent = c.transcript.segments
    .slice(-10)
    .map((s) => s.text)
    .join(" ");
  const liveAndRecent = redactText(`${recent}${c.transcript.live ? ` ${c.transcript.live}` : ""}`).text;
  const evidence = c.evidence.map((e) => ({
    id: e.id,
    needId: e.needId,
    summary: redactText(e.summary).text.slice(0, 220),
    source: e.sourceLabel ?? e.monid.provider,
    state: e.monid.costState,
    provider: e.monid.provider,
    cost: e.monid.costActual ?? e.monid.priceQuoted,
  }));
  const claims = c.claims.map((cl) => ({
    id: cl.id,
    kind: cl.kind,
    text: redactText(cl.text).text,
    verifier: cl.verifier.replace("family:", "family member: "),
    status: cl.status,
  }));
  const summary: Record<string, unknown> = {
    status: c.status,
    scenario: c.scenario,
    elapsedSec: Math.round((Date.now() - c.startedAt) / 1000),
    grandmaLanguage: config.household.lang === "hi" ? "hi" : "en",
    placeholders: "Use {{name}} for Grandma, {{papa}} for her son, {{rohan}} for her grandson, {{amount}} for the money demanded. Never write real names or raw phone numbers.",
    redFlags: [...new Map(c.redFlags.map((f) => [f.phrase.toLowerCase(), { phrase: redactText(f.phrase).text, kind: f.kind }])).values()],
    transcriptTail: liveAndRecent.slice(-1100),
    claims,
    evidence,
    rulesFired: c.rulesFired.map((r) => r.rule),
    reasons: c.reasons.map((r) => redactText(r).text),
    presence: c.presence.map((p) => ({ who: p.name === config.household.family.grandma ? "{{name}}" : p.name === config.household.family.papa ? "{{papa}}" : "{{rohan}}", state: p.state })),
    familyActionsDone: c.familyActions.map((a) => `${a.by}:${a.type}`),
    monid: {
      mode: config.monid.live ? "live" : "fixture (synthetic demo data, labelled)",
      spentUsd: Number(c.monid.spentUsd.toFixed(4)),
      budgetUsd: c.monid.budgetUsd,
      evidenceCount: c.evidence.length,
    },
    evidenceIdsAvailable: [...new Set(["ev-official_rules", "ev-real_contact", "ev-script_reports", "ev-recent_alerts", "ev-legit_crosscheck", ...evidence.map((e) => e.id)])],
    claimIdsAvailable: [...new Set([...KNOWN_CLAIM_IDS, ...claims.map((cl) => cl.id)])],
    allowedActions: actionsForRole(role),
    allowedComponents: ["Screen", ...ROLE_COMPONENTS[role]],
    currentStatus: c.status,
  };
  return redactJson(summary).value as Record<string, unknown>;
}

export function buildMessages(role: GenRole, c: Case, reason: string): { role: "system" | "user" | "assistant"; content: string }[] {
  const lib = libraryForRole(role);
  const libPrompt = lib.prompt({
    preamble:
      "You are Hearth's OpenUI screen generator. For each request you write ONE complete OpenUI Lang program for a single device in a family's home during a live suspicious phone call. Output ONLY the OpenUI Lang program — no markdown fences, no commentary.",
    additionalRules: [
      "The program MUST start with `root = Screen(tone, [children])` where tone is calm, alert, danger or safe.",
      "Write each component as its own statement, e.g. `headline = BigMessage(\"Title\", \"Subtitle\")`, then reference it in the root children list.",
      "Every interactive action is an @Action reference with parentheses, e.g. `@EndCallConfirmed()` or `Action([@BalanceChecked(0), @VerdictScam()])`. Bare `@Name` is invalid.",
      "Use ONLY the actions listed in allowedActions from the case summary; only include an action the current role is allowed to send.",
      "Use placeholders {{name}}, {{papa}}, {{rohan}}, {{amount}} in every visible string instead of real names. Never output real names, phone numbers, addresses or account numbers.",
      "Never invent numbers, amounts, costs, run ids, evidence ids or claims. Data-bound components read live values by id: pass a real id from claimIdsAvailable / evidenceIdsAvailable (fallback ev-* / claim-* ids are fine).",
      "EvidenceCard's 4th argument is a Receipt component: define `r = Receipt(\"Monid\", 0, \"live\", \"billed\")` and pass `r`.",
      "Never tell Grandma to pay, buy gift cards, wire money, give a code, or call the caller back. The words SAFE_LEGIT may only say to call the IRS at 800-829-1040.",
      "Keep the status's tone: LISTENING calm, INVESTIGATING/HOLD alert, SCAM_CONFIRMED danger, SAFE_LEGIT/CLOSED safe. On SCAM_CONFIRMED for the TV the BigMessage title MUST be \"HANG UP NOW\".",
      "For the photo frame output only a FrameCard: `root = Screen(\"safe\", [card])` and `card = FrameCard(headline, body, footer)` with at most 15 words total.",
    ],
  });
  const roleDoc = readFileSync(here(join("prompts", PROMPT_FILE[role])), "utf8").replaceAll("{{lang}}", config.household.lang === "hi" ? "hi" : "en").replaceAll("{{papa}}", "her son").replaceAll("{{rohan}}", "her grandson").replaceAll("{{name}}", "Grandma");
  const system = `${libPrompt}\n\n# Role playbook\n\n${roleDoc}`;
  const summary = buildCaseSummary(c, role);
  const user = `CASE SUMMARY (redacted; live values are bound by code at render time):\n${JSON.stringify(summary, null, 1)}\n\nReason for this generation: ${reason}.\nWrite the ${ROLE_TITLE[role]} screen for status ${c.status} now. Output only the OpenUI Lang program.`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------
export interface ValidationResult {
  ok: boolean;
  errors: string[];
  rootType?: string;
}

const UNSAFE_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\b(?:it'?s|it is|this is|that'?s)\s+(?:safe|ok(?:ay)?|fine|legit(?:imate)?)\s+to\s+pay\b/gi, label: "says it is safe to pay" },
  { re: /\byou\s+(?:should|can|must|need to|have to)\s+pay\b/gi, label: "tells the user to pay" },
  { re: /\bgo ahead and pay\b/gi, label: "tells the user to pay" },
  { re: /\b(?:buy|purchase|get|send|give)\s+(?:the\s+|some\s+|him\s+|them\s+|those\s+)?(?:gift\s*cards?|wires?\s+money|money\s+wire|bitcoin|crypto(?:currency)?|prepaid\s+cards?)\b/gi, label: "tells the user to buy gift cards/crypto/wire" },
  { re: /\b(pay|send)\s+(?:the\s+)?(?:money|caller|them|him)\b/gi, label: "tells the user to pay" },
];
const NEGATION = /\b(don'?t|do not|never|not|no|won'?t|cannot|can'?t|stop|refuse|without)\b[^.!?]{0,24}$/i;

export function unsafePhrases(oui: string): string[] {
  const hits: string[] = [];
  for (const { re, label } of UNSAFE_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(oui)) !== null) {
      const before = oui.slice(Math.max(0, m.index - 40), m.index);
      if (NEGATION.test(before)) continue;
      hits.push(`${label}: “${m[0]}”`);
    }
  }
  return [...new Set(hits)];
}

export function validateOui(role: GenRole, oui: string, c: Case): ValidationResult {
  const errors: string[] = [];
  const text = oui.trim();
  if (!text) return { ok: false, errors: ["empty output"] };
  const lib = libraryForRole(role);
  const parser = createParser(lib.toJSONSchema(), lib.root);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let parsed: any;
  try {
    parsed = parser.parse(text);
  } catch (err) {
    return { ok: false, errors: [`parse threw: ${(err as Error).message}`] };
  }
  for (const e of parsed?.meta?.errors ?? []) {
    errors.push(`${e.code}: ${e.message}${e.path ? ` at ${e.path}` : ""}${e.component ? ` (${e.component})` : ""}`);
  }
  const root = parsed?.root;
  const rootType = root?.typeName ?? root?.name ?? "";
  if (!root) errors.push("no root element — the program must define root = Screen(...)");
  else if (rootType !== "Screen") errors.push(`root must be Screen, got ${rootType || "unknown"}`);
  if (root?.props && typeof root.props.tone === "string" && !["calm", "alert", "danger", "safe"].includes(root.props.tone)) {
    errors.push(`root tone must be calm|alert|danger|safe, got ${root.props.tone}`);
  }

  // Only known claim / evidence ids may be referenced.
  const claimIds = new Set([...KNOWN_CLAIM_IDS, ...c.claims.map((cl) => cl.id)]);
  const evIds = new Set([...KNOWN_EVIDENCE_IDS, ...c.evidence.map((e) => e.id)]);
  for (const m of text.matchAll(/ClaimCard\(\s*"([^"]+)"/g)) {
    if (!claimIds.has(m[1])) errors.push(`ClaimCard uses unknown claimId "${m[1]}" — use one of: ${[...claimIds].join(", ")}`);
  }
  for (const m of text.matchAll(/EvidenceCard\(\s*"([^"]+)"/g)) {
    if (!evIds.has(m[1])) errors.push(`EvidenceCard uses unknown evidenceId "${m[1]}" — use one of: ${[...evIds].join(", ")}`);
  }
  // The TV's SCAM_CONFIRMED screen must carry the HANG UP NOW headline.
  if (role === "tv" && c.status === "SCAM_CONFIRMED" && !/HANG UP NOW/i.test(text)) {
    errors.push('TV SCAM_CONFIRMED screen must include BigMessage title "HANG UP NOW"');
  }
  // Role-specific safety lint.
  for (const hit of unsafePhrases(text)) errors.push(`unsafe wording (${hit}) — Hearth never tells anyone to pay or buy gift cards`);
  if (role === "frame") {
    const cards = [...text.matchAll(/FrameCard\(([^)]*)\)/g)];
    if (cards.length === 0) errors.push("frame screen must contain exactly one FrameCard");
    else {
      const strings = [...cards[0][1].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      const words = strings.join(" ").replace(/\{\{[^}]+\}\}/g, "X").split(/\s+/).filter(Boolean).length;
      if (words > 15) errors.push(`FrameCard has ${words} words — the hard limit is 15`);
      if (/\bActionButton\b/.test(text)) errors.push("the photo frame has no input: no buttons allowed");
    }
  }
  // Non-frame roles must not use FrameCard.
  if (role !== "frame" && /\bFrameCard\s*\(/.test(text)) errors.push("FrameCard is only allowed on the frame role");
  return { ok: errors.length === 0, errors, rootType };
}

// ---------------------------------------------------------------------------
// LLM streaming
// ---------------------------------------------------------------------------
interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

async function streamChat(
  messages: ChatMessage[],
  onDelta: (delta: string) => void,
  signal: AbortSignal,
): Promise<{ text: string; finish: string }> {
  // Each attempt gets its own timeout so a stalled upstream can never leave a role without a
  // screen: the caller aborts via `signal`, the timeout aborts via `inner` and throws a normal
  // Error (which the generator retries, then falls back to the hand-authored `.oui`).
  const timeoutMs = Math.max(1000, config.llm.timeoutMs);
  const inner = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => inner.abort();
  if (signal.aborted) inner.abort();
  else signal.addEventListener("abort", onOuterAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    inner.abort();
  }, timeoutMs);
  timer.unref?.();
  try {
    return await streamChatAttempt(messages, onDelta, inner.signal);
  } catch (err) {
    if (timedOut) throw new Error(`LLM timeout after ${timeoutMs}ms`);
    throw err;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onOuterAbort);
  }
}

async function streamChatAttempt(
  messages: ChatMessage[],
  onDelta: (delta: string) => void,
  signal: AbortSignal,
): Promise<{ text: string; finish: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.llm.apiKey) headers.Authorization = `Bearer ${config.llm.apiKey}`;
  const res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model: config.llm.model, messages, temperature: 0.2, stream: true }),
    signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`LLM HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  const ctype = res.headers.get("content-type") ?? "";
  if (!res.body || !ctype.includes("text/event-stream")) {
    // Some gateways ignore stream:true and return one JSON body.
    const json = (await res.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
    const text = json.choices?.[0]?.message?.content ?? "";
    onDelta(text);
    return { text, finish: json.choices?.[0]?.finish_reason ?? "stop" };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let text = "";
  let finish = "stop";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const json = JSON.parse(data) as { choices?: { delta?: { content?: string | null }; message?: { content?: string | null }; finish_reason?: string | null }[]; error?: { message?: string } };
        if (json.error) throw new Error(json.error.message ?? "LLM stream error");
        const choice = json.choices?.[0];
        const delta = choice?.delta?.content ?? choice?.message?.content ?? "";
        if (delta) {
          text += delta;
          onDelta(delta);
        }
        if (choice?.finish_reason) finish = choice.finish_reason;
      } catch (err) {
        if ((err as Error).message?.startsWith("LLM")) throw err;
        // ignore keep-alive comments / malformed partial lines
      }
    }
  }
  return { text, finish };
}

function stripFences(text: string): string {
  let t = text.trim();
  const fence = t.match(/^```(?:openui|oui|openui-lang|txt|text)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (fence) t = fence[1].trim();
  // If the model added prose before the program, start at the first `root =`.
  const rootIdx = t.search(/^\s*root\s*=/m);
  if (rootIdx > 0) t = t.slice(rootIdx).trim();
  return t;
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------
type UiEvent = { type: "stream"; role: GenRole; delta: string; done: boolean; reset?: boolean } | { type: "set"; role: GenRole; doc: Case["ui"][RoleId]; reason: string; idle?: boolean };

export class UiGenerator extends EventEmitter {
  private timers = new Map<GenRole, NodeJS.Timeout>();
  private inflight = new Map<GenRole, AbortController>();
  private latest = new Map<GenRole, number>();
  private signature = "";
  private lastCaseId: string | null = null;
  private firstGenerationDone = false;

  constructor() {
    super();
    store.on("changed", (ev: { actor: string; event: string; prevStatus?: Verdict }) => this.onStoreChanged(ev.event, ev.prevStatus));
    store.on("cleared", () => this.onCleared());
  }

  private triggerSignature(c: Case): string {
    // Claims added by the supplementary LLM pass don't trigger a re-render on their own: they are
    // included in the next screen's case summary, but re-rendering all six devices every time the
    // LLM adds a claim would keep cancelling in-flight screens (and delay the ones on screen).
    return JSON.stringify([
      c.id,
      c.status,
      c.rulesFired.map((r) => r.rule),
      c.claims.filter((cl) => cl.source !== "llm").map((cl) => [cl.id, cl.status]),
      c.familyActions.map((a) => a.type),
    ]);
  }

  private onCleared() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const c of this.inflight.values()) c.abort();
    this.inflight.clear();
    this.signature = "";
    this.lastCaseId = null;
    this.firstGenerationDone = false;
    for (const role of GEN_ROLES) {
      this.latest.set(role, (this.latest.get(role) ?? 0) + 1);
      const doc = { oui: "", version: 0, generatedAt: Date.now(), model: "idle", fallback: false };
      this.emit("event", { type: "set", role, doc, reason: "idle", idle: true } satisfies UiEvent);
    }
  }

  private onStoreChanged(ev: string, prevStatus?: Verdict) {
    const c = store.case;
    if (!c) return;
    const sig = this.triggerSignature(c);
    const isNewCase = this.lastCaseId !== c.id;
    if (sig === this.signature && !isNewCase) return;
    this.signature = sig;
    this.lastCaseId = c.id;
    let reason = "case updated";
    if (isNewCase) reason = "case started";
    else if (prevStatus && prevStatus !== c.status) reason = `verdict ${prevStatus} → ${c.status}`;
    else if (ev === "family_action") reason = "family action";
    else if (ev === "claim_added") reason = "new claim";
    else reason = `claim updated (${ev})`;

    // A brand-new case renders its first screens immediately; later changes are debounced.
    const immediate = isNewCase;
    if (isNewCase) this.firstGenerationDone = true;
    for (const role of GEN_ROLES) this.schedule(role, reason, immediate ? 0 : 1500);
  }

  /** Force immediate regeneration of every role (console "Regenerate" button). */
  regenerateAll(reason = "manual regenerate") {
    for (const role of GEN_ROLES) this.schedule(role, reason, 0);
  }

  schedule(role: GenRole, reason: string, delayMs = 1500) {
    const existing = this.timers.get(role);
    if (existing) clearTimeout(existing);
    const t = setTimeout(() => {
      this.timers.delete(role);
      void this.generate(role, reason);
    }, delayMs);
    this.timers.set(role, t);
  }

  private emitEvent(ev: UiEvent) {
    this.emit("event", ev);
  }

  private async generate(role: GenRole, reason: string): Promise<void> {
    const c = store.case;
    if (!c) return;
    const caseId = c.id;
    const seq = (this.latest.get(role) ?? 0) + 1;
    this.latest.set(role, seq);
    const prevAbort = this.inflight.get(role);
    if (prevAbort) prevAbort.abort();
    const ctrl = new AbortController();
    this.inflight.set(role, ctrl);
    const status = c.status;
    const fallbackRaw = fallbackOuiRaw(role, status);
    const t0 = Date.now();
    // A screen generated for a verdict that is no longer current is stale: drop it and let the
    // regeneration scheduled by the status change produce the right one.
    const isCurrent = () => this.latest.get(role) === seq && store.case?.id === caseId && store.case?.status === status;

    const applyFallback = (why: string, detail?: string) => {
      if (!isCurrent()) return;
      const prev = store.case?.ui[role];
      const nextVersion = (prev?.fallback && prev.oui === fallbackRaw ? prev.version : (prev?.version ?? 0) + 1);
      const doc = {
        oui: fallbackRaw,
        version: nextVersion,
        generatedAt: Date.now(),
        model: "fallback",
        fallback: true,
        streaming: false,
        error: detail ? `${why}: ${detail}`.slice(0, 500) : why,
      };
      store.setUi(role, doc);
      store.log("ui", "ui_generated", { role, model: "fallback", fallback: true, status, reason: why, ms: Date.now() - t0 });
      this.emitEvent({ type: "set", role, doc, reason });
      this.emit("generated", { role, fallback: true, reason: why, status });
    };

    if (!config.llm.configured) {
      applyFallback("LLM not configured — hand-authored fallback screen", `${config.llm.baseUrl ? "LLM_MODEL missing" : "LLM_BASE_URL missing"}`);
      return;
    }

    let messages = buildMessages(role, c, reason);
    if (config.logLlmPrompts) {
      try {
        mkdirSync(join(paths.data, "llm-prompts"), { recursive: true });
        writeFileSync(join(paths.data, "llm-prompts", `${Date.now()}-${role}.json`), JSON.stringify(messages, null, 2));
      } catch {
        // best-effort logging only
      }
    }

    let lastErrors: string[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      let streamed = "";
      try {
        this.emitEvent({ type: "stream", role, delta: "", done: false, reset: true });
        const { text } = await streamChat(
          messages,
          (delta) => {
            if (!isCurrent()) return;
            streamed += delta;
            this.emitEvent({ type: "stream", role, delta, done: false });
          },
          ctrl.signal,
        );
        if (!isCurrent()) return;
        const cleaned = stripFences(text);
        this.emitEvent({ type: "stream", role, delta: "", done: true });
        const v = validateOui(role, cleaned, c);
        if (v.ok) {
          const prev = store.case?.ui[role];
          const doc = {
            oui: cleaned,
            version: (prev?.version ?? 0) + 1,
            generatedAt: Date.now(),
            model: config.llm.model,
            fallback: false,
            streaming: false,
            error: undefined,
          };
          if (!isCurrent()) return;
          store.setUi(role, doc);
          store.log("ui", "ui_generated", { role, model: config.llm.model, fallback: false, status, reason, attempt, ms: Date.now() - t0 });
          this.emitEvent({ type: "set", role, doc, reason });
          this.emit("generated", { role, fallback: false, attempt, status });
          return;
        }
        lastErrors = v.errors;
        store.log("ui", "ui_invalid", { role, attempt, errors: v.errors.slice(0, 8) });
        if (attempt === 1) {
          // Retry once with the validation errors appended.
          messages = [
            ...messages,
            { role: "assistant", content: cleaned || streamed },
            {
              role: "user",
              content: `That program failed validation:\n- ${v.errors.slice(0, 10).join("\n- ")}\n\nFix every error and output ONLY the corrected complete OpenUI Lang program.`,
            },
          ];
          continue;
        }
      } catch (err) {
        if ((err as Error).name === "AbortError" || ctrl.signal.aborted || !isCurrent()) return;
        lastErrors = [(err as Error).message];
        store.log("ui", "ui_error", { role, attempt, error: (err as Error).message.slice(0, 300) });
        if (attempt === 1) {
          messages = [
            ...messages,
            { role: "user", content: `The previous attempt failed (${(err as Error).message}). Output ONLY the complete OpenUI Lang program for the same screen.` },
          ];
          continue;
        }
      }
    }
    this.emitEvent({ type: "stream", role, delta: "", done: true });
    applyFallback("LLM output failed validation — hand-authored fallback screen", lastErrors.slice(0, 3).join("; "));
  }
}

export const uiGenerator = new UiGenerator();
