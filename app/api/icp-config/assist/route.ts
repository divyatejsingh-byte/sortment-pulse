import { NextResponse } from "next/server";
import { Type } from "@google/genai";
import { geminiJSON, hasGemini } from "@/lib/gemini";
import { getIcp, normalizeCriteria, cleanList } from "@/lib/icp";
import { ASSIST_SCHEMA, ASSIST_SYSTEM, AssistCurrent, AssistResult, buildAssistPrompt, cleanHistory, fallbackAssist, sanitizeAssistOutput } from "@/lib/icp-assist";
import { hasCuratedFit } from "@/lib/industry-fit";
import { sectorsFromIndustries } from "@/lib/us-market-sizing";
import { logStage, stage, validKey } from "@/lib/stage-log";

export const dynamic = "force-dynamic";

const MAX_MESSAGE = 1200;

const FIT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          sector: { type: Type.STRING },
          data: { type: Type.STRING, description: "Two sentences: why this industry's client roster has repeat or seasonal cross-sell potential." },
          team: { type: Type.STRING, description: "Two sentences: why a 1-4 person marketing team struggles to use data spread over industry software and spreadsheets (SQL, siloed tools)." },
          governance: { type: Type.STRING, description: "Two sentences: why working on the firm's own warehouse without copying data, plus human sign-off before sending, would matter to its decision makers." },
        },
        required: ["sector", "data", "team", "governance"],
      },
    },
  },
  required: ["items"],
};

/** Gemini-written fit reasons for suggested industries that have no curated text. Plain language, no statistics or named facts. */
async function writeRationales(sectors: string[]): Promise<NonNullable<AssistResult["rationales"]>> {
  const raw = await geminiJSON<{ items?: { sector?: string; data?: string; team?: string; governance?: string }[] }>({
    system: "You explain, in plain English for a founder, why an industry could suit Sortment: software that lets a small marketing team build audiences from the data already in a company's warehouse (without copying it), by asking in plain English, with every message held for a partner's sign-off. Give reasoning only. Never state statistics, company names or facts you cannot be sure of. Each field is at most two short sentences.",
    prompt: `Industries: ${sectors.join("; ")}`,
    schema: FIT_SCHEMA,
    temperature: 0.2,
  });
  const out: NonNullable<AssistResult["rationales"]> = {};
  const cut = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 420) : "");
  for (const it of raw.items ?? []) {
    const label = sectors.find((s) => s.toLowerCase() === String(it.sector ?? "").toLowerCase());
    if (label && cut(it.data) && cut(it.team) && cut(it.governance)) out[label] = { data: cut(it.data), team: cut(it.team), governance: cut(it.governance) };
  }
  return out;
}

