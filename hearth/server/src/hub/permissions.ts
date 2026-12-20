import type { RoleId } from "../types";

/** Canonical action names accepted from the wire (snake_case). */
export type ActionType =
  | "start_case"
  | "balance_checked"
  | "verdict_scam"
  | "verdict_legit"
  | "confirm_real_irs"
  | "approve_monid"
  | "checkin_safe"
  | "voice_note"
  | "end_call_confirmed"
  | "call_mom"
  | "demo:reset"
  | "demo:arm"
  | "demo:disarm"
  | "demo:start_case"
  | "demo:scam_weather"
  | "demo:render_frame"
  | "demo:play_scam_audio"
  | "demo:investigate";

/** BUILD_SPEC §7.4 (+ verdict_legit / confirm_real_irs needed by R6). */
export const PERMISSIONS: Record<ActionType, RoleId[]> = {
  start_case: ["gma-phone", "console"],
  balance_checked: ["papa"],
  verdict_scam: ["papa"],
  verdict_legit: ["papa"],
  confirm_real_irs: ["papa"],
  approve_monid: ["papa"],
  checkin_safe: ["rohan"],
  voice_note: ["rohan"],
  end_call_confirmed: ["gma-phone"],
  call_mom: ["papa", "rohan", "ipad"],
  "demo:reset": ["console"],
  "demo:arm": ["console"],
  "demo:disarm": ["console"],
  "demo:start_case": ["console"],
  "demo:scam_weather": ["console"],
  "demo:render_frame": ["console"],
  "demo:play_scam_audio": ["console"],
  "demo:investigate": ["console"],
};

const ALIASES: Record<string, ActionType> = {
  StartCase: "start_case",
  BalanceChecked: "balance_checked",
  VerdictScam: "verdict_scam",
  VerdictLegit: "verdict_legit",
  ConfirmRealIrs: "confirm_real_irs",
  ApproveMonid: "approve_monid",
  CheckinSafe: "checkin_safe",
  SendVoiceNote: "voice_note",
  EndCallConfirmed: "end_call_confirmed",
  CallMom: "call_mom",
};

export function normalizeActionType(raw: string): ActionType | null {
  if (raw in PERMISSIONS) return raw as ActionType;
  if (raw in ALIASES) return ALIASES[raw];
  return null;
}

export function canPerform(role: RoleId, action: ActionType): boolean {
  return PERMISSIONS[action]?.includes(role) ?? false;
}

const ACTION_SIGNATURES: Partial<Record<ActionType, string>> = {
  start_case: "StartCase()",
  balance_checked: "BalanceChecked(amount)",
  verdict_scam: "VerdictScam()",
  verdict_legit: "VerdictLegit()",
  confirm_real_irs: "ConfirmRealIrs()",
  approve_monid: "ApproveMonid(runPlanId)",
  checkin_safe: "CheckinSafe()",
  voice_note: "SendVoiceNote()",
  end_call_confirmed: "EndCallConfirmed()",
  call_mom: "CallMom()",
};

/** Custom OpenUI actions a role may send, written as the prompt should show them. */
export function actionsForRole(role: RoleId): string[] {
  const out: string[] = [];
  for (const [action, roles] of Object.entries(PERMISSIONS) as [ActionType, RoleId[]][]) {
    if (action.startsWith("demo:")) continue;
    if (!roles.includes(role)) continue;
    const sig = ACTION_SIGNATURES[action];
    if (sig) out.push(`@${sig}`);
  }
  return out;
}
