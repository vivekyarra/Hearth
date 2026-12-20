import { z } from "zod/v4";
import { config } from "../config";
import { redactText } from "../monid/redact";
import type { ClaimKind, ClaimVerifier, Claim, Case } from "../types";

/**
 * Claim extraction (BUILD_SPEC §10.3).
 *  - Deterministic extractor: always on, instant, never depends on an LLM.
 *  - LLM extractor (when LLM_* is configured): runs every 8s of new transcript and at end of call.
 * The LLM only proposes claims of the defined kinds; CODE assigns ids and verifiers.
 */

export interface ProposedClaim {
  kind: ClaimKind;
  text: string;
}

export function claimIdFor(kind: ClaimKind, text: string, scenario: Case["scenario"]): string {
  switch (kind) {
    case "identity":
      return "claim-identity";
    case "debt":
      return "claim-debt";
    case "payment":
      return "claim-payment";
    case "secrecy":
      return "claim-secrecy";
    case "emergency":
      return "claim-emergency";
    default: {
      const t = text.toLowerCase();
      if (/arrest|police|warrant|jail|prison|threat/.test(t)) return "claim-threat";
      if (/grandson|grandchild|jail|bail/.test(t) && scenario === "grandson") return "claim-bail";
      return `claim-other-${Buffer.from(text.toLowerCase().replace(/[^a-z0-9]+/g, "-")).toString("hex").slice(0, 6)}`;
    }
  }
}

/** Verifier routing is code, never the model (BUILD_SPEC §10.3). */
export function verifierFor(kind: ClaimKind, text: string, scenario: Case["scenario"]): ClaimVerifier {
  switch (kind) {
    case "identity":
      return "monid";
    case "debt":
      return "family:papa";
    case "payment":
    case "secrecy":
      return "rule";
    case "emergency":
      return scenario === "grandson" || /grandson|grandchild|rohan/i.test(text) ? "family:rohan" : "family:papa";
    default:
      return "rule";
  }
}

export function detectScenario(text: string): Case["scenario"] {
  const t = text.toLowerCase();
  if (/(grandson|grandchild|granddaughter)[^.]{0,60}(jail|arrest|police|trouble|custody)|(jail|arrested|custody)[^.]{0,40}(grandson|grandchild)/.test(t)) return "grandson";
  if (/\b(irs|internal revenue|back taxes|tax)\b/.test(t)) return "irs";
  return "generic";
}

