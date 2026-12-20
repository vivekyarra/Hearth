import { config, tunnelBaseUrl } from "../config";
import type { Case, DraftReport, Evidence, FamilyAction, Verdict } from "../types";
import { formatUsd } from "./claims";
import { evaluateRuleFirings } from "./rules";

/** Combine claim results, rules and family actions into a verdict + code-owned facts. */

function latestAction(c: Case, type: FamilyAction["type"]): FamilyAction | undefined {
  return [...c.familyActions].reverse().find((a) => a.type === type);
}

function amountFrom(c: Case): string {
  const debt = c.claims.find((cl) => cl.kind === "debt");
  if (!debt) return "an unknown amount";
  const m = debt.text.match(/\$[\d,]+(?:\.\d{1,2})?/);
  return m ? m[0] : "money";
}

export function callConfirmedRealIrs(c: Case): boolean {
  return c.familyActions.some((a) => a.type === "confirm_real_irs");
}

export function markClaimStatuses(c: Case) {
  const kinds = new Set(c.redFlags.map((f) => f.kind));
  const papaScam = c.familyActions.some((a) => a.type === "verdict_scam");
  const papaZero = c.familyActions.some(
    (a) => a.type === "balance_checked" && Number((a.data as { amount?: number } | undefined)?.amount ?? NaN) === 0,
  );
  const papaLegit = c.familyActions.some((a) => a.type === "verdict_legit");
  const confirmed = callConfirmedRealIrs(c);
  const rohanSafe = c.familyActions.some((a) => a.type === "checkin_safe");
  const investigationStarted = c.monid.runs.length > 0 || c.monidTimeline.length > 0;

  for (const claim of c.claims) {
    if (claim.verifier === "rule") {
      if (claim.kind === "payment" && kinds.has("payment")) {
        claim.status = "contradicted";
        claim.decidedBy = "safety-rule:R1";
        claim.decidedAt ||= c.redFlags.find((f) => f.kind === "payment")?.t;
      } else if (claim.kind === "secrecy" && kinds.has("secrecy")) {
        claim.status = "contradicted";
        claim.decidedBy = "safety-rule:R3";
        claim.decidedAt ||= c.redFlags.find((f) => f.kind === "secrecy")?.t;
      } else if (claim.kind === "other" && kinds.has("threat") && claim.text.toLowerCase().includes("arrest")) {
        claim.status = "contradicted";
        claim.decidedBy = "safety-rule:R2";
        claim.decidedAt ||= c.redFlags.find((f) => f.kind === "threat")?.t;
      }
      continue;
    }
    if (claim.verifier === "monid") {
      const ev = c.evidence.filter((e) => e.claimId === claim.id);
      claim.evidenceIds = ev.map((e) => e.id);
      const official = ev.find((e) => e.needId === "official_rules");
      if (official) {
        claim.status = "contradicted";
        claim.decidedBy = "monid:official_rules";
        claim.decidedAt ||= Date.now();
      } else if (investigationStarted && claim.status === "open") {
        claim.status = "checking";
      }
      continue;
    }
    if (claim.verifier === "family:papa") {
      if (claim.kind === "debt") {
        if (papaScam || papaZero) {
          claim.status = "contradicted";
          claim.decidedBy = "papa";
          claim.decidedAt ||= latestAction(c, papaScam ? "verdict_scam" : "balance_checked")?.t;
          claim.evidenceIds = [`action:${claim.decidedBy}`];
        } else if (papaLegit && confirmed) {
          claim.status = "supported";
          claim.decidedBy = "papa+real-irs";
        }
      } else if (papaScam) {
        claim.status = "contradicted";
        claim.decidedBy = "papa";
      }
      continue;
    }
    if (claim.verifier === "family:rohan") {
      if (rohanSafe) {
        claim.status = "contradicted";
        claim.decidedBy = "rohan";
        claim.decidedAt ||= latestAction(c, "checkin_safe")?.t;
      }
    }
  }
}

