"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import LiveFeed, { useTrace } from "./LiveFeed";

interface Crit { id: string; name: string; points: number; max: number; reason: string }
interface Partner {
  id: string; name: string; domain: string; city: string | null; state: string | null; country: string | null; partnerType: string;
  servedVerticals: string[]; techEcosystems: string[]; estimatedHeadcount: number | null; partnerFitScore: number | null; fitRationale: string | null;
  scoreBreakdown: Crit[]; evidenceUrls: string[]; pocName: string | null; pocTitle: string | null; pocEmail: string | null; emailStatus: string | null;
  pocFirstName: string | null; pocLastName: string | null; pocPhone: string | null; phoneSource: string | null; enrichmentSource: string; hunterLookupDone: boolean; apolloLookupDone: boolean; draftSubject: string | null; draftBody: string | null; status: string; scanState: string; lastError: string | null;
  foundBy: string | null; approvedAt: string | null; sentAt: string | null; sendMode: string | null;
}
interface Tool { tool: string; tried: number; found: number; queued: number; note?: string }
interface Data {
  partners: Partner[]; counts: Record<string, number>; waiting: number; scanning: boolean;
  industries: { key: string; label: string }[]; types: { key: string; label: string }[]; statuses: string[]; titles: string[]; qualifyScore: number;
  lastRun: { note: string | null; queued: number; skippedKnown: number; tools: Tool[] } | null;
  sending: { live: boolean; strict: boolean }; credits: { hunter: number; serper: number };
  providers: { hunter: { mode: string; exhausted: boolean; until: string | null; available: number | null }; apollo: { configured: boolean } };
}

const TOOL_NAME: Record<string, string> = { hunter_discover: "Company directory", serper: "Web search", gemini_search: "AI web research" };
/** Plain names for the underlying stages (used in the stage filter). */
const STATUS_LABEL: Record<string, string> = { discovered: "Just Found", qualified: "Needs Review", approved_to_send: "Approved", contacted: "Contacted", partner_active: "Active Partner", rejected: "Not a Fit" };
const TAG_TINT: Record<string, string> = {
  "Just Found": "bg-slate-100 text-slate-600 border-slate-200",
  "Needs Review": "bg-amber-50 text-amber-700 border-amber-200",
  "Contact Found": "bg-sky-50 text-sky-700 border-sky-200",
  "Approved": "bg-teal-50 text-teal-700 border-teal-200",
  "Ready to Email": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Contacted": "bg-violet-50 text-violet-700 border-violet-200",
  "Active Partner": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Not a Fit": "bg-rose-50 text-rose-600 border-rose-200",
};
/** Friendly status tag shown on rows and the side panel (Needs Review, Contact Found, Approved, Ready to Email ...). */
function tagOf(p: Partner): string {
  if (p.status === "approved_to_send") return p.pocEmail && (p.emailStatus === "valid" || p.emailStatus === "accept_all") ? "Ready to Email" : "Approved";
  if (p.status === "qualified") return p.pocEmail ? "Contact Found" : "Needs Review";
  return STATUS_LABEL[p.status] ?? p.status;
}
const EMAIL_LABEL: Record<string, string> = { valid: "Verified", accept_all: "Likely OK", invalid: "Bad address", unknown: "Not confirmed" };
const AVATAR_TINTS = ["bg-teal-100 text-teal-700", "bg-sky-100 text-sky-700", "bg-violet-100 text-violet-700", "bg-amber-100 text-amber-700", "bg-emerald-100 text-emerald-700"];
const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
const initials = (name: string) => { const w = name.replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean); return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w[1][0] : "")).toUpperCase(); };
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const where = (p: Partner) => [p.city, p.state].filter(Boolean).join(", ") || (p.country === "US" ? "United States" : p.country === "other" ? "Outside the US" : "Location unknown");

