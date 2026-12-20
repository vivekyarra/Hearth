import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { Server, type Socket } from "socket.io";
import { config, HEARTH_VERSION, paths } from "./config";
import { DEVICE_LABELS, DEVICE_ROLES, devices } from "./hub/devices";
import { store } from "./hub/caseStore";
import { normalizeActionType, type ActionType } from "./hub/permissions";
import { processor } from "./hub/actions";
import { cacheList, cachePruneKeepingBackground } from "./monid/cache";
import { dailySpent, ledgerEntries } from "./monid/budget";
import { ensureFixturesCopied, monid } from "./monid/client";
import { monidEngine } from "./monid/engine";
import { webhooksRouter } from "./monid/webhooks";
import { uiGenerator } from "./ui/generate";
import { sttService } from "./audio/stt";
import { frameState } from "./frame/render";
import { uhaleStatus } from "./frame/uhale";
import { pushStatus, vapidPublicKey } from "./push/webpush";
import { readWeather, runScamWeather, startScamWeatherScheduler, weatherOui } from "./scheduler/scamWeather";
import type { Case, RoleId } from "./types";

ensureFixturesCopied();

const app = express();
app.disable("x-powered-by");

// ---------------------------------------------------------------------------
// HTTP API
// ---------------------------------------------------------------------------
function publicConfig() {
  return {
    version: HEARTH_VERSION,
    household: {
      name: config.household.name,
      city: config.household.city,
      lang: config.household.lang,
      family: config.household.family,
      phoneMom: config.household.phoneMom,
      phonePapa: config.household.phonePapa,
    },
    monid: { live: monid.live, liveRequested: config.monid.liveRequested, modeLabel: monid.modeLabel, caseBudgetUsd: config.monid.caseBudgetUsd, dailyCapUsd: config.monid.dailyCapUsd, minWalletUsd: config.monid.minWalletUsd },
    llm: { configured: config.llm.configured, model: config.llm.model || null },
    frame: { width: config.frame.width, height: config.frame.height },
    publicUrl: config.publicUrl,
    vapidPublicKey: vapidPublicKey(),
  };
}

function routeForRole(role: RoleId): string {
  if (role === "gma-phone") return "gma";
  if (role === "frame") return "frame-card";
  return role;
}

function slotForRole(role: RoleId): string {
  return role;
}

async function walletInfo() {
  let balance: number | null = null;
  try {
    balance = await monid.walletBalance();
  } catch {
    balance = null;
  }
  return {
    balance,
    starting: 10,
    simulated: !monid.live,
    live: monid.live,
    source: monid.live ? "Monid wallet (live)" : "Simulated wallet — fixture mode (not real credit)",
    modeLabel: monid.modeLabel,
  };
}

function isConsoleRequest(req: Request): boolean {
  const token = (req.headers["x-hearth-token"] as string | undefined) ?? (req.query.token as string | undefined) ?? "";
  return devices.roleForToken(token) === "console";
}

app.use("/audio", express.static(paths.audio, { fallthrough: true, maxAge: 0 }));
app.use("/webhooks", webhooksRouter());
app.use("/api/webhooks", webhooksRouter());

app.get("/api/health", async (_req, res) => {
  res.json({
    ok: true,
    version: HEARTH_VERSION,
    monidMode: monid.modeLabel,
    monidLive: monid.live,
    llmConfigured: config.llm.configured,
    armed: processor.armed,
    caseId: store.case?.id ?? null,
    status: store.case?.status ?? null,
    wallet: await walletInfo(),
    publicUrl: config.publicUrl || null,
    uptimeSec: Math.round(process.uptime()),
  });
});

app.get("/api/config", (_req, res) => res.json(publicConfig()));

app.get("/api/state", async (_req, res) => {
  res.json({
    case: store.case,
    devices: devices.list(),
    armed: processor.armed,
    wallet: await walletInfo(),
    weather: readWeather(),
    frame: frameState(),
    checks: await processor.checks(),
    config: publicConfig(),
  });
});

