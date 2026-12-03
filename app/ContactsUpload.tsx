"use client";
import { useState } from "react";
import { useEscape } from "./useEscape";

const TEMPLATE = "Name,Title,Email,Company,Domain\nJane Doe,Managing Partner,jane@acmetax.com,Acme Tax Group,acmetax.com\n";
const ALIASES: Record<string, string> = { full_name: "name", contact: "name", contact_name: "name", job_title: "title", role: "title", position: "title", email_address: "email", company_name: "company", organization: "company", organisation: "company", firm: "company", website: "domain", url: "domain", company_domain: "domain" };

/** Minimal RFC-4180 CSV parser (quotes, escaped quotes, commas and newlines inside quotes). Headers are matched without regard to case or spacing. */
export function parseContactsCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cur += c;
  }
  row.push(cur);
  if (row.some((x) => x.trim())) rows.push(row);
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => { const k = h.trim().toLowerCase().replace(/^﻿/, "").replace(/[\s-]+/g, "_"); return ALIASES[k] ?? k; });
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

interface Result { row: number; status: "added" | "skipped" | "invalid"; company?: string; detail: string }

/** Upload a spreadsheet of people (Name, Title, Email, Company, Domain) for a campaign across several companies. Nothing is sent. */
export default function ContactsUpload({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  useEscape(true, onClose);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [out, setOut] = useState<{ results: Result[]; summary: { contacts: number; companies: number; skipped: number; invalid: number } } | null>(null);
  const rows = parseContactsCsv(text);
  const missing = rows.length ? ["name", "email"].filter((k) => !(k in rows[0])) : [];

  async function upload() {
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/contacts/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error || `Upload failed (${r.status})`); return; }
      setOut(d);
    } catch { setError("Could not reach the server. Check your connection and try again."); } finally { setBusy(false); }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Upload contacts" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border bg-surface p-6 shadow-lift">
        <h2 className="text-[18px]">Upload contacts for a campaign</h2>
        <p className="mt-1 text-[13px] text-slate-600">One row per person, with the columns <b className="font-medium text-ink">Name, Title, Email, Company, Domain</b>. Companies that are new are added and shortlisted for this step; nothing is looked up, written or sent. Addresses start unchecked, so check each one before sending.</p>
        {!out ? (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-3 text-[13px]">
              <input type="file" accept=".csv,text/csv" aria-label="Choose a CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); setError(""); } }} />
              <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`} download="contacts-template.csv" className="font-medium text-accent-text underline">Download the example sheet</a>
            </div>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} spellCheck={false} placeholder={TEMPLATE} aria-label="Or paste your rows here" className="mt-3 w-full rounded-xl border px-3 py-2 font-mono text-xs" />
            {rows.length > 0 && !missing.length && <p className="mt-2 text-[13px] text-slate-600"><b className="font-medium text-ink">{rows.length}</b> {rows.length === 1 ? "person" : "people"} found{rows.length > 500 ? ". Only the first 500 can be uploaded at a time." : "."}</p>}
            {missing.length > 0 && <p role="alert" className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">The sheet is missing a {missing.join(" and ")} column.</p>}
            {error && <p role="alert" className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={onClose} className="btn-secondary px-4 py-2 text-sm">Cancel</button>
              <button onClick={upload} disabled={busy || !rows.length || missing.length > 0 || rows.length > 500} className="btn-accent px-5 py-2 text-sm">{busy ? "Uploading…" : `Add ${rows.length || ""} ${rows.length === 1 ? "person" : "people"}`}</button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-4 rounded-xl bg-tint px-4 py-3 text-[14px] text-ink"><b>{out.summary.contacts}</b> added across <b>{out.summary.companies}</b> {out.summary.companies === 1 ? "company" : "companies"}. {out.summary.skipped > 0 && <>{out.summary.skipped} skipped. </>}{out.summary.invalid > 0 && <span className="text-rose-700">{out.summary.invalid} could not be used.</span>}</p>
            {out.results.some((r) => r.status !== "added") && (
              <ul className="mt-3 max-h-56 space-y-1 overflow-y-auto text-[12.5px]">
                {out.results.filter((r) => r.status !== "added").map((r) => <li key={r.row} className={r.status === "invalid" ? "text-rose-700" : "text-slate-600"}>Row {r.row}{r.company ? ` (${r.company})` : ""}: {r.detail}</li>)}
              </ul>
            )}
            <div className="mt-4 flex justify-end"><button onClick={() => onDone(`${out.summary.contacts} contacts added to ${out.summary.companies} companies. They are shortlisted below.`)} className="btn-accent px-5 py-2 text-sm">Done</button></div>
          </>
        )}
      </div>
    </div>
  );
}
