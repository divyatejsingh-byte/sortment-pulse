import { Type } from "@google/genai";
import { cleanList, normalizeCriteria } from "./icp";
import type { IcpCriteria } from "../config/icp-rules";

/**
 * Pure helpers behind the "Describe who you want to sell to" builder. Nothing here touches the network or the database:
 * the route feeds in what Gemini returned (or the fallback parser's output) and gets back a validated, diffable proposal.
 * The model only translates the user's words; every field is checked against the schema and every number against the user's text.
 */

export const NUMBER_FIELDS = ["min_employees", "max_employees", "min_revenue_usd_m", "max_revenue_usd_m", "min_locations", "max_marketing_team_size"] as const;
export const LIST_FIELDS = ["target_geographies", "discovery_keywords", "excluded_keywords", "excluded_domains", "legacy_tools_watched"] as const;
export type NumberField = (typeof NUMBER_FIELDS)[number];
export type ListField = (typeof LIST_FIELDS)[number];
export type ProposalField = NumberField | ListField | "target_verticals";

/** A partial ICP update: only the fields the user's words actually touch. */
export type IcpProposal = Partial<Pick<IcpCriteria, NumberField | ListField>> & { target_verticals?: string[] };

export interface AssistCurrent { criteria: IcpCriteria; industries: string[] }
export interface Suggestions { sectors: string[]; keywords: string[] }
export interface ProposedChange {
  field: ProposalField;
  label: string;
  kind: "number" | "list";
  /** How the client applies it: "set" replaces the field, "add" merges `add` into whatever the form holds. */
  mode: "set" | "add";
  before: string;
  after: string;
  /** Final number for kind "number"; final list for mode "set". */
  value?: number | string[];
  /** Items to add (mode "add"), for lists. */
  add?: string[];
}
export interface AssistResult {
  reply: string;
  proposed: IcpProposal;
  changes: ProposedChange[];
  suggestions: Suggestions;
  warnings: string[];
  source: "gemini" | "fallback";
  notice?: string;
  /** Written fit reasons for suggested industries we hold no curated text for (Gemini-written, shown as an estimate). Keyed by the suggested label. */
  rationales?: Record<string, { data: string; team: string; governance: string }>;
  /** Result of mapping the industries to Census SUSB / NAICS groups, for the live trace detail. */
  census?: { mapped: number; unmapped: string[] } | null;
}
export interface ChatTurn { role: "user" | "assistant"; text: string }

export const FIELD_LABELS: Record<ProposalField, string> = {
  min_employees: "Minimum headcount",
  max_employees: "Maximum headcount",
  min_revenue_usd_m: "Minimum revenue ($M)",
  max_revenue_usd_m: "Maximum revenue ($M)",
  min_locations: "Minimum offices",
  max_marketing_team_size: "Largest marketing team",
  target_geographies: "Countries",
  discovery_keywords: "Search keywords",
  excluded_keywords: "Skip companies with these words",
  excluded_domains: "Skip these websites",
  legacy_tools_watched: "Tools to look for",
  target_verticals: "Industries",
};

const LIMITS: Record<NumberField, number> = {
  min_employees: 1_000_000,
  max_employees: 1_000_000,
  min_revenue_usd_m: 1_000_000,
  max_revenue_usd_m: 1_000_000,
  min_locations: 1_000,
  max_marketing_team_size: 500,
};
const MAX_ADD = 10;

/* ------------------------------------------------------------------ */
/* Gemini schema and prompt                                            */
/* ------------------------------------------------------------------ */

const strList = (description: string) => ({ type: Type.ARRAY, items: { type: Type.STRING }, description });

