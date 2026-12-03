/** Step 02 sector bottlenecks: structure, no invented numbers or pricing, and the review-evidence count. No network, no database. */
import { SECTOR_BOTTLENECKS, evidenceFor } from "../lib/sector-bottlenecks";
import { SECTORS } from "../lib/market-narrative";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  ok   ${name}`); } else { failures.push(name); console.log(`  FAIL ${name}${detail ? "  -> " + detail : ""}`); }
}
const THEMES = ["steep_learning_curve", "implementation_time", "shelfware", "pricing_overages", "syncing_issues", "poor_deliverability"];

for (const s of SECTORS) {
  const d = SECTOR_BOTTLENECKS[s.id];
  check(`${s.label}: has data and at least 3 bottlenecks`, !!d && d.items.length >= 3);
  if (!d) continue;
  const ids = new Set(d.items.map((b) => b.id));
  check(`${s.label}: ids are unique`, ids.size === d.items.length);
  check(`${s.label}: every field is filled in`, d.items.every((b) => b.who.trim().length > 3 && [b.title, b.whatHappens, b.whyStuck, b.sortmentFit].every((t) => t.trim().length > 20)));
  check(`${s.label}: themes are known theme keys`, d.items.every((b) => b.themes.length > 0 && b.themes.every((t) => THEMES.includes(t))));
  const text = JSON.stringify(d);
  check(`${s.label}: no statistics, percentages or money figures`, !/\d/.test(text.replace(/1 to 4|one to four/gi, "")) && !/[%$]/.test(text));
  check(`${s.label}: no price or pricing talk`, !/\b(pric(e|es|ing)|cost|\bfee|\bfees|discount|subscription)\b/i.test(text));
  check(`${s.label}: every fix keeps a person in charge`, d.items.every((b) => /approv|sign-off|sign off|person|human|attorney|partner|accountant|specialist/i.test(b.sortmentFit)));
}

const b = SECTOR_BOTTLENECKS.legal.items[0];
const ev = evidenceFor(b, [
  { theme: "syncing_issues", source: "G2", source_url: "https://g2.example/a" },
  { theme: "syncing_issues", source: "G2", source_url: "https://g2.example/a" },
  { theme: "syncing_issues", source: "Reddit", source_url: "" },
  { theme: "shelfware", source: "Capterra", source_url: "https://capterra.example/b" },
]);
check("evidence counts only linked quotes with a matching theme", ev.count === 2, JSON.stringify(ev));
check("the same source is listed once", ev.sources.length === 1 && ev.sources[0].label === "G2");
check("no quotes means no evidence", evidenceFor(b, []).count === 0);

console.log(failures.length ? `\n${failures.length} FAILED, ${passed} passed:\n - ${failures.join("\n - ")}` : `\nAll ${passed} checks passed.`);
process.exit(failures.length ? 1 : 0);
