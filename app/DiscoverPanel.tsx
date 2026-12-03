"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import LiveFeed, { useTrace } from "./LiveFeed";

interface Row {
  domain: string; status: string; attempts: number; error: string | null; retryAt: string | null;
  company: { id: string; name: string; icpScore: number | null; fit: string | null; employees: number | null; revenueUsdM: number | null; hq: string | null; contacts: number; drafted: boolean } | null;
}
interface Tool { tool: string; tried: number; found: number; queued: number; note?: string }
interface Status {
  run: { id: string; status: string; wanted: number; queued: number; skippedKnown: number; note: string | null; tools: Tool[] } | null;
  rows: Row[];
  counts: { total: number; scanned: number; fit: number; notFit: number; failed: number; waiting: number } | null;
  active: boolean;
  credits?: { hunter: { credits: number; limit: number }; serper: { credits: number } };
}

const TOOL_NAME: Record<string, string> = { gemini_search: "1. Suggested by web research", hunter_discover: "Company directory (free top-up)", serper: "2. Checked against your audience" };
const toolText = (t: Tool) => {
  if (!t.tried) return t.note ?? "not used";
  if (t.tool === "gemini_search") return `${t.found} suggested, ${t.queued} new`;
  if (t.tool === "serper") return `${t.tried} checked, ${t.found} matched your audience`;
  return `${t.found} found, ${t.queued} new`;
};

function chip(r: Row) {
  const c = r.company;
  if (r.status === "failed") return { text: "Could not read the website", cls: "bg-rose-50 text-rose-600 border-rose-200" };
  if (c && c.icpScore != null) return c.fit === "shortlisted" ? { text: `Good fit · ${c.icpScore}`, cls: "bg-emerald-50 text-emerald-700 border-emerald-200" } : { text: `Not a fit · ${c.icpScore}`, cls: "bg-slate-100 text-slate-600 border-slate-200" };
  if (r.status === "scraping") return { text: "Reading website…", cls: "bg-tint text-accent-text border-transparent" };
  if (r.status === "queued" && r.attempts > 0) return { text: "Will retry later", cls: "bg-amber-50 text-amber-700 border-amber-200" };
  return { text: "Waiting in line", cls: "bg-slate-100 text-slate-500 border-slate-200" };
}

