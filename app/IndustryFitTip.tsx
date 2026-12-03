"use client";
import { industryFit, type FitParts } from "@/lib/industry-fit";
import { InfoTip } from "./Provenance";

/**
 * The (i) beside an industry chip. Hover or focus it to read why the industry suits Sortment:
 * the client data cycle, the lean-team bottleneck, and governance fit. Collapsed by default so chips stay clean.
 */
export default function IndustryFitTip({ label, ai, align }: { label: string; ai?: FitParts | null; align?: "left" | "right" }) {
  const f = industryFit(label, ai);
  const rows: [string, string, string][] = [
    ["1", "Client data and the repeat cycle", f.data],
    ["2", "Team and tools bottleneck", f.team],
    ["3", "Governance fit", f.governance],
  ];
  return (
    <InfoTip label={`Why ${label} fits Sortment`} align={align} width="w-96">
      <b className="block text-[13px] text-ink">Why {label} fits Sortment</b>
      <ol className="mt-2 space-y-2">
        {rows.map(([n, h, t]) => (
          <li key={n} className="flex gap-2">
            <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-tint text-[10px] font-semibold text-accent-text">{n}</span>
            <span><b className="font-medium text-ink">{h}.</b> {t}</span>
          </li>
        ))}
      </ol>
      <div className="mt-2.5 border-t pt-2">
        <span className="pill pill-warn !px-2 !py-px !text-[10.5px]">AI-synthesized estimate</span>
        <span className="ml-1.5 text-[11.5px] text-slate-500">
          {f.basis === "curated" ? "Sortment's own fit rubric, not a published statistic." : f.basis === "ai" ? "Written by Gemini for this suggestion." : "A general rule: we have no specific view of this industry yet."}
        </span>
      </div>
    </InfoTip>
  );
}
