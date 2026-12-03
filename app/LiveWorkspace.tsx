"use client";

import { useCallback, useEffect, useState } from "react";
import type { Company } from "@/lib/ui-types";
import AddCompanyModal from "./AddCompanyModal";
import CompetitorTab from "./CompetitorTab";
import ConfigTab from "./ConfigTab";
import { DemoContext } from "./demo-context";
import EventsTab from "./EventsTab";
import Frame from "./Frame";
import { DEFAULT_VIEW, IcpContext, type IcpView } from "./icp-context";
import OutreachStep from "./OutreachStep";
import Overview from "./Overview";
import PartnersTab from "./PartnersTab";
import PipelineStep from "./PipelineStep";
import SectorPage from "./SectorPage";
import type { StepId } from "./steps";
import type { OnMark, MarkAction } from "./StageControls";
import type { ApiStatus, Mode } from "./TopBar";

/** A company picked in the pipeline to invite to an event or introduce to a partner. */
interface Focus { kind: "event" | "partner"; company: Company }

/**
 * The Live Workspace: the real database, real scraped companies, events, competitors and drafts.
 * Nothing from the demo dataset is imported or rendered here (DemoContext is always false).
 */
export default function LiveWorkspace({ step, setStep, onMode, me, onSignOut }: { step: StepId; setStep: (s: StepId) => void; onMode: (m: Mode) => void; me: string | null; onSignOut: () => void }) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [status, setStatus] = useState<ApiStatus | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [competitorNames, setCompetitorNames] = useState<string[]>([]);
  const [sectorKey, setSectorKey] = useState<string | null>(null);
  const [sectorMeta, setSectorMeta] = useState<{ baseline: { min_revenue_usd_m: number; min_employees: number; country: string }; serper: boolean; maxPerSearch: number } | null>(null);
  const [icp, setIcp] = useState<IcpView>(DEFAULT_VIEW);

  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 7000); return () => clearTimeout(id); }, [toast]);

  const loadIcp = useCallback(async () => {
    try {
      const r = await fetch("/api/icp-config", { cache: "no-store" });
      if (!r.ok) return;
      const { config } = await r.json();
      setIcp({ criteria: config.criteria, scoringCriteria: (config.qualification_metrics as unknown[]).length, threshold: config.pass_threshold, industries: (config.target_verticals as { key: string; label: string; industry_context_prompt?: string }[]).filter((v) => v.key !== "other").map((v) => ({ key: v.key, label: v.label, blurb: (v.industry_context_prompt ?? "").split(/(?<=[.!?])\s/)[0] ?? "" })) });
    } catch { /* keep the previous values */ }
  }, []);
  const load = useCallback(async () => {
    const r = await fetch("/api/companies", { cache: "no-store" });
    if (r.status === 401) { window.location.href = "/login"; return; }
    if (r.ok) setCompanies((await r.json()).companies);
  }, []);
  useEffect(() => {
    loadIcp();
    load().catch(() => {});
    fetch("/api/status").then((r) => (r.status === 401 ? null : r.json())).then((j) => j && setStatus(j)).catch(() => {});
    fetch("/api/competitors", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.competitors && setCompetitorNames((j.competitors as { name: string }[]).map((c) => c.name))).catch(() => {});
    const t = setInterval(() => { if (document.visibilityState === "visible") load().catch(() => {}); }, 10000);
    return () => clearInterval(t);
  }, [loadIcp, load]);

  async function call(label: string, url: string, init?: RequestInit): Promise<{ ok: boolean; data: any }> {
    setBusy(label);
    try {
      const r = await fetch(url, init);
      const data = await r.json().catch(() => ({}));
      if (!r.ok) setToast({ msg: data.error || `Failed (${r.status})`, err: true });
      return { ok: r.ok, data };
    } catch (e) { setToast({ msg: (e as Error).message, err: true }); return { ok: false, data: {} }; } finally { setBusy(null); }
  }
  const post = (label: string, url: string, payload: unknown) => call(label, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });

  const actions = {
    runPipeline: async () => { const r = await post("pipeline", "/api/pipeline", {}); if (r.ok) { setToast({ msg: `Pipeline finished (${(r.data.results as { log: string[] }[]).flatMap((x) => x.log).length} steps)` }); await load(); } },
    addToQueue: async () => {
      const txt = window.prompt("Domains to queue (comma, space or newline separated). Duplicates and already-processed domains are skipped:");
      if (!txt) return;
      const r = await post("enqueue", "/api/queue", { domains: txt });
      if (r.ok) { setToast({ msg: `Queued ${r.data.added.length}; skipped ${r.data.skipped.length}` }); await load(); }
    },
    runBatch: async () => { const r = await call("batch", "/api/cron/daily-batch?full=1", { method: "POST" }); if (r.ok) { setToast({ msg: `Batch run: ${r.data.job.processed} processed, ${r.data.job.failed} failed, ${r.data.queued} still queued` }); await load(); } },
    stepBatch: async () => { const r = await call("step", "/api/cron/daily-batch?chunk=1&wait=1", { method: "POST" }); if (r.ok) { setToast({ msg: `Step done: ${r.data.job.processed} processed so far today, ${r.data.queued} still waiting${r.data.hasMore ? ". Press again for the next ones." : "."}` }); await load(); } },
    seed: status?.strict ? undefined : async () => { const r = await post("seed", "/api/seed", {}); if (r.ok) { setToast({ msg: `Seeded ${r.data.seeded} sample companies` }); await load(); } },
    add: () => setShowAdd(true),
  };
  const onMark: OnMark = async (companyId, action: MarkAction, payload) => {
    const r = await post("stage", "/api/leads/stage", { companyId, action, ...payload });
    if (r.ok) { setToast({ msg: action === "contacted" ? "Marked as contacted." : action === "converted" ? "Marked as converted." : "Conversion undone." }); await load(); }
    return r.ok;
  };

  const shortlist = async (ids: string[], queued: boolean) => {
    const r = await post("shortlist", "/api/companies/shortlist", { ids, queued });
    if (r.ok) { setToast({ msg: queued ? `${r.data.updated} shortlisted for Direct Outreach (Step 04).` : `${r.data.updated} removed from the shortlist.` }); await load(); }
  };
  const toOutreach = (c: Company) => { setSelectedId(c.id); setStep("outreach"); };
  const toEvents = (c: Company) => { setFocus({ kind: "event", company: c }); setStep("events"); };
  const toPartners = (c: Company) => { setFocus({ kind: "partner", company: c }); setStep("partners"); };

  return (
    <DemoContext.Provider value={{ demo: false }}>
      <IcpContext.Provider value={icp}>
        <Frame mode="live" onMode={onMode} status={status} me={me} onSignOut={onSignOut} step={step} onStep={setStep} toast={toast} onDismissToast={() => setToast(null)}>
          {focus && (step === "events" || step === "partners") && focus.kind === (step === "events" ? "event" : "partner") && (
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-6 pt-5 text-[13px] sm:px-8">
              <span className="text-slate-600">{focus.kind === "event" ? "Inviting" : "Introducing"} <b className="font-medium text-ink">{focus.company.name}</b> {focus.kind === "event" ? "to an event: pick one below." : "to a partner: pick one below."}</span>
              <button onClick={() => setFocus(null)} className="text-slate-500 underline">Clear</button>
            </div>
          )}

          {step === "overview" && <Overview companies={companies} demo={false} onStep={setStep} />}
          {step === "icp" && <ConfigTab onRequalified={load} onSaved={loadIcp} setToast={setToast} />}
          {step === "market" && (sectorKey && sectorMeta ? (
            <SectorPage nicheKey={sectorKey} baseline={sectorMeta.baseline} serper={sectorMeta.serper} maxPerSearch={sectorMeta.maxPerSearch} onBack={() => setSectorKey(null)} onChanged={load} setToast={setToast}
              onOpenCompany={(id) => { setSelectedId(id); setStep("outreach"); }} />
          ) : (
            <CompetitorTab setToast={setToast}
              onOpenSector={async (key) => {
                try {
                  if (!sectorMeta) { const r = await fetch("/api/sectors"); if (!r.ok) throw new Error("not ok"); const d = await r.json(); setSectorMeta({ baseline: d.baseline, serper: d.serper, maxPerSearch: d.maxPerSearch }); }
                  setSectorKey(key);
                } catch { setToast({ msg: "Could not open that industry just now. Please try again.", err: true }); }
              }}
              onFilterVertical={() => setStep("pipeline")} />
          ))}
          {step === "pipeline" && <PipelineStep companies={companies} demo={false} busy={busy} actions={actions} onDraft={toOutreach} onEvent={toEvents} onPartner={toPartners} onMark={onMark} onChanged={load} setToast={setToast} onOpenSettings={() => setStep("icp")} onShortlist={shortlist} onGoOutreach={() => setStep("outreach")} />}
          {step === "outreach" && <OutreachStep companies={companies} selectedId={selectedId} onSelect={setSelectedId} demo={false} post={post} call={call} reload={load} setToast={setToast} competitorNames={competitorNames} onGoPipeline={() => setStep("pipeline")} />}
          {step === "events" && <EventsTab setToast={setToast} onQueued={load} />}
          {step === "partners" && <PartnersTab setToast={setToast} />}
        </Frame>
        {showAdd && (
          <AddCompanyModal
            onClose={() => setShowAdd(false)}
            onDone={async (msg, id) => { setShowAdd(false); setToast({ msg }); await load(); if (id) { setSelectedId(id); setStep("outreach"); } }}
          />
        )}
      </IcpContext.Provider>
    </DemoContext.Provider>
  );
}
