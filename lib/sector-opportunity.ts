// Attack order: turns the industry map (fit x competition) into the opportunity map the Dec 4 advisor call asked for.
// Pure TypeScript, no network, no database, no AI. Census counts are real (SUSB 2021); anything modelled is in ASSUMPTIONS and labelled as such.
import susb from "./data/susb-2021.json";
import { BRACKETS, DEFAULT_ASSUMPTIONS, type SectorId } from "./us-market-sizing";
import type { NicheResult } from "../config/industry-map";
import { csvCell } from "./csv";
import type { IndustryLearning } from "./experiment-stats";

/** Every modelled threshold in one place. Change here, the screen and the docs follow. */
export const ASSUMPTIONS = {
  /** Ability to pay: a band passes when one year of Sortment costs at most this share of the band's modelled revenue. */
  payMaxShare: 0.05,
  /** Attack-order score is opportunity x these multipliers. */
  unprovenDemandFactor: 0.8, // no tracked competitor AND no Census count: silence may mean no demand
  noItBuyerFactor: 0.85,     // an IT/tech buyer is rare in this industry
  attackMin: 55,             // score needed to attack first (and demand must be evidenced)
  testMin: 40,
  top: 0.2,                  // "80-20" test: share of the modelled revenue pool held by the largest 20% of firms
};

/** Industries we hold real Census firm counts for. Other industries are shown as "not sized" rather than guessed. */
export const CENSUS_OF: Record<string, SectorId> = { accounting: "5412", law: "5411" };

/** Analyst hypothesis (not data): is there usually an IT / tech buyer at a firm of this kind? Confirm on discovery calls. */
export type ItBuyer = "likely" | "sometimes" | "rare";
export const IT_BUYER: Record<string, ItBuyer> = {
  accounting: "sometimes", law: "likely", entity: "rare", home: "rare", pe: "likely", medspa: "rare", hospitality: "sometimes", insurance: "sometimes",
  dental: "rare", vet: "rare", property: "sometimes", auto: "rare", fitness: "rare", consumer: "likely", ecom: "likely", saas: "likely", enterprise: "likely",
};

type Cell = [number, number];
const DATA = (susb as unknown as { data: Record<string, Record<string, { total: Cell; b: Record<string, Cell> }>> }).data;

/** Size bands aligned to Census brackets, so no bracket is split. */
export const BANDS = [
  { key: "20-49", label: "20 to 49 staff", lo: 20, hi: 49 },
  { key: "50-299", label: "50 to 299 staff", lo: 50, hi: 299 },
  { key: "300+", label: "300+ staff", lo: 300, hi: 99999 },
] as const;

export interface BandResult { key: string; label: string; firms: number; firmShare: number; poolShare: number; payShare: number; canPay: boolean }
export interface CensusSizing {
  sector: SectorId; firms20: number; bands: BandResult[];
  /** Share of the modelled revenue pool held by the largest 20% of firms. */
  topShare: number; shape: string;
  entry: BandResult | null;
}

