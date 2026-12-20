import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, paths } from "../config";
import {
  GEN_ROLES,
  type Case,
  type GenRole,
  type RoleId,
  type UiDoc,
  type Verdict,
} from "../types";
import { HOLD_MIN_MS, recomputeDerived } from "../engine/verdict";
import { CaseBudget } from "../monid/budget";

function emptyUi(): Record<RoleId, UiDoc> {
  const out = {} as Record<RoleId, UiDoc>;
  for (const r of [...GEN_ROLES, "console"] as RoleId[]) {
    out[r] = { oui: "", version: 0, generatedAt: 0, model: "none", fallback: false };
  }
  return out;
}

function nextCaseId(): string {
  const day = new Date().toISOString().slice(0, 10);
  const prefix = `case_${day}_`;
  let max = 0;
  try {
    if (existsSync(paths.cases)) {
      for (const f of readdirSync(paths.cases)) {
        if (f.startsWith(prefix)) {
          const n = Number(f.slice(prefix.length).replace(/\.json$/, ""));
          if (Number.isFinite(n)) max = Math.max(max, n);
        }
      }
    }
  } catch {
    // fresh
  }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

export class CaseStore extends EventEmitter {
  case: Case | null = null;
  budget: CaseBudget | null = null;
  private broadcastTimer: NodeJS.Timeout | null = null;
  private lastBroadcast = 0;
  private persistTimer: NodeJS.Timeout | null = null;
  private holdTimer: NodeJS.Timeout | null = null;

  createCase(scenario: Case["scenario"], actor: string, status: Verdict = "LISTENING"): Case {
    const now = Date.now();
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
    const c: Case = {
      id: nextCaseId(),
      household: "martha-home",
      status,
      startedAt: now,
      scenario,
      transcript: { live: "", segments: [] },
      redFlags: [],
      claims: [],
      evidence: [],
      familyActions: [],
      rulesFired: [],
      voiceNotes: [],
      monid: {
        budgetUsd: config.monid.caseBudgetUsd,
        reservedUsd: 0,
        spentUsd: 0,
        runs: [],
      },
      ui: emptyUi(),
      log: [],
      reasons: [],
      timeline: [],
      presence: [],
      reports: { FTC: { agency: "FTC", fields: [], url: "https://reportfraud.ftc.gov/" }, TIGTA: { agency: "TIGTA", fields: [], url: "" } },
      monidTimeline: [],
      dossier: [],
      egress: [],
      notified: [],
    };
    this.case = c;
    this.budget = new CaseBudget(config.monid.caseBudgetUsd, 0);
    this.log(actor, "case_started", { scenario, caseId: c.id });
    this.mutate(actor, "noop", () => {});
    this.persistNow();
    return c;
  }

  log(actor: string, event: string, data?: unknown) {
    if (!this.case) return;
    this.case.log.push({ t: Date.now(), actor, event, data });
    if (this.case.log.length > 600) this.case.log.splice(0, this.case.log.length - 600);
  }

  /**
   * Apply a mutation to the active case, recompute all code-derived fields, log rule hits and
   * verdict changes, then schedule a throttled broadcast.
   */
  mutate(actor: string, event: string, fn: (c: Case) => void, data?: unknown): Case | null {
    const c = this.case;
    if (!c) return null;
    const prevRules = new Set(c.rulesFired.map((r) => r.rule));
    fn(c);
    if (event !== "noop") this.log(actor, event, data);
    const { prevStatus } = recomputeDerived(c);
    for (const hit of c.rulesFired) {
      if (!prevRules.has(hit.rule)) this.log("rules", "rule_fired", { rule: hit.rule, detail: hit.detail });
    }
    if (prevStatus !== c.status) {
      this.log("rules", "verdict_changed", { from: prevStatus, to: c.status });
    }
    c.monid.reservedUsd = this.budget?.reservedUsd ?? 0;
    c.monid.spentUsd = this.budget?.spentUsd ?? c.monid.spentUsd;
    this.emit("changed", { actor, event, prevStatus, prevRules: [...prevRules], data });
    // Status transitions are never coalesced: every device changes at the same moment.
    if (prevStatus !== c.status) this.broadcastNow();
    else this.scheduleBroadcast();
    this.armHoldEscalation();
    this.schedulePersist();
    return c;
  }

  /** Emit the current case right now, cancelling any throttled broadcast. */
  broadcastNow() {
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }
    this.lastBroadcast = Date.now();
    this.emit("broadcast", this.case);
  }

  /**
   * While the case sits in HOLD with R5's conditions already met, re-evaluate once the HOLD dwell
   * (HOLD_MIN_MS) has elapsed so the verdict escalates to SCAM_CONFIRMED even if nothing else happens.
   */
  private armHoldEscalation() {
    const c = this.case;
    if (!c || c.status !== "HOLD" || !c.rulesFired.some((r) => r.rule === "R5") || c.holdSince === undefined) {
      if (this.holdTimer) {
        clearTimeout(this.holdTimer);
        this.holdTimer = null;
      }
      return;
    }
    if (this.holdTimer) return;
    const remaining = Math.max(0, HOLD_MIN_MS - (Date.now() - c.holdSince)) + 25;
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      if (!this.case || this.case.status !== "HOLD") return;
      this.mutate("rules", "noop", () => {});
    }, remaining);
  }

  setUi(role: RoleId, doc: Partial<UiDoc>) {
    const c = this.case;
    if (!c) return;
    c.ui[role] = { ...c.ui[role], ...doc };
    // Generated screens are part of the case: every device (and the saved snapshot) sees them.
    this.scheduleBroadcast();
    this.schedulePersist();
  }

  scheduleBroadcast() {
    if (this.broadcastTimer) return;
    const wait = Math.max(0, 500 - (Date.now() - this.lastBroadcast));
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.lastBroadcast = Date.now();
      this.emit("broadcast", this.case);
    }, wait);
  }

  /** Reset the active case for demo mode. The old snapshot stays in data/cases. */
  reset(actor = "console"): void {
    if (this.case) {
      this.log(actor, "case_reset", { caseId: this.case.id });
      this.persistNow();
    }
    this.case = null;
    this.budget = null;
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }
    this.emit("cleared");
    this.emit("broadcast", null);
  }

  schedulePersist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 500);
  }

  persistNow() {
    const c = this.case;
    if (!c) return;
    try {
      mkdirSync(paths.cases, { recursive: true });
      writeFileSync(join(paths.cases, `${c.id}.json`), JSON.stringify(c, null, 2));
    } catch (err) {
      console.error("[store] snapshot failed", (err as Error).message);
    }
  }
}

export const store = new CaseStore();
