import { action, createLibrary, defineAction, defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { STATUSES, type GenRole } from "../types";

/**
 * Server-side mirror of the OpenUI component library (names + props only; no React).
 * The browser defines the real components in web/src/openui/library.tsx with identical zod schemas.
 * Per-role libraries are derived with `library.extend({ components: { remove: [...] } })`.
 */

const FlagKind = z.enum(["urgency", "secrecy", "payment", "threat", "authority"]);
const ClaimStatus = z.enum(["open", "checking", "contradicted", "supported", "unverifiable"]);
const ReceiptState = z.enum(["billed", "cached-not-charged", "pending", "timeout-may-have-charged", "fixture-not-billed"]);
const ReceiptProps = z.object({
  provider: z.string(),
  cost: z.number(),
  runId: z.string(),
  state: ReceiptState,
});
const VerdictEnum = z.enum(STATUSES as [string, ...string[]]);
const Tone = z.enum(["calm", "alert", "danger", "safe"]);

const noop = () => null;

export const BigMessage = defineComponent({
  name: "BigMessage",
  description: "Large calm headline and optional subtitle. One idea per screen.",
  props: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    lang: z.string().optional(),
  }),
  component: noop,
});

export const LiveTranscript = defineComponent({
  name: "LiveTranscript",
  description: "Live call transcript bound to the case; words in `highlight` turn red as they are heard.",
  props: z.object({
    bindsTo: z.literal("transcript").optional(),
    highlight: z.array(z.string()).optional(),
  }),
  component: noop,
});

export const RedFlagList = defineComponent({
  name: "RedFlagList",
  description: "Scam warning phrases detected in the call by deterministic rules.",
  props: z.object({
    flags: z.array(z.object({ phrase: z.string(), kind: FlagKind })),
  }),
  component: noop,
});

export const ClaimCard = defineComponent({
  name: "ClaimCard",
  description: "One claim from the call with its live verification status. claimId must come from the case summary.",
  props: z.object({
    claimId: z.string(),
    text: z.string(),
    status: ClaimStatus,
    verifierLabel: z.string(),
  }),
  component: noop,
});

export const Receipt = defineComponent({
  name: "Receipt",
  description: "Receipt for one Monid run, filled from billing data.",
  props: ReceiptProps,
  component: noop,
});

export const EvidenceCard = defineComponent({
  name: "EvidenceCard",
  description: "One piece of outside evidence with its Monid receipt. evidenceId must come from the case summary.",
  props: z.object({
    evidenceId: z.string(),
    summary: z.string(),
    source: z.string().optional(),
    // Display fallback only: the live receipt always comes from the case/billing data. The model
    // usually passes a `Receipt(...)` ref here, so accept either an object or that component ref.
    receipt: z.any().optional(),
  }),
  component: noop,
});

export const ActionButton = defineComponent({
  name: "ActionButton",
  description: "A big tap/click button. Writes an @Action as its third argument.",
  props: z.object({
    label: z.string(),
    variant: z.enum(["primary", "danger", "safe"]),
    action: action().optional(),
  }),
  component: noop,
});

export const CheckTask = defineComponent({
  name: "CheckTask",
  description: "A claim only this family member can check, shown as a short checklist.",
  props: z.object({
    title: z.string(),
    steps: z.array(z.string()),
    doneAction: action().optional(),
  }),
  component: noop,
});

export const SimulatedLookup = defineComponent({
  name: "SimulatedLookup",
  description: "Clearly-labelled SIMULATED account lookup card; the person taps to reveal the value.",
  props: z.object({
    title: z.string(),
    label: z.string(),
    value: z.string(),
    disclaimer: z.string(),
  }),
  component: noop,
});

export const VoiceNoteButton = defineComponent({
  name: "VoiceNoteButton",
  description: "Hold-to-record voice note that plays on grandma's TV.",
  props: z.object({
    prompt: z.string(),
    target: z.literal("tv"),
  }),
  component: noop,
});

export const VerdictBanner = defineComponent({
  name: "VerdictBanner",
  description: "Current verdict and the code-computed reasons. Numbers and reasons are supplied live by the case.",
  props: z.object({
    verdict: VerdictEnum,
    reasons: z.array(z.string()),
  }),
  component: noop,
});

export const StepCountdown = defineComponent({
  name: "StepCountdown",
  description: "Countdown timer for one urgent step, e.g. Hang up now.",
  props: z.object({
    label: z.string(),
    seconds: z.number(),
  }),
  component: noop,
});

