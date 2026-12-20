import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, paths } from "../config";
import { store } from "./caseStore";
import { canPerform, type ActionType } from "./permissions";
import { DEVICE_LABELS, DEVICE_ROLES, devices } from "./devices";
import { fixtureWalletReset, monid } from "../monid/client";
import { monidEngine } from "../monid/engine";
import { NEEDS, needsForCase, type NeedId } from "../monid/needs";
import { cachePruneKeepingBackground } from "../monid/cache";
import { detectRedFlags } from "../engine/rules";
import { detectScenario, extractClaimsDeterministic, extractClaimsWithLlm, mergeClaims } from "../engine/claims";
import { sttService } from "../audio/stt";
import { ensureLine, ensureScamAudio } from "../audio/tts";
import { frameState, renderFrame } from "../frame/render";
import { uhaleStatus, uploadFrameToUhale } from "../frame/uhale";
import { notifyPush, pushStatus, subscribePush, unsubscribePush } from "../push/webpush";
import { readWeather, runScamWeather } from "../scheduler/scamWeather";
import type { Case, Claim, FamilyActionType, RoleId, Verdict, VoiceNote } from "../types";

/**
 * The hub's action processor (BUILD_SPEC §7.4, §10, §11, §13). Every action is checked against the
 * role permissions here, on the server; the client is never trusted.
 * Emits: "notify" | "play" | "dial" | "listener" | "console" | "weather" | "frame".
 */

export interface ActionResult {
  ok: boolean;
  reason?: string;
  caseId?: string;
  [k: string]: unknown;
}

export interface ProcessorNotification {
  title: string;
  body: string;
  kind: string;
  t: number;
}

export interface ProcessorPlay {
  target: "tv" | "console";
  url: string;
  caption?: string;
  noteId?: string;
  from?: string;
  kind: "voicenote" | "tts" | "scam";
}

const HOUSEHOLD_SLUG = "martha-home";

function extForMime(mime: string): string {
  const m = (mime || "").toLowerCase();
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("ogg") || m.includes("opus")) return "ogg";
  if (m.includes("wav")) return "wav";
  return "webm";
}

export class ActionProcessor extends EventEmitter {
  armed = true;
  lastChunk: { buf: Buffer; mime: string; t: number } | null = null;
  lastTvKeepalive: number | null = null;
  lastListenerActivity: number | null = null;

  constructor() {
    super();
    // Every case mutation funnels through here: rule notifications and verdict changes (including
    // the HOLD → SCAM_CONFIRMED escalation, evidence arriving, or an LLM-added claim) are handled
    // in one place, never missed by a code path that forgot to call afterStateChange.
    store.on(
      "changed",
      (ev: { actor?: string; event?: string; prevStatus?: Verdict; prevRules?: string[]; data?: unknown }) => {
        const type = (ev.data as { type?: string } | undefined)?.type;
        const cause = ev.event === "family_action" && type ? type : (ev.event ?? "changed");
        this.afterStateChange(ev.prevStatus ?? "LISTENING", ev.prevRules ?? [], cause);
      },
    );
  }

  private autoHits: Partial<Record<"payment" | "authority" | "urgency", number>> = {};
  private autoWindow: { t: number; text: string }[] = [];
  private attempted = new Map<string, Set<string>>();
  private sttStarted = new Set<string>();
  private llmBuffer = 0;
  private llmTimer: NodeJS.Timeout | null = null;
  private llmRunning = false;

