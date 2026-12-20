import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, paths } from "../config";

/**
 * Uhale photo-frame upload (BUILD_SPEC §11.4, P1 — best effort).
 *
 * The Uhale frame has no public API; photos go through the Uhale app or its web uploader. This
 * module automates the web uploader with Playwright using a browser session the human signs into
 * by hand once. We NEVER store the Uhale password in code or in .env.
 *
 * Manual fallback (always works): open /frame-export, download data/frame/latest.png and share it
 * to the frame from the Uhale phone app.
 */

export interface UhaleResult {
  ok: boolean;
  reason: string;
  at: number;
  uploadUrl?: string;
}

export function uhaleStatePath(): string {
  return config.uhale.statePath || join(paths.data, "uhale-state.json");
}

export function uhaleStatus(): { configured: boolean; hasSession: boolean; uploadUrl: string; statePath: string; note: string } {
  const configured = Boolean(config.uhale.uploadUrl);
  const hasSession = existsSync(uhaleStatePath());
  return {
    configured,
    hasSession,
    uploadUrl: config.uhale.uploadUrl,
    statePath: uhaleStatePath(),
    note: configured
      ? hasSession
        ? "Automation armed — will try the Uhale web uploader after each PNG render."
        : "UHALE_UPLOAD_URL is set but no saved browser session exists yet. Sign in once with `npm run uhale:login -w server`, or use /frame-export."
      : "UHALE_UPLOAD_URL not configured — use the manual fallback: /frame-export, download the PNG, share it to the frame from the Uhale phone app.",
  };
}

export function saveUhaleState(state: unknown) {
  mkdirSync(paths.data, { recursive: true });
  const p = uhaleStatePath();
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, JSON.stringify(state, null, 2), { mode: 0o600 });
}

/**
 * Best-effort upload. Selectors are intentionally generic (file input + submit button) because the
 * Uhale web uploader is not a public, stable API. Any failure returns an honest reason; the manual
 * /frame-export fallback is always available.
 */
export async function uploadFrameToUhale(pngPath: string): Promise<UhaleResult> {
  const at = Date.now();
  if (!config.uhale.uploadUrl) {
    return { ok: false, reason: "UHALE_UPLOAD_URL not configured — use /frame-export to share the PNG by hand", at };
  }
  const statePath = uhaleStatePath();
  if (!existsSync(statePath)) {
    return { ok: false, reason: "No saved Uhale browser session — sign in once by hand (see README) or use /frame-export", at, uploadUrl: config.uhale.uploadUrl };
  }
  if (!existsSync(pngPath)) {
    return { ok: false, reason: "No rendered PNG to upload yet — render the frame first", at, uploadUrl: config.uhale.uploadUrl };
  }
  let browser: Awaited<ReturnType<typeof import("playwright").chromium.launch>> | null = null;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ storageState: statePath, viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(config.uhale.uploadUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.waitFor({ state: "attached", timeout: 15_000 });
    await fileInput.setInputFiles(pngPath);
    // Give the uploader a moment to preview, then click the most likely submit control.
    await page.waitForTimeout(1500);
    const candidates = ['button:has-text("Upload")', 'button:has-text("Send")', 'button:has-text("Add")', 'button[type="submit"]', '[role="button"]:has-text("Upload")'];
    let clicked = false;
    for (const sel of candidates) {
      const btn = page.locator(sel).first();
      if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
        await btn.click({ timeout: 5000 }).catch(() => {});
        clicked = true;
        break;
      }
    }
    await page.waitForTimeout(4000);
    // Refresh the saved session (cookies may rotate).
    await context.storageState({ path: statePath }).catch(() => {});
    return {
      ok: clicked,
      reason: clicked
        ? "Submitted to the Uhale uploader — check the frame in a minute (automation is best-effort; if nothing appears, use /frame-export)"
        : "File was attached but no submit button matched — finish the upload by hand in the opened session or use /frame-export",
      at,
      uploadUrl: config.uhale.uploadUrl,
    };
  } catch (err) {
    return { ok: false, reason: `Uhale automation failed: ${(err as Error).message.split("\n")[0]} — use /frame-export`, at, uploadUrl: config.uhale.uploadUrl };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
