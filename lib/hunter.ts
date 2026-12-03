import { db, parseJSON } from "./db";
import { assertCreditBudget, logCredit } from "./credits";
import { getIcp, titleMatcher } from "./icp";
import { isQuarantined, Verification } from "./types";
import { strictMode } from "./strict";

const BASE = "https://api.hunter.io/v2";

const testMode = () => process.env.HUNTER_TEST_MODE === "true";
const apiKey = () => (testMode() ? "test-api-key" : process.env.HUNTER_API_KEY || "");
export const hunterMode = () => (testMode() ? "test" : process.env.HUNTER_API_KEY ? "live" : "mock");

/** One Hunter call. Live calls are credit-capped and logged; test-mode calls are logged as 0-credit. */
async function hunter<T>(path: string, params: Record<string, string>, domain: string): Promise<T> {
  const live = hunterMode() === "live";
  if (live) await assertCreditBudget();
  const qs = new URLSearchParams(params);
  const r = await fetch(`${BASE}${path}?${qs}`, { headers: { "X-API-KEY": apiKey() }, signal: AbortSignal.timeout(20000) }); // key in a header (not the URL) so it never lands in logs; a stalled call cannot hang the worker
  if (!r.ok) throw new Error(`Hunter ${path} -> HTTP ${r.status}`);
  await logCredit(path.slice(1), domain, !live);
  return ((await r.json()) as { data: T }).data;
}

interface HunterEmail {
  value: string;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  confidence: number;
}
interface Candidate {
  name: string;
  role: string | null;
  email: string;
  confidence: number | null;
  source: "hunter" | "hunter-finder" | "mock" | "manual";
}

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}
function mockVerify(email: string): { status: Verification; score: number } {
  const h = hash(email) % 10;
  if (h === 7) return { status: "invalid", score: 12 };
  if (h === 3) return { status: "accept_all", score: 71 };
  if (h === 5) return { status: "unknown", score: 40 };
  return { status: "valid", score: 88 + (h % 8) };
}
const patternEmail = (name: string, domain: string) => {
  const [first, ...rest] = name.toLowerCase().trim().split(/\s+/);
  return `${first.replace(/[^a-z]/g, "")}.${rest.join("").replace(/[^a-z]/g, "")}@${domain}`;
};

async function verify(email: string, domain: string, mock: boolean): Promise<{ status: Verification; score: number; cached: boolean }> {
  // Credit dedupe: an email we've already verified (for any company) is never verified again.
  const known = await db.contact.findFirst({ where: { email, verificationStatus: { in: ["valid", "accept_all", "invalid"] } } });
  if (known) return { status: known.verificationStatus as Verification, score: known.confidence ?? 0, cached: true };

  if (!mock) {
    const d = await hunter<{ status: string; score: number }>("/email-verifier", { email }, domain);
    const s = d.status;
    const status: Verification =
      s === "valid" ? "valid" : s === "accept_all" ? "accept_all" : s === "invalid" || s === "disposable" ? "invalid" : "unknown";
    return { status, score: d.score ?? 0, cached: false };
  }
  await logCredit("email-verifier", domain, true);
  return { ...mockVerify(email), cached: false };
}

/**
 * Discover + verify decision-maker contacts for one company.
 * Credit guards (all enforced here, server-side):
 *  - scraped leads need shortlisted AND icp_score >= the active pass_threshold; manually-qualified
 *    (fast-track custom entry) leads are human-approved and bypass the score gate
 *  - a domain is enriched at most once (hunterEnrichedAt); re-runs need { force: true }
 *  - emails already verified anywhere in the DB are reused, not re-verified
 * POC modes (from the company's pocEmail / pocName, set by Custom Entry):
 *  - pocEmail  -> email-verifier only
 *  - pocName   -> email-finder (+ verifier on the result)
 *  - neither   -> domain-search by target titles (+ email-finder for named leaders), then verifier
 */