export const FamilyPresence = defineComponent({
  name: "FamilyPresence",
  description: "Who is here and what each family member is doing right now (live from the case).",
  props: z.object({
    members: z.array(z.object({ name: z.string(), state: z.string() })),
  }),
  component: noop,
});

export const Timeline = defineComponent({
  name: "Timeline",
  description: "Chronological case timeline (code supplies the live events).",
  props: z.object({
    events: z.array(z.object({ t: z.number(), text: z.string() })),
  }),
  component: noop,
});

export const ReportDraft = defineComponent({
  name: "ReportDraft",
  description: "Pre-filled FTC or TIGTA scam report draft; fields are filled live from the case.",
  props: z.object({
    agency: z.enum(["FTC", "TIGTA"]),
    fields: z.array(z.object({ k: z.string(), v: z.string() })),
    url: z.string(),
  }),
  component: noop,
});

export const CostMeter = defineComponent({
  name: "CostMeter",
  description: "Monid spend for this case against its budget, with wallet balance (live from the case).",
  props: z.object({
    spent: z.number(),
    budget: z.number(),
    wallet: z.number().optional(),
  }),
  component: noop,
});

export const MonidTimeline = defineComponent({
  name: "MonidTimeline",
  description: "Monid discover → inspect → run → webhook timeline (live from the case).",
  props: z.object({
    steps: z.array(
      z.object({
        need: z.string(),
        phase: z.enum(["discover", "inspect", "run", "webhook"]),
        provider: z.string().optional(),
        price: z.number().optional(),
        ms: z.number().optional(),
      }),
    ),
  }),
  component: noop,
});

export const CodePane = defineComponent({
  name: "CodePane",
  description: "Shows the generated OpenUI Lang for a role.",
  props: z.object({
    role: z.string(),
    oui: z.string(),
  }),
  component: noop,
});

export const FrameCard = defineComponent({
  name: "FrameCard",
  description: "Photo-frame card, 1280x800, huge type, no buttons. At most 15 words.",
  props: z.object({
    headline: z.string(),
    body: z.string(),
    footer: z.string().optional(),
  }),
  component: noop,
});

export const Screen = defineComponent({
  name: "Screen",
  description: "Root of every Hearth screen. tone sets the palette: calm, alert, danger or safe.",
  props: z.object({
    tone: Tone,
    children: z.array(
      z.union([
        BigMessage.ref,
        LiveTranscript.ref,
        RedFlagList.ref,
        ClaimCard.ref,
        EvidenceCard.ref,
        ActionButton.ref,
        CheckTask.ref,
        SimulatedLookup.ref,
        VoiceNoteButton.ref,
        VerdictBanner.ref,
        StepCountdown.ref,
        FamilyPresence.ref,
        Timeline.ref,
        ReportDraft.ref,
        CostMeter.ref,
        MonidTimeline.ref,
        CodePane.ref,
        FrameCard.ref,
        Receipt.ref,
      ]),
    ),
  }),
  component: noop,
});

// ---- Custom actions (BUILD_SPEC §8) ---------------------------------------
export const StartCase = defineAction({ name: "StartCase", description: "Start a new Hearth case (grandma's big button)", params: z.object({}) });
export const BalanceChecked = defineAction({ name: "BalanceChecked", description: "Papa checked the IRS balance; amount is the balance due in dollars", params: z.object({ amount: z.number() }) });
export const VerdictScam = defineAction({ name: "VerdictScam", description: "Papa's verdict: this is a scam", params: z.object({}) });
export const VerdictLegit = defineAction({ name: "VerdictLegit", description: "Papa marks the contact legitimate (SAFE_LEGIT still needs ConfirmRealIrs)", params: z.object({}) });
export const ConfirmRealIrs = defineAction({ name: "ConfirmRealIrs", description: "Family confirmed through the real IRS number 800-829-1040", params: z.object({}) });
export const ApproveMonid = defineAction({ name: "ApproveMonid", description: "Papa approves an extra Monid investigation need", params: z.object({ runPlanId: z.string() }) });
export const CheckinSafe = defineAction({ name: "CheckinSafe", description: "Rohan checks in: I'm safe", params: z.object({}) });
export const SendVoiceNote = defineAction({ name: "SendVoiceNote", description: "Open the voice-note recorder for grandma's TV", params: z.object({}) });
export const EndCallConfirmed = defineAction({ name: "EndCallConfirmed", description: "Grandma confirms she hung up the call", params: z.object({}) });
export const CallMom = defineAction({ name: "CallMom", description: "Call Mom's phone", params: z.object({}) });

