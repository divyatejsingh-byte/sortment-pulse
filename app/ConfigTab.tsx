"use client";

import { useCallback, useEffect, useState } from "react";
import TagInput, { TogglePills } from "./TagInput";
import IndustryFitTip from "./IndustryFitTip";
import IcpChat from "./IcpChat";
import MarketSizingCard from "./MarketSizingCard";
import { sectorsFromIndustries, type SizingInput } from "@/lib/us-market-sizing";
import { DEFAULT_CRITERIA, DEFAULT_ICP, type IcpCriteria } from "../config/icp-rules";
import type { ProposedChange } from "../lib/icp-assist";

interface Vertical { key: string; label: string; industry_context_prompt: string }
interface Metric { id: string; name: string; description: string; weight: number; evaluation_hint: string }
interface Rules {
  target_verticals: Vertical[];
  target_poc_titles: string[];
  qualification_metrics: Metric[];
  disqualifiers: string[];
  pass_threshold: number;
  criteria: IcpCriteria;
}
interface RequalResult { id: string; name: string; before: number | null; after?: number; from: string | null; to?: string; error?: string }

const input = "w-full rounded-lg border px-3 py-2 text-sm";
const snake = (label: string, taken: Set<string>) => {
  let k = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(k)) k = `x_${k}`;
  let out = k || "industry";
  for (let i = 2; taken.has(out); i++) out = `${k}_${i}`;
  return out;
};
const union = (a: string[], b: string[]) => {
  const have = new Set(a.map((x) => x.toLowerCase()));
  return [...a, ...b.filter((x) => !have.has(x.toLowerCase()))];
};
/** Everything a marketer can pick with one click: the defaults, a few common extras, and anything already in their rules. */
const MORE_INDUSTRIES = ["Bookkeeping", "Advisory", "Financial planning", "Insurance"];
const MORE_TOOLS = ["Xero", "MyCase", "Salesforce", "Canopy"];
const DEFAULT_INDUSTRIES = DEFAULT_ICP.target_verticals.filter((v) => v.key !== "other").map((v) => v.label);
const n0 = (n: number) => n.toLocaleString("en-US");
const joinWords = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** One plain sentence describing the audience as it currently stands in the form. */
function summarise(cfg: Rules): string {
  const c = cfg.criteria;
  const labels = cfg.target_verticals.filter((v) => v.key !== "other").map((v) => v.label);
  const shown = labels.length > 6 ? [...labels.slice(0, 6), `${labels.length - 6} more`] : labels;
  const size = c.max_employees > 0 ? `${n0(c.min_employees)} to ${n0(c.max_employees)} employees` : `${n0(c.min_employees)}+ employees`;
  const revenue = c.max_revenue_usd_m > 0 ? `revenue between $${n0(c.min_revenue_usd_m)}M and $${n0(c.max_revenue_usd_m)}M` : c.min_revenue_usd_m > 0 ? `revenue above $${n0(c.min_revenue_usd_m)}M` : "no revenue floor";
  const offices = c.min_locations > 0 ? `at least ${c.min_locations} office${c.min_locations === 1 ? "" : "s"}` : "any number of offices";
  return `${labels.length ? `${joinWords(shown)} firms` : "Companies"} headquartered in ${joinWords(c.target_geographies) || "any country"}, with ${size}, ${revenue} and ${offices}.`;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="block text-sm text-slate-700">
      <span className="font-medium text-ink">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </div>
  );
}

