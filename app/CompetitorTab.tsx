"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import OpportunityMap, { SectorStatus } from "./OpportunityMap";
import SectorDialog, { Criteria } from "./SectorDialog";
import MarketNarrative from "./MarketNarrative";
import SectorBottlenecks from "./SectorBottlenecks";
import { SourceBadge } from "./Provenance";
import { CompanyAvatar } from "./Visuals";
import { useDemo } from "./demo-context";
import { SECTORS, sectorDef, servesSector, type SectorId } from "../lib/market-narrative";
import { safeUrl } from "@/lib/safe-url";
import { useEscape } from "./useEscape";

interface Item { title: string; detail: string; evidence_competitors: string[] }
interface Quote { quote: string; source: string; source_url: string; theme: string; added_at?: string; new_in_sync?: boolean }
interface SyncInfo { autoSyncEnabled: boolean; lastFullSyncAt: string | null; intervalDays: number; dueCount: number; nextSyncAt: string | null }
interface CaseStudy { client_name: string; vertical: string; claimed_outcome: string; source_url: string }
interface Competitor {
  id: string; name: string; domain: string; category: string; isSeed: boolean; seedNotes: string | null;
  targetIcpSummary: string | null; pricingModelSummary: string | null;
  caseStudies: CaseStudy[]; strongPoints: string[]; weakPoints: string[]; reviewQuotes: Quote[];
  sortmentWedge: string | null; whitespaceScore: number | null; whitespaceRationale: string | null;
  analysisSource: string; status: string; lastError: string | null; pagesCount: number; reviewCount: number; lastAnalyzedAt: string | null;
  sources: { id: string; url: string; kind: string; themes: string[] }[];
  sectorsServed: string[]; nextSyncAt: string | null; due: boolean;
}
interface Whitespace {
  underservedSegments: Item[]; unmetProductGaps: Item[]; pricingModelGaps: Item[]; recommendedGtmWedges: Item[];
  summary: string | null; source: string; synthesizedAt: string;
}
interface Run { id: string; status: string; total: number; done: number; currentName: string | null; errors: string[] }
interface Data { categories: Record<string, string>; gemini: boolean; competitors: Competitor[]; whitespace: Whitespace | null; run: Run | null; sync: SyncInfo }

/* Sector grouping for the table filter. */
const TRADITIONAL_RE = /(home services|hvac|plumb|electrical|roofing|accounting|cpa|law firm|legal|insurance|financial advis|local services|solo|mid-size)/i;
const GROUPS: Record<string, RegExp> = {
  consumer: /(consumer|ai compan|d2c|e-?commerce|creator|mobile|gaming|fintech)/i,
  traditional: TRADITIONAL_RE,
  enterprise: /(enterprise|fortune|b2b|saas|data-mature|mid-market|tech startups|warehouse-first|healthcare|financial services)/i,
};
const SECTOR_FILTERS: [string, string][] = [["all", "All sectors"], ["consumer", "Consumer tech and AI"], ["traditional", "Traditional services"], ["enterprise", "Enterprise SaaS"]];
const inGroup = (tags: string[], g: string) => g === "all" || tags.some((t) => GROUPS[g]?.test(t));

function until(iso: string | null): string {
  if (!iso) return "–";
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "due now";
  const d = Math.floor(ms / 86_400_000), h = Math.floor((ms % 86_400_000) / 3_600_000);
  return `in ${d ? `${d}d ` : ""}${h}h`;
}

const THEME_LABEL: Record<string, string> = {
  steep_learning_curve: "Steep learning curve", implementation_time: "Long implementation", shelfware: "Unused features / shelfware",
  pricing_overages: "Contract terms and overages", syncing_issues: "Syncing issues", poor_deliverability: "Poor deliverability",
};
const SOURCE_BADGE: Record<string, { label: string; cls: string; title: string }> = {
  starter: { label: "starting guess, unchecked", cls: "pill-warn", title: "Ideas from your brief. Refresh to back them up with real website pages and reviews." },
  mock: { label: "read from website, basic", cls: "pill-brand", title: "Real pages and review comments; the AI writer is off, so the text fields are the earlier profile." },
  gemini: { label: "read from website, AI", cls: "pill-ok", title: "Analysed by AI from their website pages and review comments." },
  pending: { label: "not analysed", cls: "pill-neutral", title: "Added by you; press Refresh." },
};
const ago = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");
const input = "w-full rounded-md border px-2 py-1.5 text-sm";

