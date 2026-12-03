// Sortment default ICP. On first run it is copied into the IcpConfig table; after that the DB row, edited in the
// "ICP & Matrix Config" tab, is the single source of truth for scoring, discovery, exclusions and contact search.
// "Reset to Sortment Default ICP" restores this file. Nothing below is read directly by the app once it is saved.

export interface IcpVertical {
  key: string;
  label: string;
  industry_context_prompt: string;
}
export interface IcpMetric {
  id: string;
  name: string;
  description: string;
  weight: number;
  evaluation_hint: string;
}

/** The numeric and list rules behind the ICP. Industry searches start from these and may override a few per search. */
export interface IcpCriteria {
  min_revenue_usd_m: number; // USD millions; revenue must be above this
  max_revenue_usd_m: number; // USD millions; 0 = no upper limit
  min_employees: number;
  max_employees: number; // 0 = no upper limit
  country: string; // primary geography (always the first of target_geographies), "US" for the United States
  target_geographies: string[]; // headquarters countries that fit, e.g. ["US"]
  min_locations: number; // offices/locations for full "multi-location" points
  max_marketing_team_size: number; // "lean marketing" = at most this many marketers
  legacy_tools_watched: string[]; // tools whose presence signals fragmented data (looked for on sites and by the extractor)
  discovery_keywords: string[]; // steer Hunter Discover, Serper and Gemini searches
  excluded_domains: string[]; // never scanned, never scored as a fit (mega-firms, associations)
  excluded_keywords: string[]; // companies whose name or domain contains one of these are skipped
}

export const DEFAULT_CRITERIA: IcpCriteria = {
  min_revenue_usd_m: 20,
  max_revenue_usd_m: 0,
  min_employees: 50,
  max_employees: 2500,
  country: "US",
  target_geographies: ["US"],
  min_locations: 2,
  max_marketing_team_size: 4,
  legacy_tools_watched: ["Karbon", "TaxDome", "Clio", "ServiceTitan", "Mailchimp", "HubSpot", "CCH", "QuickBooks"],
  discovery_keywords: ["accounting", "tax", "audit", "advisory", "bookkeeping", "CPA", "compliance", "legal"],
  excluded_domains: ["kpmg.com", "deloitte.com", "pwc.com", "ey.com", "bdo.com", "rsmus.com", "aicpa-cima.com"],
  excluded_keywords: ["government", "university", "nonprofit", "association"],
};

export interface IcpRules {
  criteria?: IcpCriteria;
  target_verticals: IcpVertical[];
  target_poc_titles: string[];
  qualification_metrics: IcpMetric[];
  disqualifiers: string[];
  pass_threshold: number;
}

