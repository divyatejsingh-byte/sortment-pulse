import { db } from "./db";

/**
 * Live progress trace. The backend writes one row per real stage as a job runs ("running", then "done"/"failed"/"skipped"),
 * and the UI polls /api/trace to show them. Nothing here is simulated: a stage row exists only because that code actually started or finished.
 * Rows are small and pruned after two days. A logging failure must never break the job it describes.
 */
export type StageScope = "icp" | "discover" | "partners";
export type StageStatus = "running" | "done" | "failed" | "skipped";
export interface StageEvent { id: string; scope: string; key: string; stage: string; label: string; status: StageStatus; detail: string | null; ms: number | null; createdAt: string }

const KEEP_MS = 2 * 24 * 3600_000;
let lastPrune = 0;
async function pruneSometimes() {
  const now = Date.now();
  if (now - lastPrune < 3600_000) return;
  lastPrune = now;
  await db.stageLog.deleteMany({ where: { createdAt: { lt: new Date(now - KEEP_MS) } } });
}

const clean = (s: string | null | undefined, max: number) => (s ? s.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, max) : null);
/** A key is a short id (request id, run id or domain); anything else is dropped so a client cannot write odd keys. */
export const validKey = (k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9._:-]{1,80}$/.test(k);

export async function logStage(scope: StageScope, key: string, stage: string, label: string, status: StageStatus, detail?: string | null, ms?: number | null) {
  if (!validKey(key)) return;
  try {
    await db.stageLog.create({ data: { scope, key, stage, label: clean(label, 200) ?? stage, status, detail: clean(detail, 300), ms: ms ?? null } });
    await pruneSometimes();
  } catch (e) {
    console.error("[stage-log] write failed:", (e as Error).message);
  }
}

/** Run one stage: logs "running", runs `fn`, then logs done/failed with the measured time. `fn` may return a short detail sentence. The error is re-thrown. */
export async function stage<T>(scope: StageScope, key: string, id: string, label: string, fn: () => Promise<T>, detailOf?: (r: T) => string | null | undefined): Promise<T> {
  const t0 = Date.now();
  await logStage(scope, key, id, label, "running");
  try {
    const r = await fn();
    await logStage(scope, key, id, label, "done", detailOf?.(r) ?? null, Date.now() - t0);
    return r;
  } catch (e) {
    await logStage(scope, key, id, label, "failed", (e as Error).message, Date.now() - t0);
    throw e;
  }
}

export async function readStages(scope: string, key: string, afterIso?: string | null): Promise<StageEvent[]> {
  if (!validKey(key)) return [];
  const after = afterIso ? new Date(afterIso) : null;
  const rows = await db.stageLog.findMany({
    where: { scope, key, ...(after && !isNaN(after.getTime()) ? { createdAt: { gt: after } } : {}) },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  return rows.map((r) => ({ id: r.id, scope: r.scope, key: r.key, stage: r.stage, label: r.label, status: r.status as StageStatus, detail: r.detail, ms: r.ms, createdAt: r.createdAt.toISOString() }));
}

/** Collapse raw events (running, then done) into one row per stage in the order stages started: the latest status wins. */
export function collapseStages(events: { stage: string; label: string; status: StageStatus; detail: string | null; ms: number | null; createdAt: string; key?: string }[]) {
  const order: string[] = [];
  const by = new Map<string, (typeof events)[number]>();
  for (const e of events) {
    const k = `${e.key ?? ""}|${e.stage}`;
    if (!by.has(k)) order.push(k);
    by.set(k, e);
  }
  return order.map((k) => by.get(k)!);
}
