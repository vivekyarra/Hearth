import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, paths } from "../config";
import { monidUtilityRun } from "../monid/engine";

/** The AI scam voice script from BUILD_SPEC §2. */
export const SCAM_SCRIPT =
  "This is Officer Daniel Brooks with the IRS. You owe $4,800 in back taxes. If you don't pay today with Target gift cards, police will arrest you within the hour. Do not discuss this with anyone.";

export interface AudioAsset {
  file: string;
  url: string;
  engine: "monid-tts" | "local-tts";
  fixture: boolean;
  bytes: number;
  cached: boolean;
}

function findDownloadLink(v: unknown, depth = 0): string | null {
  if (depth > 8 || v == null || typeof v !== "object") return null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const l = findDownloadLink(x, depth + 1);
      if (l) return l;
    }
    return null;
  }
  const o = v as Record<string, unknown>;
  for (const key of ["download_link", "downloadLink", "url", "audio_url"]) {
    if (typeof o[key] === "string" && /^https?:\/\//.test(o[key] as string)) return o[key] as string;
  }
  for (const x of Object.values(o)) {
    const l = findDownloadLink(x, depth + 1);
    if (l) return l;
  }
  return null;
}

/**
 * Last-resort synthetic audio for machines without a local speech engine (Linux, CI,
 * or a Windows box with no SAPI voice): a quiet two-tone placeholder WAV. It is always
 * labelled by the caller as fixture/simulated, never as real speech.
 */
function writePlaceholderWav(text: string, wavPath: string): void {
  const sampleRate = 16_000;
  const seconds = Math.min(3, Math.max(0.9, text.length / 22));
  const n = Math.floor(sampleRate * seconds);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, i / (sampleRate * 0.06), (n - i) / (sampleRate * 0.1));
    const freq = 420 + 70 * Math.sin(2 * Math.PI * 2 * t);
    const sample = Math.sin(2 * Math.PI * freq * t) * 0.16 * env;
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  writeFileSync(wavPath, buf);
}

/**
 * Local Windows SAPI voice as a labelled fallback when Monid TTS is not available (fixture mode).
 * On other platforms (or if SAPI fails) a placeholder tone is written so the hub never crashes.
 */
async function localTtsToWav(text: string, wavPath: string): Promise<void> {
  if (process.platform === "win32") {
    const safeText = text.replace(/'/g, "''");
    const safePath = wavPath.replace(/'/g, "''");
    const ps = [
      "Add-Type -AssemblyName System.Speech;",
      "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;",
      "try { $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Male, [System.Speech.Synthesis.VoiceAge]::Adult, 0, [System.Globalization.CultureInfo]::GetCultureInfo('en-US')) } catch {};",
      "$s.Rate = 0;",
      `$s.SetOutputToWaveFile('${safePath}');`,
      `$s.Speak('${safeText}');`,
      "$s.Dispose();",
    ].join(" ");
    try {
      await new Promise<void>((resolve, reject) => {
        execFile(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps],
          { timeout: 60_000, windowsHide: true },
          (err, _stdout, stderr) => {
            if (err) reject(new Error(`local TTS failed: ${err.message} ${stderr?.slice(0, 200) ?? ""}`));
            else resolve();
          },
        );
      });
      return;
    } catch (err) {
      console.warn("[tts] local Windows voice failed, using placeholder tone:", (err as Error).message);
    }
  }
  writePlaceholderWav(text, wavPath);
}

function mimeExt(live: boolean): string {
  return live ? "mp3" : "wav";
}

function uniqueDataDir(extra = paths.audio) {
  mkdirSync(extra, { recursive: true });
}

async function synth(text: string, baseName: string, force: boolean): Promise<AudioAsset> {
  uniqueDataDir();
  const live = config.monid.live;
  const ext = mimeExt(live);
  const file = join(paths.audio, `${baseName}.${ext}`);
  const url = `/audio/${baseName}.${ext}`;
  if (!force && existsSync(file)) {
    const { statSync } = await import("node:fs");
    return { file, url, engine: live ? "monid-tts" : "local-tts", fixture: !live, bytes: statSync(file).size, cached: true };
  }
  if (live) {
    try {
      const c = (await import("../hub/caseStore")).store.case;
      const voiceId = baseName.startsWith("scam") ? "pNInz6obpgDQGcFmaJgB" : "EXAVITQu4vr4xnSDxMaL";
      const extra = { text, voice_id: voiceId, model_id: "eleven_flash_v2_5", voice: baseName.startsWith("scam") ? "american-male" : "warm-female" };
      const outcome = c ? await monidUtilityRun("tts", extra, c.id) : await (await import("../monid/engine")).monidEngine.runUtility("tts", extra);
      if (outcome.ok) {
        const link = findDownloadLink(outcome.output);
        if (link) {
          const res = await fetch(link);
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            writeFileSync(file, buf);
            return { file, url, engine: "monid-tts", fixture: false, bytes: buf.length, cached: false };
          }
        }
      }
    } catch (err) {
      console.warn("[tts] Monid TTS failed, falling back to local voice:", (err as Error).message);
    }
  }
  // Fixture mode (or live fallback): local machine voice, clearly labelled on screen as fixture/local.
  const wav = join(paths.audio, `${baseName}.wav`);
  await localTtsToWav(text, wav);
  const { statSync } = await import("node:fs");
  return { file: wav, url: `/audio/${baseName}.wav`, engine: "local-tts", fixture: true, bytes: statSync(wav).size, cached: false };
}

export async function ensureScamAudio(force = false): Promise<AudioAsset> {
  return synth(SCAM_SCRIPT, "scam-irs", force);
}

const lineCache = new Map<string, AudioAsset>();

/** A cached TV / whisper line in grandma's voice. */
export async function ensureLine(text: string): Promise<AudioAsset> {
  const key = createHash("sha1").update(text).digest("hex").slice(0, 12);
  const hit = lineCache.get(key);
  if (hit && existsSync(hit.file)) return { ...hit, cached: true };
  const asset = await synth(text, `line-${key}`, false);
  lineCache.set(key, asset);
  return asset;
}

export function listAudioAssets(): string[] {
  try {
    return readdirSync(paths.audio).filter((f) => /\.(wav|mp3)$/i.test(f));
  } catch {
    return [];
  }
}
