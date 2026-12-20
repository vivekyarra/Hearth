import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { Brand } from "../components/Common";
import type { PairInfo, PairRole, RoleId } from "../types";

const ROLE_ICON: Record<RoleId, string> = {
  tv: "📺",
  "gma-phone": "🧓",
  papa: "👨",
  rohan: "🎙️",
  ipad: "📋",
  frame: "🖼️",
  console: "🖥️",
};

const ROLE_ORDER: RoleId[] = ["console", "tv", "gma-phone", "papa", "rohan", "ipad", "frame"];

function maskToken(url: string): string {
  return url.replace(/([?&]t=)([^&]+)/, (_m, a: string, b: string) => `${a}${b.slice(0, 3)}…${b.slice(-2)}`);
}

export function Pair() {
  const [info, setInfo] = useState<PairInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const loadedOnce = useRef(false);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await fetch("/api/pair", { cache: "no-store" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = (await r.json()) as PairInfo;
        if (!stop) {
          setInfo(j);
          setErr(null);
          loadedOnce.current = true;
        }
      } catch (e) {
        if (!stop && !loadedOnce.current) setErr((e as Error).message);
      }
    };
    void load();
    const t = window.setInterval(load, 4000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, []);

  const localNote = useMemo(() => {
    if (!info) return false;
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(info.base);
  }, [info]);

  // If the page is opened from a LAN/tunnel address while PUBLIC_URL is empty, build links from this origin.
  const linkBase = useMemo(() => {
    if (!info) return "";
    const here = window.location.origin;
    const hereIsLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(here);
    return localNote && !hereIsLocal ? here : info.base;
  }, [info, localNote]);

  const roles = useMemo(() => {
    if (!info) return [] as (PairRole & { link: string })[];
    const map = new Map(info.roles.map((r) => [r.role, r]));
    const out: (PairRole & { link: string })[] = [];
    for (const r of ROLE_ORDER) {
      const role = map.get(r);
      if (role) out.push({ ...role, link: `${linkBase}${role.path}` });
    }
    return out;
  }, [info, linkBase]);

  const linkKey = roles.map((r) => `${r.role}:${r.link}`).join("|");
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const r of roles) {
        try {
          next[r.role] = await QRCode.toDataURL(r.link, {
            width: 560,
            margin: 1,
            errorCorrectionLevel: "M",
            color: { dark: "#0e1a2b", light: "#ffffff" },
          });
        } catch {
          // leave missing and show the link instead
        }
      }
      if (!cancelled) setQrs(next);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkKey]);

  const copy = async (role: string, link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(role);
      window.setTimeout(() => setCopied((c) => (c === role ? null : c)), 1800);
    } catch {
      window.prompt("Copy this device link:", link);
    }
  };

  return (
    <div className="pair-page">
      <header className="pair-head">
        <Brand />
        <div className="pair-head-right">
          <a className="btn btn-ghost btn-sm" href="/">
            ← Home
          </a>
          <a className="btn btn-ghost btn-sm" href="/console">
            Judge console
          </a>
        </div>
      </header>

      <main className="pair-main">
        <h1>Scan once per device.</h1>
        <p className="pair-lede">
          Each QR code carries that device's private link. Open it once on the device — the browser remembers the token, so a reload or a
          home-screen shortcut keeps working. A page without a valid token shows <strong>“Not paired”</strong>.
        </p>

        {localNote && info ? (
          <div className="pair-warn" role="note">
            <strong>PUBLIC_URL is not set.</strong> These links point to <code>{info.base}</code>, so phones on cellular data can't reach them
            yet. For real phones, start a tunnel, set <code>PUBLIC_URL</code> in <code>.env</code>, restart the hub, then reload this page. On
            this laptop everything works as-is.
          </div>
        ) : null}

        {err && !info ? (
          <div className="pair-warn pair-warn-err" role="alert">
            Could not load pairing info from the hub: {err}
          </div>
        ) : null}

        {!info ? (
          <div className="pair-loading">
            <span className="spinner" aria-hidden /> Loading pairing codes…
          </div>
        ) : (
          <>
            <div className="pair-grid">
              {roles.map((r) => (
                <article key={r.role} className={`pair-card${r.online ? " is-online" : ""}`}>
                  <header className="pair-card-head">
                    <span className="pair-icon" aria-hidden>
                      {ROLE_ICON[r.role] ?? "📱"}
                    </span>
                    <div className="pair-title">
                      <h2>{r.label}</h2>
                      <span className={`pair-online ${r.online ? "on" : "off"}`}>
                        <span aria-hidden /> {r.online ? "online" : "waiting to connect"}
                      </span>
                    </div>
                  </header>
                  <div className="pair-qr">
                    {qrs[r.role] ? (
                      <img src={qrs[r.role]} alt={`QR code for ${r.label}`} width={260} height={260} />
                    ) : (
                      <div className="pair-qr-placeholder">
                        <span className="spinner" aria-hidden />
                      </div>
                    )}
                  </div>
                  <code className="pair-link" title="Link opened by this device (token hidden)">
                    {maskToken(r.link)}
                  </code>
                  <div className="pair-actions">
                    <a className="btn btn-primary btn-sm" href={r.path}>
                      Open on this laptop
                    </a>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copy(r.role, r.link)}>
                      {copied === r.role ? "Copied ✓" : "Copy link"}
                    </button>
                  </div>
                </article>
              ))}
            </div>

            <section className="pair-laptop">
              <h2>Laptop pages (no pairing needed)</h2>
              <div className="pair-laptop-links">
                {info.laptopPages.map((p) => (
                  <a key={p.path} href={p.path} className="btn btn-ghost">
                    {p.label}
                  </a>
                ))}
                <a href="/scammer" className="btn btn-ghost">
                  Scammer audio (Phone 2)
                </a>
              </div>
              <p className="pair-fine">
                Base URL: <code>{info.base}</code>. Tokens live only in <code>data/devices.json</code> on this machine. Never screen-share this
                page while it is open — the QR codes are the keys.
              </p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