app.get("/api/wallet", async (_req, res) => res.json(await walletInfo()));
app.get("/api/checks", async (_req, res) => res.json({ checks: await processor.checks() }));
app.get("/api/scam-weather", (_req, res) => {
  const weather = readWeather();
  res.json({ weather, oui: weather ? weatherOui(weather) : null });
});
app.get("/api/frame/state", (_req, res) => res.json({ frame: frameState(), uhale: uhaleStatus() }));

app.get("/api/frame/latest.png", (_req, res) => {
  const png = join(paths.frame, "latest.png");
  if (!existsSync(png)) {
    res.status(404).json({ error: "no frame PNG rendered yet" });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(png);
});

app.get("/api/pair", (_req, res) => {
  const base = config.publicUrl || `http://localhost:${config.port}`;
  res.json({
    base,
    roles: DEVICE_ROLES.map((role) => {
      const token = devices.tokenFor(role);
      const route = routeForRole(role);
      const slot = slotForRole(role);
      return {
        role,
        slot,
        label: DEVICE_LABELS[role],
        token,
        path: `/${route}?t=${token}`,
        url: `${base}/${route}?t=${token}`,
        online: devices.isOnline(role),
      };
    }),
    laptopPages: [
      { path: "/listen", label: "Listener (laptop mic)" },
      { path: "/pair", label: "Pairing QR codes" },
      { path: "/frame-export", label: "Frame PNG export (manual fallback)" },
    ],
  });
});

app.get("/api/cases", (_req, res) => {
  try {
    const items = existsSync(paths.cases)
      ? readdirSync(paths.cases)
          .filter((f) => f.endsWith(".json"))
          .map((f) => {
            try {
              const c = JSON.parse(readFileSync(join(paths.cases, f), "utf8")) as Case;
              return { id: c.id, status: c.status, scenario: c.scenario, startedAt: c.startedAt, endedAt: c.endedAt, spentUsd: c.monid?.spentUsd ?? 0, evidence: c.evidence?.length ?? 0, claims: c.claims?.length ?? 0 };
            } catch {
              return null;
            }
          })
          .filter(Boolean)
      : [];
    items.sort((a, b) => (b!.startedAt ?? 0) - (a!.startedAt ?? 0));
    res.json({ cases: items.slice(0, 60), activeCaseId: store.case?.id ?? null });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get("/api/cases/:id", async (req, res) => {
  const id = String(req.params.id ?? "");
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: "bad case id" });
    return;
  }
  if (store.case?.id === id) {
    res.json({ case: store.case, live: true });
    return;
  }
  const file = join(paths.cases, `${id}.json`);
  if (!existsSync(file)) {
    res.status(404).json({ error: "case not found" });
    return;
  }
  res.json({ case: JSON.parse(readFileSync(file, "utf8")) as Case, live: false });
});

app.get("/api/cases/:id/dossier", async (req, res) => {
  const id = String(req.params.id ?? "");
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: "bad case id" });
    return;
  }
  const liveCase = store.case?.id === id ? store.case : null;
  let snapshot: Case | null = liveCase;
  if (!snapshot) {
    const file = join(paths.cases, `${id}.json`);
    if (existsSync(file)) snapshot = JSON.parse(readFileSync(file, "utf8")) as Case;
  }
  if (!snapshot) {
    res.status(404).json({ error: "case not found" });
    return;
  }
  let monidRuns: unknown[] | null = null;
  let monidRunsError: string | null = null;
  if (monid.live && config.monid.apiKey) {
    try {
      monidRuns = await monid.listRuns(`hearth:${id}`);
    } catch (err) {
      monidRunsError = (err as Error).message;
    }
  }
  res.json({
    caseId: id,
    tag: `hearth:${id}`,
    live: Boolean(liveCase),
    fixtureRuns: snapshot.dossier,
    monidRuns,
    monidRunsError,
    liveMode: monid.live,
    reports: snapshot.reports,
    evidence: snapshot.evidence,
    claims: snapshot.claims,
  });
});

