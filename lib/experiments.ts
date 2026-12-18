// Learning loop: log what ran and what happened, so the next strategy starts from evidence. Counts are typed in by a person.
import { db } from "./db";

import { knownIndustry, validCounts, type Counts, type ExperimentRow } from "./experiment-stats";

const row = (e: { id: string; industryKey: string; title: string; hypothesis: string; status: string; sent: number; replies: number; calls: number; deals: number; notes: string | null; createdAt: Date }): ExperimentRow => ({ ...e, createdAt: e.createdAt.toISOString() });

export const listExperiments = async () => (await db.experiment.findMany({ orderBy: { createdAt: "desc" }, take: 200 })).map(row);

export async function createExperiment(i: { industryKey: string; title: string; hypothesis: string }): Promise<ExperimentRow | string> {
  if (!knownIndustry(i.industryKey)) return "Pick an industry from the map.";
  if (i.title.length < 3) return "Give the experiment a short name.";
  return row(await db.experiment.create({ data: { industryKey: i.industryKey, title: i.title, hypothesis: i.hypothesis } }));
}

export async function updateExperiment(id: string, p: Partial<Counts> & { status?: string; notes?: string }): Promise<ExperimentRow | string | null> {
  const cur = await db.experiment.findUnique({ where: { id } });
  if (!cur) return null;
  const next: Counts = { sent: p.sent ?? cur.sent, replies: p.replies ?? cur.replies, calls: p.calls ?? cur.calls, deals: p.deals ?? cur.deals };
  const bad = validCounts(next);
  if (bad) return bad;
  const status = p.status === "done" || p.status === "running" ? p.status : cur.status;
  return row(await db.experiment.update({ where: { id }, data: { ...next, status, ...(p.notes !== undefined ? { notes: p.notes.slice(0, 1000) || null } : {}) } }));
}
