import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Brand, ConnectionDot, ModePill, StatusPill } from "../components/Common";
import { useHub } from "../lib/hub";
import { useFlash, useNow } from "../lib/hooks";
import { clockTime, formatCost, formatUsd, timeAgo } from "../lib/placeholders";
import { GEN_ROLES, type AudioPlay, type Case, type ConsoleState, type FrameState, type GenRole, type MonidTimelineStep, type ScamWeather, type UiDoc, type WalletInfo } from "../types";

const ROLE_INFO: Record<GenRole, { label: string; sub: string; icon: string }> = {
  tv: { label: "TV", sub: "Living room · 1920×1080", icon: "📺" },
  "gma-phone": { label: "Grandma's phone", sub: "Phone 1 · Martha", icon: "🧓" },
  papa: { label: "Papa's phone", sub: "Phone 3 · David", icon: "👨" },
  rohan: { label: "Rohan's phone", sub: "Phone 4 · Rohan", icon: "🎙️" },
  ipad: { label: "iPad", sub: "Family board", icon: "📋" },
  frame: { label: "Photo frame", sub: "Hallway · 1280×800", icon: "🖼️" },
};

const ROLE_ORDER: GenRole[] = ["tv", "gma-phone", "papa", "rohan", "ipad", "frame"];

const PHASE_LABEL: Record<string, string> = { discover: "discover", inspect: "inspect", run: "run", webhook: "webhook" };

function shortModel(m: string | undefined | null): string {
  if (!m) return "—";
  const part = m.split("/").pop() ?? m;
  return part.length > 26 ? `${part.slice(0, 24)}…` : part;
}