/** Every property under `proposed` is optional: a field the user did not speak to must be left out entirely. */
export const ASSIST_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: { type: Type.STRING, description: "One or two plain sentences confirming what you understood. No jargon." },
    proposed: {
      type: Type.OBJECT,
      description: "Only fields the user clearly stated. Omit any field you are unsure about.",
      properties: {
        min_employees: { type: Type.NUMBER, description: "Smallest headcount, only if the user gave a number." },
        max_employees: { type: Type.NUMBER, description: "Largest headcount, only if the user gave a number. 0 only if they said there is no upper limit." },
        min_revenue_usd_m: { type: Type.NUMBER, description: "Smallest annual revenue in US dollars, in millions, only if the user gave a figure." },
        max_revenue_usd_m: { type: Type.NUMBER, description: "Largest annual revenue in US dollars, in millions, only if the user gave a figure." },
        min_locations: { type: Type.NUMBER, description: "Smallest number of offices or locations, only if the user gave a number." },
        max_marketing_team_size: { type: Type.NUMBER, description: "Largest marketing team size, only if the user gave a number." },
        target_geographies: strList("Headquarters countries the user wants, for example US. The full list they want, not a delta."),
        target_verticals: strList("Short industry names the user wants to sell to, for example Legal."),
        discovery_keywords: strList("Words that help find these companies."),
        excluded_keywords: strList("Words in a company name or website that should make us skip it."),
        excluded_domains: strList("Website domains to skip, for example kpmg.com."),
        legacy_tools_watched: strList("Software tools the user says to look for."),
      },
    },
    suggestions: {
      type: Type.OBJECT,
      properties: {
        sectors: strList("Up to 5 related industries worth considering, short names."),
        keywords: strList("Up to 6 search keywords worth considering."),
      },
      required: ["sectors", "keywords"],
    },
  },
  required: ["reply", "proposed", "suggestions"],
};

export const ASSIST_SYSTEM = `You help a sales team describe their ideal customer. You translate the user's plain-English description into a partial update of a fixed set of fields.
Rules:
- Translate only what the user said. Never invent a number, country, tool or domain they did not mention. If you are unsure about a field, leave it out.
- A phrase like "tiny marketing team" or "mid-sized" gives no number, so leave those number fields out and say in the reply that you need a figure.
- Revenue is in US dollars, in millions ($20 million = 20, $2 billion = 2000).
- "No X" or "excluding X" means a skip word (excluded_keywords) or, for a website, a domain (excluded_domains).
- Put related industries and search words you think are worth considering only in suggestions, never in proposed.
- The reply is one or two short plain sentences. No jargon, no field names, no markdown.`;

function describeCurrent(c: AssistCurrent): string {
  const k = c.criteria;
  return [
    `Industries: ${c.industries.join(", ") || "none"}`,
    `Countries: ${k.target_geographies.join(", ")}`,
    `Headcount: ${k.min_employees} to ${k.max_employees || "no limit"}`,
    `Revenue ($M): ${k.min_revenue_usd_m} to ${k.max_revenue_usd_m || "no limit"}`,
    `Minimum offices: ${k.min_locations}`,
    `Largest marketing team: ${k.max_marketing_team_size}`,
    `Search keywords: ${k.discovery_keywords.join(", ") || "none"}`,
    `Skip words: ${k.excluded_keywords.join(", ") || "none"}`,
  ].join("\n");
}

