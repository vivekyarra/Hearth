// Generates the hand-authored fallback OpenUI Lang screens (server/src/ui/fallbacks/<role>-<STATUS>.oui).
// The demo must never show a broken screen: when the LLM is unavailable or invalid, these render instead.
// Placeholders: {{name}} household name, {{amount}} claimed amount, {{papa}} / {{rohan}} family names.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "src", "ui", "fallbacks");
mkdirSync(outDir, { recursive: true });

const files = {};

// ------------------------------------------------------------------ TV ----
files["tv-LISTENING"] = `root = Screen("calm", [headline, transcript, flags, family])
headline = BigMessage("{{name}}, let's pause. Don't pay anything.", "Hearth is listening with you. Nothing is decided yet.", "{{lang}}")
transcript = LiveTranscript("transcript", ["gift cards", "arrest", "do not discuss", "IRS", "owe"])
flags = RedFlagList(flagsList)
flagsList = [{phrase: "IRS", kind: "authority"}, {phrase: "owe", kind: "urgency"}]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Standing by"}, {name: "{{rohan}}", state: "Standing by"}]`;

files["tv-INVESTIGATING"] = `root = Screen("alert", [headline, verdict, transcript, flags, family, ev1, ev2, ev3, ev4])
headline = BigMessage("{{name}}, hold on. Family is checking.", "Please don't pay anything while we check.")
verdict = VerdictBanner("INVESTIGATING", reasons)
reasons = ["Hearth is checking the caller's claims right now."]
transcript = LiveTranscript("transcript", ["gift cards", "arrest", "do not discuss", "IRS", "owe"])
flags = RedFlagList(flagsList)
flagsList = [{phrase: "IRS", kind: "authority"}]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Checking claims"}, {name: "{{rohan}}", state: "Ready to help"}]
ev1 = EvidenceCard("ev-official_rules", "Official IRS rules", "IRS.gov", r1)
r1 = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
ev2 = EvidenceCard("ev-real_contact", "The real IRS number", "IRS.gov", r2)
r2 = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
ev3 = EvidenceCard("ev-script_reports", "Known scam script", "Reddit", r3)
r3 = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
ev4 = EvidenceCard("ev-recent_alerts", "Recent alerts", "News", r4)
r4 = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}`;

files["tv-HOLD"] = `root = Screen("alert", [headline, verdict, countdown, transcript, flags, family, ev1])
headline = BigMessage("Stop. Do not pay anything.", "Gift cards are how scammers take your money. Real agencies never ask.")
verdict = VerdictBanner("HOLD", reasons)
reasons = ["Safety rule: a gift-card demand means HOLD."]
countdown = StepCountdown("Do not buy any gift cards", 60)
transcript = LiveTranscript("transcript", ["gift cards", "Target", "arrest", "do not discuss", "within the hour"])
flags = RedFlagList(flagsList)
flagsList = [{phrase: "gift cards", kind: "payment"}, {phrase: "arrest", kind: "threat"}]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Told not to pay"}, {name: "{{papa}}", state: "Checking claims"}, {name: "{{rohan}}", state: "Ready to help"}]
ev1 = EvidenceCard("ev-official_rules", "The IRS never asks for gift cards", "IRS.gov", r1)
r1 = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}`;

files["tv-SCAM_CONFIRMED"] = `root = Screen("danger", [headline, verdict, countdown, ev1, ev2, family, transcript])
headline = BigMessage("HANG UP NOW", "This is a scam. Your family checked.")
verdict = VerdictBanner("SCAM_CONFIRMED", reasons)
reasons = ["Your family checked the claims and confirmed this is a scam."]
countdown = StepCountdown("Hang up now", 120)
ev1 = EvidenceCard("ev-official_rules", "The IRS never asks for gift cards or threatens arrest", "IRS.gov", r1)
r1 = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
ev2 = EvidenceCard("ev-script_reports", "This is a known scam script", "Reddit", r2)
r2 = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Told to hang up"}, {name: "{{papa}}", state: "Says it's a scam"}, {name: "{{rohan}}", state: "Sent a voice note"}]
transcript = LiveTranscript("transcript", ["gift cards", "Target", "arrest", "do not discuss"])`;

