import { NextResponse } from "next/server";
import { publicError } from "@/lib/http";
import { discoveryStatus, MAX_FIND, startDiscovery, topUpDiscovery } from "@/lib/discover";
import { validKey } from "@/lib/stage-log";
import { queueStatus } from "@/lib/queue";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Latest "find new companies" run with each website's outcome (or ?runId=...), plus today's credit use. */
export async function GET(req: Request) {
  const runId = new URL(req.url).searchParams.get("runId") ?? undefined;
  const [status, q] = await Promise.all([discoveryStatus(runId), queueStatus()]);
  return NextResponse.json({ ...(status ?? { run: null, rows: [], counts: null, active: false }), credits: { hunter: q.hunter, serper: q.serper }, max: MAX_FIND });
}

/**
 * Body: { count?: number } (default and maximum 10) starts a search: Gemini proposes ICP-matching companies, Serper shortlists them,
 * every company we already know is dropped, and the rest are queued for scanning.
 * Body: { topUp: "<runId>" } adds more shortlisted companies to that run when fewer than the wanted number fit after the scan.
 * Scanning itself happens through /api/cron/daily-batch (a few sites per call), which the Pipeline panel steps through.
 */
export async function POST(req: Request) {
  const { count, topUp, trace, round } = (await req.json().catch(() => ({}))) as { count?: number; topUp?: string; trace?: string; round?: number };
  try {
    if (topUp) return NextResponse.json(await topUpDiscovery(topUp, validKey(trace) ? trace : null, Number(round) || 1));
    return NextResponse.json(await startDiscovery({ count, trace: validKey(trace) ? trace : null }));
  } catch (e) {
    return NextResponse.json({ error: publicError(e) }, { status: 409 });
  }
}
