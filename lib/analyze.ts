import { Type } from "@google/genai";
import { db, parseJSON } from "./db";
import { geminiJSON, hasGemini } from "./gemini";
import { ActiveIcp, getIcp, IcpCriteria } from "./icp";
import { DEFAULT_CRITERIA } from "../config/icp-rules";
import { exclusionReason } from "./exclusions";
import { getSectorIcp } from "./sector-icp";
import { groundFacts } from "./ground";
import { groundedFirmographics, groundedSnapshotText, GroundedFirmo } from "./firmographics";
import { resolveCompanyName } from "./brand";
import { strictMode } from "./strict";
import { reconcileStages } from "./funnel";
import { extractHiringSignals } from "./hiring-signals";
import { detectHq, detectTools, detectWarehouse, estimateLocations, parseEmployees, parseRevenueM } from "./signals";
import { Facts, MetricResult, Qualification } from "./types";

/* ------------------------------------------------------------------ */
/* Stage 1: neutral fact extraction (no scoring, no ICP knowledge)     */
/* ------------------------------------------------------------------ */

const factsSchema = (verticalKeys: string[]) => ({
  type: Type.OBJECT,
  properties: {
    company_name: { type: Type.STRING },
    domain: { type: Type.STRING },
    vertical: { type: Type.STRING, enum: verticalKeys },
    estimated_locations: { type: Type.NUMBER },
    estimated_headcount: { type: Type.STRING },
    hq_country: { type: Type.STRING },
    employee_count: { type: Type.NUMBER },
    annual_revenue_usd_millions: { type: Type.NUMBER },
    revenue_basis: { type: Type.STRING, enum: ["stated", "estimated", "unknown"] },
    has_data_warehouse: { type: Type.STRING, enum: ["yes", "not_detected"] },
    data_warehouse_evidence: { type: Type.STRING },
    evidence: {
      type: Type.OBJECT,
      properties: { employee_count: { type: Type.STRING }, revenue: { type: Type.STRING }, hq_country: { type: Type.STRING }, data_warehouse: { type: Type.STRING } },
      required: ["employee_count", "revenue", "hq_country", "data_warehouse"],
    },
    marketing_team_signals: { type: Type.STRING },
    detected_tools: { type: Type.ARRAY, items: { type: Type.STRING } },
    recent_news_summary: { type: Type.STRING },
    pain_signals: { type: Type.ARRAY, items: { type: Type.STRING } },
    leadership: {
      type: Type.ARRAY,
      items: { type: Type.OBJECT, properties: { name: { type: Type.STRING }, title: { type: Type.STRING } }, required: ["name", "title"] },
    },
  },
  required: [
    "company_name", "domain", "vertical", "estimated_locations", "estimated_headcount",
    "hq_country", "employee_count", "annual_revenue_usd_millions", "revenue_basis", "has_data_warehouse", "data_warehouse_evidence", "evidence",
    "marketing_team_signals", "detected_tools", "recent_news_summary", "pain_signals", "leadership",
  ],
});

