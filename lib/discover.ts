import { db, parseJSON } from "./db";
import { stage } from "./stage-log";
import { Type } from "@google/genai";
import { geminiGrounded, geminiJSON, hasGemini } from "./gemini";
import { hunterMode } from "./hunter";
import { getIcp, IcpCriteria } from "./icp";
import { domainStem } from "./brand";
import { exclusionReason } from "./exclusions";
import { isCandidateDomain, rootDomain } from "./scraper";
import { hasSerper, serperSearch } from "./serper";

/**
 * "Find 10 new companies": finds companies that meet the ICP, in two steps, then hands them to the scanner.
 *   1. Gemini (Google Search grounded) proposes real companies for each ICP industry and place (Hunter Discover tops up for free if short)
 *   2. Serper (Google) searches each proposed company once and Gemini judges the results against the ICP, so only companies with
 *      evidence of fitting are scanned (the evidence quote must really be in the search results)
 * The scanner then reads each company's own website and scores it. If fewer than 10 fit after the scan, "top up" repeats the two steps
 * (in new places) for the same run, up to a cap, until 10 fit.
 *
 * Nothing is ever paid for twice:
 *   - a domain that is already a company, in the scan queue, or in an industry search is dropped before any search or scan
 *   - each (tool, industry, place) Gemini search runs once, ever (discovery_queries), so the next click goes to new ground
 *   - Hunter contact lookups are once per domain, and only for companies that fit
 */

export const MAX_FIND = 10;
const MAX_SERPER_SEARCHES = () => (Number(process.env.DISCOVER_MAX_SEARCHES) > 0 ? Number(process.env.DISCOVER_MAX_SEARCHES) : 4);
const MAX_HUNTER_CALLS = 4;
const MAX_GEMINI_CALLS = 2;

const US_PLACES = [
  "New York", "California", "Texas", "Florida", "Illinois", "Pennsylvania", "Ohio", "Georgia", "North Carolina", "Massachusetts",
  "New Jersey", "Virginia", "Washington", "Arizona", "Minnesota", "Colorado", "Michigan", "Tennessee", "Missouri", "Maryland",
];

export interface ToolLog { tool: "hunter_discover" | "serper" | "gemini_search"; tried: number; found: number; queued: number; note?: string }
export interface DiscoverResult { runId: string; wanted: number; queued: number; skippedKnown: number; tools: ToolLog[]; note: string }

interface Cand { domain: string; name?: string; tool: ToolLog["tool"] }

const HUNTER_BUCKETS: [number, number, string][] = [
  [1, 10, "1-10"], [11, 50, "11-50"], [51, 200, "51-200"], [201, 500, "201-500"], [501, 1000, "501-1000"], [1001, 5000, "1001-5000"], [5001, 10000, "5001-10000"], [10001, Infinity, "10001+"],
];
/** Every Hunter headcount bucket that overlaps the ICP's headcount range (a maximum of 0 means no upper limit). */
const bucketsBetween = (min: number, max: number) => HUNTER_BUCKETS.filter(([lo, hi]) => hi >= min && (max <= 0 || lo <= max)).map(([, , label]) => label);

const geoName = (g: string) => (g === "US" ? "United States" : g);
const countryName = (c: IcpCriteria) => c.target_geographies.map(geoName).join(" or ");
const ISO: Record<string, string> = { us: "US", "united states": "US", canada: "CA", "united kingdom": "GB", uk: "GB", "great britain": "GB", australia: "AU", ireland: "IE", india: "IN", germany: "DE", france: "FR", singapore: "SG", netherlands: "NL" };
/** Hunter wants ISO country codes; names it cannot map are dropped (Hunter then searches the rest). */
const isoCountries = (c: IcpCriteria) => [...new Set(c.target_geographies.map((g) => (/^[A-Za-z]{2}$/.test(g) ? g.toUpperCase() : ISO[g.toLowerCase()])).filter(Boolean))];
const keywordText = (c: IcpCriteria) => c.discovery_keywords.slice(0, 4).join(" OR ");

