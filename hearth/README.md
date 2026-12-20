# 🔥 Hearth

**One scam call. Every screen in the house answers together.**

> Hearth turns the devices your family already owns into one coordinated, AI-generated interface for a single household emergency. One incident produces a different interactive screen for each person on each device, while Monid gathers independent evidence and family members check the claims only they can check.

**Demo video (1 minute):** _to be recorded — the link goes here before submission. The step-by-step rehearsal is under [Demo steps](#demo-steps) below._

**Status:** built and verified end to end (87-check E2E, real-browser screenshots) in fixture mode (`MONID_LIVE=0`) with live LLM screen generation. See [`STATUS.md`](STATUS.md) for exactly what has been verified, the small live Monid test spend, and what still needs a real phone, a tunnel and real Monid runs.

---

## 1. The problem

Phone scams aimed at older adults are no longer clumsy. They impersonate the IRS, the police, a grandchild in jail or a bank's fraud department, and they run on three levers: **urgency, isolation and secrecy** ("do not discuss this with anyone").

- **United States:** adults 60+ reported **$7.75 billion** in losses in 2025 — up **59%** year over year — according to the FBI's Internet Crime Complaint Center (IC3) annual report (`ic3.gov`).
- **India:** "digital arrest" scams alone cost **₹1,935 crore** in 2024 across about 1.23 lakh reported cases (Indian Cyber Crime Coordination Centre, I4C / Ministry of Home Affairs; `i4c.gov.in`, `mha.gov.in`).

The people who can stop the scam — a son who knows the tax balance is $0, a grandson who is clearly not in jail — are usually not in the room. Hearth puts them on every screen the house already has, at the moment the call is happening.

### What Hearth claims (and what it does not)

Hearth does **not** claim to be the first to involve family (Truecaller Family Protection, Family Shield, KinCheck, Guardian, Mabel, ScamShield, MIRAGE-SHIELD and Check With Us all pull family in), nor first to warn on a TV, nor first to investigate with multiple agents. See [Prior art and positioning](#6-prior-art-and-positioning).

What is different: **one live case is rendered as a different, interactive, role-appropriate screen on every device the family already owns, and every claim in the call is routed to the verifier that can actually answer it** — an outside investigation, a specific family member's device, or a deterministic safety rule.

---

## 2. How it works

```
 Laptop mic / phone mic            ┌──────────────────────────── Hearth hub (Node 24, one URL) ───────────────────────────┐
 (Web Speech captions,             │                                                                                        │
  Monid STT in live mode) ── WS ──▶│  listener captions ─▶ deterministic red-flag rules + claim extractor (instant)         │
                                   │            │                    │                                                      │
                                   │            │                    └─▶ (8 s, non-blocking) LLM claim pass (optional)       │
                                   │            ▼                                                                           │
                                   │   verdict rules R1–R6 (code owns every status) ──▶ case store ──▶ broadcast to all    │
                                   │            │                                             │  paired devices the moment  │
                                   │            │                                             │  status changes            │
                                   │            ▼                                             ▼                            │
                                   │   Monid engine: discover → inspect → price →            OpenUI generator (LLM, streamed, │
                                   │   reserve (price × 1.5) → run → receipt → webhook       validated, fallback .oui)     │
                                   │   budget $0.10/case, $0.50/day, cache, PII redaction              │                    │
                                   └──────────────┬──────────────────────────────────────────────┬────┴────────────────────┘
                                                  │ HTTPS (or fixtures on disk)                  │ Socket.io + HTTP
                                     ┌────────────▼────────────┐                  ┌──────────────┴───────────────────────────────┐
                                     │ Monid (discover / inspect│                  │ TV · Grandma phone · Papa phone · Rohan phone │
                                     │ / run / billing / webhook│                  │ iPad · Photo frame · Console · Listener page  │
                                     └──────────────────────────┘                  └───────────────────────────────────────────────┘
```

Every device opens **one URL** and joins its role's Socket.io room after pairing. When the verdict changes (for example `INVESTIGATING → HOLD`), the hub broadcasts the whole case immediately — status transitions are never throttled — and the UI generator re-renders each role from the same state.

### Claim → verifier routing

Routing is **code, never the model** (`server/src/engine/claims.ts` → `verifierFor`). The LLM may only *propose* claims; code assigns ids and verifiers.

| Caller says | Claim (id) | Verifier | How it is settled |
|---|---|---|---|
| "This is Officer Daniel Brooks with the IRS." | `claim-identity` — Caller is an IRS officer | **Monid investigation** | Official IRS rules page, real IRS contact details, known scam-script reports, recent alerts, second-provider cross-check. `official_rules` evidence contradicts the identity claim → R5. |
| "You owe $4,800 in back taxes." | `claim-debt` — You owe $4,800 in back taxes | **Papa's phone** (`family:papa`) | Papa's "Check IRS balance" task (`balance_checked { amount }`, shown as a clearly labelled **SimulatedLookup**) and his one-tap `verdict_scam` / `verdict_legit`. |
| "Pay today with Target gift cards." | `claim-payment` — Pay with gift cards now | **Deterministic rule** | Payment red flag (gift cards / crypto / wire) → R1 → `HOLD`: "Pause. Don't pay anything." |
| "Do not discuss this with anyone." | `claim-secrecy` — Do not discuss this with anyone | **Deterministic rule** | Secrecy red flag → R3 → every family member is notified immediately. |
| "Police will arrest you within the hour." | `claim-threat` / `claim-emergency` | **Rules / family** | Threat + urgency + authority → R2 → at least `INVESTIGATING`. Emergency about a person goes to Rohan (`family:rohan`) in the grandson scenario. |
| "Grandma, hang up — it's a scam!" | Rohan's **voice note** | **Rohan's phone** | Recorded in the browser, uploaded, played out loud on the TV with the caption, then marked "played on TV". Rohan's `checkin_safe` settles a grandchild-emergency claim. |

### Verdict rules (`server/src/engine/verdict.ts`)

| Rule | Fires when | Effect |
|---|---|---|
| R1 | A payment red flag appears (gift cards, crypto, wire, prepaid, money order) | `HOLD` — "Don't pay anything." Always shown for at least 2.5 s before R5 can escalate. |
| R2 | Authority + threat + urgency | `INVESTIGATING` at minimum. |
| R3 | A secrecy demand appears | Notify every family member right away; logged as `notify_family`. |
| R4 | Papa submits `balance_checked` $0 or `verdict_scam` | Debt claim contradicted. |
| R5 | Official IRS rules evidence (`official_rules`) contradicts the identity claim **and** R1 has fired | `SCAM_CONFIRMED`, after HOLD has had its moment. |
| R6 | Papa says legitimate **and** the family confirmed via the real IRS number, and R1 never fired | `SAFE_LEGIT` — the TV only says "call 800-829-1040", never "pay". |
| — | Grandma (or any allowed role) confirms `end_call_confirmed` | `CLOSED`, alert "✅ You're safe.", claims pass, wallet refresh, frame PNG. |

Status order: `CLOSED` > R5 > R6 > R1 > `INVESTIGATING` > `LISTENING`.

**The LLM never decides money or safety outcomes.** Rules, Monid receipts and family taps decide status; the LLM only writes screen layouts and (optionally) proposes extra claims.

---

## 3. How OpenUI is used

Built on `@openuidev/react-lang` (MIT) with `zod/v4` schemas, mirrored between the browser (`web/src/openui/library.tsx`) and the server prompt builder (`server/src/ui/library.ts`).

- **One library, per-role subsets.** 20 components + 10 actions are defined once. Each generation role gets its own library via `library.extend({ components: { remove } })`:
  - **TV:** `BigMessage`, `LiveTranscript`, `RedFlagList`, `EvidenceCard`, `Receipt`, `ActionButton`, `VerdictBanner`, `StepCountdown`, `FamilyPresence` — big, calm, readable from the couch.
  - **Grandma's phone:** `BigMessage`, `ActionButton`, `VerdictBanner`, `FamilyPresence`, `StepCountdown` — one tap: "I hung up".
  - **Papa's phone:** adds `ClaimCard`, `CheckTask`, `SimulatedLookup`, `CostMeter`, `Receipt` — the claim-check desk.
  - **Rohan's phone:** `VoiceNoteButton` and one-tap "I'm safe".
  - **iPad:** the family board — `Timeline`, `ReportDraft` (pre-filled FTC + TIGTA drafts), `CostMeter`, `FrameCard`.
  - **Photo frame:** only `FrameCard` — headline, body, footer, ≤ 15 words, no buttons.
- **Prompting.** `server/src/ui/prompts/<role>.md` is the role brief (audience, tone, lengths, what not to say, the status script) and is combined with `library.prompt()` and a **redacted, live-bound case summary** (`buildCaseSummary`). The model returns an OpenUI Lang program rooted at `Screen(tone, [...])`.
- **Streaming.** `streamChat` reads the provider's SSE stream and forwards deltas over `ui:stream` to each role's room; devices render partial programs with `HearthRenderer` and a live cursor. A per-attempt timeout (`LLM_TIMEOUT_MS`, default 20 s) makes a stalled provider retry once and then fall back.
- **Live-bound components.** The model never writes facts or numbers. Components like `LiveTranscript`, `RedFlagList`, `ClaimCard`, `EvidenceCard`, `VerdictBanner`, `FamilyPresence`, `Timeline`, `ReportDraft`, `CostMeter` and `MonidTimeline` take ids (claim/evidence ids are validated against the case) and read the live case from `HearthContext` at render time. `{{name}}`, `{{papa}}`, `{{rohan}}`, `{{amount}}`, `{{lang}}` and weather placeholders are filled by code (`web/src/lib/placeholders.ts`), so the same program works for another household name or language.
- **Actions.** Buttons write `@Action` references such as `Action([@BalanceChecked(0), @VerdictScam()])`, `@EndCallConfirmed()`, `@SendVoiceNote()`, `@CheckinSafe()`, `@ApproveMonid("number_check")`. The server maps them to permission-checked socket `action` events; clients are never trusted (`server/src/hub/permissions.ts`).
- **Validation + fallbacks.** Every streamed program is validated on the server (`validateOui`): parse via `@openuidev/react-lang`'s parser, root must be `Screen`, tone must be `calm|alert|danger|safe`, only allowed components for that role, only claim/evidence ids that exist in the case, no nulls in required fields, no unsafe "you should pay" phrasing. A failed attempt is retried once with the validator's errors appended; after that the hub serves a hand-authored `.oui` fallback for that role and status (`server/src/ui/fallbacks/*.oui`, 37 files, checked by `scripts/check-fallbacks.ts`) and labels it **fallback** on the console. When no LLM is configured at all, fallbacks are used immediately.
- **Regeneration.** New cases render their first screens immediately; later changes (verdict change, rule fired, deterministic claim resolved, family action) are debounced 1.5 s per role. A stale in-flight generation for an old verdict is dropped. The console's **Regenerate** button forces all six roles.

### The same case on five surfaces

Screenshots of **one case** (`case_2026-12-20_014`, fixture Monid runs, LLM-generated screens) captured from the running app in a real browser by `npm run screens` (`server/scripts/screens.ts`) — all pages rendered with no console or page errors:

| Surface | The same case on it |
|---|---|
| TV (`/tv`) — big `HANG UP NOW` headline, live verdict reasons, countdown | ![TV: HANG UP NOW, verdict reasons](docs/screens/tv.png) |
| Grandma's phone (`/gma`) — one huge "I hung up" button, verdict, watch-alerts card | ![Grandma's phone](docs/screens/gma.png) |
| Papa's phone (`/papa`) — live listen with red flags, verdict, check tasks, claim cards | ![Papa's phone](docs/screens/papa.png) |
| Rohan's phone (`/rohan`) — "send a voice note" + "I'm safe" | ![Rohan's phone](docs/screens/rohan.png) |
| iPad board (`/ipad`) — verdict, claim-by-claim evidence, reports | ![iPad family board](docs/screens/ipad.png) |
| Photo frame PNG (1280×800, rendered by Playwright from `/frame-card`) | ![Photo frame card](docs/screens/frame.png) |
| Judge console (`/console`) — OpenUI sources per role, Monid timeline, cost meter, egress, checklist (17 s after the case) | ![Judge console](docs/screens/console.png) |