export default function ConfigTab({ onRequalified, onSaved, setToast }: { onRequalified: () => Promise<void> | void; onSaved: () => Promise<void> | void; setToast: (t: { msg: string; err?: boolean }) => void }) {
  const [cfg, setCfg] = useState<Rules | null>(null);
  const [view, setView] = useState<"form" | "json">("form");
  const [jsonText, setJsonText] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ threshold: number; total: number; results: RequalResult[] } | null>(null);
  // Market-size card choices that are not part of the saved rules (kept in this tab only; nothing is stored).
  const [sizeExtra, setSizeExtra] = useState<{ regions: string[]; warehouse: boolean }>({ regions: [], warehouse: false });

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/icp-config", { cache: "no-store" });
      if (r.status === 401) { window.location.href = "/login"; return; }
      if (!r.ok) return;
      const { config } = await r.json();
      setCfg(config);
      setJsonText(JSON.stringify(config, null, 2));
      setDirty(false);
    } catch { /* stay on "Loading…" and let the person retry */ }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!cfg) return <div className="p-6 text-sm text-slate-500">Loading…</div>;

  const c = cfg.criteria;
  const update = (patch: Partial<Rules>) => { setCfg({ ...cfg, ...patch }); setDirty(true); setErrors([]); };
  const setCrit = (patch: Partial<IcpCriteria>) => update({ criteria: { ...c, ...patch } });
  const num = (v: string) => (v === "" ? 0 : Math.max(0, Number(v) || 0));
  const total = cfg.qualification_metrics.reduce((a, m) => a + (Number(m.weight) || 0), 0);
  const setMetric = (i: number, p: Partial<Metric>) => update({ qualification_metrics: cfg.qualification_metrics.map((m, j) => (j === i ? { ...m, ...p } : m)) });
  const setVertical = (i: number, p: Partial<Vertical>) => update({ target_verticals: cfg.target_verticals.map((v, j) => (j === i ? { ...v, ...p } : v)) });
  const lines = (s: string) => s.split("\n");

  const industryLabels = cfg.target_verticals.filter((v) => v.key !== "other").map((v) => v.label);
  const industryOptions = union(union(DEFAULT_INDUSTRIES, MORE_INDUSTRIES), industryLabels);
  const toolOptions = union(union(DEFAULT_CRITERIA.legacy_tools_watched, MORE_TOOLS), c.legacy_tools_watched);
  /** The industry list for a given set of labels: keeps existing entries (and their email angles), adds new ones, keeps "other" last. */
  function buildVerticals(labels: string[]): Vertical[] {
    const keep = cfg!.target_verticals.filter((v) => v.key === "other" || labels.some((l) => l.toLowerCase() === v.label.toLowerCase()));
    const taken = new Set(keep.map((v) => v.key));
    const added = labels
      .filter((l) => !keep.some((v) => v.label.toLowerCase() === l.toLowerCase()))
      .map((label) => {
        const key = snake(label, taken);
        taken.add(key);
        return { key, label, industry_context_prompt: `${label} firms: lifecycle outreach built on the client data they already have, with zero migration. Edit this angle under "What our emails say for each industry".` };
      });
    const other = keep.filter((v) => v.key === "other");
    return [...keep.filter((v) => v.key !== "other"), ...added, ...other];
  }
  const setIndustries = (labels: string[]) => update({ target_verticals: buildVerticals(labels) });

  /** Puts the assistant's proposal into the form. Does not save. */
  function applyChanges(changes: ProposedChange[]) {
    const crit: Record<string, unknown> = { ...c };
    let labels = industryLabels;
    for (const ch of changes) {
      if (ch.field === "target_verticals") labels = union(labels, ch.add ?? []);
      else if (ch.kind === "number" && typeof ch.value === "number") crit[ch.field] = ch.value;
      else if (ch.field === "target_geographies" && Array.isArray(ch.value) && ch.value.length) { crit.target_geographies = ch.value; crit.country = ch.value[0]; }
      else if (ch.mode === "add" && ch.add?.length) crit[ch.field] = union((crit[ch.field] as string[]) ?? [], ch.add);
    }
    update({ criteria: crit as unknown as IcpCriteria, target_verticals: buildVerticals(labels) });
    setToast({ msg: "Added to your audience rules below. Take a look, then press \"Save my audience rules\"." });
  }

  async function save(): Promise<boolean> {
    setBusy("save");
    const r = await fetch("/api/icp-config", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(cfg) });
    const data = await r.json();
    setBusy(null);
    if (!r.ok) { setErrors(data.errors ?? ["Could not save your audience rules"]); return false; }
    setCfg(data.config); setJsonText(JSON.stringify(data.config, null, 2)); setDirty(false); setErrors([]);
    setToast({ msg: "Audience rules saved. New searches, website checks and contact lookups use them now. Press \"Re-score my companies\" to update companies you already have." });
    await onSaved();
    return true;
  }
  async function reset() {
    if (!window.confirm("Start again from the default audience? Your edits on this page will be lost.")) return;
    const r = await fetch("/api/icp-config", { method: "DELETE" });
    if (r.ok) { await load(); await onSaved(); setToast({ msg: "Back to the default audience" }); }
  }
  async function requalify() {
    if (dirty && !window.confirm("You have unsaved changes. Save them first, then re-score your companies?")) return;
    if (dirty && !(await save())) return;
    setBusy("requal");
    const r = await fetch("/api/companies/requalify", { method: "POST" });
    const data = await r.json();
    setBusy(null);
    if (!r.ok) { setToast({ msg: data.error || "Re-scoring failed", err: true }); return; }
    setSummary(data);
    setToast({ msg: `Re-scored ${data.results.length} companies with your saved audience rules (no websites re-read, no contact lookups)` });
    await onRequalified();
  }
  function applyJson() {
    try {
      const parsed = JSON.parse(jsonText) as Record<string, unknown> | null;
      // Anything that is valid JSON but not a full rule set (for example {} or null) would crash the form as it draws, so it is refused here.
      if (!parsed || typeof parsed !== "object" || !parsed.criteria || !Array.isArray(parsed.target_verticals) || !Array.isArray(parsed.qualification_metrics) || !Array.isArray(parsed.target_poc_titles))
        throw new Error("it is missing parts of the audience rules (criteria, target_verticals, qualification_metrics, target_poc_titles)");
      setCfg(parsed as unknown as typeof cfg); setDirty(true); setErrors([]);
      setToast({ msg: "Loaded into the form. Press \"Save my audience rules\" to check and apply it." });
    } catch (e) {
      setErrors([`That text could not be read: ${(e as Error).message}`]);
    }
  }

  const changed = summary?.results.filter((r) => r.from !== r.to || r.before !== r.after) ?? [];
  // The market size follows the rules on screen right now, before or after saving.
  const mapped = sectorsFromIndustries(cfg.target_verticals.map((v) => ({ key: v.key, label: v.label })));
  const sizing: SizingInput = { sectors: mapped.sectors, minEmployees: c.min_employees, minRevenueM: c.min_revenue_usd_m, regions: sizeExtra.regions, minOffices: c.min_locations, warehouse: sizeExtra.warehouse };
  const sizingNotes = [
    mapped.unmapped.length ? `${mapped.unmapped.join(", ")} ${mapped.unmapped.length === 1 ? "is" : "are"} not covered by the Census industries used here, so ${mapped.unmapped.length === 1 ? "it is" : "they are"} left out of this estimate.` : "",
    !mapped.sectors.length ? "Pick at least one industry to see your market size." : "",
  ].filter(Boolean);

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="page space-y-8">
        <section aria-label="Describe your audience">
          <div className="max-w-3xl">
            <IcpChat
              criteria={c}
              industries={industryLabels}
              onApply={applyChanges}
              onAddSector={(label) => setIndustries(union(industryLabels, [label]))}
              onAddKeyword={(kw) => setCrit({ discovery_keywords: union(c.discovery_keywords, [kw]) })}
            />
          </div>
        </section>

        <MarketSizingCard input={sizing} onChange={(p) => setSizeExtra((x) => ({ ...x, ...p }))} notes={sizingNotes} />

        <section aria-labelledby="icp-pick" className="card p-6 sm:p-7">
          <h2 id="icp-pick" className="text-lg">Or pick from the options</h2>
          <p className="mt-1 text-sm text-slate-600">Click to switch an option on or off. Highlighted ones are part of your audience.</p>
          <div className="mt-5">
            <p className="text-sm font-medium text-ink">Industries you want to reach</p>
            <div className="mt-2"><TogglePills options={industryOptions} value={industryLabels} onChange={setIndustries} ariaLabel="Industries you want to reach" after={(o) => <IndustryFitTip label={o} />} /></div>
          </div>
          <div className="mt-6">
            <p className="text-sm font-medium text-ink">Tools that suggest scattered client data</p>
            <p className="mt-0.5 text-xs text-slate-500">Firms using these are more likely to need us. We look for them when we read a company&apos;s website.</p>
            <div className="mt-2"><TogglePills options={toolOptions} value={c.legacy_tools_watched} onChange={(v) => setCrit({ legacy_tools_watched: v })} ariaLabel="Tools to look for" /></div>
          </div>
          <p className="mt-5 text-xs text-slate-500">Missing something? Add your own under &ldquo;Fine-Tune Audience Filters&rdquo; below.</p>
        </section>

        <section aria-labelledby="icp-current">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="icp-current" className="text-lg">Target Audience Rules</h2>
            {dirty && <span className="pill pill-warn">Unsaved changes</span>}
          </div>
          <div className="card mt-3 max-w-3xl p-5">
            <p className="text-xs font-medium text-slate-500">Right now we are looking for</p>
            <p className="mt-1.5 text-[15px] text-ink">{summarise(cfg)}</p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button onClick={save} disabled={!!busy || !dirty} className="btn-accent px-5 py-2 text-sm">{busy === "save" ? "Saving…" : "Save my audience rules"}</button>
            <button onClick={requalify} disabled={!!busy} className="btn-secondary px-4 py-2 text-sm">{busy === "requal" ? "Re-scoring…" : "Re-score my companies"}</button>
            <button onClick={reset} disabled={!!busy} className="btn-secondary px-4 py-2 text-sm">Start again from the default audience</button>
          </div>

          {errors.length > 0 && <ul className="mt-4 list-disc rounded-xl border border-rose-200 bg-rose-50 p-3 pl-7 text-sm text-rose-700">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}

          {summary && (
            <div className="card mt-4 p-5 text-sm">
              <p className="font-medium text-ink">Last re-score: {summary.total} companies scored against a minimum score of {summary.threshold}; {changed.length} changed</p>
              <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
                {summary.results.map((r) => (
                  <li key={r.id}>{r.name}: {r.error ? <span className="text-rose-600">{r.error}</span> : <>{r.before ?? "–"} to <span className="font-medium text-ink">{r.after}</span> ({r.from ?? "new"} to <span className="font-medium text-ink">{r.to}</span>)</>}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-slate-500">Companies that dropped below the minimum score keep any contacts and emails they already have for your review, and no extra contact-lookup credits are spent here. Companies that newly pass get their contact details found on the next scan.</p>
            </div>
          )}
        </section>

        <section>
          <details className="card">
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-6 py-5">
              <span className="text-sm font-semibold text-ink">Fine-Tune Audience Filters</span>
              <span className="text-xs text-slate-500">Company size, rules to skip companies, how much each factor counts, and the emails we write per industry</span>
            </summary>
            <div className="space-y-6 border-t p-6">
              <div className="flex w-fit rounded-xl border p-0.5 text-sm">
                {(["form", "json"] as const).map((v) => (
                  <button key={v} onClick={() => { if (v === "json") setJsonText(JSON.stringify(cfg, null, 2)); setView(v); }} className={`rounded-lg px-3 py-1 ${view === v ? "bg-tint font-medium text-accent-text" : "text-slate-600 hover:text-ink"}`} aria-pressed={view === v}>{v === "form" ? "Simple view" : "Advanced editor"}</button>
                ))}
              </div>

              {view === "json" ? (
                <div className="space-y-2">
                  <textarea value={jsonText} onChange={(e) => setJsonText(e.target.value)} spellCheck={false} rows={32} className="w-full rounded-lg border p-2 font-mono text-xs" />
                  <button onClick={applyJson} className="btn-secondary px-3 py-1.5 text-sm">Load into the form</button>
                  <span className="ml-2 text-xs text-slate-500">Then press &ldquo;Save my audience rules&rdquo; to check it (the scoring points must add up to 100) and apply it.</span>
                </div>
              ) : (
                <>
                  <div className="space-y-4">
                    <p className="eyebrow">Company size and location</p>
                    <Field label="Countries to target" hint="Head-office countries that fit, for example US. Used to search, to score and to rule companies out. The first one is the main one.">
                      <TagInput value={c.target_geographies} onChange={(v) => setCrit({ target_geographies: v, country: v[0] ?? c.country })} placeholder="US" ariaLabel="Countries to target" />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Fewest employees"><input type="number" min={0} value={c.min_employees} onChange={(e) => setCrit({ min_employees: num(e.target.value) })} className={input} /></Field>
                      <Field label="Most employees" hint="0 = no upper limit"><input type="number" min={0} value={c.max_employees} onChange={(e) => setCrit({ max_employees: num(e.target.value) })} className={input} /></Field>
                      <Field label="Fewest offices" hint="Offices needed for full multi-office points"><input type="number" min={0} value={c.min_locations} onChange={(e) => setCrit({ min_locations: num(e.target.value) })} className={input} /></Field>
                      <Field label="Lowest revenue ($M)" hint="Revenue must be above this"><input type="number" min={0} value={c.min_revenue_usd_m} onChange={(e) => setCrit({ min_revenue_usd_m: num(e.target.value) })} className={input} /></Field>
                      <Field label="Highest revenue ($M)" hint="0 = no upper limit"><input type="number" min={0} value={c.max_revenue_usd_m} onChange={(e) => setCrit({ max_revenue_usd_m: num(e.target.value) })} className={input} /></Field>
                    </div>
                  </div>

                  <div className="space-y-4 border-t pt-6">
                    <p className="eyebrow">Industries and search words</p>
                    <Field label="Industries to reach" hint="Add or remove an industry. Each one is searched for and scored as a fit.">
                      <TagInput value={industryLabels} onChange={setIndustries} placeholder="Accounting" ariaLabel="Industries to reach" />
                    </Field>
                    <Field label="Search words" hint="Steer the web search when you click Find 10 new companies.">
                      <TagInput value={c.discovery_keywords} onChange={(v) => setCrit({ discovery_keywords: v })} placeholder="tax" ariaLabel="Search words" />
                    </Field>
                    <details>
                      <summary className="cursor-pointer text-sm text-accent-text">What our emails say for each industry</summary>
                      <div className="mt-3 space-y-3">
                        {cfg.target_verticals.map((v, i) => (
                          <div key={i} className="space-y-2 rounded-xl border bg-slate-50 p-3">
                            <div className="grid gap-2 sm:grid-cols-[200px_1fr]">
                              <input value={v.key} disabled title="Internal name" className={input + " text-slate-500"} readOnly />
                              <input value={v.label} onChange={(e) => setVertical(i, { label: e.target.value })} placeholder="Industry name" className={input} />
                            </div>
                            <textarea value={v.industry_context_prompt} onChange={(e) => setVertical(i, { industry_context_prompt: e.target.value })} rows={3} className={input} />
                          </div>
                        ))}
                      </div>
                    </details>
                  </div>

                  <div className="space-y-4 border-t pt-6">
                    <p className="eyebrow">Companies to skip</p>
                    <Field label="Websites to always skip" hint="Never read and never a fit: very large firms and associations. A brand's other country sites (kpmg.ca) are skipped too.">
                      <TagInput value={c.excluded_domains} onChange={(v) => setCrit({ excluded_domains: v })} placeholder="kpmg.com" ariaLabel="Websites to always skip" />
                    </Field>
                    <Field label="Words that rule a company out" hint="A company whose name or website address contains one of these words is skipped.">
                      <TagInput value={c.excluded_keywords} onChange={(v) => setCrit({ excluded_keywords: v })} placeholder="government" ariaLabel="Words that rule a company out" />
                    </Field>
                  </div>

                  <div className="space-y-4 border-t pt-6">
                    <p className="eyebrow">Tools and lean marketing teams</p>
                    <Field label="Tools to look for" hint="Tools that suggest scattered client data. We look for these by name when we read a company's website.">
                      <TagInput value={c.legacy_tools_watched} onChange={(v) => setCrit({ legacy_tools_watched: v })} placeholder="Karbon" ariaLabel="Tools to look for" />
                    </Field>
                    <div className="max-w-xs">
                      <Field label="Biggest marketing team that still counts as lean" hint="A team this small or smaller scores as lean marketing"><input type="number" min={0} value={c.max_marketing_team_size} onChange={(e) => setCrit({ max_marketing_team_size: num(e.target.value) })} className={input} /></Field>
                    </div>
                  </div>

                  <div className="space-y-4 border-t pt-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="eyebrow">How much each factor counts</p>
                      <span className={`pill ${total === 100 ? "pill-ok" : "pill-warn"}`}>Points handed out {total}/100</span>
                    </div>
                    <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                      {cfg.qualification_metrics.map((m, i) => (
                        <label key={i} className="flex items-center justify-between gap-3 text-sm text-slate-700">
                          <span className="min-w-0" title={m.description}>{m.name || m.id}</span>
                          <input type="number" min={0} max={100} value={m.weight} onChange={(e) => setMetric(i, { weight: Number(e.target.value) })} className="w-20 shrink-0 rounded-lg border px-3 py-2 text-right text-sm" aria-label={`${m.name} points`} />
                        </label>
                      ))}
                    </div>
                    <Field label="Minimum score to count as a good fit (0 to 100)" hint="Companies at or above this score, with no rule-out, are shortlisted. Contact details are only looked up for them.">
                      <input type="number" min={0} max={100} value={cfg.pass_threshold} onChange={(e) => update({ pass_threshold: Number(e.target.value) })} className="w-28 rounded-lg border px-3 py-2 text-sm" />
                    </Field>
                    <label className="block text-sm text-slate-700">
                      <span className="font-medium text-ink">Automatic rule-outs</span> <span className="text-xs text-slate-500">(one per line; a confirmed match rules the company out whatever it scores)</span>
                      <textarea value={cfg.disqualifiers.join("\n")} onChange={(e) => update({ disqualifiers: lines(e.target.value) })} rows={4} className={input + " mt-1"} />
                    </label>
                    <details>
                      <summary className="cursor-pointer text-sm text-accent-text">Edit the scoring rules in detail (add, remove or reword a rule)</summary>
                      <div className="mt-3 space-y-3">
                        {cfg.qualification_metrics.map((m, i) => (
                          <div key={i} className="space-y-2 rounded-xl border bg-slate-50 p-3">
                            <div className="grid gap-2 sm:grid-cols-[160px_1fr_auto]">
                              <input value={m.id} onChange={(e) => setMetric(i, { id: e.target.value })} placeholder="Short name (no spaces)" className={input} />
                              <input value={m.name} onChange={(e) => setMetric(i, { name: e.target.value })} placeholder="Name" className={input} />
                              <button onClick={() => update({ qualification_metrics: cfg.qualification_metrics.filter((_, j) => j !== i) })} className="btn-secondary px-3 text-sm">Remove</button>
                            </div>
                            <input value={m.description} onChange={(e) => setMetric(i, { description: e.target.value })} placeholder="Description" className={input} />
                            <textarea value={m.evaluation_hint} onChange={(e) => setMetric(i, { evaluation_hint: e.target.value })} placeholder="How points are awarded" rows={2} className={input} />
                          </div>
                        ))}
                        <button onClick={() => update({ qualification_metrics: [...cfg.qualification_metrics, { id: "", name: "", description: "", weight: 0, evaluation_hint: "" }] })} className="btn-secondary px-3 py-1.5 text-sm">+ Add a rule</button>
                        <p className="text-xs text-slate-500">The numbers (employees, revenue, offices, team size, tools, countries) come from the sections above, so these notes never need them. Without the AI helper switched on, only the built-in rules can be scored; a custom one scores 0.</p>
                      </div>
                    </details>
                  </div>

                  <div className="space-y-2 border-t pt-6">
                    <p className="eyebrow">Job titles to contact</p>
                    <p className="text-xs text-slate-500">In priority order. Used when we look up contact details, and to decide who to email first.</p>
                    <TagInput value={cfg.target_poc_titles} onChange={(v) => update({ target_poc_titles: v })} placeholder="Managing Partner" ariaLabel="Job titles to contact" />
                  </div>
                </>
              )}
            </div>
          </details>
        </section>
      </div>
    </div>
  );
}
