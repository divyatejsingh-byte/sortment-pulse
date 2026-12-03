import { db } from "./db";
import { logStage, stage } from "./stage-log";
import { domainStem, extractBrandName } from "./brand";
import { groundedFirmographics } from "./firmographics";
import { geminiGrounded, hasGemini } from "./gemini";
import { getIcp } from "./icp";
import { extractLeadership } from "./partner-leadership";
import { fetchHtml, htmlToText, isCandidateDomain, rootDomain, sleep, randBetween } from "./scraper";
import { hasSerper, serperSearch } from "./serper";
import { draftPartnerEmail } from "./partner-draft";
import { Leadership, PARTNER_TYPE_LABEL, PARTNER_TYPES, Page, PartnerType, QUALIFY_SCORE, scorePartner } from "./partner-logic";

/**
 * Channel Partners: finds US agencies and consultancies that serve your ICP industries, scans each one's OWN website, scores it
 * (partner_fit_score, 0-100), and only for scores >= 60 asks Hunter for a partnership contact and drafts a co-sell email for your approval.
 *
 * No repeats: a brand already known as a direct lead, a queued site, an industry-search hit or another partner is dropped before any
 * scan or credit (kpmg.com and kpmg.ca count as one), and each (tool, partner type, industry, place) search is run only once, ever.
 */

export const MAX_FIND_PARTNERS = 10;
const MAX_HUNTER = 4, MAX_GEMINI = 2;
const MAX_SERPER = () => (Number(process.env.DISCOVER_MAX_SEARCHES) > 0 ? Number(process.env.DISCOVER_MAX_SEARCHES) : 4);
const MAX_ATTEMPTS = 3;
const hunterLive = () => process.env.HUNTER_TEST_MODE !== "true" && !!process.env.HUNTER_API_KEY;

const PLACES: [string, string][] = [
  ["New York", "NY"], ["California", "CA"], ["Texas", "TX"], ["Illinois", "IL"], ["Florida", "FL"], ["Massachusetts", "MA"], ["Georgia", "GA"], ["Colorado", "CO"],
  ["Washington", "WA"], ["Pennsylvania", "PA"], ["Ohio", "OH"], ["North Carolina", "NC"], ["Arizona", "AZ"], ["Minnesota", "MN"], ["Virginia", "VA"], ["Michigan", "MI"],
  ["Tennessee", "TN"], ["New Jersey", "NJ"], ["Utah", "UT"], ["Oregon", "OR"],
];

const TYPE_SPEC: Record<PartnerType, { phrase: string; keywords: string[] }> = {
  vertical_marketing_agency: { phrase: "marketing agency for {v} firms", keywords: ["marketing agency", "digital marketing", "growth agency"] },
  revops_martech_consultancy: { phrase: "RevOps MarTech consultancy {v}", keywords: ["revops", "martech", "marketing operations", "hubspot", "salesforce"] },
  warehouse_data_partner: { phrase: "Snowflake BigQuery Databricks data consultancy {v}", keywords: ["snowflake", "bigquery", "databricks", "data warehouse", "data engineering"] },
  fractional_cmo_firm: { phrase: "fractional CMO firm {v} multi-location service businesses", keywords: ["fractional cmo", "outsourced marketing"] },
};
/** Software platforms, marketplaces and directories are never partners. */
const PARTNER_BLOCK = /(hubspot|salesforce|snowflake|databricks|bigquery|google|microsoft|amazon|aws|oracle|adobe|wix|squarespace|shopify|upwork|fiverr|designrush|goodfirms|sortlist|clutch|expertise\.com|themanifest|agencyspotter|linkedin|yelp|facebook|medium|forbes)/i;

export interface PToolLog { tool: "hunter_discover" | "serper" | "gemini_search"; tried: number; found: number; queued: number; note?: string }
interface Cand { domain: string; name?: string; type: PartnerType; tool: PToolLog["tool"] }

