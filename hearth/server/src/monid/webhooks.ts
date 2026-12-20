import { createHmac, timingSafeEqual } from "node:crypto";
import { Router, type Request } from "express";
import { config } from "../config";
import { monidEngine } from "./engine";

/**
 * POST /webhooks/monid — Monid webhook receiver (run.completed / run.failed / run.blocked /
 * run.timed_out / wallet.balance_exhausted …). Signed JSON POST.
 *
 * Signature verification: Monid signs webhook bodies. We verify with MONID_WEBHOOK_SECRET when it
 * is set, accepting an HMAC-SHA256 hex/base64 signature in x-monid-signature, x-webhook-signature
 * or svix-style "v1,<base64>" signatures (t=<ts>,v1=<sig>). Without a configured secret, webhooks
 * are only accepted from loopback in dev and are labelled unverified on the console.
 */

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function verifyWebhookSignature(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): { ok: boolean; reason: string } {
  const secret = config.monid.webhookSecret;
  const get = (name: string) => {
    const v = headers[name] ?? headers[name.toLowerCase()];
    return Array.isArray(v) ? v[0] : v;
  };
  if (!secret) return { ok: false, reason: "no_secret_configured" };
  const sigHeader = get("x-monid-signature") ?? get("x-webhook-signature") ?? get("svix-signature") ?? get("monid-signature");
  if (!sigHeader) return { ok: false, reason: "missing_signature" };

  // Candidate payloads: raw body, and timestamp-prefixed body for timestamped schemes.
  const ts = get("x-monid-timestamp") ?? get("x-webhook-timestamp") ?? get("svix-timestamp");
  const secrets = [secret, secret.startsWith("whsec_") ? secret.slice(6) : "", secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64").toString("utf8") : ""].filter(Boolean);

  for (const sec of secrets) {
    const candidates: { payload: string | Buffer; sigs: string[] }[] = [];
    const plainHex = createHmac("sha256", sec).update(rawBody).digest("hex");
    const plainB64 = createHmac("sha256", sec).update(rawBody).digest("base64");
    const sigs = sigHeader.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    const extras: string[] = [];
    for (const s of sigs) {
      if (s.includes(",") || s.includes("=")) {
        // svix style: "v1,<b64>" or "v1=<b64>"
        const m = s.match(/^v1[,=](.+)$/);
        if (m) extras.push(m[1]);
      }
    }
    candidates.push({ payload: rawBody, sigs: [...sigs, ...extras, plainHex, plainB64] });
    if (ts) {
      const prefixed = Buffer.concat([Buffer.from(`${ts}.`), rawBody]);
      const h = createHmac("sha256", sec).update(prefixed).digest("hex");
      const b = createHmac("sha256", sec).update(prefixed).digest("base64");
      candidates.push({ payload: prefixed, sigs: [h, b] });
    }
    for (const c of candidates) {
      for (const provided of c.sigs) {
        if (provided === plainHex || provided === plainB64) return { ok: true, reason: "hmac-sha256" };
        for (const computed of [c.payload === rawBody ? plainHex : "", c.payload === rawBody ? plainB64 : "", c.payload !== rawBody ? createHmac("sha256", sec).update(c.payload).digest("hex") : "", c.payload !== rawBody ? createHmac("sha256", sec).update(c.payload).digest("base64") : ""]) {
          if (computed && provided.length === computed.length && safeEqual(provided, computed)) return { ok: true, reason: "hmac-sha256" };
        }
      }
    }
  }
  return { ok: false, reason: "invalid_signature" };
}

export function webhooksRouter() {
  const router = Router();

  router.post("/webhooks/monid", (req: Request, res) => {
    const raw = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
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

    const body = (req.body ?? {}) as Record<string, unknown>;
    const data = (body.data ?? body.payload ?? body) as Record<string, unknown>;
    const eventType = String(body.type ?? body.event ?? data.type ?? "run.completed");
    const runId = String(data.runId ?? data.run_id ?? body.runId ?? body.run_id ?? "");
    const matched = runId ? monidEngine.onWebhook(runId, eventType) : false;
    console.log(`[webhooks] ${eventType} run=${runId || "?"} verified=${verified} reason=${reason} matched=${matched}`);
    res.json({ ok: true, received: true, eventType, runId, verified, matched });
  });

  return router;
}
