/** The four editable email parts: splitting and re-joining never loses or invents text.   npm run test:parts */
import { composeEmail, replacePart, splitEmail } from "../lib/email-parts";
import { PART_META } from "../lib/email-rubric";
import { composeDemoDraft, type RawFirm } from "../lib/demo-legal";

let failed = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); if (!ok) failed++; };
const ctx = { company: "Acme Rowe", facts: ["3 offices"] };

const body = "Hi Dana,\n\nI came across this news: \"Acme Rowe opens a Dallas office\". With 3 offices, Acme Rowe is the kind of firm where client records often sit in separate systems, which makes follow-up slow.\n\nSortment activates the client data already in your warehouse without SQL bottlenecks, and nothing goes out without partner sign-off.\n\nWould a 15-minute diagnostic conversation next week be useful?\n\nAlex";
const e = splitEmail(body, ctx);
check("a standard email splits", !!e);
check("greeting and sign-off are kept apart", e?.greeting === "Hi Dana," && e?.signoff === "Alex");
check("hook, trend, value and ask each land in their box", !!e && /Dallas/.test(e.parts[1]) && /kind of firm/.test(e.parts[2]) && /warehouse/.test(e.parts[3]) && /15-minute/.test(e.parts[4]));
check("joining gives back the same words", !!e && composeEmail(e).replace(/\s+/g, " ") === body.replace(/\s+/g, " "));

const edited = e && replacePart(e, 3, "Sortment works on the data you already hold, and partners approve every message.");
const out = edited ? composeEmail(edited) : "";
check("editing one part changes only that part", !!e && out.includes("partners approve every message") && out.includes("Dallas") && out.includes("15-minute") && !out.includes("SQL bottlenecks"));
check("the other parts are byte-for-byte unchanged", !!e && !!edited && [1, 2, 4].every((i) => edited.parts[i as 1 | 2 | 4] === e.parts[i as 1 | 2 | 4]));

// text that belongs to no part must refuse the split instead of being lost
const odd = "Hi Dana,\n\nI came across this news: \"Acme Rowe opens a Dallas office\".\n\nRandom unrelated aside about the weather here.\n\nSortment activates the client data already in your warehouse, and partner sign-off stays.\n\nWould a 15-minute diagnostic conversation help?\n\nAlex";
const o = splitEmail(odd, ctx);
check("an email with stray text is not split (nothing can be lost)", o === null || composeEmail(o).replace(/\s+/g, " ").includes("weather"));
check("empty text cannot be split", splitEmail("", ctx) === null);
check("labels are the four agreed names", PART_META.map((m) => m.label).join("|") === "Company Hook|Industry Trend|Sortment Value|Meeting Request");

// the demo drafts must split too (Demo Mode uses the same boxes)
const firm = { name: "Acme Rowe LLP", domain: "acme.example", hq_city: null, hq_state: null, hq_country: "US", offices: { count: 3, url: "https://acme.example/o", quote: "3 offices" }, leader: { name: "Dana Lee", title: "Managing Partner", url: "https://acme.example/l", quote: "Dana Lee" } } as unknown as RawFirm;
const d = composeDemoDraft(firm);
const de = splitEmail(d.body, { company: "Acme Rowe", facts: ["3 offices"] });
check("a demo draft splits into the four parts", !!de && !!de.parts[1] && !!de.parts[3] && !!de.parts[4]);
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log("All email-part checks passed.");
