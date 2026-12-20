import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { paths } from "../config";

/** JSON cache of Monid results, keyed by (provider, endpoint, input hash), 24h TTL. */

const DAY_MS = 24 * 60 * 60 * 1000;

interface CacheEntry {
  savedAt: number;
  provider: string;
  endpoint: string;
  needId?: string;
  fixture?: boolean;
  value: unknown;
}

type CacheFile = Record<string, CacheEntry>;

function load(): CacheFile {
  try {
    if (existsSync(paths.cache)) {
      const parsed = JSON.parse(readFileSync(paths.cache, "utf8")) as CacheFile;
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // ignore corrupt cache
  }
  return {};
}

function save(file: CacheFile) {
  mkdirSync(dirname(paths.cache), { recursive: true });
  writeFileSync(paths.cache, JSON.stringify(file, null, 1));
}

export function cacheKey(provider: string, endpoint: string, input: unknown): string {
  const hash = createHash("sha256").update(JSON.stringify(input ?? null)).digest("hex");
  return `${provider}|${endpoint}|${hash}`;
}

export function cacheGet(
  provider: string,
  endpoint: string,
  input: unknown,
  opts: { ttlMs?: number; allowFixture?: boolean } = {},
): CacheEntry | null {
  const file = load();
  const e = file[cacheKey(provider, endpoint, input)];
  if (!e) return null;
  if (Date.now() - e.savedAt > (opts.ttlMs ?? DAY_MS)) return null;
  if (e.fixture && !opts.allowFixture) return null;
  return e;
}

export function cacheSet(provider: string, endpoint: string, input: unknown, value: unknown, meta: { needId?: string; fixture?: boolean } = {}) {
  const file = load();
  file[cacheKey(provider, endpoint, input)] = {
    savedAt: Date.now(),
    provider,
    endpoint,
    value,
    needId: meta.needId,
    fixture: meta.fixture,
  };
  save(file);
}

export function cacheList(): { key: string; savedAt: number; needId?: string; provider: string; endpoint: string; fixture?: boolean }[] {
  const file = load();
  return Object.entries(file).map(([key, e]) => ({
    key,
    savedAt: e.savedAt,
    needId: e.needId,
    provider: e.provider,
    endpoint: e.endpoint,
    fixture: e.fixture,
  }));
}

/** Remove everything except background-need cache entries (scam_weather, tts). */
export function cachePruneKeepingBackground() {
  const file = load();
  const keep: CacheFile = {};
  for (const [k, e] of Object.entries(file)) {
    if (e.needId && ["scam_weather", "tts"].includes(e.needId)) keep[k] = e;
  }
  save(keep);
}

export function cacheClear() {
  save({});
}
