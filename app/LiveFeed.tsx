"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { StageEvent } from "@/lib/stage-log";

type Ev = Pick<StageEvent, "id" | "stage" | "label" | "status" | "detail" | "ms" | "createdAt">;

/**
 * Polls the backend's real stage log for one job while `active` is true (and once more when it ends, so the finished trace stays on screen).
 * `key` is a client-made id the job was started with; a new key starts a fresh trace.
 */
export function useTrace(scope: "icp" | "discover" | "partners", key: string | null, active: boolean, everyMs = 1200) {
  const [events, setEvents] = useState<Ev[]>([]);
  const last = useRef<string | null>(null);
  const keyRef = useRef<string | null>(null);

  const pull = useCallback(async () => {
    const k = keyRef.current;
    if (!k) return;
    try {
      const r = await fetch(`/api/trace?scope=${scope}&key=${encodeURIComponent(k)}${last.current ? `&after=${encodeURIComponent(last.current)}` : ""}`, { cache: "no-store" });
      if (!r.ok || keyRef.current !== k) return;
      const { events: fresh } = (await r.json()) as { events: Ev[] };
      if (fresh.length) { last.current = fresh[fresh.length - 1].createdAt; setEvents((old) => [...old, ...fresh]); }
    } catch { /* a missed poll is harmless: the next one picks the events up */ }
  }, [scope]);

  useEffect(() => {
    if (keyRef.current !== key) { keyRef.current = key; last.current = null; setEvents([]); }
    if (!key) return;
    if (!active) { void pull(); return; } // one last pull so the final "done" rows land
    void pull();
    const t = setInterval(() => void pull(), everyMs);
    return () => clearInterval(t);
  }, [key, active, everyMs, pull]);

  return events;
}

/** One row per stage (the latest event of that stage wins), in the order the stages started. */
export function collapse(events: Ev[]): Ev[] {
  const order: string[] = [];
  const by = new Map<string, Ev>();
  for (const e of events) { if (!by.has(e.stage)) order.push(e.stage); by.set(e.stage, e); }
  return order.map((k) => by.get(k)!);
}

function Icon({ status }: { status: Ev["status"] }) {
  if (status === "running") return <span aria-hidden className="mt-0.5 inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />;
  const cls = status === "done" ? "border-emerald-500 bg-emerald-50 text-emerald-600" : status === "failed" ? "border-rose-400 bg-rose-50 text-rose-600" : "border-slate-300 bg-slate-50 text-slate-400";
  return (
    <span aria-hidden className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] leading-none ${cls}`}>
      {status === "done" ? "✓" : status === "failed" ? "!" : "–"}
    </span>
  );
}

/**
 * The live execution feed. Every row is a stage the backend really started; a spinner shows only on a stage still running,
 * and finished rows keep what actually happened (counts, time taken). `idle` text shows before anything has run.
 */
export default function LiveFeed({ events, active, title = "What is happening now", idle, maxRows = 14 }: { events: Ev[]; active: boolean; title?: string; idle?: string; maxRows?: number }) {
  const rows = collapse(events);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => { if (active && box.current) box.current.scrollTop = box.current.scrollHeight; }, [rows.length, active]);
  if (!rows.length) return idle ? <p className="text-[12.5px] text-slate-500">{idle}</p> : null;
  const shown = all || rows.length <= maxRows ? rows : rows.slice(-maxRows);
  const running = rows.some((r) => r.status === "running");
  return (
    <div className="rounded-2xl border bg-surface p-4 shadow-card" aria-live="polite">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="eyebrow">{title}</span>
        <span className={`pill ${active && running ? "pill-step" : rows.some((r) => r.status === "failed") ? "pill-warn" : "pill-ok"} !py-px`}>{active && running ? "Running" : rows.some((r) => r.status === "failed") ? "Finished with a problem" : "Finished"}</span>
      </div>
      <ul ref={box} className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {shown.map((r) => (
          <li key={r.stage} className="flex gap-2.5 text-[13px]">
            <Icon status={r.status} />
            <span className="min-w-0">
              <span className={r.status === "running" ? "font-medium text-ink" : r.status === "failed" ? "text-rose-700" : "text-slate-700"}>{r.label}</span>
              {r.status !== "running" && (r.detail || r.ms != null) && (
                <span className="block text-[12px] text-slate-500">{r.detail}{r.detail && r.ms != null ? " · " : ""}{r.ms != null ? `${(r.ms / 1000).toFixed(r.ms < 10_000 ? 1 : 0)} s` : ""}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > maxRows && <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-[12px] text-slate-600 underline">{all ? "Show only the latest steps" : `Show all ${rows.length} steps`}</button>}
    </div>
  );
}