const FACTS_SYSTEM = `You extract neutral, factual company information from scraped website text and news headlines. Do NOT judge fit, score, or recommend anything. Use ONLY evidence in the text; never invent. Use 0 for unknown numbers and "unknown" for unknown strings.
- company_name: the canonical brand name of the company that owns the given domain (e.g. withum.com -> "Withum"). Never use a generic tagline or service list (like "Advisory, Tax and Audit Services") as company_name; resolve the brand name that matches the domain.
- estimated_locations: number of offices/locations/branches/clinics (0 if unknown)
- estimated_headcount: e.g. "310 employees" or "unknown"
- hq_country: "US" if headquartered in the United States (state or US city), otherwise the country name, or "unknown"
- employee_count: total employees as a number (0 if unknown). Prefer a stated figure; [firmographic] snippets are third-party estimates (use them if nothing better)
- annual_revenue_usd_millions: annual revenue in USD millions (0 if unknown). revenue_basis: "stated" if the company itself states it, "estimated" if it comes from a third-party estimate in a [firmographic] snippet, else "unknown". Never guess or compute revenue yourself.
- has_data_warehouse: "yes" ONLY if the text shows evidence of a data warehouse or lakehouse (Snowflake, BigQuery, Redshift, Databricks, Synapse, Teradata, dbt/Fivetran-style stacks, "data warehouse", in job posts, careers or tech-stack text). Otherwise "not_detected" (absence of evidence, not proof). data_warehouse_evidence: the specific technologies/phrases found and where (e.g. "Snowflake, dbt (careers page)"), or "".
- evidence: for EVERY firmographic you return (employee_count, annual revenue, hq_country, data warehouse), copy the exact sentence or snippet from the scraped evidence that states it, word for word (max 200 characters), into evidence.employee_count / evidence.revenue / evidence.hq_country / evidence.data_warehouse. If you cannot quote a supporting sentence, return 0 / "unknown" / "not_detected" for that value and "" for its quote. A value without a verifiable quote will be discarded.
- marketing_team_signals: what the text says about marketing staffing (e.g. "two-person marketing team") or "unknown"
- detected_tools: named software/vendors mentioned (CRMs, vertical software, email tools, spreadsheets)
- recent_news_summary: one factual sentence on the most relevant recent acquisition/expansion/funding news, or ""
- pain_signals: short phrases for operational/data pain visible in the text (e.g. "client lists kept in per-office spreadsheets"); [] if none
- leadership: only people NAMED with titles in the text (do not guess).`;

function buildFactsPrompt(domain: string, snaps: { kind: string; url: string; text: string }[], icp: ActiveIcp, custom?: string | null, hint?: string | null) {
  const body = snaps.map((s) => `### [${s.kind}] ${s.url}\n${s.text.slice(0, 3500)}`).join("\n\n").slice(0, 22000);
  const verts = icp.target_verticals.map((v) => `- ${v.key}: ${v.label}`).join("\n");
  const extra = custom ? `\n\nAnalyst-provided context (trusted; treat as true and use it for news/pain/team facts where relevant):\n${custom}` : "";
  const h = hint ? `\nThe analyst states the vertical is "${hint}"; use it unless the evidence clearly contradicts it.` : "";
  return `Company domain: ${domain}\nThe company_name must be the brand that owns ${domain}, not a tagline or a list of services.\n\nClassify "vertical" as exactly one of:\n${verts}\n(use "other" if none fits)${h}${extra}${icp.criteria.legacy_tools_watched.length ? `\n\nWatch especially for these tools in detected_tools if the text names them: ${icp.criteria.legacy_tools_watched.join(", ")}.` : ""}\n\nScraped evidence:\n${body}`;
}

