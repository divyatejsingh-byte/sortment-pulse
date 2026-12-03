import { NextResponse } from "next/server";
import { IMPORT_LIMIT, importContacts, type ImportRow } from "@/lib/contacts";
import { publicError, readBody } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Body: { rows: { name, title, email, company, domain }[] } (up to 500). Adds the people, creates or reuses their companies and shortlists them for Step 04. */
export async function POST(req: Request) {
  const b = await readBody(req);
  if (!Array.isArray(b.rows) || !b.rows.length) return NextResponse.json({ error: "No rows found. Use the columns Name, Title, Email, Company, Domain." }, { status: 400 });
  if (b.rows.length > IMPORT_LIMIT) return NextResponse.json({ error: `Please upload at most ${IMPORT_LIMIT} rows at a time (got ${b.rows.length}).` }, { status: 400 });
  try {
    return NextResponse.json(await importContacts(b.rows.filter((r): r is ImportRow => !!r && typeof r === "object")));
  } catch (e) {
    return NextResponse.json({ error: publicError(e) }, { status: 500 });
  }
}
