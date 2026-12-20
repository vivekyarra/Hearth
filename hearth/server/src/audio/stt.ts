import { EventEmitter } from "node:events";
import { config } from "../config";
import { store } from "../hub/caseStore";
import { loadFixture } from "../monid/client";
import { monidUtilityRun } from "../monid/engine";

/**
 * Monid speech-to-text (ElevenLabs Scribe) for the evidence transcript (BUILD §11.8).
 * Live mode: sends the recorded audio to the routed STT endpoint through the engine.
 * Fixture mode: replays the SYNTHETIC stt fixture; every run is labelled fixture-not-billed.
 */

interface SttSegment {
  text: string;
  start?: number;
  end?: number;
}

export class SttService extends EventEmitter {
  private chunks: { mime: string; bytes: number; t: number }[] = [];
  private sttRunning = false;
  private lastSttAt = 0;

  get chunkCount(): number {
    return this.chunks.length;
  }

  get lastChunk(): { mime: string; bytes: number; t: number } | null {
    return this.chunks.length ? this.chunks[this.chunks.length - 1] : null;
  }

  /** Called when the listener uploads an 8-second audio chunk. */
  private sttGaveUpFor: string | null = null;

  async onChunk(buf: Buffer, mime: string): Promise<void> {
    this.chunks.push({ mime, bytes: buf.length, t: Date.now() });
    if (this.chunks.length > 240) this.chunks.shift();
    this.emit("chunk", { bytes: buf.length, mime, count: this.chunks.length });
    // Live: transcribe every third chunk (~24s of audio). Fixture mode waits for end-of-call / manual flush.
    if (config.monid.live && this.chunks.length % 3 === 0) void this.transcribeLatest();
  }

  /** Transcribe the accumulated audio. Returns true when an STT run produced segments. */
  async transcribeLatest(): Promise<boolean> {
    const c = store.case;
    if (!c || this.sttRunning || this.chunks.length === 0) return false;
    // One honest attempt per case: if no Monid STT tool can be filled, don't retry (and re-log) every 24s.
    if (this.sttGaveUpFor === c.id) return false;
    if (Date.now() - this.lastSttAt < 1500) return false;
    this.sttRunning = true;
    try {
      const live = config.monid.live;
      const extra: Record<string, string> = {
        audioUrl: live ? `${config.publicUrl || `http://localhost:${config.port}`}/api/audio/chunk/latest` : "fixture://listener-chunks",
      };
      const outcome = await monidUtilityRun("stt", extra, c.id);
      this.lastSttAt = Date.now();
      if (!outcome.ok) {
        this.sttGaveUpFor = c.id;
        return false;
      }

      let segments: SttSegment[] = [];
      if (!live) {
        const f = loadFixture("stt");
        const out = Object.values(f?.runs ?? {})[0]?.response?.output as { segments?: SttSegment[]; text?: string } | undefined;
        segments = out?.segments ?? (out?.text ? [{ text: out.text }] : []);
      } else {
        const out = outcome.output as { segments?: SttSegment[]; text?: string; transcript?: string } | undefined;
        segments = out?.segments ?? (out?.text || out?.transcript ? [{ text: out.text ?? out.transcript ?? "" }] : []);
      }
      if (!segments.length) return false;
      const runId = outcome.runId ?? "fixture_stt";
      const t0 = Date.now();
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
      const words = (s: string) => new Set(norm(s).split(" ").filter((w) => w.length > 2));
      const overlap = (a: string, b: string) => {
        const A = words(a);
        const B = words(b);
        if (A.size === 0 || B.size === 0) return 0;
        let hit = 0;
        for (const w of A) if (B.has(w)) hit++;
        return hit / Math.min(A.size, B.size);
      };
      store.mutate(
        "monid",
        "transcript_segment",
        (cc) => {
          // Accurate STT segments replace the rough Web Speech captions they overlap with.
          for (const s of segments) {
            const text = s.text.trim();
            if (!text) continue;
            let best: (typeof cc.transcript.segments)[number] | null = null;
            let bestScore = 0;
            for (const seg of cc.transcript.segments) {
              if (seg.source === "monid-stt" && seg.text === text) {
                best = seg;
                bestScore = 2;
                break;
              }
              const sc = overlap(seg.text, text);
              if (sc > bestScore && sc >= 0.3) {
                best = seg;
                bestScore = sc;
              }
            }
            if (best && bestScore === 2) continue;
            if (best) {
              best.text = text;
              best.source = "monid-stt";
              best.runId = runId;
            } else {
              cc.transcript.segments.push({ t: t0 + Math.round((s.start ?? 0) * 1000), text, source: "monid-stt", runId });
            }
          }
          cc.transcript.segments.sort((a, b) => a.t - b.t);
        },
        { runId, segments: segments.length, fixture: !live },
      );
      this.emit("transcript", { runId, segments: segments.length, fixture: !live });
      return true;
    } catch (err) {
      console.warn("[stt] failed:", (err as Error).message);
      return false;
    } finally {
      this.sttRunning = false;
    }
  }

  reset() {
    this.chunks = [];
    this.lastSttAt = 0;
  }
}

export const sttService = new SttService();
