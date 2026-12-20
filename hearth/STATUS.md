# HEARTH STATUS
Last updated: 2026-12-20T23:44:31+05:30 by vivekyarra
Current milestone: M8 — built, tested and documented end to end in fixture mode with live LLM screens; live Monid webhooks, tunnel, Web Push delivery and Uhale upload are coded but not exercised (see Blocked).

## Done
- [x] Read BUILD_SPEC.md, AGENTS.md and `_docs/` references — verified stack, protocol and honesty rules.
- [x] Monorepo scaffold (Node 24 + TS workspaces `server/` + `web/`) — `hearth/package.json`, `hearth/server/package.json`, `hearth/web/package.json`, tsconfigs, `.gitignore` (`.env`, `.env.*`, `!.env.example`, `data/`, `node_modules/`, `dist/`). Root `.gitignore` also ignores `hearth/data*/` and `*.log`.
- [x] Server core: config, hub (devices, permissions, case store, actions processor), Monid layer (client, fixtures, cache, budget, redact, needs, engine, webhooks), deterministic rules + claims + verdict, STT/TTS, UI library/generate/prompts/fallbacks (37 `.oui`), frame render + Uhale, Web Push, Scam Weather scheduler, HTTP/socket entry, CLI — `hearth/server/src/**`, `hearth/server/fixtures/monid/*.json` (9 synthetic fixtures). `npm run typecheck` clean; `check-fallbacks.ts` passes; `demo:voice` generated audio.
- [x] Portable TTS fallback (`server/src/audio/tts.ts`): Windows uses the local SAPI voice; any other platform (Linux/CI) or a failed SAPI call writes a quiet two-tone placeholder WAV so the hub never crashes without a speech engine. It is still labelled as the fixture/simulated local voice, never as real speech; Monid TTS is used only when `MONID_LIVE=1`.
- [x] Web app: router (`/`, `/tv`, `/gma`, `/papa`, `/rohan`, `/ipad`, `/console`, `/listen`, `/pair`, `/frame-card`, `/frame-export`, `/scammer`), 20-component/10-action OpenUI library mirrored with server, streaming `HearthRenderer`, 4 CSS files, service worker, push helper, QR pairing — `hearth/web/src/**`. `npm run typecheck` clean; `npm run build` → `web/dist` (Vite warns only about chunk size >500 kB).
- [x] Full socket-level E2E (`server/src/tests/e2e.ts`, `npm run test:e2e`): **PASS — 87 checks passed, 0 failed** in fixture mode with live Nebius LLM screens (final verified run case_2026-12-20_013, plus earlier runs 005/008). Covers health, pairing tokens, permissions/forbidden actions, reset, case start, captions → claims → R1/HOLD (+ "🔥 Pause" notification, debt routed to `family:papa`, identity to `monid`), R3 secrecy, R5 → SCAM_CONFIRMED (+ "⛔ Hang up now"), fixture evidence cards + dossier rows (all `fixture-not-billed`), egress previews, discover → inspect → run timeline, spend $0.0125 ≤ $0.10, Papa `balance_checked 0` / R4 contradiction / negative amount rejected / Rohan forbidden / `verdict_scam`, Rohan voice-note upload → `audio:play` on TV → played → forbidden from Papa, `checkin_safe`, all six roles rendered live by the LLM, `ui:stream` observed, `end_call_confirmed` → CLOSED + "✅ You're safe." + FTC/TIGTA drafts, frame PNG rendered + served, console `ui:regenerate`, Scam Weather (fixture-labelled, sources, frame), case persistence, listener auto-start (`payment+authority+urgency` within 20 s → `auto_start_rule` logged on the new case), console checklist (tunnel unchecked without `PUBLIC_URL`).
- [x] Real-browser verification + README screenshots (`server/scripts/screens.ts`, `npm run screens`): drives one full IRS case (`case_2026-12-20_014`, fixture Monid runs, live LLM docs for all six roles) via sockets, then opens `/tv`, `/gma`, `/papa`, `/rohan`, `/ipad`, `/console`, `/`, `/pair` in Playwright Chromium and captures `hearth/docs/screens/{tv,gma,papa,rohan,ipad,console,landing,pair}.png`; frame PNG (`frame.png`, 1280×800) rendered by the hub from `/frame-card` via `demo:render_frame`. Result: **all pages rendered, 0 console errors, 0 page errors**. The same pages were reloaded in the user's real Chrome: 0 console errors.
- [x] Docs: `hearth/README.md` (§15 complete: tagline + video-link placeholder, IC3/I4C data, architecture + claim→verifier table, OpenUI section + embedded screenshots of the same case, Monid usage + truthful live-call table, honesty + roadmap, prior art, setup/tunnel/pairing/demo steps, credits, solo team = vivekyarra); `hearth/.env.example` (all env vars, placeholders only); this `hearth/STATUS.md`.
- [x] CLI extras: `npm run uhale:login -w server` (headed browser; human signs in to Uhale; storage state saved to `data/uhale-state.json`), `npm run screens`, root script wiring.
- [x] CI workflow (`.github/workflows/ci.yml`, `ubuntu-latest`, Node 24, no secrets, `MONID_LIVE=0`, `PUBLIC_URL=""`): `npm ci` → `playwright install --with-deps chromium` → `npm run typecheck` → `npm run build` → `check-fallbacks.ts` → start hub and run `npm run test:e2e`; uploads the hub log on failure. Runs on every branch push, PR and manual dispatch.
- [x] Root `README.md` (pitch, CI badge, screenshot, quick start, links) and root `.gitignore`.

## In progress
- Nothing blocking for the fixture-mode demo. Remaining for submission (human): record the 1-minute video, put the link in `hearth/README.md`, optionally make real Monid recording runs (`MONID_LIVE=1`) and add their receipts to the README table.

