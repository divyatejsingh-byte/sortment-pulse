"use client";

import { useMemo } from "react";
import { FIT_FACTORS, type NicheResult } from "../config/industry-map";
import { ASSUMPTIONS, attackCsv, attackOrder, nextMove, type Verdict } from "../lib/sector-opportunity";
import type { IndustryLearning } from "../lib/experiment-stats";
import { SourceBadge } from "./Provenance";

const V: Record<Verdict, { label: string; chip: string; dot: string }> = {
  attack: { label: "Attack first", chip: "pill-bad", dot: "bg-rose-600" },
  test: { label: "Test next", chip: "pill-warn", dot: "bg-amber-500" },
  hold: { label: "Hold", chip: "pill-neutral", dot: "bg-slate-400" },
};
const IT = { likely: "Likely", sometimes: "Sometimes", rare: "Rare" } as const;
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** The opportunity map as a ranked list: red = attack first, with the sizing, fit checks, risks and a strategy hypothesis for each industry. */
export default function AttackOrder({ niches, learned = {} }: { niches: NicheResult[]; learned?: Record<string, IndustryLearning> }) {
  const rows = useMemo(() => attackOrder(niches, FIT_FACTORS), [niches]);
  const count = (v: Verdict) => rows.filter((r) => r.verdict === v).length;
  const move = useMemo(() => nextMove(rows, learned), [rows, learned]);
  function download() {
    const url = URL.createObjectURL(new Blob([attackCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = "sortment-attack-order.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mt-5 rounded-2xl border bg-surface p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="max-w-3xl">
          <h4 className="text-sm font-semibold text-ink">Attack order</h4>
          <p className="mt-1 text-sm leading-relaxed text-meta">
            Each industry ranked by opportunity, then checked for size, ability to pay and whether anyone is likely to buy. <b className="text-slate-700">Red</b> means go first, <b className="text-slate-700">amber</b> means test before you commit, <b className="text-slate-700">grey</b> means hold. &quot;No competition&quot; counts as a risk, not a win, until demand is shown.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
          {(Object.keys(V) as Verdict[]).map((v) => <span key={v} className={`pill ${V[v].chip}`}>{V[v].label} · {count(v)}</span>)}
          <button onClick={download} className="btn-secondary px-3 py-1 text-xs" title="Opens in Excel or Google Sheets">Download CSV</button>
        </div>
      </div>

      <div className="mt-4 rounded-2xl border border-accent/30 bg-tint p-4 text-sm text-slate-700">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-accent-text">Next move</div>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">{move.map((m) => <li key={m}>{m}</li>)}</ul>
      </div>

      <div className="mt-4 space-y-3">
        {rows.map((r, i) => (
          <div key={r.niche.key} className="rounded-2xl border bg-slate-50 p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold text-white ${V[r.verdict].dot}`}>{i + 1}</span>
              <h5 className="text-sm font-semibold text-ink">{r.niche.label}</h5>
              <span className={`pill ${V[r.verdict].chip}`}>{V[r.verdict].label}</span>
              <span className="ml-auto text-xs text-meta">Score <b className="tabular-nums text-slate-700">{r.score}</b> <span className="text-slate-400">(opportunity {r.niche.opportunity})</span></span>
            </div>

            <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border bg-surface p-3">
                <div className="font-semibold uppercase tracking-wide text-meta text-[11px]">Size</div>
                {r.census ? (
                  <>
                    <div className="mt-1 text-base font-semibold tabular-nums text-ink">{r.census.firms20.toLocaleString("en-US")} firms</div>
                    <div className="text-meta">US employers with 20+ staff</div>
                    <div className="mt-1.5"><SourceBadge kind="verified" source="US Census SUSB 2021" url="https://www2.census.gov/programs-surveys/susb/datasets/2021/us_state_naics_detailedsizes_2021.txt" compact /></div>
                  </>
                ) : (
                  <div className="mt-1 text-slate-600">Not sized. No Census count is loaded for this industry, so we do not guess one.</div>
                )}
              </div>
              <div className="rounded-xl border bg-surface p-3">
                <div className="font-semibold uppercase tracking-wide text-meta text-[11px]">Where the money sits</div>
                {r.census ? (
                  <>
                    <div className="mt-1 text-slate-700">Largest 20% of firms hold <b className="tabular-nums">{pct(r.census.topShare)}</b> of the revenue pool.</div>
                    <div className="text-meta">{r.census.shape}.</div>
                    <div className="mt-1.5"><SourceBadge kind="estimate" source="Census counts x modelled revenue per staff member" compact /></div>
                  </>
                ) : <div className="mt-1 text-slate-600">Unknown until the industry is sized.</div>}
              </div>
              <div className="rounded-xl border bg-surface p-3">
                <div className="font-semibold uppercase tracking-wide text-meta text-[11px]">Can they pay, and who to start with</div>
                {r.census ? (
                  <>
                    <ul className="mt-1 space-y-0.5">
                      {r.census.bands.map((b) => (
                        <li key={b.key} className="flex justify-between gap-2 text-slate-700">
                          <span>{b.label} <span className="text-meta">({b.firms.toLocaleString("en-US")})</span></span>
                          <span className={b.canPay ? "font-semibold text-emerald-700" : "text-rose-700"}>{b.canPay ? "can pay" : "stretch"}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-1 text-meta">{r.census.entry ? `Start with ${r.census.entry.label}.` : "No band passes."} Can pay = a year of Sortment is under {pct(ASSUMPTIONS.payMaxShare)} of modelled revenue.</div>
                  </>
                ) : <div className="mt-1 text-slate-600">Unknown until the industry is sized.</div>}
              </div>
              <div className="rounded-xl border bg-surface p-3">
                <div className="font-semibold uppercase tracking-wide text-meta text-[11px]">IT or tech buyer</div>
                <div className="mt-1 text-base font-semibold text-ink">{IT[r.itBuyer]}</div>
                <div className="text-meta">Our hypothesis. Confirm on discovery calls.</div>
                <div className="mt-1.5"><SourceBadge kind="estimate" source="analyst hypothesis" compact /></div>
              </div>
            </div>

            {r.risks.length > 0 && (
              <ul className="mt-3 space-y-1">
                {r.risks.map((x) => <li key={x} className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-700">{x}</li>)}
              </ul>
            )}
            <p className="mt-3 text-xs leading-relaxed text-slate-700"><b className="text-ink">Strategy to test:</b> {r.hypothesis}</p>
            <details className="mt-2 text-xs text-slate-700">
              <summary className="cursor-pointer font-medium text-accent-text">Touch plan: who to reach, in what order</summary>
              <ol className="mt-2 space-y-1.5">
                {r.touches.map((t) => (
                  <li key={t.step} className="rounded-xl border bg-surface px-3 py-2"><b className="text-ink">{t.step}</b> <span className="text-meta">({t.when})</span><br />{t.who}. {t.how}.</li>
                ))}
              </ol>
              <p className="mt-1 text-[11px] text-meta">A person approves every message before it goes out. Real names and addresses come from Step 04.</p>
            </details>
            {learned[r.niche.key] && (
              <p className="mt-2 text-xs text-slate-700"><b className="text-ink">What we have logged:</b> {learned[r.niche.key].sent} sent, {learned[r.niche.key].replies} replied{learned[r.niche.key].enough ? "" : " (too early to judge)"}.</p>
            )}
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-meta">
        Census firm counts are real. Revenue is not in the Census data used here, so the revenue pool and the can-pay test are modelled from firm size and a revenue-per-staff assumption (see <code>lib/sector-opportunity.ts</code>). Industries without a Census count are listed as not sized.
      </p>
    </div>
  );
}
