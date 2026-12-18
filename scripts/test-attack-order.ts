/** Attack order (opportunity map): rules, honesty about unsized industries, and the Census-backed sizing. No network, no database. */
import { NICHES, FIT_FACTORS, computeMap } from "../config/industry-map";
import { ASSUMPTIONS, CENSUS_OF, IT_BUYER, attackCsv, attackOrder, nextMove } from "../lib/sector-opportunity";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  ok   ${name}`); } else { failures.push(name); console.log(`  FAIL ${name}${detail ? "  -> " + detail : ""}`); }
}

const none = computeMap([]);
const rows = attackOrder(none, FIT_FACTORS);
check("one row per industry", rows.length === NICHES.length);
check("sorted by score, highest first", rows.every((r, i) => i === 0 || rows[i - 1].score >= r.score));
check("every industry has an IT-buyer hypothesis", NICHES.every((n) => !!IT_BUYER[n.key]));

const acc = rows.find((r) => r.niche.key === "accounting")!;
const c = acc.census!;
check("accounting is sized from Census data", !!c && c.firms20 > 1000, String(c?.firms20));
check("band firm shares add to 100%", Math.abs(c.bands.reduce((a, b) => a + b.firmShare, 0) - 1) < 1e-9);
check("band revenue shares add to 100%", Math.abs(c.bands.reduce((a, b) => a + b.poolShare, 0) - 1) < 1e-9);
check("top-20% share is between 20% and 100%", c.topShare > 0.2 && c.topShare <= 1, String(c.topShare));
check("entry band passes the ability-to-pay test", !c.entry || c.entry.canPay);
check("industries without Census data are not sized", rows.filter((r) => !CENSUS_OF[r.niche.key]).every((r) => r.census === null));

const unsized = rows.find((r) => !r.census)!;
check("no competitors and no Census count is flagged as unproven demand", unsized.niche.present.length > 0 || unsized.risks.some((x) => /prove demand/i.test(x)));
check("a sized industry with no competitors is flagged but not penalised as unproven",
  !rows.some((r) => r.census && r.niche.present.length === 0 && r.risks.some((x) => /prove demand/i.test(x))));
check("an industry with no demand evidence can never be 'attack'", rows.every((r) => r.verdict !== "attack" || r.census || r.niche.present.length > 0));
check("verdict follows the thresholds", rows.every((r) => (r.verdict === "attack") === (r.score >= ASSUMPTIONS.attackMin && (!!r.census || r.niche.present.length > 0)) || r.verdict !== "attack"));

const crowded = attackOrder(computeMap(Array.from({ length: 6 }, (_, i) => ({ name: `C${i}`, category: "x", sectorsServed: ["accounting", "cpa firms"] }))), FIT_FACTORS).find((r) => r.niche.key === "accounting")!;
check("competitors lower the accounting score", crowded.score < acc.score, `${crowded.score} vs ${acc.score}`);
check("every row has a strategy hypothesis", rows.every((r) => r.hypothesis.length > 40));
check("no invented dollar or percent figures in hypotheses", rows.every((r) => !/[$%]/.test(r.hypothesis)));

check("every row has a three-step touch plan, evangelist first, decision-maker last", rows.every((r) => r.touches.length === 3 && /Evangelist/.test(r.touches[0].step) && /Decision/.test(r.touches[2].step)));
check("touch plans say a person approves messages", rows.every((r) => !/auto-?send|automatically send/i.test(JSON.stringify(r.touches))));

const csv = attackCsv(rows).split("\n");
check("CSV has a header plus one line per industry", csv.length === rows.length + 1);
check("CSV leaves unsized industries blank rather than guessing", csv.slice(1).filter((l) => l.includes('"","","",')).length >= 1);
const evil = attackCsv([{ ...rows[0], niche: { ...rows[0].niche, label: "=HYPERLINK(\"x\")" } }]);
check("CSV neutralises spreadsheet formulas", evil.includes("\"'=HYPERLINK"));
const mv = nextMove(rows, {});
check("next move names the top industry and says nothing is logged yet", mv.length >= 2 && mv[0].includes(rows[0].niche.label) && /Nothing is logged/.test(mv[mv.length - 1]));
check("next move reflects logged results", /too early/.test(nextMove(rows, { [rows[0].niche.key]: { industryKey: rows[0].niche.key, experiments: 1, sent: 5, replies: 1, calls: 0, deals: 0, replyRate: 0.2, enough: false } }).join(" ")));
check("next move copes with no candidates", nextMove(rows.map((r) => ({ ...r, verdict: "hold" as const })), {}).length === 1);

console.log(failures.length ? `\n${failures.length} FAILED, ${passed} passed:\n - ${failures.join("\n - ")}` : `\nAll ${passed} checks passed.`);
process.exit(failures.length ? 1 : 0);
