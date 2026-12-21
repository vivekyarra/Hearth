# 🔥 Hearth

### Scams win when you're alone. Hearth makes sure you never are.

[![CI](https://github.com/vivekyarra/Hearth/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vivekyarra/Hearth/actions/workflows/ci.yml)
![OpenUI](https://img.shields.io/badge/UI-OpenUI-ff6b35)
![Monid](https://img.shields.io/badge/Investigation-Monid-6c5ce7)
![Node 24](https://img.shields.io/badge/Node-24-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)

**Hearth turns every screen a family already owns into one live defence against a scam call.** When a fake "IRS officer" calls Grandma, the TV turns red, every phone in the family lights up, each person gets the one job only they can do, and Monid checks every claim the caller makes, within seconds.

### ▶ [Watch the 2-minute demo](https://youtu.be/UKLw2eMx1jc)

Filmed live on a real TV, three phones, an iPad and a Wi-Fi photo frame.

<p align="center">
  <img src="hearth/docs/media/screen-tv-hang-up.jpg" width="100%" alt="The TV during the call: HANG UP NOW">
</p>

---

## 💡 Inspiration

Phone scams against older adults don't win because they're clever. They win because they cut the victim off from the people who would recognise the lie. Every script runs on **urgency, isolation and secrecy**: *"Pay today. Police will arrest you within the hour. Do not discuss this with anyone."*

- In the **United States**, people over 60 reported **$7.75 billion** in losses in 2025, up **59%** year over year (FBI Internet Crime Complaint Center).
- In **India**, "digital arrest" scams alone cost **₹1,935 crore** in 2024 across about 1.23 lakh reported cases (I4C, Ministry of Home Affairs).

The son who knows the tax balance is $0 and the grandson who can say "Grandma, hang up" are usually not in the room. Hearth puts them there, on every screen the house already has, while the call is still happening.

## 🏠 What it does

One scam call becomes **one live case**, and every device renders its own interactive screen for it:

| Device | Who | What they see and do |
|---|---|---|
| 📺 **TV** | The whole room | A giant **HANG UP NOW** with the live verdict, the reasons and a countdown. It plays the family's voice notes out loud. |
| 📱 **Grandma's phone** | The person on the call | One huge button: **"I hung up."** |
| 📱 **Papa's phone** | The son | The claim-check desk: verify the debt claim, mark it as a scam, call Mom. |
| 📱 **Rohan's phone** | The grandson | Tap to record a voice note that plays on Grandma's TV seconds later. |
| 🖼️ **Photo frame** | Grandma, wherever she is | A short warning card, so she sees it even away from the TV. |
| 📋 **iPad** | The family board | The timeline, the evidence per claim, and pre-filled FTC and TIGTA reports. |
| 🧑‍⚖️ **Console** | Judges and builders | The OpenUI program behind every screen, the Monid timeline, receipts and budget. |

<p align="center">
  <img src="hearth/docs/media/screen-grandma.jpg" width="24%" alt="Grandma's phone: one button, I hung up">
  <img src="hearth/docs/media/screen-papa-check.jpg" width="24%" alt="Papa's phone: check the debt claim">
  <img src="hearth/docs/media/screen-rohan.jpg" width="24%" alt="Rohan's phone: record a voice note for Grandma">
  <img src="hearth/docs/media/screen-grandma-safe.jpg" width="24%" alt="Grandma's phone after she hangs up: You're safe">
  <br>
  <sub>Grandma · Papa · Rohan · Grandma after she hangs up</sub>
</p>

**The flow in the demo:**
1. 📞 The "IRS officer" says Grandma owes **$4,800** and must pay in **Target gift cards** today.
2. 🚨 Within seconds Hearth spots the payment, threat and secrecy red flags. The TV says *"Pause. Don't pay anything."*
3. 🔍 **Monid** pulls official IRS guidance, the real IRS contact details, matching scam reports and recent alerts. The identity claim is contradicted, so the verdict becomes **SCAM CONFIRMED**.
4. 👨‍👩‍👦 Papa checks the balance (**$0**) and marks it as a scam. Rohan's voice note, *"Grandma, it's a scam call. Please don't answer it,"* plays on the TV.
5. ✅ Grandma taps **"I hung up."** Every screen in the house turns green: **"You're safe. You did the right thing."**

---

## 🧩 How Hearth uses OpenUI

Every family screen is **generated live by an LLM in OpenUI Lang** and rendered with `@openuidev/react-lang`. There are no hand-built pages per device: one component library, one live case, a different screen for each person.

<p align="center">
  <img src="hearth/docs/media/openui-lang.jpg" width="40%" alt="OpenUI Lang generated live for Grandma's phone">
  <img src="hearth/docs/media/screen-ipad.jpg" width="58%" alt="iPad family board: every claim and its evidence">
  <br>
  <img src="hearth/docs/media/screen-tv-safe.jpg" width="58%" alt="The TV after Grandma hangs up: You're safe">
  <img src="hearth/docs/media/screen-frame.jpg" width="40%" alt="The photo frame card">
</p>

- **One library, per-role subsets.** 20 components and 10 actions are defined once (`web/src/openui/library.tsx`, mirrored for prompting in `server/src/ui/library.ts`). Each role gets only the components that suit it: the TV gets `BigMessage`, `VerdictBanner`, `StepCountdown`, `EvidenceCard`; Grandma gets `ActionButton`; Papa gets `ClaimCard`, `CheckTask`, `CostMeter`; Rohan gets `VoiceNoteButton`; the frame gets only `FrameCard`.
- **Role briefs.** `server/src/ui/prompts/<role>.md` describes each audience: big and calm for the couch, one tap for Grandma, a checklist for Papa.
- **Streamed to every device.** Programs stream token by token over Socket.io and render as they arrive, so a screen starts appearing in under a second.
- **Live-bound, safe by design.** The model writes layout, never facts. Components read verdicts, evidence, costs and names from the live case at render time, and buttons emit typed actions (`@EndCallConfirmed()`, `@VerdictScam()`, `@SendVoiceNote()`) that the hub permission-checks.
- **Validated before display.** Each program is parsed and checked: root must be `Screen`, only the role's components, only real claim and evidence ids, and no "you should pay" wording. A failed attempt is retried with the validator's errors, and 37 hand-written `.oui` screens back up every role and status.
- **Re-generated on every change.** When the verdict moves (LISTENING → HOLD → SCAM CONFIRMED → CLOSED), each role's screen is rebuilt from the same case.

## 🔍 How Hearth uses Monid

Monid is Hearth's investigator. **No tool is hard-coded:** for every claim the caller makes, Hearth asks Monid at runtime which provider can check it, inspects the price and input schema, runs it under a budget, and turns the result into an evidence card with a receipt.

<p align="center">
  <img src="hearth/docs/media/monid-timeline.jpg" width="49%" alt="Monid timeline: discover, inspect, run, webhook">
  <img src="hearth/docs/media/monid-receipts.jpg" width="49%" alt="Tagged Monid runs with billed receipts">
  <img src="hearth/docs/media/monid-cost.jpg" width="49%" alt="Cost meter and Monid wallet">
  <img src="hearth/docs/media/monid-webhooks.jpg" width="49%" alt="Verified Monid webhook deliveries">
</p>

**For every claim: discover → inspect → redact → reserve → run → receipt → webhook**

1. **Discover.** Monid's discovery returns candidate providers for the need (for example "scrape webpage to markdown" for the official IRS rules). Hearth ranks them by price, then latency.
2. **Inspect.** Before spending anything, Hearth reads the live input schema and price and fits its input to that schema.
3. **Redact and preview.** Names, phone numbers, addresses and account numbers are removed, and the exact outgoing request is shown on the console.
4. **Reserve and run.** Each case has a budget ($0.10 per case, $0.50 per day). Hearth reserves price × 1.5, runs, then settles to the billed cost. Every run is tagged `hearth:<caseId>`, so the whole evidence file can be rebuilt with one query.
5. **Receipts and webhooks.** Costs come from Monid's billing fields. Run completions arrive as **Standard Webhooks**, verified with an HMAC-SHA256 signature check and matched back to the case timeline.

**The case in the demo video, five Monid runs for $0.0034 in total:**

| Claim checked | Provider · endpoint | Monid run id | Billed |
|---|---|---|---|
| Does the IRS demand gift cards by phone? | context.dev · `/web/scrape/markdown` | `01MAB9RGNPN3KY550JHJGX32TV` | $0.00200 |
| What is the real IRS contact? | crawl4ai · `/google/maps-places` | `01MAB9RQWKHZH7EJ0Q3ED8PMA2` | $0.00013 |
| Have others reported this script? | litescrape · `/reddit/search` | `01MAB9RWXFBZAQVPTBRRZ5FJA5` | $0.00015 |
| Any recent alerts about it? | crawl4ai · `/google/news` | `01MAB9S5F6KGBN39QXVQE9BD5D` | $0.00012 |
| Independent second-source cross-check | parallel · `/search` | `01MAB9SCXBY1MFJ2CPBXB2FBWQ` | $0.00100 |

Across the build Hearth made **80 live Monid runs for $0.059 in total**, and every run has a receipt in the case ledger.

**Monid needs** (`server/src/monid/needs.ts`): `official_rules`, `real_contact`, `script_reports`, `recent_alerts`, `legit_crosscheck`, `number_check` (when a caller number is spoken), `stt`, `tts` and `scam_weather`, a scheduled watcher that turns this week's new scams into a card for the photo frame.

---

## ⚙️ How we built it

```
 Phone on speaker ──▶ Listener (laptop mic, live captions)
                              │
                              ▼
 ┌──────────────────────── Hearth hub · Node 24 · one URL ─────────────────────────┐
 │  red-flag rules + claim extractor ──▶ verdict rules R1–R6 (code owns status)    │
 │            │                                   │                                │
 │            ▼                                   ▼                                │
 │  Monid engine                         OpenUI generator                          │
 │  discover → inspect → run             LLM → OpenUI Lang → validate → stream     │
 │  receipts · budget · webhooks         one screen per role                       │
 └────────────┬──────────────────────────────────┬─────────────────────────────────┘
              ▼                                  ▼  Socket.io
          Monid API              TV · Grandma · Papa · Rohan · iPad · Frame · Console
```

- **Code decides safety, the LLM designs screens.** Verdicts come from deterministic rules, Monid evidence and family taps, never from the model:

  | Rule | When | Result |
  |---|---|---|
  | R1 | Gift cards, crypto, wire or prepaid payment demanded | **HOLD**: "Don't pay anything." |
  | R2 | Authority + threat + urgency | **INVESTIGATING** |
  | R3 | "Don't tell anyone" | The whole family is notified at once |
  | R4 | Papa finds the balance is $0 | The debt claim is contradicted |
  | R5 | Official rules contradict the caller's identity + R1 | **SCAM CONFIRMED** |
  | R6 | The family confirms a real agency through its official number | **SAFE**, with the official number only |

- **Each claim goes to the verifier who can answer it:** identity → Monid, the debt → Papa's phone, payment and secrecy → deterministic rules, "your grandson is in trouble" → Rohan.
- **Pairing by QR:** each device scans its own code, joins its role's room and stays in sync over Socket.io.
- **Runs on old hardware:** the board works on an iPad mini 2 (iOS 12) through a legacy build with polyfills.
- **Tested end to end:** an 87-check socket-level E2E suite and validation of all 37 fallback screens run on every push in CI.

**Tech stack:** OpenUI (`@openuidev/react-lang`) · Monid · TypeScript · Node 24 · Express · Socket.io · React · Vite · zod · Playwright (photo-frame rendering) · Web Push · DeepSeek-V4.1-Flash via Nebius (OpenAI-compatible streaming)

## 🚀 Run it

Requires **Node 24+**.

```bash
cd hearth
npm install
npx playwright install chromium   # renders the photo-frame card
cp .env.example .env              # add MONID_API_KEY + an LLM endpoint for live mode
npm run build
npm start                         # http://localhost:8787
```

1. Open **`/pair`** on the laptop and scan one QR code per device (TV, Grandma, Papa, Rohan, iPad, frame).
2. Open **`/listen`** on the laptop next to Grandma's phone on speaker, and **`/console`** to watch OpenUI and Monid work.
3. Play the scam call. Hearth takes it from there.

| Variable | Purpose |
|---|---|
| `MONID_API_KEY`, `MONID_LIVE=1` | Live Monid investigation. With `MONID_LIVE=0` (the default) Hearth replays bundled fixtures and spends nothing, which is how CI runs. |
| `MONID_WEBHOOK_SECRET` | Verifies Monid webhook signatures at `PUBLIC_URL/webhooks/monid`. |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Any OpenAI-compatible streaming endpoint for OpenUI generation. |
| `PUBLIC_URL` | Public HTTPS URL (for example a Cloudflare tunnel) for phones on mobile data and for webhooks. |
| `HOUSEHOLD_*` | Family names and details used to fill screens and to redact outgoing requests. |

```bash
npm run typecheck      # server + web
npm run test:e2e       # 87-check end-to-end suite against a running hub
```

### Project structure

```
hearth/
├── server/            Node hub: Express + Socket.io
│   └── src/
│       ├── engine/    red-flag rules, claim routing, verdict rules R1–R6
│       ├── monid/     Monid client, needs, budget, receipts, webhooks
│       ├── ui/        OpenUI library, role prompts, validator, 37 fallback screens
│       ├── audio/     speech-to-text and voice lines
│       ├── frame/     photo-frame card rendering
│       └── tests/     87-check end-to-end suite
├── web/               React + Vite client, one app for every device
│   └── src/
│       ├── openui/    OpenUI components and renderer
│       └── pages/     tv, gma, papa, rohan, ipad, console, listen, pair
└── docs/media/        stills from the demo
```

## 🧗 Challenges we ran into

- **Making an LLM safe in an emergency.** We split responsibilities cleanly: deterministic rules own every verdict and every number, and the model only designs the screen. A validator plus 37 fallback screens mean a screen is always ready in time.
- **Seven devices, one moment.** Status changes are broadcast instantly while screen regeneration is debounced per role, so every device flips together without flooding the LLM.
- **Hearing the call in a real living room.** The listener runs from the phone's speaker with echo cancellation and live captions, so Hearth reacts to the words as they're spoken.
- **A 2013 iPad.** We added a legacy build with targeted polyfills so the family board runs on iOS 12.

## 📚 What we learned

- Generative UI shines when every person needs a *different* interface for the *same* moment. That's exactly what OpenUI made easy.
- Runtime tool discovery with Monid turns "which API do I call?" into a per-claim decision made with live prices, schemas and receipts.
- The strongest anti-scam feature is the family itself. Software just has to bring them into the room in time.

## 🏆 What we're proud of

- **A real house, filmed live:** a TV, three phones, an iPad and a Wi-Fi photo frame, all driven by one case.
- **Generative UI with a job:** OpenUI isn't decoration here. It decides what each person in the family sees and can do, in the moment it matters.
- **Monid as a real investigator:** runtime tool discovery, billed receipts, a budget and verified webhooks. A whole rescue costs a third of a cent.
- **Safety stays in code:** the LLM never decides a verdict or handles money.

## 🔭 What's next

- Native carrier and smart-speaker listening, so no laptop is needed in the room.
- More scam playbooks: bank fraud desks, "grandchild in jail" and courier scams, in more languages.
- Hosted households with per-family Monid metering.
- Partnerships with senior-care services and banks to reach families at scale.

## 🙌 Built with

[OpenUI](https://www.npmjs.com/package/@openuidev/react-lang) · [Monid](https://monid.ai) · the [burn-the-chat-cookbook](https://github.com/thesysdev/burn-the-chat-cookbook) Monid client · Playwright · Express · Socket.io · React · Vite

Built solo by **[vivekyarra](https://github.com/vivekyarra)** for the **Burn The Chat OpenUI Buildathon** · Wildcard · Best Use of Monid