export function extractAmount(text: string): number | null {
  const m = text.match(/\$\s?([\d,]+(?:\.\d{1,2})?)/);
  if (m) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  const w = text.match(/\b(?:owe|owes|owing|pay|paying|balance(?:\s+due)?(?:\s+of)?)\s+(?:about\s+|around\s+)?([\d,]{3,})(?:\s+dollars)?\b/i);
  if (w) {
    const n = Number(w[1].replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export function formatUsd(n: number): string {
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

/** Rules-based extraction. Deterministic and instant; drives the demo even with no LLM key. */
export function extractClaimsDeterministic(text: string, scenarioHint?: Case["scenario"]): ProposedClaim[] {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return [];
  const claims: ProposedClaim[] = [];
  const push = (kind: ClaimKind, body: string) => {
    if (!claims.some((c) => c.kind === kind && c.text === body)) claims.push({ kind, text: body });
  };
  const scenario = scenarioHint && scenarioHint !== "generic" ? scenarioHint : detectScenario(t);

  // Identity: "This is Officer Daniel Brooks with the IRS."
  const idSentence = t.match(/\b(?:this is|i am|i'm|my name is)\s+([^.!?]{0,60})/i)?.[0] ?? t;
  if (/\birs\b|internal revenue/i.test(t) && /\b(this is|officer|agent|from|department|calling)\b/i.test(t)) {
    push("identity", "Caller is an IRS officer");
  } else if (/social security/i.test(t) && /\b(this is|officer|agent|from|department|calling)\b/i.test(t)) {
    push("identity", "Caller is a Social Security officer");
  } else if (/\b(credit union|bank|fraud department)\b/i.test(t) && /\b(this is|officer|agent|from|calling)\b/i.test(t)) {
    push("identity", "Caller is from the bank's fraud department");
  } else if (/\b(this is|i am|i'm)\s+(officer|agent|detective|sergeant)\b/i.test(idSentence) || /\b(fbi|police)\b/i.test(t)) {
    push("identity", "Caller claims to be a law-enforcement officer");
  }

  // Emergency involving a person (grandson scenario).
  if (/(grandson|grandchild|granddaughter)[^.]{0,60}(jail|arrest|police|trouble|custody)|(jail|arrested|custody)[^.]{0,40}(grandson|grandchild)/i.test(t)) {
    push("emergency", /bail/i.test(t) ? "Your grandson is in jail and needs bail" : "Your grandson is in jail");
  }

  // Debt / money demand.
  if (/\b(owe|owes|owing|back taxes|balance due|unpaid|debt|bail)\b/i.test(t)) {
    const amount = extractAmount(t);
    const isTax = /\b(tax|taxes|irs|internal revenue)\b/i.test(t);
    const isBail = /\bbail\b/i.test(t);
    if (amount !== null && amount >= 100) {
      if (isBail) push("debt", `You must pay ${formatUsd(amount)} in bail`);
      else if (isTax) push("debt", `You owe ${formatUsd(amount)} in back taxes`);
      else push("debt", `You owe ${formatUsd(amount)}`);
    } else if (/\b(owe|owes|back taxes|unpaid|debt)\b/i.test(t)) {
      push("debt", isTax ? "You owe back taxes" : "You owe money");
    }
  }

  // Payment method demand.
  if (/\b(gift\s*cards?|target\s+gift|google\s+play|apple\s+gift|prepaid\s+cards?|money\s+order)\b/i.test(t)) {
    push("payment", "Pay with gift cards now");
  } else if (/\b(bitcoin|crypto(?:currency)?|usdt)\b/i.test(t)) {
    push("payment", "Pay with cryptocurrency now");
  } else if (/\b(wire\s+transfer|money\s+wire|wire\s+the\s+money|western\s+union|zelle)\b/i.test(t)) {
    push("payment", "Send money by wire transfer now");
  }

  // Secrecy demand.
  if (/\b(don'?t\s+tell(?:\s+anyone)?|do\s+not\s+tell(?:\s+anyone)?|do\s+not\s+discuss(?:\s+this)?(?:\s+with\s+anyone)?|don'?t\s+discuss(?:\s+this)?(?:\s+with\s+anyone)?|keep\s+(?:this|it)\s+confidential|between\s+you\s+and\s+me|stay\s+on\s+the\s+line|don'?t\s+hang\s+up|do\s+not\s+hang\s+up)\b/i.test(t)) {
    push("secrecy", "Do not discuss this with anyone");
  }

  // Threat that is not an emergency about a person.
  if (/\b(arrest(?:ed)?|warrant|jail|prison|deport|lawsuit|legal\s+action|freeze\s+your|suspend\s+your)\b/i.test(t) && !claims.some((c) => c.kind === "emergency")) {
    const sentence = t.split(/(?<=[.!?])\s+/).find((s) => /\b(arrest|warrant|jail|prison|deport|lawsuit|legal\s+action|freeze|suspend)\b/i.test(s)) ?? t;
    push("other", sentence.replace(/^[^A-Za-z0-9]+/, "").slice(0, 120));
  }
  void scenario;
  return claims;
}

const LlmClaims = z.object({
  claims: z.array(
    z.object({
      kind: z.enum(["identity", "debt", "payment", "secrecy", "emergency", "other"]),
      text: z.string().min(3).max(140),
    }),
  ),
});

/** Optional LLM claim extraction. Returns null when no LLM is configured or the call fails. */
export async function extractClaimsWithLlm(transcript: string, timeoutMs = 9000): Promise<ProposedClaim[] | null> {
  if (!config.llm.configured) return null;
  const { text } = redactText(transcript);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.llm.apiKey ? { Authorization: `Bearer ${config.llm.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.llm.model,
        temperature: 0,
        stream: false,
        messages: [
          {
            role: "system",
            content:
              'You split a phone-call transcript into the separate factual claims a scammer makes. Reply with ONLY JSON: {"claims":[{"kind":"identity|debt|payment|secrecy|emergency|other","text":"short plain claim"}]}. Rules: one claim per distinct assertion; identity = who the caller claims to be; debt = a specific amount owed; payment = how they demand money; secrecy = demands not to tell anyone; emergency = a person supposedly in danger/jail. Never invent amounts or names that are not in the transcript. At most 6 claims.',
          },
          { role: "user", content: `Transcript:\n${text}` },
        ],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = json.choices?.[0]?.message?.content ?? "";
    const jsonText = content.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const start = jsonText.indexOf("{");
    const end = jsonText.lastIndexOf("}");
    if (start < 0 || end < start) return null;
    const parsed = LlmClaims.safeParse(JSON.parse(jsonText.slice(start, end + 1)));
    if (!parsed.success) return null;
    return parsed.data.claims;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Merge proposed claims into the case, assigning ids and verifiers in code.
 * Returns the newly added claims.
 */
export function mergeClaims(existing: Claim[], proposed: ProposedClaim[], scenario: Case["scenario"]): Claim[] {
  const added: Claim[] = [];
  const now = Date.now();
  // Replace vague deterministic claims with more specific LLM wording for the same id? Keep first; demo stability wins.
  for (const p of proposed) {
    const id = claimIdFor(p.kind, p.text, scenario);
    if (existing.some((c) => c.id === id)) continue;
    added.push({
      id,
      text: p.text.trim(),
      kind: p.kind,
      verifier: verifierFor(p.kind, p.text, scenario),
      status: "open",
      evidenceIds: [],
    });
  }
  return added;
}
