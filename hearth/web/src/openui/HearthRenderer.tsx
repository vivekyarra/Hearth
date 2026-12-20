import { createParser, Renderer, type Library, type OpenUIError } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Case, ScamWeather, UiDoc, WalletInfo } from "../types";
import { fillAll, type HouseholdInfo } from "../lib/placeholders";
import { HearthUiProvider, type HearthUiContextValue } from "./context";
import { libraryForRole } from "./library";

/**
 * Renders one role's OpenUI Lang program with the live case in context.
 *  - Live values: placeholders ({{name}}, {{amount}}, weather fields) are filled at render time.
 *  - While the LLM streams, the partial program is shown only once it parses cleanly with the SAME
 *    role library the server validates against; until then the previous good screen stays up.
 */

export interface StreamState {
  text: string;
  active: boolean;
}

interface Props {
  role: string;
  doc: UiDoc | null | undefined;
  stream?: StreamState;
  caseData: Case | null;
  weather?: ScamWeather | null;
  household: HouseholdInfo;
  wallet?: WalletInfo | null;
  onAction: (type: string, params: Record<string, unknown>) => void;
  onRequestVoiceNote?: (() => void) | null;
  className?: string;
}

const parserCache = new Map<string, ReturnType<typeof createParser>>();

function parsesCleanly(role: string, oui: string): boolean {
  try {
    const lib = libraryForRole(role);
    let parser = parserCache.get(role);
    if (!parser) {
      parser = createParser(lib.toJSONSchema(), lib.root);
      parserCache.set(role, parser);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = parser.parse(oui) as any;
    if (!res?.root) return false;
    return (res?.meta?.errors ?? []).length === 0;
  } catch {
    return false;
  }
}

export function HearthRenderer({ role, doc, stream, caseData, weather, household, wallet, onAction, onRequestVoiceNote, className }: Props) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const lib = libraryForRole(role) as unknown as Library;

  const streamText = stream?.text ?? "";
  const updating = Boolean(stream?.active);
  const streamFilled = useMemo(() => (streamText.trim() ? fillAll(streamText, caseData, household, weather) : ""), [streamText, caseData, household, weather]);
  const streamUsable = streamFilled.length > 0 && parsesCleanly(role, streamFilled);

  const docOui = doc?.oui ?? "";
  const docFilled = useMemo(() => (docOui.trim() ? fillAll(docOui, caseData, household, weather) : ""), [docOui, caseData, household, weather]);

  // While streaming: show the partial program as soon as it parses; otherwise keep the last good screen.
  // After the stream ends (done) the parsed stream stays until ui:set replaces the doc (handled by page state).
  const useStream = updating && streamUsable;
  const response = useStream ? streamFilled : docFilled;
  const isStreaming = useStream;

  const ctx = useMemo<HearthUiContextValue>(
    () => ({
      role,
      caseData,
      weather: weather ?? null,
      household,
      wallet: wallet ?? null,
      send: (type, params) => onAction(type, params ?? {}),
      requestVoiceNote: onRequestVoiceNote ?? null,
      now,
    }),
    [role, caseData, weather, household, wallet, onAction, onRequestVoiceNote, now],
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleAction = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (ev: any) => {
      const type = String(ev?.type ?? "");
      const params = (ev?.params ?? {}) as Record<string, unknown>;
      const lower = type.toLowerCase();
      if (lower === "open_url" || lower === "openurl") {
        const url = String(params.url ?? "");
        if (!url) return;
        if (/^tel:/i.test(url)) {
          window.location.href = url;
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (lower === "continue_conversation" || lower === "to_assistant" || lower === "toassistant" || lower === "reset") return;
      onAction(type, params);
    },
    [onAction],
  );

  const handleError = useCallback((errors: OpenUIError[]) => {
    if (errors.length > 0) console.warn("[hearth ui] render errors:", errors.map((e) => e.message).slice(0, 4));
  }, []);

  return (
    <HearthUiProvider value={ctx}>
      <div className={`hr-shell${className ? ` ${className}` : ""}${updating ? " is-updating" : ""}`} data-role={role} data-updating={updating ? "1" : "0"}>
        <Renderer response={response || null} library={lib} isStreaming={isStreaming} onAction={handleAction} onError={handleError} />
        {updating ? (
          <div className="hr-live-chip" role="status">
            <span className="pulse-dot" aria-hidden /> Hearth is writing this screen live…
          </div>
        ) : null}
      </div>
    </HearthUiProvider>
  );
}
