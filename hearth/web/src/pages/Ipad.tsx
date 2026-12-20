import { useEffect, useState } from "react";
import { Brand, ConnectionDot, NotifyToast, NotPaired, StatusPill } from "../components/Common";
import { docFor, readStoredToken, useHub } from "../lib/hub";
import { DEFAULT_HOUSEHOLD, timeAgo, type HouseholdInfo } from "../lib/placeholders";
import { HearthRenderer } from "../openui/HearthRenderer";
import type { ScamWeather } from "../types";

const WHISPER_LINE = "Don't agree to anything. The IRS never calls like this.";

function householdOf(config: { household: HouseholdInfo } | null): HouseholdInfo {
  return config?.household ?? DEFAULT_HOUSEHOLD;
}

function WeatherCard({ weather, now }: { weather: ScamWeather | null; now: number }) {
  if (!weather) {
    return (
      <section className="ipad-weather is-empty">
        <div className="ipad-card-head">
          <span className="ipad-card-kicker">Photo frame · weekly card</span>
          <h2>Scam Weather</h2>
        </div>
        <p className="ipad-weather-empty">
          No Scam Weather card yet. Press <strong>Trigger scam-weather</strong> on the console and this week's warning appears here — and on
          the photo frame in the hallway.
        </p>
      </section>
    );
  }
  return (
    <section className="ipad-weather">
      <div className="ipad-card-head">
        <span className="ipad-card-kicker">Photo frame · weekly card</span>
        <h2>Scam Weather</h2>
        <span className={`badge ${weather.fixture ? "badge-fallback" : "badge-llm"}`}>
          {weather.fixture ? "SIMULATED FIXTURE · not billed" : "LIVE Monid run"}
        </span>
      </div>
      <p className="ipad-weather-headline">{weather.headline}</p>
      <p className="ipad-weather-body">{weather.body}</p>
      <p className="ipad-weather-foot">{weather.footer}</p>
      {weather.sources.length > 0 ? (
        <ul className="ipad-weather-sources">
          {weather.sources.slice(0, 4).map((s, i) => (
            <li key={i}>
              <a href={s.url} target="_blank" rel="noreferrer">
                {s.title}
                {s.outlet ? ` · ${s.outlet}` : ""} ↗
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="ipad-weather-meta">
        <span>Updated {timeAgo(weather.generatedAt, now)}</span>
        {weather.runs[0] ? (
          <span>
            Run {weather.runs[0].runId} · {weather.runs[0].provider} · ${weather.runs[0].costActual.toFixed(4)}{" "}
            {weather.runs[0].fixture ? "(fixture, not billed)" : "(billed)"}
          </span>
        ) : null}
      </div>
    </section>
  );
}

function WhisperCard({ active }: { active: boolean }) {
  const [speaking, setSpeaking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";

  useEffect(
    () => () => {
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
    },
    [],
  );

  const speak = () => {
    if (!supported) {
      setNote("This browser has no speech synthesis. Read the line below aloud instead.");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(WHISPER_LINE);
      u.lang = "en-US";
      u.rate = 0.92;
      u.pitch = 0.95;
      u.onstart = () => {
        setSpeaking(true);
        setNote(null);
      };
      u.onend = () => setSpeaking(false);
      u.onerror = () => {
        setSpeaking(false);
        setNote("The speech engine could not play. Check the iPad volume.");
      };
      window.speechSynthesis.speak(u);
      setSpeaking(true);
    } catch (e) {
      setNote((e as Error).message);
    }
  };

  const stop = () => {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
    setSpeaking(false);
  };

  return (
    <section className={`ipad-whisper${speaking ? " is-speaking" : ""}${active ? "" : " is-idle"}`}>
      <div className="ipad-card-head">
        <span className="ipad-card-kicker">Private · plays only on this iPad (AirPods)</span>
        <h2>🎧 Whisper</h2>
      </div>
      <p className="ipad-whisper-line">“{WHISPER_LINE}”</p>
      <div className="ipad-whisper-actions">
        <button type="button" className="btn btn-primary" onClick={speak} disabled={speaking}>
          {speaking ? "Whispering…" : "▶ Whisper it privately"}
        </button>
        {speaking ? (
          <button type="button" className="btn btn-ghost" onClick={stop}>
            ■ Stop
          </button>
        ) : null}
        {!active ? <span className="ipad-whisper-hint">For the iPad board; use it any time you need the reminder.</span> : null}
      </div>
      {note ? <p className="ipad-whisper-note">{note}</p> : null}
    </section>
  );
}

export function Ipad() {
  const [token] = useState(() => readStoredToken("ipad").token);
  const hub = useHub({ roleKey: "ipad" });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);
  const household = householdOf(hub.config);

  if (!token) {
    return (
      <div className="device-page ipad-page">
        <NotPaired title="The family iPad isn't paired yet" detail="On the laptop, open /pair and scan the QR code for “iPad · Family board”. Then keep this page open." />
      </div>
    );
  }

  const c = hub.caseData;
  const doc = docFor(c, "ipad");
  const active = Boolean(c && c.status !== "CLOSED");
  const status = c?.status ?? null;

  const onAction = (type: string, params: Record<string, unknown>) => {
    void hub.sendAction(type, params);
  };

  return (
    <div className={`device-page ipad-page${active ? " is-active" : ""}`}>
      <header className="ipad-top">
        <div className="ipad-top-left">
          <Brand />
          <span className="ipad-top-sep" aria-hidden>
            ·
          </span>
          <span className="ipad-top-title">Family board</span>
        </div>
        <div className="device-top-right">
          {c ? <span className="ipad-case-id">{c.id}</span> : null}
          {status ? <StatusPill status={status} /> : <span className="pill pill-muted">All quiet</span>}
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
        <NotPaired title="Not paired with Hearth yet" detail={hub.helloError ?? "Open /pair on the laptop and scan the iPad's QR code."} />
      ) : null}

      {hub.status === "ok" && c && doc?.oui ? (
        <main className="ipad-stage">
          <HearthRenderer
            role="ipad"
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
        <main className="ipad-idle">
          <div className="ipad-idle-icon" aria-hidden>
            🏡
          </div>
          <h1>The family board is quiet.</h1>
          <p>
            When a suspicious call starts, this board fills in live: the case timeline, each of the caller's claims and who is checking it,
            where everyone is, and pre-filled FTC and TIGTA report drafts built from the case's tagged Monid runs.
          </p>
        </main>
      ) : null}

      {hub.status === "ok" ? (
        <div className="ipad-extra">
          <WhisperCard active={active} />
          <WeatherCard weather={hub.weather} now={now} />
        </div>
      ) : null}

      {hub.status === "ok" ? (
        <footer className="ipad-foot">
          <span>Simulated scam call (AI voice) · Simulated IRS account lookup</span>
          <span className="ipad-foot-links">
            <a href="https://reportfraud.ftc.gov/" target="_blank" rel="noreferrer">
              reportfraud.ftc.gov ↗
            </a>
            <a href="https://www.treasury.gov/tigta/contact_report_scam.shtml" target="_blank" rel="noreferrer">
              TIGTA IRS-impersonation report ↗
            </a>
          </span>
        </footer>
      ) : null}
    </div>
  );
}