files["tv-SAFE_LEGIT"] = `root = Screen("safe", [headline, verdict, ev1, family])
headline = BigMessage("Call the IRS yourself at 800-829-1040.", "Hearth never tells you to pay. Hang up and call the real IRS.")
verdict = VerdictBanner("SAFE_LEGIT", reasons)
reasons = ["Your family confirmed through the real IRS number.", "Call the IRS yourself at 800-829-1040."]
ev1 = EvidenceCard("ev-real_contact", "The real IRS number is 800-829-1040", "IRS.gov", r1)
r1 = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Calling the real IRS"}, {name: "{{papa}}", state: "Confirmed via IRS"}, {name: "{{rohan}}", state: "Standing by"}]`;

files["tv-CLOSED"] = `root = Screen("safe", [headline, verdict, family])
headline = BigMessage("You're safe. You did the right thing.", "You hung up. Nothing was paid.")
verdict = VerdictBanner("CLOSED", reasons)
reasons = ["You hung up. Nothing was paid."]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Hung up · safe"}, {name: "{{papa}}", state: "Checked on Mom"}, {name: "{{rohan}}", state: "All clear"}]`;

// ------------------------------------------------------------ GMA-PHONE ---
files["gma-phone-LISTENING"] = `root = Screen("calm", [headline, family])
headline = BigMessage("Hearth is listening", "Keep the call on speaker. Please don't pay anything or buy gift cards.")
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Standing by"}, {name: "{{rohan}}", state: "Standing by"}]`;

files["gma-phone-INVESTIGATING"] = `root = Screen("alert", [headline, verdict, family])
headline = BigMessage("Family is checking", "Please don't pay anything yet. {{papa}} is checking the claim.")
verdict = VerdictBanner("INVESTIGATING", reasons)
reasons = ["Hearth is checking the caller's claims right now."]
family = FamilyPresence(members)
members = [{name: "{{papa}}", state: "Checking claims"}, {name: "{{rohan}}", state: "Ready to help"}]`;

files["gma-phone-HOLD"] = `root = Screen("alert", [headline, verdict, family])
headline = BigMessage("Don't pay anything.", "No gift cards. No wires. No crypto. Hanging up is safe.")
verdict = VerdictBanner("HOLD", reasons)
reasons = ["Gift-card demand = HOLD.", "Family is checking the caller."]
family = FamilyPresence(members)
members = [{name: "{{papa}}", state: "Checking claims"}, {name: "{{rohan}}", state: "Ready to help"}]`;

files["gma-phone-SCAM_CONFIRMED"] = `root = Screen("danger", [headline, countdown, primaryButton, verdict])
headline = BigMessage("Hang up now.", "This call is a scam. Your family checked. Tap the red button after you hang up.")
countdown = StepCountdown("Hang up now", 120)
primaryButton = ActionButton("I hung up", "danger", @EndCallConfirmed())
verdict = VerdictBanner("SCAM_CONFIRMED", reasons)
reasons = ["Your family and the evidence confirm this is a scam."]`;

files["gma-phone-SAFE_LEGIT"] = `root = Screen("safe", [headline, primaryButton, verdict])
headline = BigMessage("Call the real IRS: 800-829-1040", "Hang up first. Hearth never tells you to pay.")
primaryButton = ActionButton("I hung up", "safe", @EndCallConfirmed())
verdict = VerdictBanner("SAFE_LEGIT", reasons)
reasons = ["Your family confirmed through the real IRS number.", "Call the IRS yourself at 800-829-1040."]`;

files["gma-phone-CLOSED"] = `root = Screen("safe", [headline, verdict, family])
headline = BigMessage("You're safe.", "You did the right thing. Nothing was paid.")
verdict = VerdictBanner("CLOSED", reasons)
reasons = ["You hung up. Nothing was paid."]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Hung up · safe"}, {name: "{{papa}}", state: "Checked on Mom"}, {name: "{{rohan}}", state: "All clear"}]`;

// ----------------------------------------------------------------- PAPA ---
const papaEvidence = `evOfficial = EvidenceCard("ev-official_rules", "The IRS never asks for gift cards", "IRS.gov", rOfficial)
rOfficial = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evContact = EvidenceCard("ev-real_contact", "The real IRS number is 800-829-1040", "IRS.gov", rContact)
rContact = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evReports = EvidenceCard("ev-script_reports", "Known scam script reports", "Reddit", rReports)
rReports = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evAlerts = EvidenceCard("ev-recent_alerts", "Recent scam alerts", "News", rAlerts)
rAlerts = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evLegit = EvidenceCard("ev-legit_crosscheck", "Legit cross-check", "Brave Search", rLegit)
rLegit = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}`;

