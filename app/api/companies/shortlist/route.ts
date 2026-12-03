import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { readBody, strList } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Step 03 -> Step 04. Body: { ids: string[], queued: boolean }. Marks companies as picked for Direct Outreach (or removes the pick).
 * Only a person's pick: nothing is drafted, looked up or sent here, and rejected companies cannot be picked.
 */
export async function POST(req: Request) {
  const b = await readBody(req);
  const ids = strList(b.ids, 200, 64);
  if (!ids.length) return NextResponse.json({ error: "Pick at least one company." }, { status: 400 });
  if (typeof b.queued !== "boolean") return NextResponse.json({ error: "queued must be true or false" }, { status: 400 });
  const r = await db.company.updateMany({ where: { id: { in: ids }, ...(b.queued ? { rejected: false } : {}) }, data: { outreachQueued: b.queued } });
  return NextResponse.json({ ok: true, updated: r.count });
}
