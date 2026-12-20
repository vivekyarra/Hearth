import { useEffect, useRef, useState } from "react";
import { Brand } from "../components/Common";

const SCRIPT =
  "This is Officer Daniel Brooks with the IRS. You owe $4,800 in back taxes. If you don't pay today with Target gift cards, police will arrest you within the hour. Do not discuss this with anyone.";

/**
 * Phone 2 / rehearsal page: plays the simulated AI scam voice (BUILD_SPEC §13).
 * The audio is generated once by `npm run demo:voice`; in fixture mode it is the local machine voice.
 */
export function Scammer() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [engine, setEngine] = useState<string>("");
  const [live, setLive] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let isLive = false;
      try {
        const h = await fetch("/api/health").then((r) => (r.ok ? r.json() : null));
        isLive = Boolean(h?.monidLive);
      } catch {
        isLive = false;
      }
      const candidates = isLive ? ["/audio/scam-irs.mp3", "/audio/scam-irs.wav"] : ["/audio/scam-irs.wav", "/audio/scam-irs.mp3"];
      for (const c of candidates) {
        try {
          const r = await fetch(c, { method: "HEAD" });
          if (r.ok) {
            if (!cancelled) {
              setUrl(c);
              setLive(isLive);
              setEngine(c.endsWith(".mp3") ? (isLive ? "Monid TTS (live)" : "Monid TTS (cached)") : "local machine voice (fixture)");
              setErr(null);
            }
            return;
          }
        } catch {
          // try next
        }
      }
      if (!cancelled) setErr("The scam-voice audio has not been generated yet. Run `npm run demo:voice` in hearth/ and reload.");
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = async () => {
    const a = audioRef.current;
    if (!a || !url) return;
    if (playing) {
      a.pause();
      a.currentTime = 0;
      setPlaying(false);
      return;
    }
    try {
      a.currentTime = 0;
      await a.play();
      setPlaying(true);
      setErr(null);
    } catch (e) {
      setErr(`Playback was blocked by the browser (${(e as Error).message}). Tap Play again.`);
    }
  };

  return (
    <div className="scammer-page">
      <header className="scammer-head">
        <Brand />
        <a className="btn btn-ghost btn-sm" href="/">
          ← Home
        </a>
      </header>
      <main className="scammer-main">
        <div className="scammer-badge">SIMULATED · AI voice · demo only</div>
        <h1>Scam call audio</h1>
        <p className="scammer-lede">
          The “caller” for the demo. On filming day, Phone 2 calls Grandma's phone for real over the cellular network, Grandma answers on
          speaker next to the laptop, and you press Play here.
        </p>

        <div className="scammer-phone">
          <div className="scammer-avatar" aria-hidden>
            ☎️
          </div>
          <div className="scammer-caller">
            <strong>“Officer Daniel Brooks · IRS”</strong>
            <span>AI-generated voice — not a real person or agency</span>
          </div>
          <div className="scammer-wave" aria-hidden>
            {Array.from({ length: 24 }).map((_, i) => (
              <span key={i} className={playing ? "is-playing" : ""} style={{ animationDelay: `${(i % 8) * 90}ms`, height: `${18 + ((i * 13) % 42)}px` }} />
            ))}
          </div>
          <div className="scammer-progress" aria-hidden>
            <div style={{ width: `${progress}%` }} />
          </div>
          <button type="button" className="scammer-play" onClick={() => void toggle()} disabled={!url}>
            {playing ? "■ Stop" : "▶ Play the scam call"}
          </button>
          <audio
            ref={audioRef}
            src={url ?? undefined}
            preload="auto"
            onTimeUpdate={(e) => {
              const a = e.currentTarget;
              setProgress(a.duration ? (a.currentTime / a.duration) * 100 : 0);
            }}
            onEnded={() => {
              setPlaying(false);
              setProgress(0);
            }}
            onPause={() => setPlaying(false)}
          />
          {err ? (
            <div className="scammer-err" role="alert">
              {err}
            </div>
          ) : null}
        </div>

        <section className="scammer-script">
          <h2>Script</h2>
          <blockquote>“{SCRIPT}”</blockquote>
          <div className="scammer-meta">
            {url ? (
              <>
                <span>Audio: <code>{url}</code></span>
                <span>Engine: {engine}</span>
                <span className={live || url.endsWith(".mp3") ? "tag-live" : "tag-fixture"}>
                  {live || url.endsWith(".mp3") ? "Monid TTS run — tagged to the case" : "Fixture / simulated voice — not billed"}
                </span>
              </>
            ) : (
              <span>No audio file yet</span>
            )}
          </div>
        </section>

        <section className="scammer-how">
          <h2>How to run the real call</h2>
          <ol>
            <li>Pair the TV, Grandma's phone, Papa's phone, Rohan's phone and the iPad from <a href="/pair">/pair</a>.</li>
            <li>Open <a href="/listen">/listen</a> on this laptop and press <strong>Start listening</strong>. Put it on speaker.</li>
            <li>From Phone 2, call Grandma's phone. Ask her to answer on <strong>speakerphone</strong> next to the laptop.</li>
            <li>Press <strong>Play</strong> here so the laptop mic hears the scammer.</li>
            <li>Watch the TV, Papa's phone and Rohan's phone change as the claims are checked.</li>
          </ol>
          <p className="scammer-fine">
            Rehearsal without a second phone: use <strong>Play scam audio</strong> on the <a href="/console">console</a> — it plays from the
            laptop speakers directly.
          </p>
        </section>
      </main>
    </div>
  );
}