/** Modelled revenue per firm in a bracket = midpoint headcount x revenue per employee (assumption, not Census). */
function sizeCensus(sector: SectorId): CensusSizing | null {
  const us = DATA[sector]?.US;
  if (!us) return null;
  const rpe = DEFAULT_ASSUMPTIONS.revenuePerEmployee[sector];
  const rows = BRACKETS.map((b) => ({ b, firms: us.b[b.key]?.[0] ?? 0, mid: b.hi >= 9999 ? b.lo : (b.lo + b.hi) / 2 })).filter((r) => r.firms > 0);
  const firms20 = rows.reduce((a, r) => a + r.firms, 0);
  const pool = rows.reduce((a, r) => a + r.firms * r.mid * rpe, 0);
  if (!firms20 || !pool) return null;

  const bands: BandResult[] = BANDS.map((band) => {
    const rs = rows.filter((r) => r.b.lo >= band.lo && r.b.hi <= band.hi);
    const firms = rs.reduce((a, r) => a + r.firms, 0);
    const revenueAtFloor = band.lo * rpe;
    const payShare = DEFAULT_ASSUMPTIONS.acv / revenueAtFloor;
    return { key: band.key, label: band.label, firms, firmShare: firms / firms20, poolShare: rs.reduce((a, r) => a + r.firms * r.mid * rpe, 0) / pool, payShare, canPay: payShare <= ASSUMPTIONS.payMaxShare };
  });

  // Walk from the largest firms down until 20% of firms are covered (linear inside a bracket).
  let need = firms20 * ASSUMPTIONS.top, held = 0;
  for (const r of [...rows].reverse()) {
    const take = Math.min(need, r.firms);
    held += take * r.mid * rpe; need -= take;
    if (need <= 0) break;
  }
  const topShare = held / pool;
  const shape = topShare >= 0.8 ? "Concentrated: the largest 20% of firms hold 80%+ of the revenue" : topShare >= 0.6 ? "Leaning to the large firms" : "Spread out: no small group holds most of the revenue";
  const entry = bands.filter((b) => b.canPay && b.firms > 0).sort((a, b) => b.firms - a.firms)[0] ?? null;
  return { sector, firms20, bands, topShare, shape, entry };
}

export type Verdict = "attack" | "test" | "hold";
export interface Touch { step: string; who: string; how: string; when: string }
export interface AttackRow {
  niche: NicheResult;
  census: CensusSizing | null;
  itBuyer: ItBuyer;
  /** Plain-language risks, shown next to the row. */
  risks: string[];
  score: number;
  verdict: Verdict;
  hypothesis: string;
  /** Persona-layered touch plan: the champion first, then the people around them, then the decision-maker. */
  touches: Touch[];
}

/** Multi-touch plan from the advisor call. Roles are generic on purpose: the real names come from Step 04, and a person approves every message. */
function touchPlan(itBuyer: ItBuyer): Touch[] {
  return [
    { step: "1. Evangelist", who: "The person who feels the pain most, usually a marketing or operations lead", how: "A short LinkedIn message about one problem you can see in their data", when: "First" },
    { step: "2. Influencers", who: itBuyer === "rare" ? "Operations and finance leads around the evangelist" : "The IT or data lead and other people on their team", how: "Light-touch ads or a short note, so the topic comes up inside the firm before any pitch", when: "If the evangelist has not replied" },
    { step: "3. Decision-maker", who: "The owner, managing partner or head of the firm", how: "A short, specific email that closes the loop, ideally after the team has already heard of it", when: "Last, once the topic is warm" },
  ];
}

const STRONGEST: Record<string, string> = {
  "Recurring customer volume": "repeat clients and renewals",
  "Multi-location / multi-brand": "offices or brands that each keep their own list",
  "Lean marketing team": "a very small marketing team",
  "Data fragmentation": "client data split across several tools",
};