const papaClaims = `claimIdentity = ClaimCard("claim-identity", "Caller is an IRS officer", "open", "Monid investigation")
claimDebt = ClaimCard("claim-debt", "You owe {{amount}} in back taxes", "open", "{{papa}} checks the IRS account")
claimPayment = ClaimCard("claim-payment", "Pay with gift cards now", "open", "Safety rule")
claimSecrecy = ClaimCard("claim-secrecy", "Do not discuss this with anyone", "open", "Safety rule")`;

files["papa-LISTENING"] = `root = Screen("calm", [headline, verdict, transcript, flags, family, cost])
headline = BigMessage("Mom may be on a suspicious call", "Hearth is listening. Claims to check will appear here.")
verdict = VerdictBanner("LISTENING", reasons)
reasons = ["Hearth is listening to Mom's call."]
transcript = LiveTranscript("transcript", ["gift cards", "arrest", "do not discuss", "IRS"])
flags = RedFlagList(flagsList)
flagsList = [{phrase: "IRS", kind: "authority"}]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Standing by"}, {name: "{{rohan}}", state: "Standing by"}]
cost = CostMeter(0, 0.10, 10)`;

const papaTask = `task = CheckTask("The caller says Mom owes {{amount}}. Check her IRS account.", steps, @BalanceChecked(0))
steps = ["Open the IRS account lookup below (simulated for this demo)", "Compare the balance with what the caller claims", "Tell Hearth what you find"]
lookup = SimulatedLookup("Check Mom's IRS account", "Balance due", "$0.00", "Simulated IRS account lookup — demo only. Not a real IRS system.")
scamButton = ActionButton("She owes nothing — it's a scam", "danger", Action([@BalanceChecked(0), @VerdictScam()]))
callMom = ActionButton("Call Mom", "primary", @CallMom())
callIrs = ActionButton("Call the real IRS: 800-829-1040", "safe", @OpenUrl("tel:8008291040"))
legitOne = ActionButton("The real IRS said this is legitimate", "safe", @VerdictLegit())
legitTwo = ActionButton("We called 800-829-1040 together", "safe", @ConfirmRealIrs())
cost = CostMeter(0, 0.10, 10)`;

files["papa-INVESTIGATING"] = `root = Screen("alert", [headline, verdict, transcript, flags, task, lookup, scamButton, claimIdentity, claimDebt, claimPayment, claimSecrecy, evOfficial, evContact, evReports, evAlerts, evLegit, callMom, callIrs, legitOne, legitTwo, cost, family])
headline = BigMessage("⚠ Mom is on a suspicious call right now", "Check the claim only you can check: does she owe {{amount}}?")
verdict = VerdictBanner("INVESTIGATING", reasons)
reasons = ["Hearth is checking the caller's claims."]
transcript = LiveTranscript("transcript", ["gift cards", "arrest", "do not discuss", "IRS", "owe"])
flags = RedFlagList(flagsList)
flagsList = [{phrase: "IRS", kind: "authority"}]
${papaTask}
${papaClaims}
${papaEvidence}
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Checking claims"}, {name: "{{rohan}}", state: "Ready to help"}]`;

files["papa-HOLD"] = files["papa-INVESTIGATING"]
  .replace('root = Screen("alert", [headline, verdict,', 'root = Screen("alert", [headline, verdict,')
  .replace('BigMessage("⚠ Mom is on a suspicious call right now", "Check the claim only you can check: does she owe {{amount}}?")', 'BigMessage("⚠ Mom is on a suspicious call. HOLD.", "The caller demanded gift cards. Check her IRS account now: does she owe {{amount}}?")');

files["papa-SCAM_CONFIRMED"] = `root = Screen("danger", [headline, verdict, callMom, callIrs, claimIdentity, claimDebt, claimPayment, claimSecrecy, evOfficial, evContact, evReports, evAlerts, evLegit, cost, family])
headline = BigMessage("Confirmed: it's a scam", "Mom has been told to hang up. Call her now and keep her on the line.")
verdict = VerdictBanner("SCAM_CONFIRMED", reasons)
reasons = ["The IRS never asks for gift cards.", "The debt claim is contradicted."]
callMom = ActionButton("Call Mom", "primary", @CallMom())
callIrs = ActionButton("Call the real IRS: 800-829-1040", "safe", @OpenUrl("tel:8008291040"))
${papaClaims}
${papaEvidence}
cost = CostMeter(0, 0.10, 10)
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Told to hang up"}, {name: "{{papa}}", state: "Says it's a scam"}, {name: "{{rohan}}", state: "Sent a voice note"}]`;

