"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SECTORS, ageText, type Narrative, type NarrativePart, type SectorId } from "../lib/market-narrative";
import { safeUrl } from "@/lib/safe-url";
import { SourceBadge } from "./Provenance";

interface Reply { narrative: Narrative; generatedAt: string | null; cached: boolean; stale: boolean; gemini: boolean; cacheError?: string }

/**
 * The four-part, audience-driven market summary for one sector, with friendly pills to switch sector.
 * Everything shown is written from stored data only (see lib/market-narrative.ts). `readOnly` (demo mode) never calls the AI writer:
 * it shows the saved summary if there is one, otherwise the plain summary built from the stored data.
 */
export default function MarketNarrative({ sector, onSector, readOnly, version, setToast }: {
  sector: SectorId; onSector: (s: SectorId) => void; readOnly: boolean; version: string; setToast: (t: { msg: string; err?: boolean }) => void;
}) {
  const [reply, setReply] = useState<Reply | null>(null);
  const [loading, setLoading] = useState(true);
  const [writing, setWriting] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true); setFailed(false);
    try {
      const r = await fetch(`/api/competitors/narrative?sector=${sector}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as Reply;
      if (my === seq.current) setReply(d);
    } catch {
      if (my === seq.current) { setReply(null); setFailed(true); }
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [sector]);
  useEffect(() => { load(); }, [load, version]);

  async function refresh() {
    if (readOnly || writing) return;
    setWriting(true);
    try {
      const r = await fetch("/api/competitors/narrative", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sector }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setToast({ msg: d.error ?? `Could not refresh the summary (${r.status})`, err: true }); return; }
      seq.current++;
      setReply(d as Reply);
      if (d.cacheError) setToast({ msg: d.cacheError, err: true });
    } finally {
      setWriting(false);
    }
  }

  const n = reply?.narrative;
  const status = !reply ? "" : reply.cached
    ? `${n?.mode === "ai" ? "Written by our AI writer" : "Plain summary"} ${ageText(reply.generatedAt)}${reply.stale ? ", before the latest data changes" : ""}`
    : "Plain summary of the saved data, not saved yet";

  return (
    <section aria-label="Market summary">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div role="group" aria-label="Sector" className="flex flex-wrap gap-2">
          {SECTORS.map((s) => (
            <button key={s.id} type="button" onClick={() => onSector(s.id)} aria-pressed={sector === s.id}
              className={`rounded-full border px-4 py-2 text-sm font-medium transition ${sector === s.id ? "border-transparent bg-accent text-white shadow-card" : "border-slate-300 bg-surface text-slate-600 shadow-card hover:border-accent hover:bg-tint hover:text-accent-text"}`}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-meta">
          {status && <span>{status}</span>}
          {!readOnly && (
            <button type="button" onClick={refresh} disabled={writing || loading} className="btn-tint px-4 py-2 text-sm"
              title={reply?.gemini ? "Write the four parts again from the saved data" : "The AI writer is not switched on, so this rebuilds the plain summary and saves it"}>
              {writing ? "Writing…" : "Refresh this summary"}
            </button>
          )}
        </div>
      </div>
      {readOnly && <p className="mt-3 text-xs text-meta">Demo mode: this shows the saved summary, or a plain version built from the saved data. Nothing new is written.</p>}
      {n?.note && <p className="mt-3 text-xs text-meta">{n.note}</p>}

      <div className="mt-6 grid gap-5 lg:grid-cols-2" aria-busy={loading}>
        {loading && !n && <p className="card p-6 text-sm text-meta sm:p-8 lg:col-span-2">Reading the saved data…</p>}
        {failed && <p className="card p-6 text-sm text-meta sm:p-8 lg:col-span-2">The summary could not be loaded. Reload the page, or check that you are signed in.</p>}
        {n?.parts.map((p, i) => <Part key={p.id} index={i + 1} part={p} faded={loading} />)}
      </div>
    </section>
  );
}

/** Friendly card titles and "how to get it" lines. The stored wording is for the engine; this is what a marketer reads. */
const CARD_TITLE: Record<string, string> = { sector: "Your market", rivals: "Who else sells here", weaknesses: "Where they fall short", whitespace: "Your opening" };
const HOW_TO: Record<string, string> = {
  sector: "Add this industry to your target audience in step 01; this summary is written from it.",
  rivals: "Open \"Data and refresh\" below, then analyse the competitors. We read each rival's sectors from its own website.",
  weaknesses: "Open \"Data and refresh\" below, then analyse the competitors. We only use review and community comments we actually find.",
  whitespace: "Open \"Data and refresh\" below, then re-check the market gaps once the competitors are analysed.",
};

function External() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M9 3h4v4M13 3L7.5 8.5M12 9.5V12a1 1 0 01-1 1H4a1 1 0 01-1-1V5a1 1 0 011-1h2.5" /></svg>
  );
}

function Part({ index, part, faded }: { index: number; part: NarrativePart; faded: boolean }) {
  return (
    <article className={`card flex flex-col p-6 transition-opacity sm:p-7 ${faded ? "opacity-60" : ""}`}>
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-white" aria-hidden>{index}</span>
        <h3 className="text-base font-semibold"><span className="sr-only">{index}. </span>{CARD_TITLE[part.id] ?? part.title}</h3>
        {!part.empty && (part.id === "weaknesses" && part.basedOn.some((b) => b.url)
          ? <SourceBadge kind="verified" source="Linked review and community comments" note="The weaknesses named here come from stored comments; each one is linked under Based on." compact />
          : <SourceBadge kind="estimate" source={part.id === "rivals" ? "Rival sectors read from their sites, summarised by AI" : "Written from your saved ICP and rival data"} note="This is a summary, not a quote. The Based on list shows what it was written from." compact />)}
      </div>

      {part.empty ? (
        <div className="mt-4 space-y-2 rounded-xl bg-slate-50 p-4 text-[14.5px]">
          <p className="text-meta">{part.sentences[0]}</p>
          <p className="text-xs text-meta">How to get it: {HOW_TO[part.id] ?? part.howTo}</p>
        </div>
      ) : (
        <>
          <div className="mt-4 space-y-2 text-[14.5px] leading-relaxed text-body">
            {part.sentences.map((s, i) => <p key={i}>{s}</p>)}
          </div>
          {part.wedge && (
            <div className="mt-4 rounded-xl bg-tint p-4">
              <div className="text-xs font-semibold text-accent-text">Where we can stand out</div>
              <p className="mt-1 text-[14.5px] font-medium text-ink">{part.wedge}</p>
            </div>
          )}
          {part.basedOn.length > 0 && (
            <div className="mt-5 border-t pt-4">
              <div className="text-xs font-semibold text-slate-500">Based on</div>
              <ul className="mt-2 space-y-1.5 text-xs">
                {part.basedOn.map((b, i) => (
                  <li key={i}>
                    {b.url
                      ? <a href={safeUrl(b.url) || undefined} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1.5 text-accent-text hover:underline"><span className="mt-0.5"><External /></span><span className="min-w-0 break-words">{b.label}</span></a>
                      : <span className="inline-flex items-start gap-1.5 text-meta"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" aria-hidden />{b.label}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </article>
  );
}
