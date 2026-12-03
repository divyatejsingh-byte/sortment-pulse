import { Type } from "@google/genai";
import { db, parseJSON } from "./db";
import { geminiJSON, hasGemini } from "./gemini";
import { getIcp } from "./icp";
import { NICHES } from "../config/industry-map";
import { competitorForTools } from "./competitors";
import { strictMode } from "./strict";
import { ungroundedFigures } from "./ground";
import { DraftOut } from "./types";

export const DRAFT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    subject_line: { type: Type.STRING },
    email_body: { type: Type.STRING },
    industry_angle_used: { type: Type.STRING },
    client_hook_used: { type: Type.STRING },
    evidence_urls: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["subject_line", "email_body", "industry_angle_used", "client_hook_used", "evidence_urls"],
};

const SYSTEM = `You write cold emails for Sortment, an AI-native lifecycle marketing and customer data platform for US service enterprises. It sits on top of existing data (or rebuilds the CRM from emails/spreadsheets) with zero migration, automates lifecycle outreach, and syncs high-LTV profiles to Meta/Google to lower CAC.
Structure, in this order, one or two sentences each: (1) a hook: a real, recent, specific trigger about THIS firm taken from the evidence or analyst context (a new office, practice expansion, lateral partner hire, merger or technology signal), never a generic opener such as "I hope this finds you well"; (2) an industry and peer correlation: link that hook to a trend among mid-market firms in their sector (for example multi-office firms that struggle to cross-sell across siloed practice-management records without data engineers), stated as a general pattern and not a claim about the reader; (3) Sortment value and governance: Sortment activates the data already in their warehouse without SQL bottlenecks, and partner sign-off stays mandatory; (4) a low-friction CTA: a brief 15-minute diagnostic conversation or warehouse walkthrough, never a hard demo pitch.
Rules: plain text, under 110 words in the body, conversational, one specific idea. NO buzzwords (no 'revolutionize', 'leverage', 'synergy', 'cutting-edge', 'AI-powered', 'streamline', 'unlock'), no bullet lists, no emojis, no fake familiarity, no claims of results or customers you can't support. Only reference facts present in the provided evidence or in the analyst-provided context (treat that context as true and, when present, use it as the PRIMARY hook; if it describes a warm intro or relationship, mention it naturally). If a COMPETITIVE ANGLE is provided, weave its idea in subtly as a benefit for the reader; NEVER name, compare against, or criticize any competitor or product, and never mention that you were given an angle. Start with "Hi <first name>,". Sign off with the sender name only. evidence_urls must be chosen only from the URLs provided.`;

