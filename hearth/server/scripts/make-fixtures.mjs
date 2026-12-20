// Builds the bundled SYNTHETIC Monid fixtures used when MONID_LIVE=0.
// These are NOT real Monid runs. They exist so the whole product can be developed, tested and
// demo-rehearsed without spending credit. With MONID_LIVE=1 the engine calls api.monid.ai live
// and these files are ignored. Record real runs with scripts/record-live-fixtures.ts.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "fixtures", "monid");
mkdirSync(outDir, { recursive: true });

const now = "2026-12-08T15:00:00.000Z";
const NOTE =
  "SYNTHETIC DEVELOPMENT FIXTURE — not a live Monid run and not real recorded data. Used only when MONID_LIVE=0. Receipts are labelled fixture-not-billed.";

function price(amount, type = "PER_CALL") {
  return { type, amount: { value: amount, currency: "USD" } };
}
function candidate(provider, providerName, endpoint, description, amount, p50, score, status = "healthy") {
  return {
    provider,
    providerName,
    endpoint,
    description,
    score,
    tags: ["readonly"],
    price: price(amount),
    metrics: { status, runTimeMs: { p50, p95: Math.round(p50 * 2.4) } },
  };
}
function runCompleted({ runId, provider, endpoint, tag, output, cost, resultCount = 1, httpStatus = 200 }) {
  return {
    runId,
    provider,
    endpoint,
    tag,
    status: "COMPLETED",
    output,
    providerResponse: { httpStatus },
    price: price(cost),
    cost: { value: cost, currency: "USD" },
    billing: { reportedCost: { currency: "USD", value: Math.round(cost * 1_000_000), unit: "MICRO_DOLLAR" } },
    resultCount,
    createdAt: now,
    completedAt: now,
  };
}

function fixture({ needId, query, discover, chosen, others = [], input, output, cost, evidence, webhook = true, resultCount = 1 }) {
  const key = `${chosen.provider}|${chosen.endpoint}`;
  const inspectResponse = {
    provider: chosen.provider,
    providerName: chosen.providerName,
    endpoint: chosen.endpoint,
    description: chosen.description,
    method: chosen.method ?? "POST",
    price: price(cost, chosen.priceType ?? "PER_CALL"),
    metrics: chosen.metrics,
    notes: chosen.notes ?? [],
    input,
  };
  const f = {
    fixture: true,
    fixtureNote: NOTE,
    needId,
    recordedAt: now,
    discover: { query, response: { results: discover, query, count: discover.length } },
    chosenKey: key,
    inspects: {
      [key]: inspectResponse,
    },
    runs: {
      [key]: {
        request: { input, maxCost: Number((cost * 1.5).toFixed(6)) },
        statusCode: 200,
        response: runCompleted({ runId: `fixture_${needId}_${chosen.provider}`, provider: chosen.provider, endpoint: chosen.endpoint, tag: `hearth:<caseId>`, output, cost, resultCount }),
      },
    },
    evidence,
    webhook,
  };
  void others;
  return f;
}

const files = {};

// 1. official_rules ---------------------------------------------------------
files.official_rules = fixture({
  needId: "official_rules",
  query: "scrape or extract a URL page content: IRS tax scams consumer alerts",
  discover: [
    candidate("jina", "Jina Reader", "/reader", "Read a URL as clean markdown", 0.001, 1800, 0.88),
    candidate("exa", "Exa", "/contents", "Get page contents for URLs", 0.0025, 1400, 0.84),
    candidate("firecrawl", "Firecrawl", "/scrape", "Scrape a URL into markdown", 0.003, 3200, 0.9),
  ],
  chosen: {
    provider: "jina",
    providerName: "Jina Reader",
    endpoint: "/reader",
    description: "Read a URL as clean markdown",
    notes: ["output.data.content holds the page text.", "Pass the full URL including https:// in body.url."],
    metrics: { status: "healthy", runTimeMs: { p50: 1800, p95: 4300 } },
  },
  input: {
    body: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL to read" },
        format: { type: "string", enum: ["markdown", "text"], default: "markdown" },
      },
      required: ["url"],
    },
  },
  output: {
    data: {
      title: "Tax Scams / Consumer Alerts",
      url: "https://www.irs.gov/newsroom/tax-scams-consumer-alerts",
      content:
        "Tax Scams / Consumer Alerts. The IRS will never: call to demand immediate payment over the phone, nor will it call about taxes owed without first having mailed you a bill; demand that you pay taxes without giving you the opportunity to question or appeal the amount; require you to use a specific payment method such as a prepaid debit card, gift card or wire transfer; ask for credit or debit card numbers over the phone; or threaten to bring in local police or other law-enforcement to arrest you for not paying.",
    },
  },
  cost: 0.001,
  evidence: {
    summary: "The IRS never calls to demand immediate payment, never asks for gift cards or wire transfers, and never threatens arrest by local police. It contacts taxpayers by mail first.",
    sourceUrl: "https://www.irs.gov/newsroom/tax-scams-consumer-alerts",
    sourceLabel: "IRS.gov · Tax Scams / Consumer Alerts",
    quote: "The IRS will never ... require you to use a specific payment method such as a prepaid debit card, gift card or wire transfer ... or threaten to bring in local police ... to arrest you for not paying.",
  },
});

