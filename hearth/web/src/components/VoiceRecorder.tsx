import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";

/**
 * Rohan's hold-to-record voice note (BUILD_SPEC §11.5).
 *  - MediaRecorder: webm/opus on Chrome & Android, mp4 on Safari.
 *  - Web Speech API (optional) builds a short live caption; if unavailable the server uses
 *    "Voice note from Rohan" as the caption. Real audio is uploaded over `voicenote:upload`.
 */

type Phase = "requesting" | "ready" | "recording" | "sending" | "sent" | "error";

interface Props {
  open: boolean;
  onClose: () => void;
  socket: Socket;
  lang: string;
  onSent?: (noteId: string | undefined) => void;
}

function pickMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  for (const m of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // keep trying
    }
  }
  return "";
}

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
    r.lang = lang === "hi" ? "hi-IN" : "en-US";
    return r;
  } catch {
    return null;
  }
}

export function VoiceRecorder({ open, onClose, socket, lang, onSent }: Props) {
  const [phase, setPhase] = useState<Phase>("requesting");
  const [error, setError] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [elapsed, setElapsed] = useState(0);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const pressAtRef = useRef(0);
  const tapModeRef = useRef(false);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef<string>("");
  const captionRef = useRef("");
  const recogRef = useRef<SpeechRecognitionLike | null>(null);
  const wantRecogRef = useRef(false);
  const startAtRef = useRef(0);
  const autoStopRef = useRef<number | null>(null);
  const tickRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("requesting");
  const closedRef = useRef(false);
  const mountedRef = useRef(true);

  phaseRef.current = phase;

  const stopRecog = useCallback(() => {
    wantRecogRef.current = false;
    const r = recogRef.current;
    if (r) {
      try {
        r.onend = null;
        r.onresult = null;
        r.onerror = null;
        r.stop();
      } catch {
        // ignore
      }
    }
    recogRef.current = null;
  }, []);

  const cleanupMedia = useCallback(() => {
    if (autoStopRef.current) {
      window.clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (tickRef.current) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }
    stopRecog();
    const rec = recorderRef.current;
    if (rec) {
      try {
        if (rec.state !== "inactive") {
          rec.ondataavailable = null;
          rec.onstop = null;
          rec.stop();
        }
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, [stopRecog]);

  // Ask for the mic. Also called straight from a tap ("Turn on microphone"), because some phone
  // browsers only show the permission prompt in response to a user gesture.
  const requestMic = useCallback(async () => {
    setError(null);
    setPhase("requesting");
    mountedRef.current = true;
    closedRef.current = false;
      try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot access the microphone here (needs HTTPS or localhost).");
      if (typeof MediaRecorder === "undefined") throw new Error("This browser does not support MediaRecorder.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if (!mountedRef.current || closedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      setPhase("ready");
    } catch (err) {
      const name = (err as { name?: string }).name ?? "";
      const msg =
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone permission was blocked. Allow the mic for this site and try again."
          : name === "NotFoundError"
            ? "No microphone was found on this device."
            : (err as Error).message || "Could not open the microphone.";
      setError(msg);
      setPhase("error");
    }
  }, []);
  const requestMicRef = useRef(requestMic);
  requestMicRef.current = requestMic;

  // Open: ask for the mic and get the recorder ready.
  useEffect(() => {
    if (!open) return;
    mountedRef.current = true;
    closedRef.current = false;
    setPhase("requesting");
    setError(null);
    setCaption("");
    setElapsed(0);
    captionRef.current = "";
    chunksRef.current = [];
    mimeRef.current = pickMime();
    void requestMicRef.current();
    return () => {
      mountedRef.current = false;
    };
  }, [open]);

  // When the sheet closes: release everything.
  useEffect(() => {
    if (open) return;
    closedRef.current = true;
    cleanupMedia();
  }, [open, cleanupMedia]);

  // Unmount safety.
  useEffect(
    () => () => {
      mountedRef.current = false;
      closedRef.current = true;
      cleanupMedia();
    },
    [cleanupMedia],
  );

  const startRecognition = useCallback(() => {
    // On phones the speech recognizer competes with MediaRecorder for the mic and can kill the recording.
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) return;
    const r = makeRecognition(lang);
    if (!r) return;
    recogRef.current = r;
    wantRecogRef.current = true;
    r.onresult = (ev: SpeechRecognitionLike) => {
      let text = "";
      for (let i = 0; i < ev.results.length; i += 1) text += `${ev.results[i][0]?.transcript ?? ""} `;
      const clean = text.replace(/\s+/g, " ").trim();
      if (clean) {
        captionRef.current = clean.slice(0, 160);
        setCaption(captionRef.current);
      }
    };
    r.onerror = () => {
      // Speech recognition is a nice-to-have caption only; recording continues.
    };
    r.onend = () => {
      if (wantRecogRef.current && recogRef.current === r && phaseRef.current === "recording") {
        try {
          r.start();
        } catch {
          // ignore
        }
      }
    };
    try {
      r.start();
    } catch {
      // ignore
    }
  }, [lang]);

  const finalize = useCallback(
    (blob: Blob, durationMs: number, mime: string) => {
      const rec = recorderRef.current;
      recorderRef.current = null;
      cleanupMedia();
      const type = blob.type || mime || rec?.mimeType || "audio/webm";
      const finalCaption = (captionRef.current || "").trim().slice(0, 180) || "Voice note from Rohan";
      setPhase("sending");
      void (async () => {
        try {
          if (blob.size < 200) throw new Error("That recording was too short — tap, talk for a couple of seconds, then tap again.");
          const buf = await blob.arrayBuffer();
          socket.emit("voicenote:upload", buf, { mime: type.split(";")[0], caption: finalCaption, durationMs: Math.round(durationMs) }, (ack: unknown) => {
            const a = ack as { ok?: boolean; reason?: string; note?: { id?: string } } | undefined;
            if (!mountedRef.current || closedRef.current) return;
            if (a?.ok) {
              setPhase("sent");
              onSent?.(a.note?.id);
              window.setTimeout(() => {
                if (mountedRef.current) onClose();
              }, 1500);
            } else {
              setError(a?.reason ? `Could not send the voice note: ${a.reason}` : "Could not send the voice note.");
              setPhase("error");
            }
          });
        } catch (err) {
          if (!mountedRef.current || closedRef.current) return;
          setError((err as Error).message || "Could not send the voice note.");
          setPhase("error");
        }
      })();
    },
    [cleanupMedia, onClose, onSent, socket],
  );

  const finalizeRef = useRef<(() => void) | null>(null);

  const stopRecording = useCallback(() => {
    if (phaseRef.current !== "recording") return;
    const durationMs = performance.now() - startAtRef.current;
    stopRecog();
    if (autoStopRef.current) {
      window.clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (tickRef.current) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }
    const rec = recorderRef.current;
    const mime = mimeRef.current;
    if (rec && rec.state !== "inactive") {
      phaseRef.current = "sending";
      setPhase("sending");
      rec.stop(); // onstop → finalize with the collected chunks
      finalizeRef.current = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || mime || "audio/webm" });
        finalize(blob, durationMs, mime);
      };
    } else {
      finalize(new Blob(chunksRef.current, { type: mime || "audio/webm" }), durationMs, mime);
    }
  }, [finalize, stopRecog]);

  const startRecording = useCallback(() => {
    if (phaseRef.current !== "ready") return;
    const stream = streamRef.current;
    if (!stream) return;
    try {
      chunksRef.current = [];
      const mime = mimeRef.current;
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const fn = finalizeRef.current;
        finalizeRef.current = null;
        if (fn) fn();
      };
      phaseRef.current = "recording";
      setPhase("recording");
      setError(null);
      setElapsed(0);
      rec.start(200);
      startAtRef.current = performance.now();
      tickRef.current = window.setInterval(() => setElapsed(performance.now() - startAtRef.current), 100);
      autoStopRef.current = window.setTimeout(() => stopRecording(), 20_000);
      startRecognition();
    } catch (err) {
      setError((err as Error).message || "Could not start recording.");
      setPhase("error");
    }
  }, [startRecognition, stopRecording]);

  if (!open) return null;

  const secs = (elapsed / 1000).toFixed(1);
  const recording = phase === "recording";
  const holdDisabled = phase === "requesting" || phase === "sending" || phase === "sent" || phase === "error";

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Voice note to Grandma's TV" onClick={(e) => { if (e.target === e.currentTarget && phase !== "sending") onClose(); }}>
      <div className="sheet recorder-sheet">
        <div className="sheet-head">
          <div>
            <div className="sheet-kicker">Voice note → Grandma's TV</div>
            <h2>Tap to record. Tap again to send.</h2>
          </div>
          <button type="button" className="sheet-close" aria-label="Close" onClick={onClose} disabled={phase === "sending"}>
            ✕
          </button>
        </div>

        {phase === "requesting" ? (
          <div className="rec-status">
            <span className="spinner" aria-hidden /> Waiting for microphone permission…
            <button type="button" className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => void requestMic()}>
              🎙️ Turn on microphone
            </button>
          </div>
        ) : null}

        {phase === "error" ? (
          <div className="rec-error" role="alert">
            <strong>Couldn't record</strong>
            <span>{error}</span>
            <span style={{ fontSize: 13, opacity: 0.8 }}>
              Open this page in Chrome (not a QR-scanner app). Tap the lock icon in the address bar → Permissions → Microphone → Allow.
            </span>
            <div className="rec-error-actions">
              <button type="button" className="btn btn-primary" onClick={() => void requestMic()}>
                Try again
              </button>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        ) : null}

        {phase === "sent" ? (
          <div className="rec-sent" role="status">
            <div className="rec-sent-icon" aria-hidden>
              ✓
            </div>
            <strong>Sent. Playing on Grandma's TV now.</strong>
            <span>“{captionRef.current || "Voice note from Rohan"}”</span>
          </div>
        ) : null}

        {phase === "ready" || phase === "recording" || phase === "sending" ? (
          <>
            <div className={`rec-stage${recording ? " is-recording" : ""}`}>
              <div className="rec-bars" aria-hidden>
                {Array.from({ length: 9 }).map((_, i) => (
                  <span key={i} style={{ animationDelay: `${i * 90}ms` }} />
                ))}
              </div>
              <button
                type="button"
                className={`rec-hold${recording ? " is-down" : ""}`}
                disabled={holdDisabled}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (phaseRef.current === "recording") {
                    // second tap: stop and send
                    tapModeRef.current = false;
                    stopRecording();
                    return;
                  }
                  if (phaseRef.current !== "ready") return;
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                  pressAtRef.current = performance.now();
                  tapModeRef.current = false;
                  startRecording();
                }}
                onPointerUp={(e) => {
                  e.preventDefault();
                  if (phaseRef.current !== "recording") return;
                  // A quick tap starts tap mode (tap again to send); a real hold sends on release.
                  if (performance.now() - pressAtRef.current < 700) {
                    tapModeRef.current = true;
                    return;
                  }
                  if (!tapModeRef.current) stopRecording();
                }}
                onPointerCancel={() => {
                  // The browser took the touch (scroll / long-press): keep recording, switch to tap mode.
                  if (phaseRef.current === "recording") tapModeRef.current = true;
                }}
                onKeyDown={(e) => {
                  if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                    e.preventDefault();
                    startRecording();
                  }
                }}
                onKeyUp={(e) => {
                  if ((e.key === " " || e.key === "Enter") && phaseRef.current === "recording") {
                    e.preventDefault();
                    stopRecording();
                  }
                }}
              >
                <span className="rec-mic" aria-hidden>
                  🎙️
                </span>
                <span className="rec-hold-label">
                  {phase === "sending" ? "Sending…" : recording ? `Recording… ${secs}s — tap to send` : "Tap to record"}
                </span>
              </button>
              <p className="rec-hint">
                {recording ? "Speak naturally. It plays out loud on Grandma's TV at full volume." : "Tap the button, talk, then tap again to send (or hold while you talk). Up to 20 seconds."}
              </p>
            </div>
            <div className="rec-caption" aria-live="polite">
              <span className="rec-caption-label">Caption on TV</span>
              <span className="rec-caption-text">{caption.trim() || "Voice note from Rohan"}</span>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
