// Outreach-specific hiring signals. Pure TypeScript, no network: it only reads text we already saved from a company's careers page.
//
// We look for job titles that mean "someone is being hired to reach clients": marketing outreach, lifecycle, email or SMS marketing,
// growth, and market research. A generic opening (an associate, a paralegal) is deliberately ignored: it says nothing about the
// need Sortment meets. Every signal is a line that really appears on the careers page, with that page's address, so it is a verified source.

export type HiringKind = "email_sms" | "lifecycle" | "outreach" | "growth" | "research";
export interface HiringSignal {
  /** The job title as written on the page (cleaned). */
  title: string;
  kind: HiringKind;
  /** Plain-English reason this role signals a need for Sortment. */
  why: string;
  /** The careers page the title was read from. */
  url: string;
  source: "careers_page";
}

export const HIRING_LABEL: Record<HiringKind, string> = {
  email_sms: "Email / SMS marketing",
  lifecycle: "Lifecycle marketing",
  outreach: "Marketing outreach",
  growth: "Growth",
  research: "Market research",
};

const WHY: Record<HiringKind, string> = {
  email_sms: "Someone is being hired to send email or text campaigns. Today that usually means audiences built by hand from exports. Sortment lets that person ask for an audience in plain English from the data already in the warehouse.",
  lifecycle: "A lifecycle role exists to keep reaching existing clients at the right moment (renewals, annual work, reactivation). That needs clean, current client segments, which is exactly what is hard to get from scattered tools.",
  outreach: "An outreach hire means client or prospect campaigns are being scaled up. Sortment gives them ready audiences and a sign-off step so volume does not outrun control.",
  growth: "A growth role is measured on reaching and converting more of the right people, and is usually blocked by slow access to client data. Sortment removes that wait.",
  research: "A market-research role needs segments and counts quickly. Sortment answers audience questions from the firm's own data without a data-team ticket.",
};

const ROLE_WORD = /\b(manager|specialist|director|coordinator|lead|analyst|associate|head|strategist|executive|officer|vp|vice president|marketer|producer|consultant)\b/i;
const MARKETINGISH = /\b(marketing|growth|market research|lifecycle|demand generation|crm|communications|client engagement)\b/i;

function classify(line: string): HiringKind | null {
  const l = line.toLowerCase();
  if (/(email|e-mail|sms|text messag|marketing automation|crm marketing|campaign)/.test(l) && /(marketing|campaign|crm|automation)/.test(l)) return "email_sms";
  if (/(lifecycle|life-cycle|retention|client engagement|customer engagement|client experience marketing)/.test(l)) return "lifecycle";
  if (/(market research|marketing research|market insights|competitive intelligence|marketing analytics|insights analyst)/.test(l)) return "research";
  if (/(outreach|demand gen|client acquisition|prospecting|business development marketing|content marketing|digital marketing|marketing manager|marketing coordinator|marketing director|marketing specialist|head of marketing|chief marketing|marketing operations)/.test(l)) return "outreach";
  if (/\bgrowth\b/.test(l) && /(marketing|manager|lead|director|head|vp|strategist)/.test(l) && !/(accountant|attorney|paralegal|associate attorney|partner track)/.test(l)) return "growth";
  return null;
}

/** Strip bullets and trailing location/ID noise so the title reads cleanly, but never change the words. */
const cleanTitle = (s: string) => s.replace(/^[\s\-–•*·\d.)]+/, "").replace(/\s+/g, " ").trim().slice(0, 120);

/** Outreach-role openings found in careers-page text. `snaps` are the saved page snapshots; only `kind === "careers"` pages are read. */
export function extractHiringSignals(snaps: { kind: string; url: string; text: string }[]): HiringSignal[] {
  const out: HiringSignal[] = [];
  const seen = new Set<string>();
  for (const s of snaps) {
    if (s.kind !== "careers") continue;
    for (const raw of s.text.split(/\n/)) {
      const line = cleanTitle(raw);
      if (line.length < 8 || line.length > 110) continue;
      if (!ROLE_WORD.test(line) || !MARKETINGISH.test(line)) continue;
      const kind = classify(line);
      if (!kind) continue;
      const key = line.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title: line, kind, why: WHY[kind], url: s.url, source: "careers_page" });
      if (out.length >= 8) return out;
    }
  }
  return out;
}

export function parseHiringSignals(json: string | null | undefined): HiringSignal[] {
  try {
    const v = json ? JSON.parse(json) : [];
    return Array.isArray(v) ? v.filter((x): x is HiringSignal => !!x && typeof x.title === "string" && typeof x.kind === "string") : [];
  } catch {
    return [];
  }
}
