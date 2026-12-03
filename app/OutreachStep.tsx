"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Company } from "@/lib/ui-types";
import { analyzeEmail, PART_META, type RubricPart } from "@/lib/email-rubric";
import { composeEmail, replacePart, splitEmail, type EmailParts, type PartId } from "@/lib/email-parts";
import { buildSources, companyFacts, partTexts } from "@/lib/outreach-sources";
import { demoRewrite } from "@/lib/demo-rewrite";
import { FIT_CLASS, fitLabel, STATUS_CLASS, statusTag } from "@/lib/friendly";
import { HIRING_LABEL } from "@/lib/hiring-signals";
import { hiringProv } from "@/lib/provenance";
import { verifLabel } from "./Badges";
import { CompanyAvatar } from "./Visuals";
import { safeUrl } from "@/lib/safe-url";
import ContactPicker from "./ContactPicker";
import ContactsUpload from "./ContactsUpload";
import EmailSections from "./EmailSections";
import { InfoTip, ProvBadge, SourceBadge } from "./Provenance";

type Post = (label: string, url: string, payload: unknown) => Promise<{ ok: boolean; data: any }>;
type Call = (label: string, url: string, init?: RequestInit) => Promise<{ ok: boolean; data: any }>;
type DemoDraft = { subject: string; body: string; approved: boolean };
const primary = (c: Company) => c.contacts.find((k) => k.isPrimary) ?? c.contacts[0];
const isQuarantined = (s?: string | null) => !s || s === "invalid" || s === "unknown";
/** One soft colour per email part, used for the numbered badges and the highlights. */
const PART_DOT: Record<number, string> = { 1: "bg-orange-600", 2: "bg-indigo-600", 3: "bg-emerald-600", 4: "bg-sky-600" };
const PART_BG: Record<number, string> = { 1: "bg-orange-100", 2: "bg-indigo-100", 3: "bg-emerald-100", 4: "bg-sky-100" };
const PART_TEXT: Record<number, string> = { 1: "text-orange-700", 2: "text-indigo-700", 3: "text-emerald-700", 4: "text-sky-700" };
const REVIEW_REMINDER = "Review Reminder: Verify all AI-generated company claims, hiring signals, and contact details against Sortment's outreach policy before approving.";

