"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { safeUrl } from "@/lib/safe-url";

/**
 * A small "(i)" button that opens a card on hover, keyboard focus or tap. The card is real content (not a title attribute),
 * so it can hold a few short paragraphs. Escape or moving away closes it.
 */
export function InfoTip({ label, children, align = "left", width = "w-80" }: { label: string; children: ReactNode; align?: "left" | "right"; width?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onDown = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [open]);
  return (
    <span ref={wrap} className="relative inline-flex align-middle" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node)) setOpen(false); }}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border border-slate-300 text-[10.5px] font-semibold italic leading-none text-slate-500 transition hover:border-accent hover:bg-tint hover:text-accent-text focus-visible:border-accent focus-visible:text-accent-text"
      >i</button>
      {open && (
        <span id={id} role="tooltip" className={`absolute top-full z-40 mt-2 ${width} max-w-[min(20rem,85vw)] rounded-2xl border bg-surface p-4 text-left text-[12.5px] font-normal not-italic leading-snug text-slate-700 shadow-lift ${align === "right" ? "right-0" : "left-0"}`}>
          {children}
        </span>
      )}
    </span>
  );
}

export type Provenance = "verified" | "estimate";

/**
 * Says where a fact came from.
 *  verified = read from a page, database or document we can point to (a source name, and a link when there is one)
 *  estimate = worked out by the AI or by our own rubric, not copied from a source
 */
export function SourceBadge({ kind, source, url, note, compact }: { kind: Provenance; source: string; url?: string | null; note?: string; compact?: boolean }) {
  const href = url ? safeUrl(url) : null;
  const verified = kind === "verified";
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      <span className={`pill ${verified ? "pill-ok" : "pill-warn"} !px-2 !py-px !text-[10.5px] whitespace-nowrap`}>
        {compact ? (verified ? "Verified" : "AI estimate") : verified ? "Verified source" : "AI-synthesized estimate"}{compact ? "" : <span className="font-normal"> · {source}</span>}
      </span>
      <InfoTip label={`About this ${verified ? "source" : "estimate"}`} width="w-72" align="left">
        <b className="block text-ink">{verified ? "Verified source" : "AI-synthesized estimate"}</b>
        <span className="mt-1 block">{verified ? `Taken from: ${source}.` : `Inferred by AI or by Sortment's own rubric (${source}), not pulled from a verified page or database.`}</span>
        {note && <span className="mt-1 block text-slate-600">{note}</span>}
        {href && <a href={href} target="_blank" rel="noreferrer" className="mt-1.5 block break-all text-cobalt hover:underline">Open the source</a>}
        {!verified && <span className="mt-1.5 block text-amber-700">Treat as a starting point and check it before you rely on it.</span>}
      </InfoTip>
    </span>
  );
}

/** A SourceBadge driven by a provenance record from lib/provenance.ts. Renders nothing when there is no record. */
export function ProvBadge({ p, compact = true }: { p: import("@/lib/provenance").Prov | null | undefined; compact?: boolean }) {
  return p ? <SourceBadge kind={p.kind} source={p.source} url={p.url} note={p.note} compact={compact} /> : null;
}
