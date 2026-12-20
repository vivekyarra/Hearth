import { useEffect, useRef, useState } from "react";
import { Brand, NotPaired, StatusPill } from "../components/Common";
import { docFor, readStoredToken, useHub } from "../lib/hub";
import { useNow, useSpatialNav, useWakeLock } from "../lib/hooks";
import { DEFAULT_HOUSEHOLD, type HouseholdInfo } from "../lib/placeholders";
import { HearthRenderer } from "../openui/HearthRenderer";
import type { AudioPlay, NotificationInfo } from "../types";

const SLIDES: { src: string; alt: string }[] = [
  { src: "/family/martha.svg", alt: "Illustration of Martha" },
  { src: "/family/kitchen.svg", alt: "Illustration of the family kitchen" },
  { src: "/family/david.svg", alt: "Illustration of David, Martha's son" },
  { src: "/family/rohan.svg", alt: "Illustration of Rohan, Martha's grandson" },
];

function householdOf(config: { household: HouseholdInfo } | null): HouseholdInfo {
  return config?.household ?? DEFAULT_HOUSEHOLD;
}

/**
 * The living-room TV (BUILD_SPEC §11.1): a 1920×1080 stage scaled to the screen, a slow family-photo
 * slideshow while idle, a one-time "Press OK to start Hearth" gate (so audio can autoplay later),
 * D-pad spatial navigation, Wake Lock, and `tv:keepalive` every 30 seconds.
 */