app.get("/api/audio/chunk/latest", (req, res) => {
  const chunk = processor.lastChunk;
  if (!chunk) {
    res.status(404).json({ error: "no audio chunk received yet" });
    return;
  }
  res.setHeader("Content-Type", chunk.mime);
  res.setHeader("Cache-Control", "no-store");
  res.send(chunk.buf);
});

app.post("/api/demo/reset", (req, res) => {
  if (!isConsoleRequest(req)) {
    res.status(403).json({ ok: false, error: "console token required (x-hearth-token)" });
    return;
  }
  res.json(processor.resetDemo());
});

app.post("/api/push/test", async (_req, res) => {
  const { notifyPush } = await import("./push/webpush");
  const r = await notifyPush("🔥 Pause. Don't pay anything.", "Family is checking. Test notification from Hearth.", { test: true });
  res.json(r);
});

app.use("/api", (_req, res) => res.status(404).json({ error: "not found" }));

// ---------------------------------------------------------------------------
// Static web app + SPA fallback
// ---------------------------------------------------------------------------
if (existsSync(paths.webDist)) {
  app.use(express.static(paths.webDist, { index: false, maxAge: 0 }));
}
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method !== "GET") return next();
  if (req.path.startsWith("/socket.io") || req.path.startsWith("/audio") || req.path.startsWith("/api") || req.path.startsWith("/webhooks")) return next();
  const index = join(paths.webDist, "index.html");
  if (!existsSync(index)) {
    res
      .status(503)
      .type("html")
      .send(
        `<!doctype html><meta charset="utf-8"><title>Hearth</title><body style="font-family:system-ui;padding:40px;max-width:720px;margin:auto"><h1>🔥 Hearth server is running</h1><p>The web app has not been built yet. Run <code>npm run build</code> in <code>hearth/</code>, then reload this page.</p><p>API health: <a href="/api/health">/api/health</a></p></body>`,
      );
    return;
  }
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(index);
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[http] error:", err.message);
  if (!res.headersSent) res.status(500).json({ error: err.message });
});

// ---------------------------------------------------------------------------
// Socket.io hub
// ---------------------------------------------------------------------------
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: true, credentials: true },
  maxHttpBufferSize: 15 * 1024 * 1024,
});

const socketMeta = new Map<string, { role: RoleId | null; page: string | null }>();

function buildConsoleState() {
  return (async () => {
    const wallet = await walletInfo();
    return {
      wallet,
      monid: {
        live: monid.live,
        liveRequested: config.monid.liveRequested,
        hasKey: Boolean(config.monid.apiKey),
        modeLabel: monid.modeLabel,
        budgetUsd: config.monid.caseBudgetUsd,
        dailyCapUsd: config.monid.dailyCapUsd,
        dailySpentLiveUsd: dailySpent(false),
        dailySpentFixtureUsd: dailySpent(true),
        minWalletUsd: config.monid.minWalletUsd,
      },
      llm: { configured: config.llm.configured, model: config.llm.model || null, baseUrl: config.llm.baseUrl || null },
      checks: await processor.checks(),
      devices: devices.list(),
      armed: processor.armed,
      weather: readWeather(),
      frame: frameState(),
      uhale: uhaleStatus(),
      push: pushStatus(),
      cache: cacheList(),
      ledger: ledgerEntries().slice(-30),
      caseId: store.case?.id ?? null,
      status: store.case?.status ?? null,
      config: publicConfig(),
    };
  })();
}

let consoleStateTimer: NodeJS.Timeout | null = null;
let consoleStateRunning = false;
let consoleStateDirty = false;

