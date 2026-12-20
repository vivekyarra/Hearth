import { config } from "./config";
import { processor } from "./hub/actions";
import { SCAM_SCRIPT, ensureScamAudio, ensureLine, listAudioAssets } from "./audio/tts";
import { runScamWeather } from "./scheduler/scamWeather";
import { monid } from "./monid/client";
import { saveUhaleState, uhaleStatePath, uhaleStatus } from "./frame/uhale";

/**
 * Hearth CLI helpers (BUILD_SPEC §13).
 *   npm run demo:reset   → clears the active case, idle UIs, fixture wallet reset, cache pruned to background needs
 *   npm run demo:voice   → generates (once) the scam-voice audio file and prints its path
 *   npm run weather      → runs the Scam Weather need once (fixture by default) and stores data/scam-weather.json
 */
async function main() {
  const cmd = (process.argv[2] ?? "help").toLowerCase();
  if (cmd === "reset") {
    const res = processor.resetDemo();
    console.log("Hearth demo reset:", JSON.stringify(res));
    console.log("  active case cleared · device UIs idle · fixture wallet restored · background Monid cache kept");
    console.log(`  restart the server if it is running, or press Reset on the console (same effect). Monid mode: ${monid.modeLabel}.`);
    return;
  }
  if (cmd === "voice") {
    const force = process.argv.includes("--force");
    const asset = await ensureScamAudio(force);
    console.log(`Scam voice ready: ${asset.file}`);
    console.log(`  url ${asset.url} · engine ${asset.engine}${asset.fixture ? " (fixture/simulated — not billed)" : " (Monid TTS, live)"} · ${asset.bytes} bytes${asset.cached ? " · cached" : ""}`);
    console.log(`  script: "${SCAM_SCRIPT}"`);
    if (!config.monid.live) console.log("  MONID_LIVE=0: generated with the local machine voice — labelled as simulated on every screen.");
    // Pre-warm the two verdict lines so the TV speaks instantly during the demo.
    for (const line of ["Don't pay anything, Martha. Real agencies never ask for gift cards.", "Martha, hang up now. This is a scam.", "Call the IRS yourself at 800-829-1040."]) {
      const a = await ensureLine(line).catch((err) => {
        console.warn("  line failed:", (err as Error).message);
        return null;
      });
      if (a) console.log(`  line ready: ${a.url} (${a.engine})`);
    }
    console.log("  assets:", listAudioAssets().join(", ") || "(none)");
    return;
  }
  if (cmd === "uhale-login" || cmd === "uhale:login") {
    if (!config.uhale.uploadUrl) {
      console.error("Set UHALE_UPLOAD_URL in .env first (the Uhale web upload page URL), then run this again.");
      process.exitCode = 1;
      return;
    }
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ headless: false });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(config.uhale.uploadUrl, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    console.log("Sign in to Uhale by hand in the opened browser window (Hearth never sees or stores your password).");
    console.log("When the upload page is open and you are signed in, press Enter here to save the browser session...");
    await new Promise<void>((resolve) => {
      process.stdin.resume();
      process.stdin.once("data", () => resolve());
    });
    const state = await context.storageState();
    saveUhaleState(state);
    await browser.close();
    console.log(`Saved Uhale browser session to ${uhaleStatePath()}. Status: ${uhaleStatus().note}`);
    return;
  }
  if (cmd === "weather") {
    const res = await runScamWeather({ skipCache: process.argv.includes("--fresh") });
    if (!res.ok) {
      console.error("Scam Weather failed:", res.error);
      process.exitCode = 1;
      return;
    }
    console.log(`Scam Weather ready (${res.weather?.fixture ? "FIXTURE — synthetic, not billed" : "live"}):`);
    console.log(`  ${res.weather?.headline} — ${res.weather?.body}`);
    for (const s of res.weather?.sources ?? []) console.log(`  source: ${s.outlet ?? "?"} · ${s.title} · ${s.url}`);
    console.log("  saved to data/scam-weather.json");
    return;
  }
  console.log("Usage: tsx src/cli.ts <reset|voice|weather|uhale-login> [--force|--fresh]");
}

main().catch((err) => {
  console.error("CLI failed:", (err as Error).message);
  process.exitCode = 1;
});
