/**
 * Hearth end-to-end smoke test (BUILD_SPEC §16, M1–M7).
 *
 * Runs against a live hub (fixture Monid mode is fine; the LLM may be live or off):
 *   npm run test:e2e            (from hearth/ or hearth/server/)
 *   HEARTH_URL=http://localhost:8787 npm run test:e2e
 *
 * It drives the whole story over real sockets, exactly like the devices do:
 *   start → captions → claims → HOLD → evidence → Papa's checks → Rohan's voice note
 *   → SCAM_CONFIRMED → end call → CLOSED → frame PNG → Scam Weather → listener auto-start.
 * It asserts permissions, receipts, fixture labelling and that no paid call happens in fixture mode.
 */
import "dotenv/config";
import { io, type Socket } from "socket.io-client";

const BASE = process.env.HEARTH_URL || `http://localhost:${process.env.PORT || 8787}`;

interface PairRole {
  role: string;
  token: string;
  label: string;
  online: boolean;
}
interface PairInfo {
  base: string;
  roles: PairRole[];
}

type AnyObj = Record<string, unknown>;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let failures = 0;
let passes = 0;
const softNotes: string[] = [];

function check(cond: unknown, label: string): boolean {
  if (cond) {
    passes += 1;
    console.log(`  ✓ ${label}`);
    return true;
  }
  failures += 1;
  console.error(`  ✗ ${label}`);
  return false;
}

function section(title: string) {
  console.log(`\n— ${title}`);
}

async function waitFor<T>(label: string, fn: () => T | undefined | false | null, timeoutMs = 15_000, stepMs = 100): Promise<T> {
  const started = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as T;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
    }
    await sleep(stepMs);
  }
}

class Device {
  socket: Socket;
  role: string;
  caseData: AnyObj | null = null;
  hello: AnyObj | null = null;
  docs = new Map<string, AnyObj>();
  streamChunks = new Map<string, number>();
  streamRoles = new Set<string>();
  notifications: AnyObj[] = [];
  audioPlays: AnyObj[] = [];
  consoleEvents: AnyObj[] = [];
  consoleMonid: AnyObj[] = [];
  consoleState: AnyObj | null = null;
  frames: AnyObj[] = [];
  weathers: AnyObj[] = [];
  actions: AnyObj[] = [];
  connected = false;

  constructor(role: string) {
    this.role = role;
    this.socket = io(BASE, { transports: ["websocket", "polling"], reconnection: false, forceNew: true });
  }

  async helloWith(token: string, page: "device" | "listen"): Promise<AnyObj> {
    this.wire();
    if (!this.socket.connected) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`${this.role}: socket connect timeout`)), 8000);
        this.socket.once("connect", () => {
          clearTimeout(t);
          this.connected = true;
          resolve();
        });
        this.socket.once("connect_error", (e) => {
          clearTimeout(t);
          reject(e);
        });
      });
    }
    this.connected = true;
    const ack = (await new Promise<AnyObj>((resolve) => {
      const t = setTimeout(() => resolve({ ok: false, error: "hello ack timeout" }), 8000);
      this.socket.emit("hello", { token, page }, (r: AnyObj) => {
        clearTimeout(t);
        resolve(r ?? { ok: false });
      });
    })) as AnyObj;
    return ack;
  }

  private wire() {
    this.socket.on("hello:ok", (p: AnyObj) => {
      this.hello = p;
      if (p.case) this.caseData = p.case as AnyObj;
    });
    this.socket.on("case", (c: AnyObj | null) => {
      this.caseData = c;
      if (c == null) this.docs.clear();
    });
    this.socket.on("ui:set", (p: AnyObj) => {
      const role = String(p.role ?? "");
      if (p.doc) this.docs.set(role, p.doc as AnyObj);
      if (this.caseData && this.caseData.ui) (this.caseData.ui as Record<string, AnyObj>)[role] = p.doc as AnyObj;
    });
    this.socket.on("ui:stream", (p: AnyObj) => {
      const role = String(p.role ?? "");
      if (!role) return;
      this.streamRoles.add(role);
      this.streamChunks.set(role, (this.streamChunks.get(role) ?? 0) + (p.done ? 0 : 1));
    });
    this.socket.on("notify", (n: AnyObj) => this.notifications.push(n));
    this.socket.on("audio:play", (p: AnyObj) => this.audioPlays.push(p));
    this.socket.on("console:event", (p: AnyObj) => this.consoleEvents.push(p));
    this.socket.on("console:monid", (p: AnyObj) => this.consoleMonid.push(p));
    this.socket.on("console:state", (p: AnyObj) => {
      this.consoleState = p;
    });
    this.socket.on("frame:update", (p: AnyObj) => this.frames.push(p));
    this.socket.on("scamweather", (p: AnyObj) => this.weathers.push(p));
    this.socket.on("action:result", (p: AnyObj) => this.actions.push(p));
  }

  async act(type: string, params: AnyObj = {}): Promise<AnyObj> {
    return new Promise<AnyObj>((resolve) => {
      const t = setTimeout(() => resolve({ ok: false, reason: "action ack timeout" }), 30_000);
      this.socket.emit("action", { type, params }, (r: AnyObj) => {
        clearTimeout(t);
        resolve(r ?? { ok: false });
      });
    });
  }

  close() {
    this.socket.removeAllListeners();
    this.socket.disconnect();
  }
}

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(`${BASE}${path}`);
  if (!r.ok) throw new Error(`GET ${path} → HTTP ${r.status}`);
  return (await r.json()) as T;
}