/** R1 always shows HOLD ("Don't pay anything") for at least this long before R5 may escalate to SCAM_CONFIRMED. */
export const HOLD_MIN_MS = 2500;

export function computeStatus(c: Case, hits = evaluateRuleFirings(c), prevRules: Set<string> = new Set(c.rulesFired.map((r) => r.rule))): Verdict {
  const ended = Boolean(c.endedAt) || c.familyActions.some((a) => a.type === "end_call_confirmed");
  if (ended) return "CLOSED";
  const has = (r: string) => hits.some((h) => h.rule === r);
  if (has("R5")) {
    // R1 always gets its HOLD moment first: when the gift-card demand is what has just fired R1, or
    // while HOLD has been on screen for less than HOLD_MIN_MS, stay in HOLD ("Don't pay anything").
    // Once R1 was already known and HOLD has had its moment, R5 escalates to SCAM_CONFIRMED.
    const holdAge = c.holdSince !== undefined ? Date.now() - c.holdSince : 0;
    if (has("R1") && (!prevRules.has("R1") || holdAge < HOLD_MIN_MS)) return "HOLD";
    return "SCAM_CONFIRMED";
  }
  if (has("R6")) return "SAFE_LEGIT";
  if (has("R1")) return "HOLD";
  const investigating =
    has("R2") ||
    has("R3") ||
    has("R4") ||
    c.claims.length > 0 ||
    c.evidence.length > 0 ||
    c.monid.runs.length > 0;
  if (investigating) return "INVESTIGATING";
  return "LISTENING";
}

export function computeReasons(c: Case): string[] {
  const reasons: string[] = [];
  const official = c.evidence.find((e) => e.needId === "official_rules");
  const papaZero = c.familyActions.some(
    (a) => a.type === "balance_checked" && Number((a.data as { amount?: number } | undefined)?.amount ?? NaN) === 0,
  );
  const papaScam = c.familyActions.some((a) => a.type === "verdict_scam");
  const voice = [...c.voiceNotes].reverse()[0];
  const checkin = latestAction(c, "checkin_safe");
  const R1 = c.rulesFired.some((r) => r.rule === "R1");
  const R3 = c.rulesFired.some((r) => r.rule === "R3");

  if (papaZero || (papaScam && c.claims.some((cl) => cl.kind === "debt"))) {
    reasons.push(`Your son ${config.household.family.papa} checked: you owe $0`);
  } else if (papaScam) {
    reasons.push(`${config.household.family.papa} checked the claim and says it's a scam`);
  }
  if (official) reasons.push("The IRS never asks for gift cards or threatens arrest (IRS.gov)");
  if (R1) reasons.push("Hearth's safety rule: gift cards + urgency means HOLD");
  if (voice) reasons.push(`${config.household.family.rohan} says: "${voice.caption}"`);
  if (checkin) {
    reasons.push(c.scenario === "grandson" ? `${config.household.family.rohan} checked in: he's safe` : `${config.household.family.rohan} is here and checking in`);
  }
  if (R3) reasons.push("The caller told you not to tell anyone — that's a scam tactic");
  if (c.status === "CLOSED") reasons.unshift("You hung up. Nothing was paid.");
  if (c.status === "SAFE_LEGIT") reasons.push("Call the IRS yourself at 800-829-1040. Hearth never tells you to pay.");
  return reasons;
}

