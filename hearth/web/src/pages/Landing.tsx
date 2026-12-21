import { useEffect, useState } from "react";
import { Brand, ModePill } from "../components/Common";

interface Health {
  ok: boolean;
  version: string;
  monidMode: string;
  monidLive: boolean;
  llmConfigured: boolean;
  caseId: string | null;
  status: string | null;
  publicUrl: string | null;
}

const SURFACES: { href: string; icon: string; title: string; who: string; text: string; tone: string }[] = [
  { href: "/tv", icon: "📺", title: "The TV", who: "Living room · 1920×1080", text: "D-pad friendly. Calm while Hearth listens, amber on HOLD, red HANG UP NOW on a confirmed scam.", tone: "tv" },
  { href: "/gma", icon: "🧓", title: "Grandma's phone", who: "Phone 1 · Martha", text: "One huge orange button to ask for help. A huge red “Hang up now” when it's confirmed.", tone: "gma" },
  { href: "/papa", icon: "👨", title: "Papa's phone", who: "Phone 3 · David", text: "The caller's claims, a simulated IRS balance check, evidence with receipts, and the real IRS number.", tone: "papa" },
  { href: "/rohan", icon: "🎙️", title: "Rohan's phone", who: "Phone 4 · Rohan", text: "“Grandma is on a scam call right now.” Hold to record a voice note — it plays out loud on her TV.", tone: "rohan" },
  { href: "/ipad", icon: "📋", title: "The family iPad", who: "Kitchen table", text: "The family board: timeline, claims, presence, and pre-filled FTC and TIGTA report drafts.", tone: "ipad" },
  { href: "/frame-card", icon: "🖼️", title: "The photo frame", who: "Hallway · 1280×800", text: "A living-room photo frame that shows a calm verdict card, or this week's Scam Weather.", tone: "frame" },
];

