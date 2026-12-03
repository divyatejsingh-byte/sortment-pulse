/**
 * Step 02: sector-specific bottlenecks for the three sectors Sortment targets first.
 *
 * Each entry is a structured, written-by-hand HYPOTHESIS about where a lean (1 to 4 person) marketing or operations team in that sector
 * loses time or revenue, and where Sortment could help. They are labelled "AI-synthesized estimate" in the UI: they are reasoning about how
 * these firms work, not facts read from a source, and they contain no statistics, prices or competitor claims.
 *
 * What CAN be checked is shown beside them: `themes` names the kinds of rival-tool complaint (from the stored, linked review quotes)
 * that point at the same problem. The component counts those stored quotes; a bottleneck with none simply shows no corroboration.
 *
 * Pure module (no database, no network): safe in client code and in Demo Mode.
 */
import type { SectorId } from "./market-narrative";

export interface Bottleneck {
  id: string;
  /** Short name of the bottleneck. */
  title: string;
  /** Who feels it, in the firm. */
  who: string;
  /** What happens, in the firm's own workflow. */
  whatHappens: string;
  /** Why a 1 to 4 person team does not fix it on its own. */
  whyStuck: string;
  /** Where Sortment fits, always with a human sign-off. */
  sortmentFit: string;
  /** Rival-tool complaint themes (see THEME_LABEL in market-narrative) that corroborate this, when stored review quotes exist. */
  themes: string[];
}

export interface SectorBottlenecks {
  sector: SectorId;
  /** One line on the data these firms already hold and the cycle that repeats. */
  dataAndCycle: string;
  items: Bottleneck[];
}