/**
 * Turns a plain-English description of the ideal customer into a proposed (never saved) change to the ICP form.
 * Body: { message, history?, current?: { criteria, industries }, trace? }. `current` is the form as the user sees it; without it the saved ICP is used.
 * `trace` is a client-made id: while this runs, each real stage (parse, Census mapping, fit rationales) is written to the stage log under it for the live feed.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const message = typeof body?.message === "string" ? body.message.replace(/\s+/g, " ").trim() : "";
  if (!message) return NextResponse.json({ error: "Describe who you want to sell to first." }, { status: 400 });
  if (message.length > MAX_MESSAGE) return NextResponse.json({ error: `Please keep it under ${MAX_MESSAGE} characters.` }, { status: 400 });
  const trace = validKey(body?.trace) ? (body.trace as string) : null;
  async function S<T>(id: string, label: string, fn: () => Promise<T>, detail?: (r: T) => string | null): Promise<T> {
    return trace ? stage("icp", trace, id, label, fn, detail) : fn();
  }

  const history = cleanHistory(body?.history);
  const cur = (body?.current ?? null) as Record<string, unknown> | null;
  let current: AssistCurrent;
  if (cur && typeof cur === "object" && cur.criteria) {
    current = { criteria: normalizeCriteria(cur.criteria), industries: cleanList(cur.industries, 50) };
  } else {
    const icp = await getIcp();
    current = { criteria: icp.criteria, industries: icp.target_verticals.filter((v) => v.key !== "other").map((v) => v.label) };
  }
  // Numbers must be traceable to something the user typed in this conversation.
  const userText = [...history.filter((t) => t.role === "user").map((t) => t.text), message].join(" \n ");

  try {
    // Stage 1: the real parse. Without Gemini only simple details (headcount, revenue, offices, countries) are read by rules.
    const L1 = "Parsing ICP rules & extracting industry/headcount constraints…";
    let result: AssistResult;
    if (!hasGemini()) {
      result = await S("parse", L1, async () => fallbackAssist(message, current, "Gemini is not set up (no GEMINI_API_KEY), so only simple details such as headcount, revenue, offices and countries are picked up."), () => "Basic mode: Gemini is not set up");
    } else {
      try {
        result = await S("parse", L1, async () => {
          const raw = await geminiJSON<unknown>({ system: ASSIST_SYSTEM, prompt: buildAssistPrompt(message, history, current), schema: ASSIST_SCHEMA, temperature: 0.1 });
          return sanitizeAssistOutput(raw, current, userText);
        }, (r) => `${r.changes.length} rule change${r.changes.length === 1 ? "" : "s"} found`);
      } catch (e) {
        console.error("icp-assist: Gemini failed", e);
        result = fallbackAssist(message, current, "Gemini could not be reached just now, so only simple details were picked up. Try again in a moment.");
      }
    }

    // Stage 2: map the industries this ICP would cover (current form + proposed + suggested) to Census SUSB / NAICS groups.
    const proposedIndustries = result.proposed.target_verticals ?? [];
    const labels = [...new Set([...current.industries, ...proposedIndustries, ...result.suggestions.sectors])];
    // A failure here (the stage is logged as failed) never discards the parse: the proposal is returned without Census info.
    try {
      const census = await S("census", "Mapping sectors against 2021 US Census SUSB & NAICS brackets…", async () => sectorsFromIndustries(labels.map((l) => ({ key: l.toLowerCase(), label: l }))), (m) => `${m.sectors.length} NAICS group${m.sectors.length === 1 ? "" : "s"} matched${m.unmapped.length ? `, ${m.unmapped.length} not covered by Census data (${m.unmapped.slice(0, 3).join(", ")})` : ""}`);
      result.census = { mapped: census.sectors.length, unmapped: census.unmapped };
    } catch (e) {
      console.error("icp-assist: Census mapping failed", e);
      result.census = null;
    }

    // Stage 3: fit reasons for suggested industries (curated where we have them, written by Gemini otherwise).
    const L3 = "Generating adjacent sector fitment rationales & outreach keywords…";
    const need = result.suggestions.sectors.filter((s) => !hasCuratedFit(s));
    if (!result.suggestions.sectors.length) {
      if (trace) await logStage("icp", trace, "rationale", L3, "skipped", "No adjacent sectors were suggested this time");
    } else try {
      result.rationales = await S("rationale", L3, async () => {
        if (!need.length || !hasGemini()) return {};
        try { return await writeRationales(need); } catch (e) { console.error("icp-assist: rationale call failed", e); return {}; }
      }, (r) => `${result.suggestions.sectors.length - need.length} written by us, ${Object.keys(r).length} by Gemini, ${result.suggestions.keywords.length} outreach keyword${result.suggestions.keywords.length === 1 ? "" : "s"}`);
    } catch (e) { console.error("icp-assist: rationale stage failed", e); } // the parse is still returned; the stage is logged as failed
    return NextResponse.json(result);
  } catch (e) {
    console.error("icp-assist failed", e);
    return NextResponse.json({ error: "Could not read that just now. Please try again." }, { status: 500 });
  }
}