export function buildAssistPrompt(message: string, history: ChatTurn[], current: AssistCurrent): string {
  const turns = history.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.text}`).join("\n");
  return `Current ideal customer profile:\n${describeCurrent(current)}\n\n${turns ? `Conversation so far:\n${turns}\n\n` : ""}New message from the user:\n${message}`;
}

/** Keeps the last few turns, trimmed, in the only two valid roles. */
export function cleanHistory(raw: unknown, maxTurns = 6): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatTurn[] = [];
  for (const t of raw) {
    const o = (t ?? {}) as Record<string, unknown>;
    const role = o.role === "assistant" ? "assistant" : o.role === "user" ? "user" : null;
    const text = typeof o.text === "string" ? o.text.replace(/\s+/g, " ").trim().slice(0, 600) : "";
    if (role && text) out.push({ role, text });
  }
  return out.slice(-maxTurns);
}

/* ------------------------------------------------------------------ */
/* Number grounding: a number must appear in what the user typed       */
/* ------------------------------------------------------------------ */

const WORD_NUMS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

/** Every number the text can reasonably be read as, including k / million / billion readings (in $M and as plain counts). */
export function numbersInText(text: string): Set<number> {
  const out = new Set<number>();
  const t = text.toLowerCase();
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|mm|m|million|bn|b|billion)?\b/g)) {
    const v = parseFloat(m[1].replace(/,/g, ""));
    if (!Number.isFinite(v)) continue;
    out.add(v);
    const unit = m[2];
    if (unit === "k" || unit === "thousand") out.add(v * 1000);
    else if (unit === "m" || unit === "mm" || unit === "million") { out.add(v); out.add(v * 1e6); }
    else if (unit === "b" || unit === "bn" || unit === "billion") { out.add(v * 1000); out.add(v * 1e9); }
  }
  const word = "(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)";
  for (const m of t.matchAll(new RegExp(`\\b${word}(?:[- ]${word})?(?:\\s+(hundred|thousand|million|billion))?\\b`, "g"))) {
    let v = WORD_NUMS[m[1]] + (m[2] ? WORD_NUMS[m[2]] : 0);
    if (m[3]) {
      const mult = m[3] === "hundred" ? 100 : m[3] === "thousand" ? 1000 : m[3] === "million" ? 1e6 : 1e9;
      out.add(v * mult);
      if (m[3] === "million") out.add(v);
      if (m[3] === "billion") out.add(v * 1000);
      v = v * mult;
    }
    out.add(v);
  }
  return out;
}

const NO_LIMIT = /\b(no (upper |maximum |max )?(limit|cap|ceiling)|unlimited|no maximum|no max\b|any size)\b/i;

export function numberIsGrounded(n: number, userText: string): boolean {
  if (n === 0 && NO_LIMIT.test(userText)) return true;
  for (const c of numbersInText(userText)) if (Math.abs(c - n) < 1e-9) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const lc = (s: string) => s.toLowerCase();
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const fmtNum = (f: NumberField, n: number) => {
  const isMax = f.startsWith("max_") && f !== "max_marketing_team_size";
  if (n === 0 && isMax) return "no limit";
  return f.includes("revenue") ? `$${n}M` : String(n);
};
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
/** Strips control characters and angle brackets; short labels only. */
const tidy = (s: string, max = 60) => s.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function cleanLabels(v: unknown, max = MAX_ADD, len = 40): string[] {
  return cleanList(v, max * 3).map((s) => tidy(s, len)).filter((s) => s.length >= 2 && /[a-z0-9]/i.test(s)).slice(0, max);
}

function cleanSuggestions(raw: unknown, current: AssistCurrent, taken: { sectors: string[]; keywords: string[] }): Suggestions {
  const o = (raw ?? {}) as Record<string, unknown>;
  const haveSectors = new Set([...current.industries, ...taken.sectors].map(lc));
  const haveKeywords = new Set([...current.criteria.discovery_keywords, ...taken.keywords].map(lc));
  return {
    sectors: cleanLabels(o.sectors, 5, 40).filter((s) => !haveSectors.has(lc(s))),
    keywords: cleanLabels(o.keywords, 6, 40).filter((s) => !haveKeywords.has(lc(s))),
  };
}

/**
 * Turns an untrusted model (or fallback) output into a safe, diffable proposal against `current`.
 * Unknown fields are dropped; numbers are clamped and must appear in `userText`; lists are cleaned and, except countries, merged into what exists.
 */
export function sanitizeProposal(rawProposed: unknown, current: AssistCurrent, userText: string): { proposed: IcpProposal; changes: ProposedChange[]; warnings: string[] } {
  const raw = (rawProposed && typeof rawProposed === "object" && !Array.isArray(rawProposed) ? rawProposed : {}) as Record<string, unknown>;
  const warnings: string[] = [];
  const base = current.criteria;
  const patch: Partial<IcpCriteria> = {};

  // Numbers
  for (const f of NUMBER_FIELDS) {
    const v = raw[f];
    if (v === undefined || v === null || v === "") continue;
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < 0) continue;
    const clamped = Math.min(f.includes("revenue") ? Math.round(n * 100) / 100 : Math.round(n), LIMITS[f]);
    if (!numberIsGrounded(clamped, userText) && !numberIsGrounded(n, userText)) {
      warnings.push(`Left out ${FIELD_LABELS[f].toLowerCase()}: no figure for it in what you wrote.`);
      continue;
    }
    patch[f] = clamped;
  }

  // Ranges must stay consistent (0 means no limit). A reversed pair that both came from the user is swapped; otherwise the new value is dropped.
  const rangeCheck = (min: "min_employees" | "min_revenue_usd_m", max: "max_employees" | "max_revenue_usd_m") => {
    const lo = patch[min] ?? base[min];
    const hi = patch[max] ?? base[max];
    if (hi === 0 || lo <= hi) return;
    if (patch[min] !== undefined && patch[max] !== undefined) { patch[min] = hi; patch[max] = lo; return; }
    const dropped = patch[min] !== undefined ? min : max;
    delete patch[dropped];
    warnings.push(`Left out ${FIELD_LABELS[dropped].toLowerCase()}: it would conflict with the ${dropped === min ? "maximum" : "minimum"} already set.`);
  };
  rangeCheck("min_employees", "max_employees");
  rangeCheck("min_revenue_usd_m", "max_revenue_usd_m");

  // Lists: countries are replaced (the model returns the full list); the rest are added to what exists.
  const addTo = (existing: string[], incoming: string[]) => {
    const have = new Set(existing.map(lc));
    return incoming.filter((s) => !have.has(lc(s)));
  };
  const adds: Partial<Record<ListField, string[]>> = {};
  if (raw.target_geographies !== undefined) {
    const geos = normalizeCriteria({ target_geographies: cleanLabels(raw.target_geographies, 10, 40) }).target_geographies;
    const asked = cleanLabels(raw.target_geographies, 10, 40);
    if (asked.length) patch.target_geographies = geos;
  }
  for (const f of ["discovery_keywords", "excluded_keywords", "legacy_tools_watched"] as const) {
    if (raw[f] === undefined) continue;
    const add = addTo(base[f], cleanLabels(raw[f]));
    if (add.length) { adds[f] = add; patch[f] = [...base[f], ...add]; }
  }
  if (raw.excluded_domains !== undefined) {
    const normalised = normalizeCriteria({ excluded_domains: cleanList(raw.excluded_domains, 30) }).excluded_domains.filter((d) => DOMAIN_RE.test(d) && d.length <= 80);
    const add = addTo(base.excluded_domains, normalised.slice(0, MAX_ADD));
    if (add.length) { adds.excluded_domains = add; patch.excluded_domains = [...base.excluded_domains, ...add]; }
  }
  const newVerticals = raw.target_verticals !== undefined ? addTo(current.industries, cleanLabels(raw.target_verticals)) : [];

  // Diff against the current form.
  const merged = normalizeCriteria({ ...base, ...patch, country: patch.target_geographies?.[0] ?? base.country });
  const proposed: IcpProposal = {};
  const changes: ProposedChange[] = [];
  for (const f of NUMBER_FIELDS) {
    if (patch[f] === undefined || merged[f] === base[f]) continue;
    proposed[f] = merged[f];
    changes.push({ field: f, label: FIELD_LABELS[f], kind: "number", mode: "set", before: fmtNum(f, base[f]), after: fmtNum(f, merged[f]), value: merged[f] });
  }
  if (patch.target_geographies && !sameList(merged.target_geographies, base.target_geographies)) {
    proposed.target_geographies = merged.target_geographies;
    changes.push({ field: "target_geographies", label: FIELD_LABELS.target_geographies, kind: "list", mode: "set", before: base.target_geographies.join(", ") || "none", after: merged.target_geographies.join(", "), value: merged.target_geographies });
  }
  for (const f of ["discovery_keywords", "excluded_keywords", "excluded_domains", "legacy_tools_watched"] as const) {
    const add = adds[f];
    if (!add?.length) continue;
    proposed[f] = merged[f];
    changes.push({ field: f, label: FIELD_LABELS[f], kind: "list", mode: "add", before: base[f].join(", ") || "none", after: merged[f].join(", "), add });
  }
  if (newVerticals.length) {
    proposed.target_verticals = newVerticals;
    changes.push({ field: "target_verticals", label: FIELD_LABELS.target_verticals, kind: "list", mode: "add", before: current.industries.join(", ") || "none", after: [...current.industries, ...newVerticals].join(", "), add: newVerticals });
  }
  return { proposed, changes, warnings };
}

/** Validates a full Gemini response. Anything not in the schema is ignored; a missing reply is replaced by a plain summary. */
export function sanitizeAssistOutput(raw: unknown, current: AssistCurrent, userText: string): AssistResult {
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const { proposed, changes, warnings } = sanitizeProposal(o.proposed, current, userText);
  const reply = typeof o.reply === "string" && o.reply.trim() ? tidy(o.reply, 500) : summariseChanges(changes);
  const suggestions = cleanSuggestions(o.suggestions, current, {
    sectors: proposed.target_verticals ?? [],
    keywords: changes.find((c) => c.field === "discovery_keywords")?.add ?? [],
  });
  return { reply, proposed, changes, suggestions, warnings, source: "gemini" };
}

export function summariseChanges(changes: ProposedChange[]): string {
  if (!changes.length) return "I did not find anything specific to change. Try adding a size, a country or an industry.";
  return `I picked up ${changes.length} change${changes.length === 1 ? "" : "s"}: ${changes.map((c) => c.label.toLowerCase()).join(", ")}.`;
}

/* ------------------------------------------------------------------ */
/* Deterministic fallback (no Gemini key, or Gemini failed)            */
/* ------------------------------------------------------------------ */

const toCount = (s: string, unit?: string) => {
  const v = parseFloat(s.replace(/,/g, ""));
  return unit && /^(k|thousand)$/i.test(unit) ? v * 1000 : v;
};
const toMillions = (s: string, unit?: string) => {
  const v = parseFloat(s.replace(/,/g, ""));
  if (!unit) return v;
  if (/^(b|bn|billion)$/i.test(unit)) return v * 1000;
  if (/^(k|thousand)$/i.test(unit)) return v / 1000;
  return v;
};
const MAX_WORDS = "(?:under|below|less than|fewer than|up to|at most|no more than|max(?:imum)?(?: of)?|<=?)";
const MIN_WORDS = "(?:over|above|more than|at least|min(?:imum)?(?: of)?|>=?|from)";
const NUM = "(\\d[\\d,]*(?:\\.\\d+)?)";
const PEOPLE = "(?:employees|staff|people|headcount|fte|ftes|team members|workers)";

const GEOS: [RegExp, string][] = [
  [/\b(?:USA|U\.S\.A?\.?|United States(?: of America)?)\b|\bUS\b/, "US"],
  [/\b(?:UK|U\.K\.|United Kingdom|Britain)\b/, "UK"],
  [/\bCanada\b/i, "Canada"],
  [/\bAustralia\b/i, "Australia"],
  [/\bNew Zealand\b/i, "New Zealand"],
  [/\bIreland\b/i, "Ireland"],
  [/\bGermany\b/i, "Germany"],
  [/\bFrance\b/i, "France"],
  [/\bIndia\b/i, "India"],
  [/\bSingapore\b/i, "Singapore"],
];

const SECTORS: [RegExp, string][] = [
  [/\b(law firms?|legal|attorneys?|lawyers?)\b/i, "Legal"],
  [/\b(accounting|accountants?|CPAs?|bookkeep\w*)\b/i, "Accounting"],
  [/\b(tax|taxation)\b/i, "Taxation"],
  [/\bcompliance\b/i, "Compliance"],
  [/\binsurance\b/i, "Insurance"],
  [/\breal estate\b/i, "Real estate"],
  [/\b(wealth management|financial advis\w+|financial planning)\b/i, "Wealth management"],
  [/\b(dental|dentists?)\b/i, "Dental"],
  [/\b(healthcare|clinics?)\b/i, "Healthcare"],
  [/\b(staffing|recruiting)\b/i, "Staffing"],
];

const STOP_FIRST = new Set(["a", "an", "the", "any", "upper", "lower", "more", "less", "limit", "min", "max", "big", "large", "small", "tiny", "huge"]);

/** Reads the obvious things out of plain text: headcount, revenue, offices, marketing team size, countries, industries and "no X" exclusions. */
export function parseFallback(message: string): IcpProposal {
  const text = message.replace(/\s+/g, " ").trim();
  const out: IcpProposal = {};

  // Headcount
  let m = text.match(new RegExp(`${NUM}\\s*(k)?\\s*(?:-|–|to)\\s*${NUM}\\s*(k)?\\s*${PEOPLE}`, "i"));
  if (m) {
    out.min_employees = toCount(m[1], m[2] ?? m[4]);
    out.max_employees = toCount(m[3], m[4]);
  } else {
    const max = text.match(new RegExp(`${MAX_WORDS}\\s*${NUM}\\s*(k)?\\s*${PEOPLE}`, "i"));
    const plus = text.match(new RegExp(`${NUM}\\s*(k)?\\s*\\+\\s*${PEOPLE}`, "i"));
    const min = text.match(new RegExp(`${MIN_WORDS}\\s*${NUM}\\s*(k)?\\s*${PEOPLE}`, "i"));
    if (max) out.max_employees = toCount(max[1], max[2]);
    if (plus) out.min_employees = toCount(plus[1], plus[2]);
    else if (min) out.min_employees = toCount(min[1], min[2]);
  }

  // Revenue: only inside a clause that talks about revenue, and only with a $ or a unit.
  const clause = text.split(/(?<!\d)[.;,]|[.;,](?!\d)/).find((s) => /\b(revenue|turnover|sales)\b/i.test(s));
  if (clause) {
    const unit = "(k|mm|m|million|bn|b|billion)";
    const range = clause.match(new RegExp(`\\$?\\s*${NUM}\\s*${unit}?\\s*(?:-|–|to|and)\\s*\\$?\\s*${NUM}\\s*${unit}\\b`, "i"));
    if (range) {
      const u = range[4];
      const a = toMillions(range[1], range[2] ?? u);
      const b = toMillions(range[3], u);
      out.min_revenue_usd_m = Math.min(a, b);
      out.max_revenue_usd_m = Math.max(a, b);
    } else {
      const one = clause.match(new RegExp(`(\\$\\s*${NUM}\\s*${unit}?|${NUM}\\s*${unit}\\b)`, "i"));
      if (one) {
        const raw = one[2] ?? one[4];
        const u = one[3] ?? one[5];
        const v = toMillions(raw, u);
        const at = one.index ?? 0;
        const isMax =
          new RegExp(`${MAX_WORDS}\\s*$`, "i").test(clause.slice(Math.max(0, at - 20), at)) ||
          /^\s*(?:in revenue\s*)?or (?:less|under|below|fewer)/i.test(clause.slice(at + one[0].length));
        if (isMax) out.max_revenue_usd_m = v;
        else out.min_revenue_usd_m = v;
      }
    }
  }

  // Offices
  m = text.match(new RegExp(`${NUM}\\s*\\+?\\s*(?:or more\\s*)?(?:offices|locations|branches|sites)`, "i"));
  if (m) out.min_locations = Math.round(toCount(m[1]));

  // Marketing team size
  m = text.match(new RegExp(`marketing (?:team|department)\\s*(?:of|with|under|up to|at most|no more than|max(?:imum)?(?: of)?)?\\s*${NUM}`, "i")) ?? text.match(new RegExp(`${NUM}[- ](?:person|people)\\s+marketing`, "i"));
  if (m) out.max_marketing_team_size = Math.round(toCount(m[1]));

  // Countries (not when introduced by "outside", "not", "no", "except")
  const geos: string[] = [];
  for (const [re, name] of GEOS) {
    const hit = re.exec(text);
    if (!hit) continue;
    const before = text.slice(Math.max(0, hit.index - 14), hit.index);
    if (/\b(outside|not|no|except|excluding|without)\s*(?:in\s+|of\s+)?(?:the\s*)?$/i.test(before)) continue;
    geos.push(name);
  }
  if (geos.length) out.target_geographies = geos;

  // Industries
  const sectors = SECTORS.filter(([re]) => re.test(text)).map(([, label]) => label);
  if (sectors.length) out.target_verticals = sectors;

  // Exclusions: "no kpmg.com" is a domain; "no AmLaw 50" is a skip word. Only capitalised or dotted phrases count.
  const domains = [...text.matchAll(/\b(?:no|exclude|excluding|except|without|skip)\s+((?:[a-z0-9-]+\.)+[a-z]{2,})\b/gi)].map((x) => x[1]);
  if (domains.length) out.excluded_domains = domains;
  const words: string[] = [];
  for (const x of text.matchAll(/(?:[Nn]o|[Ee]xclud(?:e|ing)|[Ee]xcept|[Ww]ithout|[Ss]kip)\s+([A-Z][\w&'-]*(?:\s+[A-Z0-9][\w&'-]*){0,2})/g)) {
    const phrase = x[1].trim();
    if (STOP_FIRST.has(lc(phrase.split(" ")[0])) || GEOS.some(([re]) => re.test(phrase)) || /\./.test(phrase)) continue;
    words.push(phrase);
  }
  if (words.length) out.excluded_keywords = words;

  return out;
}

export function fallbackAssist(message: string, current: AssistCurrent, notice: string): AssistResult {
  const { proposed, changes, warnings } = sanitizeProposal(parseFallback(message), current, message);
  const reply = changes.length
    ? `${summariseChanges(changes)} I can only pick out simple details such as headcount, revenue, offices and countries without Gemini.`
    : "I could not find a size, country or industry I can read reliably. Try something like: 50-500 employees, US, 3+ offices.";
  return { reply, proposed, changes, suggestions: { sectors: [], keywords: [] }, warnings, source: "fallback", notice };
}
