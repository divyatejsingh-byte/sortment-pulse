import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { rewriteSection } from "@/lib/draft";
import { publicError, readBody, str } from "@/lib/http";

export const maxDuration = 120;

/**
 * Rewrite one part of an email. Body: { companyId, part: 1|2|3|4, subject, body, partText?, feedback? }.
 * Returns { text } for that part only. Nothing is saved or approved: the person puts it in the box, then saves and approves as usual.
 */
export async function POST(req: Request) {
  const b = await readBody(req);
  const companyId = str(b.companyId, 64);
  const part = Number(b.part);
  if (!companyId || ![1, 2, 3, 4].includes(part)) return NextResponse.json({ error: "companyId and part (1 to 4) required" }, { status: 400 });
  const body = typeof b.body === "string" ? b.body.slice(0, 8000) : "";
  if (!body.trim()) return NextResponse.json({ error: "The email is empty." }, { status: 400 });
  const d = await db.draft.findUnique({ where: { companyId }, select: { sentAt: true, sendMode: true } });
  if (d?.sentAt || d?.sendMode) return NextResponse.json({ error: "Already sent; it cannot be changed." }, { status: 409 });
  try {
    const r = await rewriteSection(companyId, part as 1 | 2 | 3 | 4, { subject: str(b.subject, 300), body, partText: str(b.partText, 700) }, str(b.feedback, 600) || undefined);
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: publicError(e) }, { status: 500 });
  }
}