export const SECTOR_BOTTLENECKS: Record<SectorId, SectorBottlenecks> = {
  legal: {
    sector: "legal",
    dataAndCycle: "Client and matter records sit in a practice-management system; matters open and close, and some come back (renewals, estate reviews, new disputes).",
    items: [
      {
        id: "intake-leak",
        title: "Inquiries wait too long for a first reply",
        who: "Managing attorney or office manager",
        whatHappens: "A web form, call or referral becomes a note in an inbox or a row in a sheet. The first reply depends on whoever is free, and a follow-up often never happens.",
        whyStuck: "There is no marketing hire. The attorney is billing, and the intake steps live in several places (email, phone notes, the case system).",
        sortmentFit: "Draft a first reply and a short follow-up from the inquiry, for the attorney to approve before anything is sent.",
        themes: ["implementation_time", "syncing_issues"],
      },
      {
        id: "past-clients",
        title: "Past clients are never contacted again",
        who: "Managing attorney",
        whatHappens: "Closed matters stay closed. Clients who would need a review, an update or a new matter hear nothing until they search for a firm again.",
        whyStuck: "The client list is inside the case system and nobody exports it, segments it and writes to it on a schedule.",
        sortmentFit: "Work from the data the firm already holds (read in place, not copied) to propose who is due a check-in and draft the note, with attorney sign-off.",
        themes: ["syncing_issues", "shelfware"],
      },
      {
        id: "referral-sources",
        title: "Referral sources are not tracked or thanked",
        who: "Partner or business-development lead",
        whatHappens: "Other professionals send work, but who sent what, and when someone last wrote to them, is kept in memory.",
        whyStuck: "A referral relationship is personal, so it is handled informally and nothing reminds anyone.",
        sortmentFit: "Keep a simple referral-source list and suggest a timely, personal note for a human to send.",
        themes: ["steep_learning_curve"],
      },
      {
        id: "ad-rules",
        title: "Every message needs a careful review",
        who: "Attorney responsible for the firm's communications",
        whatHappens: "Attorney advertising and client-communication rules differ by jurisdiction, so campaign text has to be read by an attorney before it goes out. Firms avoid campaigns to avoid that review.",
        whyStuck: "Review is a manual step with no place in most email tools, so it is skipped or slows everything down.",
        sortmentFit: "Make the human approval the product: every email is held until an attorney approves it, and each claim is shown with its source. Confirm the rules for your jurisdictions with counsel.",
        themes: ["poor_deliverability"],
      },
    ],
  },
  tax_accounting: {
    sector: "tax_accounting",
    dataAndCycle: "Client returns, engagement letters and contact details sit in tax or practice software; the work follows a yearly cycle with a heavy filing season and a quiet period.",
    items: [
      {
        id: "busy-season",
        title: "Outreach stops exactly when clients are most engaged",
        who: "Partner or firm administrator",
        whatHappens: "During filing season there is no time to write to anyone. Before and after it, messages go out in bursts or not at all.",
        whyStuck: "The same few people prepare returns and run marketing, and the season takes every hour.",
        sortmentFit: "Prepare the season's reminders and updates ahead of time, scheduled for approval, so the calendar keeps moving without extra hours.",
        themes: ["implementation_time"],
      },
      {
        id: "doc-chasing",
        title: "Chasing documents by hand",
        who: "Staff accountant or office manager",
        whatHappens: "Each client is asked again, one by one, for missing forms and signatures. Reminders are typed or pasted from an old email.",
        whyStuck: "Workflow tools track the task, but they rarely write personal, well-timed reminders in the firm's own voice.",
        sortmentFit: "Draft the reminder for each client from what is still missing, for a person to approve.",
        themes: ["syncing_issues", "steep_learning_curve"],
      },
      {
        id: "off-season",
        title: "Planning and advisory work is not offered to the client base",
        who: "Partner",
        whatHappens: "Existing clients could use planning, bookkeeping or advisory help, but the offer is made only when someone remembers.",
        whyStuck: "Knowing who qualifies means reading client records, and nobody has the time to do that outside the season.",
        sortmentFit: "Read the client data where it lives, suggest who may fit which service and draft a short note for the partner to approve.",
        themes: ["shelfware", "syncing_issues"],
      },
      {
        id: "deadline-notes",
        title: "Deadline and rule updates are written from scratch each time",
        who: "Partner or senior accountant",
        whatHappens: "When a deadline or rule changes, a client note is written by hand, or a general update goes to everyone.",
        whyStuck: "Each note must be correct, so it is reviewed line by line; that review is not built into the usual tools.",
        sortmentFit: "Draft the note and hold it for the accountant's sign-off; nothing is sent without it.",
        themes: ["poor_deliverability"],
      },
    ],
  },
  advisory: {
    sector: "advisory",
    dataAndCycle: "Entity, filing and engagement records sit in an order system, a spreadsheet or a CRM; many services recur on fixed dates (annual filings, renewals, reviews).",
    items: [
      {
        id: "renewal-cycle",
        title: "Recurring filings and renewals are reminded by hand",
        who: "Operations lead or account manager",
        whatHappens: "Each client's due dates are tracked in a sheet, and reminders are sent when someone looks at it.",
        whyStuck: "The dates sit in an order system or spreadsheet that the email tool cannot read, so the two are kept in step by hand.",
        sortmentFit: "Read the dates in place and draft the reminder for each client ahead of the due date, for approval.",
        themes: ["syncing_issues", "implementation_time"],
      },
      {
        id: "after-formation",
        title: "Clients go quiet after the first service",
        who: "Account manager",
        whatHappens: "A client buys a formation or a single filing, then hears nothing, so the next service (compliance, renewals, advisory) is bought elsewhere or not at all.",
        whyStuck: "Follow-up sequences need someone to build and maintain them, and the team is busy fulfilling orders.",
        sortmentFit: "Draft a light follow-up after each completed service, matched to what the client bought, for a person to approve.",
        themes: ["shelfware", "steep_learning_curve"],
      },
      {
        id: "regulation-notes",
        title: "Rule changes reach clients late",
        who: "Compliance or advisory lead",
        whatHappens: "When a requirement changes, the team writes a client note from scratch, or sends a general update to everyone.",
        whyStuck: "The note has to be accurate, so it waits for a specialist, and the specialist is also doing client work.",
        sortmentFit: "Draft the note per client segment, show where each claim comes from, and hold it for the specialist's sign-off.",
        themes: ["poor_deliverability"],
      },
      {
        id: "siloed-data",
        title: "Client data lives in several unconnected places",
        who: "Operations lead",
        whatHappens: "Orders, contacts and notes are split between a system, a CRM and spreadsheets, so no one sees a whole client.",
        whyStuck: "Joining them means copying data between tools, which a small team avoids, and a copy raises its own data-handling questions.",
        sortmentFit: "Read the data where it sits (zero-copy), so there is no new copy to protect, and keep a person in charge of approval.",
        themes: ["syncing_issues"],
      },
    ],
  },
};

/** Stored review-quote evidence for one bottleneck: how many linked quotes carry one of its themes, and the first few sources. */
export interface QuoteEvidence { count: number; sources: { label: string; url: string }[] }
export function evidenceFor(b: Bottleneck, quotes: { theme: string; source: string; source_url: string }[]): QuoteEvidence {
  const hit = quotes.filter((q) => q.source_url && b.themes.includes(q.theme));
  const sources: QuoteEvidence["sources"] = [];
  for (const q of hit) if (!sources.some((s) => s.url === q.source_url) && sources.length < 3) sources.push({ label: q.source || "source", url: q.source_url });
  return { count: hit.length, sources };
}
