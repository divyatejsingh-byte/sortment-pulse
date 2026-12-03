"use client";
import { useState } from "react";
import { PART_META, type RubricPart } from "@/lib/email-rubric";
import { partNumber, type EmailParts, type PartId } from "@/lib/email-parts";
import { InfoTip } from "./Provenance";

const DOT: Record<number, string> = { 1: "bg-orange-600", 2: "bg-indigo-600", 3: "bg-emerald-600", 4: "bg-sky-600" };
const RING: Record<number, string> = { 1: "border-orange-200", 2: "border-indigo-200", 3: "border-emerald-200", 4: "border-sky-200" };

/**
 * The email as four editable cards: 01 Company Hook, 02 Industry Trend, 03 Sortment Value, 04 Meeting Request.
 * Each card can be edited by hand or rewritten on its own ("Rewrite Section"), optionally with a note on what to change.
 * Greeting and sign-off are shown but not rewritten.
 */
export default function EmailSections({ parts, status, locked, busyPart, onEdit, onRewrite }: {
  parts: EmailParts; status: Record<PartId, RubricPart["status"]>; locked: boolean; busyPart: PartId | null;
  onEdit: (id: PartId, text: string) => void; onRewrite: (id: PartId, feedback: string) => void;
}) {
  const [notes, setNotes] = useState<Record<number, string>>({});
  return (
    <div className="space-y-3">
      {parts.greeting && <p className="px-1 text-[14px] text-slate-600">{parts.greeting}</p>}
      {PART_META.map((m) => {
        const id = m.id as PartId;
        const empty = !parts.parts[id].trim();
        const working = busyPart === id;
        return (
          <section key={id} aria-label={`${partNumber(id)} ${m.label}`} className={`rounded-2xl border bg-canvas p-3.5 ${RING[id]}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${DOT[id]}`}>{partNumber(id)}</span>
              <h3 className="text-[14px] font-semibold text-ink">{m.label}</h3>
              <InfoTip label={`What ${m.label} should do`} width="w-72"><b className="block text-ink">{partNumber(id)} · {m.label}</b><span className="mt-1 block">{m.rule}</span></InfoTip>
              {status[id] === "weak" && <span className="pill pill-warn !py-px">Could be stronger</span>}
              {(status[id] === "missing" || empty) && <span className="pill pill-neutral !py-px">Empty</span>}
            </div>
            <textarea
              value={parts.parts[id]}
              onChange={(e) => onEdit(id, e.target.value)}
              disabled={locked || working}
              rows={Math.max(2, Math.min(7, Math.ceil(parts.parts[id].length / 78) + 1))}
              aria-label={`${partNumber(id)} ${m.label}`}
              placeholder={`Write the ${m.label.toLowerCase()} here, or press Rewrite Section.`}
              className="mt-2 w-full rounded-xl border bg-surface px-3.5 py-2.5 text-[14.5px] leading-relaxed disabled:opacity-70"
            />
            {!locked && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input value={notes[id] ?? ""} onChange={(e) => setNotes({ ...notes, [id]: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (!busyPart) onRewrite(id, notes[id] ?? ""); } }} disabled={!!busyPart} maxLength={300} placeholder="Optional: what should change in this part?" aria-label={`What should change in ${m.label}`} className="min-w-0 flex-1 rounded-xl border bg-surface px-3 py-1.5 text-[13px]" />
                <button type="button" onClick={() => onRewrite(id, notes[id] ?? "")} disabled={!!busyPart} className="btn-tint shrink-0 px-3.5 py-1.5 text-[13px]">{working ? "Rewriting this part…" : "Rewrite Section"}</button>
              </div>
            )}
          </section>
        );
      })}
      {parts.signoff && <p className="px-1 text-[14px] text-slate-600">{parts.signoff}</p>}
    </div>
  );
}