function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${AVATAR_TINTS[hash(name) % AVATAR_TINTS.length]} ${size === "lg" ? "h-12 w-12 text-base" : "h-10 w-10 text-sm"}`}>{initials(name)}</span>;
}

/** Colour-coded fit badge: green = strong fit, amber = maybe, rose = weak. */
function FitBadge({ score, q, queued }: { score: number | null; q: number; queued?: boolean }) {
  if (queued) return <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">Waiting to be read</span>;
  if (score == null) return <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">Not scored</span>;
  const cls = score >= q ? "border-emerald-200 bg-emerald-50 text-emerald-700" : score >= 40 ? "border-amber-200 bg-amber-50 text-amber-700" : "border-rose-200 bg-rose-50 text-rose-600";
  const word = score >= q ? "Strong fit" : score >= 40 ? "Maybe" : "Weak fit";
  return <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${cls}`}>{word} · {score}</span>;
}

function Tag({ label }: { label: string }) {
  return <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${TAG_TINT[label] ?? TAG_TINT["Just Found"]}`}>{label}</span>;
}

function StepNo({ n }: { n: number }) {
  return <span aria-hidden="true" className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-tint text-xs font-semibold text-accent-text">{n}</span>;
}

export default function PartnersTab({ setToast }: { setToast: (t: { msg: string; err?: boolean }) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [type, setType] = useState("all");
  const [vertical, setVertical] = useState("all");
  const [status, setStatus] = useState("all");
  const [selId, setSelId] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "searching" | "scanning">("idle");
  const [busy, setBusy] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [trace, setTrace] = useState<string | null>(null);
  const traceRef = useRef<string | null>(null);
  const events = useTrace("partners", trace, phase !== "idle", 1500);
  const stop = useRef(false);
  const checked = useRef(false);
  const loadSeq = useRef(0);
  // Leaving the tab stops any running search/scan loop: they call paid services, and must not carry on out of sight.
  useEffect(() => () => { stop.current = true; }, []);

  const load = useCallback(async (_force?: boolean) => {
    const qs = new URLSearchParams({ type, vertical, status });
    if (!checked.current) { qs.set("check", "1"); checked.current = true; }
    const seq = ++loadSeq.current; // only the newest request may update the list (a slow older answer for a previous filter is dropped)
    try {
      const r = await fetch(`/api/partners?${qs}`, { cache: "no-store" });
      if (r.status === 401) { window.location.href = "/login"; return null; }
      if (r.ok) { const d = (await r.json()) as Data; if (seq === loadSeq.current) setData(d); return d; }
    } catch { /* keep what is on screen */ }
    return null;
  }, [type, vertical, status]);
  useEffect(() => { load(); }, [load]);

  const sel = data?.partners.find((p) => p.id === selId) ?? null;
  useEffect(() => { setSubject(sel?.draftSubject ?? ""); setBody(sel?.draftBody ?? ""); }, [sel?.id, sel?.draftSubject, sel?.draftBody]);

  async function scanLoop(newKey = false) {
    if (newKey) { const k = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; traceRef.current = k; setTrace(k); }
    setPhase("scanning");
    stop.current = false;
    try {
      for (let i = 0; i < 40 && !stop.current; i++) {
        const r = await fetch("/api/partners/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trace: traceRef.current }) });
        const d = await r.json().catch(() => ({}));
        await load();
        if (!r.ok) { setToast({ msg: d.error || "Could not finish reading the websites", err: true }); break; }
        if (!d.remaining || !d.processed) break;
      }
    } finally {
      setPhase("idle");
      const fresh = await load();
      if (fresh) setToast({ msg: `Finished reading websites. ${fresh.counts.qualified ?? 0} look like a good fit so far.` });
    }
  }

  async function find() {
    const ok = window.confirm(
      "Find up to 10 NEW agencies and partners?\n\n" +
      "We look for US agencies, marketing-operations consultancies, data partners and fractional CMO firms that already serve your ideal customers. Anyone we already know about is skipped.\n\n" +
      "Then we read each agency's website and give it a fit score from 0 to 100. Only agencies scoring 60 or more get contact details and a draft email, and nothing is sent until you approve it.\n\nContinue?",
    );
    if (!ok) return;
    const key = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    traceRef.current = key; setTrace(key);
    setPhase("searching");
    const r = await fetch("/api/partners/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ count: 10, trace: key }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setPhase("idle"); setToast({ msg: d.error || "The search did not work", err: true }); return; }
    setToast({ msg: d.note });
    await load();
    if (d.queued > 0) await scanLoop(); else setPhase("idle");
  }

  async function act(action: string, extra: Record<string, unknown> = {}, okMsg?: string) {
    if (!sel) return false;
    setBusy(action);
    let r: Response; let d: Record<string, any> = {};
    try {
      r = await fetch("/api/partners/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: sel.id, action, ...extra }) });
      d = await r.json().catch(() => ({}));
    } catch { setBusy(null); setToast({ msg: "Could not reach the server. Please try again.", err: true }); return false; }
    setBusy(null);
    if (!r.ok) { setToast({ msg: d.error || "That did not work", err: true }); return false; }
    if (d.note) setToast({ msg: d.note }); else if (okMsg) setToast({ msg: okMsg });
    await load();
    return true;
  }
  async function send() {
    if (!sel || busy) return;
    if (!window.confirm(`Send this email to ${sel.pocEmail ?? "the contact"} now? This cannot be undone.`)) return;
    setBusy("send");
    let r: Response; let d: Record<string, any> = {};
    try {
      r = await fetch("/api/partners/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: sel.id }) });
      d = await r.json().catch(() => ({}));
    } catch { setBusy(null); setToast({ msg: "Could not reach the server. Check whether it was sent before trying again.", err: true }); return; }
    setBusy(null);
    if (!r.ok) { setToast({ msg: d.error || "The email could not be sent", err: true }); return; }
    setToast({ msg: d.mode === "resend" ? `Sent to ${d.to}` : "Recorded as sent (practice run: nothing was emailed)" });
    await load();
  }
  async function addDomain() {
    if (!newDomain.trim()) return;
    const r = await fetch("/api/partners/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "add", domain: newDomain }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.added) { setToast({ msg: d.reason || d.error || "Could not add it", err: true }); return; }
    setNewDomain("");
    setToast({ msg: "Added. Reading their website now." });
    await load();
    await scanLoop();
  }

  async function enrichOne() {
    if (!sel) return;
    if (busy) return;
    setBusy("enrich");
    let r: Response; let d: Record<string, any> = {};
    try {
      r = await fetch(`/api/partners/${sel.id}/enrich`, { method: "POST" });
      d = await r.json().catch(() => ({}));
    } catch { setBusy(null); setToast({ msg: "Could not reach the server. Please try again.", err: true }); return; }
    setBusy(null);
    if (!r.ok) { setToast({ msg: d.error || "The search did not work", err: true }); return; }
    setToast({ msg: d.cached ? "Already saved. Nothing new to search." : `${d.email ? "Email found. " : "No email found. "}${d.phone ? "Phone found. " : "No phone found. "}${(d.notes ?? []).join(". ")}` });
    await load(true);
  }
  async function enrichBulk() {
    const ok = window.confirm("Find email and phone for the good-fit agencies that still need them?\n\nWe use your free email searches first and switch to the backup finder automatically if they run out or there is no phone number. Each agency is only searched once. Up to 5 are done per round.\n\nContinue?");
    if (!ok) return;
    setBusy("bulk");
    stop.current = false;
    try {
      for (let i = 0; i < 20 && !stop.current; i++) {
        const r = await fetch("/api/partners/enrich", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        const d = await r.json().catch(() => ({}));
        await load(true);
        if (!r.ok) { setToast({ msg: d.error || "The search did not work", err: true }); break; }
        if (!d.processed || !d.remaining) break;
        // stop if a whole round produced nothing new (everything left is already tried)
        if (!(d.results ?? []).some((x: { calls?: { hunter: number; apollo: number } }) => x.calls && (x.calls.hunter || x.calls.apollo))) break;
      }
      setToast({ msg: "Finished finding emails and phone numbers." });
    } finally { setBusy(null); }
  }

  const q = data?.qualifyScore ?? 60;
  const needEnrich = data ? data.partners.filter((p) => (p.partnerFitScore ?? 0) >= q && p.status === "qualified" && (!p.pocEmail || !p.pocPhone) && !(p.hunterLookupDone && p.apolloLookupDone)).length : 0;
  const hp = data?.providers;
  const pill = !hp ? null : hp.hunter.mode === "off" ? (hp.apollo.configured ? { text: "Using backup email finder", cls: "border-amber-200 bg-amber-50 text-amber-700" } : { text: "Email finder not set up yet", cls: "border-slate-200 bg-slate-100 text-slate-600" })
    : hp.hunter.exhausted ? (hp.apollo.configured ? { text: "Using backup email finder", cls: "border-amber-200 bg-amber-50 text-amber-700" } : { text: "Free searches used up", cls: "border-rose-200 bg-rose-50 text-rose-700" })
    : { text: hp.hunter.mode === "test" ? "Email finder in practice mode" : "Free email searches available", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" };
  const dirty = !!sel && (subject !== (sel.draftSubject ?? "") || body !== (sel.draftBody ?? ""));
  const sendable = !!sel && sel.status === "approved_to_send" && !!sel.pocEmail && (sel.emailStatus === "valid" || sel.emailStatus === "accept_all") && !dirty;
  const running = phase !== "idle";
  const sel2 = "rounded-xl border border-slate-300 bg-surface px-3 py-2 text-sm text-ink outline-none";
  const sourceText = (s: string | null) => (s === "apollo" ? "Backup finder" : s === "hunter" ? "Free email finder" : "From their website");

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="page space-y-5">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {pill && <span className={`rounded-full border px-3 py-1.5 text-xs font-medium ${pill.cls}`} title={hp?.hunter.available != null ? `Free email searches left: ${hp.hunter.available}` : "Emails and phone numbers are only searched for when you press Find email and phone"}>{pill.text}</span>}
          {needEnrich > 0 && !running && <button onClick={enrichBulk} disabled={!!busy} className="btn-tint px-4 py-2 text-sm">{busy === "bulk" ? "Finding contacts…" : `Find email and phone (${needEnrich})`}</button>}
          {data && data.waiting > 0 && !running && <button onClick={() => scanLoop(true)} className="btn-secondary px-4 py-2 text-sm">Keep reading websites ({data.waiting})</button>}
          {phase === "scanning" && <button onClick={() => { stop.current = true; }} className="btn-secondary px-4 py-2 text-sm">Stop after this one</button>}
          <button onClick={find} disabled={running} className="btn-accent px-5 py-2.5 text-sm">{running ? "Working on it…" : "Find 10 New Partners"}</button>
        </div>
        {events.length > 0 && <LiveFeed events={events} active={running} title="Live progress (each step is real work the server is doing)" maxRows={12} />}

        {data?.lastRun && (
          <div className="card p-4 text-xs text-slate-600">
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              <span>Last search: <b>{data.lastRun.queued}</b> new</span>
              <span><b>{data.lastRun.skippedKnown}</b> already known, skipped</span>
              <span>Today: <b>{data.credits.hunter}</b> free email searches used, <b>{data.credits.serper}</b> web searches</span>
            </div>
            {data.lastRun.note && <p className="mt-1 text-slate-500">{data.lastRun.note}</p>}
            <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
              {data.lastRun.tools.map((t) => <span key={t.tool} className="rounded-full bg-slate-100 px-2.5 py-0.5" title={t.note ?? ""}>{TOOL_NAME[t.tool] ?? t.tool}: {t.tried ? `${t.found} found, ${t.queued} new` : t.note ?? "not used"}</span>)}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-1.5">
            {[{ key: "all", label: "All" }, ...(data?.types ?? [])].map((t) => (
              <button key={t.key} onClick={() => setType(t.key)} aria-pressed={type === t.key} className={`rounded-full px-3.5 py-1.5 text-sm transition ${type === t.key ? "bg-accent font-medium text-white shadow-card" : "border border-slate-300 bg-surface text-slate-600 hover:bg-tint hover:text-accent-text"}`}>{t.label}</button>
            ))}
          </div>
          <label className="text-xs text-slate-500">Industry they serve
            <select value={vertical} onChange={(e) => setVertical(e.target.value)} className={sel2 + " mt-1 block w-44"}><option value="all">All industries</option>{data?.industries.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</select>
          </label>
          <label className="text-xs text-slate-500">Stage
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={sel2 + " mt-1 block w-48"}><option value="all">All (hides Not a Fit)</option>{data?.statuses.map((s) => <option key={s} value={s}>{STATUS_LABEL[s] ?? s}</option>)}</select>
          </label>
          <div className="ml-auto flex items-center gap-2">
            <input value={newDomain} onChange={(e) => setNewDomain(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !running && addDomain()} placeholder="Add an agency website…" className={sel2 + " w-56"} />
            <button onClick={addDomain} disabled={running || !newDomain.trim()} className="btn-secondary px-4 py-2 text-sm disabled:opacity-40">Add</button>
          </div>
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          {/* LIST */}
          <div>
            {data && data.partners.length === 0 ? (
              <div className="card border-dashed p-8 text-center text-sm text-slate-600">No partners here yet. Press <b>Find 10 New Partners</b> to search for agencies that serve your customers, or add one by website.</div>
            ) : (
              <ul className="space-y-2.5">
                {data?.partners.map((p) => (
                  <li key={p.id}>
                    <button onClick={() => setSelId(p.id)} aria-pressed={selId === p.id} className={`card flex w-full items-center gap-3 p-3.5 text-left transition hover:shadow-lift ${selId === p.id ? "border-accent bg-tint ring-1 ring-accent" : ""}`}>
                      <Avatar name={p.name} />
                      <div className="min-w-0 flex-1">
                        <div className="break-words font-medium text-ink">{p.name}</div>
                        <div className="break-all text-xs text-slate-500">{p.domain} · {where(p)}</div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {data.types.find((t) => t.key === p.partnerType)?.label ?? p.partnerType}
                          {p.estimatedHeadcount ? ` · ${p.estimatedHeadcount} people` : ""}
                          {p.pocName ? ` · Contact: ${p.pocName}${p.pocTitle ? `, ${p.pocTitle}` : ""}` : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <FitBadge score={p.partnerFitScore} q={q} queued={p.scanState === "queued"} />
                        <Tag label={tagOf(p)} />
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* SIDE PANEL */}
          <div className="space-y-4 lg:sticky lg:top-2">
            {!sel ? (
              <div className="card border-dashed p-8 text-center text-sm text-slate-600">Pick a partner to see why it fits, find who to contact, and review the email before anything is sent.</div>
            ) : (
              <>
                <div className="card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={sel.name} size="lg" />
                      <div className="min-w-0">
                        <h3 className="break-words text-xl">{sel.name}</h3>
                        <a href={`https://${sel.domain}`} target="_blank" rel="noreferrer" className="break-all text-sm text-accent-text hover:underline">{sel.domain}</a>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <FitBadge score={sel.partnerFitScore} q={q} queued={sel.scanState === "queued"} />
                      <Tag label={tagOf(sel)} />
                    </div>
                  </div>
                  <dl className="facts-grid mt-4 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
                    <dt className="text-slate-500">Type</dt><dd>{data?.types.find((t) => t.key === sel.partnerType)?.label ?? sel.partnerType}</dd>
                    <dt className="text-slate-500">Location</dt><dd>{where(sel)}</dd>
                    <dt className="text-slate-500">Team size</dt><dd>{sel.estimatedHeadcount ?? <span className="text-slate-400">not stated</span>}</dd>
                    <dt className="text-slate-500">Serves</dt><dd>{sel.servedVerticals.length ? sel.servedVerticals.map((k) => data?.industries.find((i) => i.key === k)?.label ?? k).join(", ") : <span className="text-slate-400">no matching industry shown</span>}</dd>
                    <dt className="text-slate-500">Works with</dt><dd className="flex flex-wrap gap-1">{sel.techEcosystems.length ? sel.techEcosystems.map((t) => <span key={t} className="pill pill-step">{t}</span>) : <span className="text-slate-400">none named</span>}</dd>
                    <dt className="text-slate-500">Found by</dt><dd>{TOOL_NAME[sel.foundBy ?? ""] ?? sel.foundBy ?? "–"}</dd>
                  </dl>
                  {sel.lastError && <p className="mt-3 rounded-xl bg-rose-50 p-2.5 text-xs text-rose-700">{sel.lastError}</p>}
                  {sel.scanState === "queued" && <p className="mt-2 text-xs text-slate-500">Waiting for us to read their website.</p>}
                </div>

                {sel.scoreBreakdown.length > 0 && (
                  <div className="card p-5 text-sm">
                    <h4 className="mb-3 font-semibold">Why this fits</h4>
                    <div className="space-y-3">
                      {sel.scoreBreakdown.map((c) => (
                        <div key={c.id}>
                          <div className="flex justify-between gap-3 text-xs"><span className="min-w-0 break-words font-medium">{c.name}</span><span className="shrink-0 font-medium">{c.points}/{c.max}</span></div>
                          <div className="mt-1 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-accent" style={{ width: `${(c.points / c.max) * 100}%` }} /></div>
                          <p className="mt-0.5 text-xs text-slate-500">{c.reason}</p>
                        </div>
                      ))}
                    </div>
                    {sel.evidenceUrls.length > 0 && <details className="mt-3 text-xs"><summary className="cursor-pointer text-accent-text">Pages we looked at ({sel.evidenceUrls.length})</summary><ul className="mt-1 space-y-0.5">{sel.evidenceUrls.map((u) => <li key={u}><a href={u} target="_blank" rel="noreferrer" className="break-all text-slate-500 hover:underline">{u}</a></li>)}</ul></details>}
                  </div>
                )}

                <div className="card p-5 text-sm">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">Who to contact</h4><span className="text-[11px] text-slate-400">Free finder: {sel.hunterLookupDone ? "tried" : "not used yet"} · Backup: {sel.apolloLookupDone ? "tried" : "not used yet"}</span></div>
                  <ol className="space-y-3 text-xs">
                    <li className="flex gap-3">
                      <StepNo n={1} />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-ink">Decision-maker</div>
                        <div className="mt-0.5 text-slate-600">{sel.pocName ? <><span className="font-medium text-ink">{sel.pocName}</span>{sel.pocTitle ? <span>, {sel.pocTitle}</span> : null}{" "}<span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600">{sel.enrichmentSource === "hunter" || sel.enrichmentSource === "apollo" ? sourceText(sel.enrichmentSource) : "From their website"}</span></> : <span className="text-slate-400">No named decision-maker on their website yet</span>}</div>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <StepNo n={2} />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-ink">Email</div>
                        <div className="mt-0.5 text-slate-600">{sel.pocEmail ? <span className="flex flex-wrap items-center gap-1.5"><span className="break-all">{sel.pocEmail}</span><span className={`rounded-full border px-2 py-0.5 text-[11px] ${sel.emailStatus === "valid" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : sel.emailStatus === "accept_all" ? "border-amber-200 bg-amber-50 text-amber-700" : "border-rose-200 bg-rose-50 text-rose-600"}`}>{EMAIL_LABEL[sel.emailStatus ?? "unknown"]}</span><span className="pill pill-step !text-[11px]">{sourceText(sel.enrichmentSource === "apollo" ? "apollo" : "hunter")}</span></span> : <span className="text-slate-400">Not found yet</span>}</div>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <StepNo n={3} />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-ink">Phone</div>
                        <div className="mt-0.5 text-slate-600">{sel.pocPhone ? <span className="flex flex-wrap items-center gap-1.5"><span>{sel.pocPhone}</span><span className="pill pill-step !text-[11px]">{sourceText(sel.phoneSource)}</span></span> : <span className="text-slate-400">Not found yet</span>}</div>
                      </div>
                    </li>
                  </ol>
                  {(sel.partnerFitScore ?? 0) >= q && sel.status !== "rejected" ? (
                    <div className="mt-4">
                      <button onClick={enrichOne} disabled={!!busy || !!(sel.pocEmail && sel.pocPhone) || (sel.hunterLookupDone && sel.apolloLookupDone)} className="btn-accent px-4 py-2 text-xs">{busy === "enrich" ? "Looking…" : sel.pocEmail && sel.pocPhone ? "Email and phone saved" : sel.hunterLookupDone && sel.apolloLookupDone ? "Already searched both finders" : "Find email and phone"}</button>
                      <p className="mt-1.5 text-[11px] text-slate-500">We try your free email searches first, then switch to the backup finder if they run out or have no phone number. Each partner is searched at most once.{!hp?.apollo.configured ? " The backup finder is not set up yet." : ""}</p>
                    </div>
                  ) : <p className="mt-3 text-xs text-slate-500">Email and phone search is available for partners with a fit score of {q} or more.</p>}
                </div>

                {(sel.status !== "rejected" && sel.status !== "discovered") && (
                  <div className="card border-accent p-5 text-sm">
                    <div className="mb-1 flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-semibold">Review &amp; Approve Before Sending</h4>
                        <p className="mt-0.5 text-xs text-slate-500">The partnership email is drafted by AI. Edit anything you like. Nothing goes out until you approve it.</p>
                      </div>
                      <button onClick={() => { const f = window.prompt("What should change? (optional)", ""); if (f !== null) act("redraft", { feedback: f }, "Email rewritten. Please review it again."); }} disabled={!!busy || sel.status === "contacted" || sel.status === "partner_active"} className="shrink-0 text-xs font-medium text-accent-text hover:underline disabled:opacity-40">{busy === "redraft" ? "Writing…" : "Rewrite email"}</button>
                    </div>
                    {sel.draftBody ? (
                      <>
                        <input value={subject} onChange={(e) => setSubject(e.target.value)} className={sel2 + " mt-2 w-full"} aria-label="Email subject" />
                        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={9} className={sel2 + " mt-2 w-full"} aria-label="Email body" />
                        <div className="mt-1 flex items-center justify-between text-xs"><span className={words(body) >= 120 ? "text-rose-600" : "text-slate-500"}>{words(body)} words</span>{dirty && <button onClick={() => act("save_draft", { subject, body }, "Edits saved. It needs your approval again.")} disabled={!!busy} className="font-medium text-accent-text underline">Save edits</button>}</div>
                      </>
                    ) : <p className="mt-2 text-xs text-slate-500">No email written yet. {sel.status === "qualified" ? "Press Rewrite email to get a draft." : ""}</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {sel.status === "qualified" && <button onClick={() => act("approve", {}, "Approved. It is ready to send.")} disabled={!!busy || !sel.draftBody || dirty} className="btn-accent px-4 py-2 text-xs">Approve email</button>}
                      {sel.status === "approved_to_send" && <button onClick={() => act("unapprove")} disabled={!!busy} className="btn-secondary px-3 py-2 text-xs">Take back approval</button>}
                      {sel.status === "approved_to_send" && <button onClick={send} disabled={!sendable || !!busy} title={sendable ? "" : "Needs an approved email and a verified address"} className="btn-accent px-4 py-2 text-xs">{busy === "send" ? "Sending…" : data?.sending.live ? "Send now" : "Send (practice run, nothing is emailed)"}</button>}
                      {(sel.status === "approved_to_send" || sel.status === "qualified") && <button onClick={() => act("mark_contacted", {}, "Marked as contacted (nothing was sent).")} disabled={!!busy} className="btn-secondary px-3 py-2 text-xs" title="For outreach you did outside this app">I already contacted them</button>}
                      {sel.status === "contacted" && <button onClick={() => act("mark_active", {}, "Marked as an active partner.")} disabled={!!busy} className="btn-accent px-4 py-2 text-xs">Mark as active partner</button>}
                    </div>
                    {sel.status === "approved_to_send" && !sendable && <p className="mt-2 text-xs text-amber-700">{!sel.pocEmail ? "No recipient yet." : sel.emailStatus !== "valid" && sel.emailStatus !== "accept_all" ? "We could not verify this email address, so sending is paused." : "Save your edits and approve again."}</p>}
                    {data && !data.sending.live && <p className="mt-2 text-xs text-slate-500">{data.sending.strict ? "Email sending is not switched on yet, and practice sends are blocked. Ask whoever set up this workspace to connect it." : "Email sending is not connected yet, so pressing send only records it here. Nothing is emailed."}</p>}
                  </div>
                )}

                <div className="flex gap-2">
                  {sel.status !== "rejected" ? <button onClick={() => act("reject", {}, "Marked as not a fit.")} disabled={!!busy} className="rounded-full border border-rose-200 bg-surface px-3.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50">Mark as not a fit</button>
                    : <button onClick={() => act("restore", {}, "Restored.")} disabled={!!busy} className="btn-secondary px-3 py-1.5 text-xs">Restore</button>}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
