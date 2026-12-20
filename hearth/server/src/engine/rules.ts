import type { Case, FlagKind, RedFlag, RuleHit } from "../types";

/** Deterministic red-flag detection. Applied to captions as they arrive (never by the LLM). */

interface FlagPattern {
  kind: FlagKind;
  re: RegExp;
}

// Order matters: the first matching pattern per text span wins for the phrase label.
const PATTERNS: FlagPattern[] = [
  { kind: "payment", re: /\b(gift\s*cards?|target\s+gift\s*cards?|google\s+play(?:\s+gift\s*cards?)?|apple\s+gift\s*cards?|wire\s+transfer|money\s+wire|wire\s+the\s+money|bitcoin|crypto(?:currency)?|zelle|western\s+union|prepaid\s+cards?|money\s+order)\b/gi },
  { kind: "threat", re: /\b(arrest(?:ed)?|police\s+(?:will|are\s+coming|is\s+coming)|warrant|jail|prison|deport(?:ed|ation)?|suspend(?:ed|ing)?|freeze|lawsuit|legal\s+action|within\s+the\s+hour|come\s+to\s+your\s+house)\b/gi },
  { kind: "secrecy", re: /\b(don'?t\s+tell(?:\s+anyone)?|do\s+not\s+tell(?:\s+anyone)?|do\s+not\s+discuss(?:\s+this)?(?:\s+with\s+anyone)?|don'?t\s+discuss(?:\s+this)?(?:\s+with\s+anyone)?|keep\s+(?:this|it)\s+confidential|stay\s+on\s+the\s+line|don'?t\s+hang\s+up|do\s+not\s+hang\s+up|between\s+you\s+and\s+me|secret)\b/gi },
  { kind: "urgency", re: /\b(today|within\s+the\s+hour|right\s+now|immediately|right\s+away|urgent(?:ly)?|last\s+chance|final\s+notice|act\s+now|before\s+it'?s\s+too\s+late|in\s+the\s+next\s+\w+\s+minutes)\b/gi },
  { kind: "authority", re: /\b(irs|internal\s+revenue(?:\s+service)?|social\s+security(?:\s+administration)?|fbi|police(?:\s+department)?|the\s+courts?|federal\s+bureau|court|bank\s+fraud(?:\s+department)?|medicare|tax\s+department|taxpayer\s+advocate|federal\s+agent|u\.?s\.?\s+government)\b/gi },
];

/** Find every red-flag phrase in `text`. Returns unique phrases in order of appearance. */
export function detectRedFlags(text: string, plainText = false): { phrase: string; kind: FlagKind; index: number }[] {
  void plainText;
  const found: { phrase: string; kind: FlagKind; index: number }[] = [];
  const seen = new Set<string>();
  for (const { kind, re } of PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const phrase = m[0].replace(/\s+/g, " ").trim();
      const norm = phrase.toLowerCase();
      if (!norm || seen.has(norm)) continue;
      // Avoid a shorter overlapping match being labelled twice inside the same span.
      if (found.some((f) => f.kind !== kind && norm.length <= f.phrase.toLowerCase().length && f.phrase.toLowerCase().includes(norm))) continue;
      seen.add(norm);
      found.push({ phrase, kind, index: m.index });
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

export function redFlagsToCaseFlags(found: { phrase: string; kind: FlagKind }[], t: number): RedFlag[] {
  return found.map((f) => ({ phrase: f.phrase, kind: f.kind, t }));
}

/** R1/R2/R3 are re-derived from the case's red flags. R4/R5/R6 depend on evidence and family actions. */
export function evaluateRuleFirings(c: Pick<Case, "redFlags" | "familyActions" | "claims" | "evidence" | "rulesFired">): RuleHit[] {
  const now = Date.now();
  const hits: RuleHit[] = [];
  const kinds = new Set(c.redFlags.map((f) => f.kind));
  const firstT = (kind: FlagKind) => c.redFlags.find((f) => f.kind === kind)?.t ?? now;

  if (kinds.has("payment")) {
    hits.push({ rule: "R1", t: firstT("payment"), detail: "Demand for gift cards / crypto / wire → HOLD immediately. Don't pay anything." });
  }
  if (kinds.has("authority") && kinds.has("threat") && kinds.has("urgency")) {
    hits.push({ rule: "R2", t: Math.max(firstT("authority"), firstT("threat"), firstT("urgency")), detail: "Authority + threat + urgency → INVESTIGATING at minimum." });
  }
  if (kinds.has("secrecy")) {
    hits.push({ rule: "R3", t: firstT("secrecy"), detail: "Secrecy demand → notify every family member right away." });
  }
  const papaActed = c.familyActions.some(
    (a) => a.type === "verdict_scam" || (a.type === "balance_checked" && Number((a.data as { amount?: number } | undefined)?.amount ?? NaN) === 0),
  );
  if (papaActed) {
    hits.push({ rule: "R4", t: c.familyActions.find((a) => a.type === "verdict_scam" || a.type === "balance_checked")!.t, detail: "Papa checked: balance is $0 / verdict is scam → debt claim contradicted." });
  }
  const identity = c.claims.find((cl) => cl.kind === "identity");
  const official = c.evidence.find((e) => e.needId === "official_rules");
  if (official && identity && identity.status === "contradicted" && hits.some((h) => h.rule === "R1")) {
    hits.push({ rule: "R5", t: official.monid ? now : now, detail: "Identity contradicted by official IRS rules + R1 fired → SCAM_CONFIRMED." });
  }
  const legit = c.familyActions.some((a) => a.type === "verdict_legit");
  const confirmed = c.familyActions.some((a) => a.type === "confirm_real_irs");
  if (legit && confirmed && !hits.some((h) => h.rule === "R1")) {
    hits.push({ rule: "R6", t: now, detail: "Papa marked legitimate AND family confirmed via the real IRS number → SAFE_LEGIT (TV only says call 800-829-1040)." });
  }
  return hits;
}
