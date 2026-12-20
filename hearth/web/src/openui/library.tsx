import {
  action,
  createLibrary,
  defineAction,
  defineComponent,
  useRenderNode,
  useTriggerAction,
  type ActionPlan,
} from "@openuidev/react-lang";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "zod/v4";
import type { Case, Claim, ClaimStatus, CostState, GenRole, Verdict } from "../types";
import { clockTime, formatCost, timeAgo } from "../lib/placeholders";
import { useHearthUi } from "./context";

/**
 * Browser OpenUI component library (BUILD_SPEC §8). Names and zod schemas mirror
 * server/src/ui/library.ts exactly. Components read live case state from HearthUiContext:
 * the LLM decides WHICH components to show, the code supplies every number and fact.
 */

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  const clean = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 2))].sort((a, b) => b.length - a.length);
  if (clean.length === 0) return <>{text}</>;
  const re = new RegExp(`(${clean.map(escapeRe).join("|")})`, "gi");
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="hl">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

const FLAG_META: Record<string, { icon: string; label: string }> = {
  payment: { icon: "💳", label: "Payment demand" },
  threat: { icon: "⚖️", label: "Threat" },
  secrecy: { icon: "🤫", label: "Secrecy" },
  urgency: { icon: "⏰", label: "Urgency" },
  authority: { icon: "🏛️", label: "Fake authority" },
};

const CLAIM_STATUS: Record<ClaimStatus, { label: string; cls: string }> = {
  open: { label: "Open", cls: "open" },
  checking: { label: "Checking…", cls: "checking" },
  contradicted: { label: "Contradicted", cls: "contradicted" },
  supported: { label: "Supported", cls: "supported" },
  unverifiable: { label: "Couldn't verify", cls: "unverifiable" },
};

const VERDICT_META: Record<string, { label: string; cls: string }> = {
  LISTENING: { label: "Listening", cls: "listening" },
  INVESTIGATING: { label: "Family is checking", cls: "investigating" },
  HOLD: { label: "HOLD — don't pay anything", cls: "hold" },
  SCAM_CONFIRMED: { label: "Scam confirmed", cls: "scam" },
  SAFE_LEGIT: { label: "Legitimate — call the real IRS", cls: "safe" },
  CLOSED: { label: "Closed — you're safe", cls: "closed" },
};

const RECEIPT_STATE: Record<CostState, string> = {
  billed: "billed",
  "cached-not-charged": "cached · not charged",
  pending: "pending",
  "timeout-may-have-charged": "timeout · may have charged",
  "fixture-not-billed": "fixture · not billed",
};

function verifierText(cl: Pick<Claim, "verifier">, family: { papa: string; rohan: string }): string {
  switch (cl.verifier) {
    case "monid":
      return "Monid is checking";
    case "family:papa":
      return `${family.papa} is checking`;
    case "family:rohan":
      return `${family.rohan} checked in`;
    case "rule":
      return "Hearth safety rule";
    default:
      return "Unassigned";
  }
}

function ReceiptView({ provider, cost, runId, state }: { provider: string; cost: number; runId: string; state: CostState }) {
  const fixture = state === "fixture-not-billed";
  return (
    <div className={`c-receipt rs-${state}${fixture ? " is-fixture" : ""}`} title={fixture ? "Fixture run: synthetic data, no Monid credit was spent" : "Receipt from Monid billing data"}>
      <span className="c-receipt-icon" aria-hidden>
        🧾
      </span>
      <span className="c-receipt-main">
        <strong>{provider || "Monid"}</strong>
        <span className="c-receipt-run">run {runId || "—"}</span>
      </span>
      <span className="c-receipt-cost">{formatCost(cost)}</span>
      <span className="c-receipt-state">{RECEIPT_STATE[state] ?? state}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Leaf components
// ---------------------------------------------------------------------------
const BigMessage = defineComponent({
  name: "BigMessage",
  description: "Large calm headline and optional subtitle. One idea per screen.",
  props: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    lang: z.string().optional(),
  }),
  component: ({ props }) => (
    <section className="c-bigmsg">
      <h1 className="c-bigmsg-title" lang={props.lang || undefined}>
        {props.title}
      </h1>
      {props.subtitle ? <p className="c-bigmsg-sub">{props.subtitle}</p> : null}
    </section>
  ),
});