export const DEFAULT_ICP: IcpRules = {
  criteria: DEFAULT_CRITERIA,
  target_verticals: [
    {
      key: "accounting",
      label: "Accounting",
      industry_context_prompt:
        "Accounting and bookkeeping firms (often multi-office or roll-ups): client lists live per office in TaxDome/Karbon/QuickBooks/spreadsheets. Sortment unifies them without migration and runs advisory cross-sell and renewal outreach so off-season isn't dead time.",
    },
    {
      key: "taxation",
      label: "Taxation",
      industry_context_prompt:
        "Tax preparation and tax-advisory firms: clients go quiet after filing season and a second 'advisory' list in a spreadsheet goes stale. Sortment builds the client profile from the data they already have (CCH/TaxDome/email) so advisory and next-season offers reach the right clients without a second list.",
    },
    {
      key: "legal",
      label: "Legal",
      industry_context_prompt:
        "Law firms and legal service providers: leads and past clients sit in Clio/MyCase/intake tools and email. Sortment runs intake follow-up, matter-based lifecycle outreach and client reactivation on the existing data with zero migration, and syncs high-value client profiles to Meta/Google.",
    },
    {
      key: "compliance",
      label: "Compliance",
      industry_context_prompt:
        "Compliance, entity-filing and regulatory services: customers drop off during intake and miss annual-report or registered-agent renewals. Sortment triggers lifecycle follow-ups off the order and filing data they already have, with no migration.",
    },
    {
      key: "other",
      label: "Other",
      industry_context_prompt: "Lifecycle outreach built on the customer data they already have, with zero migration.",
    },
  ],
  target_poc_titles: ["Managing Partner", "Chief Marketing Officer", "VP Marketing", "Director of Marketing", "Head of Growth", "COO", "Operating Partner"],
  // The numbers (headcount, revenue, locations, team size, tools, geographies) come from `criteria` above and are given to the scorer
  // as rules, so the hints below stay generic and never go stale when you edit a number.
  qualification_metrics: [
    {
      id: "industry_fit",
      name: "Industry fit",
      description: "Does it operate in one of the target industries?",
      weight: 20,
      evaluation_hint:
        "Full points for a firm whose core business is one of the target industries. About half for a clearly adjacent business (payroll, advisory, entity formation, legal tech services). Zero otherwise.",
    },
    {
      id: "geography_fit",
      name: "In a target geography",
      description: "Headquartered in one of the target geographies.",
      weight: 10,
      evaluation_hint: "Full points if headquartered in a target geography. Zero if headquartered elsewhere. If unknown, about 50%, and say so.",
    },
    {
      id: "headcount_in_range",
      name: "Headcount in range",
      description: "Employee count between the minimum and maximum.",
      weight: 15,
      evaluation_hint:
        "Full points if the employee count is within the allowed range (a maximum of 0 means no upper limit). Zero if confirmed outside it. If unknown, about 40%, and say so.",
    },
    {
      id: "revenue_in_range",
      name: "Revenue in range",
      description: "Annual revenue above the minimum (and under the maximum, if one is set).",
      weight: 10,
      evaluation_hint:
        "Full points if revenue is stated or reliably reported inside the allowed range. Zero if confirmed outside it. If revenue is unknown, award about 35% and say so; never invent a figure.",
    },
    {
      id: "multi_location",
      name: "Multiple locations",
      description: "Operates from at least the minimum number of offices or locations.",
      weight: 15,
      evaluation_hint:
        "Full points at or above the minimum number of locations. About half at one fewer. Zero if a single location. If the location count is unknown, award 0 and say so.",
    },
    {
      id: "lean_marketing",
      name: "Lean marketing team",
      description: "A small marketing team, at most the allowed size.",
      weight: 10,
      evaluation_hint:
        "Full points if the text shows a marketing team at or under the allowed size, or no dedicated marketing team. About 40% if there is no marketing signal at all. Zero if the team is clearly larger.",
    },
    {
      id: "legacy_tool_detected",
      name: "Legacy tools in use",
      description: "Uses one of the watched legacy tools, a sign of fragmented client data.",
      weight: 10,
      evaluation_hint:
        "Full points if any watched tool is named in the evidence; about 60% if the stack is clearly spreadsheet or fragmented but names no watched tool. Zero if no tool signal. Absence of evidence is not proof.",
    },
    {
      id: "growth_or_ma_signal",
      name: "Growth or M&A signal",
      description: "Recent acquisition, private-equity backing or expansion.",
      weight: 10,
      evaluation_hint: "Full points for a recent acquisition, PE backing or roll-up. About 60% for expansion (new offices, or open roles in marketing outreach, lifecycle, email/SMS, growth or market research). Zero if no signal.",
    },
  ],
  disqualifiers: [
    "Not in a target industry",
    "Headquartered outside the target geographies",
    "Confirmed employee count outside the allowed range",
    "Confirmed annual revenue outside the allowed range",
  ],
  pass_threshold: 70,
};

/** The metric set shipped before this version. A saved config that still matches it exactly was never edited, so it is upgraded automatically. */
export const LEGACY_DEFAULT_METRICS = "industry_fit:30,revenue:30,headcount:20,us_based:20";
