"use client";

import { useCallback, useEffect, useState } from "react";
import { NICHES } from "../config/industry-map";
import { learnings, MIN_SAMPLE, type ExperimentRow, type IndustryLearning } from "../lib/experiment-stats";

const label = (k: string) => NICHES.find((n) => n.key === k)?.label ?? k;
const pct = (n: number | null) => (n === null ? "n/a" : `${(n * 100).toFixed(1)}%`);

/** Loads the logged experiments and the per-industry totals. Used by the log and by the Attack order rows. */
export function useExperiments() {
  const [rows, setRows] = useState<ExperimentRow[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/experiments");
      if (r.status === 401) { window.location.href = "/login"; return; }
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setRows(j.experiments); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load experiments."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { rows, error, reload: load, learned: Object.fromEntries(learnings(rows ?? []).map((l) => [l.industryKey, l])) as Record<string, IndustryLearning> };
}

const COUNTS = [["sent", "Sent"], ["replies", "Replies"], ["calls", "Calls"], ["deals", "Deals"]] as const;

export default function ExperimentLog({ rows, error, reload }: { rows: ExperimentRow[] | null; error: string; reload: () => Promise<void> }) {
  const [industry, setIndustry] = useState(NICHES[0].key);
  const [title, setTitle] = useState("");
  const [hyp, setHyp] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function call(method: "POST" | "PATCH", body: Record<string, unknown>) {
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/experiments", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (r.status === 401) { window.location.href = "/login"; return false; }
      const j = await r.json();
      if (!r.ok) { setMsg(j.error ?? "Could not save."); return false; }
      await reload(); return true;
    } catch { setMsg("Could not save. Please try again."); return false; } finally { setBusy(false); }
  }
  async function add() { if (await call("POST", { industryKey: industry, title, hypothesis: hyp })) { setTitle(""); setHyp(""); } }
  function setCount(e: ExperimentRow, key: (typeof COUNTS)[number][0], raw: string) {
    const n = Number(raw);
    if (raw.trim() === "" || !Number.isInteger(n)) return;
    void call("PATCH", { id: e.id, [key]: n });
  }
  const sums = learnings(rows ?? []);
  const best = sums.find((s) => s.enough && s.replyRate !== null);

  return (
    <div className="mt-5 rounded-2xl border bg-surface p-5">
      <h4 className="text-sm font-semibold text-ink">What we tried and what worked</h4>
      <p className="mt-1 max-w-3xl text-sm leading-relaxed text-meta">Log each outreach strategy you run and type in the results. Over time this shows which industries and angles earn replies, so each round starts from evidence. Nothing is sent from here, and every message still needs a person&apos;s approval in Step 04.</p>
      {error && <p className="mt-3 text-xs text-amber-700">{error}</p>}

      {sums.length > 0 && (
        <div className="mt-4 overflow-x-auto rounded-xl border">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-meta"><tr>{["Industry", "Experiments", "Sent", "Replies", "Reply rate", "Calls", "Deals"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {sums.map((s) => (
                <tr key={s.industryKey} className="border-t">
                  <td className="px-3 py-1.5 font-medium text-ink">{label(s.industryKey)}</td>
                  <td className="px-3 py-1.5 tabular-nums">{s.experiments}</td><td className="px-3 py-1.5 tabular-nums">{s.sent}</td><td className="px-3 py-1.5 tabular-nums">{s.replies}</td>
                  <td className="px-3 py-1.5 tabular-nums">{pct(s.replyRate)}{!s.enough && <span className="ml-1 text-meta">too early (under {MIN_SAMPLE} sent)</span>}</td>
                  <td className="px-3 py-1.5 tabular-nums">{s.calls}</td><td className="px-3 py-1.5 tabular-nums">{s.deals}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {best && <p className="mt-2 text-xs text-slate-700">Best so far: <b>{label(best.industryKey)}</b> at {pct(best.replyRate)} replies over {best.sent} messages. Treat it as a hint, not proof.</p>}

      <div className="mt-4 space-y-2">
        {rows === null && !error && <p className="text-xs text-meta">Loading…</p>}
        {rows?.length === 0 && <p className="rounded-xl border border-dashed p-3 text-xs text-meta">No experiments yet. Add the first one below, then update its numbers as replies come in.</p>}
        {rows?.map((e) => (
          <div key={e.id} className="rounded-xl border bg-slate-50 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-ink">{e.title}</b><span className="pill pill-neutral">{label(e.industryKey)}</span>
              <button disabled={busy} onClick={() => void call("PATCH", { id: e.id, status: e.status === "done" ? "running" : "done" })} className="ml-auto btn-secondary px-2.5 py-1 text-[11px]">{e.status === "done" ? "Reopen" : "Mark done"}</button>
            </div>
            {e.hypothesis && <p className="mt-1 text-meta">{e.hypothesis}</p>}
            <div className="mt-2 flex flex-wrap gap-3">
              {COUNTS.map(([k, l]) => (
                <label key={k} className="flex items-center gap-1.5">{l}
                  <input type="number" min={0} defaultValue={e[k]} key={`${e.id}${k}${e[k]}`} onBlur={(ev) => { if (Number(ev.target.value) !== e[k]) setCount(e, k, ev.target.value); }} className="w-20 rounded-lg border bg-white px-2 py-1 tabular-nums" />
                </label>
              ))}
              <span className="self-center text-meta">Reply rate {pct(e.sent ? e.replies / e.sent : null)}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-2 rounded-xl border bg-slate-50 p-3 text-xs sm:grid-cols-[1fr_1fr_2fr_auto]">
        <select value={industry} onChange={(e) => setIndustry(e.target.value)} className="rounded-lg border bg-white px-2 py-1.5">{NICHES.map((n) => <option key={n.key} value={n.key}>{n.label}</option>)}</select>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Short name, e.g. Renewal pricing hook" maxLength={120} className="rounded-lg border bg-white px-2 py-1.5" />
        <input value={hyp} onChange={(e) => setHyp(e.target.value)} placeholder="What you expect and why" maxLength={1000} className="rounded-lg border bg-white px-2 py-1.5" />
        <button disabled={busy} onClick={() => void add()} className="btn-accent px-4 py-1.5">Add experiment</button>
      </div>
      {msg && <p className="mt-2 text-xs text-rose-700">{msg}</p>}
    </div>
  );
}
