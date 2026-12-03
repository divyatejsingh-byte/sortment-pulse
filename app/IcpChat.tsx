"use client";

import { useState } from "react";
import IndustryFitTip from "./IndustryFitTip";
import LiveFeed, { useTrace } from "./LiveFeed";
import type { IcpCriteria } from "../config/icp-rules";
import type { AssistResult, ChatTurn, ProposedChange } from "../lib/icp-assist";

const EXAMPLE = "Mid-sized US law firms with 3+ offices and a small marketing team, no AmLaw 50";
const STARTERS = [
  "US mid-market law firms with 50+ staff",
  "Multi-office CPA firms using cloud tools",
  "Tax firms with a small marketing team",
  "Compliance and filing services in 10+ states",
];

function Plus() {
  return <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M8 3v10M3 8h10" /></svg>;
}
function Arrow() {
  return <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-accent-text" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8h10M9 4l4 4-4 4" /></svg>;
}

/**
 * Conversational audience builder. Sends the user's words to /api/icp-config/assist and shows what the assistant understood as a small
 * before/after card. Nothing is saved here: "Add these rules" hands the changes to the form, and the page's Save button does the rest.
 */
export default function IcpChat({
  criteria,
  industries,
  onApply,
  onAddSector,
  onAddKeyword,
}: {
  criteria: IcpCriteria;
  industries: string[];
  onApply: (changes: ProposedChange[]) => void;
  onAddSector: (label: string) => void;
  onAddKeyword: (keyword: string) => void;
}) {
  const [text, setText] = useState("");
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [result, setResult] = useState<AssistResult | null>(null);
  const [asked, setAsked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [used, setUsed] = useState<Set<string>>(new Set());
  const [trace, setTrace] = useState<string | null>(null); // id of the request in flight (or the last one): its real stages are polled from the backend
  const events = useTrace("icp", trace, busy);

  async function send(override?: string) {
    const message = (override ?? text).trim();
    if (!message || busy) return;
    const traceId = `icp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    setTrace(traceId);
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/icp-config/assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, history, current: { criteria, industries }, trace: traceId }),
      });
      const data = await r.json();
      if (!r.ok) { setError(data.error || "Something went wrong. Try again."); return; }
      setResult(data as AssistResult);
      setAsked(message);
      setUsed(new Set());
      setHistory((h) => [...h, { role: "user" as const, text: message }, { role: "assistant" as const, text: (data as AssistResult).reply }].slice(-8));
      setText("");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const apply = () => {
    if (!result) return;
    onApply(result.changes);
    setResult(null);
  };
  const dismiss = () => setResult(null);
  const suggestions = result?.suggestions;
  const chips = [
    ...(suggestions?.sectors ?? []).map((label) => ({ id: `s:${label}`, label, kind: "Industry" as const })),
    ...(suggestions?.keywords ?? []).map((label) => ({ id: `k:${label}`, label, kind: "Keyword" as const })),
  ].filter((c) => !used.has(c.id));

  return (
    <div className="card p-6 sm:p-7">
      <label htmlFor="icp-chat-input" className="block text-lg font-semibold text-ink">Tell us who you want to reach</label>
      <p className="mt-1 text-sm text-slate-600">Write it the way you would say it to a colleague. We will turn it into audience rules you can check.</p>
      <textarea
        id="icp-chat-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
        rows={3}
        maxLength={1200}
        placeholder={EXAMPLE}
        className="mt-4 w-full rounded-2xl border px-4 py-3 text-[15px] shadow-card"
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => send()} disabled={busy || !text.trim()} className="btn-accent px-5 py-2 text-sm">{busy ? "Working on it…" : result || history.length ? "Send" : "Suggest audience rules"}</button>
        <span className="text-xs text-slate-500">Nothing is saved until you press &ldquo;Save my audience rules&rdquo; below.</span>
      </div>

      <div className="mt-5">
        <p className="text-xs font-medium text-slate-500">Not sure where to start? Try one of these</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {STARTERS.map((s) => (
            <button key={s} type="button" className="chip" disabled={busy} onClick={() => { setText(s); send(s); }}>
              <Plus />{s}
            </button>
          ))}
        </div>
      </div>

      {trace && (busy || events.length > 0) && <div className="mt-5"><LiveFeed events={events} active={busy} title="What we are doing for your request" /></div>}

      {error && <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      {result && (
        <div className="mt-6 space-y-5 border-t pt-6" aria-live="polite">
          {asked && <p className="text-xs text-slate-500">You wrote: {asked}</p>}
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-tint text-accent-text">
              <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 4.5a2 2 0 012-2h7a2 2 0 012 2v4.5a2 2 0 01-2 2H7l-3 2.5V11a2 2 0 01-1.5-2z" /></svg>
            </span>
            <div className="min-w-0 rounded-2xl bg-tint px-4 py-3 text-[15px] text-ink">{result.reply}</div>
          </div>
          {result.notice && <p className="text-sm text-slate-600"><span className="pill pill-warn mr-2">Basic mode</span>{result.notice}</p>}

          {result.changes.length > 0 ? (
            <div className="rounded-2xl border border-accent/30 bg-surface p-5 shadow-card">
              <p className="text-sm font-semibold text-ink">Here is what would change</p>
              <ul className="mt-3 space-y-3">
                {result.changes.map((c) => (
                  <li key={c.field} className="grid gap-2 text-sm sm:grid-cols-[190px_1fr] sm:gap-4">
                    <span className="font-medium text-ink">{c.label}</span>
                    {c.mode === "add" ? (
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-slate-500">Adding</span>
                        {(c.add ?? []).map((a) => <span key={a} className="pill pill-step">{a}</span>)}
                      </span>
                    ) : (
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-600">{c.before}</span>
                        <Arrow /><span className="sr-only">changes to</span>
                        <span className="rounded-lg bg-tint px-2.5 py-1 font-medium text-accent-text">{c.after}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <div className="mt-5 flex flex-wrap gap-2">
                <button type="button" onClick={apply} className="btn-accent px-5 py-2 text-sm">Add these rules</button>
                <button type="button" onClick={dismiss} className="btn-secondary px-5 py-2 text-sm">Not now</button>
              </div>
            </div>
          ) : (
            <div><button type="button" onClick={dismiss} className="btn-secondary px-5 py-2 text-sm">Not now</button></div>
          )}

          {result.warnings.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
              {result.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}

          {chips.length > 0 && (
            <div>
              <p className="text-sm font-semibold text-ink">Ideas worth adding</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {chips.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-3 rounded-2xl border bg-surface p-4 shadow-card">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-ink"><span className="truncate">{c.label}</span>{c.kind === "Industry" && <IndustryFitTip label={c.label} ai={result?.rationales?.[c.label]} />}</div>
                      <div className="text-xs text-slate-500">{c.kind === "Industry" ? "An industry to reach" : "A word to search for"}</div>
                    </div>
                    <button
                      type="button"
                      title={c.kind === "Industry" ? "Add this industry to your audience" : "Add this search word to your audience"}
                      onClick={() => { (c.kind === "Industry" ? onAddSector : onAddKeyword)(c.label); setUsed((u) => new Set(u).add(c.id)); }}
                      className="btn-tint inline-flex shrink-0 items-center gap-1 px-3 py-1.5 text-xs"
                    >
                      <Plus />Add to Audience
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
