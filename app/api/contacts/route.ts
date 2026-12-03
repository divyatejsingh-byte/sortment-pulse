import { NextResponse } from "next/server";
import { addContact, selectContact, verifyContact } from "@/lib/contacts";
import { publicError, readBody, str } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Contacts for one company. Body: { action, companyId, ... }
 *  add    : { name, title?, email, verify? }  add a person by hand (unverified unless a live check is asked for and available)
 *  select : { contactId }                     make them the recipient; clears any approval on the draft
 *  verify : { contactId }                     check the address with Hunter (live key only, 1 credit within the daily cap)
 */
export async function POST(req: Request) {
  const b = await readBody(req);
  const companyId = str(b.companyId, 64);
  const action = str(b.action, 12);
  if (!companyId) return NextResponse.json({ error: "companyId required" }, { status: 400 });
  try {
    if (action === "add") return NextResponse.json({ ok: true, ...(await addContact(companyId, { name: b.name, title: b.title, email: b.email }, { verify: b.verify === true })) });
    if (action === "select") return NextResponse.json({ ok: true, ...(await selectContact(companyId, str(b.contactId, 64))) });
    if (action === "verify") return NextResponse.json({ ok: true, ...(await verifyContact(companyId, str(b.contactId, 64))) });
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: publicError(e) }, { status: 400 });
  }
}
