import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type {
  Case,
  FramePayload,
  FrameState,
  GenRole,
  NotificationInfo,
  PairInfo,
  PresenceInfo,
  PublicConfig,
  RoleId,
  ScamWeather,
  UiDoc,
  Verdict,
  WalletInfo,
} from "../types";
import type { StreamState } from "../openui/HearthRenderer";

/** Shared socket.io connection for this browser tab. */
let shared: Socket | null = null;
export function getSocket(): Socket {
  if (!shared) {
    shared = io({
      path: "/socket.io",
      // WebSocket only: avoids a noisy 400 from a half-upgraded polling request in the console.
      transports: ["websocket"],
      autoConnect: true,
      reconnection: true,
      reconnectionDelay: 400,
      reconnectionDelayMax: 4000,
      timeout: 8000,
    });
  }
  return shared;
}

const TOKEN_KEY_PREFIX = "hearth.token.";

/** Token from ?t=… (persisted for reloads) or from localStorage. */
export function readStoredToken(roleKey: string): { token: string | null; fromUrl: boolean } {
  try {
    const params = new URLSearchParams(window.location.search);
    const t = params.get("t");
    if (t) {
      try {
        window.localStorage.setItem(TOKEN_KEY_PREFIX + roleKey, t);
      } catch {
        // private mode — ignore
      }
      return { token: t, fromUrl: true };
    }
    const saved = window.localStorage.getItem(TOKEN_KEY_PREFIX + roleKey);
    if (saved) return { token: saved, fromUrl: false };
  } catch {
    // ignore storage errors
  }
  return { token: null, fromUrl: false };
}

export function forgetStoredToken(roleKey: string) {
  try {
    window.localStorage.removeItem(TOKEN_KEY_PREFIX + roleKey);
  } catch {
    // ignore
  }
}

export type HubStatus = "pending" | "ok" | "error";

export interface UseHubOptions {
  /** storage key + expected role (e.g. "tv", "gma-phone", "console"). */
  roleKey: string;
  /** "listen" for the listener page; otherwise the device role. */
  listen?: boolean;
  /** console convenience: fetch the console token from /api/pair when the URL has none. */
  autoConsole?: boolean;
}

