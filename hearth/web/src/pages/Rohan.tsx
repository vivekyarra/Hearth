import { useState } from "react";
import { Brand, ConnectionDot, NotifyToast, NotPaired, StatusPill } from "../components/Common";
import { VoiceRecorder } from "../components/VoiceRecorder";
import { docFor, readStoredToken, useHub } from "../lib/hub";
import { DEFAULT_HOUSEHOLD, type HouseholdInfo } from "../lib/placeholders";
import { HearthRenderer } from "../openui/HearthRenderer";

function householdOf(config: { household: HouseholdInfo } | null): HouseholdInfo {
  return config?.household ?? DEFAULT_HOUSEHOLD;
}

export function Rohan() {
  const [token] = useState(() => readStoredToken("rohan").token);
  const hub = useHub({ roleKey: "rohan" });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [lastSent, setLastSent] = useState<string | null>(null);
  const household = householdOf(hub.config);

  if (!token) {
    return (
      <div className="device-page rohan-page">
        <NotPaired title="Rohan's phone isn't paired yet" detail="On the laptop, open /pair and scan the QR code for “Phone 4 · Rohan”. Then keep this page open." />
      </div>
    );
  }

  const c = hub.caseData;
  const doc = docFor(c, "rohan");
  const active = Boolean(c && c.status !== "CLOSED");
  const closed = c?.status === "CLOSED";
  const status = c?.status ?? null;
  const checkedIn = Boolean(c?.familyActions.some((a) => a.type === "checkin_safe"));
  const notesSent = c?.voiceNotes.length ?? 0;

  const onAction = (type: string, params: Record<string, unknown>) => {
    void hub.sendAction(type, params);
  };

  return (
    <div className={`device-page rohan-page${active ? " is-active" : ""}`}>
      <header className="device-top rohan-top">
        <Brand small />
        <div className="device-top-right">
          {status ? <StatusPill status={status} /> : <span className="pill pill-muted">Standby</span>}
          <ConnectionDot connected={hub.connected} label="" />
        </div>
      </header>

      <NotifyToast notify={hub.notify} />

      {hub.status === "pending" ? (
        <div className="gma-loading">
          <span className="spinner" aria-hidden /> Connecting to Hearth…
        </div>
      ) : null}

      {hub.status === "error" ? (
        <NotPaired title="Not paired with Hearth yet" detail={hub.helloError ?? "Open /pair on the laptop and scan Rohan's QR code."} />
      ) : null}

      {hub.status === "ok" && !c ? (
        <main className="rohan-idle">
          <div className="rohan-idle-orb" aria-hidden>
            🏠
          </div>
          <h2>All quiet for now.</h2>
          <p>When Grandma is on a suspicious call, this page wakes up. You'll be able to send her your voice — it plays out loud on her TV.</p>
        </main>
      ) : null}

      {hub.status === "ok" && c && doc?.oui ? (
        <main className="rohan-stage">
          <HearthRenderer
            role="rohan"
            doc={doc}
            stream={hub.stream}
            caseData={c}
            household={household}
            wallet={hub.wallet}
            onAction={onAction}
            onRequestVoiceNote={() => setSheetOpen(true)}
          />
        </main>
      ) : null}

      {closed && c ? (
        <div className="rohan-closed">
          <div className="rohan-closed-icon" aria-hidden>
            ✓
          </div>
          <div>
            <strong>All clear. Grandma hung up — nothing was paid.</strong>
            <span>
              {notesSent > 0 ? `You sent ${notesSent} voice note${notesSent === 1 ? "" : "s"}. ` : ""}
              {lastSent ? "Your last note played on her TV." : "Thank you for checking in."}
            </span>
          </div>
        </div>
      ) : null}

      {active && hub.status === "ok" ? (
        <div className="rohan-dock" role="group" aria-label="Rohan's quick actions">
          <button type="button" className="rohan-dock-mic" onClick={() => setSheetOpen(true)}>
            <span aria-hidden>🎙️</span> I'm here — send a voice note
          </button>
          <button
            type="button"
            className={`rohan-dock-check${checkedIn ? " is-done" : ""}`}
            disabled={checkedIn}
            onClick={() => void hub.sendAction("checkin_safe")}
          >
            {checkedIn ? "✓ Checked in: I'm safe" : "Check in: I'm safe"}
          </button>
        </div>
      ) : null}

      {hub.lastResult && !hub.lastResult.ok && hub.lastResult.reason !== "no active case" ? (
        <div className="action-toast" role="alert">
          That action didn't go through: {hub.lastResult.reason ?? "not allowed"}
        </div>
      ) : null}

      <VoiceRecorder
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        socket={hub.socket}
        lang={homesteadLang(hub.config?.household.lang)}
        onSent={(id) => setLastSent(id ?? "sent")}
      />
      <p className="demo-disclosure" style={{ padding: "8px 12px 16px", fontSize: 12, opacity: 0.72, textAlign: "center" }}>
        Simulated scam call (AI voice) · Simulated IRS account lookup
      </p>
    </div>
  );
}

function homesteadLang(lang: string | undefined): string {
  return lang === "hi" ? "hi" : "en";
}