files["papa-SAFE_LEGIT"] = `root = Screen("safe", [headline, verdict, callIrs, evContact, evLegit, family, cost])
headline = BigMessage("Legitimate contact confirmed by your family", "Even so: call the IRS yourself at 800-829-1040. Hearth never tells you to pay.")
verdict = VerdictBanner("SAFE_LEGIT", reasons)
reasons = ["Papa marked it legitimate.", "The family confirmed through the real IRS number."]
callIrs = ActionButton("Call the real IRS: 800-829-1040", "safe", @OpenUrl("tel:8008291040"))
evContact = EvidenceCard("ev-real_contact", "The real IRS number is 800-829-1040", "IRS.gov", rContact)
rContact = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evLegit = EvidenceCard("ev-legit_crosscheck", "Legit cross-check", "Brave Search", rLegit)
rLegit = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Calling the real IRS"}, {name: "{{papa}}", state: "Confirmed via IRS"}, {name: "{{rohan}}", state: "Standing by"}]
cost = CostMeter(0, 0.10, 10)`;

files["papa-CLOSED"] = `root = Screen("safe", [headline, verdict, evOfficial, evReports, cost])
headline = BigMessage("Call ended. Mom is safe.", "Nothing was paid. You can file the report from the family iPad.")
verdict = VerdictBanner("CLOSED", reasons)
reasons = ["Mom hung up. Nothing was paid."]
evOfficial = EvidenceCard("ev-official_rules", "The IRS never asks for gift cards", "IRS.gov", rOfficial)
rOfficial = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evReports = EvidenceCard("ev-script_reports", "Known scam script reports", "Reddit", rReports)
rReports = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
cost = CostMeter(0, 0.10, 10)`;

// ---------------------------------------------------------------- ROHAN ---
files["rohan-LISTENING"] = `root = Screen("calm", [headline, family])
headline = BigMessage("Grandma might be on a scam call", "Stay close. Hearth is listening to her call.")
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Standing by"}, {name: "{{rohan}}", state: "Standing by"}]`;

const rohanActions = `voice = VoiceNoteButton("Hold to record a voice note for Grandma. It plays out loud on her TV.", "tv")
checkin = ActionButton("Check in: I'm safe", "safe", @CheckinSafe())
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Checking claims"}, {name: "{{rohan}}", state: "Ready to help"}]`;

files["rohan-INVESTIGATING"] = `root = Screen("alert", [headline, verdict, voice, checkin, family])
headline = BigMessage("Grandma is on a scam call right now.", "Send her your voice. She listens to you.")
verdict = VerdictBanner("INVESTIGATING", reasons)
reasons = ["Hearth is checking the caller's claims."]
${rohanActions}`;

files["rohan-HOLD"] = `root = Screen("alert", [headline, verdict, voice, checkin, family])
headline = BigMessage("Grandma is on a scam call right now.", "The caller wants gift cards. Send her your voice now.")
verdict = VerdictBanner("HOLD", reasons)
reasons = ["The caller demanded gift cards."]
${rohanActions}`;

files["rohan-SCAM_CONFIRMED"] = `root = Screen("danger", [headline, verdict, voice, checkin, family])
headline = BigMessage("Grandma has been told to hang up.", "Your voice note still matters. Tell her to hang up now.")
verdict = VerdictBanner("SCAM_CONFIRMED", reasons)
reasons = ["The evidence confirms it's a scam."]
${rohanActions}`;

files["rohan-SAFE_LEGIT"] = `root = Screen("safe", [headline, verdict, family])
headline = BigMessage("This call looks legitimate.", "Grandma will call the real IRS herself at 800-829-1040.")
verdict = VerdictBanner("SAFE_LEGIT", reasons)
reasons = ["Papa confirmed through the real IRS number."]
${rohanActions}`;

