import { db } from "./db";
import { analyzeCompany } from "./analyze";
import { creditsToday, serperToday, todayKey } from "./credits";
import { draftEmail } from "./draft";
import { enrichCompany } from "./hunter";
import { getIcp } from "./icp";
import { extractHiringSignals, HIRING_LABEL } from "./hiring-signals";
import { logStage, stage } from "./stage-log";
import { isValidDomain, normalizeDomain, randBetween, scrapeDomain, sleep } from "./scraper";

const num = (k: string, d: number) => (Number(process.env[k]) > 0 ? Number(process.env[k]) : d);
export const DAILY_LIMIT = () => num("BATCH_DAILY_LIMIT", 100);
export const CONCURRENCY = () => num("BATCH_CONCURRENCY", 3);
const DELAY: () => [number, number] = () => [num("BATCH_DELAY_MIN_MS", 2000), num("BATCH_DELAY_MAX_MS", 5000)];
const MAX_ATTEMPTS = 3;

/** Add domains to the queue. Strict dedupe: each domain is queued at most once, ever. */
/** Attach a reason-to-reach-out to a company's analyst context (the drafter uses it as the primary hook). Never duplicated. */
async function addHook(companyId: string, rawHook: string) {
  const hook = cleanHook(rawHook);
  if (!hook) return;
  const c = await db.company.findUnique({ where: { id: companyId }, select: { customContext: true } });
  if (!c || (c.customContext ?? "").includes(hook)) return;
  await db.company.update({ where: { id: companyId }, data: { customContext: c.customContext ? `${hook}. ${c.customContext}` : hook } });
}

/** A hook ends up in the drafting prompt as trusted context, so it is one short plain line: no line breaks, no control characters. */
export const cleanHook = (s: string) => s.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);

export async function enqueueDomains(input: string[], opts: { hook?: string } = {}) {
  const added: string[] = [];
  const skipped: { domain: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const domain = normalizeDomain(raw);
    if (!domain) continue;
    if (!isValidDomain(domain)) { skipped.push({ domain: raw, reason: "invalid domain" }); continue; }
    if (seen.has(domain)) { skipped.push({ domain, reason: "duplicate in request" }); continue; }
    seen.add(domain);
    const queued = await db.scrapeQueue.findUnique({ where: { domain } });
    const company = await db.company.findUnique({ where: { domain } });
    if (queued) {
      // Already known: never scanned again. The new reason to reach out is still attached (free).
      if (opts.hook && company) await addHook(company.id, opts.hook);
      if (opts.hook && !company && !queued.hook) await db.scrapeQueue.update({ where: { id: queued.id }, data: { hook: opts.hook } });
      skipped.push({ domain, reason: opts.hook ? "already known: not scanned again, event note added" : "already queued/processed" });
      continue;
    }
    if (company?.analyzedAt) {
      if (opts.hook) await addHook(company.id, opts.hook);
      skipped.push({ domain, reason: opts.hook ? "already known: not scanned again, event note added" : "company already analyzed" });
      continue;
    }
    try {
      await db.scrapeQueue.create({ data: { domain, companyId: company?.id ?? null, hook: opts.hook ?? null } });
      added.push(domain);
    } catch (e) {
      // Two requests queued the same domain at once: the unique key let one in. That is "already queued", not a failure of the whole batch.
      if ((e as { code?: string }).code !== "P2002") throw e;
      skipped.push({ domain, reason: "already queued/processed" });
    }
  }
  return { added, skipped };
}

export async function queueStatus() {
  const [groups, job, credits, serper] = await Promise.all([
    db.scrapeQueue.groupBy({ by: ["status"], _count: { _all: true } }),
    db.batchJob.findUnique({ where: { date: todayKey() } }),
    creditsToday(),
    serperToday(),
  ]);
  const counts: Record<string, number> = { queued: 0, scraping: 0, parsed: 0, enriched: 0, ready_for_review: 0, failed: 0 };
  for (const g of groups) counts[g.status] = g._count._all;
  return { date: todayKey(), dailyLimit: DAILY_LIMIT(), job, counts, hunter: credits, serper };
}

async function getJob() {
  const date = todayKey();
  return db.batchJob.upsert({ where: { date }, update: {}, create: { date, dailyLimit: DAILY_LIMIT() } });
}

