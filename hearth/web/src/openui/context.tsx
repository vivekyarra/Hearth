import { createContext, useContext } from "react";
import type { Case, ScamWeather, WalletInfo } from "../types";
import { DEFAULT_HOUSEHOLD, type HouseholdInfo } from "../lib/placeholders";

/**
 * Live state that OpenUI components read at render time. The LLM chooses WHICH components to show
 * and their order; every fact, number, name and status comes from this context (never from the model).
 */
export interface HearthUiContextValue {
  role: string;
  caseData: Case | null;
  weather: ScamWeather | null;
  household: HouseholdInfo;
  wallet: WalletInfo | null;
  /** Send an action to the hub (custom names like "VerdictScam" or snake_case). */
  send: (type: string, params?: Record<string, unknown>) => void;
  /** Opens Rohan's hold-to-record sheet; null when this surface cannot record. */
  requestVoiceNote: (() => void) | null;
  /** Ticking clock (ms) so countdowns and relative times update. */
  now: number;
}

const FALLBACK: HearthUiContextValue = {
  role: "device",
  caseData: null,
  weather: null,
  household: DEFAULT_HOUSEHOLD,
  wallet: null,
  send: () => {},
  requestVoiceNote: null,
  now: Date.now(),
};

const HearthUiContext = createContext<HearthUiContextValue>(FALLBACK);

export const HearthUiProvider = HearthUiContext.Provider;

export function useHearthUi(): HearthUiContextValue {
  return useContext(HearthUiContext);
}
