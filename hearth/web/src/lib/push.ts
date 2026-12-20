/** Web Push helpers for gma-phone (BUILD_SPEC §11.9). Real PushManager subscription via /sw.js. */

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export interface PushSupport {
  supported: boolean;
  reason?: string;
  secure: boolean;
  permission: NotificationPermission | "unsupported";
}

export function pushSupport(): PushSupport {
  const secure = typeof window !== "undefined" && (window.isSecureContext || location.hostname === "localhost" || location.hostname === "127.0.0.1");
  const hasApi = typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  return {
    supported: hasApi && secure,
    secure,
    permission: typeof Notification !== "undefined" ? Notification.permission : "unsupported",
    reason: !secure ? "Web push needs HTTPS (or localhost)." : !hasApi ? "This browser does not support Web Push." : undefined,
  };
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  const reg = existing ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
  await navigator.serviceWorker.ready;
  return reg;
}

export async function existingPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupport().supported) return null;
  try {
    const reg = await getRegistration();
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export interface EnablePushResult {
  ok: boolean;
  subscription?: PushSubscriptionJSON;
  error?: string;
}

/** Ask permission, subscribe with the server's VAPID public key, and return the subscription JSON. */
export async function enablePush(vapidPublicKey: string): Promise<EnablePushResult> {
  const support = pushSupport();
  if (!support.supported) return { ok: false, error: support.reason ?? "Web push is not supported here." };
  if (!vapidPublicKey) return { ok: false, error: "Server has no VAPID public key yet — check /api/config." };
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return { ok: false, error: permission === "denied" ? "Notifications are blocked for this site. Allow them in the browser's site settings, then try again." : "Notification permission was not granted." };
    }
    const reg = await getRegistration();
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }
    return { ok: true, subscription: sub.toJSON() as PushSubscriptionJSON };
  } catch (err) {
    return { ok: false, error: (err as Error).message || "Could not subscribe to push." };
  }
}

export async function disablePush(): Promise<{ ok: boolean; error?: string }> {
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return { ok: true };
    await sub.unsubscribe();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