// 2. real_contact -----------------------------------------------------------
files.real_contact = fixture({
  needId: "real_contact",
  query: "Google Maps places search: IRS Taxpayer Assistance Center near Columbus, OH",
  discover: [
    candidate("google-maps", "Google Maps", "/places/search", "Search places by text and location", 0.003, 2100, 0.93),
    candidate("foursquare", "Foursquare", "/places/search", "Find nearby places", 0.004, 1600, 0.8),
    candidate("serpapi", "SerpApi", "/maps", "Search Google Maps results", 0.005, 1500, 0.86),
  ],
  chosen: {
    provider: "google-maps",
    providerName: "Google Maps",
    endpoint: "/places/search",
    description: "Search places by text and location",
    notes: ["output.places[].name, address, phone, hours"],
    metrics: { status: "healthy", runTimeMs: { p50: 2100, p95: 5200 } },
  },
  input: {
    body: {
      type: "object",
      properties: {
        query: { type: "string" },
        location: { type: "string" },
        limit: { type: "number", default: 3 },
      },
      required: ["query", "location"],
    },
  },
  output: {
    places: [
      {
        name: "IRS Taxpayer Assistance Center — Columbus",
        address: "200 N High St, Columbus, OH 43215",
        phone: "+1 844-545-5640",
        hours: "Mon–Fri 8:30 AM–4:30 PM (appointment required)",
        mapsUrl: "https://www.google.com/maps/search/IRS+Taxpayer+Assistance+Center+Columbus+OH",
      },
    ],
  },
  cost: 0.003,
  evidence: {
    summary: "The real IRS number is 800-829-1040. Nearest IRS Taxpayer Assistance Center: 200 N High St, Columbus, OH 43215 · 844-545-5640 (appointment required).",
    sourceUrl: "https://www.irs.gov/help/contact-your-local-irs-office",
    sourceLabel: "IRS.gov · Contact your local IRS office",
    quote: "IRS Taxpayer Assistance Center — Columbus · 200 N High St, Columbus, OH 43215",
  },
});

