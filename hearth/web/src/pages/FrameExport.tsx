import { useCallback, useEffect, useState } from "react";
import { Brand } from "../components/Common";
import type { FrameState } from "../types";

interface FrameApiState {
  frame: FrameState;
  uhale: { configured: boolean; hasSession: boolean; uploadUrl: string; statePath: string; note: string };
}

/**
 * Manual fallback for the photo frame (BUILD_SPEC §11.4): shows the latest rendered 1280×800 PNG and
 * a download button so a human can share it to the frame from a phone during filming.
 */
export function FrameExport() {
  const [state, setState] = useState<FrameApiState | null>(null);
  const [now, setNow] = useState(Date.now());
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/frame/state", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setState((await r.json()) as FrameApiState);
      setNow(Date.now());
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(load, 5000);
    return () => window.clearInterval(t);
  }, [load]);

  const frame = state?.frame;
  const exists = Boolean(frame?.exists);
  const src = `/api/frame/latest.png?v=${frame?.at ?? now}`;

  return (
    <div className="frameexport-page">
      <header className="frameexport-head">
        <Brand />
        <div className="frameexport-head-right">
          <a className="btn btn-ghost btn-sm" href="/console">
            Judge console
          </a>
          <a className="btn btn-ghost btn-sm" href="/frame-card" target="_blank" rel="noreferrer">
            Open live frame card ↗
          </a>
        </div>
      </header>
      <main className="frameexport-main">
        <h1>Photo frame card</h1>
        <p className="frameexport-lede">
          Hearth renders the frame role's OpenUI screen at 1280×800 with a headless browser and saves it as{" "}
          <code>data/frame/latest.png</code>. The Uhale frame has no public API, so the fallback is right here: download the PNG and share it
          to the frame from your phone, or use the automated uploader if you signed into Uhale once.
        </p>

        {err ? (
          <div className="pair-warn pair-warn-err" role="alert">
            Could not read frame state: {err}
          </div>
        ) : null}

        <div className="frameexport-grid">
          <section className="frameexport-preview">
            <div className="frameexport-shot">
              {exists ? (
                <img src={src} alt="Latest Hearth photo frame card" />
              ) : (
                <div className="frameexport-empty">
                  <span className="frameexport-empty-icon" aria-hidden>
                    🖼️
                  </span>
                  <strong>No frame card rendered yet</strong>
                  <span>On the console, press “Render frame” (or close a case, or trigger Scam Weather) and the PNG appears here.</span>
                </div>
              )}
            </div>
            <div className="frameexport-actions">
              {exists ? (
                <a className="btn btn-primary" href="/api/frame/latest.png" download={`hearth-frame-${frame?.at ?? "latest"}.png`}>
                  ⬇ Download PNG
                </a>
              ) : (
                <button type="button" className="btn btn-primary" disabled>
                  ⬇ Download PNG
                </button>
              )}
              <button type="button" className="btn btn-ghost" onClick={() => void load()}>
                ↻ Refresh
              </button>
              {exists ? (
                <a className="btn btn-ghost" href={src} target="_blank" rel="noreferrer">
                  Open full size ↗
                </a>
              ) : null}
            </div>
          </section>

          <aside className="frameexport-meta">
            <h2>Render details</h2>
            <dl>
              <div>
                <dt>Status</dt>
                <dd>{exists ? "Rendered ✓" : "Not rendered yet"}</dd>
              </div>
              <div>
                <dt>Card</dt>
                <dd>{frame?.weather ? "Weekly Scam Weather" : frame?.caseId ? `Case verdict card · ${frame.caseId}` : "—"}</dd>
              </div>
              <div>
                <dt>Source</dt>
                <dd>{frame?.source ? (frame.source === "weather" ? "Scam Weather need" : "Active case") : "—"}</dd>
              </div>
              <div>
                <dt>Rendered at</dt>
                <dd>{frame?.at ? new Date(frame.at).toLocaleString() : "—"}</dd>
              </div>
              <div>
                <dt>Size</dt>
                <dd>{frame?.bytes ? `${(frame.bytes / 1024).toFixed(0)} KB · 1280×800` : "—"}</dd>
              </div>
              <div>
                <dt>PNG file</dt>
                <dd>
                  <code>{frame?.pngPath ?? "data/frame/latest.png"}</code>
                </dd>
              </div>
              {frame?.error ? (
                <div>
                  <dt>Last error</dt>
                  <dd className="frameexport-err">{frame.error}</dd>
                </div>
              ) : null}
            </dl>

            <h2>Uhale upload (P1)</h2>
            <div className={`frameexport-uhale ${state?.uhale.hasSession ? "is-ok" : "is-off"}`}>
              <strong>{state?.uhale.hasSession ? "Signed-in session found" : "Not connected"}</strong>
              <p>{state?.uhale.note ?? "Run the Uhale login helper once; the session is stored locally and the password is never saved in code."}</p>
              <p className="frameexport-fine">
                Upload URL: <code>{state?.uhale.uploadUrl || "not configured"}</code>
              </p>
            </div>
            <p className="frameexport-fine">
              The frame updates through the Uhale cloud, not peer-to-peer. That's why this manual download fallback exists.
            </p>
          </aside>
        </div>
      </main>
    </div>
  );
}
