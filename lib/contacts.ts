import { db } from "./db";
import { reconcileStages } from "./funnel";
import { verifyTypedEmail } from "./hunter";
import { isValidDomain, rootDomain } from "./scraper";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "aol.com", "proton.me", "protonmail.com", "live.com", "msn.com"]);
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, max) : "");

/** A contact a person adds by hand. Stored as "unknown" unless a live check says otherwise; unknown addresses cannot be sent to. */
export async function addContact(companyId: string, input: { name: unknown; title?: unknown; email: unknown }, opts: { verify?: boolean } = {}) {
  const name = clean(input.name, 120), role = clean(input.title, 120) || null, email = clean(input.email, 200).toLowerCase();
  if (!name) throw new Error("Add the person's name.");
  if (!EMAIL_RE.test(email)) throw new Error(`"${email || "(empty)"}" is not a valid email address.`);
  const company = await db.company.findUnique({ where: { id: companyId }, include: { contacts: { select: { id: true, isPrimary: true, email: true } } } });
  if (!company) throw new Error("Company not found.");
  if (company.contacts.some((c) => c.email.toLowerCase() === email)) throw new Error("That email is already listed for this company.");
  const check = opts.verify ? await verifyTypedEmail(email, company.domain) : { status: "unknown" as const, score: 0, checked: false, note: undefined as string | undefined };
  const contact = await db.contact.create({
    data: { companyId, name, role, email, verificationStatus: check.status, confidence: check.checked ? check.score : null, source: "manual", isPrimary: !company.contacts.some((c) => c.isPrimary) },
  });
  return { contact, checked: check.checked, note: check.note };
}

/** Make this the recipient. The draft follows it, and any approval is cleared because the approved email was shown for a different person. */
export async function selectContact(companyId: string, contactId: string) {
  const contact = await db.contact.findFirst({ where: { id: contactId, companyId } });
  if (!contact) throw new Error("That contact is not listed for this company.");
  const draft = await db.draft.findUnique({ where: { companyId }, select: { sentAt: true, sendMode: true, contactId: true } });
  if (draft?.sentAt || draft?.sendMode) throw new Error("This email is already sent (or being sent), so the recipient cannot change.");
  await db.contact.updateMany({ where: { companyId }, data: { isPrimary: false } });
  await db.contact.update({ where: { id: contactId }, data: { isPrimary: true } });
  if (draft) {
    const changed = draft.contactId !== contactId;
    await db.draft.updateMany({ where: { companyId, sentAt: null, sendMode: null }, data: { contactId, ...(changed ? { humanVerified: false, approvedAt: null, queued: false } : {}) } });
    return { contact, approvalCleared: changed };
  }
  return { contact, approvalCleared: false };
}

/** Check an existing contact's address with Hunter (live key only, one credit within the daily cap). */
export async function verifyContact(companyId: string, contactId: string) {
  const c = await db.contact.findFirst({ where: { id: contactId, companyId }, include: { company: { select: { domain: true } } } });
  if (!c) throw new Error("That contact is not listed for this company.");
  const r = await verifyTypedEmail(c.email, c.company.domain);
  if (r.checked) await db.contact.update({ where: { id: c.id }, data: { verificationStatus: r.status, confidence: r.score } });
  return r;
}

export interface ImportRow { name?: unknown; title?: unknown; email?: unknown; company?: unknown; domain?: unknown }
export interface ImportResult { row: number; status: "added" | "skipped" | "invalid"; company?: string; detail: string }
export const IMPORT_LIMIT = 500;

/**
 * Upload of people for a multi-company campaign: Name, Title, Email, Company, Domain. Each company is created (human-vouched, no scoring, no lookups)
 * or reused, the person is added as an unverified contact, and the company is shortlisted for Step 04. Nothing is drafted, looked up or sent here.
 */
export async function importContacts(rows: ImportRow[]): Promise<{ results: ImportResult[]; summary: { contacts: number; companies: number; skipped: number; invalid: number } }> {
  const results: ImportResult[] = [];
  const touched = new Set<string>();
  const created: string[] = [];
  let contacts = 0;
  for (const [i, r] of rows.slice(0, IMPORT_LIMIT).entries()) {
    const n = i + 1;
    const name = clean(r.name, 120), role = clean(r.title, 120) || null, email = clean(r.email, 200).toLowerCase();
    let company = clean(r.company, 160);
    const rawDomain = clean(r.domain, 200) || (EMAIL_RE.test(email) && !FREE_MAIL.has(email.split("@")[1]) ? email.split("@")[1] : "");
    if (!name) { results.push({ row: n, status: "invalid", detail: "Name is missing." }); continue; }
    if (!EMAIL_RE.test(email)) { results.push({ row: n, status: "invalid", detail: `"${email || "(empty)"}" is not a valid email address.` }); continue; }
    const domain = rawDomain ? rootDomain(rawDomain) : "";
    if (!domain || !isValidDomain(domain)) { results.push({ row: n, status: "invalid", detail: "Domain is missing or not valid (a personal email needs a Domain column)." }); continue; }
    if (!company) company = domain;
    try {
      let co = await db.company.findUnique({ where: { domain }, include: { contacts: { select: { id: true, isPrimary: true, email: true } } } });
      if (co?.rejected) { results.push({ row: n, status: "skipped", company: co.name, detail: "This company was marked not a good fit, so it was left out." }); continue; }
      if (!co) {
        const made = await db.company.create({
          data: { name: company, domain, source: "custom_entry", manuallyQualified: true, shortlistStatus: "shortlisted", vertical: "other", analyzedAt: new Date(), rationale: "Added from a contact upload (human-vouched); automated scoring skipped.", outreachQueued: true },
        });
        created.push(made.id);
        co = { ...made, contacts: [] };
      } else if (!co.outreachQueued) await db.company.update({ where: { id: co.id }, data: { outreachQueued: true } });
      if (co.contacts.some((c) => c.email.toLowerCase() === email)) { results.push({ row: n, status: "skipped", company: co.name, detail: "Already listed for this company." }); touched.add(co.id); continue; }
      await db.contact.create({ data: { companyId: co.id, name, role, email, verificationStatus: "unknown", source: "manual", isPrimary: !co.contacts.some((c) => c.isPrimary) } });
      contacts++; touched.add(co.id);
      results.push({ row: n, status: "added", company: co.name, detail: "Added. The address is unchecked, so check it before sending." });
    } catch (e) {
      results.push({ row: n, status: "invalid", detail: (e as Error).message.slice(0, 160) });
    }
  }
  if (created.length) await reconcileStages(created);
  const count = (s: ImportResult["status"]) => results.filter((x) => x.status === s).length;
  return { results, summary: { contacts, companies: touched.size, skipped: count("skipped"), invalid: count("invalid") } };
}