const LiveTranscript = defineComponent({
  name: "LiveTranscript",
  description: "Live call transcript bound to the case; words in `highlight` turn red as they are heard.",
  props: z.object({
    bindsTo: z.literal("transcript").optional(),
    highlight: z.array(z.string()).optional(),
  }),
  component: ({ props }) => {
    const { caseData } = useHearthUi();
    const live = caseData?.transcript;
    const segs = live?.segments ?? [];
    const terms = [...(props.highlight ?? []), ...(caseData?.redFlags ?? []).map((f) => f.phrase)];
    const shown = segs.slice(-5);
    const liveText = (live?.live ?? "").trim();
    return (
      <div className="c-transcript" aria-live="polite">
        <div className="c-transcript-head">
          <span className="dot-live" aria-hidden /> Live call transcript
          <span className="c-transcript-src">speakerphone + laptop mic</span>
        </div>
        <div className="c-transcript-lines">
          {shown.length === 0 && !liveText ? <div className="c-muted">Waiting for the call audio…</div> : null}
          {shown.map((s, i) => (
            <p key={`${s.t}-${i}`} className={`c-seg c-seg-${s.source}`}>
              <Highlighted text={s.text} terms={terms} />
              {s.source === "monid-stt" ? (
                <span className="c-seg-badge" title={`Accurate speech-to-text from Monid${s.runId ? ` · run ${s.runId}` : ""}`}>
                  accurate
                </span>
              ) : null}
            </p>
          ))}
          {liveText ? (
            <p className="c-seg c-seg-live">
              <Highlighted text={liveText} terms={terms} />
            </p>
          ) : null}
        </div>
      </div>
    );
  },
});

