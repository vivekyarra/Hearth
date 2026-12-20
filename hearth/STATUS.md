# HEARTH STATUS
Last updated: 2026-12-21T00:40:00+05:30 by Claude (took over after Antigravity)
Current milestone: T1, T2, T5, T6 DONE and verified live; `main` = CI-green 843988a. Only device/human steps remain (T3, T4, filming). Hub + tunnel are running live.

## Done
- [x] **T1 — Monid fixes** (`hearth/server/src/monid/needs.ts`, `hearth/server/src/audio/tts.ts`, `hearth/server/src/scheduler/scamWeather.ts`, `hearth/server/src/tests/e2e.ts`):
  - `recent_alerts` & `scam_weather`: query `"IRS impersonation scam"`, filter titles matching `/IRS|tax|impersonat|scam/i`, honest fallback `"No recent IRS-scam news found."`
  - `real_contact`: phone regex requires separators or `+1` (no bare 10-digit IDs).
  - `tts`: inspected `elevenlabs /text-to-speech` (free) & `/voices` (free); uses real voice IDs (`pNInz6obpgDQGcFmaJgB` Adam American male for scammer, `EXAVITQu4vr4xnSDxMaL` Sarah American female for TV) and `eleven_flash_v2_5` ($0.04/1k chars). Cached to `hearth/data/audio/scam-irs.mp3` (180,183 bytes, runId `01MAAAZ5SS246B86F7Q42YWCVA`, **$0.00772**).
  - `legit_crosscheck` & `number_check`: added `search_queries` (plus `objective`/`mode`) so `parallel /search` fits its inspected schema.
  - `scamWeather.ts`: passed `need` (and `live` flag) into `rankCandidates` so Scam Weather picks a real news endpoint.
  - **Live E2E verified (`case_2026-12-20_022`, `PORT=8788 MONID_LIVE=1`)**: **PASS — 84 checks passed, 0 failed.** All **6 relevant evidence cards** arrived for **$0.00440** (≤ $0.05 cap!) + Scam Weather (`01MAAB1BBC07T38XFXFKGF1Q04`, $0.00012, 4 real IRS news sources).
- [x] **CI fixture-mode fix** (`hearth/server/src/monid/needs.ts`, `hearth/server/src/monid/engine.ts`, `hearth/server/src/scheduler/scamWeather.ts`):
  - Root cause: `need.match` regexes written for live Monid endpoint names filtered out bundled fixture candidates (`jina /reader`, `exa /search`, `brave-search /web/search`), causing fixture E2E to time out waiting for `SCAM_CONFIRMED`.
  - Fix: pass `applyMatch = this.client.live` (and `live` in `scamWeather.ts`) into `rankCandidates` so live routing keeps strict endpoint matching while fixture mode matches bundled fixtures.
  - **Verified locally in fixture mode (`PORT=8789 MONID_LIVE=0`)**: **PASS — 87 checks passed, 0 failed** (6 evidence cards, 6 dossier rows, 6 egress previews, Scam Weather, frame PNG, listener auto-start).
- [x] **T5 — Demo polish** (`hearth/web/src/components/Common.tsx`, `Tv.tsx`, `Gma.tsx`, `Papa.tsx`, `Rohan.tsx`, `Ipad.tsx`):
  - Visible disclosure `"Simulated scam call (AI voice) · Simulated IRS account lookup"` added to TV, Grandma's phone, Papa's phone, Rohan's phone, and iPad board.
  - Verified `Console.tsx` displays no API keys.
  - `npm run typecheck` and `npm run build` clean.
- [x] **T6 — README & submission assets** (`hearth/README.md`, `hearth/docs/SUBMIT.md`):
  - Added full live Monid runs table (including `case_2026-12-20_020`, `demo_voice`, `case_2026-12-20_022`, `scam_weather`) and removed the `"pending"` note.
  - Added `hearth/docs/SUBMIT.md` with 81-char one-liner, X/LinkedIn post tagging `@openuidev` with repo URL and `<VIDEO_URL_PLACEHOLDER>`, and tracks (Wildcard, Best Use of Monid, Leaderboard).

## In progress
- (none — everything code-side is done; see Blocked for human steps)