export const baseLibrary = createLibrary({
  id: "hearth",
  root: "Screen",
  components: [
    Screen,
    BigMessage,
    LiveTranscript,
    RedFlagList,
    ClaimCard,
    EvidenceCard,
    Receipt,
    ActionButton,
    CheckTask,
    SimulatedLookup,
    VoiceNoteButton,
    VerdictBanner,
    StepCountdown,
    FamilyPresence,
    Timeline,
    ReportDraft,
    CostMeter,
    MonidTimeline,
    CodePane,
    FrameCard,
  ],
  actions: [StartCase, BalanceChecked, VerdictScam, VerdictLegit, ConfirmRealIrs, ApproveMonid, CheckinSafe, SendVoiceNote, EndCallConfirmed, CallMom],
  componentGroups: [
    {
      name: "Core",
      components: ["Screen", "BigMessage", "VerdictBanner", "FamilyPresence"],
      notes: ["- `root = Screen(tone, [children])` is always the entry statement.", "- Data-bound components (LiveTranscript, RedFlagList, ClaimCard, EvidenceCard, VerdictBanner, FamilyPresence, Timeline, ReportDraft, CostMeter, MonidTimeline) read live case state by id; you choose which to show, the code supplies every number and fact."],
    },
    {
      name: "Evidence & claims",
      components: ["LiveTranscript", "RedFlagList", "ClaimCard", "EvidenceCard", "Receipt"],
      notes: ["- Use ONLY claim ids and evidence ids listed in the case summary.", "- EvidenceCard's receipt fields are display fallbacks; the live receipt always comes from the case."],
    },
    {
      name: "Actions & tasks",
      components: ["ActionButton", "CheckTask", "SimulatedLookup", "VoiceNoteButton", "StepCountdown"],
      notes: ["- Every action is an @Action(...) reference, e.g. @EndCallConfirmed() or Action([@BalanceChecked(0), @VerdictScam()]).", "- Never invent actions; use only the available steps listed below."],
    },
    {
      name: "Family board & console",
      components: ["Timeline", "ReportDraft", "CostMeter", "MonidTimeline", "CodePane", "FrameCard"],
      notes: ["- FrameCard is for the photo frame: headline, body, optional footer, no buttons, at most 15 words total."],
    },
  ],
});

/** Components each generation role is allowed to use (everything else is removed via library.extend). */
export const ROLE_COMPONENTS: Record<GenRole, string[]> = {
  tv: ["BigMessage", "LiveTranscript", "RedFlagList", "EvidenceCard", "Receipt", "ActionButton", "VerdictBanner", "StepCountdown", "FamilyPresence"],
  "gma-phone": ["BigMessage", "ActionButton", "VerdictBanner", "FamilyPresence", "StepCountdown"],
  papa: ["BigMessage", "LiveTranscript", "RedFlagList", "ClaimCard", "EvidenceCard", "Receipt", "ActionButton", "CheckTask", "SimulatedLookup", "VerdictBanner", "CostMeter", "FamilyPresence"],
  rohan: ["BigMessage", "ActionButton", "VoiceNoteButton", "VerdictBanner", "StepCountdown", "FamilyPresence"],
  ipad: ["BigMessage", "ClaimCard", "EvidenceCard", "Receipt", "VerdictBanner", "FamilyPresence", "Timeline", "ReportDraft", "CostMeter", "FrameCard"],
  frame: ["BigMessage", "FrameCard"],
};

const ALL_COMPONENTS = Object.keys(baseLibrary.components);

const roleLibCache = new Map<GenRole, ReturnType<typeof createLibrary>>();

export function libraryForRole(role: GenRole) {
  const cached = roleLibCache.get(role);
  if (cached) return cached;
  const allowed = new Set(["Screen", ...ROLE_COMPONENTS[role]]);
  const remove = ALL_COMPONENTS.filter((name) => !allowed.has(name));
  const lib = baseLibrary.extend({
    components: {
      remove,
      // Drop console-only components from the prompt groups too (extend handles unions; groups are rebuilt by prompt()).
    },
  });
  roleLibCache.set(role, lib);
  return lib;
}

export const ACTION_NAMES = baseLibrary.actions ? Object.keys(baseLibrary.actions) : [];
