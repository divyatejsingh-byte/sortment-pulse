// Back-of-envelope funnel check from the Dec 4 advisor call: does the cost of enriching and nurturing pay back at a realistic deal size?
// Pure maths, no network, no database. Every input is typed in by a person; the defaults are the advisor's worked example, not Sortment data.

export interface FunnelInput { costPerEmail: number; emails: number; calls: number; deals: number; dealValue: number }
export interface FunnelResult {
  totalCost: number; costPerCall: number | null; costPerDeal: number | null;
  /** Smallest first-year deal that covers the whole spend. null when there are no deals to spread it over. */
  breakEvenDeal: number | null;
  verdict: "pays" | "short" | "no-deals" | "invalid";
  revenue: number; net: number;
}

const ok = (n: number) => Number.isFinite(n) && n >= 0;

export function funnelCheck(i: FunnelInput): FunnelResult {
  if (![i.costPerEmail, i.emails, i.calls, i.deals, i.dealValue].every(ok) || i.calls > i.emails || i.deals > i.calls) {
    return { totalCost: 0, costPerCall: null, costPerDeal: null, breakEvenDeal: null, verdict: "invalid", revenue: 0, net: 0 };
  }
  const totalCost = i.costPerEmail * i.emails;
  const revenue = i.deals * i.dealValue;
  const costPerCall = i.calls > 0 ? totalCost / i.calls : null;
  const costPerDeal = i.deals > 0 ? totalCost / i.deals : null;
  return {
    totalCost, costPerCall, costPerDeal, breakEvenDeal: costPerDeal, revenue, net: revenue - totalCost,
    verdict: i.deals === 0 ? "no-deals" : revenue >= totalCost ? "pays" : "short",
  };
}

/** The advisor's example: $10 per email to enrich and nurture, 1,000 emails, 10 calls, 1 deal. */
export const EXAMPLE: FunnelInput = { costPerEmail: 10, emails: 1000, calls: 10, deals: 1, dealValue: 10000 };