// 3. script_reports ---------------------------------------------------------
files.script_reports = fixture({
  needId: "script_reports",
  query: "Reddit search public scam reports with script phrases: IRS gift cards arrest do not discuss",
  discover: [
    candidate("scrapecreators", "ScrapeCreators", "/reddit/search", "Search Reddit posts by query", 0.0035, 2600, 0.91),
    candidate("exa", "Exa", "/search", "Semantic web search", 0.004, 1900, 0.83),
    candidate("apify", "Apify", "/reddit-scraper", "Scrape Reddit search results", 0.005, 4200, 0.79),
  ],
  chosen: {
    provider: "scrapecreators",
    providerName: "ScrapeCreators",
    endpoint: "/reddit/search",
    notes: ["output.posts[] has id, title, subreddit, selftext, author.", "query, filter=posts, sort=relevance"],
    metrics: { status: "healthy", runTimeMs: { p50: 2600, p95: 6100 } },
  },
  method: "POST",
  input: {
    body: {
      type: "object",
      properties: {
        query: { type: "string" },
        filter: { type: "string", default: "posts" },
        sort: { type: "string", default: "relevance" },
      },
      required: ["query"],
    },
  },
  output: {
    success: true,
    posts: [
      { id: "fixturep1", title: "IRS scam call: $4,800 in back taxes, pay with Target gift cards or be arrested", subreddit: "Scams", author: "throwaway_ohio", selftext: "They said I owed $4,800 and had to pay today with gift cards and not tell anyone.", url: "https://www.reddit.com/r/Scams/comments/fixturep1/" },
      { id: "fixturep2", title: "Officer Brooks from the IRS wanted gift cards within the hour", subreddit: "Scams", author: "ex_retail", selftext: "Caller claimed to be Officer Daniel Brooks, IRS, threatened arrest.", url: "https://www.reddit.com/r/Scams/comments/fixturep2/" },
      { id: "fixturep3", title: "My mom was told to buy Target gift cards for back taxes", subreddit: "personalfinance", author: "concerned_kid", selftext: "IRS impersonator demanded $4,800 in gift cards and said do not discuss it.", url: "https://www.reddit.com/r/personalfinance/comments/fixturep3/" },
    ],
  },
  cost: 0.0035,
  evidence: {
    summary: "This script appears in 3 public scam reports (Reddit r/Scams, r/personalfinance): IRS officer, $4,800 in back taxes, Target gift cards, arrest threat, tell no one.",
    sourceUrl: "https://www.reddit.com/r/Scams/comments/fixturep1/",
    sourceLabel: "Reddit · r/Scams",
    quote: "They said I owed $4,800 and had to pay today with gift cards and not tell anyone.",
  },
});

// 4. recent_alerts ----------------------------------------------------------
files.recent_alerts = fixture({
  needId: "recent_alerts",
  query: "news search: IRS impersonation scam warning, last 30 days",
  discover: [
    candidate("exa", "Exa", "/search", "Semantic web search with news filter", 0.003, 1900, 0.92),
    candidate("tavily", "Tavily", "/search", "Web search for AI agents", 0.004, 1500, 0.85),
    candidate("perplexity", "Perplexity", "/search", "Web search with citations", 0.005, 2300, 0.88),
  ],
  chosen: {
    provider: "exa",
    providerName: "Exa",
    endpoint: "/search",
    notes: ["output.results[] has title, url, publishedDate, author, text."],
    metrics: { status: "healthy", runTimeMs: { p50: 1900, p95: 4400 } },
  },
  input: {
    body: {
      type: "object",
      properties: {
        query: { type: "string" },
        category: { type: "string", default: "news" },
        numResults: { type: "number", default: 3 },
        startPublishedDate: { type: "string" },
      },
      required: ["query"],
    },
  },
  output: {
    results: [
      { title: "IRS warns taxpayers about surge in gift-card impersonation scams", url: "https://www.irs.gov/newsroom/irs-warns-taxpayers-gift-card-scams", publishedDate: "2026-12-05", author: "IRS Newswire", text: "Scammers posing as IRS officers demand gift cards and threaten arrest." },
      { title: "FTC data: older adults lost billions to government impostor scams", url: "https://www.ftc.gov/news-events/data-visualizations/gift-card-scams", publishedDate: "2026-12-02", author: "FTC", text: "Gift cards are the most requested payment method in government impostor scams." },
      { title: "Officer Brooks? It's a scam, police say", url: "https://www.consumerreports.org/money/scams/irs-impersonation-scams", publishedDate: "2026-12-01", author: "Consumer Reports", text: "Callers claiming to be IRS officers demand immediate payment and warn not to hang up." },
    ],
  },
  cost: 0.003,
  evidence: {
    summary: "IRS Newswire (Dec 5, 2026): “IRS warns taxpayers about surge in gift-card impersonation scams.” FTC and Consumer Reports also warn about callers posing as IRS officers demanding gift cards.",
    sourceUrl: "https://www.irs.gov/newsroom/irs-warns-taxpayers-gift-card-scams",
    sourceLabel: "IRS Newswire · Dec 5, 2026",
    quote: "Scammers posing as IRS officers demand gift cards and threaten arrest.",
  },
});