async function knownSet(domains: string[]): Promise<Set<string>> {
  if (!domains.length) return new Set();
  const [a, b, c] = await Promise.all([
    db.company.findMany({ where: { domain: { in: domains } }, select: { domain: true } }),
    db.scrapeQueue.findMany({ where: { domain: { in: domains } }, select: { domain: true } }),
    db.sectorCandidate.findMany({ where: { domain: { in: domains } }, select: { domain: true } }),
  ]);
  return new Set([...a, ...b, ...c].map((x) => x.domain));
}

/** Up to 100 most recently seen domains, sent to Hunter's exclude filter so it never returns them again. */
async function recentKnown(): Promise<string[]> {
  const [a, b, c] = await Promise.all([
    db.company.findMany({ select: { domain: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.scrapeQueue.findMany({ select: { domain: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.sectorCandidate.findMany({ select: { domain: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return [...new Set([...a, ...b, ...c].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime()).map((x) => x.domain))].slice(0, 100);
}

/** A US ICP skips other countries' sites (kpmg.ca, bdo.co.uk): they would only be scanned to be rejected. */
const OK_FOREIGN_LOOKING_TLDS = new Set(["us", "co", "io", "ai", "me", "tv"]);
function fitsCountry(domain: string, criteria: IcpCriteria): boolean {
  if (!criteria.target_geographies.every((g) => g === "US")) return true;
  const tld = domain.split(".").pop() ?? "";
  return tld.length !== 2 || OK_FOREIGN_LOOKING_TLDS.has(tld);
}

/** Brand stems of everything we already have (kpmg.com known means kpmg.ca is the same company, so skip it too). */
async function knownStems(): Promise<Set<string>> {
  const [a, b, c] = await Promise.all([
    db.company.findMany({ select: { domain: true } }),
    db.scrapeQueue.findMany({ select: { domain: true } }),
    db.sectorCandidate.findMany({ select: { domain: true } }),
  ]);
  return new Set([...a, ...b, ...c].map((x) => domainStem(x.domain)));
}

async function claimSearch(key: string): Promise<boolean> {
  try { await db.discoveryQuery.create({ data: { key } }); return true; } catch { return false; } // unique key: already run before
}
async function searchUsed(key: string) { return !!(await db.discoveryQuery.findUnique({ where: { key } })); }

/** Next unused place for a (tool, industry): the first search of each place is the only one we ever run. */
async function nextPlace(tool: string, vertical: string, criteria: IcpCriteria): Promise<string | null> {
  const places = criteria.target_geographies.includes("US") ? US_PLACES : criteria.target_geographies.map(geoName);
  for (const p of places) if (!(await searchUsed(`${tool}|${vertical}|${p}`))) return p;
  return null;
}

/* ---------------- tool 1: Hunter Discover (free) ---------------- */
async function viaHunter(verticals: { key: string; label: string }[], criteria: IcpCriteria, need: number, log: ToolLog): Promise<Cand[]> {
  if (hunterMode() !== "live") { log.note = "Skipped: no live Hunter key"; return []; }
  const out: Cand[] = [];
  const exclude = await recentKnown();
  // Round-robin the industries, one call each, so one industry can't crowd out the others.
  for (let i = 0; i < MAX_HUNTER_CALLS && out.length < need * 2; i++) {
    const v = verticals[i % verticals.length];
    // Hunter's free plan cannot page, so the exclude list (every known domain) is what moves each new click on.
    const body = {
      query: `${v.label} companies in ${countryName(criteria)}`,
      headquarters_location: isoCountries(criteria).length ? { include: isoCountries(criteria).map((country) => ({ country })) } : undefined,
      headcount: bucketsBetween(criteria.min_employees, criteria.max_employees),
      keywords: criteria.discovery_keywords.length ? { include: criteria.discovery_keywords.slice(0, 10), match: "any" } : undefined,
      company_type: { exclude: ["government agency", "non profit", "educational", "educational institution", "self employed", "sole proprietorship"] },
      // Your excluded domains first, then the most recently seen companies; Hunter allows 100 in total.
      organization: { exclude: { domain: [...new Set([...criteria.excluded_domains, ...exclude, ...out.map((c) => c.domain)])].slice(0, 100) } },
      limit: 100,
    };
    log.tried++;
    try {
      const r = await fetch("https://api.hunter.io/v2/discover", {
        method: "POST",
        headers: { "content-type": "application/json", "X-API-KEY": process.env.HUNTER_API_KEY! },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
      if (r.status === 403 || r.status === 401) { log.note = "Hunter Discover is not available on this plan or key"; break; }
      if (r.status === 429) { log.note = "Hunter rate limit reached"; break; }
      if (!r.ok) { log.note = `Hunter Discover HTTP ${r.status}`; continue; }
      const j = (await r.json()) as { data?: { domain: string; organization?: string }[] };
      for (const x of j.data ?? []) {
        const d = rootDomain(x.domain ?? "");
        if (isCandidateDomain(d) && !out.some((c) => c.domain === d)) out.push({ domain: d, name: x.organization, tool: "hunter_discover" });
      }
    } catch (e) { log.note = `Hunter Discover failed: ${(e as Error).message}`; break; }
  }
  log.found = out.length;
  return out;
}

/* ---------------- tool 2: Serper (Google web search) ---------------- */
async function viaSerper(verticals: { key: string; label: string }[], criteria: IcpCriteria, need: number, log: ToolLog): Promise<Cand[]> {
  if (!hasSerper()) { log.note = "Skipped: no Serper key"; return []; }
  const out: Cand[] = [];
  for (let i = 0; i < MAX_SERPER_SEARCHES() && out.length < need * 2; i++) {
    const v = verticals[i % verticals.length];
    const place = await nextPlace("serper", v.key, criteria);
    if (!place) continue;
    if (!(await claimSearch(`serper|${v.key}|${place}`))) continue;
    const kw = keywordText(criteria);
    const q = `${v.label} firm ${place} ${criteria.target_geographies.includes("US") ? "United States" : ""} "employees" headquarters${kw ? ` (${kw})` : ""}`.replace(/\s+/g, " ").trim();
    log.tried++;
    try {
      for (const r of await serperSearch(q, { num: 10 })) {
        const d = rootDomain(r.link);
        if (isCandidateDomain(d) && !out.some((c) => c.domain === d)) out.push({ domain: d, tool: "serper" });
      }
    } catch (e) { log.note = `Serper failed: ${(e as Error).message}`; break; }
  }
  log.found = out.length;
  return out;
}

/* ---------------- tool 3: Gemini + Google Search grounding ---------------- */
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
async function viaGemini(verticals: { key: string; label: string }[], criteria: IcpCriteria, need: number, log: ToolLog): Promise<Cand[]> {
  if (!hasGemini()) { log.note = "Skipped: no Gemini key"; return []; }
  const out: Cand[] = [];
  for (let i = 0; i < MAX_GEMINI_CALLS && out.length < need * 2; i++) {
    const v = verticals[i % verticals.length];
    const place = await nextPlace("gemini", v.key, criteria);
    if (!place) continue;
    if (!(await claimSearch(`gemini|${v.key}|${place}`))) continue;
    log.tried++;
    try {
      const a = await geminiGrounded({
        system: `You have Google Search. List real ${v.label} companies from the search results only. Reply with ONLY lines in exactly this form, nothing else:\nCOMPANY: <name> | DOMAIN: <the company's own website domain>\nNever invent a company or a domain.`,
        prompt: `${v.label} firms headquartered in ${place}${criteria.target_geographies.includes("US") ? ", United States" : ""} with ${criteria.min_employees}${criteria.max_employees > 0 ? ` to ${criteria.max_employees}` : "+"} employees${criteria.discovery_keywords.length ? ` (related to: ${criteria.discovery_keywords.slice(0, 4).join(", ")})` : ""}. Up to 15 companies.`,
      });
      // A line counts only if Google marked it as backed by search results.
      const backed = (line: string) => a.supports.some((s) => { const t = norm(s.text); return t.length >= 8 && (norm(line).includes(t) || t.includes(norm(line))); });
      for (const line of a.text.split("\n")) {
        const m = line.match(/COMPANY:\s*(.+?)\s*\|\s*DOMAIN:\s*([a-z0-9.-]+\.[a-z]{2,})/i);
        if (!m || !a.sources.length || !backed(line)) continue;
        const d = rootDomain(m[2]);
        if (isCandidateDomain(d) && !out.some((c) => c.domain === d)) out.push({ domain: d, name: m[1], tool: "gemini_search" });
      }
    } catch (e) { log.note = `Gemini search failed: ${(e as Error).message}`; break; }
  }
  log.found = out.length;
  return out;
}

/* ---------------- run ---------------- */

/** True while any of the run's websites are still waiting to be scanned or being scanned right now. */
export async function runIsActive(runId: string): Promise<boolean> {
  const now = new Date();
  const n = await db.scrapeQueue.count({
    where: { runId, OR: [{ status: "scraping" }, { status: "queued", OR: [{ notBefore: null }, { notBefore: { lte: now } }] }] },
  });
  return n > 0;
}

/* ---------------- ICP-first discovery: Gemini proposes, Serper shortlists ---------------- */

type Icp = Awaited<ReturnType<typeof getIcp>>;

/** The outside world for the two ICP-first steps; tests swap it so no real Gemini or Serper call is made. */
const io = { ground: geminiGrounded, json: geminiJSON, search: serperSearch };
export function setDiscoverIO(o: Partial<typeof io> | null) { Object.assign(io, { ground: geminiGrounded, json: geminiJSON, search: serperSearch }, o ?? {}); }
interface Prep { stems: Set<string>; seen: Set<string>; skippedKnown: number; excluded: number }

const GEMINI_CALLS = () => (Number(process.env.DISCOVER_GEMINI_CALLS) > 0 ? Number(process.env.DISCOVER_GEMINI_CALLS) : 4);
const VERIFY_MAX = () => (Number(process.env.DISCOVER_VERIFY_MAX) > 0 ? Number(process.env.DISCOVER_VERIFY_MAX) : 20);
const GATHER_BUDGET_MS = 85_000;

/** Drops what we already know, what the ICP excludes and what is in the wrong country; everything left is new. */
async function admit(cands: Cand[], icp: Icp, p: Prep): Promise<Cand[]> {
  const fresh = cands.filter((c) => !p.seen.has(c.domain));
  const known = await knownSet(fresh.map((c) => c.domain));
  const out: Cand[] = [];
  for (const c of fresh) {
    p.seen.add(c.domain);
    if (!fitsCountry(c.domain, icp.criteria)) continue;
    if (exclusionReason(icp.criteria, c.name, c.domain)) { p.excluded++; continue; }
    if (known.has(c.domain) || p.stems.has(domainStem(c.domain))) { p.skippedKnown++; continue; }
    p.stems.add(domainStem(c.domain));
    out.push(c);
  }
  return out;
}

/** The ICP in plain words, used to steer Gemini's search and to judge each company. */
function icpBrief(icp: Icp): string {
  const c = icp.criteria;
  const bits = [
    `headquartered in ${countryName(c)}`,
    `${c.min_employees}${c.max_employees > 0 ? ` to ${c.max_employees}` : "+"} employees`,
    c.min_revenue_usd_m > 0 ? `annual revenue above $${c.min_revenue_usd_m}M${c.max_revenue_usd_m > 0 ? ` and below $${c.max_revenue_usd_m}M` : ""}` : "",
    c.min_locations > 1 ? `at least ${c.min_locations} offices or locations` : "",
    c.max_marketing_team_size > 0 ? `a lean marketing team (about ${c.max_marketing_team_size} people or fewer)` : "",
    c.discovery_keywords.length ? `related to: ${c.discovery_keywords.slice(0, 8).join(", ")}` : "",
  ].filter(Boolean);
  const never = [...c.excluded_keywords, ...c.excluded_domains.slice(0, 12)].filter(Boolean);
  return `${bits.join("; ")}.${never.length ? ` Never include: ${never.join(", ")}.` : ""}`;
}

/**
 * STEP 1: Gemini (Google Search grounded) proposes real companies that match the ICP for one industry and one place.
 * A line is kept only if Google marked it as backed by search results; each (industry, place) is searched once, ever.
 */
async function proposeWithGemini(icp: Icp, verticals: { key: string; label: string }[], target: number, p: Prep, log: ToolLog, deadline: number): Promise<Cand[]> {
  const out: Cand[] = [];
  const brief = icpBrief(icp);
  for (let i = 0; i < GEMINI_CALLS() && out.length < target && Date.now() < deadline; i++) {
    const v = verticals[i % verticals.length];
    const place = await nextPlace("gemini", v.key, icp.criteria);
    if (!place) continue;
    if (!(await claimSearch(`gemini|${v.key}|${place}`))) continue;
    log.tried++;
    try {
      const a = await io.ground({
        system: `You have Google Search. List real ${v.label} companies that meet the ideal customer profile, taken from the search results only. Reply with ONLY lines in exactly this form, nothing else:\nCOMPANY: <name> | DOMAIN: <the company's own website domain>\nNever invent a company or a domain. Skip companies that clearly do not meet the profile.`,
        prompt: `Ideal customer profile: ${v.label} firms ${brief}\nFocus on firms in or near ${place}. List up to 15 different companies that match ALL of the profile.`,
      });
      const backed = (line: string) => a.supports.some((s) => { const t = norm(s.text); return t.length >= 8 && (norm(line).includes(t) || t.includes(norm(line))); });
      const found: Cand[] = [];
      for (const line of a.text.split("\n")) {
        const m = line.match(/COMPANY:\s*(.+?)\s*\|\s*DOMAIN:\s*([a-z0-9.-]+\.[a-z]{2,})/i);
        if (!m || !a.sources.length || !backed(line)) continue;
        const d = rootDomain(m[2]);
        if (isCandidateDomain(d) && !found.some((c) => c.domain === d)) found.push({ domain: d, name: m[1], tool: "gemini_search" });
      }
      log.found += found.length;
      out.push(...(await admit(found, icp, p)));
    } catch (e) { log.note = `Gemini search failed: ${(e as Error).message}`; break; }
  }
  log.queued = out.length; // for this tool "queued" means: new companies proposed
  return out;
}

/** Free top-up when Gemini alone did not produce enough: Hunter Discover, filtered by the same ICP. */
async function proposeWithHunter(icp: Icp, verticals: { key: string; label: string }[], target: number, p: Prep, log: ToolLog): Promise<Cand[]> {
  const raw = await viaHunter(verticals, icp.criteria, Math.ceil(target / 2), log);
  const out = await admit(raw, icp, p);
  log.queued = out.length;
  return out;
}

interface Verdict { domain: string; verdict: "fit" | "unclear" | "no"; hq_country: string; employees: string; evidence: string }
const VERDICT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    results: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          domain: { type: Type.STRING }, verdict: { type: Type.STRING, enum: ["fit", "unclear", "no"] },
          hq_country: { type: Type.STRING }, employees: { type: Type.STRING }, evidence: { type: Type.STRING },
        },
        required: ["domain", "verdict", "hq_country", "employees", "evidence"],
      },
    },
  },
  required: ["results"],
};
const JUDGE_SYSTEM = `You shortlist companies for an ideal customer profile using ONLY the Google search results given for each company. Never use outside knowledge.
For each company return a verdict:
- "fit": the results support that it is headquartered in a target country AND its size (employees, offices or revenue) is consistent with the profile.
- "no": the results show it clearly does NOT fit (headquartered outside the target countries, far outside the size range, or a nonprofit, government body, university, association or a giant national/global firm).
- "unclear": the results neither support nor contradict the profile.
"evidence" must be one short phrase copied word for word from the results that supports your verdict ("" for unclear). hq_country and employees are what the results say ("unknown" if not stated).`;

/**
 * STEP 2: Serper (Google) searches each proposed company once and Gemini judges the results against the ICP, so only companies with
 * evidence of fitting are scanned. The evidence quote must really appear in the search results, otherwise the verdict is downgraded.
 */
async function shortlistWithSerper(pool: Cand[], icp: Icp, take: number, log: ToolLog, deadline: number): Promise<Cand[]> {
  if (!hasSerper() || !hasGemini()) { log.note = !hasSerper() ? "Skipped: no Serper key, so candidates went straight to scanning" : "Skipped: no Gemini key"; log.found = Math.min(pool.length, take); return pool.slice(0, take); }
  const todo = pool.slice(0, VERIFY_MAX());
  const evidence = new Map<string, string>();
  for (let i = 0; i < todo.length && Date.now() < deadline; i += 5) {
    await Promise.all(todo.slice(i, i + 5).map(async (c) => {
      log.tried++;
      try {
        const rs = await io.search(`"${c.name ?? domainStem(c.domain)}" ${c.domain} headquarters employees offices locations`, { num: 5 });
        evidence.set(c.domain, rs.map((r, k) => `[${k + 1}] ${r.title}. ${r.snippet}`).join("\n"));
      } catch (e) { log.note = `Serper failed: ${(e as Error).message}`; }
    }));
  }
  const checked = todo.filter((c) => evidence.get(c.domain));
  const verdicts = new Map<string, Verdict>();
  for (let i = 0; i < checked.length; i += 8) {
    const batch = checked.slice(i, i + 8);
    try {
      const res = await io.json<{ results: Verdict[] }>({
        system: JUDGE_SYSTEM,
        prompt: `Ideal customer profile: ${icpBrief(icp)}\n\n${batch.map((c) => `### ${c.name ?? c.domain} (${c.domain})\n${evidence.get(c.domain)}`).join("\n\n")}`,
        schema: VERDICT_SCHEMA,
        temperature: 0,
      });
      for (const r of res.results ?? []) {
        const c = batch.find((b) => b.domain === r.domain.toLowerCase().replace(/^www\./, ""));
        if (!c) continue;
        // The quote must really be in the search results; an unbacked verdict is treated as "unclear", never as a rejection or a pass.
        const backed = r.evidence && norm(evidence.get(c.domain)!).includes(norm(r.evidence));
        verdicts.set(c.domain, backed || r.verdict === "unclear" ? r : { ...r, verdict: "unclear" });
      }
    } catch (e) { log.note = `Gemini shortlist failed: ${(e as Error).message}`; }
  }
  const rank = (c: Cand) => { const v = verdicts.get(c.domain)?.verdict; return v === "fit" ? 0 : v === "unclear" || !v ? 1 : 2; };
  const keep = pool.map((c, idx) => ({ c, idx })).filter((x) => rank(x.c) < 2).sort((a, b) => rank(a.c) - rank(b.c) || a.idx - b.idx).map((x) => x.c);
  const fit = keep.filter((c) => verdicts.get(c.domain)?.verdict === "fit").length;
  const dropped = pool.filter((c) => rank(c) === 2).length;
  log.found = fit;
  log.note = `${fit} matched your ICP in Google results, ${keep.length - fit} unclear, ${dropped} ruled out before scanning`;
  return keep.slice(0, take);
}

/** One round: propose with Gemini (then Hunter Discover if short), shortlist with Serper. Falls back to the older tools when Gemini is unavailable. */
async function gatherShortlist(icp: Icp, need: number, logs: ToolLog[], p: Prep): Promise<Cand[]> {
  const verticals = icp.target_verticals.filter((v) => v.key !== "other").map((v) => ({ key: v.key, label: v.label }));
  const [lGem, lHunt, lSer] = logs;
  const take = Math.min(20, Math.ceil(need * 1.5));
  const deadline = Date.now() + GATHER_BUDGET_MS;

  if (!hasGemini()) {
    // Older behaviour (no Gemini key): Hunter Discover, then Serper web search.
    const fresh: Cand[] = [];
    for (const [log, find] of [[lHunt, viaHunter], [lSer, viaSerper]] as const) {
      if (fresh.length >= take) break;
      const got = await admit(await find(verticals, icp.criteria, take - fresh.length, log), icp, p);
      log.queued += got.length;
      fresh.push(...got.slice(0, take - fresh.length));
    }
    lGem.note = "Skipped: no Gemini key";
    return fresh;
  }

  const pool = await proposeWithGemini(icp, verticals, take * 2, p, lGem, deadline);
  if (pool.length < take * 2) pool.push(...(await proposeWithHunter(icp, verticals, take * 2 - pool.length, p, lHunt)));
  else lHunt.note = "Not needed: Gemini already proposed enough companies";
  if (!pool.length) return [];
  return shortlistWithSerper(pool, icp, take, lSer, deadline);
}

/** The search, as one live stage: the web search (Gemini) proposes firms, Hunter/Serper top up and shortlist, known firms are dropped. */
async function searchStage(trace: string | null | undefined, id: string, icp: Icp, need: number, logs: ToolLog[], prep: Prep, suffix = ""): Promise<Cand[]> {
  const run = () => gatherShortlist(icp, need, logs, prep);
  if (!trace) return run();
  return stage("discover", trace, id, `Searching the web via Gemini Search & discovery index for matching US firms...${suffix}`, run, (r) => `${logs[0].found} suggested by web research, ${r.length} new after removing ${prep.skippedKnown} already known${prep.excluded ? ` and ${prep.excluded} excluded by your rules` : ""}`);
}

const newLogs = (): ToolLog[] => [
  { tool: "gemini_search", tried: 0, found: 0, queued: 0 },
  { tool: "hunter_discover", tried: 0, found: 0, queued: 0 },
  { tool: "serper", tried: 0, found: 0, queued: 0 },
];
const newPrep = async (): Promise<Prep> => ({ stems: await knownStems(), seen: new Set<string>(), skippedKnown: 0, excluded: 0 });

export async function startDiscovery(opts: { count?: number; trace?: string | null } = {}): Promise<DiscoverResult> {
  const want = Math.max(1, Math.min(MAX_FIND, Math.round(Number.isFinite(Number(opts.count)) ? Number(opts.count) : MAX_FIND)));
  const open = await db.discoveryRun.findFirst({ where: { status: "running" }, orderBy: { createdAt: "desc" } });
  if (open && (await runIsActive(open.id))) throw new Error("A search for new companies is still being scanned. Wait for it to finish first.");
  if (open) await db.discoveryRun.update({ where: { id: open.id }, data: { status: "done", finishedAt: new Date() } });

  const icp = await getIcp();
  if (!icp.target_verticals.filter((v) => v.key !== "other").length) throw new Error('Your ICP has no industries to search. Add one under "Who We Target".');

  const logs = newLogs();
  const prep = await newPrep();
  const fresh = await searchStage(opts.trace, "search", icp, want, logs, prep);

  const run = await db.discoveryRun.create({ data: { wanted: want, status: fresh.length ? "running" : "done", finishedAt: fresh.length ? null : new Date() } });
  let queued = 0;
  for (const c of fresh) {
    try { await db.scrapeQueue.create({ data: { domain: c.domain, runId: run.id } }); queued++; } catch { prep.skippedKnown++; } // lost a race: already queued
  }
  const extra = prep.excluded ? ` ${prep.excluded} matched your exclusion rules and were skipped.` : "";
  const note = !fresh.length
    ? `No new companies found. ${prep.skippedKnown ? `${prep.skippedKnown} result(s) were already known and skipped. ` : ""}${prep.excluded ? `${prep.excluded} matched your exclusion rules. ` : ""}Add website addresses by hand with "Add websites to scan", or loosen your ICP, or try again later.`
    : `Gemini proposed companies for your ICP and Google (Serper) shortlisted ${queued} to scan. The scan decides which ${want} fit.${extra}`;
  await db.discoveryRun.update({ where: { id: run.id }, data: { queued, skippedKnown: prep.skippedKnown, tools: JSON.stringify(logs), note } });
  return { runId: run.id, wanted: want, queued, skippedKnown: prep.skippedKnown, tools: logs, note };
}

/** Largest number of companies one run may queue in total (first round plus top-ups), so a stubborn ICP cannot run up credits forever. */
const RUN_QUEUE_CAP = (want: number) => want * 4;

/**
 * "Top up": after the scan, if fewer than the wanted number of companies fit the ICP, find more for the same run
 * (Gemini proposes again in new places, Serper shortlists) until enough fit or the run's cap is reached.
 */
export async function topUpDiscovery(runId: string, trace?: string | null, round = 1): Promise<{ runId: string; needed: number; queued: number; done: boolean; note: string }> {
  const run = await db.discoveryRun.findUniqueOrThrow({ where: { id: runId } });
  if (await runIsActive(runId)) throw new Error("This search is still being scanned. Wait for it to finish first.");
  const items = await db.scrapeQueue.findMany({ where: { runId }, select: { domain: true } });
  const fit = await db.company.count({ where: { domain: { in: items.map((i) => i.domain) }, shortlistStatus: "shortlisted" } });
  const needed = run.wanted - fit;
  if (needed <= 0) return { runId, needed: 0, queued: 0, done: true, note: `${fit} companies fit your ICP.` };
  const room = RUN_QUEUE_CAP(run.wanted) - items.length;
  if (room <= 0) return { runId, needed, queued: 0, done: true, note: `${fit} fit so far. Stopped after ${items.length} companies were checked; loosen your ICP or search again later for more.` };

  const icp = await getIcp();
  const logs = newLogs();
  const prep = await newPrep();
  const fresh = (await searchStage(trace, `search:${round}`, icp, needed, logs, prep, round > 0 ? ` (round ${round + 1}, new places)` : "")).slice(0, room);
  let queued = 0;
  for (const c of fresh) {
    try { await db.scrapeQueue.create({ data: { domain: c.domain, runId } }); queued++; } catch { prep.skippedKnown++; }
  }
  const before = parseJSON<ToolLog[]>(run.tools, []);
  const merged = logs.map((l) => { const b = before.find((x) => x.tool === l.tool); return b ? { ...l, tried: l.tried + b.tried, found: l.found + b.found, queued: l.queued + b.queued, note: l.note ?? b.note } : l; });
  const note = queued ? `${fit} of ${run.wanted} fit so far; searched again and added ${queued} more to scan.` : `${fit} of ${run.wanted} fit so far; no further new companies were found.`;
  await db.discoveryRun.update({ where: { id: runId }, data: { status: queued ? "running" : "done", finishedAt: queued ? null : new Date(), queued: run.queued + queued, skippedKnown: run.skippedKnown + prep.skippedKnown, tools: JSON.stringify(merged), note } });
  return { runId, needed, queued, done: queued === 0, note };
}

/** Latest run (or a given one) with each website's outcome, for the progress panel. */
export async function discoveryStatus(runId?: string) {
  const run = runId ? await db.discoveryRun.findUnique({ where: { id: runId } }) : await db.discoveryRun.findFirst({ orderBy: { createdAt: "desc" } });
  if (!run) return null;
  const items = await db.scrapeQueue.findMany({ where: { runId: run.id }, orderBy: { createdAt: "asc" } });
  const companies = await db.company.findMany({
    where: { domain: { in: items.map((i) => i.domain) } },
    select: { id: true, name: true, domain: true, icpScore: true, shortlistStatus: true, employeeCount: true, revenueUsdM: true, hqCountry: true, hunterEnrichedAt: true, _count: { select: { contacts: true } }, draft: { select: { id: true } } },
  });
  const byDomain = new Map(companies.map((c) => [c.domain, c]));
  const rows = items.map((i) => {
    const c = byDomain.get(i.domain);
    return {
      domain: i.domain,
      status: i.status,
      attempts: i.attempts,
      error: i.lastError,
      retryAt: i.notBefore,
      company: c ? { id: c.id, name: c.name, icpScore: c.icpScore, fit: c.shortlistStatus, employees: c.employeeCount, revenueUsdM: c.revenueUsdM, hq: c.hqCountry, contacts: c._count.contacts, drafted: !!c.draft } : null,
    };
  });
  const active = await runIsActive(run.id);
  if (run.status === "running" && !active) await db.discoveryRun.update({ where: { id: run.id }, data: { status: "done", finishedAt: new Date() } });
  const scanned = rows.filter((r) => r.company && r.company.icpScore != null).length;
  return {
    run: { ...run, status: run.status === "running" && !active ? "done" : run.status, tools: parseJSON<ToolLog[]>(run.tools, []) },
    rows,
    counts: {
      total: rows.length,
      scanned,
      fit: rows.filter((r) => r.company?.fit === "shortlisted").length,
      notFit: rows.filter((r) => r.company && r.company.icpScore != null && r.company.fit !== "shortlisted").length,
      failed: rows.filter((r) => r.status === "failed").length,
      waiting: rows.filter((r) => !r.company || r.company.icpScore == null).length - rows.filter((r) => r.status === "failed").length,
    },
    active,
  };
}
