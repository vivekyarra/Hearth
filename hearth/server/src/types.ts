// Shared domain model for Hearth. Mirrors BUILD_SPEC §7.1 and adds derived fields
// that the code computes so the LLM can never invent numbers or facts.

export type Verdict =
  | "LISTENING"
  | "INVESTIGATING"
  | "HOLD"
  | "SCAM_CONFIRMED"
  | "SAFE_LEGIT"
  | "CLOSED";

export type RoleId = "tv" | "gma-phone" | "papa" | "rohan" | "ipad" | "console" | "frame";
export const GEN_ROLES = ["tv", "gma-phone", "papa", "rohan", "ipad", "frame"] as const;
export type GenRole = (typeof GEN_ROLES)[number];
export const STATUSES: Verdict[] = [
  "LISTENING",
  "INVESTIGATING",
  "HOLD",
  "SCAM_CONFIRMED",
  "SAFE_LEGIT",
  "CLOSED",
];

export type FlagKind = "urgency" | "secrecy" | "payment" | "threat" | "authority";
export type ClaimKind = "identity" | "debt" | "payment" | "secrecy" | "emergency" | "other";
export type ClaimVerifier = "monid" | "family:papa" | "family:rohan" | "rule";
export type ClaimStatus = "open" | "checking" | "contradicted" | "supported" | "unverifiable";
export type CostState =
  | "billed"
  | "cached-not-charged"
  | "pending"
  | "timeout-may-have-charged"
  | "fixture-not-billed";

export interface RedFlag {
  phrase: string;
  kind: FlagKind;
  t: number;
}

export interface TranscriptSegment {
  t: number;
  text: string;
  source: "webspeech" | "monid-stt";
  runId?: string;
}

export interface Claim {
  id: string;
  text: string;
  kind: ClaimKind;
  verifier: ClaimVerifier;
  status: ClaimStatus;
  evidenceIds: string[];
  /** Where the claim came from: deterministic extraction ("rules", default) or the LLM pass ("llm"). */
  source?: "rules" | "llm";
  decidedBy?: string;
  decidedAt?: number;
}

export interface Evidence {
  id: string;
  needId: string;
  claimId: string;
  summary: string;
  sourceUrl?: string;
  sourceLabel?: string;
  quote?: string;
  monid: {
    provider: string;
    endpoint: string;
    runId: string;
    priceQuoted: number;
    costActual?: number;
    costState: CostState;
    tag: string;
    fixture: boolean;
  };
}

export type FamilyActionType =
  | "balance_checked"
  | "verdict_scam"
  | "verdict_legit"
  | "confirm_real_irs"
  | "checkin_safe"
  | "voice_note"
  | "approve_monid"
  | "call_mom"
  | "end_call_confirmed";

export interface FamilyAction {
  id: string;
  by: RoleId;
  type: FamilyActionType;
  data?: unknown;
  t: number;
}

export interface RuleHit {
  rule: "R1" | "R2" | "R3" | "R4" | "R5" | "R6";
  t: number;
  detail: string;
}

export interface VoiceNote {
  id: string;
  from: string;
  url: string;
  caption: string;
  playedOn: string[];
  t: number;
}

export type MonidPhase = "discover" | "inspect" | "run" | "webhook";

export interface MonidTimelineStep {
  id: string;
  needId: string;
  phase: MonidPhase;
  provider?: string;
  endpoint?: string;
  price?: number;
  ms?: number;
  detail?: string;
  count?: number;
  fixture?: boolean;
  t: number;
}

export interface DossierRun {
  runId: string;
  needId: string;
  provider: string;
  endpoint: string;
  tag: string;
  status: string;
  httpStatus?: number;
  costActual: number;
  priceQuoted: number;
  costState: CostState;
  fixture: boolean;
  t: number;
}

export interface EgressPreview {
  needId: string;
  provider: string;
  endpoint: string;
  /** Exact JSON body sent to the provider (through Monid). */
  json: string;
  redacted: string[];
}

export interface UiDoc {
  oui: string;
  version: number;
  generatedAt: number;
  model: string;
  fallback: boolean;
  streaming?: boolean;
  error?: string;
}

export interface DraftReport {
  agency: "FTC" | "TIGTA";
  fields: { k: string; v: string }[];
  url: string;
}

export interface ScamWeather {
  headline: string;
  body: string;
  footer: string;
  sources: { title: string; url: string; outlet?: string }[];
  generatedAt: number;
  fixture: boolean;
  runs: DossierRun[];
}

export interface Case {
  id: string;
  household: string;
  status: Verdict;
  startedAt: number;
  endedAt?: number;
  /** When the case last entered HOLD. R5 escalates to SCAM_CONFIRMED only after HOLD_MIN_MS of HOLD. */
  holdSince?: number;
  scenario: "irs" | "grandson" | "generic";
  transcript: {
    live: string;
    segments: TranscriptSegment[];
  };
  redFlags: RedFlag[];
  claims: Claim[];
  evidence: Evidence[];
  familyActions: FamilyAction[];
  rulesFired: RuleHit[];
  voiceNotes: VoiceNote[];
  monid: {
    budgetUsd: number;
    reservedUsd: number;
    spentUsd: number;
    runs: string[];
    walletStart?: number;
    walletNow?: number;
  };
  ui: Record<RoleId, UiDoc>;
  log: { t: number; actor: string; event: string; data?: unknown }[];
  // ---- code-derived fields (never authored by the LLM) ----
  reasons: string[];
  timeline: { t: number; text: string }[];
  presence: { name: string; state: string }[];
  reports: Record<"FTC" | "TIGTA", DraftReport>;
  monidTimeline: MonidTimelineStep[];
  dossier: DossierRun[];
  egress: EgressPreview[];
  notified: string[];
}