export function wordCount(s: string) {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

function mockDraft(c: {
  name: string; vertical: string | null; locations: number | null; tools: string[]; hook: string | null; custom?: string | null; wedge?: string | null;
}, first: string, sender: string, urls: string[], verticalLabel: string): DraftOut {
  const wedgeLine = c.wedge?.trim().split(/(?<=[.!?])\s+/)[0];
  const customHook = c.custom?.trim().split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]+$/, "").slice(0, 200);
  const ALIAS: Record<string, string> = { accounting: "accounting_tax", taxation: "accounting_tax", legal: "legal_compliance", compliance: "legal_compliance" };
  const v = ALIAS[c.vertical ?? ""] ?? c.vertical ?? "other";
  const locs = c.locations ? `${c.locations} locations` : "multiple locations";
  const stack = c.tools.filter((t) => t !== "Spreadsheets").slice(0, 2).join(" and ");
  const hookLine = customHook
    ? `${customHook}.`
    : c.hook
    ? `Saw the news: ${c.hook.replace(/\s*\(https?:[^)]*\)/, "").replace(/^[A-Za-z]{3} \d{4} - /, "").replace(/\.+$/, "").slice(0, 140)}.`
    : `Running ${locs} means customer data ends up in a lot of places.`;
  const mid: Record<string, string> = {
    accounting_tax: `Most firms we talk to lose their clients between tax seasons and end up with a second advisory list in a spreadsheet that goes stale. We build the client profile from ${stack || "the data you already have"}, so advisory offers reach the right clients without a second list.`,
    legal_compliance: `The costly drop-offs are usually abandoned intakes and missed renewals. We trigger follow-ups from the data you already have, no migration, so those people get a nudge at the right moment.`,
    pe_aggregator: `With several acquired brands, each usually keeps its own list and tools. We sit on top of ${stack || "what each brand already uses"}, unify the customer profiles, and push your best-LTV customers to Meta and Google, no CRM rip-and-replace.`,
    home_services_trades: `Reactivating past customers before peak season and renewing service plans is mostly a data problem. We work off ${stack || "your existing records"} as-is and send high-LTV households to Meta and Google to bring ad costs down.`,
    hospitality: `We use the reservation and email data you already have to bring repeat guests back across locations, and sync your best guests to ad platforms.`,
    wellness_medspa: `Rebooking clients on their treatment cycle across locations is mostly a data problem. We work from your existing booking data, no migration.`,
    other: `We build lifecycle outreach from the customer data you already have, with no migration.`,
  };
  const body = `Hi ${first},\n\n${hookLine} ${mid[v] ?? mid.other}${wedgeLine ? ` ${wedgeLine}` : ""}\n\nWorth a 15-minute look at how it would work for ${c.name}?\n\n${sender}`;
  return {
    subject_line: c.locations ? `${c.name}: ${locs}, one customer list` : `${c.name}: one customer list`,
    email_body: body,
    industry_angle_used: `${verticalLabel} lifecycle`,
    client_hook_used: customHook || c.hook || locs,
    evidence_urls: urls.slice(0, 3),
  };
}

