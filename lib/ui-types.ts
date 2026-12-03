/** Shapes the screens share (what /api/companies returns, and what the demo dataset is converted into). */

export interface Breakdown { metrics: { id: string; name: string; points: number; max: number; reason: string }[]; disqualifiers: { rule: string; reason: string }[]; threshold: number }

export interface Funnel {
  stages: { key: string; reached: number; current: number; delta7: number }[];
  rates: { scrapedToQualified: number | null; qualifiedToContacted: number | null; contactedToConverted: number | null };
  dealValue: number;
  byVertical: { key: string; label: string; counts: number[] }[];
  bySource: { key: string; label: string; counts: number[] }[];
}

import type { HiringSignal } from "./hiring-signals";

/** One citable source behind a claim in an email (demo records carry their own). */
export interface DemoSource { kind: string; title: string; url: string; quote: string }
/** A recent, quotable trigger about the firm (office opening, lateral hire, merger...). */
export interface DemoGrowth { kind: string; headline: string; date: string | null; quote: string; url: string }

export interface Company {
  id: string; name: string; domain: string; vertical: string | null; estimatedLocations: number | null;
  headcountBand: string | null; marketingTeamSize: string | null; detectedTools: string[]; newsHook: string | null;
  icpScore: number | null; shortlistStatus: string | null; rationale: string | null; rejected: boolean;
  scoreBreakdown: Breakdown | null; painSignals: string[]; hunterEnrichedAt: string | null;
  analyzedAt: string | null;
  hqCountry: string | null; employeeCount: number | null; revenueUsdM: number | null; revenueBasis: string | null;
  grounded: Record<string, { quote: string; sources: { title: string; uri: string }[] }> | null;
  hasDataWarehouse: string | null; dataWarehouseNote: string | null;
  source: string; customContext: string | null; manuallyQualified: boolean;
  /** Marketing outreach / lifecycle / email-SMS / growth / market-research openings read from the careers page. Empty when none were seen. */
  hiringSignals?: HiringSignal[];
  /** The person picked this company in Step 03 to work on in Step 04. */
  outreachQueued?: boolean;
  sectorKey: string | null;
  stage: string; conversionNote: string | null; estimatedDealValue: number | null; contactedAt: string | null; convertedAt: string | null;
  snapshots: { id: string; url: string; kind: string; scrapedAt: string; locationCount: number | null; openRoles: number | null; excerpt: string }[];
  contacts: { id: string; name: string; role: string | null; email: string; verificationStatus: string; confidence: number | null; source: string; isPrimary: boolean }[];
  draft: null | {
    contactId?: string | null; subject: string; body: string; industryAngle: string | null; competitorUsed: string | null; clientHook: string | null; evidenceUrls: string[];
    source: string; humanVerified: boolean; queued: boolean; sentAt: string | null; sendMode: string | null;
  };
  /** Present only on records from the verified demo dataset. */
  demo?: { hq: string; sources: DemoSource[]; growth: DemoGrowth[]; practiceAreas: string[]; /** Office cities found on the firm's own pages, each with its state. */ officePlaces: { city: string; state: string }[]; /** The states of those offices plus the headquarters state when a checked page states it. */ officeStates: string[] };
}
