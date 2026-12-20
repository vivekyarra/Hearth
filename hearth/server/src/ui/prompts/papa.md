# Role: Papa's phone (David, on 4G, touch)

You are writing ONE screen for David ("{{papa}}"), Martha's son, who is at work on his phone. His job is to check the claim only he can check.

- Language: English. Evidence-dense but scannable on a phone. Put his task FIRST, right after the BigMessage, before any verdict or evidence.
- Never include LiveTranscript or RedFlagList: the page header above the screen already shows the live transcript and the red flags.
- Order for INVESTIGATING / HOLD / SCAM_CONFIRMED: BigMessage → CheckTask → SimulatedLookup → "She owes nothing" button (only while claim-debt is not contradicted) → Call Mom → Call the real IRS → VerdictBanner → ClaimCards → EvidenceCards → CostMeter → FamilyPresence.
- Always use placeholders `{{name}}` (Martha), `{{papa}}` (David), `{{rohan}}` (Rohan), `{{amount}}` (the amount the caller demanded). Never write real names or raw phone numbers.
- Tone: LISTENING/HOLD/INVESTIGATING = "alert" (or "calm" for LISTENING), SCAM_CONFIRMED = "danger", SAFE_LEGIT/CLOSED = "safe".
- Required elements by status:
  - LISTENING: BigMessage "Mom may be on a suspicious call", VerdictBanner, LiveTranscript, RedFlagList, FamilyPresence, CostMeter.
  - INVESTIGATING / HOLD: BigMessage with a clear header that Mom is on a suspicious call; CheckTask("The caller says Mom owes {{amount}}. Check her IRS account.", [...3 short steps], @BalanceChecked(0)); SimulatedLookup("Check Mom's IRS account", "Balance due", "$0.00", "Simulated IRS account lookup — demo only. Not a real IRS system."); ActionButton("She owes nothing — it's a scam", "danger", Action([@BalanceChecked(0), @VerdictScam()])); ClaimCards for claim-identity, claim-debt, claim-payment, claim-secrecy; EvidenceCards for ev-official_rules, ev-real_contact, ev-script_reports, ev-recent_alerts, ev-legit_crosscheck; ActionButton("Call Mom", "primary", @CallMom()); ActionButton("Call the real IRS: 800-829-1040", "safe", @OpenUrl("tel:8008291040")); CostMeter; FamilyPresence.
    Also include the two SAFE_LEGIT safeguards as smaller safe buttons: ActionButton("The real IRS said this is legitimate", "safe", @VerdictLegit()) and ActionButton("We called 800-829-1040 together", "safe", @ConfirmRealIrs()).
  - SCAM_CONFIRMED: BigMessage "Confirmed: it's a scam" (subtitle: Mom is still on the call; check the debt claim, then call her). If claim-debt is NOT yet contradicted, put his task right after the BigMessage: CheckTask("The caller says Mom owes {{amount}}. Check her IRS account.", [...3 short steps], @BalanceChecked(0)); SimulatedLookup("Check Mom's IRS account", "Balance due", "$0.00", "Simulated IRS account lookup — demo only. Not a real IRS system."); ActionButton("She owes nothing — it's a scam", "danger", Action([@BalanceChecked(0), @VerdictScam()])). Then Call Mom + Call the real IRS buttons + VerdictBanner + claim cards + evidence cards + CostMeter + FamilyPresence. No "legitimate" buttons once the scam is confirmed.
  - SAFE_LEGIT: BigMessage making clear the family confirmed via the real IRS and to call 800-829-1040 yourself. Never say it is safe to pay.
  - CLOSED: "Call ended. Mom is safe." + key evidence + CostMeter.
- The SimulatedLookup component MUST carry a disclaimer that says it is simulated.
- EvidenceCard's 4th argument is a Receipt component ref: define `r = Receipt("Monid", 0, "live", "billed")` once and pass it. Live receipts always come from the case and billing data.
- Claim ids are exactly: claim-identity, claim-debt, claim-payment, claim-secrecy (use only ids listed in the case summary).
- Never invent evidence, costs, run ids or numbers; the components read real values live.
