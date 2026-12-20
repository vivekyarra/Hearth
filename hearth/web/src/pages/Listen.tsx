import { useCallback, useEffect, useRef, useState } from "react";
import { Brand, ConnectionDot, NotifyToast, StatusPill } from "../components/Common";
import { useHub } from "../lib/hub";
import { useNow, useWakeLock } from "../lib/hooks";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SpeechRecognitionLike = any;

function makeRecognition(lang: string): SpeechRecognitionLike | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) return null;
  try {
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.lang = lang === "hi" ? "hi-IN" : "en-US";
    return r;
  } catch {
    return null;
  }
}

function pickChunkMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // keep trying
    }
  }
  return "";
}

const FLAG_ICON: Record<string, string> = { payment: "💳", threat: "⚖️", secrecy: "🤫", urgency: "⏰", authority: "🏛️" };

export function Listen() {
  const hub = useHub({ roleKey: "listen", listen: true });
  const now = useNow(1000);
  const [listening, setListening] = useState(false);
  const [phase, setPhase] = useState<"idle" | "starting" | "on" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [speechErr, setSpeechErr] = useState<string | null>(null);
  const [finals, setFinals] = useState<string[]>([]);
  const [interim, setInterim] = useState("");
  const [chunksSent, setChunksSent] = useState(0);
  const [lastChunkAt, setLastChunkAt] = useState<number | null>(null);
  const [speechOn, setSpeechOn] = useState(false);
  const [manual, setManual] = useState("");

  const speechSupported = useRef<boolean>(true);
  const listeningRef = useRef(false);
  const recogRef = useRef<SpeechRecognitionLike | null>(null);
  const recogWantedRef = useRef(false);
  const restartTimer = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunkBufRef = useRef<Blob[]>([]);
  const chunkMimeRef = useRef<string>("");
  const flushTimer = useRef<number | null>(null);
  const socketRef = useRef(hub.socket);
  socketRef.current = hub.socket;
  const capsRef = useRef<{ final: string; at: number }[]>([]);

  useWakeLock(listening);

  const emitFinal = useCallback((text: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return;
    capsRef.current.push({ final: clean, at: Date.now() });
    capsRef.current = capsRef.current.slice(-30);
    setFinals(capsRef.current.map((c) => c.final));
    socketRef.current.emit("listen:caption", { text: clean, final: true });
  }, []);

  const flushChunk = useCallback(() => {
    const parts = chunkBufRef.current;
    if (parts.length === 0) return;
    chunkBufRef.current = [];
    const mime = chunkMimeRef.current || "audio/webm";
    const blob = new Blob(parts, { type: mime });
    if (blob.size < 1200) return; // skip near-silent fragments
    void blob.arrayBuffer().then((buf) => {
      socketRef.current.emit("listen:chunk", buf, { mime: mime.split(";")[0] });
      setChunksSent((n) => n + 1);
      setLastChunkAt(Date.now());
    });
  }, []);

  const startRecognition = useCallback(() => {
    const lang = hub.config?.household.lang === "hi" ? "hi" : "en";
    const r = makeRecognition(lang);
    if (!r) {
      speechSupported.current = false;
      setSpeechErr("This browser has no Web Speech API. Live captions won't appear — use Chrome or Edge, or type captions below.");
      return;
    }
    recogRef.current = r;
    recogWantedRef.current = true;
    r.onstart = () => setSpeechOn(true);
    r.onresult = (ev: SpeechRecognitionLike) => {
      let live = "";
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const text = (res[0]?.transcript ?? "").trim();
        if (!text) continue;
        if (res.isFinal) emitFinal(text);
        else live += `${text} `;
      }
      const cleanLive = live.replace(/\s+/g, " ").trim();
      setInterim(cleanLive);
      if (cleanLive) socketRef.current.emit("listen:caption", { text: cleanLive, final: false });
    };
    r.onerror = (ev: { error?: string; message?: string }) => {
      const code = ev?.error ?? "unknown";
      if (code === "no-speech" || code === "aborted") return;
      if (code === "not-allowed" || code === "service-not-allowed") {
        recogWantedRef.current = false;
        setSpeechErr("Microphone permission for speech recognition was blocked. Allow the mic and start again.");
        setSpeechOn(false);
        return;
      }
      if (code === "network") {
        setSpeechErr("Web Speech needs a network connection in this browser. Captions may pause — audio chunks still upload.");
        return;
      }
      setSpeechErr(`Speech recognition: ${code}`);
    };
    r.onend = () => {
      setSpeechOn(false);
      if (recogWantedRef.current && listeningRef.current && recogRef.current === r) {
        if (restartTimer.current) window.clearTimeout(restartTimer.current);
        restartTimer.current = window.setTimeout(() => {
          if (recogWantedRef.current && listeningRef.current) {
            try {
              r.start();
            } catch {
              // already started
            }
          }
        }, 300);
      }
    };
    try {
      r.start();
    } catch {
      // start throws if already running; onstart will follow
    }
  }, [emitFinal, hub.config?.household.lang]);

  const stopAll = useCallback(() => {
    listeningRef.current = false;
    if (restartTimer.current) {
      window.clearTimeout(restartTimer.current);
      restartTimer.current = null;
    }
    if (flushTimer.current) {
      window.clearInterval(flushTimer.current);
      flushTimer.current = null;
    }
    recogWantedRef.current = false;
    const r = recogRef.current;
    if (r) {
      try {
        r.onend = null;
        r.stop();
      } catch {
        // ignore
      }
    }
    recogRef.current = null;
    const rec = recorderRef.current;
    if (rec) {
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    flushChunk();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setSpeechOn(false);
    setInterim("");
    setListening(false);
    setPhase("idle");
  }, [flushChunk]);

  const startAll = useCallback(async () => {
    setError(null);
    setSpeechErr(null);
    setPhase("starting");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This browser can't use the microphone here. Open the page on localhost or HTTPS.");
      setPhase("error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      streamRef.current = stream;
      listeningRef.current = true;
      capsRef.current = [];
      setFinals([]);
      setInterim("");
      setChunksSent(0);
      setLastChunkAt(null);

      // 1) Web Speech for live captions
      startRecognition();

      // 2) MediaRecorder in parallel: 8-second chunks to the hub (Monid speech-to-text)
      if (typeof MediaRecorder !== "undefined") {
        chunkMimeRef.current = pickChunkMime();
        chunkBufRef.current = [];
        try {
          const rec = chunkMimeRef.current ? new MediaRecorder(stream, { mimeType: chunkMimeRef.current }) : new MediaRecorder(stream);
          recorderRef.current = rec;
          rec.ondataavailable = (ev: BlobEvent) => {
            if (ev.data && ev.data.size > 0) chunkBufRef.current.push(ev.data);
          };
          rec.onstop = () => {
            // recorder stopped: flush whatever is left
            flushChunk();
          };
          rec.start(1000);
          flushTimer.current = window.setInterval(() => flushChunk(), 8000);
        } catch (e) {
          setError(`Audio recording could not start: ${(e as Error).message}. Live captions may still work.`);
        }
      } else {
        setError("MediaRecorder isn't available in this browser, so audio chunks won't be uploaded. Captions may still work.");
      }

      setListening(true);
      setPhase("on");
    } catch (err) {
      const name = (err as { name?: string }).name ?? "";
      setError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone permission was blocked. Click the lock icon in the address bar, allow the microphone, then press Start again."
          : name === "NotFoundError"
            ? "No microphone was found on this laptop."
            : (err as Error).message || "Could not start listening.",
      );
      setPhase("error");
    }
  }, [flushChunk, startRecognition]);

  useEffect(
    () => () => {
      listeningRef.current = false;
      recogWantedRef.current = false;
      if (restartTimer.current) window.clearTimeout(restartTimer.current);
      if (flushTimer.current) window.clearInterval(flushTimer.current);
      try {
        recogRef.current?.stop();
      } catch {
        // ignore
      }
      try {
        if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
      } catch {
        // ignore
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const sendManual = () => {
    const text = manual.replace(/\s+/g, " ").trim();
    if (!text) return;
    emitFinal(text);
    setManual("");
  };

  const c = hub.caseData;
  const active = Boolean(c && c.status !== "CLOSED");
  const lines = active ? c?.transcript.segments.slice(-6) ?? [] : [];

  return (
    <div className="listen-page">
      <header className="listen-head">
        <Brand />
        <div className="listen-head-right">
          {c && active ? <StatusPill status={c.status} /> : <span className="pill pill-muted">No active case</span>}
          <ConnectionDot connected={hub.connected} label="" />
          <a className="btn btn-ghost btn-sm" href="/console">
            Console
          </a>
        </div>
      </header>

      <NotifyToast notify={hub.notify} />

      <main className="listen-main">
        <section className={`listen-hero${listening ? " is-on" : ""}`}>
          <div className="listen-mic" aria-hidden>
            <span className="listen-mic-ring" />
            <span className="listen-mic-icon">🎙️</span>
          </div>
          <h1>{listening ? "Hearth is listening (speakerphone)" : "Put the call on speaker, next to this laptop."}</h1>
          <p className="listen-sub">
            {listening
              ? "Captions stream to the TV and Papa's phone in about a second. Audio goes out in 8-second chunks for accurate speech-to-text."
              : "Android and iOS don't let apps record a cellular call, so Hearth listens the honest way: the phone on speakerphone, and this laptop's microphone."}
          </p>
          <div className="listen-actions">
            {!listening ? (
              <button type="button" className="btn btn-primary btn-lg" onClick={() => void startAll()} disabled={phase === "starting"}>
                {phase === "starting" ? "Starting…" : "▶ Start listening"}
              </button>
            ) : (
              <button type="button" className="btn btn-danger btn-lg" onClick={stopAll}>
                ■ Stop listening
              </button>
            )}
            <span className={`listen-pill ${hub.armed ? "is-armed" : "is-off"}`}>
              {hub.armed ? "● Listener armed — auto-start on" : "○ Listener disarmed"}
            </span>
          </div>
          {error ? (
            <div className="listen-warn" role="alert">
              {error}
            </div>
          ) : null}
          {speechErr ? (
            <div className="listen-warn listen-warn-soft" role="status">
              {speechErr}
            </div>
          ) : null}
        </section>

        <div className="listen-grid">
          <section className="listen-card listen-captions">
            <header className="listen-card-head">
              <h2>Live captions</h2>
              <span className="listen-card-meta">
                Web Speech API · {speechOn ? "hearing you" : listening ? "starting / reconnecting…" : "idle"}
              </span>
            </header>
            <div className="listen-caption-feed" aria-live="polite">
              {finals.length === 0 && !interim ? (
                <p className="listen-empty">{listening ? "Say something — captions will appear here, and on the TV within a second." : "Captions appear here once you start listening."}</p>
              ) : null}
              {finals.map((f, i) => (
                <p key={i} className="listen-final">
                  {f}
                </p>
              ))}
              {interim ? <p className="listen-interim">{interim}…</p> : null}
            </div>
            <div className="listen-manual">
              <label htmlFor="manual-caption">No live captions? Type what you hear on speakerphone</label>
              <div className="listen-manual-row">
                <input
                  id="manual-caption"
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") sendManual();
                  }}
                  placeholder="e.g. This is Officer Brooks with the IRS, you owe $4,800…"
                  autoComplete="off"
                />
                <button type="button" className="btn btn-ghost" onClick={sendManual} disabled={!manual.trim()}>
                  Send caption
                </button>
              </div>
              <p className="listen-fine">Typed captions are marked as Web Speech captions in the case — they're only a fallback for rehearsals without speech recognition.</p>
            </div>
          </section>

          <section className="listen-card listen-audio">
            <header className="listen-card-head">
              <h2>Audio chunks → speech-to-text</h2>
              <span className={`badge ${listening ? "badge-llm" : "badge-idle"}`}>{listening ? "recording" : "idle"}</span>
            </header>
            <div className="listen-audio-stats">
              <div>
                <strong>{chunksSent}</strong>
                <span>chunk{chunksSent === 1 ? "" : "s"} sent</span>
              </div>
              <div>
                <strong>8 s</strong>
                <span>per chunk (MediaRecorder)</span>
              </div>
              <div>
                <strong>{lastChunkAt ? `${Math.max(0, Math.round((now - lastChunkAt) / 1000))}s` : "—"}</strong>
                <span>since last chunk</span>
              </div>
            </div>
            <p className="listen-fine">
              Chunks are stored by the hub and sent to Monid speech-to-text. In fixture mode the synthetic transcript is replayed only when the
              spoken words actually match the demo script — and it's labelled as a fixture, never as live proof.
            </p>
            <div className={`listen-auto-note ${hub.armed ? "" : "is-off"}`}>
              <strong>{hub.armed ? "Auto-start is armed." : "Auto-start is disarmed."}</strong>{" "}
              {hub.armed
                ? "If Hearth hears money, authority and urgency within 20 seconds and no case is open yet, it starts a case on its own."
                : "Hearth will caption but won't open a case by itself. Press “Someone is asking for money” on Grandma's phone or Start case on the console."}
            </div>
          </section>
        </div>

        <section className="listen-card listen-case">
          <header className="listen-card-head">
            <h2>On the case {c ? `· ${c.id}` : ""}</h2>
            {active ? <span className="listen-card-meta">{c?.scenario === "irs" ? "IRS impersonation scenario" : c?.scenario === "grandson" ? "Family emergency scenario" : "General scenario"}</span> : <span className="listen-card-meta">Nothing open yet</span>}
          </header>
          {active && c ? (
            <div className="listen-case-grid">
              <div>
                <h3>Transcript {c.transcript.live ? <span className="listen-hearing">· hearing now…</span> : null}</h3>
                <div className="listen-case-transcript">
                  {lines.length === 0 && !c.transcript.live ? <p className="c-muted">No words yet.</p> : null}
                  {lines.map((s, i) => (
                    <p key={`${s.t}-${i}`} className={`listen-seg src-${s.source}`}>
                      {s.text}
                      {s.source === "monid-stt" ? <span className="c-seg-badge">accurate</span> : null}
                    </p>
                  ))}
                  {c.transcript.live ? <p className="listen-seg is-live">{c.transcript.live}</p> : null}
                </div>
              </div>
              <div>
                <h3>Red flags caught by rules</h3>
                {c.redFlags.length === 0 ? (
                  <p className="c-muted">None yet.</p>
                ) : (
                  <div className="papa-flags">
                    {c.redFlags.slice(-8).reverse().map((f, i) => (
                      <span key={`${f.phrase}-${i}`} className={`papa-flag fk-${f.kind}`}>
                        <span aria-hidden>{FLAG_ICON[f.kind] ?? "🚩"}</span> “{f.phrase}”
                      </span>
                    ))}
                  </div>
                )}
                <h3 style={{ marginTop: 18 }}>Claims so far</h3>
                {c.claims.length === 0 ? (
                  <p className="c-muted">None extracted yet.</p>
                ) : (
                  <ul className="listen-claims">
                    {c.claims.map((cl) => (
                      <li key={cl.id}>
                        <span className={`listen-claim-status st-${cl.status === "contradicted" ? "contradicted" : cl.status === "supported" ? "supported" : cl.status === "checking" ? "checking" : "open"}`}>{cl.status}</span>
                        <span>{cl.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <p className="listen-empty">
              {c && c.status === "CLOSED"
                ? "The last case is closed. Tap Reset on the console before the next rehearsal, or just keep talking — the armed listener can open a new case."
                : "Start a case from Grandma's phone or the console, or just say the scam script — with the listener armed, Hearth opens a case by itself."}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
