import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { config, paths } from "../config";

/**
 * Per-case budget with reservations (price × 1.5) and a global daily cap.
 * Also records every actual spend into data/monid-ledger.json (live and fixture runs are kept apart).
 */

export interface LedgerEntry {
  t: number;
  date: string;
  caseId: string;
  needId: string;
  provider: string;
  endpoint: string;
  runId: string;
  priceQuoted: number;
  costActual: number;
  fixture: boolean;
}

interface LedgerFile {
  entries: LedgerEntry[];
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadLedger(): LedgerFile {
  try {
    if (existsSync(paths.ledger)) {
      const parsed = JSON.parse(readFileSync(paths.ledger, "utf8")) as LedgerFile;
      if (Array.isArray(parsed.entries)) return parsed;
    }
  } catch {
    // start fresh
  }
  return { entries: [] };
}

function saveLedger(file: LedgerFile) {
  mkdirSync(dirname(paths.ledger), { recursive: true });
  writeFileSync(paths.ledger, JSON.stringify(file, null, 2));
}

export function dailySpent(isFixture: boolean | undefined): number {
  const date = todayUtc();
  const ledger = loadLedger();
  return ledger.entries
    .filter((e) => e.date === date && (isFixture === undefined || e.fixture === isFixture))
    .reduce((sum, e) => sum + e.costActual, 0);
}

export function ledgerEntries(): LedgerEntry[] {
  return loadLedger().entries;
}

export function recordLedger(entry: LedgerEntry) {
  const ledger = loadLedger();
  ledger.entries.push(entry);
  saveLedger(ledger);
}

export type ReserveFailReason = "case_budget" | "daily_cap";

export class CaseBudget {
  readonly budgetUsd: number;
  reservedUsd = 0;
  spentUsd = 0;
  private released = false;

  constructor(budgetUsd: number, alreadySpent = 0) {
    this.budgetUsd = budgetUsd;
    this.spentUsd = alreadySpent;
  }

  get remainingUsd(): number {
    return Math.max(0, this.budgetUsd - this.spentUsd - this.reservedUsd);
  }

  /** Reserve price × safety factor. Returns a reservation token or a failure reason. */
  reserve(priceEstimate: number): { ok: true; reservationId: string; amount: number } | { ok: false; reason: ReserveFailReason; amount: number } {
    const amount = Math.max(0, Math.round(priceEstimate * config.monid.priceSafetyFactor * 1e6) / 1e6);
    if (amount > this.remainingUsd + 1e-9) return { ok: false, reason: "case_budget", amount };
    // Daily cap is enforced on live runs only; fixture mode never spends real credit.
    if (config.monid.live) {
      const spentToday = dailySpent(false);
      if (spentToday + amount > config.monid.dailyCapUsd + 1e-9) return { ok: false, reason: "daily_cap", amount };
    }
    this.reservedUsd += amount;
    return { ok: true, reservationId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, amount };
  }

  /** Settle a reservation with the billed amount from Monid's billing data. */
  settle(amount: number, actualCost: number) {
    this.reservedUsd = Math.max(0, this.reservedUsd - amount);
    this.spentUsd += Math.max(0, actualCost);
  }

  /** Release a reservation that was never run. */
  release(amount: number) {
    this.reservedUsd = Math.max(0, this.reservedUsd - amount);
  }
}
