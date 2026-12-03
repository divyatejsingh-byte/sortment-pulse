// Where each company fact came from, so the screen can say "Verified source" or "AI-synthesized estimate" honestly.
// Pure TypeScript (no server imports). Rules are deliberately conservative: a fact is "verified" only when we can point to a page,
// document or database it was read from; anything the AI worked out or scored is an estimate.
import type { Company } from "./ui-types";
import type { HiringSignal } from "./hiring-signals";

export interface Prov { kind: "verified" | "estimate"; source: string; url?: string | null; note?: string }

const snap = (c: Company, kinds: string[]) => c.snapshots.find((s) => kinds.includes(s.kind) && s.url);
const demoSrc = (c: Company, kinds: string[]) => c.demo?.sources.find((s) => kinds.includes(s.kind));
const site = (c: Company) => `https://${c.domain}`;

export const websiteProv = (c: Company): Prov => ({ kind: "verified", source: c.demo ? "Firm's own website" : "Company website", url: site(c), note: "The address this company was found and read at." });

export function employeesProv(c: Company): Prov | null {
  if (c.employeeCount == null) return null;
  const g = c.grounded?.employee_count?.sources?.[0];
  if (g?.uri) return { kind: "verified", source: g.title || "Third-party page found by Google Search", url: g.uri, note: "A third-party figure, kept only because a matching quote was found on that page." };
  if (c.demo) { const s = demoSrc(c, ["about"]); return { kind: "verified", source: "Firm's own page (checked)", url: s?.url ?? site(c), note: s ? `Quote: "${s.quote.slice(0, 140)}"` : undefined }; }
  const s = snap(c, ["about", "home"]);
  return { kind: "verified", source: "Company website", url: s?.url ?? site(c), note: "Kept only because the figure was quoted from the page text." };
}

export function revenueProv(c: Company): Prov | null {
  if (c.revenueUsdM == null) return null;
  const g = c.grounded?.revenue?.sources?.[0];
  if (g?.uri) return { kind: "verified", source: g.title || "Third-party page found by Google Search", url: g.uri, note: "A third-party estimate, not stated by the company itself." };
  if (c.demo) { const s = demoSrc(c, ["press"]); return { kind: "verified", source: "Published revenue figure (checked)", url: s?.url ?? null, note: "A published figure, not a company statement." }; }
  if (c.revenueBasis === "stated") return { kind: "verified", source: "Company website", url: snap(c, ["about", "home"])?.url ?? site(c), note: "Stated by the company." };
  return { kind: "estimate", source: "third-party or inferred figure", note: "Not stated by the company. Treat as a rough size." };
}

export function locationProv(c: Company): Prov | null {
  if (c.estimatedLocations == null && !c.demo?.hq) return null;
  if (c.demo) { const s = demoSrc(c, ["offices", "press"]); return { kind: "verified", source: "Firm's own offices page (checked)", url: s?.url ?? site(c) }; }
  const s = snap(c, ["locations"]);
  if (s) return { kind: "verified", source: "Company locations page", url: s.url };
  return { kind: "estimate", source: "counted from site text by AI", note: "No locations page was saved for this company, so the office count is inferred from other pages." };
}

/** The fit score and the reasons behind it. Live scores are written by Gemini from the facts; demo scores follow fixed rules over verified records. */
export function fitProv(c: Company): Prov {
  if (c.demo) return { kind: "verified", source: "fixed scoring rules over verified records", note: "Every point comes from a checked source, using the same eight criteria as Live Mode." };
  return { kind: "estimate", source: "Gemini scored the facts against your criteria", note: "The facts underneath are read from the company's pages. The score and the reasons are the AI's judgement." };
}

export function toolsProv(c: Company): Prov | null {
  if (!c.detectedTools.length) return null;
  if (c.demo) { const s = demoSrc(c, ["careers"]); return { kind: "verified", source: "Public page naming the tool (checked)", url: s?.url ?? null }; }
  const s = snap(c, ["careers", "home", "about"]);
  return { kind: "verified", source: "Named on the company's site", url: s?.url ?? site(c) };
}

export function newsProv(c: Company): Prov | null {
  if (!c.newsHook) return null;
  const m = c.newsHook.match(/\((https?:\/\/[^)\s]+)\)/);
  if (m) return { kind: "verified", source: "News or press page", url: m[1] };
  const s = snap(c, ["news"]);
  return s ? { kind: "verified", source: "Company news page", url: s.url } : { kind: "estimate", source: "summarised by AI", note: "No news page address was saved with this summary." };
}

export const painProv = (): Prov => ({ kind: "estimate", source: "inferred by AI from the pages", note: "Short phrases the AI drew from the company's text. They show a likely problem, not a stated one." });

export const hiringProv = (h: HiringSignal): Prov => ({ kind: "verified", source: "Company careers page", url: h.url, note: "This job title is written on the careers page." });
