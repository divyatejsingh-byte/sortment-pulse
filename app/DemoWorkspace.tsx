"use client";

import { useEffect, useMemo, useState } from "react";
import { applyDemoIcp, EMPTY_FILTERS, type DemoFilters } from "@/lib/demo-icp";
import { buildDemoCompanies } from "@/lib/demo-legal";
import type { Company } from "@/lib/ui-types";
import { DEFAULT_CRITERIA } from "../config/icp-rules";
import { DemoContext } from "./demo-context";
import DemoIcpStep from "./DemoIcpStep";
import DemoMarketStep from "./DemoMarketStep";
import DemoPartnersStep from "./DemoPartnersStep";
import EventsTab from "./EventsTab";
import Frame from "./Frame";
import { IcpContext, type IcpView } from "./icp-context";
import OutreachStep from "./OutreachStep";
import Overview from "./Overview";
import PipelineStep from "./PipelineStep";
import type { StepId } from "./steps";
import type { Mode } from "./TopBar";

const DEMO_ICP: IcpView = { criteria: DEFAULT_CRITERIA, industries: [{ key: "legal", label: "Legal" }], scoringCriteria: 8, threshold: 70 };
const OFFLINE = async () => ({ ok: false, data: { error: "Demo Mode is offline: nothing is sent to a server." } });
const NOOP = async () => {};

/**
 * Demo Mode: a self-contained legal-sector walkthrough.
 * Data comes ONLY from static files held in the app (lib/demo/*.json via lib/demo-legal.ts and friends). This component and the steps it renders make
 * no database or API calls: every edit, approval and filter is local React state that disappears when the tab is closed.
 */
export default function DemoWorkspace({ step, setStep, onMode, me, onSignOut }: { step: StepId; setStep: (s: StepId) => void; onMode: (m: Mode) => void; me: string | null; onSignOut: () => void }) {
  const all = useMemo(() => buildDemoCompanies(), []);
  const [filters, setFilters] = useState<DemoFilters>(EMPTY_FILTERS);
  const [queuedIds, setQueuedIds] = useState<Set<string>>(new Set()); // Step 03 shortlist: browser memory only, never saved
  const companies = useMemo<Company[]>(() => applyDemoIcp(all, filters).kept.map((c) => ({ ...c, outreachQueued: queuedIds.has(c.id) })), [all, filters, queuedIds]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);
  const [focus, setFocus] = useState<{ kind: "event" | "partner"; name: string } | null>(null);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 7000); return () => clearTimeout(id); }, [toast]);

  const toOutreach = (c: Company) => { setSelectedId(c.id); setStep("outreach"); };
  const toEvents = (c: Company) => { setFocus({ kind: "event", name: c.name }); setStep("events"); };
  const toPartners = (c: Company) => { setFocus({ kind: "partner", name: c.name }); setStep("partners"); };

  return (
    <DemoContext.Provider value={{ demo: true }}>
      <IcpContext.Provider value={DEMO_ICP}>
        <Frame mode="demo" onMode={onMode} status={null} me={me} onSignOut={onSignOut} step={step} onStep={setStep} toast={toast} onDismissToast={() => setToast(null)}>
          {focus && focus.kind === "event" && step === "events" && (
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-6 pt-5 text-[13px] sm:px-8">
              <span className="text-slate-600">Inviting <b className="font-medium text-ink">{focus.name}</b> to an event: pick one below.</span>
              <button onClick={() => setFocus(null)} className="text-slate-500 underline">Clear</button>
            </div>
          )}
          {step === "overview" && <Overview companies={companies} demo onStep={setStep} />}
          {step === "icp" && <DemoIcpStep all={all} filters={filters} onFilters={setFilters} />}
          {step === "market" && <DemoMarketStep companies={companies} allFirms={all} filters={filters} />}
          {step === "pipeline" && (
            <PipelineStep companies={companies} demo busy={null} actions={{ runPipeline: NOOP, addToQueue: NOOP, runBatch: NOOP, stepBatch: NOOP, add: NOOP }}
              onDraft={toOutreach} onEvent={toEvents} onPartner={toPartners} onMark={async () => true} onChanged={NOOP} setToast={setToast} onOpenSettings={() => setStep("icp")}
              onShortlist={(ids, on) => setQueuedIds((s) => { const n = new Set(s); for (const id of ids) { if (on) n.add(id); else n.delete(id); } return n; })} onGoOutreach={() => setStep("outreach")} />
          )}
          {step === "outreach" && (
            <OutreachStep companies={companies} selectedId={selectedId} onSelect={setSelectedId} demo post={OFFLINE} call={OFFLINE} reload={NOOP} setToast={setToast} competitorNames={[]} onGoPipeline={() => setStep("pipeline")} />
          )}
          {step === "events" && <EventsTab setToast={setToast} onQueued={NOOP} />}
          {step === "partners" && <DemoPartnersStep focusName={focus?.kind === "partner" ? focus.name : null} onToast={setToast} />}
        </Frame>
      </IcpContext.Provider>
    </DemoContext.Provider>
  );
}