function Mark({ status }: { status: RubricPart["status"] }) {
  const cls = status === "ok" ? "border-emerald-500 bg-emerald-50 text-emerald-600" : status === "weak" ? "border-amber-500 bg-amber-50 text-amber-600" : "border-slate-300 text-slate-400";
  return (
    <span aria-label={status} className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${cls}`}>
      {status === "ok" ? <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m2.5 6.4 2.3 2.3 4.7-5" /></svg>
        : status === "weak" ? <span className="text-[11px] font-semibold leading-none">!</span> : <span className="text-[13px] leading-none">–</span>}
    </span>
  );
}

export default function OutreachStep({ companies, selectedId, onSelect, demo, post, call, reload, setToast, competitorNames, onGoPipeline }: {
  companies: Company[]; selectedId: string | null; onSelect: (id: string | null) => void; demo: boolean;
  post: Post; call: Call;
  reload: () => Promise<void>; setToast: (t: { msg: string; err?: boolean }) => void; competitorNames: string[]; onGoPipeline: () => void;
}) {
  const byFit = (a: Company, b: Company) => (b.icpScore ?? -1) - (a.icpScore ?? -1);
  const queued = useMemo(() => companies.filter((c) => c.outreachQueued && !c.rejected).sort(byFit), [companies]);
  const withDrafts = useMemo(() => companies.filter((c) => c.draft && !c.rejected).sort(byFit), [companies]);
  const everyone = useMemo(() => { const m = new Map<string, Company>(); for (const c of [...queued, ...withDrafts]) m.set(c.id, c); return [...m.values()].sort(byFit); }, [queued, withDrafts]);
  const [listTab, setListTab] = useState<"queued" | "drafts">(queued.length ? "queued" : "drafts");
  const selected = companies.find((c) => c.id === selectedId) ?? null;
  const [demoDrafts, setDemoDrafts] = useState<Record<string, DemoDraft>>({});
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sections, setSections] = useState<EmailParts | null>(null);
  const [feedback, setFeedback] = useState("");
  const [view, setView] = useState<"parts" | "all" | "colours">("parts");
  const [hot, setHot] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [busyPart, setBusyPart] = useState<PartId | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const sectionsRef = useRef<EmailParts | null>(null); // always the latest parts, so a slow rewrite never works from a stale copy
  const selectedIdRef = useRef<string | null>(selectedId);
  const approving = useRef(false); // a fast double click must not save and approve twice

  sectionsRef.current = sections;
  selectedIdRef.current = selectedId;
  const d = selected?.draft ?? null;
  const dd = selected ? demoDrafts[selected.id] : undefined;
  const savedSubject = dd?.subject ?? d?.subject ?? "", savedBody = dd?.body ?? d?.body ?? "";
  const approved = demo ? !!dd?.approved : !!d?.humanVerified;
  const sent = !!d?.sentAt;
  const ctx = useMemo(() => ({ company: selected?.name ?? "", facts: selected ? companyFacts(selected) : [], competitors: competitorNames }), [selected, competitorNames]);

  useEffect(() => {
    setSubject(savedSubject); setBody(savedBody); setFeedback(""); setHot(null); setShowAll(false); setReviewed(false);
    const s = selected ? splitEmail(savedBody, ctx) : null;
    setSections(s); setView(s ? "parts" : "all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, savedSubject, savedBody]);
  useEffect(() => { setReviewed(false); }, [subject, body]); // any edit means the person must look again before approving

  const recipient = selected ? (selected.contacts.find((k) => k.id === d?.contactId) ?? primary(selected)) : undefined;
  const dirty = !!d && (subject !== savedSubject || body !== savedBody);
  const blocked = !demo && !!recipient && isQuarantined(recipient.verificationStatus);

  const rubric = useMemo(() => (selected ? analyzeEmail(body, ctx) : null), [selected, body, ctx]);
  const sources = useMemo(() => (selected && rubric ? buildSources(selected, partTexts(rubric.parts)) : []), [selected, rubric]);

  /* ---------- actions ---------- */
  async function saveEdits(): Promise<boolean> {
    if (!selected) return false;
    if (demo) { setDemoDrafts((m) => ({ ...m, [selected.id]: { subject, body, approved: false } })); return true; }
    const r = await call("save", "/api/draft-email", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId: selected.id, subject, body }) });
    if (r.ok) { setToast({ msg: r.data.reapprovalRequired ? "Saved. Approval cleared: approve the edited text again." : "Draft saved." }); await reload(); }
    return r.ok;
  }
  async function rewrite() {
    if (!selected) return;
    setBusy("rewrite");
    try {
      if (demo) {
        // Demo Mode is offline: local rules over the verified facts, no server call.
        const r = demoRewrite(selected, { subject, body }, feedback);
        setSubject(r.subject); setBody(r.body); setSections(splitEmail(r.body, ctx)); setDemoDrafts((m) => ({ ...m, [selected.id]: { subject: r.subject, body: r.body, approved: false } })); setFeedback("");
        setToast({ msg: r.note });
      } else {
        const r = await post("regen", "/api/draft-email", { companyId: selected.id, feedback: feedback || undefined });
        if (r.ok) { setFeedback(""); setToast({ msg: `New draft (${r.data.mode}, ${r.data.words} words). Approval cleared.` }); await reload(); }
      }
    } finally { setBusy(null); }
  }
  /** Apply a change to the LATEST parts (not the copy a slow request started with) and keep the full text in step. */
  function updateSections(change: (prev: EmailParts) => EmailParts) {
    const prev = sectionsRef.current;
    if (!prev) return;
    const next = change(prev);
    sectionsRef.current = next;
    setSections(next); setBody(composeEmail(next));
  }
  /** Rewrite just one of the four parts. Nothing is saved: the text lands in the box and the person still saves and approves. */
  async function rewritePart(id: PartId, note: string) {
    if (!selected || !sections || busyPart) return;
    const forId = selected.id;
    setBusyPart(id);
    try {
      let text: string | null = null;
      if (demo) {
        const r = demoRewrite(selected, { subject, body }, note);
        text = splitEmail(r.body, ctx)?.parts[id] ?? null;
        if (text == null) setToast({ msg: "Could not rewrite just that part offline.", err: true });
        else if (text === sections.parts[id]) { setToast({ msg: `Part ${id} already uses the best verified fact. Try a note like "mention the office count".` }); text = null; }
      } else {
        const r = await post("section", "/api/draft-email/section", { companyId: forId, part: id, subject, body, partText: sections.parts[id], feedback: note || undefined });
        if (r.ok) text = r.data.text as string;
      }
      if (text != null) {
        if (selectedIdRef.current !== forId) { setToast({ msg: "You moved to another company while this was rewriting, so the new text was not applied." }); return; }
        const t = text;
        updateSections((prev) => replacePart(prev, id, t)); // only this part changes; edits made to the other three while waiting are kept
        setToast({ msg: `Rewrote 0${id} · ${PART_META[id - 1].label}. Review it, then save or approve.` });
      }
    } finally { setBusyPart(null); }
  }
  function editPart(id: PartId, text: string) {
    updateSections((prev) => ({ ...prev, parts: { ...prev.parts, [id]: text } }));
  }
  function goView(v: "parts" | "all" | "colours") {
    if (v === "parts") {
      const s = splitEmail(body, ctx);
      if (!s) { setToast({ msg: "This email does not follow the four-part layout, so it stays as one box.", err: true }); return; }
      setSections(s);
    }
    setView(v);
  }
  async function approve() {
    if (!selected) return;
    if (demo) { setDemoDrafts((m) => ({ ...m, [selected.id]: { subject, body, approved: true } })); setToast({ msg: "Approved and queued (demo: nothing is ever sent)." }); return; }
    setBusy("approve");
    const r = await post("queue", "/api/review", { companyId: selected.id, action: "queue", subject, body });
    setBusy(null);
    if (r.ok) { setToast({ msg: "Approved and queued. It will not be sent until you press Send." }); await reload(); }
  }
  function unlock() { if (selected && demo) setDemoDrafts((m) => ({ ...m, [selected.id]: { subject, body, approved: false } })); else void saveEdits(); }
  async function sendNow() {
    if (!selected || demo) return;
    if (!window.confirm(`Send this email to ${recipient?.name ?? "the contact"} <${recipient?.email}> now?`)) return;
    setBusy("send");
    const r = await post("send", "/api/send", { companyId: selected.id });
    setBusy(null);
    if (r.ok) { setToast({ msg: r.data.mode === "dry_run" ? `Practice send recorded for ${r.data.to}. Nothing was emailed (no Resend key).` : `Sent to ${r.data.to}.` }); await reload(); }
  }
  async function notAFit() {
    if (!selected || demo) { if (selected) setToast({ msg: "Demo records stay in place. Use Live Mode to reject real companies." }); return; }
    if (busy) return;
    if (!window.confirm(`Mark ${selected.name} as not a good fit? Its draft will be unapproved and it leaves this list.`)) return;
    setBusy("reject");
    try {
      const r = await post("reject", "/api/review", { companyId: selected.id, action: "reject" });
      if (r.ok) { await reload(); onSelect(null); }
    } finally { setBusy(null); }
  }
  async function writeFirstDraft(c: Company) {
    setBusy("draft");
    try {
      const r = await post("draft", "/api/draft-email", { companyId: c.id });
      if (r.ok) { setToast({ msg: `First draft written for ${c.name} (${r.data.mode}). Read it before you approve.` }); await reload(); }
    } finally { setBusy(null); }
  }
  /** Draft for every shortlisted company that has none, one at a time, so the progress shown is the real count. */
  async function writeMissing() {
    const todo = queued.filter((c) => !c.draft);
    if (!todo.length || busy) return;
    if (!window.confirm(`Write a first draft for ${todo.length} shortlisted ${todo.length === 1 ? "company" : "companies"}? Each one uses the AI once. Nothing is sent.`)) return;
    setBusy("drafts");
    let done = 0;
    try {
      for (const c of todo) {
        setProgress(`Writing draft ${done + 1} of ${todo.length}: ${c.name}`);
        const r = await post("draft", "/api/draft-email", { companyId: c.id });
        if (!r.ok) break;
        done++;
      }
      await reload();
      setToast({ msg: `${done} of ${todo.length} drafts written.`, err: done < todo.length });
    } finally { setProgress(null); setBusy(null); }
  }

  const uploadBar = !demo && (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={() => setShowUpload(true)} className="btn-secondary px-4 py-2 text-[13px]">Upload contacts (CSV)</button>
      {queued.some((c) => !c.draft) && <button onClick={writeMissing} disabled={!!busy} className="btn-secondary px-4 py-2 text-[13px]">{progress ?? `Write missing drafts (${queued.filter((c) => !c.draft).length})`}</button>}
    </div>
  );
  const uploadDialog = showUpload && <ContactsUpload onClose={() => setShowUpload(false)} onDone={async (msg) => { setShowUpload(false); setToast({ msg }); setListTab("queued"); await reload(); }} />;

  /* ---------- no company picked ---------- */
  if (!selected) {
    const list = listTab === "queued" ? queued : withDrafts;
    return (
      <div className="page">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
            {([["queued", `Shortlisted in Step 03 · ${queued.length}`], ["drafts", `All with an email · ${withDrafts.length}`]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setListTab(k)} className={`rounded-full px-3.5 py-1.5 transition ${listTab === k ? "bg-accent font-medium text-white shadow-card" : "bg-surface text-slate-600 shadow-card hover:bg-tint hover:text-accent-text"}`}>{label}</button>
            ))}
          </div>
          {uploadBar}
        </div>
        {!list.length ? (
          <div className="card p-10 text-center">
            <p className="text-[15px] text-slate-600">{listTab === "queued" ? "No companies are shortlisted for outreach yet. Tick companies in Step 03, or upload a contact sheet." : "No emails to review yet."}{demo ? "" : " Score a company in the pipeline and its first draft appears here."}</p>
            <button onClick={onGoPipeline} className="btn-accent mt-5 px-5 py-2.5 text-sm">Go to Target Pipeline</button>
          </div>
        ) : (
          <>
            <p className="mb-4 text-[14px] text-slate-600">Pick a company to open its email.</p>
            <ul className="grid gap-3 sm:grid-cols-2">
              {list.map((c) => {
                const tag = statusTag(c); const f = fitLabel(c.icpScore);
                return (
                  <li key={c.id}>
                    <button onClick={() => onSelect(c.id)} className="card flex w-full items-center gap-3 p-4 text-left transition hover:-translate-y-0.5 hover:shadow-lift">
                      <CompanyAvatar name={c.name} size={40} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-ink">{c.name}</span>
                        <span className="block truncate text-xs text-slate-500">{c.draft ? c.draft.subject : "No email written yet"}</span>
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          <span className={`pill ${FIT_CLASS[f.tone].badge}`}>{c.icpScore == null ? f.label : `${f.label} · ${c.icpScore}`}</span>
                          {tag && <span className={`pill ${STATUS_CLASS[tag]}`}>{tag}</span>}
                          <span className="pill pill-neutral">{c.contacts.length} {c.contacts.length === 1 ? "contact" : "contacts"}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {uploadDialog}
      </div>
    );
  }

  const f = fitLabel(selected.icpScore);
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <CompanyAvatar name={selected.name} size={44} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-[19px]">{selected.name}</h2>
            <span className={`pill ${FIT_CLASS[f.tone].badge}`}>{selected.icpScore == null ? f.label : `${f.label} · ${selected.icpScore}`}</span>
          </div>
          <a href={`https://${selected.domain}`} target="_blank" rel="noreferrer" className="text-xs text-slate-500 hover:underline">{selected.demo?.hq || selected.domain}</a>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {uploadBar}
        <label className="flex items-center gap-2 text-[13px] text-slate-600">
          Switch company
          <select value={selected.id} onChange={(e) => onSelect(e.target.value)} className="rounded-xl border bg-surface px-3 py-2 text-sm text-ink shadow-card">
            {everyone.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <button onClick={() => onSelect(null)} className="text-[13px] text-slate-500 underline">Back to the list</button>
      </div>
    </div>
  );

  /* ---------- shortlisted but no email yet ---------- */
  if (!d) {
    return (
      <div className="page">
        {header}
        <div className="card mt-6 max-w-3xl p-6">
          <h3 className="text-[16px]">No email has been written for {selected.name} yet</h3>
          <div className="mt-3 flex flex-wrap items-start gap-3 text-[13.5px]"><span className="w-16 pt-1.5 text-slate-500">To</span>
            <ContactPicker company={selected} recipientId={null} demo={demo} disabled={!!busy} call={call} reload={reload} setToast={setToast} />
          </div>
          <p className="mt-4 text-[13px] text-slate-600">The AI writes the four-part email from the facts we hold. You then edit, rewrite any part and approve it. Nothing is sent.</p>
          <button onClick={() => writeFirstDraft(selected)} disabled={!!busy} className="btn-accent mt-4 px-5 py-2.5 text-sm">{busy === "draft" ? "Writing the email…" : "Write the first email"}</button>
        </div>
        {uploadDialog}
      </div>
    );
  }

  const partFor = (id: number) => rubric!.parts.find((p) => p.id === id)!;
  const shown = showAll ? sources : sources.slice(0, 4);
  const tag = statusTag({ ...selected, draft: demo ? { ...selected.draft!, humanVerified: approved } : selected.draft });
  const status = { 1: partFor(1).status, 2: partFor(2).status, 3: partFor(3).status, 4: partFor(4).status } as Record<PartId, RubricPart["status"]>;
  const hiring = selected.hiringSignals ?? [];
  const locked = sent || approved;

  return (
    <div className="page">
      {header}

      <div className="mt-6 grid gap-8 lg:grid-cols-[3fr_2fr]">
        {/* ---------------- LEFT: the email (60%) ---------------- */}
        <section className="min-w-0 space-y-4">
          <div className="overflow-hidden rounded-2xl border border-orange-200/70 bg-surface shadow-lift">
            <div className="flex items-center gap-2 border-b border-orange-100 bg-tint px-5 py-2.5 text-[12.5px] font-medium text-accent-text">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="m2.5 4.5 5.5 4 5.5-4" /></svg>
              Your email
              {tag && <span className={`pill ${STATUS_CLASS[tag]} !py-px`}>{tag}</span>}
              <span className="ml-auto font-normal text-slate-500">{rubric?.words ?? 0} words{rubric && rubric.words >= 120 ? " (a bit long)" : ""}</span>
            </div>
            <div className="divide-y">
              <div className="flex flex-wrap items-start gap-x-3 gap-y-1 px-5 py-3 text-[13.5px]">
                <span className="w-16 pt-1.5 text-slate-500">To</span>
                <ContactPicker company={selected} recipientId={d.contactId ?? null} demo={demo} disabled={locked || !!busy} call={call} reload={reload} setToast={setToast} />
              </div>
              <div className="flex items-center gap-3 px-5 py-1.5">
                <span className="w-16 text-[13.5px] text-slate-500">Subject</span>
                <input value={subject} onChange={(e) => setSubject(e.target.value)} disabled={locked} className="w-full border-0 bg-transparent px-0 py-2 text-[15px] font-semibold text-ink focus:shadow-none disabled:opacity-70" placeholder="Subject" />
              </div>
              <div className="px-5 pb-4 pt-3">
                <div className="mb-3 inline-flex rounded-full bg-slate-100 p-1 text-[12.5px]" role="tablist">
                  {([["parts", "Edit by part"], ["all", "Edit all text"], ["colours", "Colour preview"]] as const).map(([v, l]) => (
                    <button key={v} role="tab" aria-selected={view === v} onClick={() => goView(v)} className={`rounded-full px-3 py-1 ${view === v ? "bg-surface font-semibold text-ink shadow-card" : "text-slate-600"}`}>{l}</button>
                  ))}
                </div>
                {view === "parts" && sections ? (
                  <EmailSections parts={sections} status={status} locked={locked} busyPart={busyPart} onEdit={editPart} onRewrite={rewritePart} />
                ) : view === "all" ? (
                  <>
                    {!sections && <p className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-700">This email does not follow the four-part layout, so it is shown as one box. Edit it here, or press Rewrite below to write a fresh four-part email.</p>}
                    <textarea value={body} onChange={(e) => setBody(e.target.value)} disabled={locked} rows={14} className="w-full rounded-xl border bg-canvas px-4 py-3 text-[15px] leading-relaxed disabled:opacity-70" />
                  </>
                ) : (
                  <div className="min-h-[18rem] whitespace-pre-wrap rounded-xl border bg-canvas px-4 py-3 text-[15px] leading-relaxed text-ink">
                    {rubric!.segments.map((s, i) => s.part ? (
                      <mark key={i} className={`rounded px-0.5 text-ink transition-colors ${PART_BG[s.part]} ${hot === s.part ? "ring-2 ring-current/30" : ""}`}>
                        <sup className={`mr-0.5 font-mono text-[9.5px] font-semibold ${PART_TEXT[s.part]}`}>{s.part}</sup>{s.text}
                      </mark>
                    ) : <span key={i}>{s.text}</span>)}
                  </div>
                )}
              </div>
            </div>
          </div>

          <form onSubmit={(e) => { e.preventDefault(); if (!busy && !locked) void rewrite(); }} className="flex gap-2">
            <input value={feedback} onChange={(e) => setFeedback(e.target.value)} disabled={locked} placeholder='Rewrite the whole email with a note, e.g. "Make the opening tighter and focus on Clio-to-warehouse sync"' className="min-w-0 flex-1 rounded-xl border px-4 py-2.5 text-sm shadow-card" aria-label="Rewrite the whole email with a note" />
            <button type="submit" disabled={!!busy || locked || (!demo ? false : !feedback.trim())} className="btn-tint shrink-0 px-5 py-2.5 text-sm">{busy === "rewrite" ? "Rewriting the email…" : "Rewrite full email"}</button>
          </form>

          {blocked && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[13px] text-rose-700">We could not confirm this email address ({verifLabel(recipient?.verificationStatus)}), so sending stays off to protect your reputation. You can still approve the email, or pick another contact.</p>}
          {demo && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-700">Demo sandbox: your edits and approvals stay in this browser tab. Nothing is saved or emailed.</p>}

          <div className="rounded-2xl border bg-surface p-5 shadow-card">
            <div className="eyebrow mb-3">Review &amp; Approve Before Sending</div>
            {!locked && (
              <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-[13.5px] leading-snug text-amber-900">
                <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-orange-600" aria-label="I have reviewed the claims, hiring signals and contact details" />
                <span>{REVIEW_REMINDER}<span className="mt-1 block text-[12.5px] text-amber-800">Tick the box once you have checked them.</span></span>
              </label>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {sent ? <span className="pill pill-brand">Sent{d.sendMode === "dry_run" ? " (practice)" : ""}</span>
                : approved ? (
                  <>
                    <span className="pill pill-ok">Approved and queued</span>
                    {!demo && <button onClick={sendNow} disabled={!!busy || blocked || !recipient?.email} className="btn-secondary px-4 py-2.5 text-sm">Send now</button>}
                    <button onClick={unlock} disabled={!!busy} className="text-sm text-slate-600 underline">Unlock to edit</button>
                  </>
                ) : (
                  <>
                    <button onClick={async () => { if (approving.current) return; approving.current = true; try { if (dirty && !demo && !(await saveEdits())) return; await approve(); } finally { approving.current = false; } }} disabled={!!busy || !!busyPart || !reviewed || !subject.trim() || !body.trim()} className="btn-accent px-6 py-3 text-[15px]" title={reviewed ? "Locks exactly this text. It does not send anything." : "Tick the review box first."}>
                      {busy === "approve" ? "Approving…" : "Approve & Queue Send"}
                    </button>
                    {dirty && <button onClick={saveEdits} disabled={!!busy} className="btn-secondary px-4 py-3 text-sm">Save my edits</button>}
                  </>
                )}
              <button onClick={notAFit} disabled={!!busy || sent} className="ml-auto text-sm text-slate-500 hover:text-rose-600">Not a good fit</button>
            </div>
            <p className="mt-3 text-[12.5px] text-slate-500">Approving locks this exact text. Nothing is sent until you press Send.</p>
          </div>
        </section>

        {/* ---------------- RIGHT: structure and sources (40%) ---------------- */}
        <aside className="min-w-0 space-y-8">
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[16px]">Your email in 4 parts</h2>
              <span className="text-xs text-slate-500">{rubric!.parts.filter((p) => p.status === "ok").length} of 4 in place</span>
            </div>
            <ol className="space-y-2.5">
              {PART_META.map((m) => {
                const p = partFor(m.id);
                return (
                  <li key={m.id} onMouseEnter={() => setHot(m.id)} onMouseLeave={() => setHot(null)} className="card p-4">
                    <div className="flex items-start gap-3">
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-white ${PART_DOT[m.id]}`}>0{m.id}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[14px] font-semibold text-ink">{m.label}</span>
                          <Mark status={p.status} />
                          <InfoTip label={`About ${m.label}`} width="w-72"><b className="block text-ink">{m.label}</b><span className="mt-1 block">{m.rule}</span></InfoTip>
                        </div>
                        {p.excerpt ? (
                          <button onClick={() => goView("colours")} className={`mt-2 block w-full rounded-lg px-3 py-2 text-left text-[12.5px] leading-snug text-slate-700 ${PART_BG[m.id]} hover:brightness-95`} title="Show this in your email">&ldquo;{p.excerpt.length > 170 ? `${p.excerpt.slice(0, 168)}…` : p.excerpt}&rdquo;</button>
                        ) : null}
                        <p className={`mt-1.5 text-[12.5px] ${p.status === "ok" ? "text-slate-500" : "text-amber-700"}`}>{p.note}</p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
            {rubric!.issues.length > 0 && (
              <ul className="mt-3 space-y-1 text-[12.5px] text-amber-700">{rubric!.issues.map((x) => <li key={x}>{x}</li>)}</ul>
            )}
          </section>

          <section>
            <div className="mb-3">
              <h2 className="text-[16px]">Why This Company Fits &amp; Live News Hooks</h2>
              <p className="text-xs text-slate-500">Open each source to check a claim before you approve.</p>
            </div>
            {!sources.length ? (
              <p className="card p-4 text-[13px] text-slate-600">No sources are saved for this email, so please double-check every claim yourself.</p>
            ) : (
              <ul className="space-y-2.5">
                {shown.map((s) => (
                  <li key={s.id} className="card p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="eyebrow">{s.label === "Verified demo dataset record" ? "Checked source" : s.label}</span>
                      <SourceBadge kind={s.url ? "verified" : "estimate"} source={s.url ? s.label === "Verified demo dataset record" ? "checked public page" : s.label : "no page address saved"} url={s.url} compact />
                      {s.usedByDraft && <span className="text-[11px] text-slate-400">· used in this email</span>}
                      {s.backs.length > 0 && <span className="ml-auto flex gap-1">{s.backs.map((n) => <span key={n} className={`flex h-5 w-5 items-center justify-center rounded-full text-[10.5px] font-semibold text-white ${PART_DOT[n]}`} title={`Backs part ${n}`}>{n}</span>)}</span>}
                    </div>
                    {s.url ? (
                      <a href={safeUrl(s.url) || undefined} target="_blank" rel="noreferrer" className="group mt-1.5 flex items-start gap-1.5 break-words text-[14px] font-medium text-cobalt hover:underline">
                        {s.title}
                        <svg className="mt-1 shrink-0 opacity-70 group-hover:opacity-100" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-label="Opens in a new tab"><path d="M4.5 2.5h-2v7h7v-2M7 2.5h2.5V5M9.5 2.5 5.5 6.5" /></svg>
                      </a>
                    ) : <div className="mt-1.5 text-[14px] font-medium text-ink">{s.title}</div>}
                    {s.quote && <blockquote className="mt-1.5 rounded-lg bg-slate-50 px-3 py-2 text-[12.5px] italic leading-snug text-slate-600">&ldquo;{s.quote}&rdquo;</blockquote>}
                  </li>
                ))}
              </ul>
            )}
            {sources.length > 4 && <button onClick={() => setShowAll((v) => !v)} className="mt-3 text-[13px] text-slate-600 underline">{showAll ? "Show fewer" : `Show ${sources.length - 4} more`}</button>}
          </section>

          <section>
            <div className="mb-3">
              <h2 className="text-[16px]">Outreach hiring signals</h2>
              <p className="text-xs text-slate-500">Open roles in marketing outreach, lifecycle, email/SMS, growth or market research.</p>
            </div>
            {!hiring.length ? (
              <p className="card p-4 text-[13px] text-slate-600">{demo ? "None seen on the pages checked for this firm." : selected.analyzedAt ? "No outreach roles were found on this company's careers page." : "This company has not been read yet."}</p>
            ) : (
              <ul className="space-y-2.5">
                {hiring.map((h) => (
                  <li key={h.title} className="card p-4">
                    <div className="flex flex-wrap items-center gap-2"><b className="text-[14px] font-medium text-ink">{h.title}</b><span className="pill pill-step !py-px">{HIRING_LABEL[h.kind]}</span><ProvBadge p={hiringProv(h)} /></div>
                    <p className="mt-1.5 text-[12.5px] text-slate-600">{h.why}</p>
                    {safeUrl(h.url) && <a href={safeUrl(h.url)!} target="_blank" rel="noreferrer" className="mt-1.5 block break-all text-[12.5px] text-cobalt hover:underline">{h.url}</a>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
      {uploadDialog}
    </div>
  );
}
