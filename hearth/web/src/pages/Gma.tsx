import { useEffect, useState } from "react";
import { ConnectionDot, Brand, NotifyToast, NotPaired, StatusPill } from "../components/Common";
import { useHub, docFor, readStoredToken } from "../lib/hub";
import { HearthRenderer } from "../openui/HearthRenderer";
import { DEFAULT_HOUSEHOLD, type HouseholdInfo } from "../lib/placeholders";
import { existingPushSubscription, enablePush, pushSupport } from "../lib/push";

function householdOf(config: { household: HouseholdInfo } | null): HouseholdInfo {
  return config?.household ?? DEFAULT_HOUSEHOLD;
}

function WatchAlertsCard({ hub, household }: { hub: ReturnType<typeof useHub>; household: HouseholdInfo }) {
  const [status, setStatus] = useState<"idle" | "busy" | "on" | "err">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const support = pushSupport();

  useEffect(() => {
    let stop = false;
    void existingPushSubscription().then((sub) => {
      if (!stop && sub) setStatus("on");
    });
    return () => {
      stop = true;
    };
  }, []);

  const enable = async () => {
    setStatus("busy");
    setMsg(null);
    const key = hub.config?.vapidPublicKey ?? "";
    const res = await enablePush(key);
    if (!res.ok || !res.subscription) {
      setStatus("err");
      setMsg(res.error ?? "Could not enable notifications.");
      return;
    }
    hub.socket.emit("push:subscribe", { subscription: res.subscription }, (ack: unknown) => {
      const a = ack as { ok?: boolean; error?: string } | undefined;
      if (a && a.ok === false) {
        setStatus("err");
        setMsg(a.error ?? "The hub rejected the subscription.");
      } else {
        setStatus("on");
        setMsg("This phone will buzz with “🔥 Pause. Don't pay anything.” when a call looks dangerous.");
      }
    });
  };

  if (status === "on") {
    return (
      <div className="gma-push is-on">
        <span className="gma-push-icon" aria-hidden>
          🔔
        </span>
        <div>
          <strong>Watch alerts are on</strong>
          <span>{msg ?? "This phone (and the watch it mirrors) will get a push when family needs to reach you."}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="gma-push">
      <div className="gma-push-text">
        <strong>🔔 Watch alerts</strong>
        <span>
          {support.supported
            ? "Get a buzz on this phone and your watch when a call looks like a scam."
            : support.reason ?? "This browser can't receive Web Push."}
        </span>
        {msg ? <em className="gma-push-msg">{msg}</em> : null}
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void enable()} disabled={!support.supported || status === "busy"}>
        {status === "busy" ? "Enabling…" : status === "idle" ? "Enable watch alerts" : "Try again"}
      </button>
    </div>
  );
}

