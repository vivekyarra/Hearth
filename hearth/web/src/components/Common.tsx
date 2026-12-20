import { useEffect, useState } from "react";
import type { NotificationInfo, Verdict, WalletInfo } from "../types";

export function Brand({ small }: { small?: boolean }) {
  return (
    <span className={`brand${small ? " brand-sm" : ""}`}>
      <span className="brand-flame" aria-hidden>
        🔥
      </span>
      <span className="brand-name">Hearth</span>
    </span>
  );
}

export function NotPaired({ title = "Not paired with Hearth yet", detail }: { title?: string; detail?: string }) {
  return (
    <div className="center-wrap">
      <div className="card notpaired">
        <div className="notpaired-icon" aria-hidden>
          🔗
        </div>
        <h1>{title}</h1>
        <p>{detail ?? "Open the pairing page on the laptop, then scan this device's QR code — or paste its link here."}</p>
        <ol className="notpaired-steps">
          <li>
            On the laptop that runs Hearth, open <a href="/pair">/pair</a>.
          </li>
          <li>Scan this device's QR code with its camera.</li>
          <li>The link carries this device's private token (kept in this browser after the first visit).</li>
        </ol>
        <a className="btn btn-primary" href="/pair">
          Open pairing page
        </a>
      </div>
    </div>
  );
}

export function NotifyToast({ notify, duration = 7000 }: { notify: (NotificationInfo & { seq?: number }) | null; duration?: number }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!notify) return;
    setVisible(true);
    const t = window.setTimeout(() => setVisible(false), duration);
    return () => window.clearTimeout(t);
  }, [notify?.seq, notify?.t, duration, notify]);
  if (!notify || !visible) return null;
  return (
    <div className={`notify-toast nt-${notify.kind}`} role="alert">
      <strong>{notify.title}</strong>
      <span>{notify.body}</span>
    </div>
  );
}

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  LISTENING: { label: "Listening", cls: "listening" },
  INVESTIGATING: { label: "Checking", cls: "investigating" },
  HOLD: { label: "HOLD", cls: "hold" },
  SCAM_CONFIRMED: { label: "Scam confirmed", cls: "scam" },
  SAFE_LEGIT: { label: "Legit", cls: "safe" },
  CLOSED: { label: "Closed", cls: "closed" },
};

export function StatusPill({ status }: { status: Verdict | string | null | undefined }) {
  if (!status) return null;
  const meta = STATUS_LABEL[status] ?? { label: String(status), cls: "listening" };
  return <span className={`status-pill sp-${meta.cls}`}>{meta.label}</span>;
}

export function ModePill({ wallet, live }: { wallet?: WalletInfo | null; live?: boolean }) {
  const simulated = live === undefined ? wallet?.simulated ?? true : !live;
  return (
    <span className={`mode-pill ${simulated ? "is-fixture" : "is-live"}`} title={simulated ? "Synthetic Monid fixtures — no real credit is spent" : "Live Monid — real credit"}>
      {simulated ? "MONID FIXTURES · simulated, not billed" : "MONID LIVE · real credit"}
    </span>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden />
      {label ? <span>{label}</span> : null}
    </div>
  );
}

export function ConnectionDot({ connected, label }: { connected: boolean; label?: string }) {
  return (
    <span className={`conn-dot ${connected ? "on" : "off"}`} title={connected ? "Connected to the Hearth hub" : "Reconnecting to the Hearth hub…"}>
      <span aria-hidden /> {label ?? (connected ? "connected" : "reconnecting…")}
    </span>
  );
}

export function Footer({ config, wallet }: { config?: { monid: { live: boolean } } | null; wallet?: WalletInfo | null }) {
  const simulated = wallet?.simulated ?? !config?.monid.live;
  return (
    <footer className="page-foot">
      <span>Simulated scam call (AI voice) · Simulated IRS account lookup</span>
      <span className={simulated ? "foot-fixture" : "foot-live"}>{simulated ? "Monid fixtures: synthetic data, not billed" : "Monid live: real credit"}</span>
    </footer>
  );
}