/** Builds the attack order from the live industry map. Higher score first. */
export function attackOrder(niches: NicheResult[], factors: readonly { label: string }[]): AttackRow[] {
  const rows = niches.map((n): AttackRow => {
    const census = CENSUS_OF[n.key] ? sizeCensus(CENSUS_OF[n.key]) : null;
    const itBuyer = IT_BUYER[n.key] ?? "sometimes";
    const noCompetitors = n.present.length === 0;
    const demandEvidenced = !noCompetitors || !!census;
    const risks: string[] = [];
    if (noCompetitors) risks.push(census
      ? `No tracked competitor sells here. The Census counts ${census.firms20.toLocaleString("en-US")} firms, so the buyers exist, but nobody tracked has proven they pay for this.`
      : "No tracked competitor sells here and we hold no Census count for this industry. That can mean untapped, or that nobody wants it. Prove demand before investing.");
    if (itBuyer === "rare") risks.push("An IT or tech buyer is rare here, so expect the pitch to go to a marketing or operations owner.");
    if (census && !census.entry) risks.push("Even at their smallest size band these firms fail the ability-to-pay test.");

    let score = n.opportunity;
    if (!demandEvidenced) score *= ASSUMPTIONS.unprovenDemandFactor;
    if (itBuyer === "rare") score *= ASSUMPTIONS.noItBuyerFactor;
    score = Math.round(score);
    const verdict: Verdict = score >= ASSUMPTIONS.attackMin && demandEvidenced ? "attack" : score >= ASSUMPTIONS.testMin ? "test" : "hold";

    const best = n.fit.map((v, i) => ({ v, label: factors[i].label })).sort((a, b) => b.v - a.v)[0];
    const parts = [`Lead with ${STRONGEST[best.label] ?? best.label.toLowerCase()}, working on top of ${n.stack.slice(0, 3).join(", ")} with nothing to move.`];
    if (census?.entry) parts.push(`Start with ${census.entry.label} firms (${census.entry.firms.toLocaleString("en-US")} in the US).`);
    parts.push(demandEvidenced ? "Run two or three strategies side by side (a pricing hook timed a few months before their renewal if you know it, a data hook, and a news hook) and log which gets replies." : "Run a small test batch first to see if anyone responds before building more.");
    return { niche: n, census, itBuyer, risks, score, verdict, hypothesis: parts.join(" "), touches: touchPlan(itBuyer) };
  });
  return rows.sort((a, b) => b.score - a.score || b.niche.fitScore - a.niche.fitScore);
}

const LABEL: Record<Verdict, string> = { attack: "Attack first", test: "Test next", hold: "Hold" };

/** Up to three plain sentences on what to do now: the best industry, the main risk to clear, and whether anything has been logged yet. */
export function nextMove(rows: AttackRow[], learned: Record<string, IndustryLearning> = {}): string[] {
  const top = rows.find((r) => r.verdict === "attack") ?? rows.find((r) => r.verdict === "test");
  if (!top) return ["No industry clears the bar yet. Refresh the competitors, or add a Census count for the industries you care about."];
  const name = top.niche.label;
  const out = [`${top.verdict === "attack" ? "Go first at" : "Best candidate to test:"} ${name} (score ${top.score}).${top.census?.entry ? ` Start with ${top.census.entry.label} firms.` : ""}`];
  if (top.risks.length) out.push(`Clear this first: ${top.risks[0]}`);
  const l = learned[top.niche.key];
  out.push(!l ? `Nothing is logged for ${name} yet. Add an experiment below so the next round starts from evidence.` : l.enough ? `Logged so far: ${l.sent} sent, ${l.replies} replied. Compare it with the other industries before widening.` : `Only ${l.sent} messages logged, which is too early to judge. Keep going before you decide.`);
  return out;
}

/** The attack order as CSV text (formula-safe). Percentages are formatted, nothing is invented: unsized industries stay blank. */
export function attackCsv(rows: AttackRow[]): string {
  const head = ["Rank", "Industry", "Verdict", "Score", "Opportunity", "Fit", "Tracked competitors", "US firms with 20+ staff (Census)", "Largest 20% hold (modelled)", "Start band (modelled)", "IT buyer (hypothesis)", "Risks", "Strategy to test"];
  const lines = rows.map((r, i) => [
    String(i + 1), r.niche.label, LABEL[r.verdict], String(r.score), String(r.niche.opportunity), String(r.niche.fitScore), String(r.niche.present.length),
    r.census ? String(r.census.firms20) : "", r.census ? `${Math.round(r.census.topShare * 100)}%` : "", r.census?.entry?.label ?? "", r.itBuyer, r.risks.join(" | "), r.hypothesis,
  ].map(csvCell).join(","));
  return [head.map(csvCell).join(","), ...lines].join("\n");
}