export function Landing() {
  const [health, setHealth] = useState<Health | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((h: Health) => setHealth(h))
      .catch((e: Error) => setErr(e.message));
  }, []);

  return (
    <div className="landing">
      <header className="landing-nav">
        <Brand />
        <nav>
          <a href="/console" className="btn btn-primary btn-sm">
            Judge console
          </a>
          <a href="/pair" className="btn btn-ghost btn-sm">
            Pair devices
          </a>
        </nav>
      </header>

      <main className="landing-main">
        <section className="landing-hero">
          <div className="landing-kicker">Scam call, intercepted by the whole family.</div>
          <h1>
            One live scam call.
            <br />
            <span>Every screen in the house knows what to do.</span>
          </h1>
          <p className="landing-lede">
            Hearth listens on speakerphone with the family's consent. It splits what the caller says into <strong>claims</strong>, sends each
            claim to whoever can actually check it — family, deterministic safety rules, or <strong>Monid</strong> tools that cite receipts — and
            then an AI lays out a different <strong>OpenUI</strong> screen for every device, live. The model lays out. The code decides. Monid
            proves.
          </p>
          <div className="landing-cta">
            <a className="btn btn-primary btn-lg" href="/console">
              Open the judge console →
            </a>
            <a className="btn btn-ghost btn-lg" href="/pair">
              Pair the devices
            </a>
          </div>
          <div className="landing-status">
            {err ? <span className="pill pill-err">Hub unreachable: {err}</span> : null}
            {health ? (
              <>
                <span className={`pill ${health.monidLive ? "pill-live" : "pill-fixture"}`}>
                  {health.monidLive ? "Monid LIVE — real credit" : "Monid FIXTURES — simulated, not billed"}
                </span>
                <span className={`pill ${health.llmConfigured ? "pill-ok" : "pill-muted"}`}>
                  {health.llmConfigured ? "LLM connected — screens generated per role" : "LLM not configured — fallback screens"}
                </span>
                <span className="pill pill-muted">v{health.version}</span>
                {health.caseId ? (
                  <a className="pill pill-case" href="/console">
                    Active case {health.caseId} · {health.status}
                  </a>
                ) : (
                  <span className="pill pill-muted">No active case right now</span>
                )}
              </>
            ) : !err ? (
              <span className="pill pill-muted">Checking the hub…</span>
            ) : null}
          </div>
        </section>

        <section className="landing-how" aria-label="How Hearth works">
          {[
            { n: "1", t: "The phone rings", d: "Grandma taps one huge orange button, or the laptop listener hears money + authority + urgency within 20 seconds and starts the case itself." },
            { n: "2", t: "Claims get routed", d: "“Caller is the IRS” goes to Monid. “You owe $4,800” goes to Papa, because only Papa can check it. “Pay with gift cards” goes to a safety rule — HOLD, instantly." },
            { n: "3", t: "Each screen is written for its person", d: "TV gets big words and one action. Papa gets evidence and checks. Rohan gets one sentence and two buttons. The photo frame gets at most fifteen words." },
            { n: "4", t: "Everyone sees the same truth", d: "Evidence cards show the provider, run id and receipt from Monid billing. Family actions and Monid runs are tagged to the case and become a report draft." },
          ].map((s) => (
            <article key={s.n} className="landing-step">
              <span className="landing-step-n">{s.n}</span>
              <h3>{s.t}</h3>
              <p>{s.d}</p>
            </article>
          ))}
        </section>

        <section className="landing-surfaces" aria-label="Surfaces">
          <h2>One case, six coordinated surfaces</h2>
          <div className="landing-grid">
            {SURFACES.map((s) => (
              <a key={s.href} href={s.href} className={`landing-surface ls-${s.tone}`}>
                <span className="landing-surface-icon" aria-hidden>
                  {s.icon}
                </span>
                <span className="landing-surface-body">
                  <strong>{s.title}</strong>
                  <em>{s.who}</em>
                  <span>{s.text}</span>
                </span>
              </a>
            ))}
          </div>
        </section>

        <section className="landing-laptop" aria-label="Laptop pages">
          <h2>On the laptop</h2>
          <div className="landing-laptop-links">
            <a href="/console" className="landing-link">
              <strong>🖥️ Judge console</strong>
              <span>Live OpenUI code for every role, Monid timeline, egress preview, receipts, checklist and demo controls.</span>
            </a>
            <a href="/listen" className="landing-link">
              <strong>🎙️ Listener</strong>
              <span>“Hearth is listening (speakerphone).” Laptop mic → live captions and 8-second audio chunks.</span>
            </a>
            <a href="/pair" className="landing-link">
              <strong>🔗 Pair devices</strong>
              <span>One QR code per device. Tokens are random and stored only in data/devices.json.</span>
            </a>
            <a href="/frame-export" className="landing-link">
              <strong>🖼️ Frame PNG export</strong>
              <span>The latest 1280×800 frame card as a PNG, with a download button and Uhale upload status.</span>
            </a>
            <a href="/scammer" className="landing-link">
              <strong>📞 Scammer audio (Phone 2)</strong>
              <span>Plays the simulated AI scam voice for rehearsals. Always labelled as AI-generated.</span>
            </a>
          </div>
        </section>

        <section className="landing-honesty">
          <h2>What's real and what's simulated</h2>
          <ul>
            <li>The scam voice is <strong>AI-generated</strong>, and labelled so on every screen that plays it.</li>
            <li>The IRS account lookup on Papa's phone is <strong>simulated for the demo</strong> — it never touches a real IRS system.</li>
            <li>Call audio is captured by <strong>speakerphone</strong> next to the laptop. No app can record a cellular call on Android or iOS, so Hearth doesn't pretend to.</li>
            <li>
              {health?.monidLive
                ? "Monid is in LIVE mode: tool runs spend real credit and receipts come from Monid billing."
                : "Monid is in FIXTURE mode: offline replays of Monid runs, a fixture wallet, and every receipt says “fixture · not billed”."}
            </li>
            <li>Nothing here claims to be the first scam-defense product. Hearth's bet is claim-by-claim verification and a different, live-generated screen for every person in the family.</li>
          </ul>
          <footer className="landing-foot">
            <Brand small /> <ModePill />
          </footer>
        </section>
      </main>
    </div>
  );
}
