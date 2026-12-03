import { NextResponse } from "next/server";
import { publicError, readBody } from "@/lib/http";
import { validKey } from "@/lib/stage-log";
import { stepPartners } from "@/lib/partner-discovery";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * One short step: scans the next waiting agency (website, score, and, only if it scores 60+, the Hunter contact lookup and the
 * co-sell draft). The Channel Partners page calls this repeatedly, so every call finishes well inside the host's time limit.
 */
export async function POST(req: Request) {
  try {
    const t = (await readBody(req)).trace;
    return NextResponse.json(await stepPartners(1, validKey(t) ? t : null));
  } catch (e) {
    return NextResponse.json({ error: publicError(e) }, { status: 500 });
  }
}