export function computePresence(c: Case): { name: string; state: string }[] {
  const F = config.household.family;
  const marthaState: Record<Verdict, string> = {
    LISTENING: "On a call · Hearth is listening",
    INVESTIGATING: "On a call · please wait",
    HOLD: "On a call · told not to pay",
    SCAM_CONFIRMED: "On a call · told to hang up",
    SAFE_LEGIT: "Calling the real IRS herself",
    CLOSED: "Hung up · safe",
  };
  const papaLast = [...c.familyActions].reverse().find((a) => a.by === "papa");
  let papa = c.status === "LISTENING" ? "Standing by" : "Checking claims";
  if (papaLast?.type === "verdict_scam") papa = "Says it's a scam";
  else if (papaLast?.type === "balance_checked") {
    const amt = Number((papaLast.data as { amount?: number } | undefined)?.amount ?? NaN);
    papa = Number.isFinite(amt) ? `Checked: balance ${formatUsd(amt)}` : "Checked the balance";
  } else if (papaLast?.type === "verdict_legit") papa = "Marked it legitimate";
  else if (papaLast?.type === "confirm_real_irs") papa = "Called the real IRS with Mom";
  else if (papaLast?.type === "call_mom") papa = "Calling Mom";
  else if (c.status === "CLOSED") papa = "Checked on Mom";
  else if (c.status === "SCAM_CONFIRMED") papa = "Says it's a scam";
  else if (c.status === "SAFE_LEGIT") papa = "Marked it legitimate";

  const rohanLast = [...c.familyActions].reverse().find((a) => a.by === "rohan");
  let rohan = c.status === "LISTENING" ? "Standing by" : "Ready to help";
  if (rohanLast?.type === "voice_note") rohan = "Sent a voice note to Grandma";
  else if (rohanLast?.type === "checkin_safe") rohan = "Checked in: I'm safe";
  else if (c.status === "CLOSED") rohan = "Checked in · all clear";

  return [
    { name: F.grandma, state: marthaState[c.status] },
    { name: F.papa, state: papa },
    { name: F.rohan, state: rohan },
  ];
}

const SKIP_LOG = new Set(["caption", "redflag", "ui_generated", "ui_stream", "heartbeat", "egress", "monid_step", "case_broadcast"]);

function describeLog(e: Case["log"][number]): string | null {
  if (SKIP_LOG.has(e.event)) return null;
  const d = (e.data ?? {}) as Record<string, unknown>;
  switch (e.event) {
    case "case_started":
      return "Case opened — Hearth starts listening";
    case "claim_added":
      return `Claim identified: ${String(d.text ?? d.kind ?? "")}`;
    case "rule_fired":
      return `Safety rule ${String(d.rule ?? "")} fired: ${String(d.detail ?? "")}`;
    case "evidence_added":
      return `Evidence (${String(d.needId ?? "")}): ${String(d.summary ?? "")}`;
    case "family_action": {
      const map: Record<string, string> = {
        balance_checked: `${config.household.family.papa} checked the IRS balance: ${formatUsd(Number(d.amount ?? 0))}`,
        verdict_scam: `${config.household.family.papa} says: it's a scam`,
        verdict_legit: `${config.household.family.papa} marked the call legitimate`,
        confirm_real_irs: `${config.household.family.papa} confirmed through the real IRS number`,
        checkin_safe: `${config.household.family.rohan} checked in: I'm safe`,
        voice_note: `${config.household.family.rohan} sent a voice note`,
        approve_monid: `${config.household.family.papa} approved more Monid evidence`,
        call_mom: `${config.household.family.papa} is calling Mom`,
        end_call_confirmed: "Martha hung up the call",
      };
      return map[String(d.type ?? "")] ?? `${e.actor}: ${String(d.type ?? e.event)}`;
    }
    case "end_call_confirmed":
      return "Martha hung up the call";
    case "verdict_changed":
      return `Verdict: ${String(d.from ?? "?")} → ${String(d.to ?? "?")}`;
    case "monid_run": {
      const f = d.fixture ? " (fixture)" : "";
      return `Monid run${f}: ${String(d.needId ?? "")} via ${String(d.provider ?? "")}${String(d.endpoint ?? "")} · ${formatUsd(Number(d.costActual ?? 0))}${d.costState === "fixture-not-billed" ? " not billed" : ""}`;
    }
    case "monid_skipped":
      return `Monid skipped ${String(d.needId ?? "")}: ${String(d.reason ?? "")}`;
    case "voice_note_played":
      return `Voice note played on ${String(d.on ?? "tv")}`;
    case "transcript_segment":
      return null;
    case "frame_rendered":
      return "Photo frame card rendered";
    case "case_closed":
      return "Case closed";
    default:
      return null;
  }
}