/** Deterministic fallback used when GEMINI_API_KEY is not set. */
export function mockExtract(name: string, domain: string, snaps: { kind: string; text: string }[], icp: ActiveIcp, custom?: string | null): Facts {
  const text = [...snaps.map((s) => s.text), custom ?? ""].join("\n");
  const lower = text.toLowerCase();
  const count = (words: string[]) => words.reduce((a, w) => a + (lower.split(w).length - 1), 0);
  const kw: Record<string, string[]> = {
    accounting: ["accounting", "bookkeeping", "cpa", "audit", "payroll", "controller"],
    taxation: ["tax preparation", "tax advisory", "tax return", "taxation", "tax services", "irs"],
    legal: ["law firm", "attorney", "legal services", "litigation", "counsel", "paralegal"],
    compliance: ["compliance", "registered agent", "annual report", "entity formation", "llc formation", "regulatory"],
  };
  const keys = new Set(icp.target_verticals.map((v) => v.key));
  const sectorHits = icp.sector ? (text.match(new RegExp(icp.sector.match, "gi")) ?? []).length : 0;
  const scored = Object.entries(kw).filter(([k]) => keys.has(k)).map(([k, w]) => [k, count(w)] as [string, number]).sort((a, b) => b[1] - a[1]);
  const vertical = icp.sector ? (sectorHits >= 2 ? icp.sector.key : "other") : scored[0] && scored[0][1] > 1 ? scored[0][0] : "other";

  const locs = Math.max(0, ...snaps.map((s) => estimateLocations(s.text) ?? 0));
  const tools = detectTools(text, icp.criteria.legacy_tools_watched);
  const mkt = text.match(/(\d+|one|two|three|four)[- ]person marketing|marketing team of (\d+|one|two|three|four)|(\d+)\s+marketing (?:staff|people|professionals)/i);
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4 };
  const mktN = mkt ? (() => { const v = (mkt[1] || mkt[2] || mkt[3]).toLowerCase(); return words[v] ?? parseInt(v, 10); })() : null;
  const emp = parseEmployees(text);
  const rev = parseRevenueM(text);
  const hq = detectHq(text);
  const wh = detectWarehouse(text);
  const news =
    snaps.find((s) => s.kind === "news")?.text.split("\n")[0] ||
    text.match(/[^.\n]*(?:acquired|acquisition|private equity|backed by|opened|launched|opening|expand)[^.\n]*\./i)?.[0] ||
    "";
  const pains: string[] = [];
  if (tools.includes("Spreadsheets")) pains.push("customer lists kept in spreadsheets");
  if (tools.filter((t) => t !== "Spreadsheets").length >= 2) pains.push("customer data split across multiple tools");
  if (/each (office|clinic|brand|location)/i.test(text)) pains.push("each location/brand runs its own list");
  const leaders: { name: string; title: string }[] = [];
  const re = /^([A-Z][a-z]+(?: [A-Z]\.)? [A-Z][a-zA-Z'-]+),\s*((?:Chief|Managing|VP|Vice|Director|Head|Operating|Partner|President|Founder)[^\n]{0,60})$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) leaders.push({ name: m[1], title: m[2].trim() });

  return {
    company_name: name,
    domain,
    vertical,
    estimated_locations: locs,
    estimated_headcount: emp ? `${emp.toLocaleString("en-US")}+ employees` : "unknown",
    hq_country: hq ?? "unknown",
    employee_count: emp ?? 0,
    annual_revenue_usd_millions: rev ?? 0,
    revenue_basis: rev ? "stated" : "unknown",
    has_data_warehouse: wh.length ? "yes" : "not_detected",
    data_warehouse_evidence: wh.join(", "),
    marketing_team_signals: mktN == null ? "unknown" : `~${mktN} people`,
    detected_tools: tools,
    recent_news_summary: news.trim(),
    pain_signals: pains,
    leadership: leaders,
  };
}

/* ------------------------------------------------------------------ */
/* Stage 2: evaluate extracted facts against the active IcpConfig      */
/* ------------------------------------------------------------------ */

const evalSchema = (metricIds: string[]) => ({
  type: Type.OBJECT,
  properties: {
    metric_scores: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { id: { type: Type.STRING, enum: metricIds }, points: { type: Type.NUMBER }, reason: { type: Type.STRING } },
        required: ["id", "points", "reason"],
      },
    },
    disqualifiers_triggered: {
      type: Type.ARRAY,
      items: { type: Type.OBJECT, properties: { rule: { type: Type.STRING }, reason: { type: Type.STRING } }, required: ["rule", "reason"] },
    },
    qualification_rationale: { type: Type.STRING },
  },
  required: ["metric_scores", "disqualifiers_triggered", "qualification_rationale"],
});

const EVAL_SYSTEM = `You score a company against an Ideal Customer Profile (ICP) ruleset. You are given neutral extracted facts, not raw text. For EACH metric return points between 0 and that metric's weight, following its evaluation_hint, plus a one-sentence reason citing the facts. If a fact is unknown, score conservatively and say so. Only list a disqualifier if the facts clearly support it (copy the rule text exactly). Never invent facts.`;

function buildEvalPrompt(facts: Facts, icp: ActiveIcp) {
  const metrics = icp.qualification_metrics
    .map((m) => `- id=${m.id} | ${m.name} | weight=${m.weight}\n  description: ${m.description}\n  evaluation_hint: ${m.evaluation_hint}`)
    .join("\n");
  const dq = icp.disqualifiers.length ? icp.disqualifiers.map((d) => `- ${d}`).join("\n") : "(none)";
  const k = icp.criteria;
  const geos = k.target_geographies.map((g) => (g === "US" ? "the United States" : g)).join(" or ");
  const rules = [
    "Rules from the saved ICP (these override any number in a metric hint):",
    `- revenue above $${k.min_revenue_usd_m}M${k.max_revenue_usd_m > 0 ? ` and at most $${k.max_revenue_usd_m}M` : " (no upper limit)"}`,
    `- employees: at least ${k.min_employees}${k.max_employees > 0 ? ` and at most ${k.max_employees}` : " (no upper limit)"}`,
    `- headquartered in: ${geos}`,
    `- multi-location means at least ${k.min_locations} offices or locations`,
    `- lean marketing means a marketing team of at most ${k.max_marketing_team_size} people`,
    `- legacy tools watched: ${k.legacy_tools_watched.length ? k.legacy_tools_watched.join(", ") : "(none configured)"}`,
  ].join("\n");
  return `${rules}\n\nCompany facts:\n${JSON.stringify({ ...facts, leadership: undefined }, null, 2)}\n\nMetrics:\n${metrics}\n\nDisqualifiers:\n${dq}`;
}

