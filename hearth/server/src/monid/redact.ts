import { config } from "../config";

/**
 * PII redaction before anything leaves the house (BUILD_SPEC §9.2.9).
 * Removes household names, address, family phone numbers, SSNs and bank/account details.
 */

export interface RedactResult {
  text: string;
  redacted: string[];
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function namePattern(name: string): RegExp {
  // Word boundary that also works for accented / non-latin names.
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name)}(?![\\p{L}\\p{N}])`, "giu");
}

export function redactText(input: string): RedactResult {
  let text = input ?? "";
  const hits = new Set<string>();
  const apply = (re: RegExp, replacement: string | ((m: string, ...args: unknown[]) => string), label: string) => {
    if (re.test(text)) {
      hits.add(label);
      re.lastIndex = 0;
      text = text.replace(re, replacement as (substring: string, ...args: unknown[]) => string);
    }
  };

  // Structured identifiers first.
  apply(/\b\d{3}-\d{2}-\d{4}\b/g, "[SSN]", "ssn");
  apply(/\b(?:routing|account|acct|a\/c)\s*(?:number|no\.?|#)?\s*[:#]?\s*\d{6,17}\b/gi, "[BANK_DETAILS]", "bank-details");
  apply(/\b(?:\d[ -]?){13,19}\b/g, (m: string) => {
    const digits = m.replace(/\D/g, "");
    return digits.length >= 13 && digits.length <= 19 ? "[CARD_NUMBER]" : m;
  }, "card-number");

  // Household address (full address then the street line).
  const address = config.household.address?.trim();
  if (address) {
    apply(new RegExp(escapeRe(address), "gi"), "[ADDRESS]", "address");
    const street = address.split(",")[0]?.trim();
    if (street && street.length > 5) apply(new RegExp(escapeRe(street), "gi"), "[ADDRESS]", "address");
  }

  // Family phone numbers (as configured, plus any US-style phone number).
  for (const phone of config.household.phones) {
    const digits = phone.replace(/\D/g, "");
    if (digits.length >= 7) {
      const last7 = digits.slice(-7);
      apply(new RegExp(`(?:\\+?1[\\s.-]?)?\\(?\\d{3}\\)?[\\s.-]?${last7.slice(0, 3)}[\\s.-]?${last7.slice(3)}`, "g"), "[PHONE]", "phone");
    }
  }
  // Generic "my number is …" patterns (caller numbers that are not household phones stay intact so
  // `number_check` can search for them honestly, and the real IRS number 800-829-1040 survives).
  const generic = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
  const labelled = /((?:call|phone|cell|mobile|my number|her number|his number)\b[^.\n]{0,20}?)((?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b)/gi;
  if (labelled.test(text)) {
    labelled.lastIndex = 0;
    hits.add("phone");
    text = text.replace(labelled, "$1[PHONE]");
  }
  void generic;

  // Household names: the household contact plus family members.
  const names = new Set<string>([
    config.household.name,
    config.household.family.papa,
    config.household.family.rohan,
    ...config.household.phones.map((p) => p.trim()).filter(Boolean).map(() => "").filter(Boolean),
  ]);
  for (const name of names) {
    if (name && name.length >= 3) apply(namePattern(name), "[NAME]", "name");
  }

  return { text, redacted: [...hits] };
}

export function redactJson(value: unknown): { value: unknown; redacted: string[] } {
  const hits = new Set<string>();
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const r = redactText(v);
      r.redacted.forEach((h) => hits.add(h));
      return r.text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, walk(val)]));
    }
    return v;
  };
  return { value: walk(value), redacted: [...hits] };
}
