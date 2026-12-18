/**
 * Learning loop + unit economics: funnel validation, per-industry totals, and the database round trip. No network.
 *   npm run test:experiments     (throwaway SQLite file prisma/test-experiments.db, created and deleted by the script)
 */
import { execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..");
const dbFile = path.join(root, "prisma", "test-experiments.db");
process.env.DATABASE_URL = "file:./test-experiments.db";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  ok   ${name}`); } else { failures.push(name); console.log(`  FAIL ${name}${detail ? "  -> " + detail : ""}`); }
}

async function main() {
  const { funnelCheck, EXAMPLE } = await import("../lib/unit-economics");
  const e = funnelCheck(EXAMPLE);
  check("advisor example: $10K spend, deal must be worth $10K", e.totalCost === 10000 && e.breakEvenDeal === 10000, JSON.stringify(e));
  check("a $10K deal exactly pays back", e.verdict === "pays");
  check("a smaller deal falls short", funnelCheck({ ...EXAMPLE, dealValue: 5000 }).verdict === "short");
  check("no deals: nothing to spread the spend over", funnelCheck({ ...EXAMPLE, deals: 0 }).verdict === "no-deals" && funnelCheck({ ...EXAMPLE, deals: 0 }).breakEvenDeal === null);
  check("calls above emails is invalid", funnelCheck({ ...EXAMPLE, calls: 2000 }).verdict === "invalid");
  check("deals above calls is invalid", funnelCheck({ ...EXAMPLE, deals: 11 }).verdict === "invalid");
  check("blank or negative input is invalid", funnelCheck({ ...EXAMPLE, emails: NaN }).verdict === "invalid" && funnelCheck({ ...EXAMPLE, costPerEmail: -1 }).verdict === "invalid");

  const { validCounts, learnings, MIN_SAMPLE } = await import("../lib/experiment-stats");
  check("a narrowing funnel is valid", validCounts({ sent: 10, replies: 5, calls: 2, deals: 1 }) === null);
  check("replies above sent is refused", !!validCounts({ sent: 1, replies: 2, calls: 0, deals: 0 }));
  check("calls above replies is refused", !!validCounts({ sent: 5, replies: 1, calls: 2, deals: 0 }));
  check("decimals and negatives are refused", !!validCounts({ sent: 1.5, replies: 0, calls: 0, deals: 0 }) && !!validCounts({ sent: -1, replies: 0, calls: 0, deals: 0 }));
  const L = learnings([
    { industryKey: "law", sent: MIN_SAMPLE, replies: 6, calls: 2, deals: 0 },
    { industryKey: "law", sent: 10, replies: 0, calls: 0, deals: 0 },
    { industryKey: "vet", sent: 5, replies: 5, calls: 0, deals: 0 },
  ]);
  const law = L.find((x) => x.industryKey === "law")!;
  check("totals add up across experiments", law.sent === MIN_SAMPLE + 10 && law.replies === 6 && law.experiments === 2);
  check("a big enough sample is trusted, a small one is flagged", law.enough && !L.find((x) => x.industryKey === "vet")!.enough);
  check("trusted samples sort first even when a tiny one has a higher rate", L[0].industryKey === "law");

  console.log("Creating a throwaway database…");
  for (const f of [dbFile, dbFile + "-journal"]) if (existsSync(f)) rmSync(f);
  execSync("npx prisma db push --skip-generate --accept-data-loss", { cwd: root, stdio: "pipe", env: process.env });
  const { createExperiment, updateExperiment, listExperiments } = await import("../lib/experiments");
  check("unknown industry is refused", typeof (await createExperiment({ industryKey: "nope", title: "Test one", hypothesis: "" })) === "string");
  check("a missing name is refused", typeof (await createExperiment({ industryKey: "law", title: "x", hypothesis: "" })) === "string");
  const made = await createExperiment({ industryKey: "law", title: "Renewal pricing hook", hypothesis: "Cheaper before renewal" });
  check("an experiment is created at zero", typeof made !== "string" && made.sent === 0 && made.status === "running");
  const id = typeof made === "string" ? "" : made.id;
  const up = await updateExperiment(id, { sent: 40, replies: 4 });
  check("results can be updated", typeof up !== "string" && up !== null && up.sent === 40 && up.replies === 4);
  check("an impossible update is refused and changes nothing", typeof (await updateExperiment(id, { calls: 9 })) === "string" && (await listExperiments())[0].calls === 0);
  check("a partial update keeps the other counts", (await updateExperiment(id, { calls: 1 })) !== null && (await listExperiments())[0].sent === 40);
  const done = await updateExperiment(id, { status: "done", notes: "n" });
  check("status and notes save", typeof done !== "string" && done !== null && done.status === "done" && done.notes === "n");
  check("a missing id returns null", (await updateExperiment("missing", { sent: 1 })) === null);
  const { db } = await import("../lib/db");
  await db.$disconnect();
  for (const f of [dbFile, dbFile + "-journal"]) if (existsSync(f)) rmSync(f);
}

main().then(() => {
  console.log(failures.length ? `\n${failures.length} FAILED, ${passed} passed:\n - ${failures.join("\n - ")}` : `\nAll ${passed} checks passed.`);
  process.exit(failures.length ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
