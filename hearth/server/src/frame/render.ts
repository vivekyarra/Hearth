import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, paths } from "../config";

/**
 * Photo-frame renderer (BUILD_SPEC §11.4): Playwright screenshots the live /frame-card page at
 * the frame's resolution (default 1280x800) to data/frame/latest.png.
 */

export interface FrameRenderResult {
  ok: boolean;
  pngPath: string;
  urlPath: string;
  bytes?: number;
  error?: string;
  mode: "playwright";
  at: number;
  caseId?: string;
  weather?: boolean;
}

let lastRenderError: string | undefined;

function localBaseUrl(): string {
  return config.frame.baseUrl || `http://127.0.0.1:${config.port}`;
}

export async function renderFrame(opts: { caseId?: string; weather?: boolean; outPath?: string } = {}): Promise<FrameRenderResult> {
  const at = Date.now();
  const pngPath = opts.outPath ?? join(paths.frame, "latest.png");
  const urlPath = `/api/frame/latest.png?v=${at}`;
  mkdirSync(paths.frame, { recursive: true });
  const qs = new URLSearchParams();
  if (opts.caseId) qs.set("case", opts.caseId);
  if (opts.weather) qs.set("weather", "1");
  qs.set("print", "1");
  const target = `${localBaseUrl()}/frame-card?${qs.toString()}`;
  let browser: Awaited<ReturnType<typeof import("playwright").chromium.launch>> | null = null;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true, args: ["--hide-scrollbars", "--force-device-scale-factor=1"] });
    const context = await browser.newContext({
      viewport: { width: config.frame.width, height: config.frame.height },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    const resp = await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20_000 });
    if (!resp || resp.status() >= 500) throw new Error(`frame-card page returned HTTP ${resp?.status() ?? "?"} — is the web app built? (npm run build)`);
    // The page sets data-frame-ready="1" once it has rendered the current frame UI.
    await page.waitForFunction(() => document.documentElement.dataset.frameReady === "1", undefined, { timeout: 12_000 }).catch(() => {});
    await page.waitForTimeout(350);
    await page.screenshot({ path: pngPath, type: "png", fullPage: false });
    const meta = { at, caseId: opts.caseId, weather: Boolean(opts.weather), width: config.frame.width, height: config.frame.height, bytes: statSync(pngPath).size, source: "playwright" };
    writeFileSync(join(paths.frame, "latest.json"), JSON.stringify(meta, null, 2));
    lastRenderError = undefined;
    return { ok: true, pngPath, urlPath, bytes: meta.bytes, mode: "playwright", at, caseId: opts.caseId, weather: opts.weather };
  } catch (err) {
    const msg = (err as Error).message || String(err);
    const hint = /Executable doesn't exist|browserType\.launch/i.test(msg) ? " — run `npx playwright install chromium` in hearth/ to download the browser" : "";
    lastRenderError = `${msg.split("\n")[0]}${hint}`;
    return { ok: false, pngPath, urlPath, error: lastRenderError, mode: "playwright", at, caseId: opts.caseId, weather: opts.weather };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

export interface FrameState {
  pngPath: string;
  exists: boolean;
  bytes?: number;
  at?: number;
  error?: string;
  source?: string;
  caseId?: string;
  weather?: boolean;
}

export function frameState(): FrameState {
  const pngPath = join(paths.frame, "latest.png");
  const metaPath = join(paths.frame, "latest.json");
  let meta: { at?: number; source?: string; caseId?: string; weather?: boolean } = {};
  try {
    if (existsSync(metaPath)) meta = JSON.parse(readFileSync(metaPath, "utf8"));
  } catch {
    // ignore
  }
  return {
    pngPath,
    exists: existsSync(pngPath),
    bytes: existsSync(pngPath) ? statSync(pngPath).size : undefined,
    at: meta.at,
    error: lastRenderError,
    source: meta.source,
    caseId: meta.caseId,
    weather: meta.weather,
  };
}