let claimLock: Promise<unknown> = Promise.resolve();

/** Atomically claim the next eligible queued item, honoring the daily cap. Serialized so 3 workers never double-claim. */
function claimNext(jobId: string, limit: number, deadline: number, cap?: { max: number; n: number }) {
  const run = async () => {
    if (Date.now() > deadline) return null;
    if (cap && cap.n >= cap.max) return null; // chunk mode: this invocation handles at most `max` items
    const now = new Date();
    const eligible = { status: "queued", OR: [{ notBefore: null }, { notBefore: { lte: now } }] };
    const claimedToday = await db.scrapeQueue.count({ where: { jobId } });
    // Retried items already count toward today's cap; fresh items need headroom.
    const next = await db.scrapeQueue.findFirst({
      where: claimedToday >= limit ? { ...eligible, jobId } : eligible,
      orderBy: { createdAt: "asc" },
    });
    if (!next) return null;
    const won = await db.scrapeQueue.updateMany({
      where: { id: next.id, status: "queued" },
      data: { status: "scraping", jobId, claimedAt: now, attempts: { increment: 1 } },
    });
    if (won.count && cap) cap.n++;
    return won.count ? { ...next, attempts: next.attempts + 1 } : null;
  };
  const p = claimLock.then(run, run);
  claimLock = p.catch(() => null);
  return p;
}

async function setStatus(id: string, status: string, extra: Record<string, unknown> = {}) {
  await db.scrapeQueue.update({ where: { id }, data: { status, ...extra } });
}

/** scrape → parse → (icp >= threshold only) enrich → draft. Each stage skips work that's already done. */
async function processItem(item: { id: string; domain: string; attempts: number; hook?: string | null }, delayMs: [number, number] = DELAY(), trace?: string | null) {
  const tr = trace ?? "";
  const d = item.domain;
  try {
    // Every stage below is real work; the Pipeline panel shows these rows live (see lib/stage-log.ts). With no trace id nothing is logged.
    const scraped = await stage("discover", tr, `scrape:${d}`, `Running website scraper on target company pages (about, offices, careers & tech stack)... ${d}`, () => scrapeDomain(d, { delayMs }), (r) => (!r.ok ? "no pages could be read" : r.skipped ? "already scraped earlier, reusing saved pages" : `${r.pages} page${r.pages === 1 ? "" : "s"} read`));
    if (!scraped.ok || !scraped.companyId) throw new Error("Scrape produced no pages (site unreachable or blocked)");
    const companyId = scraped.companyId;
    await db.scrapeQueue.update({ where: { id: item.id }, data: { companyId } });

    if (item.hook) await addHook(companyId, item.hook); // e.g. "Attending/Exhibiting at X (City, ST)": the drafter's primary hook
    let company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
    await stage("discover", tr, `careers:${d}`, `Scanning career listings for email/SMS outreach, lifecycle & growth openings... ${d}`, async () => {
      const snaps = await db.snapshot.findMany({ where: { companyId }, select: { kind: true, url: true, text: true } });
      return extractHiringSignals(snaps);
    }, (sigs) => (sigs.length ? `${sigs.length} opening${sigs.length === 1 ? "" : "s"}: ${[...new Set(sigs.map((x) => HIRING_LABEL[x.kind]))].join(", ")}` : "no matching openings on the careers page"));
    const scoreLabel = `Scoring each firm against your 8 ICP criteria & verifying source citations... ${d}`;
    if (!company.analyzedAt) {
      await stage("discover", tr, `score:${d}`, scoreLabel, async () => {
        await analyzeCompany(companyId);
        company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
        return company;
      }, (c) => (c.icpScore != null ? `score ${c.icpScore}${c.shortlistStatus === "shortlisted" ? ", good fit" : ", not a fit"}` : "scored"));
    } else {
      await logStage("discover", tr, `score:${d}`, scoreLabel, "skipped", "already scored earlier");
    }
    await setStatus(item.id, "parsed", { lastError: null });

    const icp = await getIcp();
    if (company.shortlistStatus !== "shortlisted" || (!company.manuallyQualified && (company.icpScore ?? 0) < icp.pass_threshold)) return; // no Hunter credits

    const enr = await enrichCompany(companyId); // no-ops if this domain was already enriched
    const contacts = await db.contact.count({ where: { companyId } });
    await setStatus(item.id, "enriched", { lastError: enr.notes.join("; ") || null });
    if (!contacts) return;

    if (!(await db.draft.findUnique({ where: { companyId } }))) await draftEmail(companyId);
    await setStatus(item.id, "ready_for_review");
  } catch (e) {
    const msg = (e as Error).message;
    if (item.attempts < MAX_ATTEMPTS) {
      // transient: back off 5 min × attempt before it becomes claimable again
      await setStatus(item.id, "queued", { lastError: msg, notBefore: new Date(Date.now() + 5 * 60_000 * item.attempts) });
    } else {
      await setStatus(item.id, "failed", { lastError: msg });
    }
  }
}