export function Tv() {
  const [token] = useState(() => readStoredToken("tv").token);
  const hub = useHub({ roleKey: "tv" });
  const now = useNow(1000);
  const [started, setStarted] = useState(false);
  const [scale, setScale] = useState(1);
  const [slide, setSlide] = useState(0);
  const [queue, setQueue] = useState<AudioPlay[]>([]);
  const [current, setCurrent] = useState<AudioPlay | null>(null);
  const [banner, setBanner] = useState<(NotificationInfo & { seq?: number }) | null>(null);
  const [audioNote, setAudioNote] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const gateRef = useRef<HTMLButtonElement | null>(null);

  const household = householdOf(hub.config);
  const c = hub.caseData;
  const doc = docFor(c, "tv");
  const active = Boolean(c && c.status !== "CLOSED");
  const showCase = Boolean(c && doc?.oui);
  const showListening = active && (c?.status === "LISTENING" || c?.status === "INVESTIGATING");

  useWakeLock(started);
  useSpatialNav(stageRef, started);

  // Scale the 1920×1080 stage to fit whatever screen the TV browser reports.
  useEffect(() => {
    const fit = () => {
      const vw = window.innerWidth || 1920;
      const vh = window.innerHeight || 1080;
      setScale(Math.min(vw / 1920, vh / 1080));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // Slow family-photo slideshow.
  useEffect(() => {
    const t = window.setInterval(() => setSlide((s) => (s + 1) % SLIDES.length), 6500);
    return () => window.clearInterval(t);
  }, []);

  // Keepalive every 30 s (and immediately when the gate is passed).
  useEffect(() => {
    if (!started) return;
    const beat = () => {
      if (hub.socket.connected) hub.socket.emit("tv:keepalive", {});
    };
    beat();
    const t = window.setInterval(beat, 30_000);
    const onVis = () => {
      if (document.visibilityState === "visible") beat();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [started, hub.socket, hub.connected]);

  // Incoming audio: Rohan's voice notes and Hearth's spoken lines.
  useEffect(() => {
    const s = hub.socket;
    const onPlay = (p: AudioPlay) => {
      if (!p || !p.url) return;
      setQueue((q) => [...q, p]);
    };
    s.on("audio:play", onPlay);
    return () => {
      s.off("audio:play", onPlay);
    };
  }, [hub.socket]);

  useEffect(() => {
    if (!started || current || queue.length === 0) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    setCurrent(next);
    setAudioNote(null);
    const a = audioRef.current;
    if (!a) {
      setCurrent(null);
      return;
    }
    a.pause();
    a.src = next.url;
    a.currentTime = 0;
    a.volume = 1;
    a.play().catch(() => {
      setAudioNote("Sound was blocked. Press OK on the remote once, then try again.");
      window.setTimeout(() => setCurrent(null), 2500);
    });
  }, [queue, current, started]);

  // Notifications as a big readable banner.
  useEffect(() => {
    const n = hub.notify;
    if (!n) return;
    setBanner(n);
    const t = window.setTimeout(() => {
      setBanner((b) => (b && b.t === n.t ? null : b));
    }, 7000);
    return () => window.clearTimeout(t);
  }, [hub.notify]);

  // Focus management: gate button on boot. On a new screen, start at the top and only auto-focus
  // the first action button when it is already in view — focusing an evidence link far down the
  // page would scroll past the headline ("HANG UP NOW"). Arrow keys use spatial navigation.
  useEffect(() => {
    if (!started) {
      gateRef.current?.focus();
      return;
    }
    if (!showCase) return;
    const root = stageRef.current;
    if (root) root.scrollTop = 0;
    const t = window.setTimeout(() => {
      const stage = stageRef.current;
      if (!stage) return;
      stage.scrollTop = 0;
      const ae = document.activeElement as HTMLElement | null;
      if (ae && ae !== document.body && stage.contains(ae)) return;
      const first = stage.querySelector<HTMLElement>('button:not([disabled]), [role="button"]');
      if (!first) return;
      const sr = stage.getBoundingClientRect();
      const fr = first.getBoundingClientRect();
      if (fr.top >= sr.top && fr.bottom <= sr.bottom) first.focus({ preventScroll: true });
    }, 140);
    return () => window.clearTimeout(t);
  }, [started, showCase, c?.status, doc?.oui]);

  if (!token) {
    return (
      <div className="tv-notpaired">
        <NotPaired title="This TV isn't paired yet" detail="On the laptop, open /pair and scan the QR code for “TV · Martha's living room”, or open that link on the TV browser." />
      </div>
    );
  }

  const passGate = () => {
    setStarted(true);
    try {
      audioRef.current?.load();
    } catch {
      // ignore
    }
  };

  const timeText = new Date(now).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const dateText = new Date(now).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const onAction = (type: string, params: Record<string, unknown>) => {
    void hub.sendAction(type, params);
  };

  return (
    <div className="tv-viewport" ref={viewportRef}>
      <div className="tv-stage" ref={stageRef} style={{ transform: `translate(-50%, -50%) scale(${scale})` }} data-started={started ? "1" : "0"}>
        {!started ? (
          <>
            <div className="tv-idle">
              <div className="tv-slides">
                {SLIDES.map((s, i) => (
                  <img key={s.src} src={s.src} alt={s.alt} className={i === slide ? "is-active" : ""} draggable={false} />
                ))}
                <div className="tv-slides-shade" />
              </div>
              <div className="tv-idle-top">
                <Brand />
                <div className="tv-clock">
                  <strong>{timeText}</strong>
                  <span>{dateText}</span>
                </div>
              </div>
              <div className="tv-idle-bottom">
                <div className="tv-idle-title">{household.family.grandma || household.name}'s living room</div>
                <div className="tv-idle-sub">Family photos · Hearth is standing by</div>
              </div>
            </div>
            <div className="tv-gate">
              <button type="button" ref={gateRef} className="tv-gate-btn" onClick={passGate} autoFocus>
                <span className="tv-gate-flame" aria-hidden>
                  🔥
                </span>
                <span className="tv-gate-title">Press OK to start Hearth</span>
                <span className="tv-gate-sub">Arrow keys or remote to move · OK / Enter to choose</span>
              </button>
            </div>
          </>
        ) : (
          <>
            {showCase && c && doc ? (
              <div className="tv-screen-wrap" key={c.id}>
                <HearthRenderer
                  role="tv"
                  doc={doc}
                  stream={hub.stream}
                  caseData={c}
                  household={household}
                  wallet={hub.wallet}
                  onAction={onAction}
                  className="tv-renderer"
                />
              </div>
            ) : null}

            {!showCase ? (
              <div className="tv-idle">
                <div className="tv-slides">
                  {SLIDES.map((s, i) => (
                    <img key={s.src} src={s.src} alt={s.alt} className={i === slide ? "is-active" : ""} draggable={false} />
                  ))}
                  <div className="tv-slides-shade" />
                </div>
                <div className="tv-idle-top">
                  <Brand />
                  <div className="tv-clock">
                    <strong>{timeText}</strong>
                    <span>{dateText}</span>
                  </div>
                </div>
                <div className="tv-idle-bottom">
                  <div className="tv-idle-title">{household.family.grandma || household.name}'s living room</div>
                  <div className="tv-idle-sub">{c ? "Hearth is waking up…" : "Hearth is standing by. Nothing suspicious right now."}</div>
                </div>
              </div>
            ) : null}

            {/* HUD: clock + verdict while a case is on screen. */}
            {showCase && c ? (
              <div className="tv-hud">
                <div className="tv-hud-left">
                  {showListening ? (
                    <span className="tv-listening">
                      <span className="dot-live" aria-hidden /> Hearth is listening (speakerphone)
                    </span>
                  ) : null}
                </div>
                <div className="tv-hud-right">
                  <StatusPill status={c.status} />
                  <span className="tv-hud-clock">{timeText}</span>
                </div>
              </div>
            ) : null}
          </>
        )}

        {/* Big notification banner (R3 secrecy ping, HOLD, HANG UP, closed). */}
        {banner ? (
          <div className={`tv-banner tb-${banner.kind}`} role="alert">
            <strong>{banner.title}</strong>
            <span>{banner.body}</span>
          </div>
        ) : null}

        {/* Audio caption overlay: "🔊 Rohan says: …" (BUILD_SPEC §11.5). */}
        {current ? (
          <div className="tv-caption" role="status">
            <span className="tv-caption-who">
              🔊 {current.kind === "voicenote" ? `${current.from ?? household.family.rohan} says:` : "Hearth says:"}
            </span>
            <span className="tv-caption-text">{current.caption ?? ""}</span>
          </div>
        ) : null}
        {audioNote ? <div className="tv-audio-note">{audioNote}</div> : null}

        <div
          style={{
            position: "absolute",
            top: 18,
            left: "50%",
            transform: "translateX(-50%)",
            padding: "4px 16px",
            borderRadius: 999,
            background: "rgba(0,0,0,0.45)",
            textAlign: "center",
            fontSize: 18,
            color: "rgba(255,255,255,0.86)",
            letterSpacing: "0.02em",
            whiteSpace: "nowrap",
            pointerEvents: "none",
            zIndex: 30,
          }}
        >
          Simulated scam call (AI voice) · Simulated IRS account lookup
        </div>

        {started && !hub.connected ? <div className="tv-offline">Reconnecting to Hearth…</div> : null}

        <audio
          ref={audioRef}
          preload="auto"
          onEnded={() => {
            if (current?.noteId) hub.socket.emit("audio:played", { noteId: current.noteId });
            setCurrent(null);
          }}
          onError={() => {
            if (current) setAudioNote("That audio clip could not be played.");
            setCurrent(null);
          }}
        />
      </div>
    </div>
  );
}
