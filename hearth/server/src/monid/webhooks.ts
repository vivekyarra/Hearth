import { createHmac, timingSafeEqual } from "node:crypto";
import express, { Router, type Request } from "express";
import { config } from "../config";
import { monidEngine } from "./engine";

/**
 * POST /webhooks/monid — Monid webhook receiver (run.completed / run.failed / run.blocked /
 * run.timed_out / wallet.balance_exhausted …). Signed JSON POST.
 *
 * Signature verification: Monid signs webhook bodies. We verify with MONID_WEBHOOK_SECRET when it
 * is set, using the Standard Webhooks scheme (see verifyWebhookSignature). Without a configured secret, webhooks
 * are only accepted from loopback in dev and are labelled unverified on the console.
 */

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function verifyWebhookSignature(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): { ok: boolean; reason: string } {
  // Monid uses the Standard Webhooks scheme (whsec_ secret, webhook-id / webhook-timestamp /
  // webhook-signature headers): HMAC-SHA256 over "<id>.<timestamp>.<body>" keyed with the
  // base64-decoded secret; header carries one or more space-separated "v1,<base64>" signatures.
  const secret = config.monid.webhookSecret;
  const get = (name: string) => {
    const v = headers[name.toLowerCase()];
    return Array.isArray(v) ? v[0] : v;
  };
  if (!secret) return { ok: false, reason: "no_secret_configured" };
  const id = get("webhook-id") ?? get("svix-id");
  const ts = get("webhook-timestamp") ?? get("svix-timestamp");
  const sigHeader = get("webhook-signature") ?? get("svix-signature");
  if (!id || !ts || !sigHeader) return { ok: false, reason: "missing_signature_headers" };
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 5 * 60) return { ok: false, reason: "timestamp_out_of_tolerance" };
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  const expected = createHmac("sha256", key).update(Buffer.concat([Buffer.from(`${id}.${ts}.`), rawBody])).digest("base64");
  for (const part of sigHeader.split(" ")) {
    const [version, sig] = part.split(",", 2);
    if (version === "v1" && sig && safeEqual(sig, expected)) return { ok: true, reason: "standard-webhooks-v1" };
  }
  return { ok: false, reason: "invalid_signature" };
}

export function webhooksRouter() {
  const router = Router();

  router.post("/monid", express.raw({ type: "*/*", limit: "1mb" }), (req: Request, res) => {
    // Exact bytes Monid signed — never re-serialize before verifying.
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    let parsed: unknown = {};
    try { parsed = raw.length ? JSON.parse(raw.toString("utf8")) : {}; } catch { parsed = {}; }
    const headers = req.headers as Record<string, string | string[] | undefined>;
    const secretConfigured = Boolean(config.monid.webhookSecret);
    const remote = req.ip ?? "";
    const loopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
    let verified = false;
    let reason = "";
    if (secretConfigured) {
      const v = verifyWebhookSignature(raw, headers);
      verified = v.ok;
      reason = v.reason;
      if (!v.ok) {
        res.status(401).json({ ok: false, error: "invalid signature", reason: v.reason });
        return;
      }
    } else if (config.monid.live && !loopback) {
      res.status(401).json({ ok: false, error: "webhook secret not configured" });
      return;
    } else {
      reason = "unverified (no MONID_WEBHOOK_SECRET set)";
    }

    const body = (parsed ?? {}) as Record<string, unknown>;
    const data = (body.data ?? body.payload ?? body) as Record<string, unknown>;
    const eventType = String(body.type ?? body.event ?? data.type ?? "run.completed");
    const runId = String(data.runId ?? data.run_id ?? body.runId ?? body.run_id ?? "");
    const matched = runId ? monidEngine.onWebhook(runId, eventType) : false;
    console.log(`[webhooks] ${eventType} run=${runId || "?"} verified=${verified} reason=${reason} matched=${matched}`);
    res.json({ ok: true, received: true, eventType, runId, verified, matched });
  });

  return router;
}
