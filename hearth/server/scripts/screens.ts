/**
 * Capture README screenshots of ONE live case across every surface (docs/screens/*.png)
 * and verify each page renders in a real browser without console/page errors.
 *
 *   npm run screens -w server        (hub must be running: npm start)
 *
 * Uses fixture Monid runs (MONID_LIVE=0 is fine). The hub's LLM, if configured, renders the screens.
 */
import "dotenv/config";
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { io, type Socket } from "socket.io-client";
import { chromium, type Browser, type ConsoleMessage, type Page } from "playwright";
import { HEARTH_ROOT } from "../src/config";

const BASE = process.env.HEARTH_URL || `http://localhost:${process.env.PORT || 8787}`;
const OUT = join(HEARTH_ROOT, "docs", "screens");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type AnyObj = Record<string, unknown>;

async function waitFor<T>(label: string, fn: () => T | undefined | false | null | 0 | "", timeoutMs = 20_000, stepMs = 100): Promise<T> {
  const started = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as T;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
    await sleep(stepMs);
  }
}

function connect(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(BASE, { transports: ["websocket", "polling"], reconnection: false, forceNew: true });
    const t = setTimeout(() => reject(new Error("socket connect timeout")), 8000);
    s.once("connect", () => {
      clearTimeout(t);
      resolve(s);
    });
    s.once("connect_error", (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

async function hello(socket: Socket, token: string, page: "device" | "listen"): Promise<AnyObj> {
  return new Promise<AnyObj>((resolve) => {
    const t = setTimeout(() => resolve({ ok: false, error: "hello ack timeout" }), 8000);
    socket.emit("hello", { token, page }, (r: AnyObj) => {
      clearTimeout(t);
      resolve(r ?? { ok: false });
    });
  });
}

async function act(socket: Socket, type: string, params: AnyObj = {}): Promise<AnyObj> {
  return new Promise<AnyObj>((resolve) => {
    const t = setTimeout(() => resolve({ ok: false, reason: "action ack timeout" }), 30_000);
    socket.emit("action", { type, params }, (r: AnyObj) => {
      clearTimeout(t);
      resolve(r ?? { ok: false });
    });
  });
}

interface Device {
  role: string;
  socket: Socket;
  caseData: AnyObj | null;
  notifications: AnyObj[];
}

async function device(role: string, token: string): Promise<Device> {
  const socket = await connect();
  const d: Device = { role, socket, caseData: null, notifications: [] };
  socket.on("case", (c: AnyObj | null) => (d.caseData = c));
  socket.on("notify", (n: AnyObj) => d.notifications.push(n));
  const ack = await hello(socket, token, "device");
  if (!ack.ok) throw new Error(`${role}: hello failed: ${JSON.stringify(ack)}`);
  if (ack.case) d.caseData = ack.case as AnyObj;
  return d;
}

interface PageErrors {
  pageErrors: string[];
  consoleErrors: string[];
}

async function capture(browser: Browser, name: string, url: string, opts: { width: number; height: number; fullPage?: boolean; after?: (p: Page) => Promise<void>; tweak?: (p: Page) => Promise<void> }): Promise<PageErrors> {
  const ctx = await browser.newContext({ viewport: { width: opts.width, height: opts.height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs: PageErrors = { pageErrors: [], consoleErrors: [] };
  page.on("pageerror", (e) => errs.pageErrors.push(e.message));
  page.on("console", (m: ConsoleMessage) => {
    if (m.type() === "error") errs.consoleErrors.push(m.text());
  });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
  if (opts.after) await opts.after(page);
  await page.waitForTimeout(1200);
  if (opts.tweak) await opts.tweak(page);
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: Boolean(opts.fullPage) });
  await ctx.close();
  return errs;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const pair = (await (await fetch(`${BASE}/api/pair`)).json()) as { roles: { role: string; token: string; url: string }[] };
  const tok = Object.fromEntries(pair.roles.map((r) => [r.role, r.token]));
  const health = (await (await fetch(`${BASE}/api/health`)).json()) as AnyObj;
  console.log(`Hub ${BASE} · monid=${String(health.monidMode)} · llm=${String(health.llmConfigured)}`);

  const consoleDev = await device("console", tok.console);
  const tv = await device("tv", tok.tv);
  const papa = await device("papa", tok.papa);
  const rohan = await device("rohan", tok.rohan);
  const listenerSocket = await connect();
  const listenAck = await hello(listenerSocket, "", "listen");
  if (!listenAck.ok) throw new Error("listener hello failed");

  // 1) reset + start an IRS-impersonation case
  await act(consoleDev.socket, "demo:reset");
  await waitFor("case cleared", () => consoleDev.caseData === null, 5000);
  tv.notifications.length = 0;
  const start = await act(consoleDev.socket, "demo:start_case", { scenario: "irs" });
  if (!start.ok) throw new Error(`start failed: ${JSON.stringify(start)}`);
  const caseId = String(start.caseId);
  await waitFor("start broadcast", () => tv.caseData?.id === caseId, 5000);
  console.log(`Case ${caseId} started`);

  // 2) the call: 4 lines through the listener captions
  listenerSocket.emit("listen:caption", { text: "This is Officer Daniel Brooks with the IRS", final: false });
  await sleep(500);
  for (const line of [
    "This is Officer Daniel Brooks with the IRS.",
    "You owe $4,800 in back taxes.",
    "If you don't pay today with Target gift cards, police will arrest you within the hour.",
  ]) {
    listenerSocket.emit("listen:caption", { text: line, final: true });
    await sleep(250);
  }
  await waitFor("HOLD", () => tv.caseData?.status === "HOLD", 8000);
  listenerSocket.emit("listen:caption", { text: "Do not discuss this with anyone.", final: true });
  await waitFor("SCAM_CONFIRMED", () => tv.caseData?.status === "SCAM_CONFIRMED", 25_000);
  console.log("Status: SCAM_CONFIRMED");

  // 3) evidence + family checks
  await waitFor("evidence >= 4", () => (((tv.caseData?.evidence as AnyObj[]) ?? []).length >= 4 ? true : false), 20_000);
  const bal = await act(papa.socket, "balance_checked", { amount: 0 });
  const verdict = await act(papa.socket, "verdict_scam");
  const checkin = await act(rohan.socket, "checkin_safe");
  console.log(`Papa: balance=${String(bal.ok)} verdict=${String(verdict.ok)} · Rohan checkin=${String(checkin.ok)}`);
  const familyAt = Date.now();

  // 4) wait for every role's screen to be (re)generated from the state that includes the family's checks
  const roles = ["tv", "gma-phone", "papa", "rohan", "ipad", "frame"] as const;
  const docs = () => ((tv.caseData?.ui as Record<string, AnyObj> | undefined) ?? {});
  await waitFor("all six role docs", () => roles.every((r) => String(docs()[r]?.oui ?? "").trim().length > 0), 45_000);
  if (health.llmConfigured) {
    await waitFor("docs refreshed after family actions", () => roles.every((r) => Number(docs()[r]?.generatedAt ?? 0) >= familyAt), 45_000).catch(() => {
      console.warn("  note: not every role finished regenerating after the family actions within 45s — capturing what is on screen");
    });
  }
  console.log(
    "Docs: " +
      roles.map((r) => `${r}=${docs()[r]?.fallback ? "fallback" : `llm:${String(docs()[r]?.model ?? "").split("/").pop()}`}(v${String(docs()[r]?.version ?? 0)})`).join("  "),
  );
  await sleep(1500);

  // 5) browser screenshots + console error check
  const browser = await chromium.launch({ headless: true });
  const problem: string[] = [];
  const check = (name: string, e: PageErrors) => {
    if (e.pageErrors.length || e.consoleErrors.length) {
      problem.push(`${name}: ${[...e.pageErrors, ...e.consoleErrors].join(" | ")}`);
      console.log(`  ✗ ${name}: ${[...e.pageErrors, ...e.consoleErrors].join(" | ").slice(0, 300)}`);
    } else {
      console.log(`  ✓ ${name}: rendered, no console/page errors`);
    }
  };
  const base = BASE;
  // Note: the gma-phone role's route (and token key) is "gma".
  const ROUTE: Record<string, string> = { "gma-phone": "gma", frame: "frame-card" };
  const q = (role: string) => `${base}/${ROUTE[role] ?? role}?t=${tok[role]}`;

  const tvErr = await capture(browser, "tv", q("tv"), {
    width: 1440,
    height: 810,
    after: async (p) => {
      const gate = p.locator(".tv-gate-btn").first();
      if ((await gate.count()) > 0) await gate.click({ timeout: 5000 }).catch(() => {});
      await p.locator("[data-hearth-screen]").first().waitFor({ timeout: 20_000 });
      await p.waitForTimeout(600);
    },
    // The TV screen scrolls for long answers and auto-focuses the first link (an evidence source
    // near the bottom); freeze the overflow at the top so the screenshot shows the headline.
    tweak: async (p) => {
      const toTop = () =>
        p.evaluate(() => {
          // The focused evidence link can scroll the stage (and/or the screen) even with
          // overflow:hidden; reset every possible scroller, not just the inner screen.
          (document.activeElement as HTMLElement | null)?.blur?.();
          document
            .querySelectorAll<HTMLElement>("[data-hearth-screen], .tv-screen-wrap, .tv-renderer, .tv-stage, .tv-viewport, .hr-shell")
            .forEach((el) => {
              el.scrollTop = 0;
              el.scrollLeft = 0;
            });
          window.scrollTo(0, 0);
        });
      await toTop();
      await p.waitForTimeout(250);
      await toTop();
    },
  });
  check("tv", tvErr);

  for (const [name, role, w, h] of [
    ["gma", "gma-phone", 430, 900],
    ["papa", "papa", 430, 900],
    ["rohan", "rohan", 430, 900],
    ["ipad", "ipad", 1024, 768],
  ] as const) {
    const err = await capture(browser, name, q(role), {
      width: w,
      height: h,
      after: async (p) => {
        await p.locator("[data-hearth-screen]").first().waitFor({ timeout: 20_000 });
      },
    });
    check(name, err);
  }

  const consoleErr = await capture(browser, "console", q("console"), {
    width: 1440,
    height: 1000,
    fullPage: true,
    after: async (p) => {
      await p.locator("h1").first().waitFor({ timeout: 20_000 });
      await p.waitForTimeout(1500);
    },
  });
  check("console", consoleErr);

  const landingErr = await capture(browser, "landing", `${base}/`, {
    width: 1440,
    height: 900,
    fullPage: true,
    after: async (p) => {
      await p.locator("h1").first().waitFor({ timeout: 15_000 });
    },
  });
  check("landing", landingErr);

  const pairErr = await capture(browser, "pair", `${base}/pair`, {
    width: 1440,
    height: 900,
    fullPage: true,
    after: async (p) => {
      await p.locator("h1").first().waitFor({ timeout: 15_000 });
      await p.waitForTimeout(1000);
    },
  });
  check("pair", pairErr);

  await browser.close();

  // 6) the real photo-frame PNG rendered by the hub for THIS case (frame-card page → Playwright)
  const rendered = await act(consoleDev.socket, "demo:render_frame");
  if (!rendered.ok) console.warn(`  note: demo:render_frame returned ${JSON.stringify(rendered).slice(0, 200)}`);
  await sleep(800);
  const latest = join(HEARTH_ROOT, "data", "frame", "latest.png");
  if (existsSync(latest)) {
    copyFileSync(latest, join(OUT, "frame.png"));
    console.log(`  ✓ frame.png copied from data/frame/latest.png (${statSync(latest).size} bytes)`);
  } else {
    problem.push("frame.png: data/frame/latest.png missing");
    console.log("  ✗ frame.png missing");
  }

  for (const s of [consoleDev, tv, papa, rohan]) s.socket.close();
  listenerSocket.close();
  if (problem.length) {
    console.error(`\nScreens captured with ${problem.length} page problem(s).`);
    process.exit(1);
  }
  console.log(`\nScreens written to ${OUT}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("screens failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