function pushConsoleState(delayMs = 250) {
  if (consoleStateTimer) return;
  consoleStateTimer = setTimeout(async () => {
    consoleStateTimer = null;
    if (consoleStateRunning) {
      consoleStateDirty = true;
      return;
    }
    consoleStateRunning = true;
    try {
      const state = await buildConsoleState();
      io.to("console").emit("console:state", state);
    } catch (err) {
      console.warn("[console] state failed:", (err as Error).message);
    } finally {
      consoleStateRunning = false;
      if (consoleStateDirty) {
        consoleStateDirty = false;
        pushConsoleState();
      }
    }
  }, delayMs);
}

io.on("connection", (socket: Socket) => {
  socketMeta.set(socket.id, { role: null, page: null });

  socket.on("hello", async (payload: { token?: string; page?: string } = {}, ack?: (r: unknown) => void) => {
    try {
      const token = typeof payload?.token === "string" ? payload.token : "";
      const role = devices.roleForToken(token);
      if (!role && payload?.page === "listen") {
        const meta = socketMeta.get(socket.id)!;
        meta.page = "listen";
        socket.join("listen");
        socket.emit("listener:state", { armed: processor.armed });
        socket.emit("hello:ok", { page: "listen", armed: processor.armed, config: publicConfig() });
        ack?.({ ok: true, page: "listen" });
        return;
      }
      if (!role) {
        socket.emit("hello:error", { error: "Not paired. Open /pair on the laptop and scan this device's QR code." });
        ack?.({ ok: false, error: "not_paired" });
        return;
      }
      const meta = socketMeta.get(socket.id)!;
      if (meta.role && meta.role !== role) {
        socket.leave(meta.role);
        devices.disconnect(meta.role, socket.id);
      }
      meta.role = role;
      meta.page = "device";
      socket.join(role);
      devices.connect(role, socket.id);
      const wallet = await walletInfo();
      socket.emit("hello:ok", {
        role,
        slot: slotForRole(role),
        case: store.case,
        you: { socketId: socket.id },
        config: publicConfig(),
        armed: processor.armed,
        wallet,
        weather: readWeather(),
        frame: frameState(),
      });
      io.emit("presence", { devices: devices.list() });
      if (role === "console") {
        socket.emit("console:state", await buildConsoleState());
      }
      ack?.({ ok: true, role });
    } catch (err) {
      console.error("[hello] error", (err as Error).message);
      ack?.({ ok: false, error: "hello_failed" });
    }
  });

  socket.on("disconnect", () => {
    const meta = socketMeta.get(socket.id);
    socketMeta.delete(socket.id);
    if (meta?.role) {
      devices.disconnect(meta.role, socket.id);
      io.emit("presence", { devices: devices.list() });
      if (meta.role === "console") setTimeout(() => pushConsoleState(400), 50);
    }
  });

  socket.on("action", async (payload: { type?: string; params?: Record<string, unknown>; formState?: unknown } = {}, ack?: (r: unknown) => void) => {
    const meta = socketMeta.get(socket.id);
    const role = meta?.role ?? null;
    const rawType = String(payload?.type ?? "");
    const params = (payload?.params ?? {}) as Record<string, unknown>;
    const reply = (r: unknown) => {
      socket.emit("action:result", { type: rawType, ...(r as object) });
      ack?.(r);
    };
    if (!role) {
      reply({ ok: false, reason: "socket has not said hello with a valid device token" });
      return;
    }
    // Built-in OpenUI renderer actions are handled on the client (tel: links, assistant messages).
    if (["open_url", "OpenUrl", "continue_conversation", "to_assistant", "ToAssistant", "reset"].includes(rawType)) {
      reply({ ok: true, builtin: true });
      return;
    }
    const type = normalizeActionType(rawType);
    if (!type) {
      store.log(role, "action_rejected", { type: rawType, reason: "unknown action" });
      io.to("console").emit("console:event", { event: "action_rejected", data: { actor: role, type: rawType, reason: "unknown action", t: Date.now() } });
      reply({ ok: false, reason: "unknown action" });
      return;
    }
    try {
      const res = await processor.applyAction(role, type as ActionType, params);
      if (!res.ok && res.reason === "forbidden") {
        io.to("console").emit("console:event", { event: "action_rejected", data: { actor: role, type, reason: "forbidden", t: Date.now() } });
      }
      reply(res);
      if (role === "console" || type.startsWith("demo:")) pushConsoleState(80);
    } catch (err) {
      console.error("[action] failed:", (err as Error).message);
      reply({ ok: false, reason: "server error" });
    }
  });

  socket.on("voicenote:upload", (buf: Buffer | ArrayBuffer, metaArg?: unknown, ackArg?: unknown) => {
    const ack = typeof ackArg === "function" ? (ackArg as (r: unknown) => void) : typeof metaArg === "function" ? (metaArg as (r: unknown) => void) : undefined;
    const meta = (typeof metaArg === "object" && metaArg !== null ? metaArg : {}) as { mime?: string; caption?: string; durationMs?: number };
    const role = socketMeta.get(socket.id)?.role ?? null;
    const buffer = Buffer.isBuffer(buf) ? buf : Buffer.from(buf as ArrayBuffer);
    const res = processor.handleVoiceNote(buffer, meta, role);
    socket.emit("voicenote:result", { ok: res.ok, reason: res.reason, noteId: res.note?.id });
    ack?.(res);
    pushConsoleState(120);
  });

  socket.on("listen:caption", (payload: { text?: string; final?: boolean } = {}) => {
    const meta = socketMeta.get(socket.id);
    if (!meta || (meta.page !== "listen" && meta.role !== "console")) return;
    processor.handleCaption(payload?.text, payload?.final);
  });

  socket.on("listen:chunk", (buf: Buffer | ArrayBuffer, metaArg?: unknown) => {
    const meta = socketMeta.get(socket.id);
    if (!meta || (meta.page !== "listen" && meta.role !== "console")) return;
    const m = (typeof metaArg === "object" && metaArg !== null ? metaArg : {}) as { mime?: string };
    const buffer = Buffer.isBuffer(buf) ? buf : Buffer.from(buf as ArrayBuffer);
    void processor.handleChunk(buffer, m.mime || "audio/webm");
  });

  socket.on("tv:keepalive", (_payload?: unknown, ack?: unknown) => {
    processor.lastTvKeepalive = Date.now();
    const res = { ok: true, t: Date.now(), caseId: store.case?.id ?? null, status: store.case?.status ?? null };
    if (typeof ack === "function") (ack as (r: unknown) => void)(res);
    socket.emit("tv:keepalive:ok", res);
  });

  socket.on("audio:played", (payload: { noteId?: string } = {}) => {
    const role = socketMeta.get(socket.id)?.role;
    if (role !== "tv") return;
    if (payload?.noteId) processor.markVoiceNotePlayed(payload.noteId);
  });

  socket.on("push:subscribe", (payload: { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } } } = {}, ack?: (r: unknown) => void) => {
    const role = socketMeta.get(socket.id)?.role ?? undefined;
    const res = processor.pushSubscribe(payload?.subscription ?? {}, role);
    socket.emit("push:state", res);
    ack?.(res);
    pushConsoleState(100);
  });

  socket.on("push:unsubscribe", (payload: { endpoint?: string } = {}, ack?: (r: unknown) => void) => {
    const res = processor.pushUnsubscribe(String(payload?.endpoint ?? ""));
    ack?.(res);
    pushConsoleState(100);
  });

  socket.on("ui:regenerate", (_payload?: unknown, ack?: (r: unknown) => void) => {
    const role = socketMeta.get(socket.id)?.role;
    if (role !== "console") {
      ack?.({ ok: false, error: "console only" });
      return;
    }
    uiGenerator.regenerateAll("manual regenerate (console)");
    ack?.({ ok: true });
  });

  socket.on("console:refresh", async (_payload?: unknown, ack?: (r: unknown) => void) => {
    const role = socketMeta.get(socket.id)?.role;
    if (role !== "console") return;
    const state = await buildConsoleState();
    socket.emit("console:state", state);
    if (typeof ack === "function") (ack as (r: unknown) => void)({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// Wiring: store, UI generator, Monid engine, audio, push
// ---------------------------------------------------------------------------
store.on("broadcast", (c: Case | null) => {
  io.emit("case", c);
  pushConsoleState(150);
});
store.on("cleared", () => {
  io.emit("case", null);
});

uiGenerator.on("event", (ev: { type: "stream"; role: string; delta: string; done: boolean; reset?: boolean } | { type: "set"; role: string; doc: Case["ui"][RoleId]; reason: string; idle?: boolean }) => {
  if (ev.type === "stream") {
    io.to(ev.role).to("console").emit("ui:stream", { role: ev.role, delta: ev.delta, done: ev.done, reset: ev.reset ?? false });
  } else {
    io.to(ev.role).to("console").emit("ui:set", { role: ev.role, oui: ev.doc.oui, doc: ev.doc, reason: ev.reason, idle: Boolean(ev.idle) });
    pushConsoleState(80);
  }
});

monidEngine.on("step", (step: unknown) => io.to("console").emit("console:monid", { type: "step", step }));
monidEngine.on("skipped", (needId: string, reason: string) => {
  io.to("console").emit("console:monid", { type: "skipped", needId, reason });
  pushConsoleState(200);
});
monidEngine.on("webhook", (w: unknown) => io.to("console").emit("console:monid", { type: "webhook", ...(w as object) }));
monidEngine.on("evidence", () => {
  void processor.refreshWallet().then(() => pushConsoleState(200));
});
monidEngine.on("needDone", () => pushConsoleState(200));

sttService.on("transcript", (info: unknown) => {
  io.to("console").emit("console:monid", { type: "stt", ...(info as object) });
  pushConsoleState(200);
});

processor.on("notify", (n: unknown) => io.emit("notify", n));
processor.on("play", (p: { target: "tv" | "console"; url: string; caption?: string; noteId?: string; from?: string; kind: string }) => {
  if (p.target === "tv") io.to("tv").emit("audio:play", p);
  else io.to("console").emit("audio:play", p);
});
processor.on("dial", (d: { by: string; phone: string }) => {
  io.to(d.by).emit("dial", { url: `tel:${d.phone}` });
});
processor.on("listener", (s: { armed: boolean }) => {
  io.to("listen").to("console").emit("listener:state", s);
});
processor.on("console", (ev: unknown) => {
  io.to("console").emit("console:event", ev);
  pushConsoleState(100);
});
processor.on("weather", (payload: unknown) => {
  io.emit("scamweather", payload);
  pushConsoleState(100);
});
processor.on("frame", (payload: unknown) => {
  io.emit("frame:update", payload);
  pushConsoleState(100);
});

startScamWeatherScheduler((w, run) => {
  io.emit("scamweather", { weather: w, run });
  pushConsoleState(150);
});

// ---------------------------------------------------------------------------
// Listen
// ---------------------------------------------------------------------------
mkdirSync(paths.audio, { recursive: true });
mkdirSync(paths.frame, { recursive: true });
mkdirSync(paths.cases, { recursive: true });

httpServer.listen(config.port, () => {
  const mode = monid.live ? "LIVE (real Monid credit)" : monid.modeLabel.toUpperCase();
  console.log("──────────────────────────────────────────────────────────────");
  console.log(`🔥 Hearth hub v${HEARTH_VERSION} · http://localhost:${config.port}`);
  console.log(`   Monid: ${mode} · LLM: ${config.llm.configured ? config.llm.model : "not configured (fallback screens)"}`);
  console.log(`   Web app: ${existsSync(paths.webDist) ? "built (web/dist)" : "NOT BUILT — run `npm run build`"}`);
  console.log(`   Pairing: http://localhost:${config.port}/pair · Console: http://localhost:${config.port}/console?t=<console token>`);
  console.log("──────────────────────────────────────────────────────────────");
});

// Touch cache helpers so the import is used for the health-oriented console refresh path.
void cachePruneKeepingBackground;
