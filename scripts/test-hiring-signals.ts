/** Outreach-specific hiring signals: only marketing outreach / lifecycle / email-SMS / growth / research roles count, each with its careers-page URL.   npm run test:signals */
import { extractHiringSignals } from "../lib/hiring-signals";

let failed = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); if (!ok) failed++; };

const careers = { kind: "careers", url: "https://acme.example/careers", text: [
  "Careers",
  "Associate Attorney - Chicago",
  "Paralegal - Madison",
  "Email Marketing Manager - Remote",
  "Lifecycle Marketing Specialist",
  "Growth Marketing Lead",
  "Growth Accountant",
  "Market Research Analyst - Austin",
  "Director of Client Outreach",
  "Senior Accountant - Raleigh",
  "Email Marketing Manager - Remote",
].join("\n") };

const found = extractHiringSignals([careers, { kind: "about", url: "https://acme.example/about", text: "Email Marketing Manager at the about page" }]);
const titles = found.map((f) => f.title);
check("finds the email/SMS role", found.some((f) => f.title.startsWith("Email Marketing Manager") && f.kind === "email_sms"));
check("finds the lifecycle role", found.some((f) => f.kind === "lifecycle"));
check("finds the growth marketing role", found.some((f) => f.kind === "growth"));
check("finds the market research role", found.some((f) => f.kind === "research"));
check("ignores generic roles (attorney, paralegal, accountant)", !titles.some((t) => /attorney|paralegal|accountant/i.test(t)));
check("ignores a non-careers page", found.length === new Set(titles.map((t) => t.toLowerCase())).size && !found.some((f) => f.url.endsWith("/about")));
check("de-duplicates repeated titles", titles.filter((t) => /email marketing manager/i.test(t)).length === 1);
check("every signal carries the careers URL and a reason", found.every((f) => f.url === "https://acme.example/careers" && f.why.length > 40));
check("no careers page means no signals", extractHiringSignals([{ kind: "home", url: "https://x.example", text: "Marketing Manager" }]).length === 0);
check("never invents a title: each appears in the page text", found.every((f) => careers.text.includes(f.title)));
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log("All hiring-signal checks passed.");
