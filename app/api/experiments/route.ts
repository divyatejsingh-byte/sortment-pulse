import { NextResponse } from "next/server";
import { publicError, readBody, str } from "@/lib/http";
import { createExperiment, listExperiments, updateExperiment } from "@/lib/experiments";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try { return NextResponse.json({ experiments: await listExperiments() }); } catch (e) { return NextResponse.json({ error: publicError(e) }, { status: 500 }); }
}

/** Start logging an experiment. Nothing is sent from here: the counts are typed in by a person. */
export async function POST(req: Request) {
  try {
    const b = await readBody(req);
    const r = await createExperiment({ industryKey: str(b.industryKey, 40), title: str(b.title, 120), hypothesis: str(b.hypothesis, 1000) });
    return typeof r === "string" ? NextResponse.json({ error: r }, { status: 400 }) : NextResponse.json({ experiment: r });
  } catch (e) { return NextResponse.json({ error: publicError(e) }, { status: 500 }); }
}

/** Update the hand-entered results, status or notes of one experiment. */
export async function PATCH(req: Request) {
  try {
    const b = await readBody(req);
    const num = (v: unknown) => (v === undefined ? undefined : (v as number));
    const r = await updateExperiment(str(b.id, 60), {
      sent: num(b.sent), replies: num(b.replies), calls: num(b.calls), deals: num(b.deals),
      status: typeof b.status === "string" ? b.status : undefined, notes: typeof b.notes === "string" ? b.notes : undefined,
    });
    if (r === null) return NextResponse.json({ error: "Experiment not found." }, { status: 404 });
    return typeof r === "string" ? NextResponse.json({ error: r }, { status: 400 }) : NextResponse.json({ experiment: r });
  } catch (e) { return NextResponse.json({ error: publicError(e) }, { status: 500 }); }
}