const RedFlagList = defineComponent({
  name: "RedFlagList",
  description: "Scam warning phrases detected in the call by deterministic rules.",
  props: z.object({
    flags: z.array(z.object({ phrase: z.string(), kind: z.enum(["urgency", "secrecy", "payment", "threat", "authority"]) })),
  }),
  component: ({ props }) => {
    const { caseData } = useHearthUi();
    const live = caseData?.redFlags ?? [];
    const source = live.length > 0 ? live : props.flags;
    const seen = new Set<string>();
    const flags: { phrase: string; kind: string }[] = [];
    for (const f of source) {
      const k = f.phrase.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      flags.push({ phrase: f.phrase, kind: f.kind });
    }
    flags.sort((a, b) => (a.kind === "payment" ? -1 : 0) - (b.kind === "payment" ? -1 : 0));
    const shown = flags.slice(0, 9);
    return (
      <div className="c-flags">
        <div className="c-flags-head">
          <span aria-hidden>🚩</span> Scam warning signs <span className="c-count">{flags.length}</span>
        </div>
        {shown.length === 0 ? (
          <div className="c-muted">None heard yet.</div>
        ) : (
          <ul className="c-flags-list">
            {shown.map((f) => {
              const meta = FLAG_META[f.kind] ?? { icon: "🚩", label: f.kind };
              return (
                <li key={f.phrase} className={`c-flag fk-${f.kind}`}>
                  <span className="c-flag-phrase">“{f.phrase}”</span>
                  <span className="c-flag-kind">
                    <span aria-hidden>{meta.icon}</span> {meta.label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  },
});

const ClaimCard = defineComponent({
  name: "ClaimCard",
  description: "One claim from the call with its live verification status. claimId must come from the case summary.",
  props: z.object({
    claimId: z.string(),
    text: z.string(),
    status: z.enum(["open", "checking", "contradicted", "supported", "unverifiable"]),
    verifierLabel: z.string(),
  }),
  component: ({ props }) => {
    const { caseData, household } = useHearthUi();
    const live = caseData?.claims.find((cl) => cl.id === props.claimId);
    if (caseData && !live) return null; // claim does not exist in this case yet — never show an invented one
    const text = live ? live.text : props.text;
    const status = (live ? live.status : props.status) as ClaimStatus;
    const verifier = live ? verifierText(live, household.family) : props.verifierLabel;
    const meta = CLAIM_STATUS[status] ?? CLAIM_STATUS.open;
    const decidedBy = live?.decidedBy ? live.decidedBy.replace(/^safety-rule:/, "Hearth safety rule ").replace(/^monid:/, "Monid · ").replace("papa+real-irs", "Papa + real IRS call") : "";
    return (
      <article className={`c-claim cs-${meta.cls}`}>
        <div className="c-claim-top">
          <span className="c-claim-label">Claim</span>
          <span className={`c-status-pill st-${meta.cls}`}>
            {meta.cls === "checking" ? <span className="pulse-dot" aria-hidden /> : null}
            {meta.label}
          </span>
        </div>
        <p className="c-claim-text">“{text}”</p>
        <div className="c-claim-foot">
          <span className="c-claim-verifier">{verifier}</span>
          {decidedBy ? <span className="c-claim-by">{decidedBy}</span> : null}
        </div>
      </article>
    );
  },
});

const Receipt = defineComponent({
  name: "Receipt",
  description: "Receipt for one Monid run, filled from billing data.",
  props: z.object({
    provider: z.string(),
    cost: z.number(),
    runId: z.string(),
    state: z.enum(["billed", "cached-not-charged", "pending", "timeout-may-have-charged", "fixture-not-billed"]),
  }),
  component: ({ props }) => <ReceiptView provider={props.provider} cost={props.cost} runId={props.runId} state={props.state as CostState} />,
});

const ReceiptProps = z.object({
  provider: z.string(),
  cost: z.number(),
  runId: z.string(),
  state: z.enum(["billed", "cached-not-charged", "pending", "timeout-may-have-charged", "fixture-not-billed"]),
});

const EvidenceCard = defineComponent({
  name: "EvidenceCard",
  description: "One piece of outside evidence with its Monid receipt. evidenceId must come from the case summary.",
  props: z.object({
    evidenceId: z.string(),
    summary: z.string(),
    source: z.string().optional(),
    // Display fallback only (live receipts always come from the case). Models often pass a
    // `Receipt(...)` component ref here, so accept either an object or that component ref.
    receipt: z.any().optional(),
  }),
  component: ({ props }) => {
    const { caseData } = useHearthUi();
    const live = caseData?.evidence.find((e) => e.id === props.evidenceId);
    if (caseData && !live) return null; // evidence has not arrived — never fake it
    if (live) {
      const state: CostState = live.monid.fixture ? "fixture-not-billed" : live.monid.costState;
      const fixture = live.monid.fixture || state === "fixture-not-billed";
      const cost = live.monid.costActual ?? live.monid.priceQuoted;
      return (
        <article className={`c-evidence${fixture ? " is-fixture" : ""}`}>
          <div className="c-evidence-top">
            <span className="c-evidence-label">Evidence</span>
            {fixture ? <span className="c-fixture-chip" title="Synthetic fixture data — no Monid credit was spent">SIMULATED FIXTURE · not billed</span> : null}
          </div>
          <p className="c-evidence-summary">{live.summary}</p>
          <div className="c-evidence-foot">
            {live.sourceUrl ? (
              <a className="c-source-link" href={live.sourceUrl} target="_blank" rel="noreferrer">
                {live.sourceLabel ?? live.monid.provider} ↗
              </a>
            ) : (
              <span className="c-source">{live.sourceLabel ?? live.monid.provider}</span>
            )}
            {live.monid.tag ? <span className="c-tag">{live.monid.tag}</span> : null}
          </div>
          <ReceiptView provider={live.monid.provider} cost={cost} runId={live.monid.runId} state={state} />
        </article>
      );
    }
    // Preview only (no live case): show the authored card with an honest fixture label when relevant.
    const pr: z.infer<typeof ReceiptProps> =
      props.receipt && typeof props.receipt === "object" && "state" in props.receipt
        ? props.receipt
        : { provider: "Monid", cost: 0, runId: "—", state: "pending" };
    const fixture = pr.state === "fixture-not-billed";
    return (
      <article className={`c-evidence${fixture ? " is-fixture" : ""}`}>
        <div className="c-evidence-top">
          <span className="c-evidence-label">Evidence</span>
          {fixture ? <span className="c-fixture-chip">SIMULATED FIXTURE · not billed</span> : null}
        </div>
        <p className="c-evidence-summary">{props.summary}</p>
        <div className="c-evidence-foot">{props.source ? <span className="c-source">{props.source}</span> : null}</div>
        <ReceiptView provider={pr.provider} cost={pr.cost} runId={pr.runId} state={pr.state as CostState} />
      </article>
    );
  },
});

const ActionButton = defineComponent({
  name: "ActionButton",
  description: "A big tap/click button. Writes an @Action as its third argument.",
  props: z.object({
    label: z.string(),
    variant: z.enum(["primary", "danger", "safe"]),
    action: action().optional(),
  }),
  component: ({ props }) => {
    const triggerAction = useTriggerAction();
    const plan = props.action as unknown as ActionPlan | undefined;
    const steps = plan && Array.isArray(plan.steps) ? plan.steps.length : 0;
    const onClick = () => {
      if (!plan || steps === 0) return;
      void triggerAction(props.label, undefined, plan);
    };
    return (
      <button type="button" className={`c-action c-action-${props.variant}`} disabled={steps === 0} onClick={onClick}>
        {props.label}
      </button>
    );
  },
});

const CheckTask = defineComponent({
  name: "CheckTask",
  description: "A claim only this family member can check, shown as a short checklist.",
  props: z.object({
    title: z.string(),
    steps: z.array(z.string()),
    doneAction: action().optional(),
  }),
  component: ({ props }) => {
    const triggerAction = useTriggerAction();
    const plan = props.doneAction as unknown as ActionPlan | undefined;
    const steps = plan && Array.isArray(plan.steps) ? plan.steps.length : 0;
    const [done, setDone] = useState(false);
    return (
      <section className={`c-task${done ? " is-done" : ""}`}>
        <div className="c-task-head">
          <span className="c-task-label">Only you can check this</span>
          <h2 className="c-task-title">{props.title}</h2>
        </div>
        <ol className="c-task-steps">
          {props.steps.map((s, i) => (
            <li key={i}>
              <span className="c-task-num" aria-hidden>
                {i + 1}
              </span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
        {steps > 0 ? (
          <button
            type="button"
            className="c-task-done"
            onClick={() => {
              setDone(true);
              if (plan) void triggerAction("Marked the check as done", undefined, plan);
            }}
          >
            {done ? "✓ Marked as checked" : "✓ Mark this check as done"}
          </button>
        ) : null}
      </section>
    );
  },
});

const SimulatedLookup = defineComponent({
  name: "SimulatedLookup",
  description: "Clearly-labelled SIMULATED account lookup card; the person taps to reveal the value.",
  props: z.object({
    title: z.string(),
    label: z.string(),
    value: z.string(),
    disclaimer: z.string(),
  }),
  component: ({ props }) => {
    const [revealed, setRevealed] = useState(false);
    return (
      <section className={`c-lookup${revealed ? " is-revealed" : ""}`} aria-label="Simulated lookup">
        <div className="c-lookup-ribbon">SIMULATED · demo only</div>
        <h3 className="c-lookup-title">{props.title}</h3>
        <div className="c-lookup-row">
          <span className="c-lookup-label">{props.label}</span>
          {revealed ? (
            <strong className="c-lookup-value">{props.value}</strong>
          ) : (
            <button type="button" className="c-lookup-reveal" onClick={() => setRevealed(true)}>
              Tap to reveal (simulated)
            </button>
          )}
        </div>
        <p className="c-lookup-disclaimer">{props.disclaimer}</p>
      </section>
    );
  },
});

const VoiceNoteButton = defineComponent({
  name: "VoiceNoteButton",
  description: "Hold-to-record voice note that plays on grandma's TV.",
  props: z.object({
    prompt: z.string(),
    target: z.literal("tv"),
  }),
  component: ({ props }) => {
    const { requestVoiceNote } = useHearthUi();
    return (
      <section className="c-voice">
        <p className="c-voice-prompt">{props.prompt}</p>
        <button type="button" className="c-voice-btn" disabled={!requestVoiceNote} onClick={() => requestVoiceNote?.()}>
          <span className="c-voice-mic" aria-hidden>
            🎙️
          </span>
          I'm here — send a voice note
        </button>
      </section>
    );
  },
});

const VerdictBanner = defineComponent({
  name: "VerdictBanner",
  description: "Current verdict and the code-computed reasons. Numbers and reasons are supplied live by the case.",
  props: z.object({
    verdict: z.enum(["LISTENING", "INVESTIGATING", "HOLD", "SCAM_CONFIRMED", "SAFE_LEGIT", "CLOSED"]),
    reasons: z.array(z.string()),
  }),
  component: ({ props }) => {
    const { caseData } = useHearthUi();
    const verdict: string = caseData?.status ?? props.verdict;
    const liveReasons = caseData?.reasons ?? [];
    const reasons = caseData ? (liveReasons.length > 0 ? liveReasons : props.reasons) : props.reasons;
    const meta = VERDICT_META[verdict] ?? { label: verdict, cls: "listening" };
    const unique = [...new Set(reasons)].slice(0, 5);
    return (
      <section className={`c-verdict vs-${meta.cls}`} aria-label={`Verdict: ${meta.label}`}>
        <div className="c-verdict-head">
          <span className="c-verdict-kicker">Verdict</span>
          <span className={`c-status-pill st-${meta.cls}`}>{meta.label}</span>
        </div>
        {unique.length > 0 ? (
          <ul className="c-verdict-reasons">
            {unique.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  },
});

const StepCountdown = defineComponent({
  name: "StepCountdown",
  description: "Countdown timer for one urgent step, e.g. Hang up now.",
  props: z.object({
    label: z.string(),
    seconds: z.number(),
  }),
  component: ({ props }) => {
    const { now } = useHearthUi();
    const startRef = useRef<number>(Date.now());
    const total = Math.max(1, Math.round(props.seconds));
    const elapsed = Math.max(0, Math.floor((now - startRef.current) / 1000));
    const remaining = Math.max(0, total - elapsed);
    const pct = Math.max(0, Math.min(100, (remaining / total) * 100));
    const mm = Math.floor(remaining / 60);
    const ss = remaining % 60;
    return (
      <div className={`c-countdown${remaining === 0 ? " is-done" : ""}`} role="timer" aria-label={`${props.label}: ${remaining} seconds`}>
        <div className="c-countdown-row">
          <span className="c-countdown-label">{props.label}</span>
          <span className="c-countdown-time">{remaining === 0 ? "Time's up" : `${mm}:${String(ss).padStart(2, "0")}`}</span>
        </div>
        <div className="c-countdown-bar" aria-hidden>
          <div className="c-countdown-fill" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  },
});

const FamilyPresence = defineComponent({
  name: "FamilyPresence",
  description: "Who is here and what each family member is doing right now (live from the case).",
  props: z.object({
    members: z.array(z.object({ name: z.string(), state: z.string() })),
  }),
  component: ({ props }) => {
    const { caseData, household } = useHearthUi();
    const live = caseData?.presence ?? [];
    const members = live.length > 0 ? live : props.members;
    return (
      <div className="c-presence" aria-label="Family presence">
        <div className="c-presence-head">
          <span aria-hidden>🏠</span> Family <span className="c-count">{members.length}</span>
        </div>
        <ul className="c-presence-list">
          {members.map((m) => {
            const isGrandma = m.name === household.family.grandma || m.name === household.name;
            const isPapa = m.name === household.family.papa;
            const initials = m.name.slice(0, 1).toUpperCase();
            return (
              <li key={m.name} className={`c-person${isGrandma ? " p-grandma" : isPapa ? " p-papa" : " p-rohan"}`}>
                <span className="c-person-avatar" aria-hidden>
                  {initials}
                </span>
                <span className="c-person-text">
                  <strong>{m.name}</strong>
                  <span>{m.state}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  },
});

const Timeline = defineComponent({
  name: "Timeline",
  description: "Chronological case timeline (code supplies the live events).",
  props: z.object({
    events: z.array(z.object({ t: z.number(), text: z.string() })),
  }),
  component: ({ props }) => {
    const { caseData, now } = useHearthUi();
    const live = caseData?.timeline ?? [];
    const events = live.length > 0 ? live : props.events;
    const shown = events.slice(-10);
    return (
      <div className="c-timeline">
        <div className="c-timeline-head">
          <span aria-hidden>🕒</span> Case timeline
        </div>
        {shown.length === 0 ? (
          <div className="c-muted">Nothing yet.</div>
        ) : (
          <ol className="c-timeline-list">
            {shown.map((e, i) => (
              <li key={`${e.t}-${i}`} className={e.t ? "" : "is-placeholder"}>
                <span className="c-timeline-t" title={e.t ? new Date(e.t).toLocaleString() : ""}>
                  {e.t ? timeAgo(e.t, now) : "—"}
                </span>
                <span className="c-timeline-text">{e.text}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  },
});

const ReportDraft = defineComponent({
  name: "ReportDraft",
  description: "Pre-filled FTC or TIGTA scam report draft; fields are filled live from the case.",
  props: z.object({
    agency: z.enum(["FTC", "TIGTA"]),
    fields: z.array(z.object({ k: z.string(), v: z.string() })),
    url: z.string(),
  }),
  component: ({ props }) => {
    const { caseData } = useHearthUi();
    const live = caseData?.reports?.[props.agency];
    const fields = live && live.fields.length > 0 ? live.fields : props.fields;
    const url = (live?.url || props.url || "").trim();
    return (
      <article className="c-report">
        <div className="c-report-head">
          <span className="c-report-agency">{props.agency}</span>
          <span className="c-report-title">{props.agency === "FTC" ? "FTC scam report" : "TIGTA IRS-impersonation report"}</span>
          <span className="c-draft-chip">DRAFT · not filed</span>
        </div>
        <dl className="c-report-fields">
          {fields.map((f, i) => (
            <div key={i} className="c-report-row">
              <dt>{f.k}</dt>
              <dd>{f.v}</dd>
            </div>
          ))}
        </dl>
        {url ? (
          <a className="c-report-link" href={url} target="_blank" rel="noreferrer">
            {props.agency === "FTC" ? "File at reportfraud.ftc.gov ↗" : "File at TIGTA (treasury.gov) ↗"}
          </a>
        ) : null}
      </article>
    );
  },
});

const CostMeter = defineComponent({
  name: "CostMeter",
  description: "Monid spend for this case against its budget, with wallet balance (live from the case).",
  props: z.object({
    spent: z.number(),
    budget: z.number(),
    wallet: z.number().optional(),
  }),
  component: ({ props }) => {
    const { caseData, wallet } = useHearthUi();
    const spent = caseData?.monid.spentUsd ?? props.spent;
    const budget = caseData?.monid.budgetUsd ?? props.budget;
    const walletBalance = caseData?.monid.walletNow ?? props.wallet ?? wallet?.balance ?? undefined;
    const pct = budget > 0 ? Math.max(0, Math.min(100, (spent / budget) * 100)) : 0;
    const simulated = wallet?.simulated ?? !wallet?.live;
    return (
      <div className="c-cost">
        <div className="c-cost-head">
          <span className="c-cost-title">
            <span aria-hidden>🪙</span> Monid spend <span className="c-cost-num">{formatCost(spent)}</span> of <span className="c-cost-num">{formatCost(budget)}</span>
          </span>
          {walletBalance !== undefined && walletBalance !== null ? (
            <span className={`c-wallet${simulated ? " is-sim" : ""}`}>
              wallet {formatCost(walletBalance)}
              {simulated ? <em>simulated</em> : null}
            </span>
          ) : null}
        </div>
        <div className="c-cost-bar" aria-hidden>
          <div className="c-cost-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="c-cost-evidence">
          Evidence from {caseData?.evidence.length ?? 0} source{(caseData?.evidence.length ?? 0) === 1 ? "" : "s"} · {formatCost(spent)}
          {caseData && caseData.evidence.some((e) => e.monid.fixture) ? <span className="c-fixture-chip">simulated fixtures · not billed</span> : null}
        </div>
        {simulated ? <div className="c-cost-note">Fixture mode — simulated wallet, nothing billed.</div> : null}
      </div>
    );
  },
});

const MonidTimeline = defineComponent({
  name: "MonidTimeline",
  description: "Monid discover → inspect → run → webhook timeline (live from the case).",
  props: z.object({
    steps: z.array(
      z.object({
        need: z.string(),
        phase: z.enum(["discover", "inspect", "run", "webhook"]),
        provider: z.string().optional(),
        price: z.number().optional(),
        ms: z.number().optional(),
      }),
    ),
  }),
  component: ({ props }) => {
    const { caseData } = useHearthUi();
    const live = caseData?.monidTimeline ?? [];
    type StepView = { id: string; needId: string; phase: "discover" | "inspect" | "run" | "webhook"; provider?: string; price?: number; ms?: number; fixture?: boolean; t: number };
    const steps: StepView[] = live.length > 0 ? live : props.steps.map((s, i) => ({ id: `p${i}`, needId: s.need, phase: s.phase, provider: s.provider, price: s.price, ms: s.ms, fixture: false, t: 0 }));
    const shown = steps.slice(-12);
    return (
      <div className="c-monidtl">
        <div className="c-monidtl-head">
          <span aria-hidden>🛰️</span> Monid timeline <span className="c-count">{steps.length}</span>
        </div>
        {shown.length === 0 ? (
          <div className="c-muted">No Monid runs yet.</div>
        ) : (
          <ol className="c-monidtl-list">
            {shown.map((s) => (
              <li key={s.id} className={`c-monidtl-step ph-${s.phase}${s.fixture ? " is-fixture" : ""}`}>
                <span className="c-phase">{s.phase}</span>
                <span className="c-need">{s.needId}</span>
                <span className="c-prov">
                  {s.provider ?? ""}
                  {s.price !== undefined ? ` · ${formatCost(s.price)}` : ""}
                  {s.ms !== undefined ? ` · ${s.ms}ms` : ""}
                </span>
                {s.fixture ? <span className="c-fixture-chip">fixture</span> : null}
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  },
});

const CodePane = defineComponent({
  name: "CodePane",
  description: "Shows the generated OpenUI Lang for a role.",
  props: z.object({
    role: z.string(),
    oui: z.string(),
  }),
  component: ({ props }) => (
    <div className="c-codepane">
      <div className="c-codepane-head">
        <span className="c-codepane-role">{props.role}</span>
      </div>
      <pre className="c-codepane-code">{props.oui}</pre>
    </div>
  ),
});

const FrameCard = defineComponent({
  name: "FrameCard",
  description: "Photo-frame card, 1280x800, huge type, no buttons. At most 15 words.",
  props: z.object({
    headline: z.string(),
    body: z.string(),
    footer: z.string().optional(),
  }),
  component: ({ props }) => (
    <div className="c-framecard">
      <h1 className="c-framecard-headline">{props.headline}</h1>
      <p className="c-framecard-body">{props.body}</p>
      {props.footer ? <footer className="c-framecard-footer">{props.footer}</footer> : null}
    </div>
  ),
});

const Screen = defineComponent({
  name: "Screen",
  description: "Root of every Hearth screen. tone sets the palette: calm, alert, danger or safe.",
  props: z.object({
    tone: z.enum(["calm", "alert", "danger", "safe"]),
    children: z.array(
      z.union([
        BigMessage.ref,
        LiveTranscript.ref,
        RedFlagList.ref,
        ClaimCard.ref,
        EvidenceCard.ref,
        ActionButton.ref,
        CheckTask.ref,
        SimulatedLookup.ref,
        VoiceNoteButton.ref,
        VerdictBanner.ref,
        StepCountdown.ref,
        FamilyPresence.ref,
        Timeline.ref,
        ReportDraft.ref,
        CostMeter.ref,
        MonidTimeline.ref,
        CodePane.ref,
        FrameCard.ref,
        Receipt.ref,
      ]),
    ),
  }),
  component: ({ props, renderNode }) => {
    const rendered = renderNode(props.children);
    return (
      <div className={`hearth-screen tone-${props.tone}`} data-tone={props.tone} data-hearth-screen="1">
        {rendered as ReactNode}
      </div>
    );
  },
});

// ---------------------------------------------------------------------------
// Custom actions (BUILD_SPEC §8) — must mirror the server exactly.
// ---------------------------------------------------------------------------
export const StartCase = defineAction({ name: "StartCase", description: "Start a new Hearth case (grandma's big button)", params: z.object({}) });
export const BalanceChecked = defineAction({ name: "BalanceChecked", description: "Papa checked the IRS balance; amount is the balance due in dollars", params: z.object({ amount: z.number() }) });
export const VerdictScam = defineAction({ name: "VerdictScam", description: "Papa's verdict: this is a scam", params: z.object({}) });
export const VerdictLegit = defineAction({ name: "VerdictLegit", description: "Papa marks the contact legitimate (SAFE_LEGIT still needs ConfirmRealIrs)", params: z.object({}) });
export const ConfirmRealIrs = defineAction({ name: "ConfirmRealIrs", description: "Family confirmed through the real IRS number 800-829-1040", params: z.object({}) });
export const ApproveMonid = defineAction({ name: "ApproveMonid", description: "Papa approves an extra Monid investigation need", params: z.object({ runPlanId: z.string() }) });
export const CheckinSafe = defineAction({ name: "CheckinSafe", description: "Rohan checks in: I'm safe", params: z.object({}) });
export const SendVoiceNote = defineAction({ name: "SendVoiceNote", description: "Open the voice-note recorder for grandma's TV", params: z.object({}) });
export const EndCallConfirmed = defineAction({ name: "EndCallConfirmed", description: "Grandma confirms she hung up the call", params: z.object({}) });
export const CallMom = defineAction({ name: "CallMom", description: "Call Mom's phone", params: z.object({}) });

export const hearthLibrary = createLibrary({
  id: "hearth",
  root: "Screen",
  components: [
    Screen,
    BigMessage,
    LiveTranscript,
    RedFlagList,
    ClaimCard,
    EvidenceCard,
    Receipt,
    ActionButton,
    CheckTask,
    SimulatedLookup,
    VoiceNoteButton,
    VerdictBanner,
    StepCountdown,
    FamilyPresence,
    Timeline,
    ReportDraft,
    CostMeter,
    MonidTimeline,
    CodePane,
    FrameCard,
  ],
  actions: [StartCase, BalanceChecked, VerdictScam, VerdictLegit, ConfirmRealIrs, ApproveMonid, CheckinSafe, SendVoiceNote, EndCallConfirmed, CallMom],
});

/** Components each generation role may use (mirror of server ROLE_COMPONENTS). */
export const ROLE_COMPONENTS: Record<GenRole, string[]> = {
  tv: ["BigMessage", "LiveTranscript", "RedFlagList", "EvidenceCard", "Receipt", "ActionButton", "VerdictBanner", "StepCountdown", "FamilyPresence"],
  "gma-phone": ["BigMessage", "ActionButton", "VerdictBanner", "FamilyPresence", "StepCountdown"],
  papa: ["BigMessage", "LiveTranscript", "RedFlagList", "ClaimCard", "EvidenceCard", "Receipt", "ActionButton", "CheckTask", "SimulatedLookup", "VerdictBanner", "CostMeter", "FamilyPresence"],
  rohan: ["BigMessage", "ActionButton", "VoiceNoteButton", "VerdictBanner", "StepCountdown", "FamilyPresence"],
  ipad: ["BigMessage", "ClaimCard", "EvidenceCard", "Receipt", "VerdictBanner", "FamilyPresence", "Timeline", "ReportDraft", "CostMeter", "FrameCard"],
  frame: ["BigMessage", "FrameCard"],
};

const ALL_COMPONENTS = Object.keys(hearthLibrary.components);
const roleLibs = new Map<string, typeof hearthLibrary>();

/** Role-restricted library (same derivation as the server: library.extend({ components: { remove } })). */
export function libraryForRole(role: string): typeof hearthLibrary {
  const cached = roleLibs.get(role);
  if (cached) return cached;
  const allowed = ROLE_COMPONENTS[role as GenRole];
  if (!allowed) {
    roleLibs.set(role, hearthLibrary);
    return hearthLibrary;
  }
  const allow = new Set(["Screen", ...allowed]);
  const remove = ALL_COMPONENTS.filter((name) => !allow.has(name));
  const lib = hearthLibrary.extend({ components: { remove } }) as unknown as typeof hearthLibrary;
  roleLibs.set(role, lib);
  return lib;
}

export { Screen, BigMessage, LiveTranscript, RedFlagList, ClaimCard, EvidenceCard, Receipt, ActionButton, CheckTask, SimulatedLookup, VoiceNoteButton, VerdictBanner, StepCountdown, FamilyPresence, Timeline, ReportDraft, CostMeter, MonidTimeline, CodePane, FrameCard };