  // ------------------------------------------------------------------ case lifecycle
  startCase(role: RoleId | "listener", via: string, scenario?: Case["scenario"]): ActionResult {
    const existing = store.case;
    if (existing && existing.status !== "CLOSED") {
      return { ok: false, reason: "case already active", caseId: existing.id };
    }
    const sc: Case["scenario"] = scenario === "irs" || scenario === "grandson" || scenario === "generic" ? scenario : "generic";
    const c = store.createCase(sc, role === "listener" ? "listener" : role);
    void HOUSEHOLD_SLUG;
    this.attempted.set(c.id, new Set());
    this.autoHits = {};
    this.autoWindow = [];
    store.log(role === "listener" ? "listener" : role, "case_via", { via, scenario: sc });
    void this.captureWalletStart(c.id);
    this.emit("console", { event: "case_started", data: { caseId: c.id, scenario: sc, via } });
    // Investigation starts as soon as the first claims are extracted from the transcript (see
    // handleCaption / runLlmClaims). Starting it at t=0 would gather "evidence" before the caller
    // has said anything, which would skip the HOLD stage of the story.
    return { ok: true, caseId: c.id };
  }

  private async captureWalletStart(caseId: string) {
    const bal = await monid.walletBalance();
    if (bal === null || store.case?.id !== caseId) return;
    store.mutate("monid", "noop", (cc) => {
      cc.monid.walletStart = bal;
      cc.monid.walletNow = bal;
    });
  }

  async refreshWallet(): Promise<number | null> {
    const bal = await monid.walletBalance();
    if (bal !== null && store.case) {
      store.mutate("monid", "noop", (cc) => {
        if (cc.monid.walletStart === undefined) cc.monid.walletStart = bal;
        cc.monid.walletNow = bal;
      });
    }
    return bal;
  }

  walletSnapshot(): { balance: number | null; simulated: boolean; source: string; live: boolean } {
    const live = monid.live;
    let balance: number | null = null;
    if (!live) {
      try {
        const c = store.case;
        balance = c?.monid.walletNow ?? null;
      } catch {
        balance = null;
      }
    }
    return { balance, simulated: !live, source: live ? "Monid wallet (live)" : "Simulated wallet — fixture mode (not real credit)", live };
  }

  queueInvestigation(c: Case): NeedId[] {
    const set = this.attempted.get(c.id) ?? new Set<string>();
    this.attempted.set(c.id, set);
    const needs = needsForCase(c).filter((n) => NEEDS[n] && !set.has(n));
    if (needs.length === 0) return [];
    for (const n of needs) set.add(n);
    void monidEngine.investigate(c.id, needs);
    return needs;
  }