interface RawEval {
  metric_scores: { id: string; points: number; reason: string }[];
  disqualifiers_triggered: { rule: string; reason: string }[];
  qualification_rationale: string;
}

/* ---- Range helpers: every bound comes from the saved ICP criteria (a maximum of 0 means no upper limit) ---- */
const inHeadcountRange = (n: number, k: IcpCriteria) => n >= k.min_employees && (k.max_employees <= 0 || n <= k.max_employees);
const inRevenueRange = (r: number, k: IcpCriteria) => r > k.min_revenue_usd_m && (k.max_revenue_usd_m <= 0 || r <= k.max_revenue_usd_m);
const inGeographies = (hq: string, k: IcpCriteria) => k.target_geographies.some((g) => g.toLowerCase() === hq.toLowerCase());
const headcountRangeText = (k: IcpCriteria) => (k.max_employees > 0 ? `${k.min_employees}-${k.max_employees} employees` : `${k.min_employees}+ employees`);
const revenueRangeText = (k: IcpCriteria) => (k.max_revenue_usd_m > 0 ? `$${k.min_revenue_usd_m}M-$${k.max_revenue_usd_m}M` : `over $${k.min_revenue_usd_m}M`);

/** Heuristic evaluators for the DEFAULT metric ids; custom metrics need Gemini. Return a 0..1 fraction. */
const MOCK_EVALUATORS: Record<string, (f: Facts, k: IcpCriteria) => { frac: number; reason: string }> = {
  // ---- current ICP: industry fit, revenue above a floor, headcount above a floor, HQ country ----
  industry_fit: (f) =>
    f.vertical && f.vertical !== "other"
      ? { frac: 1, reason: `Core ${f.vertical} business` }
      : { frac: 0, reason: "Not identified as a business in the target industry" },
  revenue: (f, k) => {
    const r = f.annual_revenue_usd_millions;
    if (r > 0) return inRevenueRange(r, k) ? { frac: 1, reason: `Revenue ~$${r}M (${f.revenue_basis})` } : { frac: 0, reason: `Revenue ~$${r}M is outside ${revenueRangeText(k)} (${f.revenue_basis})` };
    if (!strictMode() && f.employee_count >= k.min_employees) {
      const est = Math.round(f.employee_count * 0.2); // ~$200k per employee in professional services
      return est > k.min_revenue_usd_m ? { frac: 0.6, reason: `Revenue not stated; ~$${est}M estimated from ${f.employee_count} employees (unverified)` } : { frac: 0.35, reason: `Revenue not stated; ${f.employee_count} employees implies about $${est}M (unverified)` };
    }
    return { frac: 0.35, reason: "Revenue unknown (unverified)" };
  },
  headcount: (f, k) => {
    const n = f.employee_count;
    if (n > 0) return inHeadcountRange(n, k) ? { frac: 1, reason: `${n.toLocaleString("en-US")} employees` } : { frac: 0, reason: `${n.toLocaleString("en-US")} employees is outside ${headcountRangeText(k)}` };
    return { frac: 0.4, reason: "Employee count unknown" };
  },
  us_based: (f, k) => {
    const h = f.hq_country;
    if (!h || h === "unknown") return { frac: 0.5, reason: "HQ country unknown" };
    return inGeographies(h, k) ? { frac: 1, reason: `Headquartered in ${h === "US" ? "the US" : h}` } : { frac: 0, reason: `Headquartered in ${h}` };
  },

  // ---- current default ICP (every number comes from the saved ICP criteria) ----
  geography_fit: (f, k) => MOCK_EVALUATORS.us_based(f, k),
  headcount_in_range: (f, k) => MOCK_EVALUATORS.headcount(f, k),
  revenue_in_range: (f, k) => MOCK_EVALUATORS.revenue(f, k),
  multi_location: (f, k) => {
    const n = f.estimated_locations;
    if (!n) return { frac: 0, reason: "No location count found" };
    return n >= k.min_locations ? { frac: 1, reason: `~${n} locations/offices (needs ${k.min_locations}+)` } : n === k.min_locations - 1 ? { frac: 0.5, reason: `~${n} location, one short of ${k.min_locations}` } : { frac: 0, reason: `~${n} location(s), under ${k.min_locations}` };
  },
  lean_marketing: (f, k) => {
    const m = f.marketing_team_signals.match(/(\d+)/)?.[1];
    if (!m) return { frac: 0.4, reason: "No marketing team-size signal" };
    const v = parseInt(m, 10);
    return v <= k.max_marketing_team_size ? { frac: 1, reason: `Marketing team of ~${v} (limit ${k.max_marketing_team_size})` } : { frac: 0, reason: `Marketing team of ~${v} is over ${k.max_marketing_team_size}` };
  },
  legacy_tool_detected: (f, k) => {
    const watched = k.legacy_tools_watched.map((t) => t.toLowerCase());
    const hit = f.detected_tools.filter((t) => watched.includes(t.toLowerCase()));
    if (hit.length) return { frac: 1, reason: `Watched tool(s) in use: ${hit.join(", ")}` };
    return f.detected_tools.some((t) => /spreadsheet/i.test(t)) ? { frac: 0.6, reason: "Spreadsheet-based stack, no watched tool named" } : { frac: 0, reason: "No watched tool detected" };
  },
  growth_or_ma_signal: (f) => MOCK_EVALUATORS.trigger(f, DEFAULT_CRITERIA),

  // ---- legacy metric ids (kept so older configs still score in mock mode) ----
  scale: (f) => {
    const n = f.estimated_locations;
    return { frac: n >= 20 ? 1 : n >= 10 ? 0.8 : n >= 5 ? 0.56 : n >= 2 ? 0.32 : 0.08, reason: n ? `~${n} locations/offices` : "No location count found" };
  },
  small_team: (f) => {
    const n = f.marketing_team_signals.match(/~(\d+)/)?.[1];
    if (!n) return { frac: 0.48, reason: "No marketing team-size signal; assumed average" };
    const v = parseInt(n, 10);
    return { frac: v <= 4 ? 1 : v <= 8 ? 0.48 : 0.12, reason: `Marketing team of ~${v}` };
  },
  fragmentation: (f) => {
    const t = f.detected_tools.length;
    return { frac: t >= 3 ? 1 : t === 2 ? 0.72 : t === 1 ? 0.4 : 0.16, reason: t ? `Stack: ${f.detected_tools.join(", ")}` : "No tools detected" };
  },
  trigger: (f) => {
    const n = f.recent_news_summary;
    if (/acqui|private equity|pe-backed|backed by/i.test(n)) return { frac: 1, reason: "M&A / PE backing mentioned" };
    if (/expan|open|launch|new location/i.test(n)) return { frac: 0.6, reason: "Expansion mentioned" };
    return { frac: 0, reason: "No trigger event found" };
  },
};