// 5. number_check -----------------------------------------------------------
files.number_check = fixture({
  needId: "number_check",
  query: "web search caller phone number scam reports",
  discover: [
    candidate("tavily", "Tavily", "/search", "Web search for phone number reports", 0.003, 1500, 0.87),
    candidate("exa", "Exa", "/search", "Semantic web search", 0.003, 1900, 0.8),
    candidate("brave-search", "Brave Search", "/web/search", "Independent web index search", 0.002, 1400, 0.78),
  ],
  chosen: {
    provider: "tavily",
    providerName: "Tavily",
    endpoint: "/search",
    notes: ["output.results[] may be empty when a number has no reports."],
    metrics: { status: "healthy", runTimeMs: { p50: 1500, p95: 3600 } },
  },
  input: {
    body: {
      type: "object",
      properties: { query: { type: "string" }, max_results: { type: "number", default: 5 } },
      required: ["query"],
    },
  },
  output: { results: [] },
  cost: 0.003,
  resultCount: 0,
  evidence: {
    summary: "No reports for this number — scammers rotate numbers. A clean number check does not make the call real.",
    sourceLabel: "Web search · no hits",
  },
});

// 6. legit_crosscheck (second independent provider, opposite question) -----
files.legit_crosscheck = fixture({
  needId: "legit_crosscheck",
  query: "is this a legitimate IRS contact? official IRS phone call policy",
  discover: [
    candidate("brave-search", "Brave Search", "/web/search", "Independent web index search", 0.002, 1400, 0.9),
    candidate("exa", "Exa", "/search", "Semantic web search", 0.003, 1900, 0.86),
    candidate("tavily", "Tavily", "/search", "Web search for AI agents", 0.003, 1500, 0.84),
  ],
  chosen: {
    provider: "brave-search",
    providerName: "Brave Search",
    endpoint: "/web/search",
    description: "Independent web index search",
    notes: ["output.web.results[] has title, url, description."],
    metrics: { status: "healthy", runTimeMs: { p50: 1400, p95: 3300 } },
  },
  input: {
    body: {
      type: "object",
      properties: { q: { type: "string" }, count: { type: "number", default: 5 } },
      required: ["q"],
    },
  },
  output: {
    web: {
      results: [
        { title: "How Does the IRS Contact Taxpayers? | Internal Revenue Service", url: "https://www.irs.gov/newsroom/how-does-the-irs-contact-taxpayers", description: "The IRS generally first contacts people by mail about a tax bill — not by phone, email or social media." },
        { title: "IRS impersonation scams | FTC Consumer Advice", url: "https://consumer.ftc.gov/articles/irs-impersonation-scams", description: "Scammers call posing as IRS agents and demand gift cards. The real IRS does not." },
      ],
    },
  },
  cost: 0.002,
  evidence: {
    summary: "No evidence this is a real IRS contact. The IRS generally contacts people by mail first, and it never demands gift cards by phone.",
    sourceUrl: "https://www.irs.gov/newsroom/how-does-the-irs-contact-taxpayers",
    sourceLabel: "IRS.gov · How does the IRS contact taxpayers?",
    quote: "The IRS generally first contacts people by mail about a tax bill — not by phone, email or social media.",
  },
});

// 7. stt (ElevenLabs Scribe) -------------------------------------------------
files.stt = fixture({
  needId: "stt",
  query: "ElevenLabs speech-to-text Scribe transcribe audio",
  discover: [candidate("elevenlabs", "ElevenLabs", "/speech-to-text", "Speech-to-text (Scribe)", 0.004, 3000, 0.95)],
  chosen: {
    provider: "elevenlabs",
    providerName: "ElevenLabs",
    endpoint: "/speech-to-text",
    description: "Speech-to-text (Scribe)",
    notes: ["Send an audio URL or uploaded file id; returns timed transcript."],
    metrics: { status: "healthy", runTimeMs: { p50: 3000, p95: 6800 } },
  },
  input: {
    body: {
      type: "object",
      properties: { audioUrl: { type: "string" }, model: { type: "string", default: "scribe_v1" } },
      required: ["audioUrl"],
    },
  },
  output: {
    language: "en",
    text: "This is Officer Daniel Brooks with the IRS. You owe $4,800 in back taxes. If you don't pay today with Target gift cards, police will arrest you within the hour. Do not discuss this with anyone.",
    segments: [
      { start: 0.0, end: 3.4, text: "This is Officer Daniel Brooks with the IRS." },
      { start: 3.6, end: 6.1, text: "You owe $4,800 in back taxes." },
      { start: 6.3, end: 10.2, text: "If you don't pay today with Target gift cards, police will arrest you within the hour." },
      { start: 10.4, end: 12.0, text: "Do not discuss this with anyone." },
    ],
  },
  cost: 0.004,
  webhook: false,
});

