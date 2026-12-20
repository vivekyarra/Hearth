import { useMemo, useState } from "react";
import { Brand, ConnectionDot, NotifyToast, NotPaired, StatusPill } from "../components/Common";
import { docFor, readStoredToken, useHub } from "../lib/hub";
import { useNow } from "../lib/hooks";
import { DEFAULT_HOUSEHOLD, formatCost, type HouseholdInfo } from "../lib/placeholders";
import { HearthRenderer } from "../openui/HearthRenderer";
import type { Case } from "../types";

const FLAG_ICON: Record<string, string> = {
  payment: "💳",
  threat: "⚖️",
  secrecy: "🤫",
  urgency: "⏰",
  authority: "🏛️",
};

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function MiniHighlight({ text, terms }: { text: string; terms: string[] }) {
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

/** Live mini transcript + red flags, always present at the top of Papa's page (BUILD_SPEC §11.3). */
function MiniCall({ c, now }: { c: Case; now: number }) {
  const terms = useMemo(() => c.redFlags.map((f) => f.phrase), [c.redFlags]);
  const segs = c.transcript.segments.slice(-3);
  const live = c.transcript.live.trim();
  const flags: { phrase: string; kind: string }[] = [];
  const seen = new Set<string>();
  for (const f of c.redFlags) {
    const k = f.phrase.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    flags.push({ phrase: f.phrase, kind: f.kind });
  }
  const shownFlags = flags.slice(-8).reverse();
  const lastAt = c.transcript.segments.length ? c.transcript.segments[c.transcript.segments.length - 1].t : c.startedAt;
  const secs = Math.max(0, Math.round((now - lastAt) / 1000));
  return (
    <section className="papa-mini" aria-label="Live call summary">
      <div className="papa-mini-head">
        <span className="papa-mini-title">
          <span className="dot-live" aria-hidden /> Live listen
        </span>
        <span className="papa-mini-meta">
          {c.transcript.segments.length} line{c.transcript.segments.length === 1 ? "" : "s"}
          {c.transcript.segments.length ? ` · updated ${secs < 3 ? "now" : `${secs}s ago`}` : ""}
          {" · "}hearing via speakerphone
        </span>
      </div>
      <div className="papa-mini-transcript" aria-live="polite">
        {segs.length === 0 && !live ? <span className="c-muted">Waiting for the first words…</span> : null}
        {segs.map((s, i) => (
          <p key={`${s.t}-${i}`} className={i === segs.length - 1 && !live ? "is-latest" : ""}>
            <MiniHighlight text={s.text} terms={terms} />
          </p>
        ))}
        {live ? (
          <p className="is-live">
            <MiniHighlight text={live} terms={terms} />
          </p>
        ) : null}
      </div>
      <div className="papa-flags" aria-label="Red flags heard">
        {shownFlags.length === 0 ? (
          <span className="papa-flag-none">No scam warning signs heard yet.</span>
        ) : (
          shownFlags.map((f) => (
            <span key={f.phrase} className={`papa-flag fk-${f.kind}`}>
              <span aria-hidden>{FLAG_ICON[f.kind] ?? "🚩"}</span> “{f.phrase}”
            </span>
          ))
        )}
      </div>
    </section>
  );
}

function householdOf(config: { household: HouseholdInfo } | null): HouseholdInfo {
  return config?.household ?? DEFAULT_HOUSEHOLD;
}

export function Papa() {
  const [token] = useState(() => readStoredToken("papa").token);
  const hub = useHub({ roleKey: "papa" });
  const now = useNow(1000);
  const household = householdOf(hub.config);
  const phoneMom = hub.config?.household.phoneMom || "";
  const [dialError, setDialError] = useState<string | null>(null);

  if (!token) {
    return (
      <div className="device-page papa-page">
        <NotPaired title="Papa's phone isn't paired yet" detail="On the laptop, open /pair and scan the QR code for “Phone 3 · Papa (David)”. Then keep this page open." />
      </div>
    );
  }

  // Before Hearth suspects anything (LISTENING), family phones stay on the calm standby screen.
  const rawCase = hub.caseData;
  const c = rawCase && rawCase.status !== "LISTENING" ? rawCase : null;
  const doc = docFor(c, "papa");
  const active = Boolean(c && c.status !== "CLOSED");
  const closed = c?.status === "CLOSED";
  const status = c?.status ?? null;
  const evidenceSpent = c?.monid.spentUsd ?? 0;
  const nEvidence = c?.evidence.length ?? 0;

  const onAction = (type: string, params: Record<string, unknown>) => {
    void hub.sendAction(type, params);
  };

  const dial = (phone: string, label: string) => {
    setDialError(null);
    if (!phone) {
      setDialError(`No number saved for ${label}.`);
      return;
    }
    window.location.href = `tel:${phone.replace(/[^\d+]/g, "")}`;
  };

  return (
    <div className={`device-page papa-page${active ? " is-active" : ""}`}>
      <header className={`papa-head${active ? " is-warn" : closed ? " is-safe" : ""}`}>
        <div className="papa-head-top">
          <Brand small />
          <div className="device-top-right">
            {status ? <StatusPill status={status} /> : <span className="pill pill-muted">Standby</span>}
            <ConnectionDot connected={hub.connected} label="" />
          </div>
        </div>
        <h1 className="papa-headline">
          {active ? (
            <>
              <span aria-hidden>⚠</span> Mom is on a suspicious call right now
            </>
          ) : closed ? (
            <>
              <span aria-hidden>✓</span> Mom is safe. Nothing was paid.
            </>
          ) : (
            <>Watching over Mom's phone</>
          )}
        </h1>
        {active && c ? (
          <div className="papa-head-stats">
            <span className="papa-stat">
              <strong>{nEvidence}</strong> evidence source{nEvidence === 1 ? "" : "s"}
            </span>
            <span className="papa-stat">
              Monid spend <strong>{formatCost(evidenceSpent)}</strong>
            </span>
          </div>
        ) : null}
      </header>

      <NotifyToast notify={hub.notify} />

      {hub.status === "pending" ? (
        <div className="gma-loading">
          <span className="spinner" aria-hidden /> Connecting to Hearth…
        </div>
      ) : null}

      {hub.status === "error" ? (
        <NotPaired title="Not paired with Hearth yet" detail={hub.helloError ?? "Open /pair on the laptop and scan Papa's QR code."} />
      ) : null}

      {hub.status === "ok" && active && c ? <MiniCall c={c} now={now} /> : null}

      {hub.status === "ok" && c && doc?.oui ? (
        <main className="papa-stage">
          <HearthRenderer
            role="papa"
            doc={doc}
            stream={hub.stream}
            caseData={c}
            household={household}
            wallet={hub.wallet}
            onAction={onAction}
          />
        </main>
      ) : null}

      {hub.status === "ok" && !c ? (
        <main className="papa-idle">
          <div className="papa-idle-icon" aria-hidden>
            🛡️
          </div>
          <h2>All quiet. No suspicious call right now.</h2>
          <p>
            When Hearth hears something that looks like a scam on Mom's phone, this page wakes up with the caller's claims — and the checks only
            you can do.
          </p>
          <div className="papa-idle-facts">
            <span>Family: {household.family.grandma}, {household.family.papa}, {household.family.rohan}</span>
            <span>Mom's phone: {hub.wallet?.simulated ? "Monid fixtures on — nothing billed" : "Monid live"}</span>
          </div>
        </main>
      ) : null}

      {closed && c ? (
        <div className="papa-closed-note">
          <span>The report drafts are ready on the family iPad.</span>
          <a className="btn btn-ghost btn-sm" href="/ipad">
            Open the iPad board →
          </a>
        </div>
      ) : null}

      {active ? (
        <div className="papa-dock" role="group" aria-label="Calls you can make">
          <button type="button" className="btn btn-danger btn-call" onClick={() => dial(phoneMom, "Mom")}>
            📞 Call Mom
          </button>
          <a className="btn btn-safe btn-call" href="tel:8008291040">
            📞 Call the real IRS: 800-829-1040
          </a>
        </div>
      ) : null}

      {dialError ? (
        <div className="action-toast" role="alert">
          {dialError}
        </div>
      ) : null}
      {hub.lastResult && !hub.lastResult.ok && hub.lastResult.reason !== "no active case" ? (
        <div className="action-toast" role="alert">
          That action didn't go through: {hub.lastResult.reason ?? "not allowed"}
        </div>
      ) : null}
      <p className="demo-disclosure" style={{ padding: "8px 12px 16px", fontSize: 12, opacity: 0.72, textAlign: "center" }}>
        Simulated scam call (AI voice) · Simulated IRS account lookup
      </p>
    </div>
  );
}