export async function enrichCompany(companyId: string, opts: { force?: boolean } = {}) {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId }, include: { contacts: true } });
  if (company.rejected) throw new Error("Hunter blocked: this lead was rejected. Restore it first (no credits were spent).");
  const icp = await getIcp();
  const score = company.icpScore ?? 0;
  if (company.shortlistStatus !== "shortlisted" || (!company.manuallyQualified && score < icp.pass_threshold))
    throw new Error(`Hunter blocked: ICP ${score} is below the pass threshold (${icp.pass_threshold}) or lead is not shortlisted`);

  const poc = company.pocEmail || company.pocName ? { name: company.pocName, title: company.pocTitle, email: company.pocEmail?.toLowerCase() ?? null } : null;
  // A POC entered after the domain was already enriched is still processed (one targeted call), nothing else is re-run.
  const pocPending =
    !!poc &&
    !company.contacts.some((c) => (poc.email ? c.email.toLowerCase() === poc.email : c.name.toLowerCase() === (poc.name ?? "").toLowerCase()));
  if (company.hunterEnrichedAt && !opts.force && !pocPending)
    return { contacts: company.contacts.length, mode: "cached", skipped: true, notes: ["Domain already enriched; skipped (0 credits spent)"] };

  // Real-data mode: without a live Hunter key the mock path would invent first.last@domain addresses. Refuse instead.
  if (strictMode() && hunterMode() !== "live")
    throw new Error("Real-data mode: contact lookup needs a live HUNTER_API_KEY. Sample contacts are disabled because they would be made up.");
  const match = titleMatcher(icp.target_poc_titles);
  const leaders = parseJSON<{ name: string; title: string }[]>(company.leadership, []);

  let mock = hunterMode() === "mock";
  const cands: Candidate[] = [];
  const notes: string[] = [];

  if (poc?.email) {
    // Known email: just verify it (below).
    cands.push({ name: poc.name || poc.email.split("@")[0], role: poc.title, email: poc.email, confidence: null, source: "manual" });
  } else if (poc?.name) {
    const [first, ...rest] = poc.name.trim().split(/\s+/);
    let email: string | null = null;
    let conf: number | null = null;
    if (!mock) {
      try {
        const f = await hunter<{ email: string | null; score: number }>(
          "/email-finder",
          { domain: company.domain, first_name: first, last_name: rest.join(" ") },
          company.domain,
        );
        email = f.email;
        conf = f.score;
      } catch (e) {
        if (testMode()) { notes.push(`Hunter test mode request failed (${(e as Error).message}); using mock data`); mock = true; }
        else throw e;
      }
    }
    if (mock) {
      await logCredit("email-finder", company.domain, true);
      email = patternEmail(poc.name, company.domain);
    }
    if (email) cands.push({ name: poc.name, role: poc.title, email, confidence: conf, source: mock ? "mock" : "hunter-finder" });
    else notes.push(`email-finder found no address for ${poc.name}`);
  } else if (!mock) {
    try {
      const data = await hunter<{ emails: HunterEmail[] }>(
        "/domain-search",
        { domain: company.domain, limit: "5", job_titles: icp.target_poc_titles.join(",") },
        company.domain,
      );
      for (const e of data.emails ?? []) {
        if (match(e.position) === 99) continue;
        cands.push({
          name: [e.first_name, e.last_name].filter(Boolean).join(" ") || e.value,
          role: e.position,
          email: e.value,
          confidence: e.confidence,
          source: "hunter",
        });
      }
      // Target leaders named on the site but not returned with an email -> email-finder
      for (const l of leaders) {
        if (match(l.title) === 99) continue;
        if (cands.some((c) => c.name.toLowerCase() === l.name.toLowerCase())) continue;
        const [first, ...rest] = l.name.split(" ");
        try {
          const f = await hunter<{ email: string | null; score: number }>(
            "/email-finder",
            { domain: company.domain, first_name: first, last_name: rest.join(" ") },
            company.domain,
          );
          if (f.email) cands.push({ name: l.name, role: l.title, email: f.email, confidence: f.score, source: "hunter-finder" });
        } catch (e) {
          notes.push(`email-finder failed for ${l.name}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      if (testMode()) {
        notes.push(`Hunter test mode request failed (${(e as Error).message}); using mock data`);
        mock = true;
      } else throw e;
    }
  }

  if (mock && !poc) {
    await logCredit("domain-search", company.domain, true);
    const targets = leaders.filter((l) => match(l.title) !== 99);
    for (const l of targets.length ? targets : leaders.slice(0, 1)) {
      cands.push({ name: l.name, role: l.title, email: patternEmail(l.name, company.domain), confidence: null, source: "mock" });
    }
  }

  if (!poc) cands.sort((a, b) => match(a.role) - match(b.role) || (b.confidence ?? 0) - (a.confidence ?? 0));
  const top = cands.slice(0, 3);

  const verified = [];
  for (const c of top) verified.push({ c, v: await verify(c.email, company.domain, mock) });

  let saved = 0;
  if (poc) {
    // Targeted POC: upsert alongside any existing contacts and make it primary if it is sendable.
    for (const { c, v } of verified) {
      const sendable = !isQuarantined(v.status);
      const otherPrimary = await db.contact.count({ where: { companyId, isPrimary: true, email: { not: c.email } } });
      const isPrimary = sendable || otherPrimary === 0;
      if (isPrimary) await db.contact.updateMany({ where: { companyId, email: { not: c.email } }, data: { isPrimary: false } });
      const data = { name: c.name, role: c.role, verificationStatus: v.status, confidence: v.score, source: c.source, isPrimary };
      await db.contact.upsert({ where: { companyId_email: { companyId, email: c.email } }, create: { companyId, email: c.email, ...data }, update: data });
      saved++;
    }
  } else {
    // Primary = best-ranked contact that is NOT quarantined; else best-ranked overall (shown, but unsendable).
    const bestIdx = verified.findIndex((x) => !isQuarantined(x.v.status));
    const primaryIdx = bestIdx >= 0 ? bestIdx : 0;
    // Replace the looked-up contacts only when this lookup found someone (an empty result must not wipe good contacts), keep any a person typed in,
    // and do the swap in one transaction so a crash cannot leave the company with no contacts.
    if (verified.length) {
      await db.$transaction([
        db.contact.deleteMany({ where: { companyId, source: { not: "manual" } } }),
        ...verified.map(({ c, v }, i) =>
          db.contact.upsert({
            where: { companyId_email: { companyId, email: c.email } },
            create: { companyId, name: c.name, role: c.role, email: c.email, verificationStatus: v.status, confidence: v.score, source: c.source, isPrimary: i === primaryIdx },
            update: { name: c.name, role: c.role, verificationStatus: v.status, confidence: v.score, source: c.source, isPrimary: i === primaryIdx },
          }),
        ),
      ]);
      saved = verified.length;
    }
  }
  await db.company.update({ where: { id: companyId }, data: { hunterEnrichedAt: new Date() } });
  if (!saved) notes.push("No decision-maker contacts found");
  return { contacts: saved, mode: mock ? "mock" : hunterMode(), skipped: false, notes };
}

/**
 * Check one address a person typed in or uploaded. Needs a live Hunter key and spends one credit (within the daily cap); a repeat of an address
 * we already verified is free. Without a live key nothing is checked and the address stays "unknown", so it cannot be sent to: no result is ever invented.
 */
export async function verifyTypedEmail(email: string, domain: string): Promise<{ status: Verification; score: number; checked: boolean; note?: string }> {
  if (hunterMode() !== "live") return { status: "unknown", score: 0, checked: false, note: "Not checked: there is no live Hunter key, so sending to this address stays off." };
  try {
    const r = await verify(email, domain, false);
    return { status: r.status, score: r.score, checked: true, note: r.cached ? "Already checked before (no credit used)." : undefined };
  } catch (e) {
    return { status: "unknown", score: 0, checked: false, note: `Could not check it just now: ${(e as Error).message.slice(0, 120)}` };
  }
}