function mockEvaluate(facts: Facts, icp: ActiveIcp): RawEval {
  return {
    metric_scores: icp.qualification_metrics.map((m) => {
      const ev = MOCK_EVALUATORS[m.id];
      if (!ev) return { id: m.id, points: 0, reason: "[mock] custom metric can't be evaluated without GEMINI_API_KEY" };
      const r = ev(facts, icp.criteria);
      return { id: m.id, points: Math.round(r.frac * m.weight), reason: r.reason };
    }),
    // Hard criteria are numeric, so the mock evaluator can apply them (only when the fact is actually known).
    disqualifiers_triggered: icp.disqualifiers.flatMap((rule) => {
      const k = icp.criteria;
      if (/outside/i.test(rule) && /headquarter/i.test(rule) && facts.hq_country && facts.hq_country !== "unknown" && !inGeographies(facts.hq_country, k))
        return [{ rule, reason: `Headquartered in ${facts.hq_country}` }];
      if (/employee/i.test(rule) && facts.employee_count > 0 && !inHeadcountRange(facts.employee_count, k))
        return [{ rule, reason: `${facts.employee_count.toLocaleString("en-US")} employees is outside ${headcountRangeText(k)}` }];
      if (/revenue/i.test(rule) && facts.annual_revenue_usd_millions > 0 && !inRevenueRange(facts.annual_revenue_usd_millions, k))
        return [{ rule, reason: `Revenue ~$${facts.annual_revenue_usd_millions}M is outside ${revenueRangeText(k)}` }];
      if (/^not (a|in)\b/i.test(rule) && facts.vertical === "other")
        return [{ rule, reason: "No focus in the target industry found" }];
      return [];
    }),
    qualification_rationale: "[mock evaluator] Heuristic scoring of extracted facts; custom metrics need Gemini.",
  };
}

