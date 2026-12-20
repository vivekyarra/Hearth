import { useEffect, useRef, useState, type RefObject } from "react";

/** Re-render every `ms` so clocks, countdowns and relative timestamps tick. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

const FOCUSABLE = 'button:not([disabled]), a[href], [role="button"]:not([aria-disabled="true"]), [tabindex]:not([tabindex="-1"])';

function visibleFocusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  });
}

/**
 * TV remote / arrow-key spatial navigation (BUILD_SPEC §11.1).
 * Arrow keys move focus to the nearest visible interactive element in that direction; Enter/Space
 * activate natively (buttons and links). If nothing inside is focused yet, arrows focus the first item.
 */
export function useSpatialNav(rootRef: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const root = rootRef.current;
    if (!root) return;
    const onKey = (e: KeyboardEvent) => {
      const key = e.key;
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return;
      const items = visibleFocusables(root);
      if (items.length === 0) return;
      const active = document.activeElement as HTMLElement | null;
      const idx = active ? items.indexOf(active) : -1;
      if (idx < 0) {
        e.preventDefault();
        items[0].focus();
        return;
      }
      const cur = items[idx].getBoundingClientRect();
      const cx = cur.left + cur.width / 2;
      const cy = cur.top + cur.height / 2;
      const horizontal = key === "ArrowLeft" || key === "ArrowRight";
      const sign = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
      let best: { el: HTMLElement; score: number } | null = null;
      for (const el of items) {
        if (el === items[idx]) continue;
        const r = el.getBoundingClientRect();
        const dx = r.left + r.width / 2 - cx;
        const dy = r.top + r.height / 2 - cy;
        const primary = horizontal ? dx * sign : dy * sign;
        const secondary = Math.abs(horizontal ? dy : dx);
        if (primary <= 4) continue;
        // Prefer aligned targets strongly, then close ones.
        const score = primary + secondary * 2.4;
        if (!best || score < best.score) best = { el, score };
      }
      e.preventDefault();
      if (best) best.el.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rootRef, enabled]);
}

/** Keep the screen awake on the TV (best effort; silently ignored where unsupported). */
export function useWakeLock(enabled: boolean) {
  const lockRef = useRef<WakeLockSentinel | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const acquire = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinel> } };
        if (!nav.wakeLock) return;
        const sentinel = await nav.wakeLock.request("screen");
        if (cancelled) {
          void sentinel.release().catch(() => {});
          return;
        }
        lockRef.current = sentinel;
      } catch {
        // Not allowed / not visible — try again on next visibility change.
      }
    };
    const onVis = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    void acquire();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      void lockRef.current?.release().catch(() => {});
      lockRef.current = null;
    };
  }, [enabled]);
}

/** Show a transient inline status message. */
export function useFlash(duration = 3200) {
  const [flash, setFlash] = useState<{ kind: "ok" | "err" | "info"; text: string; seq: number } | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), duration);
    return () => window.clearTimeout(t);
  }, [flash, duration]);
  const show = (kind: "ok" | "err" | "info", text: string) => {
    seq.current += 1;
    setFlash({ kind, text, seq: seq.current });
  };
  return { flash, show, clear: () => setFlash(null) };
}
