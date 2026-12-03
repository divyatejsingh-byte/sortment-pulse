import { NextResponse } from "next/server";
import { publicError } from "@/lib/http";
import { after } from "next/server";
import { authorizeCron, chainNext, chainDepth } from "@/lib/cronauth";
import { validKey } from "@/lib/stage-log";
import { CHUNK_BUDGET_MS, CHUNK_DELAY, CHUNK_ITEMS, runBatch } from "@/lib/queue";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Daily batch worker, in two modes:
 *
 *  CHUNK (default on Vercel, or ?chunk=1): handles only BATCH_CHUNK_ITEMS (default 2) queued sites per call with short polite
 *    pauses, so a call finishes in well under a minute and never meets a function limit. Called by Vercel Cron or a chained
 *    call (Bearer CRON_SECRET / x-cron-secret), it answers 202 at once, does the chunk in the background and, if more sites
 *    are waiting, triggers the next chunk itself (self-chaining, stops at the daily cap or an empty queue).
 *    Called by a signed-in user with ?wait=1 (the "Step batch" button) it does one chunk, waits and returns the result.
 *
 *  FULL (?full=1, or local): the original time-boxed run (BATCH_BUDGET_MS, default 200s) with the standard 2-5 s pauses.
 *
 * Auth: `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret`, or a signed-in session. In production CRON_SECRET is required for cron callers.
 */
async function handle(req: Request) {
  const who = await authorizeCron(req);
  if (!who) return NextResponse.json({ error: "Unauthorized (sign in, or send CRON_SECRET as a Bearer token)" }, { status: 401 });

  const q = new URL(req.url).searchParams;
  const traceParam = q.get("trace");
  const trace = validKey(traceParam) ? traceParam : null; // only a signed-in person's step shows a live trace
  const chunk = q.get("chunk") === "1" || (!!process.env.VERCEL && q.get("full") !== "1");
  try {
    if (!chunk) return NextResponse.json(await runBatch());

    const depth = chainDepth(req);
    const work = async () => {
      const r = await runBatch({ maxItems: CHUNK_ITEMS(), budgetMs: CHUNK_BUDGET_MS(), delayMs: CHUNK_DELAY(), trace: who === "cron" ? null : trace });
      // Only scheduled/chained runs keep going; a person pressing the button advances exactly one step.
      const chained = who === "cron" && r.hasMore ? await chainNext(req, depth) : false;
      return { ...r, chained };
    };
    if (q.get("wait") === "1") return NextResponse.json({ ...(await work()), mode: "chunk" });
    after(() => work().catch((e) => console.error("[daily-batch chunk] failed:", (e as Error).message)));
    return NextResponse.json({ accepted: true, mode: "chunk", chainDepth: depth }, { status: 202 });
  } catch (e) {
    return NextResponse.json({ error: publicError(e) }, { status: 500 });
  }
}
export const GET = handle;
export const POST = handle;
