"use client";

import { useMemo, useState } from "react";
import { EXAMPLE, funnelCheck, type FunnelInput } from "../lib/unit-economics";

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const FIELDS: { key: keyof FunnelInput; label: string; hint: string; prefix?: string }[] = [
  { key: "costPerEmail", label: "Cost to find and nurture one contact", hint: "Data, tools and time for one email address", prefix: "$" },
  { key: "emails", label: "Emails sent", hint: "How many contacts you reach" },
  { key: "calls", label: "Calls booked", hint: "Out of those emails" },
  { key: "deals", label: "Deals won", hint: "Out of those calls" },
  { key: "dealValue", label: "First-year value of a deal", hint: "What one customer pays in year one", prefix: "$" },
];

/** Does the funnel pay back? Starts from the advisor's example; every figure is typed in by you, nothing here is Sortment data. */
export default function UnitEconomics({ logged }: { logged?: { sent: number; calls: number; deals: number } }) {
  const [v, setV] = useState<Record<keyof FunnelInput, string>>({ costPerEmail: "10", emails: "1000", calls: "10", deals: "1", dealValue: "10000" });
  const r = useMemo(() => funnelCheck(Object.fromEntries(FIELDS.map((f) => [f.key, v[f.key].trim() === "" ? NaN : Number(v[f.key])])) as unknown as FunnelInput), [v]);

  return (
    <div className="mt-5 rounded-2xl border bg-surface p-5">
      <h4 className="text-sm font-semibold text-ink">Does the funnel pay back?</h4>
      <p className="mt-1 max-w-3xl text-sm leading-relaxed text-meta">A quick check before you spend on enrichment. The numbers start as the advisor&apos;s example ({usd(EXAMPLE.costPerEmail)} per email, {EXAMPLE.emails.toLocaleString("en-US")} emails, {EXAMPLE.calls} calls, {EXAMPLE.deals} deal). Replace them with your own.</p>
      {logged && logged.sent > 0 && (
        <button onClick={() => setV({ ...v, emails: String(logged.sent), calls: String(logged.calls), deals: String(logged.deals) })} className="btn-secondary mt-3 px-3 py-1.5 text-xs">
          Use my logged results ({logged.sent} sent, {logged.calls} calls, {logged.deals} deals)
        </button>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {FIELDS.map((f) => (
          <label key={f.key} className="block text-xs" title={f.hint}>
            <span className="font-medium text-slate-700">{f.label}</span>
            <span className="mt-1 flex items-center rounded-xl border bg-white px-2.5 py-1.5 focus-within:border-accent">
              {f.prefix && <span className="mr-1 text-meta">{f.prefix}</span>}
              <input inputMode="decimal" value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} className="w-full bg-transparent text-sm tabular-nums outline-none" />
            </span>
          </label>
        ))}
      </div>
      <div className="mt-4 rounded-xl border bg-slate-50 p-4 text-sm text-slate-700">
        {r.verdict === "invalid" && <span className="text-amber-700">Check the numbers: use whole figures, and keep calls under emails and deals under calls.</span>}
        {r.verdict !== "invalid" && (
          <div className="grid gap-3 sm:grid-cols-4">
            <div><div className="text-xl font-semibold tabular-nums text-ink">{usd(r.totalCost)}</div><div className="text-[11px] text-meta">Total spend</div></div>
            <div><div className="text-xl font-semibold tabular-nums text-ink">{r.costPerCall === null ? "n/a" : usd(r.costPerCall)}</div><div className="text-[11px] text-meta">Cost per call</div></div>
            <div><div className="text-xl font-semibold tabular-nums text-ink">{r.breakEvenDeal === null ? "n/a" : usd(r.breakEvenDeal)}</div><div className="text-[11px] text-meta">Each deal must be worth at least this</div></div>
            <div><div className={`text-xl font-semibold tabular-nums ${r.net >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{r.net >= 0 ? "+" : "-"}{usd(Math.abs(r.net))}</div><div className="text-[11px] text-meta">Net in year one</div></div>
          </div>
        )}
        {r.verdict === "pays" && <p className="mt-3 text-xs">At these numbers the funnel pays back in year one.</p>}
        {r.verdict === "short" && <p className="mt-3 text-xs text-amber-700">At these numbers the deals do not cover the spend. Raise the deal value, cut the cost per contact, or improve the call and deal rates.</p>}
        {r.verdict === "no-deals" && <p className="mt-3 text-xs text-amber-700">No deals yet, so there is nothing to spread the spend over. Many outbound teams skip enrichment and go broad and cheap instead. Both are valid; the cost is just made explicit here.</p>}
      </div>
    </div>
  );
}
