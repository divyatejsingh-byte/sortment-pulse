"use client";
import { useMemo, useState } from "react";
import type { Company } from "@/lib/ui-types";
import { applyDemoIcp, hasFilters, parseDemoIcp, type DemoFilters, EMPTY_FILTERS } from "@/lib/demo-icp";
import { DEFAULT_CRITERIA } from "../config/icp-rules";
import type { SizingInput } from "@/lib/us-market-sizing";
import MarketSizingCard from "./MarketSizingCard";
import IndustryFitTip from "./IndustryFitTip";

const STARTERS = [
  "Firms with 15+ offices",
  "More than 500 attorneys and recent growth",
  "10 to 25 offices, revenue over $300M",
  "Firms that name NetDocuments in public sources, no Taft",
];

/** Demo Step 01: describe your audience in plain English; the filters are applied to the sample law firms. Everything stays in this browser tab. */
export default function DemoIcpStep({ all, filters, onFilters }: { all: Company[]; filters: DemoFilters; onFilters: (f: DemoFilters) => void }) {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ understood: string[]; ignored: string[] } | null>(null);
  const [showDropped, setShowDropped] = useState(false);
  const knownTools = useMemo(() => [...new Set(all.flatMap((c) => c.detectedTools))], [all]);
  const names = useMemo(() => all.map((c) => c.name), [all]);
  const { kept, dropped } = useMemo(() => applyDemoIcp(all, filters), [all, filters]);

  function apply(input = text) {
    if (!input.trim()) return;
    const r = parseDemoIcp(input, knownTools, names, filters);
    onFilters(r.filters);
    setMsg({ understood: r.understood, ignored: r.ignored });
    setText("");
  }
  const set = (patch: Partial<DemoFilters>) => onFilters({ ...filters, ...patch });
  const toggleTool = (t: string) => set({ tools: filters.tools.includes(t) ? filters.tools.filter((x) => x !== t) : [...filters.tools, t] });

  // Demo baseline: US Legal Services (NAICS 5411), 50+ people, $20M+ revenue; your words narrow it from there.
  const sizing: SizingInput = { sectors: ["5411"], minEmployees: filters.minStaff ?? 50, minRevenueM: filters.minRevenueM ?? 20, regions: filters.regions, minOffices: filters.minOffices ?? 0, warehouse: filters.warehouse };
  const sizingNotes = filters.warehouse ? ["The data-warehouse choice changes the market size only. The 12 sample firms are not tagged with their data setup."] : [];
  const chips: { label: string; clear: () => void }[] = [];
  if (filters.regions.length) chips.push({ label: `in ${filters.regions.join(", ")}`, clear: () => set({ regions: [] }) });
  if (filters.warehouse) chips.push({ label: "has a cloud data warehouse", clear: () => set({ warehouse: false }) });
  if (filters.minOffices != null) chips.push({ label: `${filters.minOffices}+ offices`, clear: () => set({ minOffices: undefined }) });
  if (filters.maxOffices != null) chips.push({ label: `at most ${filters.maxOffices} offices`, clear: () => set({ maxOffices: undefined }) });
  if (filters.minStaff != null) chips.push({ label: `${filters.minStaff.toLocaleString("en-US")}+ people`, clear: () => set({ minStaff: undefined }) });
  if (filters.maxStaff != null) chips.push({ label: `at most ${filters.maxStaff.toLocaleString("en-US")} people`, clear: () => set({ maxStaff: undefined }) });
  if (filters.minRevenueM != null) chips.push({ label: `revenue over $${filters.minRevenueM}M`, clear: () => set({ minRevenueM: undefined }) });
  if (filters.requireGrowth) chips.push({ label: "growing right now", clear: () => set({ requireGrowth: false }) });
  for (const x of filters.exclude) chips.push({ label: `not ${x.split(" ")[0]}`, clear: () => set({ exclude: filters.exclude.filter((y) => y !== x) }) });

  const suggestions = [
    !filters.requireGrowth && { label: "Only firms that are growing right now", add: () => set({ requireGrowth: true }) },
    filters.minOffices == null && { label: "Firms with 10 or more offices", add: () => set({ minOffices: 10 }) },
    filters.minStaff == null && { label: "At least 300 people", add: () => set({ minStaff: 300 }) },
  ].filter(Boolean) as { label: string; add: () => void }[];

  const c = DEFAULT_CRITERIA;
  return (
    <div className="page">
      <section className="card p-6">
        <h2 className="text-[17px]">Tell us who you want to reach</h2>
        <p className="mt-1 text-[13.5px] text-slate-600">Write it the way you would say it to a colleague. In this demo your words narrow down the sample law firms; nothing is saved.</p>
        <form onSubmit={(e) => { e.preventDefault(); apply(); }} className="mt-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder='e.g. "Firms with 15+ offices and a recent growth announcement, no Taft"' className="min-w-0 flex-1 rounded-xl border px-4 py-3 text-[14.5px] shadow-card" aria-label="Describe your ideal customer" />
            <button type="submit" disabled={!text.trim()} className="btn-accent shrink-0 px-6 py-3 text-sm sm:self-stretch">Find my firms</button>
          </div>
          <div className="mt-4">
            <div className="eyebrow mb-2">Try one of these</div>
            <div className="flex flex-wrap gap-2">
              {STARTERS.map((ex) => <button key={ex} type="button" onClick={() => apply(ex)} className="chip">{ex}</button>)}
            </div>
          </div>
        </form>
        {msg && (
          <div className="mt-4 space-y-1 rounded-xl bg-tint/70 p-3 text-[13px]">
            {msg.understood.length > 0 && <p className="text-slate-700"><b className="font-medium text-ink">Got it:</b> {msg.understood.join(", ")}.</p>}
            {msg.ignored.length > 0 && <p className="text-amber-700">Not understood, so left out: {msg.ignored.join("; ")}.</p>}
          </div>
        )}
      </section>

      <div className="section"><MarketSizingCard input={sizing} onChange={(p) => set(p)} notes={sizingNotes} /></div>

      <section className="section grid gap-6 md:grid-cols-2">
        <div className="card p-5">
          <h3 className="text-[14.5px]">Industry</h3>
          <div className="mt-3 flex flex-wrap items-center gap-1.5"><span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-[13px] font-medium text-white">✓ Legal</span><IndustryFitTip label="Legal Services" /></div>
          <h3 className="mt-5 text-[14.5px]">Tools they use <span className="font-normal text-slate-500">(named in public sources)</span></h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {knownTools.map((t) => {
              const on = filters.tools.includes(t);
              return <button key={t} onClick={() => toggleTool(t)} aria-pressed={on} className={`rounded-full border px-3.5 py-1.5 text-[13px] transition ${on ? "border-transparent bg-accent font-medium text-white shadow-card" : "bg-surface text-slate-700 hover:border-accent hover:bg-tint"}`}>{on ? "✓ " : ""}{t.split(" (")[0]}</button>;
            })}
          </div>
        </div>
        <div className="card p-5">
          <h3 className="text-[14.5px]">Suggestions for your audience</h3>
          {suggestions.length ? (
            <ul className="mt-3 space-y-2">
              {suggestions.map((s) => (
                <li key={s.label} className="flex items-center justify-between gap-3 rounded-xl bg-tint/60 px-3.5 py-2.5 text-[13.5px] text-slate-700">
                  <span>{s.label}</span>
                  <button onClick={s.add} className="shrink-0 rounded-full bg-accent px-3 py-1 text-[12.5px] font-medium text-white shadow-card hover:brightness-95">+ Add to Audience</button>
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-[13.5px] text-slate-500">You have used all the suggestions. Nice and specific.</p>}
        </div>
      </section>

      <section className="section">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[16px]">Target Audience Rules</h2>
          <span className="text-[13.5px] text-slate-600"><b className="font-semibold text-ink">{kept.length}</b> of {all.length} firms match</span>
        </div>
        <p className="mt-2 text-[14px] text-slate-700">Law firms based in the United States with {c.min_employees} to {c.max_employees.toLocaleString("en-US")} people, over ${c.min_revenue_usd_m}M in revenue and at least {c.min_locations} offices{chips.length ? ", narrowed by your choices:" : "."}</p>
        {(chips.length > 0 || filters.tools.length > 0) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {chips.map((ch) => <button key={ch.label} onClick={ch.clear} className="pill pill-step !px-3 !py-1" title="Remove this">{ch.label} ×</button>)}
            {hasFilters(filters) && <button onClick={() => { onFilters(EMPTY_FILTERS); setMsg(null); }} className="text-[13px] text-slate-600 underline">Start over</button>}
          </div>
        )}
        {dropped.length > 0 && (
          <div className="mt-4">
            <button onClick={() => setShowDropped((v) => !v)} className="text-[13px] text-slate-600 underline">{showDropped ? "Hide" : "Show"} the {dropped.length} firm{dropped.length === 1 ? "" : "s"} left out</button>
            {showDropped && <ul className="card mt-2 divide-y text-[13px]">{dropped.map((d) => <li key={d.company.id} className="flex justify-between gap-3 px-4 py-2.5"><span className="font-medium text-ink">{d.company.name}</span><span className="text-slate-500">{d.reason}</span></li>)}</ul>}
          </div>
        )}
      </section>

      <details className="card section group">
        <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-[14.5px] font-medium text-ink [&::-webkit-details-marker]:hidden">Fine-Tune Audience Filters<span className="text-xs font-normal text-slate-500">The starting rules for this demo</span></summary>
        <dl className="facts-grid grid grid-cols-[180px_minmax(0,1fr)] gap-x-4 gap-y-2 border-t px-5 py-4 text-[13.5px]">
          <dt className="text-slate-500">Industry</dt><dd>Legal</dd>
          <dt className="text-slate-500">Where</dt><dd>United States</dd>
          <dt className="text-slate-500">Team size</dt><dd>{c.min_employees} to {c.max_employees.toLocaleString("en-US")} people</dd>
          <dt className="text-slate-500">Revenue</dt><dd>Over ${c.min_revenue_usd_m}M</dd>
          <dt className="text-slate-500">Offices</dt><dd>{c.min_locations} or more</dd>
          <dt className="text-slate-500">Marketing team</dt><dd>{c.max_marketing_team_size} people or fewer</dd>
          <dt className="text-slate-500">Tools we look for</dt><dd>{c.legacy_tools_watched.join(", ")}</dd>
        </dl>
      </details>
    </div>
  );
}