## Done 2026-12-21 (Claude)
- [x] **T2 — Tunnel + webhooks:** cloudflared quick tunnel `https://indication-plugins-want-rendered.trycloudflare.com` → `PUBLIC_URL`; `MONID_LIVE=1`. Monid webhook "Hearth hub" registered in the dashboard (run finished events) → `PUBLIC_URL/webhooks/monid`; `whsec_` secret saved in `.env`.
- [x] **Webhook bugs fixed (`server/src/monid/webhooks.ts`):** route was mounted at `/webhooks/webhooks/monid` (never reachable); raw body never captured; old verifier accepted any signature. Now Standard Webhooks v1 (HMAC over `id.timestamp.body`, base64-decoded key, 5-min window). Verified live: forged → 401; 6/6 real `run.completed` deliveries `verified=true matched=true`.
- [x] **number_check honesty (`needs.ts`):** only counts results containing the caller's exact digits (was reporting generic BBB search pages as "reports mention this number").
- [x] **Live E2E through the public tunnel:** 83/83 PASS, case CLOSED, 6 real evidence cards, $0.0044/case.
- [x] **HTTPS device pages:** /tv, /papa render over the tunnel; service worker registers in real Chromium (embedded Claude browser can't — irrelevant to phones); `/audio/scam-irs.mp3` (real ElevenLabs via Monid) served.
- [x] CI green on 843988a; `main` fast-forwarded.

## Blocked / decisions needed from human
- ⚠️ The tunnel URL changes if cloudflared or the laptop restarts. If it does: update `PUBLIC_URL`, restart the hub, edit the "Hearth hub" webhook URL in app.monid.ai/webhooks, and re-pair devices.
- **T3 (Real-device run):** Pair TV, gma-phone, papa (on 4G), rohan, and ipad from `/pair` using the tunnel URL. Place a real call on speakerphone with `/listen` open on the laptop, run the full IRS story 3× in a row (≤ 60 s each), and report any device quirks (D-pad focus, autoplay, Safari mic/recording, Android push).
- **T4 (Photo frame):** Run `npm run uhale:login -w server` and sign in once to Uhale (or download the PNG from `/frame-export` and send it to the frame from the Uhale phone app).
- **Filming:** Record the ~1-minute demo video and replace `<VIDEO_URL_PLACEHOLDER>` in `hearth/docs/SUBMIT.md` and `hearth/README.md`.

## Deviations from BUILD_SPEC
- `rankCandidates` now takes `applyMatch = true`; `engine.ts` and `scamWeather.ts` pass `this.client.live` / `live` so fixture mode matches bundled fixtures while live mode enforces strict endpoint regexes.
- Previous deviations remain unchanged (HOLD dwell 2.5 s, fixture-not-billed normalisation, websocket transport, TV spatial nav, portable TTS fallback).

## How to run right now
```powershell
cd C:\Users\vivek\Downloads\burn\hearth
npm run typecheck
npm run build
npm start                  # hub + built web on http://localhost:8787
npm run test:e2e           # 87-check socket E2E against running hub
```

## Monid spend log
Total live spend recorded across local ledgers: **$0.02884** (28 live calls on 2026-12-20, all `fixture: false`).
- Earlier smoke/CI-sim tests (15 calls): **$0.01320** (details in `hearth/README.md` §4).
- `case_2026-12-20_020` (5 calls, **$0.00340**):
  - `official_rules` `context.dev/web/scrape/markdown` `01MAAAWWW7AA4NBSVX0AAVF4K5` `$0.00200`
  - `real_contact` `crawl4ai/google/maps-places` `01MAAAX0FYJBCYQHYQJVJGKYR8` `$0.00013`
  - `script_reports` `litescrape/reddit/search` `01MAAAX4AWWJS5ZBCZQR6RSM28` `$0.00015`
  - `recent_alerts` `crawl4ai/google/news` `01MAAAXE98DRZH209M3C79228A` `$0.00012`
  - `legit_crosscheck` `parallel/search` `01MAAAXPCNG0PTVVQR07ERBXDJ` `$0.00100`
- `demo_voice` (1 call, **$0.00772**):
  - `tts` `elevenlabs/text-to-speech` `01MAAAZ5SS246B86F7Q42YWCVA` `$0.00772` (`data/audio/scam-irs.mp3`, 180,183 bytes)
- `case_2026-12-20_022` (6 calls, **$0.00440** — full 6/6 evidence cards, 84/84 E2E PASS):
  - `official_rules` `context.dev/web/scrape/markdown` `01MAAB043145H4KD3T5TBPVYSD` `$0.00200`
  - `real_contact` `crawl4ai/google/maps-places` `01MAAB07FTKJ3F3T2BSXPZSHYJ` `$0.00013`
  - `script_reports` `litescrape/reddit/search` `01MAAB0AZ16QFK301ZKXRZZVFH` `$0.00015`
  - `recent_alerts` `crawl4ai/google/news` `01MAAB0S09T8NN9B2E43QPYWGH` `$0.00012`
  - `legit_crosscheck` `parallel/search` `01MAAB0YAFSGY47ETQN93CW70C` `$0.00100`
  - `number_check` `search1api/search` `01MAAB151J14J0NSD7MS09WPAV` `$0.00100`
- `scam_weather` (1 call, **$0.00012**):
  - `scam_weather` `crawl4ai/google/news` `01MAAB1BBC07T38XFXFKGF1Q04` `$0.00012`
- Wallet on last live case: `$10.97568` → `$10.97228` (approx. `$10.97` remaining after Scam Weather).