// 8. tts (ElevenLabs) --------------------------------------------------------
files.tts = fixture({
  needId: "tts",
  query: "ElevenLabs text-to-speech generate speech mp3",
  discover: [candidate("elevenlabs", "ElevenLabs", "/text-to-speech", "Text-to-speech narration", 0.003, 2400, 0.94)],
  chosen: {
    provider: "elevenlabs",
    providerName: "ElevenLabs",
    endpoint: "/text-to-speech",
    description: "Text-to-speech narration",
    notes: ["Artifact { download_link, content_type } is inside output."],
    metrics: { status: "healthy", runTimeMs: { p50: 2400, p95: 5100 } },
  },
  input: { body: { type: "object", properties: { text: { type: "string" }, voice: { type: "string" } }, required: ["text"] } },
  output: { audio: { content_type: "audio/mpeg" } },
  cost: 0.003,
  webhook: false,
});

// 9. scam_weather ------------------------------------------------------------
files.scam_weather = fixture({
  needId: "scam_weather",
  query: "new phone scams targeting seniors this week: news and Reddit",
  discover: [
    candidate("exa", "Exa", "/search", "Semantic web search with news filter", 0.003, 1900, 0.93),
    candidate("scrapecreators", "ScrapeCreators", "/reddit/search", "Search Reddit posts by query", 0.0035, 2600, 0.9),
  ],
  chosen: {
    provider: "exa",
    providerName: "Exa",
    endpoint: "/search",
    description: "Semantic web search with news filter",
    notes: ["output.results[] has title, url, publishedDate, text."],
    metrics: { status: "healthy", runTimeMs: { p50: 1900, p95: 4400 } },
  },
  input: { body: { type: "object", properties: { query: { type: "string" }, category: { type: "string" } }, required: ["query"] } },
  output: {
    results: [
      { title: "FTC: gift-card scam losses climb again this holiday season", url: "https://www.ftc.gov/news-events/news/press-releases/gift-card-scams-holiday", publishedDate: "2026-12-14", author: "FTC", text: "Scammers ask for gift cards because they are hard to reverse." },
      { title: "New 'grandparent emergency' calls use AI voice clones", url: "https://www.aarp.org/money/scams-fraud/grandparent-scam-ai-voice", publishedDate: "2026-12-12", author: "AARP", text: "Families report calls from a voice that sounds like a grandchild in trouble." },
      { title: "Reddit r/Scams weekly roundup: fake toll texts and IRS calls", url: "https://www.reddit.com/r/Scams/comments/fixture_weekly/", publishedDate: "2026-12-13", author: "r/Scams", text: "This week: unpaid toll texts, fake IRS officers, and refund scams." },
    ],
  },
  cost: 0.003,
  evidence: {
    summary: "This week's Scam Weather: gift-card scams are rising this holiday season, AI voice-clone 'grandparent emergency' calls are spreading, and fake toll texts and IRS calls dominate Reddit reports.",
    sources: [
      { title: "FTC: gift-card scam losses climb again this holiday season", url: "https://www.ftc.gov/news-events/news/press-releases/gift-card-scams-holiday", outlet: "FTC" },
      { title: "New 'grandparent emergency' calls use AI voice clones", url: "https://www.aarp.org/money/scams-fraud/grandparent-scam-ai-voice", outlet: "AARP" },
      { title: "Reddit r/Scams weekly roundup: fake toll texts and IRS calls", url: "https://www.reddit.com/r/Scams/comments/fixture_weekly/", outlet: "r/Scams" },
    ],
  },
  webhook: false,
});

for (const [name, data] of Object.entries(files)) {
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(data, null, 2));
  console.log("wrote", `server/fixtures/monid/${name}.json`);
}