export function Gma() {
  const [token] = useState(() => readStoredToken("gma-phone").token);
  const hub = useHub({ roleKey: "gma-phone" });
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [startErr, setStartErr] = useState<string | null>(null);
  const household = householdOf(hub.config);

  useEffect(() => {
    if (!starting) return;
    // If the case appears, stop showing the spinner.
    if (hub.caseData) setStarting(false);
  }, [hub.caseData, starting]);

  if (!token) {
    return (
      <div className="device-page gma-page">
        <NotPaired title="This phone isn't paired yet" detail="On the laptop, open /pair and scan the QR code for “Phone 1 · Martha”. Then keep this page open." />
      </div>
    );
  }

  const c = hub.caseData;
  const doc = docFor(c, "gma-phone");
  const idle = !c || !doc || !doc.oui;
  const status = c?.status ?? null;
  const streamText = hub.stream.text ?? "";
  const viewText = `${streamText} ${doc?.oui ?? ""}`;
  const hasHangupInUi = /EndCallConfirmed/.test(viewText);
  const showBigHangup = status === "SCAM_CONFIRMED" && !hasHangupInUi && !ending;

  const startCase = async () => {
    setStarting(true);
    setStartErr(null);
    const res = await hub.sendAction("start_case");
    if (!res.ok) {
      setStarting(false);
      setStartErr(String(res.reason ?? "Could not start a case."));
    }
  };

  const hangUp = async () => {
    if (ending) return;
    setEnding(true);
    await hub.sendAction("end_call_confirmed").catch(() => {});
    window.setTimeout(() => setEnding(false), 2500);
  };

  const onAction = (type: string, params: Record<string, unknown>) => {
    void hub.sendAction(type, params);
  };

  return (
    <div className={`device-page gma-page${c && c.status !== "CLOSED" ? ` gma-${c.status.toLowerCase()}` : ""}`}>
      <header className="device-top gma-top">
        <Brand small />
        <div className="device-top-right">
          {status ? <StatusPill status={status} /> : <span className="pill pill-muted">Idle</span>}
          <ConnectionDot connected={hub.connected} label="" />
        </div>
      </header>

      <NotifyToast notify={hub.notify} />

      {!c && hub.status !== "ok" && hub.status !== "error" ? (
        <div className="gma-loading">
          <span className="spinner" aria-hidden /> Connecting to Hearth…
        </div>
      ) : null}

      {hub.status === "error" ? (
        <NotPaired title="Not paired with Hearth yet" detail={hub.helloError ?? "Open the pairing page on the laptop and scan this phone's QR code."} />
      ) : null}

      {/* Idle: one huge orange button (BUILD_SPEC §11.2). */}
      {hub.status === "ok" && idle && !starting ? (
        <main className="gma-idle">
          <p className="gma-hello">Hi {household.family.grandma || household.name}.</p>
          <p className="gma-idle-line">If someone on the phone asks you for money or gift cards, tap this once.</p>
          <button type="button" className="gma-start" onClick={() => void startCase()}>
            <span className="gma-start-emoji" aria-hidden>
              🔥
            </span>
            <span className="gma-start-label">Someone is asking for money</span>
            <span className="gma-start-sub">Tap here. Your family will be alerted. Don't pay anything.</span>
          </button>
          {startErr ? (
            <div className="gma-err" role="alert">
              {startErr}
            </div>
          ) : null}
          <p className="gma-idle-foot">Hearth listens only while your family is helping you. Nothing is ever paid for you.</p>
        </main>
      ) : null}

      {starting ? (
        <div className="gma-loading gma-starting" role="status">
          <span className="spinner" aria-hidden />
          <strong>Calling your family…</strong>
          <span>Keep the caller on the line. Don't pay anything.</span>
        </div>
      ) : null}

      {/* Active case: generated OpenUI screen for gma-phone. */}
      {c && !idle ? (
        <main className={`gma-stage${status === "SCAM_CONFIRMED" ? " is-scam" : ""}`}>
          {status === "INVESTIGATING" ? (
            <div className="gma-statusline" role="status">
              <span className="pulse-dot" aria-hidden /> Family is checking…
            </div>
          ) : null}
          <HearthRenderer
            role="gma-phone"
            doc={doc}
            stream={hub.stream}
            caseData={c}
            household={household}
            wallet={hub.wallet}
            onAction={onAction}
          />
        </main>
      ) : null}

      {/* Guaranteed huge red hang-up button at the verdict, even if a generated screen omits it. */}
      {showBigHangup ? (
        <div className="gma-hangup-wrap">
          <button type="button" className="gma-hangup" onClick={() => void hangUp()}>
            <span className="gma-hangup-icon" aria-hidden>
              ☎️
            </span>
            <span className="gma-hangup-label">Hang up now</span>
            <span className="gma-hangup-sub">Tap this after you end the call</span>
          </button>
        </div>
      ) : null}

      {c && c.status === "CLOSED" && !idle ? (
        <div className="gma-again-wrap">
          {starting ? (
            <span className="gma-again-busy">
              <span className="spinner" aria-hidden /> Starting…
            </span>
          ) : (
            <button type="button" className="gma-again" onClick={() => void startCase()}>
              🔥 Someone is asking for money again
            </button>
          )}
          {startErr ? (
            <div className="gma-err" role="alert">
              {startErr}
            </div>
          ) : null}
        </div>
      ) : null}

      {hub.status === "ok" ? (
        <footer className="gma-foot">
          <WatchAlertsCard hub={hub} household={household} />
          <p className="demo-disclosure" style={{ marginTop: 8, fontSize: 12, opacity: 0.72, textAlign: "center" }}>
            Simulated scam call (AI voice) · Simulated IRS account lookup
          </p>
        </footer>
      ) : null}
    </div>
  );
}
