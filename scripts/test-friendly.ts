/** Tests for the plain-language labels: fit badges, status tags, pillars, initials, step colours, jargon audit.   npm run test:friendly */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { avatarTint, fitLabel, initials, PILLARS, pillarState, statusTag } from "../lib/friendly";
import { buildDemoCompanies } from "../lib/demo-legal";
import { STEPS } from "../app/steps";
import { PART_META } from "../lib/email-rubric";

const root = path.resolve(__dirname, "..");
let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, detail = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failures.push(name); console.log(`  FAIL ${name}${detail ? "  -> " + detail : ""}`); } };
const base = { rejected: false, contacts: [] as never[], draft: null };

console.log("\n(1) Fit badges");
check("84 is Strong Fit", fitLabel(84).label === "Strong Fit");
check("68 is Good Fit", fitLabel(68).label === "Good Fit");
check("55 is Possible Fit, 30 is Weak Fit", fitLabel(55).label === "Possible Fit" && fitLabel(30).label === "Weak Fit");
check("boundaries: 80 strong, 65 good, 50 possible", fitLabel(80).tone === "strong" && fitLabel(79).tone === "good" && fitLabel(65).tone === "good" && fitLabel(64).tone === "possible" && fitLabel(50).tone === "possible" && fitLabel(49).tone === "weak");
check("no score is 'Not scored yet'", fitLabel(null).label === "Not scored yet");

console.log("\n(2) Status tags");
const contact = (email: string, v: string) => ({ id: "c", name: "A B", role: null, email, verificationStatus: v, confidence: null, source: "x", isPrimary: true });
const draft = (o: object) => ({ subject: "s", body: "b", industryAngle: null, competitorUsed: null, clientHook: null, evidenceUrls: [], source: "x", humanVerified: false, queued: false, sentAt: null, sendMode: null, ...o });
check("nothing yet: no tag", statusTag(base) === null);
check("contact only: Contact Found", statusTag({ ...base, contacts: [contact("a@b.co", "valid")] }) === "Contact Found");
check("draft with a verified email: Ready to Email", statusTag({ ...base, contacts: [contact("a@b.co", "valid")], draft: draft({}) }) === "Ready to Email");
check("draft with an unverified email: Needs Review", statusTag({ ...base, contacts: [contact("a@b.co", "unknown")], draft: draft({}) }) === "Needs Review");
check("draft with no email at all: Needs Review", statusTag({ ...base, contacts: [contact("", "unknown")], draft: draft({}) }) === "Needs Review");
check("approved draft: Approved", statusTag({ ...base, contacts: [contact("a@b.co", "valid")], draft: draft({ humanVerified: true }) }) === "Approved");
check("sent draft: Sent", statusTag({ ...base, draft: draft({ humanVerified: true, sentAt: "2026-01-01" }) }) === "Sent");
check("rejected companies get no tag", statusTag({ ...base, rejected: true, contacts: [contact("a@b.co", "valid")] }) === null);
const demo = buildDemoCompanies();
check("every demo firm gets a friendly tag", demo.every((c) => statusTag(c) !== null));

console.log("\n(3) Pillars, initials, avatars");
check("eight pillars with plain-English names", PILLARS.length === 8 && PILLARS.every((p) => p.name && p.ask && !/_/.test(p.name)));
check("pillar states", pillarState(10, 10) === "full" && pillarState(4, 10) === "partial" && pillarState(0, 10) === "none");
check("initials skip legal suffixes", initials("Taft Stettinius & Hollister LLP") === "TS" && initials("Stinson LLP") === "ST" && initials("Husch Blackwell") === "HB");
check("avatar tint is stable and from the soft set", avatarTint("Stinson") === avatarTint("Stinson") && /bg-\w+-100 text-\w+-700/.test(avatarTint("X")));

console.log("\n(4) Step colours and plain-language copy");
const css = readFileSync(path.join(root, "app/globals.css"), "utf8");
const colours: Record<string, string> = { icp: "79 70 229", market: "124 58 237", pipeline: "5 150 105", outreach: "234 88 12", events: "2 132 199", partners: "13 148 136" };
for (const [id, rgb] of Object.entries(colours)) check(`step '${id}' has its own accent ${rgb}`, new RegExp(`\\[data-step="${id}"\\][^}]*--accent: ${rgb}`).test(css));
check("six numbered steps in order 01..06", STEPS.filter((s) => s.n).map((s) => s.n).join(",") === "01,02,03,04,05,06");
check("the email parts use the friendly names", PART_META.map((m) => m.label).join("|") === "Company Hook|Industry Trend|Sortment Value|Meeting Request");
const files = readdirSync(path.join(root, "app")).filter((f) => /\.tsx$/.test(f));
const BANNED: [RegExp, string][] = [[/Raw parameters/i, "Raw parameters"], [/ICP Config/, "ICP Config"], [/HITL/, "HITL"], [/Queue Dispatch/i, "Queue Dispatch"], [/Grounding Citations/i, "Grounding Citations"], [/Scraper Signals/i, "Scraper Signals"], [/>\s*Deduplicated\s*</i, "Deduplicated badge"], [/>\s*Enriched\s*</i, "Enriched badge"]];
for (const [re, label] of BANNED) {
  const hit = files.filter((f) => re.test(readFileSync(path.join(root, "app", f), "utf8")));
  check(`no screen says "${label}"`, hit.length === 0, hit.join(", "));
}
const hex = files.filter((f) => !/Visuals|Brand/.test(f)).filter((f) => /#[0-9A-Fa-f]{6}\b/.test(readFileSync(path.join(root, "app", f), "utf8").replace(/&#\d+;/g, "")));
check("no hard-coded hex colours in screens (colours come from the theme)", hex.length === 0, hex.join(", "));
check("the Demo Mode badge uses the warm amber tokens", /amber-100/.test(readFileSync(path.join(root, "app/TopBar.tsx"), "utf8")) && /amber-700/.test(readFileSync(path.join(root, "app/TopBar.tsx"), "utf8")));

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log("Failed:\n - " + failures.join("\n - ")); process.exit(1); }
