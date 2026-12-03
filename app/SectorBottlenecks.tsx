"use client";
import { SECTOR_BOTTLENECKS, evidenceFor } from "@/lib/sector-bottlenecks";
import type { SectorId } from "@/lib/market-narrative";
import { safeUrl } from "@/lib/safe-url";
import { SourceBadge } from "./Provenance";

interface Quote { theme: string; source: string; source_url: string }

/**
 * Sector-specific bottlenecks for one sector: where a lean team loses time or revenue, why it stays stuck, and where Sortment fits.
 * The write-up is an AI-synthesized hypothesis (badge on every card). Beside each, any stored, linked rival-review quotes that point at the
 * same kind of problem are counted and linked, and carry a "Verified source" badge. No fetch here, so Demo Mode can show it as is.
 */
export default function SectorBottlenecks({ sector, label, quotes }: { sector: SectorId; label: string; quotes: Quote[] }) {
  const data = SECTOR_BOTTLENECKS[sector];
  if (!data) return null;
  return (
    <section className="section" aria-label={`Bottlenecks in ${label}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">Where {label} firms get stuck</h3>
        <SourceBadge kind="estimate" source="AI-synthesized hypotheses" note="These are reasoned from how firms in this sector work. They are ideas to test in conversation, not facts from a source. The review evidence under each one is separate and linked." />
      </div>
      <p className="mt-1 max-w-3xl text-sm text-meta">{data.dataAndCycle} Teams here are usually one to four people, so each problem below is about missing hours and siloed tools, not missing intent.</p>
      <ul className="mt-4 grid gap-4 md:grid-cols-2">
        {data.items.map((b) => {
          const ev = evidenceFor(b, quotes);
          return (
            <li key={b.id} className="card flex flex-col p-5">
              <div className="text-sm font-semibold leading-snug text-ink">{b.title}</div>
              <div className="mt-0.5 text-xs text-meta">Felt by: {b.who}</div>
              <dl className="mt-3 space-y-2 text-[13.5px] leading-relaxed text-body">
                <div><dt className="inline font-medium text-ink">What happens. </dt><dd className="inline">{b.whatHappens}</dd></div>
                <div><dt className="inline font-medium text-ink">Why it stays stuck. </dt><dd className="inline">{b.whyStuck}</dd></div>
                <div><dt className="inline font-medium text-ink">Where Sortment fits. </dt><dd className="inline">{b.sortmentFit}</dd></div>
              </dl>
              <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-3 text-xs">
                <SourceBadge kind="estimate" source="AI-synthesized whitespace hypothesis" compact />
                {ev.count > 0 ? (
                  <>
                    <SourceBadge kind="verified" source="Stored review comments" note="Linked comments from review or community sites about rival tools, tagged with a theme that points at this problem." compact />
                    <span className="text-meta">{ev.count} related comment{ev.count === 1 ? "" : "s"} about rival tools:</span>
                    {ev.sources.map((s) => { const href = safeUrl(s.url); return href ? <a key={s.url} href={href} target="_blank" rel="noreferrer" className="text-accent-text underline">{s.label}</a> : <span key={s.url} className="text-meta">{s.label}</span>; })}
                  </>
                ) : <span className="text-meta">No stored review comment backs this yet.</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