  // ------------------------------------------------------------------ permissions + dispatch
  async applyAction(role: RoleId, rawType: ActionType, params: Record<string, unknown> = {}): Promise<ActionResult> {
    if (!rawType.startsWith("demo:") && !canPerform(role, rawType)) {
      this.reject(role, rawType, `role ${role} is not allowed to perform ${rawType}`);
      return { ok: false, reason: "forbidden" };
    }
    if (rawType.startsWith("demo:")) {
      if (role !== "console") {
        this.reject(role, rawType, "demo actions are console-only");
        return { ok: false, reason: "forbidden" };
      }
      return this.handleDemo(rawType, params);
    }
    switch (rawType) {
      case "start_case": {
        const sc = role === "console" && typeof params.scenario === "string" ? (params.scenario as Case["scenario"]) : undefined;
        return this.startCase(role, "button", sc);
      }
      case "balance_checked": {
        const c = store.case;
        if (!c || c.status === "CLOSED") return { ok: false, reason: "no active case" };
        const amount = typeof params.amount === "number" ? params.amount : Number(params.amount);
        if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) {
          this.reject(role, rawType, `invalid amount: ${String(params.amount)}`);
          return { ok: false, reason: "invalid amount" };
        }
        return this.familyAction(role, "balance_checked", { amount });
      }
      case "verdict_scam":
      case "verdict_legit":
      case "confirm_real_irs":
      case "checkin_safe": {
        const c = store.case;
        if (!c || c.status === "CLOSED") return { ok: false, reason: "no active case" };
        return this.familyAction(role, rawType as FamilyActionType);
      }
      case "call_mom": {
        if (store.case && store.case.status !== "CLOSED") this.familyAction(role, "call_mom");
        this.emit("dial", { phone: config.household.phoneMom, by: role });
        return { ok: true };
      }
      case "voice_note": {
        // The recorder opens on Rohan's phone; the audio itself arrives over `voicenote:upload`.
        if (role !== "rohan") return { ok: false, reason: "forbidden" };
        if (store.case) store.log(role, "voice_note_requested", {});
        return { ok: true };
      }
      case "approve_monid": {
        const c = store.case;
        if (!c || c.status === "CLOSED") return { ok: false, reason: "no active case" };
        const runPlanId = String(params.runPlanId ?? "") as NeedId;
        if (!(runPlanId in NEEDS) || NEEDS[runPlanId]?.producesEvidence === false) {
          this.reject(role, rawType, `unknown run plan: ${runPlanId}`);
          return { ok: false, reason: "unknown run plan" };
        }
        if (c.evidence.some((e) => e.needId === runPlanId)) return { ok: false, reason: "already have that evidence" };
        const res = this.familyAction(role, "approve_monid", { runPlanId });
        this.attempted.get(c.id)?.add(runPlanId);
        void monidEngine.investigate(c.id, [runPlanId]);
        return res;
      }
      case "end_call_confirmed": {
        const c = store.case;
        if (!c) return { ok: false, reason: "no active case" };
        if (c.status === "CLOSED") return { ok: true, caseId: c.id };
        return this.familyAction(role, "end_call_confirmed");
      }
      default:
        return { ok: false, reason: `unsupported action ${rawType}` };
    }
  }

  private reject(actor: string, type: string, reason: string) {
    if (store.case) store.log(actor, "action_rejected", { type, reason });
    this.emit("console", { event: "action_rejected", data: { actor, type, reason, t: Date.now() } });
  }

  // ------------------------------------------------------------------ family actions
  private familyAction(role: RoleId, type: FamilyActionType, data?: unknown): ActionResult {
    const c = store.case;
    if (!c) return { ok: false, reason: "no active case" };
    const now = Date.now();
    if (type === "end_call_confirmed") {
      store.mutate(
        role,
        "family_action",
        (cc) => {
          cc.familyActions.push({ id: `fa_${now}`, by: role, type, data, t: now });
          cc.endedAt = cc.endedAt ?? now;
        },
        { type, by: role, ...(data !== undefined ? { data } : {}) },
      );
    } else {
      store.mutate(
        role,
        "family_action",
        (cc) => {
          cc.familyActions.push({ id: `fa_${now}`, by: role, type, data, t: now });
        },
        { type, by: role, ...(data !== undefined ? { data } : {}) },
      );
    }
    const after = store.case;
    if (type === "end_call_confirmed" && after) {
      const caseId = after.id;
      setTimeout(() => void this.finalizeClosed(caseId), 250).unref?.();
    }
    return { ok: true, caseId: after?.id };
  }

  private afterStateChange(prevStatus: Verdict, prevRules: string[], cause: string) {
    const c = store.case;
    if (!c) return;
    const newRules = c.rulesFired.map((r) => r.rule).filter((r) => !prevRules.includes(r));
    if (newRules.includes("R3")) {
      store.log("rules", "notify_family", { reason: "R3 secrecy demand" });
      this.alert("⚠ Caller said not to tell anyone", "That's a scam tactic. Your family has been notified and is checking.", "secrecy");
    }
    if (prevStatus !== c.status) {
      if (c.status === "HOLD") {
        this.alert("🔥 Pause. Don't pay anything.", "Family is checking. Real agencies never ask for gift cards.", "hold");
        this.speakOnTv("Don't pay anything, Martha. Real agencies never ask for gift cards.");
      } else if (c.status === "SCAM_CONFIRMED") {
        this.alert("⛔ Hang up now", "This is a scam. Your family checked.", "scam");
        this.speakOnTv("Martha, hang up now. This is a scam.");
      } else if (c.status === "SAFE_LEGIT") {
        this.alert("Call the real IRS yourself", "Family confirmed through 800-829-1040. Hearth never tells you to pay.", "safe");
        this.speakOnTv("Call the IRS yourself at 800-829-1040.");
      }
    }
    const decisive = ["HOLD", "SCAM_CONFIRMED", "SAFE_LEGIT"].includes(c.status);
    if (decisive || cause === "end_call_confirmed") this.maybeRunStt(c.id, cause === "end_call_confirmed");
  }

  private alert(title: string, body: string, kind: string) {
    const n: ProcessorNotification = { title, body, kind, t: Date.now() };
    this.emit("notify", n);
    void notifyPush(title, body, { kind }).catch(() => {});
  }

  private speakOnTv(text: string) {
    const caseId = store.case?.id;
    void ensureLine(text)
      .then((asset) => {
        if (!caseId || store.case?.id !== caseId) return;
        store.log("audio", "tv_line", { text, engine: asset.engine, fixture: asset.fixture });
        this.emit("play", { target: "tv", url: asset.url, caption: text, kind: "tts" } satisfies ProcessorPlay);
      })
      .catch((err) => {
        this.emit("console", { event: "tts_failed", data: { text, error: (err as Error).message } });
      });
  }

  // ------------------------------------------------------------------ listener captions
  handleCaption(rawText: unknown, final: unknown) {
    const clean = String(rawText ?? "")
      .replace(/\s+/g, " ")
      .slice(0, 2000)
      .trim();
    if (!clean) return;
    this.lastListenerActivity = Date.now();
    const isFinal = Boolean(final);

    if (!isFinal) {
      const c = store.case;
      if (!c || c.status === "CLOSED") return;
      store.mutate("listener", "noop", (cc) => {
        cc.transcript.live = clean;
      });
      return;
    }

    // Auto-start from the listener: money + authority + urgency within 20 seconds (P1).
    const active = store.case && store.case.status !== "CLOSED" ? store.case : null;
    if (!active && this.armed) {
      const now = Date.now();
      this.autoWindow.push({ t: now, text: clean });
      this.autoWindow = this.autoWindow.filter((w) => now - w.t <= 20_000);
      const joined = this.autoWindow.map((w) => w.text).join(" ");
      const kinds = new Set(detectRedFlags(joined).map((f) => f.kind));
      for (const k of ["payment", "authority", "urgency"] as const) if (kinds.has(k)) this.autoHits[k] = now;
      const fresh = (k: "payment" | "authority" | "urgency") => this.autoHits[k] !== undefined && now - (this.autoHits[k] as number) <= 20_000;
      if (fresh("payment") && fresh("authority") && fresh("urgency")) {
        const sc = detectScenario(joined);
        const started = this.startCase("listener", "auto-listener", sc);
        // Logged on the newly created case (there was no active case to log to a moment ago).
        if (started.ok) store.log("listener", "auto_start_rule", { payment: true, authority: true, urgency: true, scenario: sc });
      }
    }

    const c = store.case;
    if (!c || c.status === "CLOSED") return;
    const now = Date.now();
    const newFlags = detectRedFlags(clean).filter((f) => !c.redFlags.some((x) => x.phrase.toLowerCase() === f.phrase.toLowerCase()));
    const proposed = extractClaimsDeterministic(clean, c.scenario !== "generic" ? c.scenario : undefined);
    const recentText = `${c.transcript.segments.slice(-4).map((s) => s.text).join(" ")} ${clean}`;
    const scenario = detectScenario(recentText);
    let added: Claim[] = [];
    let closedReject = false;
    store.mutate(
      "listener",
      "caption",
      (cc) => {
        if (cc.status === "CLOSED") {
          closedReject = true;
          return;
        }
        const last = cc.transcript.segments[cc.transcript.segments.length - 1];
        if (!last || last.text !== clean || last.source !== "webspeech") cc.transcript.segments.push({ t: now, text: clean, source: "webspeech" });
        cc.transcript.live = "";
        if (scenario !== "generic" && cc.scenario === "generic") cc.scenario = scenario;
        for (const f of newFlags) cc.redFlags.push({ phrase: f.phrase, kind: f.kind, t: now });
        added = mergeClaims(cc.claims, proposed, cc.scenario);
        cc.claims.push(...added);
      },
      { text: clean, final: true },
    );
    if (closedReject) return;
    for (const f of newFlags) store.log("rules", "redflag", { phrase: f.phrase, kind: f.kind });
    for (const cl of added) store.log("rules", "claim_added", { id: cl.id, kind: cl.kind, text: cl.text, verifier: cl.verifier });
    const after = store.case;
    if (!after || after.id !== c.id) return;
    if (newFlags.length || added.length) {
      // A red flag or claim can fire a rule (R1/R2/R3) without a status change; log + notify.
      store.log("rules", "caption_processed", { flags: newFlags.length, claims: added.length });
    }
    if (added.length > 0) this.queueInvestigation(after);
    this.scheduleLlmClaims();
  }

  private scheduleLlmClaims() {
    if (!config.llm.configured) return;
    const c = store.case;
    if (!c) return;
    this.llmBuffer += 1;
    if (this.llmTimer) return;
    // Runs every 8 seconds of new transcript (BUILD_SPEC §10.3), never more often.
    this.llmTimer = setTimeout(() => {
      this.llmTimer = null;
      if (this.llmBuffer === 0) return;
      this.llmBuffer = 0;
      void this.runLlmClaims();
    }, 8000);
    this.llmTimer.unref?.();
  }

  async runLlmClaims(endOfCall = false): Promise<void> {
    if (!config.llm.configured || this.llmRunning) return;
    const c = store.case;
    if (!c) return;
    this.llmRunning = true;
    try {
      const transcript = c.transcript.segments.map((s) => s.text).join(" ");
      if (transcript.trim().length < 8) return;
      const proposed = await extractClaimsWithLlm(transcript);
      if (!proposed || store.case?.id !== c.id) return;
      const cc = store.case;
      const added = mergeClaims(cc.claims, proposed, cc.scenario);
      for (const cl of added) cl.source = "llm";
      if (added.length === 0) return;
      store.mutate(
        "llm",
        "noop",
        (cur) => {
          cur.claims.push(...added);
        },
      );
      for (const cl of added) store.log("llm", "claim_added", { id: cl.id, kind: cl.kind, text: cl.text, verifier: cl.verifier, source: "llm" });
      store.log("llm", "claims_extracted", { added: added.length, endOfCall });
      const cur = store.case;
      if (cur) this.queueInvestigation(cur);
      store.scheduleBroadcast();
    } catch (err) {
      store.log("llm", "claims_extraction_failed", { error: (err as Error).message.slice(0, 200) });
    } finally {
      this.llmRunning = false;
    }
  }

  // ------------------------------------------------------------------ STT coordination
  private maybeRunStt(caseId: string, force: boolean) {
    const c = store.case;
    if (!c || c.id !== caseId) return;
    if (sttService.chunkCount === 0) return;
    if (!config.monid.live) {
      // Fixture mode: replay the synthetic STT fixture at most once per case, and only when the
      // spoken words actually match the demo script (never rewrite unrelated speech with fixture text).
      if (this.sttStarted.has(caseId)) return;
      const text = c.transcript.segments.map((s) => s.text).join(" ").toLowerCase();
      const hits = ["irs", "gift card", "arrest", "4,800", "officer", "discuss", "owe"].filter((k) => text.includes(k)).length;
      if (hits < 2) {
        this.sttStarted.add(caseId);
        store.mutate("monid", "monid_skipped", () => {}, { needId: "stt", reason: "fixture STT replay skipped — spoken words do not match the synthetic fixture" });
        return;
      }
      if (!force && !["HOLD", "SCAM_CONFIRMED", "SAFE_LEGIT"].includes(c.status)) return;
      this.sttStarted.add(caseId);
      void sttService.transcribeLatest().then((ok) => {
        if (!ok) this.sttStarted.delete(caseId);
        void this.refreshWallet();
      });
      return;
    }
    // Live: chunk uploads already trigger STT every third chunk; force a final pass when asked.
    if (force) void sttService.transcribeLatest().then(() => this.refreshWallet());
  }

  async handleChunk(buf: Buffer, mime: string) {
    if (!buf || buf.length === 0) return;
    this.lastListenerActivity = Date.now();
    this.lastChunk = { buf, mime: mime || "audio/webm", t: Date.now() };
    await sttService.onChunk(buf, mime || "audio/webm");
  }

  // ------------------------------------------------------------------ voice notes
  handleVoiceNote(buf: Buffer, meta: { mime?: string; caption?: string; durationMs?: number } | undefined, role: RoleId | null): ActionResult & { note?: VoiceNote } {
    if (role !== "rohan") return { ok: false, reason: "forbidden" };
    const c = store.case;
    if (!c || c.status === "CLOSED") return { ok: false, reason: "no active case" };
    if (!buf || buf.length === 0) return { ok: false, reason: "empty audio" };
    if (buf.length > 12 * 1024 * 1024) return { ok: false, reason: "audio too large (max 12 MB)" };
    const mime = meta?.mime || "audio/webm";
    const id = `vn_${Date.now()}`;
    mkdirSync(paths.notes, { recursive: true });
    const file = `${id}.${extForMime(mime)}`;
    writeFileSync(join(paths.notes, file), buf);
    const url = `/audio/notes/${file}`;
    const caption = String(meta?.caption ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180) || "Voice note from Rohan";
    const t = Date.now();
    const note: VoiceNote = { id, from: config.household.family.rohan, url, caption, playedOn: [], t };
    store.mutate(
      role,
      "family_action",
      (cc) => {
        cc.voiceNotes.push(note);
        cc.familyActions.push({ id: `fa_${id}`, by: role, type: "voice_note", data: { noteId: id, caption, durationMs: meta?.durationMs }, t });
      },
      { type: "voice_note", by: role, caption, durationMs: meta?.durationMs, bytes: buf.length },
    );
    this.emit("play", { target: "tv", url, caption, noteId: id, from: note.from, kind: "voicenote" } satisfies ProcessorPlay);
    return { ok: true, note, caseId: c.id };
  }

  markVoiceNotePlayed(noteId: string) {
    const c = store.case;
    if (!c || !noteId) return;
    const note = c.voiceNotes.find((n) => n.id === noteId);
    if (!note || note.playedOn.includes("tv")) return;
    store.mutate("tv", "voice_note_played", (cc) => {
      const n = cc.voiceNotes.find((x) => x.id === noteId);
      if (n && !n.playedOn.includes("tv")) n.playedOn.push("tv");
    }, { noteId, on: "tv" });
  }

  // ------------------------------------------------------------------ demo mode
  private async handleDemo(action: ActionType, params: Record<string, unknown>): Promise<ActionResult> {
    switch (action) {
      case "demo:reset": {
        return this.resetDemo();
      }
      case "demo:arm":
      case "demo:disarm": {
        this.armed = action === "demo:arm";
        this.emit("listener", { armed: this.armed });
        if (store.case) store.log("console", "listener_armed_changed", { armed: this.armed });
        return { ok: true, armed: this.armed };
      }
      case "demo:start_case": {
        const sc = params.scenario === "grandson" || params.scenario === "generic" || params.scenario === "irs" ? (params.scenario as Case["scenario"]) : "irs";
        return this.startCase("console", "demo", sc);
      }
      case "demo:investigate": {
        const c = store.case;
        if (!c) return { ok: false, reason: "no active case" };
        const queued = this.queueInvestigation(c);
        return { ok: true, queued };
      }
      case "demo:scam_weather": {
        return this.triggerScamWeather();
      }
      case "demo:render_frame": {
        return this.triggerRenderFrame();
      }
      case "demo:play_scam_audio": {
        try {
          const asset = await ensureScamAudio();
          this.emit("play", { target: "console", url: asset.url, caption: "Scam voice script — AI voice, simulated", kind: "scam" } satisfies ProcessorPlay);
          return { ok: true, asset: { url: asset.url, engine: asset.engine, fixture: asset.fixture, cached: asset.cached } };
        } catch (err) {
          return { ok: false, reason: (err as Error).message };
        }
      }
      default:
        return { ok: false, reason: `unknown demo action ${action}` };
    }
  }

  resetDemo(): ActionResult {
    store.reset("console");
    sttService.reset();
    monidEngine.resetForDemo();
    if (!config.monid.live) fixtureWalletReset();
    cachePruneKeepingBackground();
    this.attempted.clear();
    this.sttStarted.clear();
    this.autoHits = {};
    this.autoWindow = [];
    this.armed = true;
    this.llmBuffer = 0;
    if (this.llmTimer) {
      clearTimeout(this.llmTimer);
      this.llmTimer = null;
    }
    this.emit("listener", { armed: true });
    this.emit("console", { event: "demo_reset", data: { armed: true } });
    return { ok: true, armed: true };
  }

  async triggerScamWeather(): Promise<ActionResult> {
    const res = await runScamWeather();
    if (!res.ok || !res.weather) {
      this.emit("console", { event: "scam_weather_failed", data: { error: res.error } });
      return { ok: false, reason: res.error ?? "scam weather failed" };
    }
    const frame = await renderFrame({ weather: true });
    let uhale: Awaited<ReturnType<typeof uploadFrameToUhale>> | null = null;
    if (frame.ok && config.uhale.uploadUrl) uhale = await uploadFrameToUhale(frame.pngPath);
    const payload = { weather: res.weather, oui: res.oui, frame, uhale, run: res.run };
    this.emit("weather", payload);
    this.emit("frame", { ok: frame.ok, frame, uhale, status: uhaleStatus(), state: frameState() });
    return { ok: true, ...payload };
  }

  async triggerRenderFrame(): Promise<ActionResult> {
    const c = store.case;
    let frame;
    if (c) {
      frame = await renderFrame({ caseId: c.id });
    } else {
      const w = readWeather();
      if (!w) return { ok: false, reason: "no active case and no scam-weather card yet" };
      frame = await renderFrame({ weather: true });
    }
    if (frame.ok && c && store.case?.id === c.id) {
      store.log("frame", "frame_rendered", { bytes: frame.bytes, width: config.frame.width, height: config.frame.height });
    }
    let uhale: Awaited<ReturnType<typeof uploadFrameToUhale>> | null = null;
    if (frame.ok && config.uhale.uploadUrl) uhale = await uploadFrameToUhale(frame.pngPath);
    const payload = { ok: frame.ok, frame, uhale, status: uhaleStatus(), state: frameState() };
    this.emit("frame", payload);
    return payload;
  }

  // ------------------------------------------------------------------ closed-case finalization
  private async finalizeClosed(caseId: string) {
    const c = store.case;
    if (!c || c.id !== caseId) return;
    try {
      await this.runLlmClaims(true);
    } catch {
      // end-of-call claim extraction is best effort
    }
    if (config.llm.configured) {
      // one more LLM pass with the full transcript (throttled by the running guard)
      setTimeout(() => void this.runLlmClaims(true), 900).unref?.();
    }
    await this.refreshWallet();
    this.alert("✅ You're safe.", "You hung up. Nothing was paid.", "closed");
    store.log("system", "case_closed", { caseId });
    this.emit("console", { event: "case_closed", data: { caseId } });
    // Let the CLOSED screens render (fallback is immediate; LLM debounce is 1.5 s) before the frame shot.
    setTimeout(() => {
      void (async () => {
        const cc = store.case;
        if (!cc || cc.id !== caseId) return;
        const frame = await renderFrame({ caseId });
        if (frame.ok && store.case?.id === caseId) store.log("frame", "frame_rendered", { bytes: frame.bytes, width: config.frame.width, height: config.frame.height });
        let uhale: Awaited<ReturnType<typeof uploadFrameToUhale>> | null = null;
        if (frame.ok && config.uhale.uploadUrl) uhale = await uploadFrameToUhale(frame.pngPath);
        this.emit("frame", { ok: frame.ok, frame, uhale, status: uhaleStatus(), state: frameState() });
      })();
    }, 2300).unref?.();
  }

  // ------------------------------------------------------------------ push
  pushSubscribe(sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }, role?: string) {
    return subscribePush(sub, role);
  }

  pushUnsubscribe(endpoint: string) {
    return unsubscribePush(endpoint);
  }

  // ------------------------------------------------------------------ checklist
  async checks(): Promise<{ id: string; label: string; ok: boolean; detail: string }[]> {
    const out: { id: string; label: string; ok: boolean; detail: string }[] = [];
    for (const role of DEVICE_ROLES) {
      const online = devices.isOnline(role);
      out.push({ id: `device:${role}`, label: DEVICE_LABELS[role], ok: online, detail: online ? "online" : "not connected" });
    }
    const ps = pushStatus();
    out.push({ id: "push", label: "Watch push subscribed (gma-phone)", ok: ps.subscriptions > 0, detail: ps.subscriptions > 0 ? `${ps.subscriptions} subscription${ps.subscriptions === 1 ? "" : "s"}` : "no push subscription yet — open /gma and tap Enable watch alerts" });
    const pub = config.publicUrl;
    const tunnelOk = Boolean(pub && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(pub));
    out.push({ id: "tunnel", label: "Tunnel up (PUBLIC_URL)", ok: tunnelOk, detail: tunnelOk ? pub : "PUBLIC_URL not set — localhost only (phases needing HTTPS: mic on phones, push, Papa on 4G, webhooks)" });
    const webhookOk = Boolean(tunnelOk && config.monid.webhookSecret);
    out.push({
      id: "webhook",
      label: "Webhook registered",
      ok: webhookOk,
      detail: webhookOk ? `${pub}/webhooks/monid (secret set)` : !tunnelOk ? "needs a public URL" : "set MONID_WEBHOOK_SECRET and register PUBLIC_URL/webhooks/monid in Monid",
    });
    let wallet: number | null = null;
    try {
      wallet = await monid.walletBalance();
    } catch {
      wallet = null;
    }
    const walletOk = wallet !== null && wallet >= 5;
    out.push({
      id: "wallet",
      label: "Wallet ≥ $5",
      ok: walletOk,
      detail: wallet === null ? "balance unavailable" : `$${wallet.toFixed(2)}${monid.live ? " (live)" : " (simulated fixture wallet — not real credit)"}`,
    });
    out.push({ id: "llm", label: "LLM reachable", ok: config.llm.configured, detail: config.llm.configured ? `${config.llm.model} @ ${config.llm.baseUrl}` : "LLM not configured — hand-authored fallback screens are used (labelled on console)" });
    out.push({ id: "monid", label: "Monid mode", ok: monid.live ? walletOk : true, detail: monid.live ? "LIVE — runs spend real credit" : "FIXTURE — synthetic Monid data, receipts labelled fixture-not-billed" });
    return out;
  }
}

export const processor = new ActionProcessor();
