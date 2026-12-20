# Hearty

**Hearth** — one scam call. Every screen in the house answers together.

[![CI](https://github.com/vivekyarra/Hearty/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vivekyarra/Hearty/actions/workflows/ci.yml)

Hearth turns the devices a family already owns into one coordinated, AI-generated interface for a single household emergency: the TV, Grandma's phone, Papa's phone, Rohan's phone, the iPad, a photo frame and a judge console each get a different interactive screen, while Monid gathers independent evidence and family members settle the claims only they can check.

![Hearth TV screen: HANG UP NOW](hearth/docs/screens/tv.png)

- **Full documentation:** [`hearth/README.md`](hearth/README.md) — problem, architecture, OpenUI screens, Monid usage, honesty notes, setup and demo script.
- **Status and verification:** [`hearth/STATUS.md`](hearth/STATUS.md)
- **Screenshots of one live case:** [`hearth/docs/screens/`](hearth/docs/screens/)
- **Quick start:**
  ```bash
  cd hearth
  npm install
  npx playwright install chromium
  npm run build
  npm start        # http://localhost:8787
  ```
- **Tests:** `cd hearth && npm run test:e2e` against a running hub (fixture mode by default, 87 checks).

Fixture mode (`MONID_LIVE=0`) is the default and bills nothing; anything simulated is labelled on screen. CI runs in fixture mode with no secrets.
