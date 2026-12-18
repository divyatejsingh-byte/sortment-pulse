"use client";

import { useMemo, useState } from "react";
import { CompetitorLite, computeMap, FIT_FACTORS, NicheResult } from "../config/industry-map";
import AttackOrder from "./AttackOrder";
import UnitEconomics from "./UnitEconomics";
import ExperimentLog, { useExperiments } from "./ExperimentLog";

const TIER = {
  open: { label: "Open", bg: "bg-emerald-600", fill: "fill-emerald-600", text: "text-emerald-700", pill: "pill-ok", desc: "Good fit, little competition" },
  contested: { label: "Contested", bg: "bg-amber-500", fill: "fill-amber-500", text: "text-amber-700", pill: "pill-warn", desc: "Specialists exist, gaps remain" },
  crowded: { label: "Crowded", bg: "bg-rose-600", fill: "fill-rose-600", text: "text-rose-700", pill: "pill-bad", desc: "Competitors already concentrate here" },
} as const;

/* ---- Opportunity matrix (fit vs competitor presence) ---- */
const W = 640, H = 390, PAD = { l: 52, r: 18, t: 18, b: 48 };
const FIT_MIN = 20;
const px = (c: number) => PAD.l + (c / 100) * (W - PAD.l - PAD.r);
const py = (f: number) => PAD.t + (1 - (Math.max(f, FIT_MIN) - FIT_MIN) / (100 - FIT_MIN)) * (H - PAD.t - PAD.b);

function Matrix({ niches, selected, onSelect }: { niches: NicheResult[]; selected: string; onSelect: (k: string) => void }) {
  // Niches with identical coordinates are spread horizontally so every bubble stays clickable.
  const offsets = new Map<string, number>();
  const groups = new Map<string, NicheResult[]>();
  for (const n of niches) {
    const k = `${n.competition}|${n.fitScore}`;
    groups.set(k, [...(groups.get(k) ?? []), n]);
  }
  for (const g of groups.values()) g.forEach((n, i) => offsets.set(n.key, (i - (g.length - 1) / 2) * 23));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Opportunity matrix: how well each industry fits Sortment versus how many competitors are already there">
      {/* entry zone */}
      <rect x={px(0)} y={py(100)} width={px(50) - px(0)} height={py(60) - py(100)} rx="10" className="fill-tint stroke-accent/40" strokeDasharray="4 3" />
      <text x={px(0) + 10} y={py(100) + 17} fontSize="11" fontWeight="600" className="fill-accent-text">Best place to start</text>
      {/* grid */}
      {[0, 25, 50, 75, 100].map((c) => (
        <g key={`x${c}`}>
          <line x1={px(c)} x2={px(c)} y1={py(100)} y2={py(FIT_MIN)} className="stroke-slate-200" />
          <text x={px(c)} y={H - PAD.b + 16} fontSize="10" className="fill-slate-500" textAnchor="middle">{c}%</text>
        </g>
      ))}
      {[20, 40, 60, 80, 100].map((f) => (
        <g key={`y${f}`}>
          <line x1={px(0)} x2={px(100)} y1={py(f)} y2={py(f)} className="stroke-slate-200" />
          <text x={PAD.l - 8} y={py(f) + 3} fontSize="10" className="fill-slate-500" textAnchor="end">{f}</text>
        </g>
      ))}
      <text x={(px(0) + px(100)) / 2} y={H - 8} fontSize="11" className="fill-slate-700" textAnchor="middle">How many tracked competitors already sell in this industry →</text>
      <text transform={`translate(13 ${(py(100) + py(FIT_MIN)) / 2}) rotate(-90)`} fontSize="11" className="fill-slate-700" textAnchor="middle">How well it fits Sortment →</text>
      {/* bubbles */}
      {niches.map((n) => {
        const cx = px(n.competition) + (offsets.get(n.key) ?? 0);
        const cy = py(n.fitScore);
        const sel = n.key === selected;
        return (
          <g key={n.key} onClick={() => onSelect(n.key)} style={{ cursor: "pointer" }}>
            <title>{`#${n.rank} ${n.label}\nOpportunity ${n.opportunity} · fit ${n.fitScore} · competition ${n.competition}%`}</title>
            <circle cx={cx} cy={cy} r={sel ? 13 : 10.5} fillOpacity={sel ? 1 : 0.88} className={`${TIER[n.tier].fill} ${sel ? "stroke-accent" : "stroke-surface"}`} strokeWidth={sel ? 3 : 1.5} />
            <text x={cx} y={cy + 3.5} fontSize="10" fontWeight="700" className="fill-white" textAnchor="middle" pointerEvents="none">{n.rank}</text>
          </g>
        );
      })}
    </svg>
  );
}

export interface SectorStatus { status: string; total: number; done: number; companyCount: number; goodFitCount: number }

