import { NICHES } from "../config/industry-map";
// Pure helpers for the experiment log (no database import, so the client can use them too).
export interface ExperimentRow { id: string; industryKey: string; title: string; hypothesis: string; status: string; sent: number; replies: number; calls: number; deals: number; notes: string | null; createdAt: string }
export type Counts = { sent: number; replies: number; calls: number; deals: number };

/** Below this many touches in an industry the reply rate is noise, so the screen says "too early". */
export const MIN_SAMPLE = 30;

const MAX = 1_000_000;
const toInt = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX ? v : null);

/** A funnel can only narrow: replies <= sent, calls <= replies, deals <= calls. */
export function validCounts(c: Counts): string | null {
  if (![c.sent, c.replies, c.calls, c.deals].every((n) => toInt(n) !== null)) return "Counts must be whole numbers, zero or more.";
  if (c.replies > c.sent) return "Replies cannot be more than the messages sent.";
  if (c.calls > c.replies) return "Calls cannot be more than the replies.";
  if (c.deals > c.calls) return "Deals cannot be more than the calls.";
  return null;
}

export const knownIndustry = (k: string) => NICHES.some((n) => n.key === k);

export interface IndustryLearning { industryKey: string; experiments: number; sent: number; replies: number; calls: number; deals: number; replyRate: number | null; enough: boolean }

/** Totals per industry. replyRate is null until there is at least one message; `enough` says whether the sample is big enough to trust. */
export function learnings(rows: Pick<ExperimentRow, "industryKey" | "sent" | "replies" | "calls" | "deals">[]): IndustryLearning[] {
  const m = new Map<string, IndustryLearning>();
  for (const r of rows) {
    const x = m.get(r.industryKey) ?? { industryKey: r.industryKey, experiments: 0, sent: 0, replies: 0, calls: 0, deals: 0, replyRate: null, enough: false };
    x.experiments++; x.sent += r.sent; x.replies += r.replies; x.calls += r.calls; x.deals += r.deals;
    m.set(r.industryKey, x);
  }
  for (const x of m.values()) { x.replyRate = x.sent > 0 ? x.replies / x.sent : null; x.enough = x.sent >= MIN_SAMPLE; }
  return [...m.values()].sort((a, b) => (b.enough ? 1 : 0) - (a.enough ? 1 : 0) || (b.replyRate ?? -1) - (a.replyRate ?? -1));
}