/** Server-side guarantees: clamp points to weights, sum for the score, apply the threshold and disqualifiers. */
export function finalizeQualification(raw: RawEval, icp: ActiveIcp): Qualification {
  const metrics: MetricResult[] = icp.qualification_metrics.map((m) => {
    const got = raw.metric_scores?.find((s) => s.id === m.id);
    const pts = Math.max(0, Math.min(m.weight, Math.round(Number(got?.points) || 0)));
    return { id: m.id, name: m.name, points: pts, max: m.weight, reason: got?.reason || "Not evaluated" };
  });
  const score = Math.max(0, Math.min(100, metrics.reduce((a, m) => a + m.points, 0)));
  const known = new Set(icp.disqualifiers.map((d) => d.toLowerCase()));
  const dq = (raw.disqualifiers_triggered ?? []).filter((d) => known.has(String(d.rule).toLowerCase()));
  return {
    icp_score: score,
    shortlist_status: score >= icp.pass_threshold && dq.length === 0 ? "shortlisted" : "rejected",
    qualification_rationale: raw.qualification_rationale ?? "",
    score_breakdown: { metrics, disqualifiers: dq, threshold: icp.pass_threshold },
  };
}

export async function evaluateFacts(facts: Facts, icp: ActiveIcp): Promise<{ q: Qualification; mode: "gemini" | "mock" }> {
  if (hasGemini()) {
    const raw = await geminiJSON<RawEval>({
      system: EVAL_SYSTEM,
      prompt: buildEvalPrompt(facts, icp),
      schema: evalSchema(icp.qualification_metrics.map((m) => m.id)),
      temperature: 0.1,
    });
    return { q: finalizeQualification(raw, icp), mode: "gemini" };
  }
  return { q: finalizeQualification(mockEvaluate(facts, icp), icp), mode: "mock" };
}

/* ------------------------------------------------------------------ */

const needsFirmographics = (f: Facts) => !(f.employee_count > 0) || !(f.annual_revenue_usd_millions > 0) || !f.hq_country || f.hq_country === "unknown";

/**
 * The website rarely states headcount, revenue or HQ. For the missing ones only, ask Gemini with Google Search grounding.
 * A value is kept only if Google cites sources for it and its quote really states it (see lib/firmographics.ts); otherwise it
 * stays unknown. The search runs ONCE per company: the result (even "nothing found") is saved as a snapshot and never repeated.
 */