export default function OpportunityMap({ competitors, onFilterVertical, searches, onFindSector, onOpenSector }: {
  competitors: CompetitorLite[];
  onFilterVertical?: (label: string, keys: string[]) => void;
  /** Industry searches by industry key. A searched industry opens its saved results; others open the search dialog. */
  searches?: Record<string, SectorStatus>;
  onFindSector?: (key: string, label: string) => void;
  onOpenSector?: (key: string) => void;
}) {
  const niches = useMemo(() => computeMap(competitors), [competitors]);
  const exp = useExperiments();
  const withSectors = competitors.filter((c) => c.sectorsServed.length > 0).length;
  const [sel, setSel] = useState<string>("");
  const cur = niches.find((n) => n.key === sel) ?? niches[0];
  const open = niches.filter((n) => n.tier === "open");
  const untapped = niches.filter((n) => n.present.length === 0 && n.fitScore >= 60);

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="max-w-3xl">
          <h3 className="text-base font-semibold text-ink">Where Sortment can step in</h3>
          <p className="mt-1 text-sm leading-relaxed text-meta">
            <b className="text-slate-700">Competition</b> shows how many of the competitors we track already sell to each industry, and it updates whenever their details are refreshed.{" "}
            <b className="text-slate-700">Fit</b> is our own estimate of how well Sortment suits the industry (repeat business, many offices, small marketing teams, scattered client data).{" "}
            <b className="text-slate-700">Opportunity</b> combines the two: a good fit with little competition scores highest.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-amber-700">Careful: &quot;open&quot; only means none of the {competitors.length} competitors we track sell there. Every industry also has its own specialist software vendors that we do not track, so check before you commit.</p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2 text-xs">
          {(Object.keys(TIER) as (keyof typeof TIER)[]).map((t) => (
            <span key={t} className={`pill ${TIER[t].pill}`} title={TIER[t].desc}>{TIER[t].label} · {niches.filter((n) => n.tier === t).length}</span>
          ))}
        </div>
      </div>

      {withSectors === 0 && (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-700">
          <b>No competitor data yet.</b> Until the competitors are refreshed, every industry looks &quot;open&quot; only because nothing is known about who sells there. Do not rely on this chart until then.
        </div>
      )}
      <div className="mt-4 rounded-2xl border border-accent/30 bg-tint p-4 text-sm text-slate-700">
        <b className="text-accent-text">{open.length} open industries</b> out of {niches.length}; {untapped.length} have <b>no tracked competitor at all</b>:{" "}
        {untapped.slice(0, 6).map((n) => n.label.replace(/ \(.*\)/, "")).join(", ")}{untapped.length > 6 ? ` +${untapped.length - 6} more` : ""}.
      </div>

      <AttackOrder niches={niches} learned={exp.learned} />
      <ExperimentLog rows={exp.rows} error={exp.error} reload={exp.reload} />
      <UnitEconomics logged={Object.values(exp.learned).reduce((a, l) => ({ sent: a.sent + l.sent, calls: a.calls + l.calls, deals: a.deals + l.deals }), { sent: 0, calls: 0, deals: 0 })} />

      <div className="mt-5 grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <div className="rounded-2xl border bg-surface p-2">
          <Matrix niches={niches} selected={cur.key} onSelect={setSel} />
        </div>
        <div className="max-h-[400px] space-y-1 overflow-auto pr-1">
          {niches.map((n) => (
            <button key={n.key} onClick={() => setSel(n.key)}
              className={`flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors ${n.key === cur.key ? "border-accent/40 bg-tint" : "border-transparent hover:bg-slate-50"}`}>
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${TIER[n.tier].bg}`}>{n.rank}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-ink">{n.label}</span>
                <span className="mt-1 flex items-center gap-2">
                  <span className="h-1.5 flex-1 rounded bg-slate-100"><span className={`block h-1.5 rounded ${TIER[n.tier].bg}`} style={{ width: `${n.opportunity}%` }} /></span>
                  <span className="w-6 text-right text-[11px] font-semibold tabular-nums text-slate-700">{n.opportunity}</span>
                </span>
              </span>
              <span className="w-[74px] shrink-0 text-right text-[11px] text-meta">{n.present.length === 0 ? "no competitors" : `${n.present.length} competitor${n.present.length === 1 ? "" : "s"}`}{searches?.[n.key] && <span className="block text-[10px] font-semibold text-emerald-700">searched</span>}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Selected industry */}
      <div className="mt-5 grid gap-5 rounded-2xl border bg-slate-50 p-5 lg:grid-cols-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold text-white ${TIER[cur.tier].bg}`}>{cur.rank}</span>
            <h4 className="text-sm font-semibold text-ink">{cur.label}</h4>
            <span className={`pill ${TIER[cur.tier].pill}`}>{TIER[cur.tier].label}</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-700">{cur.why}</p>
          <div className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-meta">Tools Sortment works with (nothing to move)</div>
          <div className="mt-1 flex flex-wrap gap-1">{cur.stack.map((s) => <span key={s} className="pill pill-neutral text-[11px]">{s}</span>)}</div>
          {cur.verticalKeys.length > 0 && onFilterVertical && (
            <button onClick={() => onFilterVertical(cur.label, cur.verticalKeys)} className="btn-accent mt-3 px-3.5 py-1.5 text-xs">Show companies in this industry →</button>
          )}
        </div>
        <div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[["Opportunity", cur.opportunity, TIER[cur.tier].text], ["Fit", cur.fitScore, "text-accent-text"], ["Competition", cur.competition, "text-slate-600"]].map(([l, v, c]) => (
              <div key={String(l)} className="rounded-xl border bg-surface p-2"><div className={`text-xl font-semibold tabular-nums ${c}`}>{v}</div><div className="text-[11px] text-meta">{l}</div></div>
            ))}
          </div>
          <div className="mt-3 space-y-1.5">
            {FIT_FACTORS.map((f, i) => (
              <div key={f.key} title={f.hint}>
                <div className="flex justify-between gap-3 text-[11px] text-slate-600"><span className="min-w-0 break-words">{f.label}</span><span className="tabular-nums">{cur.fit[i]}/5</span></div>
                <div className="h-1.5 rounded bg-slate-200"><div className="h-1.5 rounded bg-accent" style={{ width: `${(cur.fit[i] / 5) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-meta">Tracked competitors here</div>
          {cur.present.length === 0 ? (
            <p className="mt-1 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-700">None of the {competitors.length} tracked competitors lists this industry among the sectors it serves.</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {cur.present.map((p) => (
                <li key={p.name} className="flex items-center justify-between gap-2 rounded-xl border bg-surface px-2.5 py-1.5 text-xs">
                  <span className="font-medium text-ink">{p.name}</span>
                  <span className={`pill text-[11px] ${p.primary ? "pill-brand" : "pill-neutral"}`} title={p.primary ? "Main focus" : "Also covers"}>{p.tag}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Find companies in this industry (on demand: nothing runs until you click) */}
      {onFindSector && onOpenSector && (() => {
        const s = searches?.[cur.key];
        return (
          <div className="mt-4 flex flex-wrap items-center gap-4 rounded-2xl border border-accent/30 bg-tint p-5">
            <div className="min-w-0 flex-1">
              <div className="font-display text-lg font-semibold text-ink">Find companies in {cur.label.replace(/ \(.*\)/, "")}</div>
              <p className="mt-0.5 text-[13px] text-slate-600">
                {!s && "Search the web for companies in this industry and score them against your target audience. It only runs when you click, and you can adjust your audience rules first."}
                {s?.status === "running" && `Searching now: ${s.done} of ${s.total || "…"} checked.`}
                {s?.status === "done" && `Already searched: ${s.companyCount} companies found, ${s.goodFitCount} good fit. Opening goes straight to the saved results, with no new search.`}
                {s?.status === "failed" && "The last search stopped part-way. Open it to continue."}
              </p>
            </div>
            {!s
              ? <button onClick={() => onFindSector(cur.key, cur.label)} className="btn-accent px-5 py-2.5 text-sm">Find companies in this industry</button>
              : <button onClick={() => onOpenSector(cur.key)} className="btn-accent px-5 py-2.5 text-sm">{s.status === "running" ? "Watch progress →" : `View ${s.companyCount} companies →`}</button>}
          </div>
        );
      })()}

      {/* Coverage grid */}
      <div className="mt-4">
        <h4 className="text-sm font-semibold text-ink">Who sells to which industry <span className="font-normal text-slate-400">· empty columns are open ground</span></h4>
        <div className="mt-2 overflow-x-auto rounded-2xl border bg-surface">
          <table className="min-w-full border-collapse text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-medium text-meta">Competitor</th>
                {niches.map((n) => (
                  <th key={n.key} className="h-40 w-8 min-w-8 px-0 align-bottom" title={n.label}>
                    <div className="mx-auto whitespace-nowrap pb-2 text-[11px] font-medium text-slate-600 [writing-mode:vertical-rl] rotate-180">{n.label.replace(/ \(.*\)/, "")}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {competitors.map((c) => (
                <tr key={c.name} className="border-t">
                  <td className="sticky left-0 z-10 whitespace-nowrap bg-surface px-3 py-1.5 font-medium text-ink">{c.name}</td>
                  {niches.map((n) => {
                    const hit = n.present.find((p) => p.name === c.name);
                    return (
                      <td key={n.key} className="text-center" title={hit ? `${c.name}: ${hit.tag}` : undefined}>
                        {hit && <span className={`inline-block h-3.5 w-3.5 rounded-full ${hit.primary ? "bg-accent" : "bg-accent/30"}`} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr className="border-t bg-slate-50">
                <td className="sticky left-0 z-10 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700">Competitors present</td>
                {niches.map((n) => (
                  <td key={n.key} className="text-center">
                    {n.present.length === 0
                      ? <span className="inline-block rounded border border-emerald-200 bg-emerald-50 px-1 text-[10px] font-semibold text-emerald-700">open</span>
                      : <span className="font-semibold tabular-nums text-slate-700">{n.present.length}</span>}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-meta">
          <span className="flex items-center gap-1"><i className="inline-block h-3 w-3 rounded-full bg-accent" /> main focus</span>
          <span className="flex items-center gap-1"><i className="inline-block h-3 w-3 rounded-full bg-accent/30" /> also covers</span>
          <span>Columns are ordered by opportunity rank.</span>
        </div>
      </div>
    </section>
  );
}