export async function draftEmail(companyId: string, feedback?: string): Promise<{ draft: DraftOut; mode: "gemini" | "mock"; competitor: string | null }> {
  if (strictMode() && !hasGemini())
    throw new Error("Real-data mode: writing emails needs GEMINI_API_KEY. Template drafts make generic claims that are not about this company.");
  const company = await db.company.findUniqueOrThrow({
    where: { id: companyId },
    include: { snapshots: true, contacts: { where: { isPrimary: true } } },
  });
  const icp = await getIcp();
  // Industry-search leads carry their industry's own context (config/industry-map.ts) when it is not one of the ICP verticals.
  const niche = NICHES.find((n) => n.key === company.vertical);
  const vert =
    icp.target_verticals.find((v) => v.key === company.vertical) ??
    (niche ? { key: niche.key, label: niche.label, industry_context_prompt: niche.why } : undefined) ??
    icp.target_verticals.find((v) => v.key === "other") ?? icp.target_verticals[0];
  const contact = company.contacts[0];
  const first = contact?.name.split(" ")[0] ?? "there";
  const sender = process.env.SENDER_NAME || "Alex";
  const tools = parseJSON<string[]>(company.detectedTools, []);
  // Competitive angle: if the prospect runs a tool we benchmark, reuse that competitor's Sortment wedge (never its name).
  const comp = await competitorForTools(tools);
  const urls = company.snapshots.filter((s) => s.kind !== "news" || s.url).map((s) => s.url);
  const evidence = company.snapshots.map((s) => `[${s.kind}] ${s.url}\n${s.text.slice(0, 1200)}`).join("\n\n").slice(0, 9000);

  let draft: DraftOut;
  let mode: "gemini" | "mock" = "mock";
  if (hasGemini()) {
    const prompt = `Industry context (vertical: ${vert.label}):\n${vert.industry_context_prompt}\n\nClient context:\n- Company: ${company.name} (${company.domain})\n- Estimated locations: ${company.estimatedLocations ?? "unknown"}\n- Detected tools: ${tools.join(", ") || "none detected"}\n- Marketing team signal: ${company.marketingTeamSize ?? "unknown"}\n- News hook: ${company.newsHook || "none"}\n${company.customContext ? `- PRIMARY HOOK (analyst-provided context): ${company.customContext}\n` : ""}${comp ? `- COMPETITIVE ANGLE (weave in subtly as a benefit; do not name or criticize any competitor): ${comp.wedge}\n` : ""}- Recipient: ${contact ? `${contact.name}, ${contact.role}` : "unknown"} (first name: ${first})\n- Sender name: ${sender}\n\nAvailable evidence URLs: ${urls.join(" | ") || "none (use only the analyst-provided context)"}\n\nEvidence text:\n${evidence}\n${feedback ? `\nReviewer feedback to apply: ${feedback}\n` : ""}\nWrite the email.`;
    draft = await geminiJSON<DraftOut>({ system: SYSTEM, prompt, schema: DRAFT_SCHEMA, temperature: 0.7 });
    if (wordCount(draft.email_body) >= 120) {
      draft = await geminiJSON<DraftOut>({
        system: SYSTEM,
        prompt: `${prompt}\n\nYour previous body was ${wordCount(draft.email_body)} words. Rewrite under 100 words.`,
        schema: DRAFT_SCHEMA,
        temperature: 0.5,
      });
    }
    // Every figure in the email must exist in the evidence it was written from; otherwise rewrite once, then refuse.
    const ctx = [evidence, company.customContext ?? "", company.newsHook ?? "", company.headcountBand ?? "", String(company.estimatedLocations ?? ""), tools.join(" ")].join("\n");
    let bad = ungroundedFigures(`${draft.subject_line} ${draft.email_body}`, ctx);
    if (bad.length) {
      draft = await geminiJSON<DraftOut>({ system: SYSTEM, prompt: `${prompt}\n\nYour previous draft used figures that are not in the evidence (${bad.join(", ")}). Rewrite WITHOUT any figure that is not in the evidence.`, schema: DRAFT_SCHEMA, temperature: 0.4 });
      bad = ungroundedFigures(`${draft.subject_line} ${draft.email_body}`, ctx);
      if (bad.length) throw new Error(`Draft rejected: it contained figures not found in the evidence (${bad.join(", ")}). Nothing was saved.`);
    }
    draft.evidence_urls = (draft.evidence_urls ?? []).filter((u) => urls.includes(u));
    if (!draft.evidence_urls.length) draft.evidence_urls = urls.slice(0, 3);
    mode = "gemini";
  } else {
    draft = mockDraft({ name: company.name, vertical: company.vertical, locations: company.estimatedLocations, tools, hook: company.newsHook, custom: company.customContext, wedge: comp?.wedge }, first, sender, urls, vert.label);
  }

  // Never rewrite an email that has been (or is being) sent: the stored text must stay the text the prospect received.
  const prior = await db.draft.findUnique({ where: { companyId }, select: { sentAt: true, sendMode: true } });
  if (prior?.sentAt || prior?.sendMode === "sending") throw new Error("Already sent (or being sent); the stored email is not changed.");
  await db.draft.upsert({
    where: { companyId },
    create: {
      companyId,
      contactId: contact?.id ?? null,
      competitorUsed: comp?.name ?? null,
      subject: draft.subject_line,
      body: draft.email_body,
      industryAngle: draft.industry_angle_used,
      clientHook: draft.client_hook_used,
      evidenceUrls: JSON.stringify(draft.evidence_urls),
      source: mode,
    },
    // Regenerating always resets human approval.
    update: {
      contactId: contact?.id ?? null,
      competitorUsed: comp?.name ?? null,
      subject: draft.subject_line,
      body: draft.email_body,
      industryAngle: draft.industry_angle_used,
      clientHook: draft.client_hook_used,
      evidenceUrls: JSON.stringify(draft.evidence_urls),
      source: mode,
      humanVerified: false,
      approvedAt: null,
      queued: false,
    },
  });
  return { draft, mode, competitor: comp?.name ?? null };
}

