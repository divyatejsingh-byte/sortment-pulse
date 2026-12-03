// Why an industry suits Sortment, in three plain-English parts. Pure TypeScript (no server imports) so screens and the assistant route can both use it.
//
// These are Sortment's own fit rubric: a reasoned hypothesis about the industry, not a statistic taken from a source.
// They are therefore always shown with the "AI-synthesized estimate" badge. Industries we have no written rationale for get a generic one
// (or a Gemini-written one from the assistant route), clearly marked as such.

export interface FitParts {
  /** 1. Client data and the recurring cycle: why the client roster is worth marketing to again. */
  data: string;
  /** 2. Team and stack bottleneck: why a lean marketing team struggles to use the data. */
  team: string;
  /** 3. Governance fit: why zero-copy warehouse use and human sign-off land with this industry's decision makers. */
  governance: string;
}
export interface IndustryFit extends FitParts {
  /** curated = written by us for a known industry; generic = nothing specific known; ai = written by Gemini for this suggestion */
  basis: "curated" | "generic" | "ai";
}

const GOV_SHARED = "Sortment works on the data already in the firm's own warehouse without copying it, and every message waits for a partner's sign-off before it is sent.";

const CURATED: { match: RegExp; fit: FitParts }[] = [
  {
    match: /\b(legal|law|attorney|lawyer)\b/i,
    fit: {
      data: "Law firms hold years of matter and client records, and clients come back for new matters, renewals and referrals. Filing deadlines and year-end work give natural moments to reach existing clients again.",
      team: "Marketing is usually one to four people. Client data sits in practice-management tools such as Clio or MyCase, billing systems and spreadsheets, so building an audience often needs someone who can write SQL or run exports.",
      governance: `Partners approve anything sent in the firm's name and care where client data lives. ${GOV_SHARED}`,
    },
  },
  {
    match: /\b(tax|taxation|accounting|accountant|cpa|bookkeep)/i,
    fit: {
      data: "Accounting and tax firms serve the same clients every year, so the roster repeats on a fixed cycle. The quiet months after filing season are a natural time to offer advisory work to clients the firm already knows.",
      team: "Marketing teams are lean, often one to four people, while client data is split across tools such as TaxDome, Karbon, CCH and QuickBooks plus spreadsheets. Pulling a clean audience from them by hand is slow.",
      governance: `Client financial data is sensitive and partners sign off on outreach. ${GOV_SHARED}`,
    },
  },
  {
    match: /\b(compliance|advisory|entity|formation|registered agent|regulatory|corporate services)\b/i,
    fit: {
      data: "Annual reports, registered-agent renewals and filing deadlines recur by design, and abandoned or lapsing filings are clear signals for a timely message to a client who already trusts the firm.",
      team: "These firms run lean marketing teams. Orders, entities and renewals live in an order system and spreadsheets, so lifecycle campaigns need data work that a small team cannot spare.",
      governance: `Compliance buyers expect an audit trail and a named approver for anything that goes to clients. ${GOV_SHARED}`,
    },
  },
  {
    match: /\b(financial advis|wealth|insurance|investment advis|planner)\b/i,
    fit: {
      data: "Annual reviews and policy renewals recur by design, and household and account records show who is due for a conversation, so the client roster has steady cross-sell and retention moments.",
      team: "Agencies and advisory practices usually run marketing with one to four people. Client data is held in an agency-management system or CRM plus spreadsheets, which is hard for a small team to turn into audiences.",
      governance: `Regulated advisers need a compliance-style review of client messages. ${GOV_SHARED}`,
    },
  },
];

const GENERIC: FitParts = {
  data: "We have no written view of this industry yet. As a rule, it suits Sortment when clients return on a repeat cycle (renewals, annual work, seasonal demand), because that gives many natural reasons to reach the same people again.",
  team: "It suits Sortment when the marketing team is small, one to four people, and customer data is spread across industry software and spreadsheets that are hard to query without SQL.",
  governance: `It suits Sortment when decision makers want control over client data and over what is sent in their name. ${GOV_SHARED}`,
};

/** The fit rationale for an industry label. `ai` supplies a Gemini-written one for a suggestion we have no curated text for. */
export function industryFit(label: string, ai?: FitParts | null): IndustryFit {
  for (const c of CURATED) if (c.match.test(label)) return { ...c.fit, basis: "curated" };
  if (ai && ai.data && ai.team && ai.governance) return { ...ai, basis: "ai" };
  return { ...GENERIC, basis: "generic" };
}

/** Whether we hold a curated rationale (so no AI call is needed to explain this industry). */
export const hasCuratedFit = (label: string) => CURATED.some((c) => c.match.test(label));