## Blocked / decisions needed from human
- Live Monid **webhooks**, live push delivery and Uhale upload were **not** exercised end to end. Live Monid run/budget/billing calls did run during brief tests (see spend log below). To test webhooks: set `PUBLIC_URL` (cloudflared at `C:\Program Files (x86)\cloudflared\cloudflared.exe tunnel --url http://localhost:8787`), restart hub, register `PUBLIC_URL/webhooks/monid` in Monid with `MONID_WEBHOOK_SECRET`.
- Uhale cloud upload is untested against a real account (`UHALE_UPLOAD_URL` empty; selectors are best-effort). Manual fallback `/frame-export` PNG download works.
- Web Push delivery to a phone/watch was not exercised (VAPID keys empty in `.env`; hub generates `data/vapid.json`; needs HTTPS + a real browser subscription).
- Phone mic capture on `/listen` needs HTTPS (works on localhost/desktop Chrome only). No tunnel was started.
- Monid voice (`demo:voice`) and STT in fixture mode use the local voice / placeholder tone / fixture replay, labelled simulated on screen.

## Deviations from BUILD_SPEC
- HOLD dwell: R1 → HOLD is guaranteed for `HOLD_MIN_MS = 2500 ms` (`server/src/engine/verdict.ts`) before R5 may escalate to `SCAM_CONFIRMED`; `caseStore.armHoldEscalation()` re-evaluates after the dwell via a `noop` mutation. `store.on("changed")` centralises `afterStateChange` (notifications, TV lines, STT triggers) so timer-driven transitions behave like captions.
- `store.setUi` broadcasts/persists generated screens.
- LLM generation hardening: `LLM_TIMEOUT_MS` (default 20 s) per attempt with one retry then fallback; `triggerSignature` ignores `source === "llm"` claims so supplementary LLM claims don't abort/regenerate all six screens; new cases generate immediately, later changes debounce 1.5 s; stale in-flight generations are dropped if the status changed.
- Fixture honesty: in fixture mode every cost state is normalised to `fixture-not-billed` (evidence receipt, dossier row, timeline step detail, timeout branch, cache hit) — never "billed $…".
- `EvidenceCard.receipt` schema loosened to `z.any().optional()` in both libraries because the LLM passes a `Receipt(...)` ref (as the prompt instructs); the live card always renders the receipt from case/billing data, the prop is display fallback only.
- Web client Socket.io uses `transports: ["websocket"]` (avoids benign 400 from a half-upgraded polling request in the console).
- TV focus/scroll: on a new screen the stage scrolls to the top and only auto-focuses the first action button if it is already in view (previously auto-focused an evidence link far down, hiding "HANG UP NOW"); arrow keys still use spatial navigation.
- `auto_start_rule` is logged on the newly started case (after `startCase`), so the event log actually contains it.
- README numbering: sections 1–9 (Honesty is §5, Prior art §6, Setup §7, Credits §8, Team §9) vs the spec's list order; all 10 required items are present.
- `web/src/styles.css` split into 4 CSS files under `web/src/styles/`; `react-router-dom` added for routing; `server/scripts/screens.ts` added as a test/screenshot utility.
- `demo:render_frame` (console only) renders the frame PNG on demand for the active case; frame PNG also renders automatically 2.3 s after CLOSED and on Scam Weather.
- Portable local TTS fallback (non-Windows placeholder tone) added for Linux/CI; Windows still uses SAPI.

## How to run right now
The hub is **not running** right now. Start it:
```
cd C:\Users\vivek\Downloads\burn\hearth
npm install
npm run build
npm start                  # hub + built web on http://localhost:8787 (fixture mode with the local .env)
# other terminals:
npm run test:e2e           # 87-check socket E2E against the running hub (fixture mode)
npm run screens            # drive one case + refresh docs/screens/*.png (hub must be running)
npm run demo:reset         # reset case (or press Reset on /console)
npm run demo:voice         # (re)generate simulated scam audio if missing
npx tsx server/src/cli.ts weather   # run Scam Weather once (fixture)
npx tsx server/scripts/check-fallbacks.ts   # validate 37 fallback .oui files
```
For a CI-like run without the local `.env`/LLM/Monid keys, launch with overrides `MONID_LIVE=0` and `PORT=8787` (do **not** set `MONID_LIVE=1` for tests).
Pages: `/` landing · `/pair` QR pairing · `/console` judge console (token auto-fetched on localhost) · `/listen` microphone listener · `/scammer` scripted caller · `/tv` `/gma` `/papa` `/rohan` `/ipad` (use `?t=<token>` from `/pair`) · `/frame-export` PNG download.

## Monid spend log
Total live spend recorded in local ledgers: **$0.01320** (15 live calls on 2026-12-20, all `fixture: false`); every other run is fixture mode (`MONID_LIVE=0`, `fixture-not-billed`).
- `hearth/data/monid-ledger.json` (restored local data): 9 live entries, **$0.00268** — cases `case_2026-12-20_017` and `case_2026-12-20_019` (providers dataforseo, mapsdataai, crawl4ai, sft, fishaudio, context.dev, litescrape; first seen 23:36–23:39 local).
- `hearth/data_live_ci_sim_2026-12-20/monid-ledger.json` (preserved; do not delete): 6 live entries, **$0.01052** — cases `case_2026-12-20_019`, `case_2026-12-20_021`, `scam_weather` (providers tavily $0.008, crawl4ai, context.dev, litescrape). This happened when a local hub already listening on port 8788 in live mode was hit by a CI-simulation E2E attempt; the attempt was stopped and no further live calls were made.
- Row-by-row receipts are in `hearth/README.md` §4. Remaining credit is not independently verified here; the local fixture wallet is simulated and must not be read as real credit.