function fmtDetail(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

// ---------------------------------------------------------------------------
// Left: one CodePane per role, streaming live
// ---------------------------------------------------------------------------
function CodePaneCard({
  role,
  doc,
  stream,
  now,
}: {
  role: GenRole;
  doc: UiDoc | null;
  stream: { text: string; active: boolean } | undefined;
  now: number;
}) {
  const info = ROLE_INFO[role];
  const preRef = useRef<HTMLPreElement | null>(null);
  const active = Boolean(stream?.active);
  const streamText = stream?.text ?? "";
  const docOui = doc?.oui ?? "";
  const text = active ? streamText : streamText || docOui;
  const hasDoc = Boolean(docOui);
  const validating = !active && Boolean(streamText) && (!doc || docOui !== streamText);
  const idle = !active && !streamText && !hasDoc;
  const idleDoc = doc?.model === "idle";

  let badge: { cls: string; label: string; title?: string };
  if (active) badge = { cls: "badge-stream", label: "streaming…" };
  else if (validating) badge = { cls: "badge-checking", label: "validating…" };
  else if (idle) badge = { cls: "badge-idle", label: "idle" };
  else if (idleDoc) badge = { cls: "badge-idle", label: "idle" };
  else if (doc?.fallback) badge = { cls: "badge-fallback", label: "FALLBACK", title: doc.error };
  else badge = { cls: "badge-llm", label: `LLM · ${shortModel(doc?.model)}` };

  useEffect(() => {
    const el = preRef.current;
    if (el && active) el.scrollTop = el.scrollHeight;
  }, [text, active]);

  const lines = text ? text.split("\n").length : 0;
  const chars = text.length;

  return (
    <article className={`codepane${active ? " is-streaming" : ""}${doc?.fallback && !active && !idle ? " is-fallback" : ""}`} data-role={role}>
      <header className="codepane-head">
        <span className="codepane-icon" aria-hidden>
          {info.icon}
        </span>
        <span className="codepane-title">
          <strong>{info.label}</strong>
          <em>{info.sub}</em>
        </span>
        <span className={`badge ${badge.cls}`} title={badge.title}>
          {active ? <span className="pulse-dot" aria-hidden /> : null}
          {badge.label}
        </span>
      </header>
      <div className="codepane-body">
        <pre ref={preRef} className="codepane-code" tabIndex={0} aria-label={`${info.label} OpenUI Lang`}>
          {text ? (
            <>
              {text}
              {active ? <span className="codepane-cursor" aria-hidden>▍</span> : null}
            </>
          ) : (
            <span className="codepane-empty">(idle — no screen yet)</span>
          )}
        </pre>
      </div>
      <footer className="codepane-foot">
        {doc && !idle ? (
          <>
            <span>v{doc.version || 0}</span>
            <span>{doc.generatedAt ? timeAgo(doc.generatedAt, now) : ""}</span>
            {doc.fallback ? <span className="codepane-err" title={doc.error}>fallback: {doc.error ? doc.error.slice(0, 70) : "authored screen"}</span> : <span>{doc.model && doc.model !== "idle" ? shortModel(doc.model) : ""}</span>}
          </>
        ) : (
          <span>{active ? "" : "waits for a case"}</span>
        )}
        <span className="codepane-count">{chars ? `${chars} chars · ${lines} line${lines === 1 ? "" : "s"}` : ""}</span>
      </footer>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Right: Monid timeline, egress, cost/wallet, runs, checklist, frame & weather, events
// ---------------------------------------------------------------------------
interface ConsoleEvt {
  id: number;
  t: number;
  type?: string;
  [k: string]: unknown;
}

function MonidPanel({
  steps,
  live,
  now,
}: {
  steps: MonidTimelineStep[];
  live: ConsoleEvt[];
  now: number;
}) {
  const webhooks = live.filter((e) => e.type === "webhook");
  const skipped = live.filter((e) => e.type === "skipped");
  const stts = live.filter((e) => e.type === "stt");
  return (
    <section className="cpanel" id="console-monid">
      <header className="cpanel-head">
        <h2>
          <span aria-hidden>🛰️</span> Monid timeline
        </h2>
        <span className="cpanel-meta">{steps.length} step{steps.length === 1 ? "" : "s"}</span>
      </header>
      {steps.length === 0 && skipped.length === 0 ? (
        <p className="cpanel-empty">No Monid runs yet. Start a case and Hearth will discover, inspect, run and collect evidence — one need at a time.</p>
      ) : (
        <ol className="mtl">
          {steps.map((s) => (
            <li key={s.id} className={`mtl-step ph-${s.phase}${s.fixture ? " is-fixture" : ""}`}>
              <span className={`mtl-phase ph-${s.phase}`}>{PHASE_LABEL[s.phase] ?? s.phase}</span>
              <span className="mtl-need">{s.needId}</span>
              <span className="mtl-body">
                {s.phase === "discover" ? (
                  <span>
                    {s.detail ?? `${s.count ?? 0} candidate${s.count === 1 ? "" : "s"}`}
                    {s.ms !== undefined ? ` · ${s.ms}ms` : ""}
                  </span>
                ) : null}
                {s.phase === "inspect" ? (
                  <span>
                    <strong>{s.provider ?? "?"}</strong> · {s.endpoint ?? ""}
                    {s.price !== undefined ? ` · ${formatCost(s.price)}` : ""}
                    {s.ms !== undefined ? ` · p50 ${s.ms}ms` : ""}
                    {s.detail ? ` · ${s.detail}` : ""}
                  </span>
                ) : null}
                {s.phase === "run" ? (
                  <span>
                    <strong>{s.provider ?? "?"}</strong>
                    {s.endpoint ? ` · ${s.endpoint}` : ""}
                    {s.ms !== undefined ? ` · ${s.ms}ms` : ""}
                    {s.price !== undefined ? ` · ${formatCost(s.price)}` : ""}
                    {s.detail ? ` · ${s.detail}` : ""}
                  </span>
                ) : null}
                {s.phase === "webhook" ? <span>{s.detail ?? "waiting for webhook or polled result"}</span> : null}
              </span>
              <span className="mtl-side">
                {s.fixture ? <span className="chip chip-fixture">fixture</span> : null}
                <span className="mtl-time">{timeAgo(s.t, now)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {webhooks.length > 0 ? (
        <div className="mtl-extra">
          {webhooks.map((w, i) => (
            <span key={`wh-${i}`} className={`chip ${w.matched ? "chip-ok" : "chip-muted"}`} title={String(w.runId ?? "")}>
              {w.matched ? "webhook ✓" : "webhook → polled"} {String(w.runId ?? "").slice(0, 18)}
            </span>
          ))}
        </div>
      ) : null}
      {skipped.length > 0 ? (
        <div className="mtl-extra">
          {skipped.map((s, i) => (
            <span key={`sk-${i}`} className="chip chip-warn">
              skipped {String(s.needId ?? "")}: {String(s.reason ?? "")}
            </span>
          ))}
        </div>
      ) : null}
      {stts.length > 0 ? (
        <div className="mtl-extra">
          {stts.map((s, i) => (
            <span key={`stt-${i}`} className="chip chip-ok" title={String(s.runId ?? "")}>
              STT {String(s.fixture ? "fixture replay" : "live")} · {String(s.segments ?? 0)} segments · run {String(s.runId ?? "").slice(0, 14)}
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function EgressPanel({ c }: { c: Case | null }) {
  const list = c?.egress ?? [];
  return (
    <section className="cpanel" id="console-egress">
      <header className="cpanel-head">
        <h2>
          <span aria-hidden>📤</span> Egress preview
        </h2>
        <span className="cpanel-meta">{list.length} payload{list.length === 1 ? "" : "s"} · redacted before leaving the house</span>
      </header>
      {list.length === 0 ? (
        <p className="cpanel-empty">Nothing has left the house yet. When a need runs, the exact redacted JSON sent to the provider appears here.</p>
      ) : (
        <div className="egress-list">
          {list.slice(-6).map((e, i) => (
            <details key={`${e.needId}-${i}`} className="egress-item">
              <summary>
                <span className="egress-need">{e.needId}</span>
                <span className="egress-dest">
                  → {e.provider} · {e.endpoint}
                </span>
              </summary>
              {e.redacted && e.redacted.length > 0 ? (
                <div className="egress-redacted">
                  {e.redacted.map((r, j) => (
                    <span key={j} className="chip chip-redact">
                      {r}
                    </span>
                  ))}
                </div>
              ) : null}
              <pre className="egress-json">{e.redacted && e.redacted.length > 0 ? e.json : e.json}</pre>
            </details>
          ))}
        </div>
      )}
      <p className="cpanel-fine">Names, street address, family phone numbers, SSNs and bank details are stripped locally before any request is built.</p>
    </section>
  );
}

function CostWalletPanel({ c, wallet, cs, now }: { c: Case | null; wallet: WalletInfo | null; cs: ConsoleState | null; now: number }) {
  const budget = c?.monid.budgetUsd ?? cs?.monid.budgetUsd ?? 0.1;
  const spent = c?.monid.spentUsd ?? 0;
  const reserved = c?.monid.reservedUsd ?? 0;
  const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
  const live = Boolean(wallet?.live ?? cs?.monid.live);
  const start = c?.monid.walletStart ?? wallet?.starting ?? 10;
  const end = c?.monid.walletNow ?? wallet?.balance ?? null;
  const dayLive = cs?.monid.dailySpentLiveUsd ?? 0;
  const dayFix = cs?.monid.dailySpentFixtureUsd ?? 0;
  const cap = cs?.monid.dailyCapUsd ?? 0.5;
  const nRuns = c?.dossier.length ?? 0;
  const nEv = c?.evidence.length ?? 0;
  return (
    <section className="cpanel" id="console-cost">
      <header className="cpanel-head">
        <h2>
          <span aria-hidden>🪙</span> Cost meter &amp; wallet
        </h2>
        <span className={`mode-pill ${live ? "is-live" : "is-fixture"}`}>{live ? "LIVE" : "FIXTURE · simulated, not billed"}</span>
      </header>
      <div className="cost-big">
        <div className="cost-big-row">
          <span className="cost-big-num">{formatCost(spent)}</span>
          <span className="cost-big-of">of {formatCost(budget)} case budget{reserved > 0 ? ` · ${formatCost(reserved)} reserved` : ""}</span>
        </div>
        <div className="cost-big-bar" aria-hidden>
          <div style={{ width: `${pct}%` }} />
        </div>
        <div className="cost-big-sub">
          {nEv} evidence card{nEv === 1 ? "" : "s"} · {nRuns} tagged run{nRuns === 1 ? "" : "s"}
        </div>
      </div>
      <div className="wallet-row">
        <div className="wallet-box">
          <span className="wallet-label">Wallet balance</span>
          <span className="wallet-nums">
            <span>{formatUsd(start)}</span>
            <span className="wallet-arrow" aria-hidden>
              →
            </span>
            <strong>{end === null ? "—" : formatUsd(end)}</strong>
          </span>
          <span className="wallet-sub">{live ? "Monid wallet (live credit)" : "Simulated wallet — fixture mode (not real credit)"}</span>
        </div>
        <div className="wallet-box">
          <span className="wallet-label">Daily cap</span>
          <span className="wallet-nums">
            <strong>{formatCost(dayFix + dayLive)}</strong>
            <span className="wallet-arrow">of</span>
            <span>{formatCost(cap)}</span>
          </span>
          <span className="wallet-sub">
            live {formatCost(dayLive)} · fixture {formatCost(dayFix)} today
          </span>
        </div>
      </div>
      {!live ? <p className="cpanel-fine">MONID_LIVE=0: every run above is a recorded synthetic fixture. Receipts say “fixture · not billed”, and the wallet is simulated.</p> : null}
      <div className="cpanel-footnote">Updated {timeAgo(now, now)} · refreshed on every run</div>
    </section>
  );
}

function RunsPanel({ c, ledger }: { c: Case | null; ledger: ConsoleState["ledger"] }) {
  const runs = c?.dossier ?? [];
  return (
    <section className="cpanel" id="console-runs">
      <header className="cpanel-head">
        <h2>
          <span aria-hidden>🏷️</span> Tagged run list
        </h2>
        <span className="cpanel-meta">
          tag <code>{c ? `hearth:${c.id}` : "hearth:<caseId>"}</code>
        </span>
      </header>
      {runs.length === 0 ? (
        <p className="cpanel-empty">No tagged runs for this case yet. Every Monid run gets the tag <code>hearth:&lt;caseId&gt;</code>, so the evidence dossier can be rebuilt with one query.</p>
      ) : (
        <div className="runs-table" role="table" aria-label="Tagged Monid runs">
          <div className="runs-row runs-head" role="row">
            <span>Run</span>
            <span>Need / provider</span>
            <span>Cost</span>
            <span>State</span>
          </div>
          {runs.map((r) => (
            <div key={r.runId} className="runs-row" role="row">
              <span className="runs-id" title={r.runId}>
                {r.runId.length > 18 ? `${r.runId.slice(0, 16)}…` : r.runId}
              </span>
              <span className="runs-need">
                <strong>{r.needId}</strong>
                <em>
                  {r.provider} · {r.endpoint}
                </em>
              </span>
              <span className="runs-cost">
                {formatCost(r.costActual)}
                {r.priceQuoted && Math.abs(r.priceQuoted - r.costActual) > 1e-9 ? <em>quoted {formatCost(r.priceQuoted)}</em> : null}
              </span>
              <span className="runs-state">
                <span className={`chip cost-${r.costState}${r.fixture ? " chip-fixture" : ""}`}>{r.fixture ? "fixture · not billed" : r.costState}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {ledger.length > 0 ? (
        <details className="ledger-details">
          <summary>Hub ledger · last {Math.min(ledger.length, 10)} runs (all cases, including scam weather)</summary>
          <ul className="ledger-list">
            {ledger
              .slice(-10)
              .reverse()
              .map((l, i) => (
                <li key={i}>
                  <span className="ledger-t">{clockTime(l.t)}</span>
                  <span className="ledger-need">
                    {l.needId} · {l.provider}
                  </span>
                  <span className="ledger-cost">
                    {formatCost(l.costActual)} {l.fixture ? "· fixture · not billed" : "· case ledger"}
                  </span>
                </li>
              ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function ChecklistPanel({ cs, wallet }: { cs: ConsoleState | null; wallet: WalletInfo | null }) {
  const checks = cs?.checks ?? [];
  const okCount = checks.filter((ch) => ch.ok).length;
  const pw = cs?.push;
  return (
    <section className="cpanel" id="console-checklist">
      <header className="cpanel-head">
        <h2>
          <span aria-hidden>✅</span> Readiness checklist
        </h2>
        <span className="cpanel-meta">
          {okCount}/{checks.length} ready
        </span>
      </header>
      {!cs ? (
        <p className="cpanel-empty">Loading checklist…</p>
      ) : (
        <ul className="checklist">
          {checks.map((ch) => (
            <li key={ch.id} className={ch.ok ? "ok" : "todo"}>
              <span className="check-mark" aria-hidden>
                {ch.ok ? "✓" : "○"}
              </span>
              <span className="check-text">
                <strong>{ch.label}</strong>
                <em>{ch.detail}</em>
              </span>
            </li>
          ))}
        </ul>
      )}
      {pw ? (
        <p className="cpanel-fine">
          Web Push VAPID key: {pw.configured ? "present" : "missing"} · subscriptions: <strong>{pw.subscriptions}</strong> · wallet source:{" "}
          {wallet?.source ?? "—"}
        </p>
      ) : null}
    </section>
  );
}

function FrameWeatherPanel({ frame, weather, cs, now }: { frame: FrameState | null; weather: ScamWeather | null; cs: ConsoleState | null; now: number }) {
  const [imgTick, setImgTick] = useState(0);
  useEffect(() => {
    if (frame?.exists) setImgTick(Date.now());
  }, [frame?.at, frame?.exists]);
  const cacheArr = Array.isArray(cs?.cache) ? (cs!.cache as { needId?: string; provider?: string; fixture?: boolean }[]) : [];
  return (
    <section className="cpanel" id="console-frame">
      <header className="cpanel-head">
        <h2>
          <span aria-hidden>🖼️</span> Photo frame &amp; Scam Weather
        </h2>
        <span className="cpanel-meta">{frame?.exists ? `PNG ${frame.bytes ? `${(frame.bytes / 1024).toFixed(0)} KB` : ""} · ${frame.at ? timeAgo(frame.at, now) : ""}` : "no PNG yet"}</span>
      </header>
      <div className="framepanel">
        <div className="framepanel-shot">
          {frame?.exists ? (
            <a href="/frame-export" title="Open the frame export page">
              <img src={`/api/frame/latest.png?v=${frame.at ?? 0}-${imgTick}`} alt="Latest photo frame card" />
            </a>
          ) : (
            <div className="framepanel-empty">
              <span aria-hidden>🖼️</span>
              <em>Press “Render frame” below, or close a case.</em>
            </div>
          )}
        </div>
        <div className="framepanel-side">
          <div className="framepanel-row">
            <span>Last card</span>
            <strong>{frame?.exists ? (frame.weather ? "Scam Weather" : frame.caseId ? `Verdict · ${frame.caseId}` : "Frame card") : "—"}</strong>
          </div>
          <div className="framepanel-row">
            <span>Source</span>
            <strong>{frame?.source ?? "—"}</strong>
          </div>
          <div className="framepanel-row">
            <span>Uhale upload</span>
            <strong>{cs?.uhale.hasSession ? "session ready" : "not connected (PNG fallback)"}</strong>
          </div>
          <div className="framepanel-row">
            <span>Monid cache</span>
            <strong>{cacheArr.length} entr{cacheArr.length === 1 ? "y" : "ies"}</strong>
          </div>
          <a className="btn btn-ghost btn-sm" href="/frame-export">
            Open PNG export / download →
          </a>
          {frame?.error ? <div className="framepanel-err">Last render error: {frame.error}</div> : null}
        </div>
      </div>
      <div className="weatherpanel">
        {weather ? (
          <>
            <div className="weatherpanel-head">
              <strong>🌦 {weather.headline}</strong>
              <span className={`chip ${weather.fixture ? "chip-fixture" : "chip-ok"}`}>{weather.fixture ? "fixture · not billed" : "live"}</span>
            </div>
            <p>{weather.body}</p>
            <div className="weatherpanel-meta">
              {weather.sources.length} source{weather.sources.length === 1 ? "" : "s"} · updated {timeAgo(weather.generatedAt, now)}
              {weather.runs[0] ? ` · run ${weather.runs[0].runId.slice(0, 20)} · ${formatCost(weather.runs[0].costActual)}` : ""}
            </div>
          </>
        ) : (
          <p className="cpanel-empty">No Scam Weather card yet. Press “Trigger scam-weather” to fetch this week's warning and render it on the frame.</p>
        )}
      </div>
    </section>
  );
}

function EventLogPanel({ events, monid, c, now }: { events: ConsoleEvt[]; monid: ConsoleEvt[]; c: Case | null; now: number }) {
  const rows = useMemo(() => {
    const a = events.map((e) => {
      const ev = String(e.event ?? "");
      const bad = ev.includes("reject") || ev.includes("fail");
      return { id: `e${e.id}`, t: e.t, actor: "console", text: `${ev}${e.data != null ? ` ${fmtDetail(e.data).slice(0, 140)}` : ""}`, kind: bad ? "err" : "evt" };
    });
    const b = monid
      .filter((m) => m.type !== "step")
      .map((m) => ({ id: `m${m.id}`, t: m.t, actor: "monid", text: `${m.type}${m.needId ? ` ${m.needId}` : ""}${m.reason ? `: ${m.reason}` : ""}${m.runId ? ` ${m.runId}` : ""}${m.segments !== undefined ? ` · ${m.segments} segments` : ""}`, kind: "monid" }));
    const logTail = (c?.log ?? [])
      .filter((l) => ["action_rejected", "action_forbidden", "llm", "frame_rendered", "case_closed", "monid_skipped"].includes(l.event) || l.actor === "llm")
      .slice(-10)
      .map((l, i) => ({ id: `l${i}-${l.t}`, t: l.t, actor: l.actor, text: `${l.event}${l.data != null ? ` ${fmtDetail(l.data).slice(0, 140)}` : ""}`, kind: l.event.includes("reject") || l.event.includes("forbid") ? "err" : "log" }));
    return [...a, ...b, ...logTail].sort((x, y) => y.t - x.t).slice(0, 28);
  }, [events, monid, c]);
  return (
    <section className="cpanel" id="console-events">
      <header className="cpanel-head">
        <h2>
          <span aria-hidden>📜</span> Event log
        </h2>
        <span className="cpanel-meta">rejections, LLM, frame, closed</span>
      </header>
      {rows.length === 0 ? (
        <p className="cpanel-empty">Quiet so far. Rejected actions (wrong role, unknown action) are logged here.</p>
      ) : (
        <ul className="evtlog">
          {rows.map((r) => (
            <li key={r.id} className={`evt-${r.kind}`}>
              <span className="evt-time">{clockTime(r.t)}</span>
              <span className="evt-actor">{r.actor}</span>
              <span className="evt-text">{r.text}</span>
              <span className="evt-age">{timeAgo(r.t, now)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The console page
// ---------------------------------------------------------------------------
export function Console() {
  const hub = useHub({ roleKey: "console", autoConsole: true });
  const now = useNow(1000);
  const { flash, show } = useFlash(4200);
  const showRef = useRef(show);
  showRef.current = show;

  const [cs, setCs] = useState<ConsoleState | null>(null);
  const [streams, setStreams] = useState<Record<string, { text: string; active: boolean }>>({});
  const [events, setEvents] = useState<ConsoleEvt[]>([]);
  const [monid, setMonid] = useState<ConsoleEvt[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [scenario, setScenario] = useState<"irs" | "grandson" | "generic">("irs");
  const [playing, setPlaying] = useState<AudioPlay | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const idRef = useRef(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const socket = hub.socket;

  // Socket listeners specific to the console.
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onState = (p: ConsoleState) => setCs(p);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onStream = (p: any) => {
      const role = String(p?.role ?? "");
      if (!role) return;
      setStreams((prev) => {
        const cur = prev[role];
        if (p.reset) return { ...prev, [role]: { text: String(p.delta ?? ""), active: true } };
        if (p.done) return { ...prev, [role]: { text: cur?.text ?? "", active: false } };
        const delta = String(p.delta ?? "");
        if (!delta) return prev;
        return { ...prev, [role]: { text: (cur?.active ? cur.text : "") + delta, active: true } };
      });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onSet = (p: any) => {
      const role = String(p?.role ?? "");
      if (!role) return;
      setStreams((prev) => ({ ...prev, [role]: { text: "", active: false } }));
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onMonid = (p: any) => {
      setMonid((prev) => [...prev.slice(-160), { ...p, t: Date.now(), id: idRef.current++ }]);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onEvent = (p: any) => {
      setEvents((prev) => [...prev.slice(-100), { id: idRef.current++, t: Date.now(), event: String(p?.event ?? "event"), data: p?.data }]);
    };
    const onPlay = (p: AudioPlay) => {
      if (!p?.url) return;
      setPlaying(p);
      setAudioBlocked(false);
      const a = audioRef.current;
      if (a) {
        a.src = p.url;
        a.currentTime = 0;
        a.play().catch(() => {
          setAudioBlocked(true);
          showRef.current("err", "The browser blocked audio — press any button on this page once, then press Play scam audio again.");
        });
      }
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onPresence = (p: any) => {
      if (Array.isArray(p?.devices)) {
        setCs((prev) => (prev ? { ...prev, devices: p.devices } : prev));
      }
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onRegen = () => {};

    socket.on("console:state", onState);
    socket.on("ui:stream", onStream);
    socket.on("ui:set", onSet);
    socket.on("console:monid", onMonid);
    socket.on("console:event", onEvent);
    socket.on("audio:play", onPlay);
    socket.on("presence", onPresence);
    return () => {
      socket.off("console:state", onState);
      socket.off("ui:stream", onStream);
      socket.off("ui:set", onSet);
      socket.off("console:monid", onMonid);
      socket.off("console:event", onEvent);
      socket.off("audio:play", onPlay);
      socket.off("presence", onPresence);
      void onRegen;
    };
  }, [socket]);

  // Refresh console state once the socket (re)connects.
  useEffect(() => {
    if (!hub.connected) return;
    socket.emit("console:refresh", {});
    const t = window.setTimeout(() => socket.emit("console:refresh", {}), 900);
    return () => window.clearTimeout(t);
  }, [hub.connected, socket]);

  // New / cleared case → drop stale streaming buffers.
  const caseId = hub.caseData?.id ?? null;
  useEffect(() => {
    setStreams({});
  }, [caseId]);

  const c = hub.caseData;
  const wallet = cs?.wallet ?? hub.wallet;
  const frame = cs?.frame ?? hub.frame;
  const weather = cs?.weather ?? hub.weather;
  const armed = cs?.armed ?? hub.armed;
  const status = c?.status ?? cs?.status ?? null;

  const run = useCallback(
    async (label: string, type: string, params: Record<string, unknown> = {}) => {
      if (busy) return;
      setBusy(type);
      try {
        const r = await hub.sendAction(type, params);
        if (r && r.ok) show("ok", `${label} ✓`);
        else show("err", `${label}: ${String((r && r.reason) ?? "failed")}`);
      } catch (e) {
        show("err", `${label}: ${(e as Error).message}`);
      } finally {
        setBusy(null);
      }
    },
    [busy, hub, show],
  );

  const regenerate = () => {
    socket.emit("ui:regenerate", {}, (ack: unknown) => {
      const a = ack as { ok?: boolean; error?: string } | undefined;
      if (a?.ok) show("ok", "Regenerating every role's screen ✓");
      else show("err", `Regenerate: ${a?.error ?? "failed"}`);
    });
  };

  const testPush = async () => {
    try {
      const r = await fetch("/api/push/test", { method: "POST" });
      const j = (await r.json()) as { ok?: boolean; sent?: number; error?: string };
      if (j.ok) show("ok", `Test push sent to ${j.sent ?? 0} subscription${j.sent === 1 ? "" : "s"} ✓`);
      else show("err", `Test push: ${j.error ?? "no subscriptions yet — enable watch alerts on /gma"}`);
    } catch (e) {
      show("err", `Test push: ${(e as Error).message}`);
    }
  };

  const info = hub.config?.monid;
  const llmConfigured = hub.config?.llm.configured;
  const llmModel = hub.config?.llm.model;
  const docs = c?.ui;

  return (
    <div className="console-page">
      <header className="console-head">
        <div className="console-head-left">
          <Brand />
          <span className="console-title">Judge console</span>
          {c ? <span className="console-caseid">{c.id}</span> : <span className="console-caseid is-none">no active case</span>}
          <StatusPill status={status} />
        </div>
        <div className="console-head-right">
          <ModePill wallet={wallet} live={info?.live ?? hub.config?.monid.live} />
          <span className={`pill llm-pill ${llmConfigured ? "pill-ok" : "pill-muted"}`} title={llmConfigured ? `UI generation: ${llmModel}` : "LLM not configured — hand-authored fallback screens are used"}>
            {llmConfigured ? `LLM · ${shortModel(llmModel)}` : "LLM off · fallback screens"}
          </span>
          <span className={`pill ${armed ? "pill-ok" : "pill-muted"}`}>{armed ? "● Listener armed" : "○ Listener disarmed"}</span>
          <ConnectionDot connected={hub.connected} />
          <a className="btn btn-ghost btn-sm" href="/pair" target="_blank" rel="noreferrer">
            Pair devices
          </a>
        </div>
      </header>

      {flash ? (
        <div className={`console-flash cf-${flash.kind}`} role="status" key={flash.seq}>
          {flash.text}
          <button type="button" className="console-flash-x" aria-label="Dismiss" onClick={() => show("info", "")} style={{ display: "none" }} />
        </div>
      ) : null}

      <div className="console-grid">
        {/* LEFT: live OpenUI code per role */}
        <section className="console-left" aria-label="Generated OpenUI screens">
          <div className="console-col-head">
            <h1>
              OpenUI screens <span>live per role</span>
            </h1>
            <p>
              Each device gets its own streaming OpenUI Lang program, validated and rendered by the same component library. The model lays out
              wording and order — live state and numbers come from the case.
            </p>
          </div>
          <div className="codepane-grid">
            {ROLE_ORDER.map((role) => (
              <CodePaneCard key={role} role={role} doc={docs?.[role] ?? null} stream={streams[role]} now={now} />
            ))}
          </div>
          {!c ? (
            <div className="console-idle-note">
              <strong>No active case.</strong> Streams appear here the moment a case starts — press <em>Start case</em> below, or tap the big
              orange button on Grandma's phone. Reset clears all six screens to idle.
            </div>
          ) : null}
        </section>

        {/* RIGHT: Monid + evidence of honesty */}
        <section className="console-right" aria-label="Monid and verification">
          <MonidPanel steps={c?.monidTimeline ?? []} live={monid} now={now} />
          <CostWalletPanel c={c} wallet={wallet} cs={cs} now={now} />
          <EgressPanel c={c} />
          <RunsPanel c={c} ledger={cs?.ledger ?? []} />
          <ChecklistPanel cs={cs} wallet={wallet} />
          <FrameWeatherPanel frame={frame} weather={weather} cs={cs} now={now} />
          <EventLogPanel events={events} monid={monid} c={c} now={now} />
          <section className="cpanel" id="console-devices">
            <header className="cpanel-head">
              <h2>
                <span aria-hidden>📱</span> Devices
              </h2>
              <span className="cpanel-meta">
                {devicesOnline(cs)} online
              </span>
            </header>
            <div className="devices-row">
              {(cs?.devices ?? []).map((d) => (
                <span key={d.role} className={`device-chip ${d.online ? "on" : "off"}`} title={d.online ? "connected" : "not connected"}>
                  <span aria-hidden /> {d.role}
                </span>
              ))}
              {!cs ? <span className="cpanel-empty">Waiting for device presence…</span> : null}
            </div>
            <div className="console-links">
              <a href="/listen" target="_blank" rel="noreferrer">
                Listener ↗
              </a>
              <a href="/pair" target="_blank" rel="noreferrer">
                Pairing ↗
              </a>
              <a href="/frame-export" target="_blank" rel="noreferrer">
                Frame export ↗
              </a>
              <a href="/scammer" target="_blank" rel="noreferrer">
                Scammer audio ↗
              </a>
              <button type="button" className="linkbtn" onClick={() => void testPush()}>
                Send test push
              </button>
            </div>
          </section>
        </section>
      </div>

      {/* BOTTOM: demo controls */}
      <div className="demo-bar" role="region" aria-label="Demo controls">
        <div className="demo-buttons">
          <button type="button" className={`demo-btn demo-reset${busy === "demo:reset" ? " is-busy" : ""}`} disabled={Boolean(busy)} onClick={() => void run("Reset", "demo:reset")}>
            ↺ Reset
          </button>
          <button
            type="button"
            className={`demo-btn ${armed ? "demo-arm is-on" : "demo-arm"}`}
            disabled={Boolean(busy)}
            onClick={() => void run(armed ? "Disarm listener" : "Arm listener", armed ? "demo:disarm" : "demo:arm")}
          >
            {armed ? "◉ Disarm listener" : "○ Arm listener"}
          </button>
          <span className="demo-sep" aria-hidden />
          <span className="demo-group">
            <select value={scenario} onChange={(e) => setScenario(e.target.value as "irs" | "grandson" | "generic")} aria-label="Case scenario" disabled={Boolean(busy)}>
              <option value="irs">IRS impersonation</option>
              <option value="grandson">Grandson emergency</option>
              <option value="generic">Generic scam</option>
            </select>
            <button type="button" className="demo-btn demo-start" disabled={Boolean(busy) || (Boolean(c) && c?.status !== "CLOSED")} onClick={() => void run("Start case", "demo:start_case", { scenario })}>
              ▶ Start case
            </button>
          </span>
          <button type="button" className="demo-btn demo-weather" disabled={Boolean(busy)} onClick={() => void run("Scam Weather", "demo:scam_weather")}>
            🌦 Trigger scam-weather
          </button>
          <button type="button" className="demo-btn demo-frame" disabled={Boolean(busy)} onClick={() => void run("Render frame", "demo:render_frame")}>
            🖼 Render frame
          </button>
          <button type="button" className="demo-btn demo-audio" disabled={Boolean(busy)} onClick={() => void run("Play scam audio", "demo:play_scam_audio")}>
            🔊 Play scam audio
          </button>
          <button type="button" className="demo-btn demo-regen" disabled={Boolean(busy)} onClick={regenerate}>
            ♻ Regenerate screens
          </button>
        </div>
        <div className="demo-status">
          <span>
            {busy ? (
              <>
                <span className="spinner spinner-sm" aria-hidden /> working…
              </>
            ) : c && c.status !== "CLOSED" ? (
              <>
                Case open · <strong>{c.status}</strong> · {c.claims.length} claim{c.claims.length === 1 ? "" : "s"} · {c.evidence.length} evidence ·{" "}
                {formatCost(c.monid.spentUsd)} spent
              </>
            ) : (
              <>Ready. Rehearsal: press “Play scam audio”, or start a case and open /listen on this laptop.</>
            )}
          </span>
          {playing ? (
            <span className="demo-playing">
              <span aria-hidden>🔊</span> {playing.caption ?? "Playing audio"}{" "}
              <button
                type="button"
                className="linkbtn"
                onClick={() => {
                  audioRef.current?.pause();
                  setPlaying(null);
                }}
              >
                stop
              </button>
            </span>
          ) : null}
        </div>
      </div>

      <audio
        ref={audioRef}
        preload="auto"
        onEnded={() => setPlaying(null)}
        onError={() => {
          if (playing) setAudioBlocked(true);
          setPlaying(null);
        }}
      />
      {audioBlocked ? <div className="console-audio-blocked">Audio is blocked until you interact with the page — click any button, then try again.</div> : null}
    </div>
  );
}

function devicesOnline(cs: ConsoleState | null): number {
  return (cs?.devices ?? []).filter((d) => d.online).length;
}