files["rohan-CLOSED"] = `root = Screen("safe", [headline, verdict, family])
headline = BigMessage("You're safe. Grandma hung up.", "Nothing was paid. Thank you for checking in.")
verdict = VerdictBanner("CLOSED", reasons)
reasons = ["Grandma hung up. Nothing was paid."]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Hung up · safe"}, {name: "{{papa}}", state: "Checked on Mom"}, {name: "{{rohan}}", state: "All clear"}]`;

// ----------------------------------------------------------------- IPAD ---
const ipadBoard = `claimIdentity = ClaimCard("claim-identity", "Caller is an IRS officer", "open", "Monid investigation")
claimDebt = ClaimCard("claim-debt", "You owe {{amount}} in back taxes", "open", "{{papa}} checks the IRS account")
claimPayment = ClaimCard("claim-payment", "Pay with gift cards now", "open", "Safety rule")
claimSecrecy = ClaimCard("claim-secrecy", "Do not discuss this with anyone", "open", "Safety rule")
evOfficial = EvidenceCard("ev-official_rules", "The IRS never asks for gift cards", "IRS.gov", rOfficial)
rOfficial = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evContact = EvidenceCard("ev-real_contact", "The real IRS number is 800-829-1040", "IRS.gov", rContact)
rContact = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evReports = EvidenceCard("ev-script_reports", "Known scam script reports", "Reddit", rReports)
rReports = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evAlerts = EvidenceCard("ev-recent_alerts", "Recent scam alerts", "News", rAlerts)
rAlerts = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evLegit = EvidenceCard("ev-legit_crosscheck", "Legit cross-check", "Brave Search", rLegit)
rLegit = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
timeline = Timeline(events)
events = [{t: 0, text: "Hearth is listening"}]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Checking claims"}, {name: "{{rohan}}", state: "Ready to help"}]
reportFtc = ReportDraft("FTC", ftcFields, "https://reportfraud.ftc.gov/")
ftcFields = [{k: "Type of scam", v: "Government impostor / IRS impersonation"}]
reportTigta = ReportDraft("TIGTA", tigtaFields, "https://www.treasury.gov/tigta/contact_report_scam.shtml")
tigtaFields = [{k: "Report type", v: "IRS impersonation scam (phone)"}]
cost = CostMeter(0, 0.10, 10)`;

files["ipad-LISTENING"] = `root = Screen("calm", [headline, verdict, timeline, family, cost])
headline = BigMessage("Family board", "Hearth is listening to {{name}}'s call. Claims and evidence will appear here.")
verdict = VerdictBanner("LISTENING", reasons)
reasons = ["Hearth is listening."]
timeline = Timeline(events)
events = [{t: 0, text: "Hearth is listening"}]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "On the call"}, {name: "{{papa}}", state: "Standing by"}, {name: "{{rohan}}", state: "Standing by"}]
cost = CostMeter(0, 0.10, 10)`;

files["ipad-INVESTIGATING"] = `root = Screen("alert", [headline, verdict, claimIdentity, claimDebt, claimPayment, claimSecrecy, evOfficial, evContact, evReports, evAlerts, evLegit, family, timeline, reportFtc, reportTigta, cost])
headline = BigMessage("Family board — checking the claims", "Every claim is routed to the verifier who can check it.")
verdict = VerdictBanner("INVESTIGATING", reasons)
reasons = ["Claims are being verified by Monid and the family."]
${ipadBoard}`;

files["ipad-HOLD"] = files["ipad-INVESTIGATING"].replace('BigMessage("Family board — checking the claims", "Every claim is routed to the verifier who can check it.")', 'BigMessage("Family board — HOLD", "Gift cards were demanded. Nobody pays anything while the family checks.")');

files["ipad-SCAM_CONFIRMED"] = `root = Screen("danger", [headline, verdict, claimIdentity, claimDebt, claimPayment, claimSecrecy, evOfficial, evContact, evReports, evAlerts, evLegit, family, timeline, reportFtc, reportTigta, cost])
headline = BigMessage("Confirmed scam — keep this evidence", "Reports below are pre-filled from this case and its tagged Monid runs.")
verdict = VerdictBanner("SCAM_CONFIRMED", reasons)
reasons = ["Identity contradicted by official IRS rules.", "Gift-card demand = HOLD."]
${ipadBoard}`;