async function fillFromGoogleSearch(company: { id: string; name: string; domain: string }, facts: Facts): Promise<Facts> {
  const prior = await db.snapshot.findFirst({ where: { companyId: company.id, kind: "grounded" } });
  let g: GroundedFirmo | null = null;
  if (!prior) {
    try {
      g = await groundedFirmographics(facts.company_name || company.name, company.domain);
      await db.snapshot.create({
        data: { companyId: company.id, url: g.sources[0]?.uri || `google-search:${company.domain}`, kind: "grounded", text: groundedSnapshotText(g), tools: "[]" },
      });
    } catch (e) {
      console.warn(`[grounding] ${company.domain}: Google Search lookup failed (${(e as Error).message}); firmographics stay unknown`);
      return facts; // not saved, so a later analysis may try again
    }
  } else {
    // Already searched before: reuse what was verified then (stored on the previous facts), never search again.
    const old = parseJSON<Facts | null>((await db.company.findUnique({ where: { id: company.id }, select: { facts: true } }))?.facts ?? null, null);
    if (old?.grounding) {
      const o = old.grounding;
      g = {
        searched: true, sources: [],
        employee_count: o.employee_count && old.employee_count > 0 ? { value: old.employee_count, ...o.employee_count } : undefined,
        revenue_usd_m: o.revenue && old.annual_revenue_usd_millions > 0 ? { value: old.annual_revenue_usd_millions, ...o.revenue } : undefined,
        hq_country: o.hq_country && old.hq_country && old.hq_country !== "unknown" ? { value: old.hq_country, ...o.hq_country } : undefined,
      };
    }
  }
  if (!g) return facts;
  const out: Facts = { ...facts, grounding: { ...(facts.grounding ?? {}) } };
  if (!(out.employee_count > 0) && g.employee_count) {
    out.employee_count = g.employee_count.value;
    out.estimated_headcount = `${g.employee_count.value.toLocaleString("en-US")} employees`;
    out.grounding!.employee_count = { quote: g.employee_count.quote, sources: g.employee_count.sources };
  }
  if (!(out.annual_revenue_usd_millions > 0) && g.revenue_usd_m) {
    out.annual_revenue_usd_millions = g.revenue_usd_m.value;
    out.revenue_basis = "estimated"; // third-party figure cited by Google Search, not stated by the company
    out.grounding!.revenue = { quote: g.revenue_usd_m.quote, sources: g.revenue_usd_m.sources };
  }
  if ((!out.hq_country || out.hq_country === "unknown") && g.hq_country) {
    out.hq_country = g.hq_country.value;
    out.grounding!.hq_country = { quote: g.hq_country.quote, sources: g.hq_country.sources };
  }
  if (!Object.keys(out.grounding!).length) delete out.grounding;
  return out;
}

