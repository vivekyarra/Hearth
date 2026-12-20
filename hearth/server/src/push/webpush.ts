import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import webpush from "web-push";
import { config, paths } from "../config";

/**
 * Web push (BUILD_SPEC §11.9): gma-phone (Android Chrome) subscribes with VAPID; the server sends
 * "🔥 Pause. Don't pay anything. Family is checking." and the phone mirrors it to the watch.
 * Keys come from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, or are generated locally into data/vapid.json.
 */

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  role?: string;
  createdAt: number;
}

interface VapidFile {
  publicKey: string;
  privateKey: string;
  generatedAt: number;
}

let cachedVapid: { publicKey: string; privateKey: string } | null = null;

export function getVapid(): { publicKey: string; privateKey: string; source: "env" | "local" | "none" } {
  if (config.vapid.publicKey && config.vapid.privateKey) {
    cachedVapid = { publicKey: config.vapid.publicKey, privateKey: config.vapid.privateKey };
    return { ...cachedVapid, source: "env" };
  }
  if (cachedVapid) return { ...cachedVapid, source: "local" };
  try {
    if (existsSync(paths.vapid)) {
      const parsed = JSON.parse(readFileSync(paths.vapid, "utf8")) as VapidFile;
      if (parsed.publicKey && parsed.privateKey) {
        cachedVapid = { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
        return { ...cachedVapid, source: "local" };
      }
    }
  } catch {
    // regenerate below
  }
  const keys = webpush.generateVAPIDKeys();
  cachedVapid = { publicKey: keys.publicKey, privateKey: keys.privateKey };
  try {
    mkdirSync(dirname(paths.vapid), { recursive: true });
    writeFileSync(paths.vapid, JSON.stringify({ ...cachedVapid, generatedAt: Date.now() } satisfies VapidFile, null, 2), { mode: 0o600 });
  } catch (err) {
    console.warn("[push] could not persist local VAPID keys:", (err as Error).message);
  }
  return { ...cachedVapid, source: "local" };
}

function loadSubs(): PushSubscriptionRecord[] {
  try {
    if (existsSync(paths.pushSubs)) {
      const arr = JSON.parse(readFileSync(paths.pushSubs, "utf8")) as PushSubscriptionRecord[];
      if (Array.isArray(arr)) return arr;
    }
  } catch {
    // ignore
  }
  return [];
}

function saveSubs(subs: PushSubscriptionRecord[]) {
  mkdirSync(dirname(paths.pushSubs), { recursive: true });
  writeFileSync(paths.pushSubs, JSON.stringify(subs, null, 2));
}

export function subscribePush(sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }, role?: string): { ok: boolean; count: number } {
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) return { ok: false, count: loadSubs().length };
  const subs = loadSubs().filter((s) => s.endpoint !== sub.endpoint);
  subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, role, createdAt: Date.now() });
  saveSubs(subs);
  return { ok: true, count: subs.length };
}

export function unsubscribePush(endpoint: string): { ok: boolean; count: number } {
  const subs = loadSubs().filter((s) => s.endpoint !== endpoint);
  saveSubs(subs);
  return { ok: true, count: subs.length };
}

export function pushStatus(): { publicKey: string; source: "env" | "local" | "none"; subscriptions: number; configured: boolean } {
  const v = getVapid();
  return { publicKey: v.publicKey, source: v.source, subscriptions: loadSubs().length, configured: v.source !== "none" };
}

export function vapidPublicKey(): string {
  return getVapid().publicKey;
}

/** Send a push to every subscribed device. Returns counters; never throws. */
export async function notifyPush(title: string, body: string, data: Record<string, unknown> = {}): Promise<{ sent: number; failed: number; removed: number; subscriptions: number }> {
  const subs = loadSubs();
  if (subs.length === 0) return { sent: 0, failed: 0, removed: 0, subscriptions: 0 };
  const v = getVapid();
  try {
    webpush.setVapidDetails(config.vapid.subject, v.publicKey, v.privateKey);
  } catch (err) {
    console.warn("[push] VAPID setup failed:", (err as Error).message);
    return { sent: 0, failed: subs.length, removed: 0, subscriptions: subs.length };
  }
  const payload = JSON.stringify({ title, body, data, icon: "/icon-192.png", badge: "/icon-192.png", tag: "hearth-case", renotify: true });
  let sent = 0;
  let failed = 0;
  const gone = new Set<string>();
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 300, urgency: "high" });
        sent++;
      } catch (err) {
        failed++;
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.add(s.endpoint);
      }
    }),
  );
  if (gone.size > 0) saveSubs(subs.filter((s) => !gone.has(s.endpoint)));
  return { sent, failed, removed: gone.size, subscriptions: subs.length };
}