/** Small coloured pill per competitor type, picked from a fixed friendly palette so the same type always gets the same colour. */
const CATEGORY_PILLS = [
  "border-violet-200 bg-violet-50 text-violet-700",
  "border-sky-200 bg-sky-50 text-sky-700",
  "border-teal-200 bg-teal-50 text-teal-700",
  "border-orange-200 bg-orange-50 text-orange-700",
  "border-emerald-200 bg-emerald-50 text-emerald-700",
  "border-amber-200 bg-amber-50 text-amber-700",
];
const categoryPill = (key: string) => CATEGORY_PILLS[[...key].reduce((a, ch) => a + ch.charCodeAt(0), 0) % CATEGORY_PILLS.length];

function ScoreBar({ score }: { score: number | null }) {
  if (score == null) return <span className="text-xs text-meta">–</span>;
  const bar = score >= 80 ? "bg-emerald-600" : score >= 60 ? "bg-amber-500" : "bg-slate-400";
  return (
    <div className="flex items-center gap-2" title="How poorly this competitor serves lean 1-4 person teams at traditional US service enterprises (higher = more whitespace for Sortment)">
      <div className="h-1.5 w-16 rounded bg-slate-100"><div className={`h-1.5 rounded ${bar}`} style={{ width: `${score}%` }} /></div>
      <span className="text-xs tabular-nums text-ink">{score}</span>
    </div>
  );
}

/** A quiet, collapsed-by-default section. */
function Disclosure({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <details className="card group">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-6 py-4 [&::-webkit-details-marker]:hidden">
        <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-meta transition-transform group-open:rotate-90" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3l5 5-5 5" /></svg>
        <span className="text-sm font-medium text-ink">{title}</span>
        {hint && <span className="text-xs text-meta">{hint}</span>}
      </summary>
      <div className="border-t px-6 py-6">{children}</div>
    </details>
  );
}

const WS_CARDS: { key: keyof Pick<Whitespace, "underservedSegments" | "unmetProductGaps" | "recommendedGtmWedges">; kicker: string }[] = [
  { key: "underservedSegments", kicker: "Underserved segment" },
  { key: "unmetProductGaps", kicker: "Unmet product gap" },
  { key: "recommendedGtmWedges", kicker: "Recommended GTM wedge" },
];

function WhitespaceCard({ kicker, items }: { kicker: string; items: Item[] }) {
  const [open, setOpen] = useState(false);
  const [top, ...rest] = items;
  return (
    <div className="card p-6">
      <div className="flex flex-wrap items-center gap-2"><span className="eyebrow">{kicker}</span><SourceBadge kind="estimate" source="AI summary of the stored rival pages" note="Written by AI from the rival websites and review comments we saved. The rivals named under an item are where the gap was seen; check them before relying on it." compact /></div>
      {top ? (
        <>
          <div className="mt-2 text-sm font-medium leading-snug text-ink">{top.title}</div>
          <p className="mt-1.5 text-sm text-body">{top.detail}</p>
          {top.evidence_competitors.length > 0 && <p className="mt-2 text-xs text-meta">Gap seen in: {top.evidence_competitors.join(", ")}</p>}
          {rest.length > 0 && (
            <>
              <button onClick={() => setOpen(!open)} className="mt-3 text-xs text-accent-text hover:underline">{open ? "Hide" : `Show ${rest.length} more`}</button>
              {open && rest.map((r) => (
                <div key={r.title} className="mt-3 border-t pt-3">
                  <div className="text-sm font-medium text-ink">{r.title}</div>
                  <p className="mt-1 text-sm text-body">{r.detail}</p>
                </div>
              ))}
            </>
          )}
        </>
      ) : <p className="mt-2 text-sm text-meta">No analysed data yet. Re-check the market gaps under "Data and refresh".</p>}
    </div>
  );
}