export function computeTimeline(c: Case): { t: number; text: string }[] {
  const out: { t: number; text: string }[] = [];
  for (const e of c.log) {
    const text = describeLog(e);
    if (text) out.push({ t: e.t, text });
  }
  return out.slice(-40);
}

export function computeReports(c: Case): { FTC: DraftReport; TIGTA: DraftReport } {
  const F = config.household.family;
  const amount = amountFrom(c);
  const payment = c.claims.find((cl) => cl.kind === "payment")?.text ?? "Gift cards";
  const identity = c.claims.find((cl) => cl.kind === "identity")?.text ?? "Government impersonation";
  const phoneMatch = c.transcript.segments.map((s) => s.text).join(" ").match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/);
  const isIrs = c.scenario === "irs";
  const nEvidence = c.evidence.length;
  const nRuns = c.dossier.length;
  const date = new Date(c.startedAt).toISOString().slice(0, 10);
  const base = `${tunnelBaseUrl()}/case/${c.id}`;

  const ftc: DraftReport = {
    agency: "FTC",
    url: "https://reportfraud.ftc.gov/",
    fields: [
      { k: "Consumer", v: `${F.grandma} · ${config.household.city}` },
      { k: "Type of scam", v: isIrs ? "Government impostor / IRS impersonation" : c.scenario === "grandson" ? "Family emergency / grandparent scam" : "Phone scam" },
      { k: "Caller claimed to be", v: identity },
      { k: "Amount demanded", v: amount },
      { k: "Payment method requested", v: payment },
      { k: "What happened", v: isIrs ? "Caller demanded immediate payment with gift cards and threatened arrest; told the consumer not to discuss it with anyone." : "Caller created urgency and demanded money." },
      { k: "Evidence gathered", v: `${nEvidence} findings · ${nRuns} Monid runs tagged hearth:${c.id}` },
      { k: "Date of call", v: date },
      { k: "Case reference", v: `${c.id} · ${base}` },
    ],
  };
  const tigta: DraftReport = {
    agency: "TIGTA",
    url: "https://www.treasury.gov/tigta/contact_report_scam.shtml",
    fields: [
      { k: "Report type", v: "IRS impersonation scam (phone)" },
      { k: "Taxpayer", v: F.grandma },
      { k: "Caller claimed to be", v: identity },
      { k: "Caller phone number", v: phoneMatch?.[0] ?? "Not captured (caller ID withheld)" },
      { k: "Amount demanded", v: amount },
      { k: "Threats made", v: "Threatened arrest within the hour unless paid today." },
      { k: "Payment method requested", v: payment },
      { k: "Date of call", v: date },
      { k: "Case reference", v: `${c.id} · ${base}` },
    ],
  };
  return { FTC: ftc, TIGTA: tigta };
}

/** Recompute rules, claim statuses, verdict, reasons, presence, timeline, reports. Idempotent. */
export function recomputeDerived(c: Case): { prevStatus: Verdict } {
  const prevStatus = c.status;
  const prevRules = new Set(c.rulesFired.map((r) => r.rule));
  markClaimStatuses(c);
  c.rulesFired = evaluateRuleFirings(c);
  c.status = computeStatus(c, c.rulesFired, prevRules);
  if (c.status === "HOLD") {
    if (prevStatus !== "HOLD" || c.holdSince === undefined) c.holdSince = Date.now();
  }
  c.reasons = computeReasons(c);
  c.presence = computePresence(c);
  c.timeline = computeTimeline(c);
  c.reports = computeReports(c);
  return { prevStatus };
}

export function evidenceLeads(evidence: Evidence[]): number {
  return evidence.filter((e) => e.monid.costState === "billed" || e.monid.costState === "cached-not-charged").length;
}