> Everything shown is a fixture-mode run (`MONID_LIVE=0`): every receipt says **fixture · not billed** on screen, and the console banner says **MONID FIXTURES · simulated, not billed**. Landing and pairing screens are in `docs/screens/landing.png` and `docs/screens/pair.png`.

---

## 4. How Monid is used

Monid is the investigator (`server/src/monid/*`). Every investigation need goes through the same engine:

1. **Runtime routing (`discover`).** The engine asks Monid's discovery endpoint which providers can do the need (e.g. "scrape or extract a URL page content: IRS tax scams consumer alerts"), caches the candidate list per need for the case, and ranks candidates by price, then p50 latency, then score — skipping outages and anything above the remaining budget.
2. **Free inspection (`inspect`).** Before spending anything it inspects the chosen provider+endpoint to get the live input schema, the current price and latency. The input is then **fitted to that schema** (`buildInputFromSchema` in `needs.ts`); if a required field cannot be filled honestly the candidate is skipped with a visible reason instead of guessing.
3. **PII redaction + egress preview.** The exact input JSON is redacted (`server/src/monid/redact.ts`: emails, phone numbers other than the caller's public number, street address, names, account-like numbers) and shown on the console as an **egress preview** before the run. Shown for every run.
4. **Budget + reservation.** Each case has a budget (`MONID_CASE_BUDGET_USD`, default $0.10) and each day a global cap (`MONID_DAILY_CAP_USD`, default $0.50). Before a run the engine reserves **price × 1.5** (`priceSafetyFactor`); after billing it settles to the actual cost and releases the rest. Live runs are blocked by the daily cap; fixture runs never touch real credit. The console shows reserved vs spent live.
5. **Run, tagged as the evidence file.** Each run carries `tag = "hearth:<caseId>"` and an idempotency key `caseId:needId:attempt`, so the dossier can be rebuilt with one Monid query (`GET /api/cases/:id/dossier` in live mode). Evidence cards carry the run id, provider, endpoint and cost.
6. **Receipts from billing, never invented.** Costs come from the run result's billing fields (`costActual`), and receipt state is explicit: `billed`, `cached-not-charged`, `timeout-may-have-charged`, or `fixture-not-billed`. In fixture mode every receipt, dossier row, ledger line, timeline step and the simulated wallet say **fixture · not billed** — on screen and in the case file.
7. **Fallback chains.** If a provider errors, times out or returns an empty (invalid) result, the engine records it (a timeout is recorded as "timeout — may have charged, never retried silently"), settles the reservation, and moves to the next candidate. If every candidate fails the need is marked skipped with the reason; the case continues without it.
8. **Webhooks (verified live).** `POST /webhooks/monid` (alias `/api/webhooks/monid`) verifies Monid's Standard Webhooks signature (HMAC-SHA256 over `webhook-id.webhook-timestamp.body` with the `whsec_` secret, 5-minute replay window, raw bytes, timing-safe compare) and rejects anything else with 401. It accepts Monid run events, matches `runId` to the case timeline and ticks the webhook step; the console receives a `console:monid` event. In fixture mode webhook steps are clearly labelled "simulated — fixture mode".
9. **Cache.** Background/utility needs (`stt`, `tts`, `scam_weather`, and non-investigation runs) may be cached in `data/monid-cache.json` keyed by provider + endpoint + redacted input. Investigation needs for a case always run (or replay fixtures) fresh. Fixture cache entries are never served in live mode.

### Needs (`server/src/monid/needs.ts`)

| Need | What it answers | Triggered by | Evidence card? |
|---|---|---|---|
| `official_rules` | IRS.gov consumer-alert page: the IRS never demands gift cards or threatens arrest by phone | Identity claim (IRS scenario) | Yes — the R5 decider |
| `real_contact` | Real IRS number 800-829-1040 and the nearest Taxpayer Assistance Center (Google Maps places) | Identity claim | Yes |
| `script_reports` | Public Reddit scam reports matching the script | Identity, payment or secrecy claims | Yes |
| `recent_alerts` | News warnings from the last 30 days | Identity, payment or secrecy claims | Yes |
| `legit_crosscheck` | Independent second-provider search: does anything confirm this is a real IRS contact? | Identity claim | Yes |
| `number_check` | Caller-number scam reports (only when a number appears in the transcript; also available as Papa's "approve Monid run") | Identity claim + a caller number | Yes |
| `stt` | Speech-to-text of the captured call audio as the evidence transcript | Verdict decisive / end of call | Utility run (dossier + timeline) |
| `tts` | Text-to-speech voice assets (cached) | Scam voice, TV lines | Utility run |
| `scam_weather` | Weekly watcher: new phone scams targeting seniors | Scheduled / console / `/ipad` | Utility run + frame card |

The **claim → need** mapping is in `needsForCase`: `irs`/identity cases run `official_rules`, `real_contact`, `script_reports`, `recent_alerts`, `legit_crosscheck` (+ `number_check` when a number is spoken); the grandson scenario runs `script_reports`, `recent_alerts`, `legit_crosscheck`; generic calls run `legit_crosscheck`, `recent_alerts`.

### Speech: STT and TTS

- **Scam voice (TTS):** `npm run demo:voice` generates the simulated scam caller's audio once (`data/audio/scam-irs.wav` in fixture mode via the local machine voice, or Monid TTS when live). `/scammer` plays it for the listener laptop; the page labels the engine ("local machine voice (fixture)" vs "Monid TTS").
- **TV lines (TTS):** the hub speaks "Don't pay anything, Martha…", "Martha, hang up now…", "Call the IRS yourself at 800-829-1040" through `ensureLine`, cached; emitted as `audio:play` to the TV.
- **Speech-to-text:** the listener page records chunks and uploads them to `/api/audio/chunk`; every third chunk (and on a decisive verdict / end of call) the hub sends the latest chunk to the `stt` need via Monid. In fixture mode the synthetic STT replay runs **only** when the spoken words actually match the demo script (≥ 2 keywords) and is labelled "fixture replay"; unrelated speech is left as the Web Speech transcript.

### Scam Weather (the scheduled background watcher)

`server/src/scheduler/scamWeather.ts` runs the `scam_weather` need, turns the result into a short card (headline, body, footer, numbered sources) and a `FrameCard` OpenUI screen, stores it in `data/scam-weather.json`, renders the photo-frame PNG, and pushes it to every device (`scamweather` socket event). The scheduler ticks every 30 minutes and **only auto-runs in live mode**; in fixture mode it is triggered on demand from `/ipad` or the console ("Scam Weather"), and the card is labelled fixture.

### Real Monid runs

The app defaults to fixture mode (`MONID_LIVE=0`). During development on 2026-12-20, a live-mode smoke test and a brief live-mode E2E attempt (stopped as soon as it was noticed) made a small number of **live** calls. They are listed below exactly as recorded in the local ledgers (`data/monid-ledger.json` and the preserved `data_live_ci_sim_2026-12-20/monid-ledger.json`) — **15 entries, $0.01320 billed in total**, every one `fixture: false`. The 87-check E2E pass, screenshots and console captures referenced in this README are all from fixture-mode runs.

| Date | Case | Need | Provider / endpoint | Run id | Cost (billed) |
|---|---|---|---|---|---|
| 2026-12-20 | case_2026-12-20_017 | official_rules | dataforseo /onpage/content-parsing | `01MAAA3DRC9KFYQBV77M5FWWP2` | $0.00015 |
| 2026-12-20 | case_2026-12-20_017 | real_contact | mapsdataai /categories | `01MAAA3MNMHXJHXVJFBDZ7TGZE` | $0.00000 |
| 2026-12-20 | case_2026-12-20_017 | real_contact | crawl4ai /google/maps-places | `01MAAA3QYKG2DC3S27DQJYEB8Z` | $0.00013 |
| 2026-12-20 | case_2026-12-20_017 | script_reports | sft /free/reddit/search | `01MAAA3XF9ZPKS3WCQ1Q7X2KVZ` | $0.00000 |
| 2026-12-20 | case_2026-12-20_017 | tts | fishaudio /voices | `01MAAA48H62BQV00RCCH2AE5R7` | $0.00000 |
| 2026-12-20 | case_2026-12-20_019 | official_rules | context.dev /web/scrape/markdown | `01MAAA9QNH274C45XY0FSJJZDA` | $0.00200 |
| 2026-12-20 | case_2026-12-20_019 | real_contact | crawl4ai /google/maps-places | `01MAAA9WJ0N8CZSGG149TK50Y1` | $0.00013 |
| 2026-12-20 | case_2026-12-20_019 | script_reports | litescrape /reddit/search | `01MAAAA117F1G2K2DCZDHXXJ87` | $0.00015 |
| 2026-12-20 | case_2026-12-20_019 | recent_alerts | crawl4ai /google/news | `01MAAAACXRQW78AVYF8EHQD6RW` | $0.00012 |
| 2026-12-20 | case_2026-12-20_019 | legit_crosscheck | tavily /search | `01MAAAANQVCRQ4CHR1CRVXH75E` | $0.00800 |
| 2026-12-20 | scam_weather | scam_weather | crawl4ai /google/news | `01MAAAAXTWPK71JAWBP645KSYC` | $0.00012 |
| 2026-12-20 | case_2026-12-20_021 | official_rules | context.dev /web/scrape/markdown | `01MAAABJG6J81RE8NWH3SF9CYX` | $0.00200 |
| 2026-12-20 | case_2026-12-20_021 | real_contact | crawl4ai /google/maps-places | `01MAAABQRNHQ0VD9PS27JJYW67` | $0.00013 |
| 2026-12-20 | case_2026-12-20_021 | script_reports | litescrape /reddit/search | `01MAAABVJVEEJJZJYNK2DKGG2H` | $0.00015 |
| 2026-12-20 | case_2026-12-20_021 | recent_alerts | crawl4ai /google/news | `01MAAAC939H7AJA81BC9C5JWRF` | $0.00012 |
| 2026-12-20 | case_2026-12-20_020 | official_rules | context.dev /web/scrape/markdown | `01MAAAWWW7AA4NBSVX0AAVF4K5` | $0.00200 |
| 2026-12-20 | case_2026-12-20_020 | real_contact | crawl4ai /google/maps-places | `01MAAAX0FYJBCYQHYQJVJGKYR8` | $0.00013 |
| 2026-12-20 | case_2026-12-20_020 | script_reports | litescrape /reddit/search | `01MAAAX4AWWJS5ZBCZQR6RSM28` | $0.00015 |
| 2026-12-20 | case_2026-12-20_020 | recent_alerts | crawl4ai /google/news | `01MAAAXE98DRZH209M3C79228A` | $0.00012 |
| 2026-12-20 | case_2026-12-20_020 | legit_crosscheck | parallel /search | `01MAAAXPCNG0PTVVQR07ERBXDJ` | $0.00100 |
| 2026-12-20 | demo_voice | tts | elevenlabs /text-to-speech | `01MAAAZ5SS246B86F7Q42YWCVA` | $0.00772 |
| 2026-12-20 | case_2026-12-20_022 | official_rules | context.dev /web/scrape/markdown | `01MAAB043145H4KD3T5TBPVYSD` | $0.00200 |
| 2026-12-20 | case_2026-12-20_022 | real_contact | crawl4ai /google/maps-places | `01MAAB07FTKJ3F3T2BSXPZSHYJ` | $0.00013 |
| 2026-12-20 | case_2026-12-20_022 | script_reports | litescrape /reddit/search | `01MAAB0AZ16QFK301ZKXRZZVFH` | $0.00015 |
| 2026-12-20 | case_2026-12-20_022 | recent_alerts | crawl4ai /google/news | `01MAAB0S09T8NN9B2E43QPYWGH` | $0.00012 |
| 2026-12-20 | case_2026-12-20_022 | legit_crosscheck | parallel /search | `01MAAB0YAFSGY47ETQN93CW70C` | $0.00100 |
| 2026-12-20 | case_2026-12-20_022 | number_check | search1api /search | `01MAAB151J14J0NSD7MS09WPAV` | $0.00100 |
| 2026-12-20 | scam_weather | scam_weather | crawl4ai /google/news | `01MAAB1BBC07T38XFXFKGF1Q04` | $0.00012 |
| **Total** | | | | **28 live calls** | **$0.02884** |

> Full live case `case_2026-12-20_022` produced all **6 evidence cards** for **$0.00440** (plus **$0.00772** for the cached ElevenLabs scam-voice MP3 and **$0.00012** for live Scam Weather). In fixture mode (`MONID_LIVE=0`) every console line says `fixture: true`, `fixture-not-billed`, `$0.00`.

---

## 5. Honesty: what is real, what is simulated

Every simulated thing is labelled on screen, in the receipts and in the case file.

- **The scam voice is AI-generated.** The caller audio that `/scammer` plays for the listener laptop is synthetic speech (the local machine voice in fixture mode — or a quiet placeholder tone on machines without a local speech engine, such as CI/Linux — labelled "local machine voice (fixture)", or Monid TTS when live). It is not a recording of a real scammer.
- **The IRS balance lookup is simulated.** Papa's "Check IRS balance" task returns `$0` and the screen renders it as a `SimulatedLookup` component with a visible "simulated" marker. Hearth never logs in to the real IRS; no real taxpayer data is touched, and the lookup is explicitly a demo of the check Papa can do (with his own credentials at irs.gov) in real life. Monid evidence is real web research when `MONID_LIVE=1`, and synthetic fixtures (labelled "fixture · not billed") when `MONID_LIVE=0`.
- **Call audio is captured by speakerphone.** Hearth listens on the phone's loudspeaker with the family's consent. There is no carrier integration, no call-forwarding tap and no interception; the listener page captures the speaker output (Web Speech API captions on localhost/HTTPS, plus Monid STT on uploaded audio chunks).
- **The photo frame updates through the Uhale cloud.** In this build the frame PNG is produced by Playwright and can be downloaded from `/frame-export`. Uploading to a real Uhale frame needs the family's own signed-in Uhale session (`UHALE_UPLOAD_URL` + `npm run uhale:login -w server`); that upload path is written but has **not** been exercised against a real Uhale account in this environment. Without it, the fallback is manual: download the PNG from `/frame-export` and share it to the frame from the Uhale phone app.
- **Live Monid calls were limited to brief tests.** `MONID_LIVE=0` for the default build, the screenshots and the 87-check E2E pass. On 2026-12-20 a live-mode smoke test and a brief live-mode E2E attempt (stopped once noticed) made 15 billed calls totalling **$0.01320**, listed row by row in §4; no other paid calls were made. The Monid client, discovery, inspection, budget, reservation and live-run code paths are implemented. On 2026-12-21 the live webhook receiver was exercised end to end through the public tunnel: a forged request got 401 and 6/6 real Monid `run.completed` deliveries verified and matched their runs. Real push delivery to a phone and the Uhale upload still need the physical devices.
- **Web push** was tested only as server-side subscription storage/VAPID generation in this environment; delivering a push to a real watch or phone needs HTTPS (`PUBLIC_URL`) and a real push subscription.
- **Demo script text** lives in `server/src/engine/rules.ts` and `server/src/audio/tts.ts`; captions typed in `/scammer` are a scripted demo, not transcribed from a real scam call.
- **No carrier, bank, police or IRS system is contacted.** Hearth does not call, text or block anyone; no Monid SMS/calls are placed.

### Roadmap (not built)

- Per-household metering with Monid's `X-Monid-Tenant` header (if the account allows it).
- A disputes/correction flow for a wrongly flagged legitimate call (today `SAFE_LEGIT` and `confirm_real_irs` cover the benign case; there is no appeal workflow).
- SMS notifications outside India / any SMS at all (Hearth uses in-browser alerts, TV audio and Web Push only).
- Real-time carrier call screening or auto-hangup (out of scope).
- A hosted multi-tenant deployment: today one hub serves one household (`HOUSEHOLD_*` env vars).

---

## 6. Prior art and positioning

Hearth does **not** claim to be first at family-involved scam protection. Projects that already pull family in include **Family Shield** (claim-by-claim verification between the person called and a trusted contact), **Truecaller Family Protection**, **KinCheck**, **Guardian**, **Mabel**, **ScamShield**, **MIRAGE-SHIELD** and **Check With Us**. TV warnings, whispered warnings, multi-agent investigation and evidence trails also exist elsewhere. Hearth builds on that line of work and credits it.

What is different here:

1. **One incident → a different interactive OpenUI screen per device and per person.** Not a single alert mirrored everywhere: the TV gets the big verdict and the family's voice note, Grandma's phone gets one giant "I hung up" button, Papa's phone gets the claim-check desk, Rohan's phone gets "record a voice note / I'm safe", the iPad gets the timeline and report drafts, the photo frame gets a 15-word card.
2. **Each claim in the call is routed to the verifier that can actually answer it** — an outside investigation (Monid), a specific family member whose device can settle it, or a deterministic rule. Routing is code, not the LLM.
3. **The LLM writes layout, never facts or verdicts.** Verdicts come from deterministic rules, billing-backed receipts and family taps; live-bound components keep every number and status code-owned.
4. **Receipts and budget are first-class.** Every investigation need goes discover → inspect → redact → reserve → run → reconcile; every receipt has an explicit state, and every run is tagged `hearth:<caseId>`.

---

## 7. Setup

Prerequisites: **Node 24+** and npm. Playwright's Chromium is installed once for the frame PNG.

```bash
cd hearth
npm install
npx playwright install chromium      # only needed for the photo-frame PNG
cp .env.example .env                 # fill in optional values; defaults work in fixture mode
npm run build                        # builds web/ into web/dist (served by the hub)
npm run demo:voice                   # optional: pre-generate the synthetic scam voice + TV lines
npm start                            # http://localhost:8787  (one URL serves API, sockets and web)
```

`.env` and `data/` are gitignored. Key variables (see `.env.example` for all):

| Variable | Meaning |
|---|---|
| `PORT` | Hub port (default `8787`). |
| `PUBLIC_URL` | Public HTTPS base, e.g. the `https://<name>.trycloudflare.com` printed by cloudflared. Empty = localhost only. Needed for phone mic capture, watch push, Papa on 4G and Monid webhooks. |
| `MONID_API_KEY` / `MONID_LIVE` | Monid key and live switch. `0` (default) replays synthetic fixtures and bills nothing. |
| `MONID_CASE_BUDGET_USD` / `MONID_DAILY_CAP_USD` | Per-case and per-day limits (defaults `$0.10` / `$0.50`). |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | Any OpenAI-compatible streaming chat endpoint (e.g. Nebius Token Factory). Empty = hand-authored `.oui` fallbacks for every screen. |
| `HOUSEHOLD_*` | Names, city, address, phones used to fill placeholders and redaction. |

### Tunnel

```powershell
# in a second terminal, while `npm start` runs
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://localhost:8787
```

Copy the printed `https://…trycloudflare.com` into `PUBLIC_URL` in `.env`, restart the hub, and set the same base when registering the Monid webhook (`PUBLIC_URL/webhooks/monid`, signing secret shown once by the Monid dashboard → `MONID_WEBHOOK_SECRET`).

### Pairing the devices

1. Open **`/pair`** on the laptop (or scan its QR codes): one QR per role — TV, Grandma's phone, Papa's phone, Rohan's phone, iPad, Photo frame — each with its own token, plus the console.
2. Open `/tv` on the TV browser, `/gma`, `/papa`, `/rohan`, `/ipad` on each phone/tablet (they can use the LAN URL `http://<laptop-ip>:8787/...?t=<token>`), `/console` on the laptop, `/listen` on the laptop that hears the phone, and `/frame-card` (rendered by the hub itself for the PNG).
3. The console shows a live checklist (push, tunnel, webhook, wallet, LLM, Monid) so you can see what is configured.

### Demo steps (≈ 1 minute)

1. **Console → Reset** (`demo:reset`) clears previous cases and puts all devices to idle.
2. On **`/scammer`** press **Play** (or speak each line yourself); on **`/listen`** press **Start listening** (or open `/scammer` on the listener laptop so Web Speech captions flow). Phone the listener or play the audio through the loudspeaker.
3. Line 1: *"This is Officer Daniel Brooks with the IRS."* → status `INVESTIGATING`, identity claim routed to Monid.
4. Line 2: *"You owe $4,800 in back taxes."* → `claim-debt` routed to **Papa's phone** (`…checking amount`).
5. Line 3: *"If you don't pay today with Target gift cards, police will arrest you within the hour."* → payment red flag → **R1 → HOLD** — TV shows "Pause. Don't pay anything.", phones buzz, TV speaks the warning line. Papa gets his CheckTask.
6. Line 4: *"Do not discuss this with anyone."* → secrecy red flag → R3 → everyone notified.
7. Monid evidence arrives (fixture replay in demo mode): official IRS rules contradict the caller → **R5 → SCAM_CONFIRMED** after the HOLD moment. The TV shows "Hang up now"; the console timeline shows discover → inspect → run with receipts.
8. On **Papa's phone**: tap "Check IRS balance" (`$0`, labelled simulated) → "This is a scam". The debt claim is contradicted and the case takes his reasons.
9. On **Rohan's phone**: hold to record "Grandma, hang up — it's a scam! We're coming over." → it plays out loud on the TV with the caption, then "I'm safe". The iPad shows the timeline and pre-filled FTC + TIGTA report drafts.
10. On **Grandma's phone** (or TV): tap **"I hung up"** → `CLOSED`, alert "✅ You're safe.", the photo-frame PNG renders, and the TV shows the calm "You're safe" card.
11. Optional: **Regenerate** on the console re-renders all six roles; **Scam Weather** produces the weekly card and pushes it to the frame.

Other commands:

```bash
npm run typecheck          # server + web
npm run test:e2e           # full socket-level E2E against a running hub (fixture mode; 87 checks)
npm run demo:reset         # CLI reset (same as the console button)
npm run demo:voice         # (re)generate the scam-voice + TV line audio
npm run screens            # drive one full case and refresh docs/screens/*.png (hub must be running)
npx tsx server/src/cli.ts weather   # run Scam Weather once from the CLI
npx tsx server/scripts/check-fallbacks.ts   # validate the 37 fallback .oui files
npm run uhale:login -w server       # optional: open a browser, sign in to Uhale by hand, save the session for uploads
```

---

## 8. Credits

- **OpenUI** (`@openuidev/react-lang`, MIT) — the generative UI language, parser, renderer and prompt builder.
- **Monid** by Thesys — the investigation/speech infrastructure, and the **burn-the-chat-cookbook** Monid client (`thesysdev/burn-the-chat-cookbook/monid/reddit-times/src/monid.ts`), which the plain-`fetch` client in `server/src/monid/client.ts` is based on.
- **Playwright** (Apache-2.0) — the photo-frame PNG rendering and browser-side verification.
- **Express**, **Socket.io**, **zod**, **web-push**, **Vite**, **React**, **qrcode** — the rest of the stack.
- LLM screen generation and claim extraction use an OpenAI-compatible chat endpoint configured via `LLM_BASE_URL` / `LLM_MODEL` (Nebius Token Factory during the build).

## 9. Team

Solo build by **vivekyarra**. Everything in this repository was written for this project; third-party work is credited above.