/**
 * Process queued domains for up to `budgetMs`, `CONCURRENCY` at a time, never exceeding today's daily cap.
 * Time-boxed and resumable: call it repeatedly (cron every few minutes) and it picks up where it left off.
 */
/** Chunk mode (serverless): a few items per call, with shorter polite pauses so one call finishes in well under a minute. */
export const CHUNK_ITEMS = () => num("BATCH_CHUNK_ITEMS", 1);
export const CHUNK_BUDGET_MS = () => num("BATCH_CHUNK_BUDGET_MS", 40_000);
export const CHUNK_DELAY = (): [number, number] => [num("BATCH_CHUNK_DELAY_MIN_MS", 400), num("BATCH_CHUNK_DELAY_MAX_MS", 1200)];

export async function runBatch(opts: { budgetMs?: number; maxItems?: number; delayMs?: [number, number]; trace?: string | null } = {}) {
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? num("BATCH_BUDGET_MS", 200_000));
  const job = await getJob();
  // Recover items stuck in "scraping" (crashed/timed-out invocation).
  // An item that keeps killing its invocation (a site that hangs) is given up on after MAX_ATTEMPTS instead of being retried for ever.
  const stale = { status: "scraping", claimedAt: { lt: new Date(Date.now() - 15 * 60_000) } };
  await db.scrapeQueue.updateMany({ where: { ...stale, attempts: { gte: MAX_ATTEMPTS } }, data: { status: "failed", lastError: "Timed out repeatedly; gave up" } });
  await db.scrapeQueue.updateMany({ where: stale, data: { status: "queued" } });

  const cap = opts.maxItems ? { max: opts.maxItems, n: 0 } : undefined;
  const workers = cap ? Math.min(CONCURRENCY(), cap.max) : CONCURRENCY();
  const worker = async (n: number) => {
    await sleep(n * randBetween(300, 1200)); // stagger worker start
    for (;;) {
      const item = await claimNext(job.id, job.dailyLimit, deadline, cap);
      if (!item) return;
      await processItem(item, opts.delayMs ?? DELAY(), opts.trace);
    }
  };
  await Promise.all(Array.from({ length: workers }, (_, i) => worker(i)));

  const mine = await db.scrapeQueue.groupBy({ by: ["status"], where: { jobId: job.id }, _count: { _all: true } });
  const c = (s: string[]) => mine.filter((m) => s.includes(m.status)).reduce((a, m) => a + m._count._all, 0);
  const claimed = c(["queued", "scraping", "parsed", "enriched", "ready_for_review", "failed"]);
  const waiting = await db.scrapeQueue.count({ where: { status: "queued" } });
  const capReached = claimed >= job.dailyLimit;
  const claimable = await db.scrapeQueue.count({ where: { status: "queued", OR: [{ notBefore: null }, { notBefore: { lte: new Date() } }] } });
  const done = waiting === 0 || capReached;
  const updated = await db.batchJob.update({
    where: { id: job.id },
    data: {
      claimed,
      processed: c(["parsed", "enriched", "ready_for_review"]),
      failed: c(["failed"]),
      status: done ? "completed" : "running",
      finishedAt: done ? new Date() : null,
    },
  });
  return { job: updated, queued: waiting, capReached, hasMore: claimable > 0 && !capReached, elapsedMs: Date.now() - started, timeBoxed: Date.now() >= deadline };
}