interface SectorRow { nicheKey: string; status: string; total: number; done: number; companyCount: number; goodFitCount: number }

export default function CompetitorTab({ setToast, onFilterVertical, onOpenSector }: { setToast: (t: { msg: string; err?: boolean }) => void; onFilterVertical?: (label: string, keys: string[]) => void; onOpenSector?: (key: string) => void }) {
  const { demo } = useDemo();
  const [sector, setSector] = useState<SectorId>("legal");

  // Industry searches (on demand): which industries have been searched, and the dialog to start one.
  const [sectorInfo, setSectorInfo] = useState<{ searches: SectorRow[]; baseline: Criteria; serper: boolean; maxPerSearch: number } | null>(null);
  const [findDialog, setFindDialog] = useState<{ key: string; label: string } | null>(null);
  const loadSectors = useCallback(async () => {
    const r = await fetch("/api/sectors", { cache: "no-store" });
    if (r.ok) setSectorInfo(await r.json());
  }, []);
  useEffect(() => { loadSectors(); }, [loadSectors]);
  const sectorMap: Record<string, SectorStatus> = Object.fromEntries((sectorInfo?.searches ?? []).map((s) => [s.nicheKey, s]));

  const [data, setData] = useState<Data | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  useEscape(showAdd || !!openId, () => { setShowAdd(false); setOpenId(null); });
  const [form, setForm] = useState({ name: "", domain: "", category: "smb_email_crm", notes: "", analyze: true });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/competitors", { cache: "no-store" });
      if (r.status === 401) { window.location.href = "/login"; return; } // signed out: go to sign-in instead of drawing an error as if it were data
      if (!r.ok) return; // keep showing the last good data
      setData(await r.json());
    } catch { /* offline for a moment: keep the last good data */ }
  }, []);
  const running = data?.run?.status === "running";
  useEffect(() => {
    load();
    const t = setInterval(load, running ? 2500 : 20000);
    return () => clearInterval(t);
  }, [load, running]);

  // On-load stale check: if Auto-Sync is on and anything is past its 5-day window, start a non-blocking background sync once.
  const staleChecked = useRef(false);
  useEffect(() => {
    if (!data || staleChecked.current) return;
    staleChecked.current = true;
    if (data.sync.autoSyncEnabled && data.sync.dueCount > 0 && data.run?.status !== "running") {
      fetch("/api/competitors/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ due: true, auto: true }) })
        .then(() => load()).catch(() => {});
    }
  }, [data, load]);

  const [sectorFilter, setSectorFilter] = useState("all");
  async function toggleAuto() {
    if (!data) return;
    await fetch("/api/competitors/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ autoSyncEnabled: !data.sync.autoSyncEnabled }) });
    await load();
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const isDueNow = (c: { lastAnalyzedAt: string | null }) => !c.lastAnalyzedAt || Date.now() - new Date(c.lastAnalyzedAt).getTime() >= (data?.sync.intervalDays ?? 5) * 86_400_000;

  /**
   * Analyze competitors ONE AT A TIME, each as its own short background job, then build the market summary. A single job for all ten is cut
   * off by the host's time limit (about 5 minutes), so a long list is walked through here instead. Keep this page open until it finishes.
   */
  async function runSequential(list: { id: string; name: string }[], label: string) {
    if (!list.length) { setToast({ msg: "Nothing to analyze." }); return; }
    setBusy(true);
    let done = 0, failed = 0;
    try {
      for (const [i, c] of list.entries()) {
        setToast({ msg: `${label}: ${i + 1} of ${list.length}, ${c.name}… (keep this page open)` });
        let started = false;
        for (let attempt = 0; attempt < 2 && !started; attempt++) {
          const r = await fetch("/api/competitors/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [c.id] }) });
          if (r.ok) started = true;
          else if (r.status === 409) { for (let t = 0; t < 100; t++) { await sleep(3000); const x = await (await fetch("/api/competitors", { cache: "no-store" })).json(); if (x.run?.status !== "running") break; } }
          else break;
        }
        if (!started) { failed++; continue; }
        for (let t = 0; t < 100; t++) {
          await sleep(3000);
          const x = await (await fetch("/api/competitors", { cache: "no-store" })).json();
          if (x.run?.status !== "running") { if (x.run?.status === "completed") done++; else failed++; break; }
        }
        await load();
      }
      setToast({ msg: "Combining what we learned into the market gaps…" });
      const w = await fetch("/api/competitors/whitespace", { method: "POST" });
      const wd = await w.json().catch(() => ({}));
      setToast({ msg: `Analyzed ${done} of ${list.length}${failed ? ` (${failed} failed, you can refresh those again)` : ""}. ${w.ok ? (wd.skipped ?? "Market gaps updated.") : "Market gaps could not be updated."}`, err: failed > 0 && done === 0 });
    } finally {
      setBusy(false);
      await load();
    }
  }
  function syncDueNow() {
    const due = (data?.competitors ?? []).filter(isDueNow);
    return runSequential(due, "Refreshing");
  }

  async function post(url: string, body?: unknown, okMsg?: string) {
    setBusy(true);
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setToast({ msg: d.error ?? `Failed (${r.status})`, err: true }); return null; }
    if (okMsg) setToast({ msg: okMsg });
    await load();
    return d;
  }
  // Everything not analyzed in the last 5 days; if all are fresh, re-run all of them.
  const runAll = () => {
    const all = data?.competitors ?? [];
    const due = all.filter(isDueNow);
    return runSequential(due.length ? due : all, due.length ? "Analyzing" : "Re-analyzing");
  };
  const rescrape = (id: string) => post("/api/competitors/analyze", { ids: [id] }, "Refresh started");
  async function resynth() {
    const d = await post("/api/competitors/whitespace");
    if (d) setToast({ msg: d.skipped ?? "Market gaps re-checked from the current profiles" });
  }
  async function add() {
    const d = await post("/api/competitors", form, form.analyze ? "Competitor added. We will read their website and analyse it now" : "Competitor added");
    if (d) { setShowAdd(false); setForm({ name: "", domain: "", category: "smb_email_crm", notes: "", analyze: true }); }
  }
  async function remove(id: string) {
    if (!window.confirm("Remove this competitor and everything we collected about it?")) return;
    await fetch(`/api/competitors?id=${id}`, { method: "DELETE" });
    setOpenId(null);
    await load();
  }

  if (!data) return <div className="p-8 text-sm text-meta">Loading competitors…</div>;
  const open = data.competitors.find((c) => c.id === openId) ?? null;
  const ws = data.whitespace;
  const run = data.run;
  const def = sectorDef(sector) ?? SECTORS[0];
  const sectorRivals = data.competitors.filter((c) => c.analysisSource !== "pending" && servesSector(c.sectorsServed, def));
  const narrativeVersion = `${data.sync.lastFullSyncAt ?? ""}|${ws?.synthesizedAt ?? ""}|${data.competitors.length}`;
  const sourceOf = (c: Competitor) => SOURCE_BADGE[c.analysisSource] ?? SOURCE_BADGE.pending;

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="page">
        {run && (running || run.errors.length > 0) && (
          <div className="card mb-8 p-6 text-sm">
            {running ? (
              <>
                <div className="flex justify-between gap-3"><span className="min-w-0 break-words text-ink">Analysing {run.currentName ?? "starting…"}</span><span className="tabular-nums text-meta">{run.done}/{run.total}</span></div>
                <div className="mt-3 h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-accent transition-all" style={{ width: `${(run.done / Math.max(1, run.total)) * 100}%` }} /></div>
              </>
            ) : (
              <><span className="text-ink">The last run finished with {run.errors.length} issue{run.errors.length === 1 ? "" : "s"}</span><ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-meta">{run.errors.map((e) => <li key={e}>{e}</li>)}</ul></>
            )}
          </div>
        )}

        <div>
          <MarketNarrative sector={sector} onSector={setSector} readOnly={demo} version={narrativeVersion} setToast={setToast} />
        </div>

        <SectorBottlenecks sector={sector} label={def.label} quotes={sectorRivals.flatMap((c) => c.reviewQuotes)} />

        {/* The one next step: open a rival. */}
        <section className="section" aria-label="Rivals in this sector">
          <h3 className="text-base font-semibold">Rivals in {def.label}</h3>
          <p className="mt-1 text-sm text-meta">Open one for a quick profile: strengths, customer review quotes, case studies and how we can stand out against it.</p>
          {sectorRivals.length ? (
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {sectorRivals.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setOpenId(c.id)} className="flex h-full w-full items-center gap-4 rounded-2xl border bg-slate-50 p-4 text-left shadow-card transition hover:border-accent hover:bg-surface hover:shadow-lift">
                    <CompanyAvatar name={c.name} domain={c.domain} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{c.name}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className={`pill ${categoryPill(c.category)}`}>{data.categories[c.category] ?? c.category}</span>
                        {c.analysisSource === "starter" && <span className="pill pill-warn" title={sourceOf(c).title}>unchecked</span>}
                      </span>
                      {c.sectorsServed.length > 0 && <span className="mt-1.5 block truncate text-xs text-meta">{c.sectorsServed.slice(0, 3).join(", ")}</span>}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1 text-xs">
                      {c.whitespaceScore != null && <span className="pill pill-step" title="How much room there is for us against this rival">Opening {c.whitespaceScore}</span>}
                      <span className="font-medium text-accent-text">Open</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="card mt-4 p-6 text-sm text-meta">No analysed data yet. No analysed competitor is tagged for {def.label}. Open &ldquo;Data and refresh&rdquo; below and analyse the competitors; we read their sectors from their own websites.</p>
          )}
        </section>

        {/* Everything else, collapsed. */}
        <div className="section space-y-4">
          <Disclosure title="Compare all competitors" hint={`${data.competitors.length} tracked`}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-meta">{data.competitors.filter((c) => inGroup(c.sectorsServed, sectorFilter)).length} of {data.competitors.length} shown. Click a row to open its profile.</span>
              <label className="ml-auto flex items-center gap-2 text-xs text-meta">Sector
                <select value={sectorFilter} onChange={(e) => setSectorFilter(e.target.value)} className="rounded-md border px-2 py-1 text-sm">
                  {SECTOR_FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr><th className="py-2 pr-4">Competitor</th><th className="pr-4">Sectors served</th><th className="pr-4">Type</th><th className="pr-4">Main weakness (from reviews)</th><th className="pr-4">Opening</th><th /></tr>
                </thead>
                <tbody>
                  {data.competitors.filter((c) => inGroup(c.sectorsServed, sectorFilter)).map((c) => {
                    const badge = sourceOf(c);
                    return (
                      <tr key={c.id} onClick={() => setOpenId(c.id)} className="cursor-pointer border-t align-top hover:bg-slate-50">
                        <td className="py-3 pr-4">
                          <div className="flex items-start gap-3">
                            <CompanyAvatar name={c.name} domain={c.domain} size={28} />
                            <div className="min-w-0">
                              <div className="font-medium text-ink">{c.name}</div>
                              <div className="text-xs text-meta">{c.domain}</div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                <span className={`pill ${badge.cls}`} title={badge.title}>{c.status === "scraping" ? "reading website…" : badge.label}</span>
                                {c.due && c.status !== "scraping" && <span className="text-xs text-meta" title="Past the 5-day refresh window">sync due</span>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="max-w-[220px] pr-4 text-xs text-body">{c.sectorsServed.length ? c.sectorsServed.join(", ") : <span className="text-meta">not yet identified</span>}</td>
                        <td className="pr-4 text-xs text-body">{data.categories[c.category] ?? c.category}</td>
                        <td className="max-w-[220px] pr-4 text-xs text-body">{c.weakPoints[0] ?? "–"}</td>
                        <td className="pr-4"><ScoreBar score={c.whitespaceScore} /></td>
                        <td className="text-right"><button onClick={(e) => { e.stopPropagation(); rescrape(c.id); }} disabled={busy || running} className="btn-secondary px-2.5 py-1 text-xs">Refresh</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Disclosure>

          <Disclosure title="Market gaps in detail" hint={ws ? (ws.source === "gemini" ? `AI summary, ${ago(ws.synthesizedAt)}` : ws.source === "starter" ? "starting notes, unchecked" : "not written yet") : undefined}>
            {ws?.summary && ws.source !== "none" && <p className="mb-6 max-w-2xl text-sm text-body">{ws.summary}</p>}
            <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
              {WS_CARDS.map((c) => <WhitespaceCard key={c.key} kicker={c.kicker} items={ws?.[c.key] ?? []} />)}
            </div>
          </Disclosure>

          <Disclosure title="Industry opportunity map" hint="Where Sortment can step in">
            <OpportunityMap competitors={data.competitors} onFilterVertical={onFilterVertical} searches={sectorMap} onFindSector={(key, label) => setFindDialog({ key, label })} onOpenSector={(key) => onOpenSector?.(key)} />
          </Disclosure>

          <Disclosure title="Data and refresh" hint={data.sync.dueCount > 0 ? `${data.sync.dueCount} overdue` : `Last refreshed ${ago(data.sync.lastFullSyncAt)}`}>
            <div className="flex flex-wrap items-center gap-3">
              <span className={`pill ${data.gemini ? "pill-ok" : "pill-warn"}`} title={data.gemini ? "" : "Ask your admin to switch on AI analysis"}>{data.gemini ? "AI analysis on" : "AI analysis off, basic mode"}</span>
              <div className="ml-auto flex flex-wrap gap-2">
                <button onClick={() => setShowAdd(true)} className="btn-secondary px-3 py-1.5 text-sm">Add competitor</button>
                <button onClick={resynth} disabled={busy || running} className="btn-secondary px-3 py-1.5 text-sm">Re-check market gaps</button>
                <button onClick={runAll} disabled={busy || running} className="btn-accent px-4 py-1.5 text-sm">{running ? "Refreshing…" : "Refresh all competitors"}</button>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-6 text-sm">
              <span className="text-ink" title="Competitors not analysed in the last 5 days are refreshed automatically: website, new reviews, then market gaps.">Auto-refresh every {data.sync.intervalDays} days</span>
              <button onClick={toggleAuto} role="switch" aria-checked={data.sync.autoSyncEnabled} className="flex items-center gap-2 text-xs text-body">
                <span className={`relative inline-block h-5 w-9 rounded-full transition-colors ${data.sync.autoSyncEnabled ? "bg-accent" : "bg-slate-300"}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-surface transition-all ${data.sync.autoSyncEnabled ? "left-[18px]" : "left-0.5"}`} />
                </span>
                {data.sync.autoSyncEnabled ? "On" : "Off"}
              </button>
              <span className="text-xs text-meta">Last refreshed {ago(data.sync.lastFullSyncAt)}</span>
              <span className="text-xs text-meta">
                Next refresh{" "}
                {data.sync.dueCount > 0 ? `overdue (${data.sync.dueCount} competitor${data.sync.dueCount === 1 ? "" : "s"})` : data.sync.nextSyncAt ? `${until(data.sync.nextSyncAt)}, ${new Date(data.sync.nextSyncAt).toLocaleDateString()}` : "–"}
              </span>
              <button onClick={syncDueNow} disabled={busy || running || data.sync.dueCount === 0} className="btn-secondary ml-auto px-3 py-1.5 text-sm" title={data.sync.dueCount === 0 ? "Nothing is past the 5-day window" : "Refresh every competitor that is due, even if auto-refresh is off"}>
                {running ? "Syncing…" : `Refresh overdue ones${data.sync.dueCount ? ` (${data.sync.dueCount})` : ""}`}
              </button>
            </div>
          </Disclosure>
        </div>
      </div>

      {/* Battlecard drawer */}
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Competitor details" className="fixed inset-0 z-40 flex justify-end bg-canvas/80 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setOpenId(null)}>
          <aside className="h-full w-full max-w-xl overflow-auto border-l bg-surface">
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b bg-surface px-6 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  <CompanyAvatar name={open.name} domain={open.domain} size={34} />
                  <h3 className="text-lg font-medium">{open.name}</h3>
                  <span className={`pill ${sourceOf(open).cls}`} title={sourceOf(open).title}>{sourceOf(open).label}</span>
                </div>
                <div className="mt-2 text-xs text-meta">
                  <a href={`https://${open.domain}`} target="_blank" rel="noreferrer" className="text-accent-text hover:underline">{open.domain}</a>
                  {" · "}{data.categories[open.category] ?? open.category}
                </div>
                <p className="mt-2 text-xs text-meta">{open.sectorsServed.length ? `Sectors served: ${open.sectorsServed.join(", ")}` : "Sectors served: not yet identified"}</p>
                <p className="mt-1 text-xs text-meta">
                  Last synced {ago(open.lastAnalyzedAt)}. Next sync {open.due ? "due now" : open.nextSyncAt ? `${new Date(open.nextSyncAt).toLocaleDateString()} (${until(open.nextSyncAt)})` : "–"}. {open.pagesCount} pages read, {open.reviewCount} review comments.
                </p>
              </div>
              <button onClick={() => setOpenId(null)} className="text-meta hover:text-ink" aria-label="Close">✕</button>
            </div>

            <div className="space-y-6 p-6 text-sm">
              {open.status === "failed" && open.lastError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">We could not read their website last time: {open.lastError}</div>}
              {open.analysisSource === "starter" && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">This profile is a starting guess from your brief. Press Refresh to back it up with real website pages and review comments.</div>}

              <div className="card p-6">
                <div className="eyebrow">How Sortment can stand out against this rival</div>
                <p className="mt-2 text-sm text-ink">{open.sortmentWedge ?? "–"}</p>
                <div className="mt-3 flex items-center gap-3 text-xs text-meta">Opening for Sortment <ScoreBar score={open.whitespaceScore} /></div>
                {open.whitespaceRationale && <p className="mt-2 text-xs text-meta">{open.whitespaceRationale}</p>}
              </div>

              <div className="grid gap-6 sm:grid-cols-2">
                <div><div className="eyebrow mb-1.5">Who they sell to</div><p className="text-xs text-body">{open.targetIcpSummary ?? "–"}</p></div>
              </div>

              <div className="grid gap-6 sm:grid-cols-2">
                <div className="card p-4"><div className="mb-2 flex flex-wrap items-center gap-2"><span className="eyebrow">Strong points</span><SourceBadge kind="estimate" source="AI summary of their pages" compact /></div>
                  {open.strongPoints.length ? <ul className="list-disc space-y-1.5 pl-4 text-xs text-body">{open.strongPoints.map((p) => <li key={p}>{p}</li>)}</ul> : <p className="text-xs text-meta">No analysed data yet.</p>}</div>
                <div className="card p-4"><div className="mb-2 flex flex-wrap items-center gap-2"><span className="eyebrow">Weak points</span><SourceBadge kind="estimate" source="AI summary of their pages and reviews" compact /></div>
                  {open.weakPoints.length ? <ul className="list-disc space-y-1.5 pl-4 text-xs text-body">{open.weakPoints.map((p) => <li key={p}>{p}</li>)}</ul> : <p className="text-xs text-meta">No analysed data yet.</p>}</div>
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center gap-2"><span className="eyebrow">What customers complain about</span><SourceBadge kind="verified" source="Review and community sites (each quote is linked)" note="Copied word for word from a page we found. Open the link under a quote to check it." compact /></div>
                {open.reviewQuotes.length ? (
                  <div className="space-y-3">{open.reviewQuotes.map((q, i) => (
                    <blockquote key={i} className="rounded-lg bg-slate-50 p-3 text-xs text-body">
                      “{q.quote}”
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-meta">
                        {q.new_in_sync && <span className="pill pill-brand" title={`Found in the latest sync${q.added_at ? ` (${new Date(q.added_at).toLocaleDateString()})` : ""}`}>New</span>}
                        <span>{THEME_LABEL[q.theme] ?? q.theme}</span>
                        <a href={safeUrl(q.source_url) || undefined} target="_blank" rel="noreferrer" className="text-accent-text hover:underline">{q.source}</a>
                      </div>
                    </blockquote>
                  ))}</div>
                ) : <p className="text-xs text-meta">No analysed data yet. Quotes are only ever copied from real review and community comments we find, never invented. Refresh this rival to look for them.</p>}
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center gap-2"><span className="eyebrow">Case studies</span><SourceBadge kind="verified" source="The competitor's own customer pages" note="Listed on their own site. The outcome is their claim, not something we measured." compact /></div>
                {open.caseStudies.length ? (
                  <table className="w-full text-left text-xs"><thead><tr><th className="py-1">Client</th><th>Vertical</th><th>Claimed outcome</th></tr></thead>
                    <tbody>{open.caseStudies.map((c, i) => (
                      <tr key={i} className="border-t align-top"><td className="py-1.5 pr-2 text-ink"><a href={safeUrl(c.source_url) || undefined} target="_blank" rel="noreferrer" className="text-accent-text hover:underline">{c.client_name}</a></td><td className="pr-2">{c.vertical}</td><td>{c.claimed_outcome}</td></tr>
                    ))}</tbody></table>
                ) : <p className="text-xs text-meta">None extracted yet. Case studies are only taken from the competitor&apos;s own customer pages.</p>}
              </div>

              {open.sources.length > 0 && (
                <details className="text-xs">
                  <summary className="eyebrow cursor-pointer">Where we found this ({open.sources.length})</summary>
                  <ul className="mt-3 space-y-1.5">{open.sources.map((s) => (
                    <li key={s.id} className="flex gap-2"><span className="shrink-0 text-meta">{s.kind}</span>{safeUrl(s.url) ? <a href={safeUrl(s.url)} target="_blank" rel="noreferrer" className="break-all text-accent-text hover:underline">{s.url}</a> : <span className="break-all text-slate-500">{s.url}</span>}</li>
                  ))}</ul>
                </details>
              )}

              <div className="flex gap-3 border-t pt-6">
                <button onClick={() => rescrape(open.id)} disabled={busy || running} className="btn-primary px-4 py-1.5 text-sm">Refresh</button>
                {!open.isSeed && <button onClick={() => remove(open.id)} className="btn-secondary px-4 py-1.5 text-sm text-rose-600">Remove</button>}
              </div>
            </div>
          </aside>
        </div>
      )}

      {findDialog && sectorInfo && (
        <SectorDialog mode="start" label={findDialog.label.replace(/ \(.*\)/, "")} nicheKey={findDialog.key} baseline={sectorInfo.baseline} serper={sectorInfo.serper} maxPerSearch={sectorInfo.maxPerSearch}
          onClose={() => setFindDialog(null)} setToast={setToast}
          onDone={() => { const k = findDialog.key; setFindDialog(null); loadSectors(); onOpenSector?.(k); }} />
      )}

      {/* Add competitor */}
      {showAdd && (
        <div role="dialog" aria-modal="true" aria-label="Add a competitor" className="fixed inset-0 z-50 flex items-start justify-center bg-canvas/80 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setShowAdd(false)}>
          <div className="card mt-16 w-full max-w-md p-6">
            <h3 className="mb-4 text-base font-medium">Add competitor</h3>
            <div className="space-y-4">
              <label className="block text-sm">Name *<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={`${input} mt-1`} /></label>
              <label className="block text-sm">Domain *<input value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} placeholder="acme.com" className={`${input} mt-1`} /></label>
              <label className="block text-sm">Category
                <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={`${input} mt-1`}>
                  {Object.entries(data.categories).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
              <label className="block text-sm">Notes <span className="text-xs text-meta">(optional hint, treated as unverified)</span>
                <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} className={`${input} mt-1`} /></label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.analyze} onChange={(e) => setForm({ ...form, analyze: e.target.checked })} /> Read their website and analyse now</label>
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button onClick={() => setShowAdd(false)} className="btn-secondary px-3 py-1.5 text-sm">Cancel</button>
              <button onClick={add} disabled={busy || !form.name.trim() || !form.domain.trim()} className="btn-primary px-4 py-1.5 text-sm">Add</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