files["ipad-SAFE_LEGIT"] = `root = Screen("safe", [headline, verdict, evContact, evLegit, timeline, family, cost])
headline = BigMessage("Legitimate contact confirmed by family", "Always call the IRS yourself at 800-829-1040.")
verdict = VerdictBanner("SAFE_LEGIT", reasons)
reasons = ["Papa marked it legitimate and the family confirmed via the real IRS number."]
evContact = EvidenceCard("ev-real_contact", "The real IRS number is 800-829-1040", "IRS.gov", rContact)
rContact = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evLegit = EvidenceCard("ev-legit_crosscheck", "Legit cross-check", "Brave Search", rLegit)
rLegit = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
timeline = Timeline(events)
events = [{t: 0, text: "Case timeline"}]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Calling the real IRS"}, {name: "{{papa}}", state: "Confirmed via IRS"}, {name: "{{rohan}}", state: "Standing by"}]
cost = CostMeter(0, 0.10, 10)`;

files["ipad-CLOSED"] = `root = Screen("safe", [headline, verdict, evOfficial, evReports, timeline, family, reportFtc, reportTigta, cost])
headline = BigMessage("Case closed — nothing was paid", "Your family was not alone. Reports are ready to file.")
verdict = VerdictBanner("CLOSED", reasons)
reasons = ["Martha hung up. Nothing was paid."]
evOfficial = EvidenceCard("ev-official_rules", "The IRS never asks for gift cards", "IRS.gov", rOfficial)
rOfficial = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
evReports = EvidenceCard("ev-script_reports", "Known scam script reports", "Reddit", rReports)
rReports = {provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}
timeline = Timeline(events)
events = [{t: 0, text: "Case closed"}]
family = FamilyPresence(members)
members = [{name: "{{name}}", state: "Hung up · safe"}, {name: "{{papa}}", state: "Checked on Mom"}, {name: "{{rohan}}", state: "All clear"}]
reportFtc = ReportDraft("FTC", ftcFields, "https://reportfraud.ftc.gov/")
ftcFields = [{k: "Type of scam", v: "Government impostor / IRS impersonation"}]
reportTigta = ReportDraft("TIGTA", tigtaFields, "https://www.treasury.gov/tigta/contact_report_scam.shtml")
tigtaFields = [{k: "Report type", v: "IRS impersonation scam (phone)"}]
cost = CostMeter(0, 0.10, 10)`;

// ---------------------------------------------------------------- FRAME ---
files["frame-LISTENING"] = `root = Screen("calm", [card])
card = FrameCard("Hearth is listening with you", "You are not alone. Don't pay anything yet.", "Your family is standing by")`;

files["frame-INVESTIGATING"] = `root = Screen("alert", [card])
card = FrameCard("Pause. Don't pay anything.", "Your family is checking the caller's claims right now.", "Hearth · family is here")`;

files["frame-HOLD"] = `root = Screen("alert", [card])
card = FrameCard("Don't pay anything.", "The caller asked for gift cards. Real agencies never do.", "Your family is on it.")`;

files["frame-SCAM_CONFIRMED"] = `root = Screen("safe", [card])
card = FrameCard("The IRS writes letters. It never calls.", "Hang up. Call the real IRS at 800-829-1040.", "Hearth · your family checked")`;

files["frame-SAFE_LEGIT"] = `root = Screen("calm", [card])
card = FrameCard("Call the IRS yourself.", "800-829-1040 is the real IRS number.", "Never pay with gift cards.")`;

files["frame-CLOSED"] = `root = Screen("safe", [card])
card = FrameCard("The IRS writes letters. It never calls.", "You're safe. Nothing was paid.", "Hearth · your family checked")`;

// Scam-weather card template (filled by the scheduler).
files["frame-weather"] = `root = Screen("calm", [card])
card = FrameCard("{{weatherHeadline}}", "{{weatherBody}}", "Hearth · Scam Weather this week")`;

for (const [name, content] of Object.entries(files)) {
  // The parser's Receipt prop expects a Receipt component ref; the live renderer replaces it with billing data.
  const patched = content
    .trim()
    .replaceAll(
      '{provider: "Monid", cost: 0, runId: "live", state: "fixture-not-billed"}',
      'Receipt("Monid", 0, "live", "fixture-not-billed")',
    );
  writeFileSync(join(outDir, `${name}.oui`), patched + "\n");
}
console.log(`wrote ${Object.keys(files).length} fallback .oui files to server/src/ui/fallbacks`);