export default function DiscoverPanel({ onChanged, onOpen, setToast }: { onChanged: () => Promise<void> | void; onOpen: (id: string) => void; setToast: (t: { msg: string; err?: boolean }) => void }) {
  const [st, setSt] = useState<Status | null>(null);
  const [phase, setPhase] = useState<"idle" | "searching" | "scanning">("idle");
  const [trace, setTrace] = useState<string | null>(null);
  const traceRef = useRef<string | null>(null);
  const stop = useRef(false);
  const events = useTrace("discover", trace, phase !== "idle", 1500);
  const newTrace = () => { const k = `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; traceRef.current = k; setTrace(k); return k; };
  useEffect(() => () => { stop.current = true; }, []); // leaving the screen stops the paid search/scan loop

  const refresh = useCallback(async () => {
    const r = await fetch("/api/discover", { cache: "no-store" });
    if (r.ok) { const s = (await r.json()) as Status; setSt(s); return s; }
    return null;
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  // Scan the found websites a couple at a time, so every call finishes quickly (the same step the "Step batch" button takes).
  async function scanLoop(quiet = false) {
    setPhase("scanning");
    stop.current = false;
    try {
      for (let guard = 0; guard < 40 && !stop.current; guard++) {
        const r = await fetch(`/api/cron/daily-batch?chunk=1&wait=1${traceRef.current ? `&trace=${traceRef.current}` : ""}`, { method: "POST" });
        const d = await r.json().catch(() => ({}));
        const s = await refresh();
        await onChanged();
        if (!r.ok) { setToast({ msg: d.error || "Could not finish reading the websites", err: true }); break; }
        if (!s?.active || !d.hasMore) break;
      }
    } finally {
      setPhase("idle");
      const s = await refresh();
      if (!quiet && s?.counts) setToast({ msg: `Read ${s.counts.scanned} of ${s.counts.total} websites. ${s.counts.fit} fit your audience.` });
    }
  }

  /** Scan what is queued, then keep topping up (Gemini proposes again, Serper shortlists) until 10 fit the ICP or the run's cap is reached. */
  async function scanAndTopUp(runId: string) {
    if (!traceRef.current) newTrace();
    await scanLoop(true);
    for (let round = 0; round < 4 && !stop.current; round++) {
      setPhase("searching");
      const r = await fetch("/api/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topUp: runId, trace: traceRef.current, round: round + 1 }) });
      const d = await r.json().catch(() => ({}));
      await refresh();
      if (!r.ok) { setToast({ msg: d.error || "Could not search for more companies", err: true }); break; }
      if (d.done || !d.queued) break;
      await scanLoop(true);
    }
    setPhase("idle");
    const s = await refresh();
    if (s?.counts) setToast({ msg: `${s.counts.fit} of ${s.run?.wanted ?? 10} fit your audience (read ${s.counts.scanned} websites).` });
  }

  async function find() {
    const ok = window.confirm(
      "Find 10 NEW companies that match your audience?\n\n" +
      "We look at companies matching your audience (industry, country, size and offices), then check each one's website to see whether it really fits.\n\n" +
      "If fewer than 10 fit, we search again in new places (a few rounds at most) until we have 10.\n\n" +
      "Companies we already have are skipped, so nothing is done twice. We only look for contact details for the ones that fit.\n\n" +
      "Continue?",
    );
    if (!ok) return;
    const key = newTrace();
    setPhase("searching");
    const r = await fetch("/api/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ count: 10, trace: key }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setPhase("idle"); setToast({ msg: d.error || "The search did not work", err: true }); return; }
    setToast({ msg: d.note });
    await refresh();
    if (d.queued > 0) await scanAndTopUp(d.runId); else setPhase("idle");
  }

  const busy = phase !== "idle";
  const c = st?.counts;
  const pending = !!st?.active && !busy;

  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h3 className="text-xl">Find 10 new companies</h3>
          <p className="mt-1 text-[13.5px] text-slate-600">
            We look at companies matching your audience, then check each one&apos;s website. Companies we already have are skipped, and we only look for contact details for the ones that fit.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pending && st?.run && <button onClick={() => scanAndTopUp(st.run!.id)} className="btn-secondary px-4 py-2 text-sm">Keep going</button>}
          {phase === "scanning" && <button onClick={() => { stop.current = true; }} className="btn-secondary px-4 py-2 text-sm">Stop after this one</button>}
          <button onClick={find} disabled={busy} className="btn-accent px-5 py-2.5 text-sm">
            {busy ? "Working on it…" : "Find 10 new companies"}
          </button>
        </div>
      </div>

      {events.length > 0 && <div className="mt-4"><LiveFeed events={events} active={busy} title="Live progress (each step is real work the server is doing)" maxRows={12} /></div>}

      {st?.run && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
            <span>Companies to check: <b>{st.run.queued}</b></span>
            <span><b>{st.run.skippedKnown}</b> already known, skipped</span>
            {c && <span><b>{c.scanned}</b> websites read</span>}
            {c && <span className="text-emerald-700"><b>{c.fit}</b> of {st.run.wanted} fit your audience</span>}
            {c && c.waiting > 0 && <span><b>{c.waiting}</b> waiting in line</span>}
            {c && c.failed > 0 && <span className="text-rose-600"><b>{c.failed}</b> could not be read</span>}
            {st.credits && <span>Today: <b>{st.credits.hunter.credits}</b> free email searches used, <b>{st.credits.serper.credits}</b> web searches</span>}
          </div>
          {st.run.note && <p className="text-xs text-slate-500">{st.run.note}</p>}
          <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
            {st.run.tools.map((t) => (
              <span key={t.tool} className="rounded-full bg-slate-100 px-2.5 py-0.5" title={t.note ?? ""}>
                {TOOL_NAME[t.tool] ?? t.tool}: {toolText(t)}
              </span>
            ))}
          </div>
          {st.rows.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border">
              <table className="w-full text-left text-sm">
                <thead><tr className="bg-slate-50 text-xs text-slate-500"><th className="px-3 py-2 font-medium">Company</th><th className="pr-3 font-medium">Result</th><th className="pr-3 font-medium">Size</th><th className="pr-3 font-medium">Contacts</th></tr></thead>
                <tbody>
                  {st.rows.map((r) => {
                    const k = chip(r);
                    return (
                      <tr key={r.domain} className="border-t">
                        <td className="px-3 py-2">
                          {r.company ? <button onClick={() => onOpen(r.company!.id)} className="text-left font-medium text-ink hover:underline">{r.company.name}</button> : <span className="font-medium text-ink">{r.domain}</span>}
                          <div className="break-all text-xs text-slate-400">{r.domain}</div>
                        </td>
                        <td className="pr-3"><span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${k.cls}`} title={r.error ?? ""}>{k.text}</span></td>
                        <td className="pr-3 text-xs text-slate-600">{r.company?.employees != null ? `${r.company.employees.toLocaleString("en-US")} staff` : "–"}{r.company?.revenueUsdM != null ? ` · $${Math.round(r.company.revenueUsdM)}M` : ""}</td>
                        <td className="pr-3 text-xs text-slate-600">{r.company ? (r.company.contacts ? `${r.company.contacts}${r.company.drafted ? " · email drafted" : ""}` : r.company.fit === "shortlisted" ? "none found" : "not looked up") : "–"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
