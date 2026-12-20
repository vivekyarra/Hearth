// Browser-side mirrors of the server's domain model (BUILD_SPEC §7.1).

export type Verdict = "LISTENING" | "INVESTIGATING" | "HOLD" | "SCAM_CONFIRMED" | "SAFE_LEGIT" | "CLOSED";
export type RoleId = "tv" | "gma-phone" | "papa" | "rohan" | "ipad" | "console" | "frame";
export type GenRole = "tv" | "gma-phone" | "papa" | "rohan" | "ipad" | "frame";
export const GEN_ROLES: GenRole[] = ["tv", "gma-phone", "papa", "rohan", "ipad", "frame"];
export type FlagKind = "urgency" | "secrecy" | "payment" | "threat" | "authority";
export type ClaimKind = "identity" | "debt" | "payment" | "secrecy" | "emergency" | "other";
export type ClaimStatus = "open" | "checking" | "contradicted" | "supported" | "unverifiable";
export type CostState = "billed" | "cached-not-charged" | "pending" | "timeout-may-have-charged" | "fixture-not-billed";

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
  verifier: "monid" | "family:papa" | "family:rohan" | "rule";
  status: ClaimStatus;
  evidenceIds: string[];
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
export interface FamilyAction {
  id: string;
  by: RoleId;
  type: string;
  data?: unknown;
  t: number;
}
export interface RuleHit {
  rule: string;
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
export interface MonidTimelineStep {
  id: string;
  needId: string;
  phase: "discover" | "inspect" | "run" | "webhook";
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
  scenario: "irs" | "grandson" | "generic";
  transcript: { live: string; segments: TranscriptSegment[] };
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
  reasons: string[];
  timeline: { t: number; text: string }[];
  presence: { name: string; state: string }[];
  reports: Record<"FTC" | "TIGTA", DraftReport>;
  monidTimeline: MonidTimelineStep[];
  dossier: DossierRun[];
  egress: EgressPreview[];
  notified: string[];
}

export interface PublicConfig {
  version: string;
  household: {
    name: string;
    city: string;
    lang: string;
    family: { papa: string; rohan: string; grandma: string };
    phoneMom: string;
    phonePapa: string;
  };
  monid: { live: boolean; liveRequested: boolean; modeLabel: string; caseBudgetUsd: number; dailyCapUsd: number; minWalletUsd: number };
  llm: { configured: boolean; model: string | null };
  frame: { width: number; height: number };
  publicUrl: string;
  vapidPublicKey: string;
}

export interface WalletInfo {
  balance: number | null;
  starting: number;
  simulated: boolean;
  live: boolean;
  source: string;
  modeLabel: string;
}

export interface PresenceInfo {
  role: RoleId;
  online: boolean;
  sockets: number;
  lastSeen?: number;
}

export interface NotificationInfo {
  title: string;
  body: string;
  kind: string;
  t: number;
}

export interface CheckItem {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface FrameState {
  pngPath?: string;
  exists: boolean;
  bytes?: number;
  at?: number;
  error?: string;
  source?: string;
  caseId?: string;
  weather?: boolean;
  urlPath?: string;
}

export interface ConsoleState {
  wallet: WalletInfo;
  monid: {
    live: boolean;
    liveRequested: boolean;
    hasKey: boolean;
    modeLabel: string;
    budgetUsd: number;
    dailyCapUsd: number;
    dailySpentLiveUsd: number;
    dailySpentFixtureUsd: number;
    minWalletUsd: number;
  };
  llm: { configured: boolean; model: string | null; baseUrl: string | null };
  checks: CheckItem[];
  devices: PresenceInfo[];
  armed: boolean;
  weather: ScamWeather | null;
  frame: FrameState;
  uhale: { configured: boolean; hasSession: boolean; uploadUrl: string; statePath: string; note: string };
  push: { publicKey: string; source: string; subscriptions: number; configured: boolean };
  cache: { count: number; keys: number } | unknown;
  ledger: { t: number; caseId: string; needId: string; provider: string; endpoint: string; runId: string; priceQuoted: number; costActual: number; fixture: boolean }[];
  caseId: string | null;
  status: Verdict | null;
  config: PublicConfig;
}

export interface PairRole {
  role: RoleId;
  slot: string;
  label: string;
  token: string;
  path: string;
  url: string;
  online: boolean;
}
export interface PairInfo {
  base: string;
  roles: PairRole[];
  laptopPages: { path: string; label: string }[];
}

export interface AudioPlay {
  target: "tv" | "console";
  url: string;
  caption?: string;
  noteId?: string;
  from?: string;
  kind: "voicenote" | "tts" | "scam";
  t?: number;
}

export interface FramePayload {
  ok?: boolean;
  frame?: FrameState & { pngPath?: string; mode?: string };
  state?: FrameState;
  uhale?: { ok: boolean; reason: string; at: number; uploadUrl?: string } | null;
  status?: { configured: boolean; hasSession: boolean; uploadUrl: string; note: string };
}