export async function analyzeCompany(companyId: string, opts: { reuseFacts?: boolean; icp?: ActiveIcp } = {}) {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, include: { snapshots: true } });
  // Leads found by an industry search are scored against that search's ICP (current ICP with the industry swapped).
  const icp = opts.icp ?? (company.sectorKey ? await getSectorIcp(company.sectorKey) : await getIcp());
  if (company.manuallyQualified) throw new Error(`${company.domain} is manually qualified (fast-track custom entry); automated scoring is skipped`);
  // For a custom entry the analyst-picked vertical (set before first analysis) is a hint, not overridden by guesswork.
  const hint = company.source === "custom_entry" && !company.analyzedAt && company.vertical && company.vertical !== "other" ? company.vertical : null;

  let facts = opts.reuseFacts ? parseJSON<Facts | null>(company.facts, null) : null;
  // Facts stored before firmographics existed lack the new fields: re-extract them from the saved snapshots (no network).
  if (facts && facts.has_data_warehouse === undefined) facts = null;
  let mode: "gemini" | "mock" = hasGemini() ? "gemini" : "mock";
  if (!facts) {
    if (!company.snapshots.length) throw new Error(`No scrape snapshots for ${company.domain}; scrape it first`);
    if (hasGemini()) {
      facts = await geminiJSON<Facts>({
        system: FACTS_SYSTEM,
        prompt: buildFactsPrompt(company.domain, company.snapshots, icp, company.customContext, hint),
        schema: factsSchema(icp.target_verticals.map((v) => v.key)),
        temperature: 0.1,
      });
    } else {
      facts = mockExtract(company.name, company.domain, company.snapshots, icp, company.customContext);
    }
    if (hasGemini()) {
      // Never trust a model-written number: keep only values whose quoted source sentence really is in the scraped text.
      const g = groundFacts(facts as Facts & { evidence?: never }, company.snapshots.map((s) => s.text).concat(company.customContext ?? ""));
      facts = g.facts;
      if (g.dropped.length) console.warn(`[ground] ${company.domain}: discarded unverifiable ${g.dropped.join(", ")}`);
    }
    facts.domain = company.domain;
    facts.company_name = resolveCompanyName(facts.company_name, company.name, company.domain);
    // Watched legacy tools are also found by plain text search, so the extractor can't miss one that a page names.
    facts.detected_tools = [...new Set([...(facts.detected_tools ?? []), ...detectTools(company.snapshots.map((s) => s.text).join("\n"), icp.criteria.legacy_tools_watched)])];
    if (hasGemini() && needsFirmographics(facts)) facts = await fillFromGoogleSearch(company, facts);
    if (hint) facts.vertical = hint;
    facts.leadership ??= [];
    facts.pain_signals ??= [];
    facts.detected_tools ??= [];
  }
  // A vertical key removed from the config falls back to "other".
  if (!icp.target_verticals.some((v) => v.key === facts!.vertical)) facts.vertical = "other";

  const { q, mode: evalMode } = await evaluateFacts(facts, icp);
  if (evalMode === "mock") mode = "mock";
  // The ICP's exclusion list always wins over the score (a mega-firm or association is never a fit, whatever it scores).
  const excluded = exclusionReason(icp.criteria, facts.company_name || company.name, company.domain);
  if (excluded) {
    q.shortlist_status = "rejected";
    q.score_breakdown.disqualifiers = [...q.score_breakdown.disqualifiers, { rule: "Excluded by the ICP exclusion rules", reason: excluded }];
    q.qualification_rationale = `Excluded: ${excluded}. ${q.qualification_rationale}`;
  }

  await db.company.update({
    where: { id: companyId },
    data: {
      name: resolveCompanyName(facts.company_name, company.name, company.domain),
      facts: JSON.stringify(facts),
      vertical: facts.vertical,
      estimatedLocations: Math.round(facts.estimated_locations) || null,
      headcountBand: facts.estimated_headcount,
      hqCountry: facts.hq_country && facts.hq_country !== "unknown" ? facts.hq_country : null,
      employeeCount: Math.round(facts.employee_count) > 0 ? Math.round(facts.employee_count) : null,
      revenueUsdM: facts.annual_revenue_usd_millions > 0 ? facts.annual_revenue_usd_millions : null,
      revenueBasis: facts.revenue_basis ?? "unknown",
      hasDataWarehouse: facts.has_data_warehouse === "yes" ? "yes" : "not_detected",
      dataWarehouseNote: facts.data_warehouse_evidence || null,
      marketingTeamSize: facts.marketing_team_signals,
      detectedTools: JSON.stringify(facts.detected_tools),
      newsHook: facts.recent_news_summary || null,
      painSignals: JSON.stringify(facts.pain_signals),
      leadership: JSON.stringify(facts.leadership),
      icpScore: q.icp_score,
      shortlistStatus: q.shortlist_status,
      rationale: q.qualification_rationale,
      scoreBreakdown: JSON.stringify(q.score_breakdown),
      // Outreach-role openings read straight from the saved careers page (no AI, no network), so re-scoring refreshes them too.
      hiringSignals: JSON.stringify(extractHiringSignals(company.snapshots)),
      analyzedAt: new Date(),
    },
  });
  await reconcileStages([companyId]); // funnel: scraped <-> qualified
  return { facts, qualification: q, mode };
}

/** Re-score every company that has scrape data using the CURRENT ruleset. Never touches the network. */
export async function requalifyAll() {
  const icp = await getIcp();
  const rows = await db.company.findMany({ where: { snapshots: { some: {} }, manuallyQualified: false, sectorKey: null }, select: { id: true, name: true, icpScore: true, shortlistStatus: true } });
  const out: { id: string; name: string; before: number | null; after?: number; from: string | null; to?: string; error?: string }[] = [];
  let i = 0;
  const worker = async () => {
    while (i < rows.length) {
      const c = rows[i++];
      try {
        const r = await analyzeCompany(c.id, { reuseFacts: true, icp });
        out.push({ id: c.id, name: c.name, before: c.icpScore, after: r.qualification.icp_score, from: c.shortlistStatus, to: r.qualification.shortlist_status });
      } catch (e) {
        out.push({ id: c.id, name: c.name, before: c.icpScore, from: c.shortlistStatus, error: (e as Error).message });
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { threshold: icp.pass_threshold, total: rows.length, results: out };
}
