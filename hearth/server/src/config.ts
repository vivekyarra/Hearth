import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod/v4";

const here = dirname(fileURLToPath(import.meta.url));
/** hearth/ root (server/src -> hearth) */
export const HEARTH_ROOT = resolve(here, "..", "..");
/** repository root that contains hearth/ (holds the human's .env if placed there) */
const OUTER_ROOT = resolve(HEARTH_ROOT, "..");

for (const p of [join(OUTER_ROOT, ".env"), join(HEARTH_ROOT, ".env"), join(HEARTH_ROOT, "server", ".env")]) {
  if (existsSync(p)) loadEnv({ path: p, override: false, quiet: true });
}

const boolStr = z
  .string()
  .optional()
  .transform((v) => (v === "1" || v?.toLowerCase() === "true" ? true : false));

const numStr = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v !== undefined && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : def));

const schema = z.object({
  PORT: numStr(8787),
  PUBLIC_URL: z.string().optional().default(""),
  MONID_API_KEY: z.string().optional().default(""),
  MONID_LIVE: boolStr,
  MONID_BASE_URL: z.string().optional().default("https://api.monid.ai"),
  MONID_CASE_BUDGET_USD: numStr(0.1),
  MONID_DAILY_CAP_USD: numStr(0.5),
  MONID_WEBHOOK_SECRET: z.string().optional().default(""),
  LLM_BASE_URL: z.string().optional().default(""),
  LLM_API_KEY: z.string().optional().default(""),
  LLM_MODEL: z.string().optional().default(""),
  LLM_TIMEOUT_MS: numStr(20000),
  HOUSEHOLD_NAME: z.string().optional().default("Martha"),
  HOUSEHOLD_CITY: z.string().optional().default("Columbus, OH"),
  HOUSEHOLD_LANG: z.string().optional().default("en"),
  HOUSEHOLD_ADDRESS: z.string().optional().default("1428 Maple Grove Lane, Columbus, OH 43201"),
  HOUSEHOLD_PHONES: z.string().optional().default("+1-614-555-0142,+1-614-555-0177"),
  HOUSEHOLD_PHONE_MOM: z.string().optional().default("+16145550142"),
  HOUSEHOLD_PHONE_PAPA: z.string().optional().default("+16145550177"),
  VAPID_PUBLIC_KEY: z.string().optional().default(""),
  VAPID_PRIVATE_KEY: z.string().optional().default(""),
  VAPID_SUBJECT: z.string().optional().default("mailto:hearth@example.local"),
  FRAME_WIDTH: numStr(1280),
  FRAME_HEIGHT: numStr(800),
  FRAME_URL: z.string().optional().default(""),
  UHALE_UPLOAD_URL: z.string().optional().default(""),
  UHALE_STATE_PATH: z.string().optional().default(""),
  LOG_LLM_PROMPTS: boolStr,
});

const env = schema.parse(process.env);

export const HEARTH_VERSION = "1.0.0";

export const config = {
  port: env.PORT,
  publicUrl: env.PUBLIC_URL.replace(/\/$/, ""),
  monid: {
    apiKey: env.MONID_API_KEY,
    /** true only when MONID_LIVE=1 AND a key exists. Everything else replays fixtures. */
    live: env.MONID_LIVE && env.MONID_API_KEY.length > 0,
    liveRequested: env.MONID_LIVE,
    baseUrl: env.MONID_BASE_URL.replace(/\/$/, ""),
    caseBudgetUsd: env.MONID_CASE_BUDGET_USD,
    dailyCapUsd: env.MONID_DAILY_CAP_USD,
    webhookSecret: env.MONID_WEBHOOK_SECRET,
    priceSafetyFactor: 1.5,
    minWalletUsd: 1.0,
  },
  llm: {
    baseUrl: env.LLM_BASE_URL.replace(/\/$/, ""),
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL,
    configured: Boolean(env.LLM_BASE_URL && env.LLM_MODEL),
    /** Per-attempt timeout for UI generation / claim extraction; a stalled stream falls back. */
    timeoutMs: env.LLM_TIMEOUT_MS,
  },
  household: {
    name: env.HOUSEHOLD_NAME,
    city: env.HOUSEHOLD_CITY,
    lang: env.HOUSEHOLD_LANG,
    address: env.HOUSEHOLD_ADDRESS,
    phones: env.HOUSEHOLD_PHONES.split(",").map((s) => s.trim()).filter(Boolean),
    phoneMom: env.HOUSEHOLD_PHONE_MOM,
    phonePapa: env.HOUSEHOLD_PHONE_PAPA,
    family: { papa: "David", rohan: "Rohan", grandma: env.HOUSEHOLD_NAME },
  },
  vapid: {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT,
  },
  frame: {
    width: env.FRAME_WIDTH,
    height: env.FRAME_HEIGHT,
    baseUrl: env.FRAME_URL.replace(/\/$/, ""),
  },
  uhale: {
    uploadUrl: env.UHALE_UPLOAD_URL,
    statePath: env.UHALE_STATE_PATH,
  },
  logLlmPrompts: env.LOG_LLM_PROMPTS,
} as const;

export const DATA_DIR = join(HEARTH_ROOT, "data");
export const paths = {
  data: DATA_DIR,
  cases: join(DATA_DIR, "cases"),
  fixtures: join(DATA_DIR, "monid-fixtures"),
  cache: join(DATA_DIR, "monid-cache.json"),
  ledger: join(DATA_DIR, "monid-ledger.json"),
  wallet: join(DATA_DIR, "monid-wallet.json"),
  devices: join(DATA_DIR, "devices.json"),
  pushSubs: join(DATA_DIR, "push-subscriptions.json"),
  vapid: join(DATA_DIR, "vapid.json"),
  audio: join(DATA_DIR, "audio"),
  notes: join(DATA_DIR, "audio", "notes"),
  frame: join(DATA_DIR, "frame"),
  weather: join(DATA_DIR, "scam-weather.json"),
  uiCache: join(DATA_DIR, "ui-cache"),
  webDist: join(HEARTH_ROOT, "web", "dist"),
};

export function tunnelBaseUrl(): string {
  return config.publicUrl || `http://localhost:${config.port}`;
}

export function isLoopbackUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(url);
}
