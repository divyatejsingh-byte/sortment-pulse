"use client";
import { useState, type ReactNode } from "react";

function Check() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
  );
}
function Plus() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M8 3v10M3 8h10" /></svg>
  );
}

/**
 * A row of toggle pills. Picked ones are tinted in the step colour with a check; the rest are plain with a plus.
 * `options` is everything that can be picked, `value` is what is picked now.
 */
export function TogglePills({ options, value, onChange, ariaLabel, after }: { options: string[]; value: string[]; onChange: (v: string[]) => void; ariaLabel: string; after?: (option: string) => ReactNode }) {
  const have = new Set(value.map((v) => v.toLowerCase()));
  const toggle = (o: string) => {
    if (have.has(o.toLowerCase())) onChange(value.filter((v) => v.toLowerCase() !== o.toLowerCase()));
    else onChange([...value, o]);
  };
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = have.has(o.toLowerCase());
        const pill = (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            onClick={() => toggle(o)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${on ? "border-accent bg-tint text-accent-text shadow-card" : "border-slate-300 bg-surface text-slate-600 hover:border-accent hover:text-accent-text"}`}
          >
            {on ? <Check /> : <Plus />}
            {o}
          </button>
        );
        // An optional (i) sits beside the pill (not inside the button) so the chip itself stays clean.
        return after ? <span key={o} className="inline-flex items-center gap-1">{pill}{after(o)}</span> : pill;
      })}
    </div>
  );
}

/** A list of short values shown as removable pills. Type and press Enter or comma to add; paste a comma-separated list to add many. */
export default function TagInput({ value, onChange, placeholder = "Type and press Enter", ariaLabel }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; ariaLabel?: string }) {
  const [draft, setDraft] = useState("");

  const add = (raw: string) => {
    const parts = raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const have = new Set(value.map((v) => v.toLowerCase()));
    const next = [...value];
    for (const p of parts) if (!have.has(p.toLowerCase())) { have.add(p.toLowerCase()); next.push(p); }
    onChange(next);
    setDraft("");
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-300 bg-surface px-2 py-1.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-tint">
      {value.map((t, i) => (
        <span key={t + i} className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-tint px-3 py-1 text-xs font-medium text-accent-text">
          {t}
          <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((_, j) => j !== i))} className="text-accent-text/60 hover:text-rose-600">×</button>
        </span>
      ))}
      <input
        value={draft}
        aria-label={ariaLabel}
        placeholder={value.length ? "" : placeholder}
        onChange={(e) => (e.target.value.includes(",") ? add(e.target.value) : setDraft(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); add(draft); }
          else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => add(draft)}
        className="min-w-[8rem] flex-1 border-0 bg-transparent px-1 py-0.5 text-sm shadow-none outline-none focus:shadow-none"
      />
    </div>
  );
}