/* ---------------- dedupe: direct leads, queue, industry searches and partners are all one namespace ---------------- */
async function knownDomains(): Promise<{ domains: Set<string>; stems: Set<string> }> {
  const [a, b, c, d] = await Promise.all([
    db.company.findMany({ select: { domain: true } }),
    db.scrapeQueue.findMany({ select: { domain: true } }),
    db.sectorCandidate.findMany({ select: { domain: true } }),
    db.channelPartner.findMany({ select: { domain: true } }),
  ]);
  const all = [...a, ...b, ...c, ...d].map((x) => x.domain);
  return { domains: new Set(all), stems: new Set(all.map(domainStem)) };
}
async function claimSearch(key: string): Promise<boolean> {
  try { await db.discoveryQuery.create({ data: { key } }); return true; } catch { return false; }
}
const searchUsed = async (key: string) => !!(await db.discoveryQuery.findUnique({ where: { key } }));

/** Next unused (type, industry, place) combination for a tool, rotating types and industries before places. */
async function nextCombo(tool: string, industries: { key: string; label: string }[]): Promise<{ type: PartnerType; v: { key: string; label: string }; place: [string, string] } | null> {
  for (const place of PLACES) for (const v of industries) for (const type of PARTNER_TYPES) {
    if (!(await searchUsed(`partner|${tool}|${type}|${v.key}|${place[1]}`))) return { type, v, place };
  }
  return null;
}
const comboKey = (tool: string, c: { type: PartnerType; v: { key: string }; place: [string, string] }) => `partner|${tool}|${c.type}|${c.v.key}|${c.place[1]}`;