async function main() {
  console.log(`Hearth e2e against ${BASE}`);
  const health = await getJson<AnyObj>("/api/health");
  section("Hub health");
  check(health.ok === true, "hub is healthy");
  console.log(`    monid=${String(health.monidMode)} live=${String(health.monidLive)} llm=${String(health.llmConfigured)} version=${String(health.version)}`);
  if (!health.monidLive) softNotes.push("Monid fixture mode (MONID_LIVE=0): every receipt is fixture-not-billed, no credit spent.");
  const llmOn = Boolean(health.llmConfigured);

  const pair = await getJson<PairInfo>("/api/pair");
  const tokens = new Map(pair.roles.map((r) => [r.role, r.token]));
  for (const role of ["console", "tv", "gma-phone", "papa", "rohan", "ipad", "frame"]) {
    if (!tokens.get(role)) throw new Error(`/api/pair is missing role ${role}`);
  }

  // --- connect every device -------------------------------------------------
  section("Pairing + sockets");
  const consoleDev = new Device("console");
  const tv = new Device("tv");
  const gma = new Device("gma-phone");
  const papa = new Device("papa");
  const rohan = new Device("rohan");
  const ipad = new Device("ipad");
  const frame = new Device("frame");
  const listener = new Device("listen");
  const devices: Device[] = [consoleDev, tv, gma, papa, rohan, ipad, frame, listener];

  const bad = new Device("intruder");
  const badAck = await bad.helloWith("not-a-real-token", "device");
  check(badAck.ok === false && badAck.error === "not_paired", "an invalid device token is rejected (hello:error not_paired)");
  bad.close();

  for (const d of [consoleDev, tv, gma, papa, rohan, ipad, frame]) {
    const ack = await d.helloWith(tokens.get(d.role)!, "device");
    check(ack.ok === true, `${d.role} paired and said hello`);
  }
  const listenAck = await listener.helloWith("", "listen");
  check(listenAck.ok === true, "listener page connected (no device token needed)");

  // --- reset and check baseline ---------------------------------------------
  section("Reset + baseline");
  const reset = await consoleDev.act("demo:reset");
  check(reset.ok === true, "console demo:reset accepted");
  await waitFor("case cleared after reset", () => consoleDev.caseData === null, 5000);

  // only console may run demo actions
  const tvDemo = await tv.act("demo:start_case", { scenario: "irs" });
  check(tvDemo.ok === false && tvDemo.reason === "forbidden", "TV cannot run demo actions (forbidden)");
  const tvStart = await tv.act("start_case");
  check(tvStart.ok === false && tvStart.reason === "forbidden", "TV cannot start a case (forbidden)");

  // --- start an IRS case from the console -----------------------------------
  section("Start case (IRS impersonation)");
  const startRes = await consoleDev.act("demo:start_case", { scenario: "irs" });
  check(startRes.ok === true && typeof startRes.caseId === "string", `case started: ${String(startRes.caseId)}`);
  const caseId = String(startRes.caseId ?? "");
  await waitFor("case broadcast to devices", () => tv.caseData?.id === caseId, 5000);
  check(tv.caseData?.status === "LISTENING", "initial status is LISTENING");

  // --- listener captions drive claims + rules --------------------------------
  section("Live captions → claims → HOLD");
  listener.socket.emit("listen:caption", { text: "This is Officer Daniel Brooks with the IRS", final: false });
  await waitFor("interim live caption visible in case", () => {
    const tr = tv.caseData?.transcript as AnyObj | undefined;
    return Boolean(tr && String(tr.live ?? "").includes("Officer Daniel"));
  }, 5000);

  const lines = [
    "This is Officer Daniel Brooks with the IRS.",
    "You owe $4,800 in back taxes.",
    "If you don't pay today with Target gift cards, police will arrest you within the hour.",
  ];
  for (const line of lines) {
    listener.socket.emit("listen:caption", { text: line, final: true });
    await sleep(220);
  }

  const holdCase = await waitFor(
    "status HOLD + “Pause” notification",
    () => {
      const c = tv.caseData as AnyObj | null;
      return c?.status === "HOLD" && tv.notifications.some((n) => String(n.title ?? "").includes("Pause")) ? c : null;
    },
    8000,
  );
  check(holdCase.status === "HOLD", "gift-card demand → R1 → HOLD (before any evidence arrives)");
  check(tv.notifications.some((n) => String(n.title ?? "").includes("Pause")), "HOLD notification “🔥 Pause. Don't pay anything.” emitted");
  const holdClaims = (holdCase.claims as AnyObj[]) ?? [];
  check(holdClaims.length >= 2, `claims extracted (${holdClaims.length}): ${holdClaims.map((c) => `${c.kind}:${c.verifier}`).join(", ")}`);
  check(holdClaims.some((c) => c.verifier === "family:papa"), "a claim is routed to Papa (family:papa)");
  check(holdClaims.some((c) => c.verifier === "monid"), "a claim is routed to Monid");
  const holdFlags = (holdCase.redFlags as AnyObj[]) ?? [];
  check(holdFlags.some((f) => f.kind === "payment") && holdFlags.some((f) => f.kind === "threat") && holdFlags.some((f) => f.kind === "urgency"), "red flags at HOLD: payment, threat, urgency");
  check(
    (tv.caseData?.transcript as AnyObj | undefined) && ((tv.caseData!.transcript as AnyObj).segments as AnyObj[]).length >= 3,
    "transcript segments stored on the case",
  );

  // R3: the secrecy demand notifies the family right away.
  listener.socket.emit("listen:caption", { text: "Do not discuss this with anyone. Call back at 202-555-0194.", final: true });
  const secrecyNotified = await waitFor(
    "R3 secrecy red flag + notification",
    () => {
      const c = tv.caseData as AnyObj | null;
      const flags = (c?.redFlags as AnyObj[]) ?? [];
      return flags.some((f) => f.kind === "secrecy") && tv.notifications.some((n) => n.kind === "secrecy") ? c : null;
    },
    8000,
  );
  check(Boolean(secrecyNotified), "secrecy demand → red flag + R3 “Caller said not to tell anyone” notification");
  check(secrecyNotified?.status !== "CLOSED", "case still active after the secrecy line");
  const segs = ((tv.caseData?.transcript as AnyObj | undefined)?.segments as AnyObj[]) ?? [];
  check(segs.length >= 4, `transcript has all 4 segments (${segs.length})`);

  // R5: official-rules evidence contradicts the caller's identity claim, and R1 has already fired → SCAM_CONFIRMED.
  const scamCase = await waitFor(
    "status SCAM_CONFIRMED + “Hang up now” notification",
    () => {
      const c = tv.caseData as AnyObj | null;
      return c?.status === "SCAM_CONFIRMED" && tv.notifications.some((n) => String(n.title ?? "").includes("Hang up now")) ? c : null;
    },
    20_000,
  );
  check(scamCase.status === "SCAM_CONFIRMED", "R5: identity claim contradicted by official IRS rules + R1 → SCAM_CONFIRMED");
  check(((scamCase.reasons as string[]) ?? []).length > 0, `reasons recorded (${((scamCase.reasons as string[]) ?? []).length})`);
  check(tv.notifications.some((n) => String(n.title ?? "").includes("Hang up now")), "“⛔ Hang up now” notification emitted");

  // TV cannot confirm a scam (only Papa / console)
  const tvVerdict = await tv.act("verdict_scam");
  check(tvVerdict.ok === false && tvVerdict.reason === "forbidden", "TV cannot call verdict_scam (forbidden)");
  const gmaStart = await gma.act("start_case");
  check(gmaStart.ok === false, "Grandma cannot start a second case while one is active");

  // --- wait for evidence from the Monid engine (fixtures) ---------------------
  section("Monid engine → evidence + receipts");
  const withEvidence = await waitFor(
    "at least one evidence card",
    () => {
      const c = tv.caseData as AnyObj | null;
      return c && ((c.evidence as AnyObj[]) ?? []).length > 0 ? c : null;
    },
    30_000,
  );
  await sleep(1500);
  const evCase = tv.caseData as AnyObj;
  const evidence = (evCase.evidence as AnyObj[]) ?? [];
  const dossier = (evCase.dossier as AnyObj[]) ?? [];
  check(evidence.length >= 1, `evidence cards arrived (${evidence.length})`);
  check(dossier.length >= 1, `dossier rows recorded (${dossier.length})`);
  if (!health.monidLive) {
    check(
      evidence.every((e) => ((e.monid as AnyObj).fixture === true || (e.monid as AnyObj).costState === "fixture-not-billed")),
      "every evidence receipt is labelled fixture / not billed (fixture mode)",
    );
    check(dossier.every((d) => d.fixture === true && d.costState === "fixture-not-billed"), "every dossier row is fixture-not-billed");
  }
  check(dossier.every((d) => String(d.tag ?? "").includes(caseId)), `every run is tagged with the case (hearth:${caseId})`);
  check(evidence.some((e) => ((e.monid as AnyObj).runId ?? "") !== ""), "evidence carries a Monid run id");
  const egress = (evCase.egress as AnyObj[]) ?? [];
  check(egress.length >= 1, `egress preview recorded (${egress.length} payloads)`);
  const tl = (evCase.monidTimeline as AnyObj[]) ?? [];
  check(tl.some((s) => s.phase === "discover") && tl.some((s) => s.phase === "run"), "Monid timeline has discover + run steps");
  check(consoleDev.consoleMonid.some((m) => m.type === "step"), "console received console:monid steps");
  check(consoleDev.consoleState !== null, "console received console:state");
  const spend = Number((evCase.monid as AnyObj).spentUsd ?? 0);
  const budget = Number((evCase.monid as AnyObj).budgetUsd ?? 0);
  check(spend >= 0 && spend <= budget + 1e-9, `case spend ${spend.toFixed(4)} within budget ${budget.toFixed(2)}`);

  // --- Papa's checks → debt claim contradicted ---------------------------------
  section("Papa's checks → debt claim contradicted");
  const bal = await papa.act("balance_checked", { amount: 0 });
  check(bal.ok === true, "Papa submits balance_checked { amount: 0 }");
  const balanceClaim = await waitFor(
    "balance claim resolved as contradicted",
    () => {
      const cs = ((papa.caseData?.claims as AnyObj[]) ?? []).filter((c) => c.kind === "debt" || c.verifier === "family:papa");
      return cs.find((c) => c.status === "contradicted") ?? null;
    },
    6000,
  );
  check(Boolean(balanceClaim), "debt claim is contradicted by Papa's $0 simulated IRS lookup");
  const badAmt = await papa.act("balance_checked", { amount: -5 });
  check(badAmt.ok === false, "negative balance amount is rejected");
  const rohanVerdict = await rohan.act("verdict_scam");
  check(rohanVerdict.ok === false && rohanVerdict.reason === "forbidden", "Rohan cannot call verdict_scam (forbidden)");
  const verdict = await papa.act("verdict_scam");
  check(verdict.ok === true, "Papa calls verdict_scam");
  const afterPapa = await waitFor(
    "reason “you owe $0” appears after Papa's check",
    () => {
      const c = tv.caseData as AnyObj | null;
      const rs = (c?.reasons as string[]) ?? [];
      return c?.status === "SCAM_CONFIRMED" && rs.some((r) => /owe \$0/i.test(r)) ? c : null;
    },
    8000,
  );
  check(afterPapa.status === "SCAM_CONFIRMED", "status stays SCAM_CONFIRMED with Papa's reasons attached");
  const scamClaims = (afterPapa.claims as AnyObj[]) ?? [];
  check(scamClaims.some((c) => c.status === "contradicted"), "at least one claim is contradicted");

  // --- Rohan's voice note + check-in ------------------------------------------
  section("Rohan's voice note → TV");
  const audioBuf = Buffer.alloc(4096, 7);
  const vnAck = await new Promise<AnyObj>((resolve) => {
    const t = setTimeout(() => resolve({ ok: false, reason: "voicenote ack timeout" }), 8000);
    rohan.socket.emit(
      "voicenote:upload",
      audioBuf,
      { mime: "audio/webm", caption: "Grandma, hang up — it's a scam! We're coming over.", durationMs: 1800 },
      (r: AnyObj) => {
        clearTimeout(t);
        resolve(r ?? { ok: false });
      },
    );
  });
  check(vnAck.ok === true && Boolean(vnAck.note), `voice note accepted (${String((vnAck.note as AnyObj | undefined)?.id ?? "")})`);
  const play = await waitFor("audio:play voicenote on TV", () => tv.audioPlays.find((p) => p.kind === "voicenote") ?? null, 5000);
  check(Boolean(play) && String(play.caption ?? "").includes("hang up"), "TV received audio:play with the caption");
  check(String(play.url ?? "").startsWith("/audio/notes/"), "voice note file served from /audio/notes/");
  const noteId = String(play.noteId ?? "");
  tv.socket.emit("audio:played", { noteId });
  const played = await waitFor(
    "voice note marked played on TV",
    () => {
      const notes = ((tv.caseData?.voiceNotes as AnyObj[]) ?? []).find((n) => n.id === noteId);
      return notes && ((notes.playedOn as string[]) ?? []).includes("tv") ? notes : null;
    },
    5000,
  );
  check(Boolean(played), "audio:played marks the note as played on tv");
  const rohanTwice = await (async () => {
    // A non-Rohan device must not upload voice notes.
    return new Promise<AnyObj>((resolve) => {
      papa.socket.emit("voicenote:upload", Buffer.alloc(2048, 1), { mime: "audio/webm", caption: "nope" }, (r: AnyObj) => resolve(r ?? { ok: false }));
    });
  })();
  check(rohanTwice.ok === false && rohanTwice.reason === "forbidden", "Papa cannot upload a voice note (forbidden)");
  const checkin = await rohan.act("checkin_safe");
  check(checkin.ok === true, "Rohan checks in: I'm safe");
  const chk = await waitFor(
    "checkin recorded in familyActions",
    () => (((rohan.caseData?.familyActions as AnyObj[]) ?? []).find((a) => a.type === "checkin_safe") ?? null),
    5000,
  );
  check(Boolean(chk), "checkin_safe stored on case");

  // --- generated screens -------------------------------------------------------
  section("OpenUI screens for all six roles");
  const roles = ["tv", "gma-phone", "papa", "rohan", "ipad", "frame"] as const;
  await waitFor(
    "all six roles have a rendered doc",
    () => {
      const ui = (tv.caseData?.ui as Record<string, AnyObj> | undefined) ?? {};
      return roles.every((r) => ui[r] && String(ui[r].oui ?? "").trim().length > 0);
    },
    llmOn ? 45_000 : 12_000,
  );
  const ui = (tv.caseData?.ui as Record<string, AnyObj>) ?? {};
  const summary = roles.map((r) => {
    const d = ui[r] ?? {};
    return `${r}=${d.fallback ? "fallback" : `llm:${String(d.model ?? "").split("/").pop()}`}(v${String(d.version ?? 0)})`;
  });
  console.log(`    docs: ${summary.join("  ")}`);
  for (const r of roles) {
    const d = ui[r] ?? {};
    check(String(d.oui ?? "").length > 10, `${r} has an OpenUI program (${String(d.oui ?? "").length} chars)`);
  }
  if (llmOn) {
    const llmDocs = roles.filter((r) => ui[r]?.fallback === false);
    if (llmDocs.length === 0) {
      softNotes.push("LLM is configured but no role produced a live-generated screen in time; fallbacks rendered (labelled on the console).");
      console.log("    note: no LLM-generated docs this run — fallbacks were served instead");
    } else {
      check(llmDocs.length >= 1, `LLM generated screens live for: ${llmDocs.join(", ")}`);
    }
    check(tv.streamRoles.size >= 1, `ui:stream was observed (roles: ${[...tv.streamRoles].join(", ") || "none"})`);
  }

  // --- end the call -------------------------------------------------------------
  section("Hang up → CLOSED → frame PNG");
  const endRes = await gma.act("end_call_confirmed");
  check(endRes.ok === true, "Grandma confirms she hung up (end_call_confirmed)");
  const closedCase = await waitFor("status CLOSED", () => (tv.caseData?.status === "CLOSED" ? (tv.caseData as AnyObj) : null), 8000);
  check(closedCase.status === "CLOSED" && Boolean(closedCase.endedAt), "status is CLOSED with endedAt");
  const safeNote = await waitFor("“✅ You're safe.” notification", () => tv.notifications.find((n) => String(n.title ?? "").includes("You're safe")) ?? null, 8000);
  check(Boolean(safeNote), "“✅ You're safe.” notification emitted");
  check(Object.keys((closedCase.reports as AnyObj) ?? {}).includes("FTC") && Object.keys((closedCase.reports as AnyObj) ?? {}).includes("TIGTA"), "FTC + TIGTA report drafts present on the case");

  const frameEvt = await waitFor("frame:update after close", () => frame.frames.find((f) => f.ok === true) ?? null, 25_000);
  check(Boolean(frameEvt), "frame rendered after the case closed (frame:update ok)");
  const png = await fetch(`${BASE}/api/frame/latest.png?ts=${Date.now()}`);
  const pngBuf = Buffer.from(await png.arrayBuffer());
  check(png.ok && pngBuf.length > 8_000, `latest frame PNG served (${pngBuf.length} bytes)`);
  check(pngBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "latest frame is a real PNG (magic bytes)");
  const fstate = await getJson<AnyObj>("/api/frame/state");
  check((fstate.frame as AnyObj)?.exists === true, "/api/frame/state reports the PNG exists");
  const closedDocs = roles.map((r) => ui[r]);
  void closedDocs;

  // --- console regenerate -------------------------------------------------------
  section("Console regenerate + Scam Weather");
  const regen = await new Promise<AnyObj>((resolve) => {
    const t = setTimeout(() => resolve({ ok: false, error: "regenerate ack timeout" }), 5000);
    consoleDev.socket.emit("ui:regenerate", {}, (r: AnyObj) => {
      clearTimeout(t);
      resolve(r ?? { ok: false });
    });
  });
  check(regen.ok === true, "ui:regenerate accepted on the console");

  const sw = await consoleDev.act("demo:scam_weather");
  check(sw.ok === true && Boolean(sw.weather), "Scam Weather triggered");
  const weather = sw.weather as AnyObj | undefined;
  if (weather) {
    check(typeof weather.headline === "string" && weather.headline.length > 3, `Scam Weather headline: “${String(weather.headline).slice(0, 70)}”`);
    check(Array.isArray(weather.sources) && (weather.sources as unknown[]).length >= 1, `Scam Weather has sources (${(weather.sources as unknown[]).length})`);
    if (!health.monidLive) check(weather.fixture === true, "Scam Weather is labelled fixture in fixture mode");
    check((sw.oui as AnyObj | undefined)?.oui !== undefined || typeof sw.oui === "string" || typeof sw.oui === "object", "Scam Weather produced a frame OUI");
  }
  const swApi = await getJson<AnyObj>("/api/scam-weather");
  check(Boolean(swApi.weather), "GET /api/scam-weather returns the card");
  const frameAfterWeather = await waitFor("frame:update for Scam Weather", () => consoleDev.frames.filter((f) => f.ok === true).slice(-1)[0] ?? null, 20_000);

  // --- closed-case persistence --------------------------------------------------
  section("Case persistence");
  const stored = await getJson<AnyObj>(`/api/cases/${caseId}`);
  const storedCase = (stored.case ?? stored) as AnyObj;
  check(storedCase.id === caseId && storedCase.status === "CLOSED", "GET /api/cases/:id returns the closed case");
  check(((storedCase.voiceNotes as AnyObj[]) ?? []).length === 1, "voice note persisted on case");
  check(((storedCase.dossier as AnyObj[]) ?? []).length >= 1, "dossier persisted on case");

  // --- listener auto-start --------------------------------------------------------
  section("Listener auto-start (armed)");
  await consoleDev.act("demo:reset");
  await waitFor("case cleared before auto-start test", () => consoleDev.caseData === null, 5000);
  const armedRes = await consoleDev.act("demo:arm");
  check(armedRes.ok === true && armedRes.armed === true, "listener armed");
  for (const line of ["This is the IRS calling about your unpaid taxes.", "You owe $4,800 and must pay today.", "Buy Target gift cards right now or police will arrest you."]) {
    listener.socket.emit("listen:caption", { text: line, final: true });
    await sleep(260);
  }
  const autoCase = await waitFor("listener auto-starts a case", () => (tv.caseData && tv.caseData.id !== caseId ? (tv.caseData as AnyObj) : null), 9000);
  check(Boolean(autoCase) && autoCase!.status !== "CLOSED", `listener auto-started case ${String(autoCase?.id ?? "")} (scenario ${String(autoCase?.scenario ?? "")})`);
  const autoLog = ((autoCase?.log as AnyObj[]) ?? []).find((l) => l.event === "auto_start_rule");
  check(Boolean(autoLog), "auto_start_rule logged with payment+authority+urgency");

  // disarm so the hub is left quiet
  const disarm = await consoleDev.act("demo:disarm");
  check(disarm.ok === true && disarm.armed === false, "listener disarmed at the end");
  await consoleDev.act("demo:reset");

  // --- console checklist ----------------------------------------------------------
  section("Console checklist");
  await consoleDev.socket.emit("console:refresh", {});
  const cs = await waitFor("console:state with checks", () => {
    const st = consoleDev.consoleState as AnyObj | null;
    return st && Array.isArray(st.checks) && (st.checks as unknown[]).length > 0 ? st : null;
  }, 6000);
  const checks = (cs.checks as AnyObj[]) ?? [];
  const checkIds = checks.map((c) => String(c.id));
  check(checkIds.includes("push") && checkIds.includes("tunnel") && checkIds.includes("webhook") && checkIds.includes("wallet") && checkIds.includes("llm") && checkIds.includes("monid"), "checklist includes push, tunnel, webhook, wallet, llm, monid");
  if (!cs.config || !String((cs.config as AnyObj).publicUrl ?? "").trim()) {
    const tunnel = checks.find((c) => c.id === "tunnel");
    check(tunnel?.ok === false, "tunnel item shows unchecked when PUBLIC_URL is empty");
  }

  for (const d of devices) d.close();

  console.log(`\n${failures === 0 ? "PASS" : "FAIL"} — ${passes} checks passed, ${failures} failed.`);
  if (softNotes.length) {
    console.log("Notes:");
    for (const n of softNotes) console.log(`  • ${n}`);
  }
  if (failures > 0) process.exit(1);
  process.exit(0);
}

main().catch((err) => {
  console.error("\nE2E crashed:", err instanceof Error ? err.stack || err.message : err);
  process.exit(1);
});