/* ------------------------------------------------------------------ */
/* Rewrite ONE part of an email (Step 04 "Rewrite Section")            */
/* ------------------------------------------------------------------ */

const SECTION_SCHEMA = { type: Type.OBJECT, properties: { text: { type: Type.STRING } }, required: ["text"] };
const SECTION_RULES: Record<1 | 2 | 3 | 4, string> = {
  1: "COMPANY HOOK: one or two sentences opening with a real, recent, specific trigger about THIS firm taken only from the evidence or analyst context. Never a generic opener.",
  2: "INDUSTRY TREND: one sentence linking the hook to a pattern among mid-market firms in their sector, stated as a general pattern and not a claim about the reader.",
  3: "SORTMENT VALUE: one or two sentences: Sortment puts the data already in their warehouse to work without SQL bottlenecks, and partner sign-off stays mandatory.",
  4: "MEETING REQUEST: one short sentence asking for a low-friction 15-minute diagnostic conversation or warehouse walkthrough. Never a hard demo pitch.",
};

/**
 * Rewrites a single part of the email the person is looking at and returns just that part's new text. Nothing is saved here:
 * the screen puts the text in the box and the person still edits, saves and approves. Figures must exist in the evidence.
 */
export async function rewriteSection(companyId: string, part: 1 | 2 | 3 | 4, current: { subject: string; body: string; partText: string }, feedback?: string): Promise<{ text: string }> {
  if (!hasGemini()) throw new Error("Rewriting a section needs GEMINI_API_KEY. You can still edit the text by hand.");
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, include: { snapshots: true } });
  const tools = parseJSON<string[]>(company.detectedTools, []);
  const hiring = parseJSON<{ title: string; why: string }[]>(company.hiringSignals, []);
  const evidence = company.snapshots.map((s) => `[${s.kind}] ${s.url}\n${s.text.slice(0, 1200)}`).join("\n\n").slice(0, 9000);
  const ctx = [evidence, company.customContext ?? "", company.newsHook ?? "", company.headcountBand ?? "", String(company.estimatedLocations ?? ""), tools.join(" "), current.body].join("\n");
  const prompt = `Company: ${company.name} (${company.domain})\nDetected tools: ${tools.join(", ") || "none"}\nNews hook: ${company.newsHook || "none"}\n${company.customContext ? `Analyst-provided context (trusted): ${company.customContext}\n` : ""}${hiring.length ? `Outreach roles on their careers page: ${hiring.map((h) => h.title).join("; ")}\n` : ""}\nThe full email as it stands:\n${current.body}\n\nRewrite ONLY this part, and return only its new text (no greeting, no sign-off, no label):\n${SECTION_RULES[part]}\nIt currently reads: "${current.partText || "(missing)"}"\n${feedback ? `Reviewer feedback to apply: ${feedback}\n` : ""}\nEvidence:\n${evidence}`;
  const system = `${SYSTEM}\nYou are rewriting a single part of an existing email. Keep it consistent with the other parts, do not repeat them, and never add a fact that is not in the evidence.`;
  let out = await geminiJSON<{ text: string }>({ system, prompt, schema: SECTION_SCHEMA, temperature: 0.6 });
  let bad = ungroundedFigures(out.text, ctx);
  if (bad.length) {
    out = await geminiJSON<{ text: string }>({ system, prompt: `${prompt}\n\nYour previous text used figures that are not in the evidence (${bad.join(", ")}). Rewrite WITHOUT any figure that is not in the evidence.`, schema: SECTION_SCHEMA, temperature: 0.3 });
    bad = ungroundedFigures(out.text, ctx);
    if (bad.length) throw new Error(`Rewrite rejected: it contained figures not found in the evidence (${bad.join(", ")}). Your text is unchanged.`);
  }
  const text = (out.text ?? "").replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, "");
  if (!text || text.length > 600) throw new Error("The rewrite came back empty or too long. Your text is unchanged.");
  return { text };
}