async function viaHunter(industries: { key: string; label: string }[], need: number, known: Set<string>, log: PToolLog): Promise<Cand[]> {
  if (!hunterLive()) { log.note = "Skipped: no live Hunter key"; return []; }
  const out: Cand[] = [];
  const exclude = [...known].slice(-100);
  for (let i = 0; i < MAX_HUNTER && out.length < need * 2; i++) {
    const combo = await nextCombo("hunter", industries);
    if (!combo) break;
    if (!(await claimSearch(comboKey("hunter", combo)))) continue;
    log.tried++;
    try {
      const r = await fetch("https://api.hunter.io/v2/discover", {
        method: "POST",
        headers: { "content-type": "application/json", "X-API-KEY": process.env.HUNTER_API_KEY! },
        body: JSON.stringify({
          query: `${PARTNER_TYPE_LABEL[combo.type]} agency serving ${combo.v.label} firms in ${combo.place[0]}, United States`,
          headquarters_location: { include: [{ country: "US", state: combo.place[1] }] },
          headcount: ["11-50", "51-200"],
          keywords: { include: [...TYPE_SPEC[combo.type].keywords, combo.v.label.toLowerCase()], match: "any" },
          company_type: { exclude: ["government agency", "non profit", "educational", "educational institution", "self employed", "sole proprietorship"] },
          organization: { exclude: { domain: exclude } },
          limit: 100,
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (r.status === 403 || r.status === 401) { log.note = "Hunter Discover is not available on this plan or key"; break; }
      if (r.status === 429) { log.note = "Hunter rate limit reached"; break; }
      if (!r.ok) { log.note = `Hunter Discover HTTP ${r.status}`; continue; }
      const j = (await r.json()) as { data?: { domain: string; organization?: string }[] };
      for (const x of j.data ?? []) {
        const d = rootDomain(x.domain ?? "");
        if (isCandidateDomain(d) && !PARTNER_BLOCK.test(d) && !out.some((c) => c.domain === d)) out.push({ domain: d, name: x.organization, type: combo.type, tool: "hunter_discover" });
      }
    } catch (e) { log.note = `Hunter Discover failed: ${(e as Error).message}`; break; }
  }
  log.found = out.length;
  return out;
}

async function viaSerper(industries: { key: string; label: string }[], need: number, log: PToolLog): Promise<Cand[]> {
  if (!hasSerper()) { log.note = "Skipped: no Serper key"; return []; }
  const out: Cand[] = [];
  for (let i = 0; i < MAX_SERPER() && out.length < need * 2; i++) {
    const combo = await nextCombo("serper", industries);
    if (!combo) break;
    if (!(await claimSearch(comboKey("serper", combo)))) continue;
    log.tried++;
    try {
      const q = `${TYPE_SPEC[combo.type].phrase.replace("{v}", combo.v.label)} ${combo.place[0]} United States`;
      for (const r of await serperSearch(q, { num: 10 })) {
        const d = rootDomain(r.link);
        if (isCandidateDomain(d) && !PARTNER_BLOCK.test(d) && !out.some((c) => c.domain === d)) out.push({ domain: d, type: combo.type, tool: "serper" });
      }
    } catch (e) { log.note = `Serper failed: ${(e as Error).message}`; break; }
  }
  log.found = out.length;
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
async function viaGemini(industries: { key: string; label: string }[], need: number, log: PToolLog): Promise<Cand[]> {
  if (!hasGemini()) { log.note = "Skipped: no Gemini key"; return []; }
  const out: Cand[] = [];
  for (let i = 0; i < MAX_GEMINI && out.length < need * 2; i++) {
    const combo = await nextCombo("gemini", industries);
    if (!combo) break;
    if (!(await claimSearch(comboKey("gemini", combo)))) continue;
    log.tried++;
    try {
      const a = await geminiGrounded({
        system: `You have Google Search. List real US ${PARTNER_TYPE_LABEL[combo.type]} agencies and consultancies from the search results only. Reply with ONLY lines in exactly this form:\nCOMPANY: <name> | DOMAIN: <the company's own website domain>\nNever invent a company or a domain. Skip directories, software vendors and marketplaces.`,
        prompt: `${PARTNER_TYPE_LABEL[combo.type]} agencies or consultancies, with roughly 10 to 250 staff, that serve ${combo.v.label} firms, based in ${combo.place[0]}, United States. Up to 15.`,
      });
      const backed = (line: string) => a.supports.some((s) => { const t = norm(s.text); return t.length >= 8 && (norm(line).includes(t) || t.includes(norm(line))); });
      for (const line of a.text.split("\n")) {
        const m = line.match(/COMPANY:\s*(.+?)\s*\|\s*DOMAIN:\s*([a-z0-9.-]+\.[a-z]{2,})/i);
        if (!m || !a.sources.length || !backed(line)) continue;
        const d = rootDomain(m[2]);
        if (isCandidateDomain(d) && !PARTNER_BLOCK.test(d) && !out.some((c) => c.domain === d)) out.push({ domain: d, name: m[1], type: combo.type, tool: "gemini_search" });
      }
    } catch (e) { log.note = `Gemini search failed: ${(e as Error).message}`; break; }
  }
  log.found = out.length;
  return out;
}

export interface PartnerDiscoverResult { runId: string; wanted: number; queued: number; skippedKnown: number; tools: PToolLog[]; note: string }

/** True while any partner of this run is still waiting to be scanned. */
export async function partnerRunActive(runId?: string): Promise<boolean> {
  return (await db.channelPartner.count({ where: { scanState: "queued", scanAttempts: { lt: MAX_ATTEMPTS }, ...(runId ? { runId } : {}) } })) > 0;
}

export async function startPartnerDiscovery(opts: { count?: number; trace?: string | null } = {}): Promise<PartnerDiscoverResult> {
  const want = Math.max(1, Math.min(MAX_FIND_PARTNERS, Math.round(Number.isFinite(Number(opts.count)) ? Number(opts.count) : MAX_FIND_PARTNERS)));
  if (await partnerRunActive()) throw new Error("The agencies from the last search are still being scanned. Wait for that to finish first.");
  const icp = await getIcp();
  const industries = icp.target_verticals.filter((v) => v.key !== "other").map((v) => ({ key: v.key, label: v.label }));
  if (!industries.length) throw new Error('Your ICP has no industries to search. Add one under "ICP & Matrix Config".');

  const logs: PToolLog[] = [
    { tool: "hunter_discover", tried: 0, found: 0, queued: 0 },
    { tool: "serper", tried: 0, found: 0, queued: 0 },
    { tool: "gemini_search", tried: 0, found: 0, queued: 0 },
  ];
  const { domains, stems } = await knownDomains();
  const fresh: Cand[] = [];
  let skippedKnown = 0;
  const seen = new Set<string>();

  // One live stage for the whole search (see lib/stage-log.ts); with no trace id nothing is logged.
  const t0 = Date.now();
  const tr = opts.trace ?? "";
  const searchLabel = "Searching the web for US system integrators & vertical implementation agencies...";
  await logStage("partners", tr, "search", searchLabel, "running");
  try {
    for (const [i, find] of [0, 1, 2].entries()) {
      if (fresh.length >= want) { logs[i].note ||= "Not needed: enough agencies were already found"; continue; }
      const need = want - fresh.length;
      const cands = (find === 0 ? await viaHunter(industries, need, domains, logs[0]) : find === 1 ? await viaSerper(industries, need, logs[1]) : await viaGemini(industries, need, logs[2])).filter((c) => !seen.has(c.domain));
      for (const c of cands) {
        seen.add(c.domain);
        if (domains.has(c.domain) || stems.has(domainStem(c.domain))) { skippedKnown++; continue; }
        if (fresh.length < want) { fresh.push(c); logs[i].queued++; stems.add(domainStem(c.domain)); }
      }
    }

  } catch (e) {
    // Close the stage so the live feed never shows a spinner that never ends.
    await logStage("partners", tr, "search", searchLabel, "failed", `The search stopped: ${(e as Error).message.slice(0, 160)}`, Date.now() - t0);
    throw e;
  }

  await logStage("partners", tr, "search", searchLabel, "done", `${fresh.length} new agenc${fresh.length === 1 ? "y" : "ies"} found, ${skippedKnown} already known and skipped`, Date.now() - t0);
  const run = await db.discoveryRun.create({ data: { wanted: want, status: fresh.length ? "running" : "done", finishedAt: fresh.length ? null : new Date(), tools: JSON.stringify(logs) } });
  let queued = 0;
  for (const c of fresh) {
    try {
      await db.channelPartner.create({ data: { name: c.name || c.domain.split(".")[0], domain: c.domain, partnerType: c.type, foundBy: c.tool, runId: run.id } });
      queued++;
    } catch { skippedKnown++; }
  }
  const note = !fresh.length
    ? `No new agencies found.${skippedKnown ? ` ${skippedKnown} result(s) were already known and skipped.` : ""} Try again later, or add an agency by hand.`
    : queued < want ? `Found ${queued} new agenc${queued === 1 ? "y" : "ies"} (asked for ${want}); the rest of the results were already known.` : `Found ${queued} new agencies to scan.`;
  await db.discoveryRun.update({ where: { id: run.id }, data: { queued, skippedKnown, note } });
  return { runId: run.id, wanted: want, queued, skippedKnown, tools: logs, note };
}

/** Add one agency by its website (manual). Brand dedupe applies exactly as for discovery. */
export async function addPartnerByDomain(raw: string): Promise<{ added: boolean; reason?: string }> {
  const d = rootDomain(raw);
  if (!isCandidateDomain(d)) return { added: false, reason: "That is not a company website address" };
  const { domains, stems } = await knownDomains();
  if (domains.has(d) || stems.has(domainStem(d))) return { added: false, reason: "Already known (as a lead, a scan or a partner); not scanned again" };
  await db.channelPartner.create({ data: { name: d.split(".")[0], domain: d, foundBy: "manual" } });
  return { added: true };
}

/* ---------------- scan one partner ---------------- */

const PAGE_GROUPS: { kind: string; paths: string[] }[] = [
  { kind: "home", paths: ["/"] },
  { kind: "about", paths: ["/about", "/about-us", "/company", "/who-we-are"] },
  { kind: "services", paths: ["/services", "/what-we-do", "/solutions", "/capabilities"] },
  { kind: "clients", paths: ["/case-studies", "/clients", "/work", "/industries", "/portfolio", "/our-work"] },
  { kind: "team", paths: ["/team", "/our-team", "/people", "/meet-the-team"] },
  { kind: "leadership", paths: ["/leadership", "/about/leadership", "/management", "/our-leadership"] },
  { kind: "partners", paths: ["/partners", "/technology", "/tech-stack", "/integrations"] },
  { kind: "contact", paths: ["/contact", "/contact-us", "/locations"] },
];

async function fetchPartnerPages(domain: string): Promise<{ pages: Page[]; brand: string }> {
  const pages: Page[] = [];
  let brand = domain.split(".")[0];
  let n = 0;
  for (const g of PAGE_GROUPS) {
    for (const p of g.paths) {
      if (n++ > 0) await sleep(randBetween(400, 1000));
      const url = `https://${domain}${p}`;
      const html = await fetchHtml(url);
      if (!html) { if (g.kind === "home") return { pages: [], brand }; continue; }
      const { text } = htmlToText(html);
      if (text.length < 80) continue;
      if (g.kind === "home") brand = extractBrandName(html, domain).name;
      pages.push({ kind: g.kind, url, text });
      break;
    }
  }
  return { pages, brand };
}

/** What a scan needs from the outside world; replaced in tests so no real site, Gemini or Hunter/Apollo call is made. */
export interface ScanDeps {
  fetchPages?: (domain: string) => Promise<{ pages: Page[]; brand: string }>;
  leadership?: (pages: Page[]) => Promise<Leadership & { used: string }>;
  headcount?: (brand: string, domain: string) => Promise<number | null>;
  draft?: (partnerId: string) => Promise<{ mode: string }>;
}

/**
 * Scan, score and read the leadership of one partner, from its OWN website only. This spends NO Hunter or Apollo credit: the decision-maker's
 * name, title and any public phone number are read by Gemini from the pages (and kept only if the pages back them). The email and direct
 * phone come later, on request, from the Hunter-to-Apollo waterfall ("Get Email & Phone").
 */
export async function scanPartner(partnerId: string, deps: ScanDeps = {}, preClaimed = false, trace: string | null = null): Promise<string[]> {
  const log: string[] = [];
  let enrich: { id: string; label: string; t0: number } | null = null; // the enrich stage while it is open, so a failure can close it
  const p = await db.channelPartner.findUniqueOrThrow({ where: { id: partnerId } });
  if (!preClaimed) await db.channelPartner.update({ where: { id: p.id }, data: { scanAttempts: { increment: 1 } } });
  try {
    const icp = await getIcp();
    const tr = trace ?? "";
    const { pages, brand } = await stage("partners", tr, `scrape:${p.domain}`, `Scraping partner websites for practice focus, leadership names & client verticals... ${p.domain}`, () => (deps.fetchPages ?? fetchPartnerPages)(p.domain), (r) => (r.pages.length ? `${r.pages.length} page${r.pages.length === 1 ? "" : "s"} read` : "no pages could be read"));
    if (!pages.length) throw new Error("Site unreachable or blocked (no pages read)");
    const verticals = icp.target_verticals.filter((v) => v.key !== "other").map((v) => ({ key: v.key, label: v.label }));
    let sc = scorePartner({ pages, verticals, extraTools: icp.criteria.legacy_tools_watched });
    // Headcount rarely appears on an agency site: ask Google Search once, and keep the figure only if Google cites a source for it.
    if (sc.headcount == null) {
      try {
        const n = deps.headcount ? await deps.headcount(brand, p.domain) : hasGemini() ? (await groundedFirmographics(brand, p.domain)).employee_count?.value ?? null : null;
        if (n) { sc = scorePartner({ pages, verticals, extraTools: icp.criteria.legacy_tools_watched, headcount: n }); log.push(`headcount ${n} (Google-grounded)`); }
      } catch { /* headcount stays unknown */ }
    }
    const enrichId = `enrich:${p.domain}`;
    const enrichLabel = `Enriching verified partner contacts (Hunter -> Apollo lookup) & drafting co-sell outreach... ${p.domain}`;
    const tEnrich = Date.now();
    enrich = { id: enrichId, label: enrichLabel, t0: tEnrich };
    await logStage("partners", tr, enrichId, enrichLabel, "running");
    const lead = await (deps.leadership ?? extractLeadership)(pages);
    const type = sc.type ?? (p.partnerType as PartnerType);
    const qualified = sc.score >= QUALIFY_SCORE && sc.usOk;
    await db.channelPartner.update({
      where: { id: p.id },
      data: {
        name: brand, partnerType: type, city: sc.location.city, state: sc.location.state, country: sc.location.country,
        servedVerticals: JSON.stringify(sc.served.map((s) => s.key)), techEcosystems: JSON.stringify(sc.ecosystems),
        estimatedHeadcount: sc.headcount, partnerFitScore: sc.score, fitRationale: sc.rationale, scoreBreakdown: JSON.stringify(sc.criteria),
        evidenceUrls: JSON.stringify(pages.map((x) => x.url)), scanState: "scanned", lastError: null, status: qualified ? "qualified" : "rejected",
        // From the site itself (never guessed). Email and direct phone are NOT fetched here.
        pocName: lead.name, pocFirstName: lead.firstName, pocLastName: lead.lastName, pocTitle: lead.title,
        ...(lead.phone && !p.pocPhone ? { pocPhone: lead.phone, phoneSource: lead.phoneSource } : {}),
        enrichmentSource: lead.name ? "website" : "none",
      },
    });
    log.push(`${brand}: ${sc.score}/100 ${qualified ? "qualified" : "rejected"}`);
    log.push(lead.name ? `leader: ${lead.name}, ${lead.title} (from the site)` : "no decision-maker named on the site");
    if (lead.phone) log.push(`public phone: ${lead.phone}`);
    if (qualified) {
      try {
        const d = await (deps.draft ?? draftPartnerEmail)(p.id);
        log.push(`drafted (${d.mode})`);
      } catch (e) { log.push(`draft not saved: ${(e as Error).message}`); }
    }
    await logStage("partners", tr, enrichId, enrichLabel, "done", `${sc.score}/100, ${qualified ? "qualified" : "not a fit"}. ${lead.name ? `Leader named on the site: ${lead.name}.` : "No leader named on the site."} ${qualified ? (log.some((l) => l.startsWith("drafted")) ? "Co-sell draft saved. " : "No draft saved. ") + "The Hunter, then Apollo, email lookup runs on request from the partner's page." : "Contact lookup is skipped below a score of 60."}`, Date.now() - tEnrich);
  } catch (e) {
    const msg = (e as Error).message;
    if (enrich) await logStage("partners", trace ?? "", enrich.id, enrich.label, "failed", `Could not finish: ${msg.slice(0, 160)}`, Date.now() - enrich.t0);
    const cur = await db.channelPartner.findUniqueOrThrow({ where: { id: p.id } });
    await db.channelPartner.update({ where: { id: p.id }, data: cur.scanAttempts >= MAX_ATTEMPTS ? { scanState: "failed", lastError: msg, status: "rejected" } : { lastError: msg } });
    log.push(`${p.domain}: ${msg}`);
  }
  return log;
}

/** One short step: scan the next waiting partner (oldest first). Safe to call repeatedly, from the UI or a scheduler. */
export async function stepPartners(max = 1, trace: string | null = null): Promise<{ processed: number; log: string[]; remaining: number }> {
  const log: string[] = [];
  let processed = 0;
  for (let i = 0; i < max; i++) {
    const next = await db.channelPartner.findFirst({ where: { scanState: "queued", scanAttempts: { lt: MAX_ATTEMPTS } }, orderBy: { createdAt: "asc" } });
    if (!next) break;
    // Claim by bumping the attempt counter only if it is still what we read: of two overlapping calls (two tabs, a retry after a slow reply) exactly one wins,
    // so the same agency is never scanned (and paid for) twice and its attempts are not burned twice.
    const claim = await db.channelPartner.updateMany({ where: { id: next.id, scanState: "queued", scanAttempts: next.scanAttempts }, data: { scanAttempts: { increment: 1 } } });
    if (claim.count !== 1) continue;
    log.push(...(await scanPartner(next.id, {}, true, trace)));
    processed++;
  }
  return { processed, log, remaining: await db.channelPartner.count({ where: { scanState: "queued", scanAttempts: { lt: MAX_ATTEMPTS } } }) };
}

