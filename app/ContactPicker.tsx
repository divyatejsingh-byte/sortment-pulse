"use client";
import { useState } from "react";
import type { Company } from "@/lib/ui-types";
import { verifLabel } from "./Badges";

type Call = (label: string, url: string, init?: RequestInit) => Promise<{ ok: boolean; data: any }>;
type Contact = Company["contacts"][number];
const tone = (s: string) => (s === "valid" ? "pill-ok" : s === "accept_all" ? "pill-warn" : "pill-neutral");
const input = "w-full rounded-xl border bg-surface px-3 py-2 text-[13.5px]";

/**
 * Who this email goes to. Switch between the people listed for the company, add someone by hand, or check an address.
 * Changing the recipient clears any approval (the approved text was shown for a different person), and unchecked addresses stay unsendable.
 */
export default function ContactPicker({ company, recipientId, demo, disabled, call, reload, setToast }: {
  company: Company; recipientId: string | null; demo: boolean; disabled: boolean;
  call: Call; reload: () => Promise<void>; setToast: (t: { msg: string; err?: boolean }) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", title: "", email: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const contacts = company.contacts;
  const current = contacts.find((c) => c.id === recipientId) ?? contacts.find((c) => c.isPrimary) ?? contacts[0];

  async function act(body: Record<string, unknown>, label: string) {
    setBusy(label);
    try {
      const r = await call("contacts", "/api/contacts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId: company.id, ...body }) });
      if (r.ok) await reload();
      return r;
    } finally { setBusy(null); }
  }
  async function choose(id: string) {
    if (id === current?.id) return;
    const r = await act({ action: "select", contactId: id }, "select");
    if (r.ok) setToast({ msg: r.data.approvalCleared ? "Recipient changed. The approval was cleared: review and approve the email again." : "Recipient changed." });
  }
  async function add() {
    const r = await act({ action: "add", ...form, verify: true }, "add");
    if (r.ok) { setForm({ name: "", title: "", email: "" }); setAdding(false); setToast({ msg: r.data.checked ? "Contact added and its address checked." : `Contact added. ${r.data.note ?? "Check the address before sending."}` }); }
  }
  async function check(c: Contact) {
    const r = await act({ action: "verify", contactId: c.id }, "verify");
    if (r.ok) setToast({ msg: r.data.checked ? `Checked: ${verifLabel(r.data.status)}.` : r.data.note ?? "Could not check it.", err: !r.data.checked });
  }

  if (demo) {
    return current
      ? <span className="min-w-0 text-ink"><span className="font-medium">{current.name}</span>{current.role ? <span className="text-slate-500">, {current.role}</span> : null}<span className="text-slate-500"> (Demo Mode keeps one named leader per firm and never stores contacts.)</span></span>
      : <span className="text-slate-500">No named contact in the verified record.</span>;
  }

  return (
    <div className="min-w-0 flex-1">
      {contacts.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <select value={current?.id ?? ""} onChange={(e) => choose(e.target.value)} disabled={disabled || !!busy} aria-label="Who to send this email to" className="max-w-full rounded-xl border bg-surface px-3 py-1.5 text-[13.5px] text-ink shadow-card disabled:opacity-60">
            {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.role ? `, ${c.role}` : ""} — {c.email || "no email"}</option>)}
          </select>
          {current?.email && <span className={`pill ${tone(current.verificationStatus)}`}>{verifLabel(current.verificationStatus)}</span>}
          {current && current.email && current.verificationStatus !== "valid" && current.verificationStatus !== "accept_all" && current.source !== "mock" && (
            <button type="button" onClick={() => check(current)} disabled={disabled || !!busy} className="text-[12.5px] text-accent-text underline disabled:opacity-50">{busy === "verify" ? "Checking the address…" : "Check this address"}</button>
          )}
          {contacts.length > 1 && <span className="text-[12px] text-slate-500">{contacts.length} people listed</span>}
        </div>
      ) : <span className="text-slate-500">No contact yet. Add one below, or find one from the pipeline.</span>}

      {!disabled && !adding && <button type="button" onClick={() => setAdding(true)} className="mt-1.5 block text-[12.5px] text-slate-600 underline hover:text-ink">+ Add a contact by hand</button>}
      {adding && (
        <form onSubmit={(e) => { e.preventDefault(); if (!busy) void add(); }} className="mt-2 grid gap-2 rounded-2xl border bg-canvas p-3 sm:grid-cols-[1fr_1fr_1.3fr_auto]">
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Name" aria-label="Contact name" className={input} required maxLength={120} />
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Job title" aria-label="Contact job title" className={input} maxLength={120} />
          <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@company.com" aria-label="Contact email" className={input} required maxLength={200} />
          <div className="flex gap-2">
            <button type="submit" disabled={!!busy} className="btn-accent px-4 py-2 text-[13px]">{busy === "add" ? "Adding…" : "Add"}</button>
            <button type="button" onClick={() => setAdding(false)} className="btn-secondary px-3 py-2 text-[13px]">Cancel</button>
          </div>
          <p className="text-[12px] text-slate-500 sm:col-span-4">The address is checked when a live email checker is set up. Until it is confirmed, sending to it stays off.</p>
        </form>
      )}
    </div>
  );
}
