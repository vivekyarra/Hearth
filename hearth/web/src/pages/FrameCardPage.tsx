import { useEffect, useMemo, useRef, useState } from "react";
import { Brand, NotPaired } from "../components/Common";
import { readStoredToken, useHub } from "../lib/hub";
import { DEFAULT_HOUSEHOLD, fillWeatherPlaceholders, type HouseholdInfo } from "../lib/placeholders";
import { HearthRenderer } from "../openui/HearthRenderer";
import type { Case, ScamWeather, UiDoc } from "../types";

const IDLE_OUI = 'root = Screen("calm", [card])\ncard = FrameCard("Hearth is watching over this home.", "No suspicious calls right now.", "Hearth · your family checked")';
const WEATHER_TEMPLATE = 'root = Screen("calm", [card])\ncard = FrameCard("{{weatherHeadline}}", "{{weatherBody}}", "{{weatherFooter}}")';

function weatherTemplate(w: ScamWeather): string {
  return fillWeatherPlaceholders(WEATHER_TEMPLATE, w).replace(/\{\{\s*weatherFooter\s*\}\}/g, w.footer ?? "Hearth · Scam Weather");
}

function makeDoc(oui: string, model: string): UiDoc {
  return { oui, version: 1, generatedAt: Date.now(), model, fallback: false };
}

interface PrintData {
  caseData: Case | null;
  weather: ScamWeather | null;
  doc: UiDoc;
  household: HouseholdInfo;
}

function FrameSurface({
  doc,
  caseData,
  weather,
  household,
  stream,
  onAction,
  print,
}: {
  doc: UiDoc;
  caseData: Case | null;
  weather: ScamWeather | null;
  household: HouseholdInfo;
  stream?: { text: string; active: boolean };
  onAction: (type: string, params: Record<string, unknown>) => void;
  print: boolean;
}) {
  return (
    <div className={`frame-root${print ? " is-print" : ""}`}>
      <HearthRenderer
        role="frame"
        doc={doc}
        stream={stream}
        caseData={caseData}
        weather={weather}
        household={household}
        wallet={null}
        onAction={onAction}
        className="frame-renderer"
      />
    </div>
  );
}

/** Print/render mode: no socket, plain HTTP, sets document.documentElement.dataset.frameReady = "1" once painted. */
function FramePrint({ caseId, wantWeather }: { caseId: string | null; wantWeather: boolean }) {
  const [data, setData] = useState<PrintData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    document.documentElement.dataset.frameReady = "0";
    document.documentElement.classList.add("frame-print");
    (async () => {
      try {
        const cfgRes = await fetch("/api/config", { cache: "no-store" });
        const cfg = cfgRes.ok ? ((await cfgRes.json()) as { household?: HouseholdInfo }) : null;
        const household = cfg?.household ?? DEFAULT_HOUSEHOLD;

        let caseData: Case | null = null;
        let weather: ScamWeather | null = null;

        const loadWeather = async (): Promise<ScamWeather | null> => {
          try {
            const r = await fetch("/api/scam-weather", { cache: "no-store" });
            if (!r.ok) return null;
            const j = (await r.json()) as { weather?: ScamWeather | null; oui?: string | null };
            if (j.weather) {
              weather = j.weather;
              if (j.oui) return j.weather;
              return j.weather;
            }
          } catch {
            // ignore
          }
          return null;
        };

        if (wantWeather) {
          await loadWeather();
        } else if (caseId) {
          const r = await fetch(`/api/cases/${encodeURIComponent(caseId)}`, { cache: "no-store" });
          if (r.ok) {
            const j = (await r.json()) as { case?: Case };
            caseData = j.case ?? null;
          }
          if (!caseData) {
            // Case not found — show the weather card if we have one rather than a blank frame.
            await loadWeather();
          }
        } else {
          try {
            const st = await fetch("/api/state", { cache: "no-store" });
            if (st.ok) {
              const j = (await st.json()) as { case?: Case | null };
              caseData = j.case ?? null;
            }
          } catch {
            // ignore
          }
          if (!caseData) await loadWeather();
        }

        if (cancelled) return;
        let doc: UiDoc;
        if (caseData && caseData.ui?.frame?.oui) {
          doc = caseData.ui.frame;
        } else if (weather) {
          doc = makeDoc(weatherTemplate(weather), "weather");
        } else {
          doc = makeDoc(IDLE_OUI, "idle");
        }
        setData({ caseData, weather, doc, household });
      } catch (e) {
        if (!cancelled) setError((e as Error).message || "Could not load the frame card.");
      }
    })();
    return () => {
      cancelled = true;
      document.documentElement.classList.remove("frame-print");
    };
  }, [caseId, wantWeather]);

  // Signal Playwright once the card has been painted.
  useEffect(() => {
    if (readyRef.current) return;
    if (!data && !error) return;
    let raf2 = 0;
    let timer = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          readyRef.current = true;
          document.documentElement.dataset.frameReady = "1";
        }, 50);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(timer);
    };
  }, [data, error]);

  if (error) {
    return (
      <div className="frame-root is-print">
        <div className="hearth-screen tone-calm frame-error">
          <h1>Hearth photo frame</h1>
          <p>{error}</p>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="frame-root is-print">
        <div className="hearth-screen tone-calm frame-loading">
          <span className="spinner" aria-hidden />
          <p>Rendering frame card…</p>
        </div>
      </div>
    );
  }
  return (
    <FrameSurface
      doc={data.doc}
      caseData={data.caseData}
      weather={data.weather}
      household={data.household}
      onAction={() => {}}
      print
    />
  );
}

/** Live mode: the frame paired as a device, updating from the hub. */
function FrameLive() {
  const [token] = useState(() => readStoredToken("frame").token);
  const hub = useHub({ roleKey: "frame" });
  const [scale, setScale] = useState(1);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const household = hub.config?.household ?? DEFAULT_HOUSEHOLD;

  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / 1280, (window.innerHeight - 44) / 800));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const c = hub.caseData;
  const caseDoc = c?.ui?.frame?.oui ? c.ui.frame : null;
  const weather = hub.weather;
  const displayDoc = useMemo<UiDoc>(() => {
    if (caseDoc) return caseDoc;
    if (weather) return makeDoc(WEATHER_TEMPLATE, "weather");
    return makeDoc(IDLE_OUI, "idle");
  }, [caseDoc, weather]);
  const shownCase = caseDoc ? c : null;

  if (!token) {
    return (
      <div className="tv-notpaired">
        <NotPaired title="This photo frame isn't paired yet" detail="On the laptop, open /pair and scan the QR code for “Photo frame · Martha”." />
      </div>
    );
  }

  return (
    <div className="frame-live-page">
      <div className="frame-live-bar">
        <Brand small />
        <span className="frame-live-meta">
          Photo frame preview · 1280×800 · {c ? `case ${c.id}` : weather ? "Scam Weather card" : "idle"} ·{" "}
          <a href="/frame-export">PNG export / download</a>
        </span>
      </div>
      <div className="frame-live-viewport" ref={wrapRef}>
        <div className="frame-live-stage" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
          <FrameSurface
            doc={displayDoc}
            caseData={shownCase}
            weather={weather}
            household={household}
            stream={hub.stream}
            onAction={(type, params) => void hub.sendAction(type, params)}
            print={false}
          />
        </div>
      </div>
    </div>
  );
}

export function FrameCardPage() {
  const params = new URLSearchParams(window.location.search);
  const print = params.get("print") === "1" || params.get("render") === "1";
  if (print) {
    return <FramePrint caseId={params.get("case")} wantWeather={params.get("weather") === "1"} />;
  }
  return <FrameLive />;
}
