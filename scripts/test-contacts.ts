/**
 * Step 03 shortlist + Step 04 contacts: manual contacts, switching the recipient, CSV import, the live stage log.
 * No network, no credit is spent (no Hunter key is set, so addresses stay "unknown" and unsendable).
 *
 *   npm run test:contacts        (uses a throwaway SQLite file, prisma/test-contacts.db, created and deleted by the script)
 */
import { execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..");
const dbFile = path.join(root, "prisma", "test-contacts.db");
process.env.DATABASE_URL = "file:./test-contacts.db";
delete process.env.HUNTER_API_KEY;
delete process.env.HUNTER_TEST_MODE;

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  ok   ${name}`); } else { failures.push(name); console.log(`  FAIL ${name}${detail ? "  -> " + detail : ""}`); }
}
const rejects = async (fn: () => Promise<unknown>) => { try { await fn(); return false; } catch { return true; } };

async function main() {
  console.log("Creating a throwaway database…");
  for (const f of [dbFile, dbFile + "-journal"]) if (existsSync(f)) rmSync(f);
  execSync("npx prisma db push --skip-generate --accept-data-loss", { cwd: root, stdio: "pipe", env: process.env });
  const { db } = await import("../lib/db");
  const { addContact, selectContact, importContacts } = await import("../lib/contacts");
  const { logStage, stage, readStages, validKey } = await import("../lib/stage-log");

  const co = await db.company.create({ data: { name: "Acme Rowe", domain: "acmerowe.example", shortlistStatus: "shortlisted" } });
  const a = await db.contact.create({ data: { companyId: co.id, name: "Dana Lee", role: "Managing Partner", email: "dana@acmerowe.example", verificationStatus: "valid", source: "hunter", isPrimary: true } });
  await db.draft.create({ data: { companyId: co.id, contactId: a.id, subject: "Hi", body: "Hi Dana,\n\nBody.\n\nAlex", humanVerified: true, approvedAt: new Date(), queued: true } });

  console.log("Manual contact");
  const added = await addContact(co.id, { name: "Sam Ortiz", title: "COO", email: "SAM@AcmeRowe.example" });
  check("a typed contact is saved with a lower-case address", added.contact.email === "sam@acmerowe.example");
  check("it starts unverified, so it cannot be sent to", added.contact.verificationStatus === "unknown" && added.contact.source === "manual" && !added.checked);
  check("it does not take over as primary", added.contact.isPrimary === false);
  check("a bad email is refused", await rejects(() => addContact(co.id, { name: "X", email: "not-an-email" })));
  check("a missing name is refused", await rejects(() => addContact(co.id, { name: " ", email: "x@y.example" })));
  check("the same email twice is refused", await rejects(() => addContact(co.id, { name: "Sam again", email: "sam@acmerowe.example" })));

  console.log("Switching the recipient");
  const sw = await selectContact(co.id, added.contact.id);
  const d1 = await db.draft.findUniqueOrThrow({ where: { companyId: co.id } });
  check("the draft now points at the chosen contact", d1.contactId === added.contact.id);
  check("approval is cleared because the recipient changed", sw.approvalCleared && d1.humanVerified === false && d1.queued === false && d1.approvedAt === null);
  const prim = await db.contact.findMany({ where: { companyId: co.id, isPrimary: true } });
  check("exactly one contact is primary", prim.length === 1 && prim[0].id === added.contact.id);
  check("choosing someone from another company is refused", await rejects(async () => { const o = await db.company.create({ data: { name: "Other", domain: "other.example" } }); const oc = await db.contact.create({ data: { companyId: o.id, name: "Z", email: "z@other.example", verificationStatus: "valid", source: "hunter" } }); await selectContact(co.id, oc.id); }));
  await db.draft.update({ where: { companyId: co.id }, data: { sentAt: new Date(), sendMode: "resend" } });
  check("the recipient of a sent email cannot change", await rejects(() => selectContact(co.id, a.id)));

  console.log("CSV import");
  const r = await importContacts([
    { name: "Pat Kim", title: "Partner", email: "pat@newfirm.example", company: "New Firm LLP", domain: "https://www.newfirm.example/about" },
    { name: "Lee Ann", title: "CMO", email: "lee@newfirm.example", company: "New Firm LLP", domain: "newfirm.example" },
    { name: "Pat Kim", title: "Partner", email: "pat@newfirm.example", company: "New Firm LLP", domain: "newfirm.example" },
    { name: "No Domain", title: "", email: "someone@gmail.com", company: "", domain: "" },
    { name: "", title: "", email: "x@y.example", company: "Z", domain: "z.example" },
    { name: "Bad Mail", title: "", email: "nope", company: "Z", domain: "z.example" },
    { name: "Derived", title: "Head", email: "d@derived.example", company: "", domain: "" },
  ]);
  check("good rows are added", r.summary.contacts === 3, JSON.stringify(r.summary));
  check("the repeated person is skipped, not duplicated", r.results[2].status === "skipped");
  check("a personal email with no domain is invalid", r.results[3].status === "invalid");
  check("missing name and bad email are invalid", r.results[4].status === "invalid" && r.results[5].status === "invalid");
  check("the domain is taken from a work email when the column is empty", r.results[6].status === "added");
  const nf = await db.company.findUnique({ where: { domain: "newfirm.example" }, include: { contacts: true } });
  check("one company is created for two people", !!nf && nf.contacts.length === 2 && nf.name === "New Firm LLP");
  check("it is shortlisted for outreach and marked human-vouched", !!nf && nf.outreachQueued === true && nf.manuallyQualified === true && nf.source === "custom_entry");
  check("uploaded addresses are unverified", !!nf && nf.contacts.every((c) => c.verificationStatus === "unknown"));
  check("the first person is primary", !!nf && nf.contacts.filter((c) => c.isPrimary).length === 1);
  check("nothing was drafted or queued for scraping by the upload", (await db.draft.count({ where: { companyId: nf!.id } })) === 0 && (await db.scrapeQueue.count()) === 0);
  const rej = await db.company.create({ data: { name: "Rejected Co", domain: "rejected.example", rejected: true } });
  const r2 = await importContacts([{ name: "R", email: "r@rejected.example", company: "Rejected Co", domain: "rejected.example" }]);
  check("a company marked not a fit is left out", r2.results[0].status === "skipped" && (await db.contact.count({ where: { companyId: rej.id } })) === 0);
  const existing = await importContacts([{ name: "Pat Two", title: "", email: "pat2@acmerowe.example", company: "Acme Rowe", domain: "acmerowe.example" }]);
  const co2 = await db.company.findUniqueOrThrow({ where: { id: co.id } });
  check("an existing company is reused and shortlisted", existing.results[0].status === "added" && co2.outreachQueued === true);

  console.log("Stage log");
  check("a good key is accepted and a bad one is not", validKey("icp-abc123") && !validKey("../etc") && !validKey("a b") && !validKey(""));
  const k = "icp-test-1";
  await logStage("icp", k, "parse", "Parsing…", "running");
  const out = await stage("icp", k, "census", "Mapping…", async () => 7, (n) => `${n} groups`);
  check("a stage returns what the work returned", out === 7);
  try { await stage("icp", k, "boom", "Failing…", async () => { throw new Error("nope"); }); } catch { /* expected */ }
  const ev = await readStages("icp", k);
  check("running then done are both recorded, in order", ev.map((e) => `${e.stage}:${e.status}`).join(",") === "parse:running,census:running,census:done,boom:running,boom:failed", ev.map((e) => `${e.stage}:${e.status}`).join(","));
  check("the finished stage keeps its detail and a measured time", ev.find((e) => e.stage === "census" && e.status === "done")?.detail === "7 groups" && typeof ev.find((e) => e.stage === "census" && e.status === "done")?.ms === "number");
  check("a failure is recorded with its message", ev.find((e) => e.status === "failed")?.detail === "nope");
  check("another job's events are not mixed in", (await readStages("icp", "icp-other")).length === 0 && (await readStages("discover", k)).length === 0);
  check("only events after a time are returned", (await readStages("icp", k, ev[ev.length - 1].createdAt)).length === 0);

  console.log("Partner live feed: no spinner is left running");
  const { scanPartner } = await import("../lib/partner-discovery");
  const pg = (n: number) => ({ kind: "home", url: "https://agency.example/", text: "We are a Salesforce and HubSpot consultancy serving law firms and accounting firms across the United States. ".repeat(n) });
  const pt = await db.channelPartner.create({ data: { name: "Agency", domain: "agency.example", partnerType: "agency" } });
  const tk = "partners-test-1";
  await scanPartner(pt.id, { fetchPages: async () => ({ pages: [pg(3)] as never, brand: "Agency" }), leadership: async () => { throw new Error("Gemini timed out"); } }, false, tk);
  const pe = await readStages("partners", tk);
  const last = (id: string) => pe.filter((e) => e.stage === id).pop();
  check("the scrape stage finished", last("scrape:agency.example")?.status === "done");
  check("a failing leadership step closes the enrich row as failed, with a clean message", last("enrich:agency.example")?.status === "failed" && /Gemini timed out/.test(last("enrich:agency.example")?.detail ?? ""), JSON.stringify(last("enrich:agency.example")));
  check("no stage of that scan is left running", ["scrape:agency.example", "enrich:agency.example"].every((id) => last(id)?.status !== "running"));
  const pt2 = await db.channelPartner.create({ data: { name: "Agency Two", domain: "agency2.example", partnerType: "agency" } });
  const tk2 = "partners-test-2";
  await scanPartner(pt2.id, { fetchPages: async () => { throw new Error("blocked"); } }, false, tk2);
  const pe2 = await readStages("partners", tk2);
  check("a failing scrape is recorded as failed, not running", pe2.filter((e) => e.stage === "scrape:agency2.example").pop()?.status === "failed");

  await db.$disconnect();
}

main()
  .catch((e) => { failures.push("crashed: " + (e as Error).message); console.error(e); })
  .finally(() => {
    for (const f of [dbFile, dbFile + "-journal"]) if (existsSync(f)) rmSync(f);
    console.log(failures.length ? `\n${failures.length} FAILED, ${passed} passed:\n - ${failures.join("\n - ")}` : `\nAll ${passed} checks passed.`);
    process.exit(failures.length ? 1 : 0);
  });
