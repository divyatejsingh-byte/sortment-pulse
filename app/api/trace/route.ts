import { NextResponse } from "next/server";
import { readStages, validKey } from "@/lib/stage-log";

export const dynamic = "force-dynamic";

const SCOPES = new Set(["icp", "discover", "partners"]);

/** Live stage events for one job. GET /api/trace?scope=discover&key=<run id>&after=<iso time>. Needs a signed-in session (middleware). */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const scope = q.get("scope") ?? "";
  const key = q.get("key");
  if (!SCOPES.has(scope) || !validKey(key)) return NextResponse.json({ error: "Unknown trace" }, { status: 400 });
  return NextResponse.json({ events: await readStages(scope, key, q.get("after")) }, { headers: { "cache-control": "no-store" } });
}