export interface HubResult {
  socket: Socket;
  connected: boolean;
  status: HubStatus;
  helloError: string | null;
  role: RoleId | "listen" | null;
  caseData: Case | null;
  config: PublicConfig | null;
  wallet: WalletInfo | null;
  weather: ScamWeather | null;
  frame: FrameState | null;
  armed: boolean;
  stream: StreamState;
  notify: (NotificationInfo & { seq: number }) | null;
  lastResult: { type: string; ok: boolean; reason?: string; seq: number } | null;
  sendAction: (type: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  refreshWallet: () => void;
}

export function useHub(opts: UseHubOptions): HubResult {
  const { roleKey, listen = false, autoConsole = false } = opts;
  const [token, setToken] = useState<string | null>(() => readStoredToken(roleKey).token);
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState<HubStatus>("pending");
  const [helloError, setHelloError] = useState<string | null>(null);
  const [role, setRole] = useState<RoleId | "listen" | null>(null);
  const [caseData, setCaseData] = useState<Case | null>(null);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [weather, setWeather] = useState<ScamWeather | null>(null);
  const [frame, setFrame] = useState<FrameState | null>(null);
  const [armed, setArmed] = useState(true);
  const [stream, setStream] = useState<StreamState>({ text: "", active: false });
  const [notify, setNotify] = useState<(NotificationInfo & { seq: number }) | null>(null);
  const [lastResult, setLastResult] = useState<{ type: string; ok: boolean; reason?: string; seq: number } | null>(null);
  const caseIdRef = useRef<string | null>(null);
  const resultSeq = useRef(0);
  const notifySeq = useRef(0);
  const myRoleRef = useRef<string>(roleKey);

  // Console convenience: pick up the console token from the pairing endpoint when no ?t= was given.
  useEffect(() => {
    if (!autoConsole || token) return;
    let cancelled = false;
    fetch("/api/pair")
      .then((r) => (r.ok ? r.json() : null))
      .then((info: PairInfo | null) => {
        if (cancelled || !info) return;
        const c = info.roles.find((r) => r.role === "console");
        if (c?.token) setToken(c.token);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [autoConsole, token]);

  useEffect(() => {
    const s = getSocket();
    let disposed = false;

    const sendHello = () => {
      if (disposed) return;
      s.emit("hello", { token: token ?? "", page: listen ? "listen" : "device" }, (ack: unknown) => {
        const a = ack as { ok?: boolean; error?: string } | undefined;
        if (a && a.ok === false && !disposed) {
          setStatus("error");
          setHelloError("Not paired with Hearth yet.");
        }
      });
    };
    const onConnect = () => {
      setConnected(true);
      setStatus("pending");
      sendHello();
    };
    const onDisconnect = () => {
      setConnected(false);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onHelloOk = (p: any) => {
      if (disposed) return;
      setStatus("ok");
      setHelloError(null);
      const r = (p.role ?? (listen ? "listen" : roleKey)) as RoleId | "listen";
      setRole(r);
      if (r !== "listen") myRoleRef.current = r;
      const c = (p.case ?? null) as Case | null;
      caseIdRef.current = c?.id ?? null;
      setCaseData(c);
      setConfig((p.config ?? null) as PublicConfig | null);
      setWallet((p.wallet ?? null) as WalletInfo | null);
      setWeather((p.weather ?? null) as ScamWeather | null);
      setFrame((p.frame ?? null) as FrameState | null);
      if (typeof p.armed === "boolean") setArmed(p.armed);
      setStream({ text: "", active: false });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onHelloError = (p: any) => {
      if (disposed) return;
      setStatus("error");
      setHelloError(String(p?.error ?? "Not paired with Hearth yet."));
      setRole(null);
    };
    const onCase = (c: Case | null) => {
      if (disposed) return;
      const id = c?.id ?? null;
      if (caseIdRef.current !== id) {
        caseIdRef.current = id;
        setStream({ text: "", active: false });
      }
      setCaseData(c);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onUiSet = (p: any) => {
      if (disposed || !p?.role) return;
      const doc = p.doc as UiDoc;
      if (p.role === myRoleRef.current) setStream({ text: "", active: false });
      setCaseData((cur) => {
        if (!cur) return cur;
        return { ...cur, ui: { ...cur.ui, [p.role as RoleId]: doc } };
      });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onUiStream = (p: any) => {
      if (disposed || listen || p?.role !== myRoleRef.current) return;
      if (p.reset) {
        setStream({ text: typeof p.delta === "string" ? p.delta : "", active: true });
        return;
      }
      if (p.done) {
        // keep the final streamed text on screen (active=false) until ui:set replaces the doc
        setStream((st) => ({ text: st.text, active: false }));
        return;
      }
      const delta = String(p.delta ?? "");
      if (!delta) return;
      setStream((st) => ({ text: (st.active ? st.text : "") + delta, active: true }));
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onNotify = (n: any) => {
      if (disposed) return;
      notifySeq.current += 1;
      setNotify({ title: String(n?.title ?? "Hearth"), body: String(n?.body ?? ""), kind: String(n?.kind ?? "info"), t: Number(n?.t ?? Date.now()), seq: notifySeq.current });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onActionResult = (r: any) => {
      if (disposed) return;
      resultSeq.current += 1;
      setLastResult({ type: String(r?.type ?? ""), ok: Boolean(r?.ok), reason: r?.reason ? String(r.reason) : undefined, seq: resultSeq.current });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onScamWeather = (p: any) => {
      if (disposed) return;
      if (p?.weather) setWeather(p.weather as ScamWeather);
      if (p?.frame?.ok || p?.frame?.exists) setFrame({ ...(p.frame as FrameState), urlPath: p.frame.urlPath });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onFrameUpdate = (p: any) => {
      if (disposed) return;
      if (p?.state) setFrame(p.state as FrameState);
      else if (p?.frame) setFrame({ ...(p.frame as FrameState), exists: Boolean(p.ok) });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onListenerState = (p: any) => {
      if (!disposed && typeof p?.armed === "boolean") setArmed(p.armed);
    };

    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    s.on("hello:ok", onHelloOk);
    s.on("hello:error", onHelloError);
    s.on("case", onCase);
    s.on("ui:set", onUiSet);
    s.on("ui:stream", onUiStream);
    s.on("notify", onNotify);
    s.on("action:result", onActionResult);
    s.on("scamweather", onScamWeather);
    s.on("frame:update", onFrameUpdate);
    s.on("listener:state", onListenerState);

    if (s.connected) {
      setConnected(true);
      sendHello();
    } else {
      s.connect();
    }

    return () => {
      disposed = true;
      s.off("connect", onConnect);
      s.off("disconnect", onDisconnect);
      s.off("hello:ok", onHelloOk);
      s.off("hello:error", onHelloError);
      s.off("case", onCase);
      s.off("ui:set", onUiSet);
      s.off("ui:stream", onUiStream);
      s.off("notify", onNotify);
      s.off("action:result", onActionResult);
      s.off("scamweather", onScamWeather);
      s.off("frame:update", onFrameUpdate);
      s.off("listener:state", onListenerState);
    };
  }, [token, roleKey, listen]);

  const sendAction = useCallback((type: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    return new Promise((resolve) => {
      const s = getSocket();
      s.emit("action", { type, params }, (ack: unknown) => resolve((ack ?? { ok: false, reason: "no reply" }) as Record<string, unknown>));
    });
  }, []);

  const refreshWallet = useCallback(() => {
    fetch("/api/wallet")
      .then((r) => (r.ok ? r.json() : null))
      .then((w: WalletInfo | null) => {
        if (w) setWallet(w);
      })
      .catch(() => {});
  }, []);

  return { socket: getSocket(), connected, status, helloError, role, caseData, config, wallet, weather, frame, armed, stream, notify, lastResult, sendAction, refreshWallet };
}

/** Helper for typed UI docs. */
export function docFor(c: Case | null, role: GenRole | RoleId): UiDoc | null {
  return c?.ui?.[role] ?? null;
}

/** "Checklist ✓" for presence: convenience labels. */
export function presenceLabel(devices: PresenceInfo[] | null | undefined, role: RoleId): boolean {
  return Boolean(devices?.find((d) => d.role === role)?.online);
}

export type { FramePayload, Verdict };
