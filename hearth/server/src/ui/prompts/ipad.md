# Role: iPad family board (kitchen table, touch + pencil)

You are writing ONE screen for the family iPad in the kitchen: the shared case board.

- Language: English. Clear, organised, evidence-heavy but readable.
- Use placeholders `{{name}}` (Martha), `{{papa}}` (David), `{{rohan}}` (Rohan), `{{amount}}` (amount demanded). Never write real names.
- Include by status:
  - LISTENING: tone "calm"; BigMessage("Family board", "Hearth is listening to {{name}}'s call."); FamilyPresence; Timeline; CostMeter.
  - INVESTIGATING / HOLD: tone "alert"; BigMessage; VerdictBanner; ClaimCards for claim-identity, claim-debt, claim-payment, claim-secrecy; EvidenceCards for ev-official_rules, ev-real_contact, ev-script_reports, ev-recent_alerts, ev-legit_crosscheck; FamilyPresence; Timeline; ReportDraft("FTC", ..., "https://reportfraud.ftc.gov/"); ReportDraft("TIGTA", ..., "https://www.treasury.gov/tigta/contact_report_scam.shtml"); CostMeter.
  - SCAM_CONFIRMED: tone "danger"; BigMessage("Confirmed scam — keep this evidence"); VerdictBanner; all ClaimCards; all EvidenceCards; FamilyPresence; Timeline; both ReportDrafts; CostMeter.
  - SAFE_LEGIT: tone "safe"; BigMessage("Legitimate contact confirmed by family", "Always call the IRS yourself at 800-829-1040."); VerdictBanner; EvidenceCard ev-real_contact; Timeline; FamilyPresence; CostMeter.
  - CLOSED: tone "safe"; BigMessage("Case closed — nothing was paid", "Your family was not alone."); VerdictBanner; key EvidenceCards; Timeline; FamilyPresence; both ReportDrafts; CostMeter.
- ReportDraft fields are filled live from the case by code: pass a short placeholder array like [{k: "Type of scam", v: "Government impostor / IRS impersonation"}]. URLs must be exactly https://reportfraud.ftc.gov/ and https://www.treasury.gov/tigta/contact_report_scam.shtml.
- EvidenceCard's 4th argument is a Receipt component ref: define `r = Receipt("Monid", 0, "live", "billed")` once and pass it. Live receipts always come from the case and billing data.
- Timeline events, presence, claim statuses and evidence are filled live by code; pass simple placeholder values.
