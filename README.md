# Sortment Outbound & Marketing Engine

Next.js (App Router) + Prisma/SQLite + Gemini + Hunter.io + Resend, with a human-in-the-loop review workbench.

> **New here (or using an AI assistant)?** Start with [`CLAUDE.md`](CLAUDE.md), then [`docs/VISION.md`](docs/VISION.md) (why), [`docs/PROCESS.md`](docs/PROCESS.md) (how we work) and [`docs/CONTEXT.md`](docs/CONTEXT.md) (how it is built, plus a change log). They are kept current with every change.

## Run

```bash
npm install
npx prisma generate && npx prisma db push   # or: npm run setup
cp .env.example .env                        # add keys (all optional for a first run)
npm run dev                                 # http://localhost:3000
```

Open the app → **Seed 5 sample companies** → **Run pipeline** → review leads on the right.

## Modes (no keys needed to test)

| Service | With key | Without key |
|---|---|---|
| Gemini | Structured-output analysis + drafting (`GEMINI_API_KEY`) | Heuristic mock analyzer/drafter |
| Hunter | Live domain-search → email-finder → email-verifier (`HUNTER_API_KEY`) | Deterministic mock contacts; `HUNTER_TEST_MODE=true` uses `test-api-key`, falling back to mock if the call fails |
| Resend | Real plain-text send (`RESEND_API_KEY`, `RESEND_FROM`) | **Dry run**: marks sent, emails nothing (UI says so) |

Header chips show the active mode for each.

## Modules

| Module | Where |
|---|---|
| Scraper (Cheerio + Google News RSS; seed domains or vertical queries) | `lib/scraper.ts`, `scripts/scraper.ts`, `POST /api/scrape` |
| Gemini parse / score / shortlist | `lib/analyze.ts`, `POST /api/analyze` |
| Hunter discovery + verification | `lib/hunter.ts`, `POST /api/enrich-contacts` |
| Email drafter (industry + client context) | `lib/draft.ts`, `POST /api/draft-email` (PATCH saves edits) |
| HITL dashboard | `app/page.tsx` |
| Send guard | `POST /api/send` |

CLI: `npx tsx scripts/scraper.ts example.com` or `npx tsx scripts/scraper.ts --query "multi-location HVAC companies"`.

## Safety guarantees

- `/api/send` reads state from the DB (never the request body) and refuses unless `draft.humanVerified === true` and the recipient's `verification_status !== "invalid"`. Rejected and already-sent leads are also blocked.
- Editing or regenerating a draft clears approval, so the exact text sent is the text a human approved.
- `icp_score` is recomputed server-side as the sum of the configured metric scores (each clamped to its weight), and `shortlisted` requires `>= pass_threshold` (default 70) and no disqualifier.

## Notes

- Seed companies and their pages are fictional sample data.
- Playwright is not used; the scraper uses `fetch` + Cheerio, so JS-rendered sites may return thin text.
- To use Postgres/Supabase, change `provider` and `DATABASE_URL` in `prisma/schema.prisma` and `.env`.

## Daily batches (100 companies/day)

1. Queue domains: `POST /api/queue {"domains": ["a.com", "b.com"]}` (or the "Add domains to queue" button). Each domain can be queued once, ever; invalid and already-analyzed domains are skipped.
2. Schedule `GET|POST /api/cron/daily-batch` (e.g. every 10 minutes). Each call is time-boxed (`BATCH_BUDGET_MS`) and resumable. It claims queued domains up to the remaining daily cap (`BATCH_DAILY_LIMIT`, one `batch_jobs` row per UTC day), 3 at a time, with 2-5 s random delays, rotating User-Agents, and exponential backoff on 429/503. Self-hosted alternative: `npm run worker`.
3. Per domain: `queued → scraping → parsed → enriched → ready_for_review` (or `failed` after 3 attempts, with 5/10 min retry gates). Rejected leads stop at `parsed`.

Credit protection (enforced server-side): domains are deduped before scraping and before Hunter (`hunterEnrichedAt`); Hunter is only called when `icp_score >= pass_threshold` and not disqualified; already-verified emails are reused; optional `HUNTER_DAILY_CREDIT_LIMIT`. The header counter shows live credits spent today (UTC). Contacts verified `invalid` or `unknown` are quarantined: "Approve & Send" is disabled and `/api/send` refuses them (only `valid`/`accept_all` can be sent).

## Configurable ICP

Verticals (with email context prompts), target POC titles, scoring metrics + weights (must total 100), disqualifiers and the pass threshold live in the `IcpConfig` table, seeded from `config/icp-rules.ts`. Edit them in the "ICP & Matrix Config" tab, then click "Re-Run Qualification on All Scraped Leads" (`POST /api/companies/requalify`) to re-score stored facts without re-scraping or calling Hunter. Analysis is two-stage: Gemini extracts neutral facts first (stored on the company), then scores them against the active rules.

## Custom company entry

"+ Add Company" (top nav) opens a modal with a single-company form and a CSV bulk tab. Fields: `company_name`*, `domain`* (normalized to the root domain; existing domains are flagged live and need an explicit "update existing" confirmation), `vertical` (from your ICP config, plus "Other / Custom"), `custom_context`, `poc_name`, `poc_title`, `poc_email`. Two modes:

- **Full Pipeline**: queues the domain (run the batch to process it). Your context is merged with scraped evidence at analysis and drafting; the lead is scored normally, and Hunter + draft only run if it clears the ICP gate. A POC you entered is used instead of a blind domain-search.
- **Fast-Track**: marks the lead qualified immediately (`source = custom_entry`, skips scraping and scoring, exempt from re-qualification), then runs Hunter: `email-verifier` if `poc_email` is given, `email-finder` (+ verify) if only `poc_name`, otherwise `domain-search` (+ verify), and drafts right away with your context as the primary hook. Quarantine rules still apply to the result.

CSV columns: `company_name,domain,vertical,custom_context,poc_name,poc_title,poc_email` (vertical accepts a key or label; a template is downloadable in the modal). Bulk never overwrites existing domains. Limits: 500 rows (full), 25 rows (fast-track, since each row spends Hunter credits). API: `POST /api/companies/custom`, `POST /api/companies/custom/bulk`, `GET /api/companies/custom?domain=`. Records are tagged with a "Custom Entry" badge in the table and the inspector.

## Funnel dashboard (default view)

Every lead carries a `stage`: `scraped` → `qualified` → `contacted` → `converted`, with `qualifiedAt`, `contactedAt`, `convertedAt`, `conversionNote` and `estimatedDealValue`.

- **scraped**: ingested by the scraper or CSV. **qualified**: passed the matrix, or added via Fast-Track. **contacted**: "Approve & Send" succeeded (automatic) or you used "Mark as Contacted" for a copy you sent yourself (requires a human-approved draft; the draft is then locked as sent so it can't also go out via Resend). **converted**: "Mark as Converted" (popover for note + optional deal value; "undo" available).
- Stages are kept consistent server-side (`lib/funnel.ts`): a re-score that drops an un-contacted lead below the threshold returns it to `scraped`; contacted/converted leads are never demoted automatically.
- KPI cards show **leads that reached the stage** (cumulative, so conversion rates are meaningful), the 7-day delta, and how many are currently in that stage. Clicking a card filters the table to leads currently in that exact stage. The dashboard refreshes every 10 s.
- Charts: funnel, and breakdowns by vertical and source (Auto-Scraped vs Custom Entry). API: `GET /api/funnel`, `POST /api/leads/stage`.
- Note: without `RESEND_API_KEY`, "Approve & Send" is a dry run but still advances the lead to `contacted`.

## Competitor intelligence

"Competitor Intelligence" tab: whitespace banner (4 blank spaces), Top 10 matrix, and a battlecard drawer per competitor. The 10 competitors are pre-seeded as **starter profiles** from your brief (labelled "starter · unverified"; case studies and review quotes start empty because they are never invented).

- **Run Full Top 10 Analysis** / per-row **Re-Scrape** start a background run (sequential, 2-5 s randomized delays, progress bar) and then, for the full run, the cross-competitor whitespace synthesis. It needs a long-lived Node server (`next dev` / `next start`); on serverless use the CLI: `npx tsx scripts/competitor-scraper.ts --all` (or `braze.com ...`, or `--add "Name" domain category`). An interrupted run is detected and can be restarted.
- **Crawl:** homepage, `/customers` or `/case-studies`, `/pricing`, `/integrations` (with per-vendor path hints), extracting positioning text, case-study links and logo names.
- **Review mining (best effort):** with `SERPER_API_KEY` (Serper.dev) it pulls Google results for G2 / Capterra / Reddit review and complaint snippets; keyless it falls back to Hacker News comments plus Reddit/Bing RSS, which are frequently rate-limited or low quality (results are host-filtered and must mention the vendor). Snippets are tagged by pain theme (learning curve, implementation time, shelfware, overages, syncing, deliverability).
- **Gemini analysis** (strict structured output) produces ICP/pricing summaries, case studies, strong/weak points, review quotes, the Sortment wedge and a whitespace score. Guards: quotes must appear verbatim in a scraped snippet, case-study URLs must belong to scraped pages or the vendor's domain. Without a Gemini key the scrape is still real, but only case-study links with metrics, verbatim review snippets and pricing mentions are extracted; text fields keep the starter profile.
- **Drafter integration:** if a prospect's detected tools match a tracked competitor (HubSpot, Mailchimp, ServiceTitan, Salesforce, Clio...), that competitor's Sortment wedge is woven into the draft without naming or criticizing the competitor (names are scrubbed from the wedge), and the inspector shows "Competitive angle".

## Serper.dev

`SERPER_API_KEY` powers: competitor review mining (G2 / Capterra / Reddit snippets), vertical lead discovery (`/api/scrape` queries and `scripts/scraper.ts --query` now use Google web results instead of news-only), and company news (Google News). Without a key everything falls back to the keyless RSS paths. Each search is logged (provider `serper`) and the header shows "Serper today: N credits".

## Landing page & brand theme

The app opens on an **Overview** landing page (hero, live pipeline snapshot from `/api/funnel`, "How the engine works", and the five beachhead verticals with a "Filter Leads →" jump into the Review Workbench). Tabs: Overview, Funnel Dashboard, Review Workbench, Competitor Intel, ICP Config.

Design tokens live in `tailwind.config.ts` (`brand`, `ink`, `body`, `meta`, `canvas`, hairline border, `shadow-xs`) and `app/globals.css` (CSS variables plus `.btn-primary`, `.btn-secondary`, `.btn-hero`, `.card`, `.pill-ok/-warn/-bad/-brand/-neutral`). Indigo `#4F46E5` is the action color; the indigo-to-violet gradient is reserved for the hero CTA; emerald, amber and rose are semantic (qualified/valid/converted, pending/accept-all, rejected/invalid).

## Competitor auto-sync (5-day cycle) and sectors

- **Rule:** a competitor is due if it was never analyzed or last analyzed >= 5 days ago; `next_sync_at = last_analyzed_at + 5 days`. A failed sync waits 24 hours before it is retried, so a blocked site isn't re-crawled on every page load.
- **Three triggers:** (1) a server-boot scheduler (`instrumentation.ts` -> `lib/competitor-scheduler.ts`) checks shortly after boot and every 6 hours (disable with `COMPETITOR_SCHEDULER=off`); (2) `GET|POST /api/competitors/auto-sync` for Vercel Cron / external cron (time-boxed, resumable, `CRON_SECRET` bearer auth like the daily batch); (3) opening the Competitor Intel tab runs a non-blocking stale check. All respect the **Auto-Sync On/Off** toggle (default **off**: syncs are manual until you turn it on). The banner's **Sync Due Now** works even when it is off. CLI: `npx tsx scripts/competitor-scraper.ts --due`.
- **What a sync does:** refreshes the website pages, searches for new reviews, and **appends** new review snippets and quotes without deleting earlier verified ones (quotes found in the latest cycle show a "New" badge), re-runs the Gemini analysis, then re-synthesizes market whitespace if anything changed.
- **Sectors served:** each competitor carries 2-4 sector tags (starter tags are pre-filled; Gemini re-analysis replaces them with tags grounded in the competitor's homepage and case studies). They appear under each name / in a Sectors Served column (traditional-service sectors in indigo, the rest slate), in the battlecard, and drive the sector filter (All, Consumer Tech & AI, Traditional Services, Enterprise SaaS). Note: the Gemini prompt lives in `lib/competitors.ts`; starter tags in `config/competitors-seed.ts`.

## Industry opportunity map (Competitor Intel, bottom of the tab)

Shows where Sortment can enter with little competition: an opportunity matrix (Sortment fit vs competitor presence, with a shaded "entry zone"), a ranked list of 17 industries, a detail panel per industry (why, the stack Sortment sits on, which tracked competitors are there, "Filter leads in this industry"), and a competitor-by-industry coverage grid where empty columns are open ground.

- **Competitor presence** is computed live from each competitor's `sectorsServed` tags (a competitor counts once per industry; its first two tags are "primary focus", later tags are side coverage), so it updates when a sync refreshes the tags.
- **Sortment fit** is an analyst rubric (recurring volume, multi-location/multi-brand, lean marketing team, data fragmentation; each 0-5). These are hypotheses: edit the industries, keywords and scores in `config/industry-map.ts`.
- **Opportunity** = fit x (1 - presence). Open >= 65, Contested 40-64, Crowded < 40.
- "Open" only means none of the *tracked* competitors serve the industry; each industry also has its own untracked vertical-software vendors, so validate before committing.

## Current ICP (scraping & qualification)

A company, agency or startup in **taxation, compliance, legal or accounting**, with **more than $20M annual revenue**, **headquartered in the USA**, and **at least 50 employees**. A **data warehouse** is highlighted on every lead but is **never an elimination criterion and carries no score weight**.

- **Where it lives:** `config/icp-rules.ts` (defaults) and the ICP Config tab (the database copy). Verticals: Accounting, Taxation, Legal, Compliance, Other. Metrics: industry fit 30, revenue 30, headcount 20, US-based 20. Disqualifiers: not tax/compliance/legal/accounting; HQ outside the US; *confirmed* under 50 employees; *confirmed* revenue under $20M. Pass threshold 70.
- **Unknown is not a rejection.** If revenue or headcount can't be found, the lead gets partial credit and is flagged "unverified" instead of being disqualified. Only a *confirmed* miss disqualifies. Revenue can be a third-party estimate (marked as such).
- **Extraction:** stage 1 now pulls HQ country, employee count, revenue (+ basis: stated / estimated / unknown) and data-warehouse evidence (Snowflake, BigQuery, Redshift, Databricks, Synapse, dbt/Fivetran, "data warehouse"...). With `SERPER_API_KEY`, the scraper also stores firmographic and warehouse-evidence search snippets (2 extra Serper searches per company), each with its own source URL. Without a key, only what the company's own pages state is used.
- **Data warehouse labels:** "DW ✓" = evidence found (with the technologies named); "No DW" = no signal found. That is absence of evidence, not proof.
- After changing the ICP, click "Re-Run Qualification on All Scraped Leads" in ICP Config. Leads stored before this change are re-extracted from their saved pages (no re-scraping).

## Design system (matches sortment.ai)

Tokens come from the live Sortment site: warm paper `#FAF8F4`, sand `#EFEBE4`, ink `#17140F`, text `#3D3932`/`#5F5A52`, hairline `#E4DFD7`, cobalt `#1D3CE0` as the only accent, and lavender/mint/butter/peach tints. Type: Bricolage Grotesque (headlines), Geist (text), Geist Mono (small caps labels), loaded with `next/font/google` (needs internet the first time; falls back to system fonts offline). Buttons are pills (ink-filled primary, outlined secondary), cards are rounded 16-28px, and active tabs use a lavender pill.

In `tailwind.config.ts` the default `slate` and `indigo` scales are remapped to this palette, so existing classes pick it up. Shared styles (`.btn-primary`, `.btn-secondary`, `.card`, `.pill-*`, `.eyebrow`, `.frame-glow`) live in `app/globals.css`.

Labels are plain language: Home, Pipeline, Review & Send, Competitors, Who We Target; stages Found / Good fit / Contacted / Won; email checks Verified / Likely OK / Bad address / Unconfirmed. System details (AI, contact lookup and email-sending modes, credits, queue) sit behind the "Status" menu, and a "Practice mode" notice shows whenever no email-sending key is set.

## Visuals

Charts and illustrations are hand-built SVG (no chart library), in `app/Visuals.tsx` and `app/FitBars.tsx`: the **Who fits** map (employees vs revenue with the target zone shaded; green ring = data warehouse), **Fit scores** bars with the passing line, a **Data warehouses** donut, a fit **gauge and checklist** per company, company **logos** (each company's own favicon, requested directly from its site with no referrer; a tinted initial is shown when none loads), and original illustrations on Home and in empty states.

## Industry searches ("Find companies in this industry")

On **Competitors → industry opportunity map**, pick an industry and click **Find companies in this industry**. Nothing runs until you click.

- **ICP for the search:** the current ICP with only the industry swapped. Choose **Keep my ICP**, or **Edit the ICP** (revenue floor, employee floor, country) for that industry only. Defaults come from **Who We Target → Size and country rules**.
- **What it does:** runs 3 web searches to discover companies (Serper), skips anything already known, then scrapes and scores each new company once (about 3 more searches each). Hunter is **not** called; contacts are looked up on demand.
- **Never twice:** a company is skipped if it is in your pipeline, in the scan queue, or was found by any earlier industry search (`sector_candidates.domain` is unique). Failed or unreachable sites are also remembered so credits aren't spent retrying them.
- **Results page:** each industry keeps its own page. Clicking an already-searched industry opens it directly with no new search. From there: **Find contacts** (per company, or all good fits; Hunter credits only for companies not looked up before), **Search for more companies** (new ones only), **Edit ICP for this industry** (re-scores saved pages, no scraping, no credits), and **Open email** to review and send.
- **Credit safety:** industry leads are excluded from the global "Score, find contacts & write emails" button and from bulk contact lookups, and from the global re-score.
- API: `GET/POST/PATCH /api/sectors`. Needs `SERPER_API_KEY`.

## Real-data-only mode (`REAL_DATA_ONLY=true`, automatic on Vercel)

Turns every path that could produce made-up output into a clear error instead of a fake result:

| Off in real-data mode | Why |
|---|---|
| Contact lookup without a live `HUNTER_API_KEY` | The sample path invents `first.last@domain` addresses. |
| Email drafting without `GEMINI_API_KEY` | Template emails make generic claims that are not about the company. |
| "Approve & send" without `RESEND_API_KEY` | A practice send would be recorded as contacted though nothing was emailed. |
| "Load sample companies" | The samples are fictional. |
| Starter competitor profiles and the starter market synthesis | They are unverified text; only the names/domains are seeded. Rows scraped without Gemini keep only scraped evidence. |
| Revenue estimated from headcount (rule-based scoring) | An inference, not a fact. |

**Grounding checks (when Gemini is on):** every firmographic it returns (employees, revenue, HQ country, data warehouse) must come with the exact sentence from the scraped text that states it; the quote must exist in the evidence and itself say the claimed value, otherwise the value is discarded. Every figure in a drafted email must appear in the evidence it was written from (one rewrite, then the draft is refused). Competitor review quotes must appear verbatim in a scraped snippet and case-study links must belong to scraped pages.

**What no check can guarantee:** model-written summaries (competitor strengths/weaknesses, sector tags, wedges, the market synthesis, email wording) are grounded by instructions and spot checks, not proof, and third-party revenue/headcount snippets are estimates. Treat them as AI summaries to verify against the cited sources.

## Login

Every page and API route needs a signed-in session. Only the login page, `/api/auth/*`, and the two cron endpoints (which require `CRON_SECRET` as a Bearer token in production) are public.

Set these in `.env` (and in the Vercel project's environment variables when hosting):

| Variable | Meaning |
| --- | --- |
| `AUTH_ALLOWED_EMAILS` | Comma-separated emails allowed in (case-insensitive) |
| `AUTH_PASSWORD` | The shared password |
| `AUTH_SECRET` | 32+ random characters that sign the session cookie |

If any of these is missing, login is switched off (it never falls back to a default). Sessions last 10 seconds, then you are sent back to sign in; sign out is in the navbar. Wrong guesses are rate-limited (10 per IP and 5 per email per 15 minutes).

### Forgot password (no Resend needed)

"Forgot password?" emails the password to an allowed address using plain SMTP. Add:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=<app password>
SMTP_FROM="Sortment Pulse <you@gmail.com>"
```

Any mailbox that allows SMTP works (Gmail or Outlook app password, Zoho, a company mailbox). School or work Google accounts often block app passwords, so use a personal or dedicated mailbox. Until SMTP is set, the page says no email was sent, and in dev the message is printed in the server console. Unknown emails get the same reply as known ones.

Caveats before public hosting: one shared password is weak, and emailing it in plain text is convenient but not secure. Change `AUTH_PASSWORD` to something long, and consider per-user accounts or a reset link later. Rate limits are per server instance.

## Deploying to Vercel

1. **Database.** SQLite files don't persist on serverless, so create a free Postgres database (Neon or Supabase) and copy its connection string (it starts with `postgresql://`; for Neon use the *pooled* one and add `?sslmode=require`). The build detects the `postgres://` URL, switches Prisma to Postgres and creates the tables (`scripts/prisma-provider.js`, `scripts/db-push.js`). Local development keeps using SQLite with no changes.
2. **Import the repo** in Vercel (Framework: Next.js; defaults are fine).
3. **Environment variables** (Project → Settings → Environment Variables):
   - `DATABASE_URL`: the Postgres URL
   - `AUTH_ALLOWED_EMAILS`, `AUTH_PASSWORD`, `AUTH_SECRET`: login (use a long password and a fresh random secret, not the local ones)
   - `CRON_SECRET`: any long random string
   - `GEMINI_API_KEY`, `HUNTER_API_KEY`, `SERPER_API_KEY`: the data sources. Real-data mode is on automatically on Vercel, so without Gemini and Hunter keys drafting and contact lookup refuse instead of inventing anything.
   - `APOLLO_API_KEY` (optional): the fallback for "Get Email & Phone" when Hunter's free credits run out. See *Channel Partners* below.
   - `RESEND_API_KEY` and `RESEND_FROM` if you want "Approve & send" to really send; `SMTP_*` for the forgot-password email; `APP_URL` = your Vercel URL.
4. **Deploy.** First load starts with an empty database: add companies by website, or run an industry search on the Competitors page.

What changes on Vercel:
- Industry searches and competitor analyses run after the response is returned (`lib/background.ts`, via Next's `after()`), for up to 300 seconds per run. A bigger search can hit that limit; it is marked "Interrupted" and **Search for more** continues without repeating companies. Pro plans can raise `maxDuration` in the route files.
- The in-process 6-hour scheduler is off. `vercel.json` schedules two daily crons: `/api/competitors/auto-sync` (it still obeys the Auto-Sync toggle and the 5-day rule) and `/api/cron/daily-batch` (the 100-per-day queue). The Hobby plan allows daily crons only.
- The 300-second limits need Fluid Compute (on by default for new projects). Without it, Hobby caps functions at 60 seconds.

## Chunked jobs, grounded figures and the smoke test

**Company names.** The scraper resolves the brand in this order: JSON-LD `Organization`/`WebSite` name, then `og:site_name`, then a `<title>` segment that matches the domain (generic words like "Advisory", "Tax", "Home" are discarded), then the domain stem (`withum.com` becomes "Withum"). Gemini is told the same rule, and a generic name it returns is replaced by the scraped brand (`lib/brand.ts`).

**Missing revenue, headcount, HQ.** If the website does not state them, one Google-Search-grounded Gemini lookup runs per company (`lib/firmographics.ts`). A figure is kept only when Google cites sources for that line and its quote actually contains the number; otherwise it stays "unknown". Kept figures show a "Google-grounded" badge with the quote and source pages, are labelled as third-party estimates (revenue is `estimated`), and are saved as a snapshot so the same company is never searched twice. Different sources give different headcounts, so check a figure before quoting it in outreach.

**Chunked, self-chaining batches** (default on Vercel, or add `?chunk=1`):
- `/api/cron/daily-batch` scans `BATCH_CHUNK_ITEMS` (default 1) queued site per call; `/api/competitors/auto-sync` refreshes `COMPETITOR_CHUNK_ITEMS` (default 1) due competitor per call.
- A call from Vercel Cron (Bearer `CRON_SECRET`) or from a previous chunk (`x-cron-secret`) answers 202 straight away, does its chunk in the background and, if more work is waiting, calls the next chunk itself. It stops at an empty queue, the daily cap, or retry-delayed items.
- **Step batch manually** (Workbench toolbar) advances exactly one chunk and reports the result, so a long queue can be worked through with a few clicks even without cron. **Scan queued websites** still runs the full time-boxed pass (`?full=1`).
- Those endpoints now also accept a signed-in session, so the buttons work on Vercel where `CRON_SECRET` is otherwise required.
- A step (one site) takes about 45 seconds in practice (the AI calls, not the pauses, dominate), well inside Vercel's 300-second limit. Raise `BATCH_CHUNK_ITEMS` to do more sites per step.

**Smoke test (zero credits):** `npm run smoke` (same as `npx tsx scripts/smoke-test.ts`). It uses a throwaway database, blanks the Serper key, runs Hunter in test mode, and checks that withum.com resolves to "Withum" with cited HQ and headcount, that the whitespace synthesis over the 10 competitors completes, and that the Hunter lookup runs without spending live credits. It does use Gemini.

## Find new companies (Pipeline page)

The **Find 10 new companies** button searches for companies that fit your ICP and scans them:
1. **Hunter Discover** (free): US headquarters, your minimum headcount, your industries; government, nonprofits and schools excluded.
2. **Google via Serper** (1 credit per search, at most `DISCOVER_MAX_SEARCHES`, default 4), only if Hunter did not find enough.
3. **Gemini with Google Search**, only if still short. A company is kept only when Google marks that line as backed by search results.

The new companies are queued and scanned a couple at a time (the panel steps through them while the page is open; the daily cron finishes any that are left). Each company's own website is read directly (home, about, locations, careers, news), so a company is scored from its own pages even when no search tool returns anything about it. The scraper is TypeScript (`lib/scraper.ts`, also usable from `npm run scrape`), not Python.

Nothing is paid for twice:
- A domain that is already a company, in the scan queue, or in an industry search is dropped before any scan or credit. Domains with the same brand (kpmg.com, kpmg.ca) count as one, and other countries' sites are skipped when your ICP says US.
- Each (tool, industry, place) search runs once, ever, so the next click moves on to new ground.
- The scanner never re-scrapes a scraped domain, and Hunter contact lookups happen once per company (only for companies that fit your minimum fit score).
- Only one find run can be active at a time.

If every tool comes back empty you get a plain message instead of made-up companies; add websites by hand with **Add websites to scan**.

## ICP & Matrix Config (everything editable, nothing hardcoded)

The **ICP & Matrix Config** tab edits one saved record. Search, scan, scoring, exclusions and contact lookup read it fresh on every run, so a change applies to the very next run with no code change. **Save ICP Config** saves it, **Re-run qualification on all scraped leads** re-scores what you already have (no scraping, no Hunter credits), and **Reset to Sortment Default ICP** restores `config/icp-rules.ts`.

| Section | What you edit | Where it is used |
| --- | --- | --- |
| Firmographics & bounds | Target geographies, min/max headcount, min/max revenue ($M), min locations | Hunter Discover filters, scoring, rejections, the charts and labels in the app |
| Industries & search keywords | Target industries, discovery keywords | Find 10 new companies (Hunter Discover, Serper, Gemini), scoring, email angle per industry |
| Exclusion rules | Excluded domains (a brand's other country sites too), excluded keywords | Dropped at discovery; an excluded company is never shortlisted whatever it scores |
| Tech stack & lean marketing | Legacy tools watched, max marketing team size | The scraper and extractor look for these tools; lean-marketing score |
| Scoring weights & threshold | A weight per criterion (must total 100), qualification threshold | Every score and the shortlist decision |
| Decision-maker titles | Persona titles | Passed to Hunter's contact search and used to rank who to email |

Default scoring criteria: industry fit, geography fit, headcount in range, revenue in range, multiple locations, lean marketing, legacy tools in use, growth or M&A signal. The numbers behind each (bounds, minimum locations, team size, tools) come from the sections above, so the criteria text never goes stale. A maximum of 0 means no upper limit.

Notes:
- The new fields live inside the existing `criteria` JSON on the ICP record, so no database change is needed.
- An ICP saved before this version that still has the old, untouched 4-criterion scoring set is upgraded automatically; one you edited is left exactly as it is.
- Industry searches (Competitors page) can still override revenue, headcount and country for one industry; exclusions, tools and keywords always follow the live ICP.
- The app has no Events Calendar, so there is nothing to wire it to.

## Events Calendar and the live Home cards

**Events Calendar tab.** Finds upcoming industry events for the industries in your saved ICP (national conferences and association summits, PE roll-up forums, regional seminars, meetups) over the next 6 months.
- **Search:** one ICP industry per call, using Gemini with Google Search grounding and your discovery keywords. It uses no Serper or Hunter credits.
- **Guardrails (an event is kept only if all hold):** Google marked the answer line as backed by search results; the event's web address is on a site Google actually cited; that page loads and mentions the event's name; the date is real, in the future and within the window. Events are de-duplicated by normalized title + start date, and a status you set (shortlisted, attending, dismissed) survives re-syncs. The "fit score" (0-100), personas and recommended play are computed from your live ICP, not written by the model.
- **Competitors:** a tracked competitor is tagged only when it is named on the event's own page (so "named on the page", not proof it sponsors).
- **Sync:** **Sync Events Now** walks through the industries one call at a time. Weekly, the daily competitor-sync cron also wakes the events sync (Vercel Hobby allows only 2 cron jobs), which searches one industry per call and chains to the next while any industry is more than 7 days old.
- **Views:** monthly calendar or upcoming timeline, filter by industry, event type and status; each card has Shortlist, Mark Attending and Dismiss.
- **Seed Pre-Event Outbound:** paste the domains of firms attending or exhibiting. They go into the normal scan queue (scored first, contacts only for good fits) with "Attending/Exhibiting at {Event} ({City}, {State})" as the drafter's primary hook. A company you already have is never scanned again; the event note is just added to it.
- **Calendar feed:** **Subscribe in Google Calendar / Outlook** copies `/api/events/calendar.ics?token=...`, a live feed of shortlisted and attending events (place, registration link, fit score and play in each description). It needs no sign-in because calendar apps cannot sign in, so the token is the secret: keep the link private (changing `AUTH_SECRET` invalidates it).

**Home page industry cards** come from the saved ICP's target industries, so adding or removing an industry in **ICP & Matrix Config** changes them with no code edit. Each shows the live lead count and good-fit count for that industry, the legacy tools you watch (tools found in that industry's leads are highlighted with a count), and **Filter Leads** to open the list for that industry.

**Events Calendar quality rules.**
- *Duplicates:* before saving, a new event is compared with events within 2 days of its start date. Titles are reduced to their distinctive words (years, punctuation and words like conference, summit, webinar, update, forum, aicpa removed) and merged when the word overlap (Jaccard) is at least 0.65, or when both are on the same website and one title's words are all inside the other's. The richer record is kept (end date, city and state, organizer, specific link) and fills the gaps; your Shortlist/Attending/Dismissed status is never lost.
- *Specific links only:* an address that is just `/`, `/events`, `/conferences`, `/calendar` or `/webinars` is replaced by the link to that event found on the page, or the event is dropped. The one exception is a website made for the event itself (corptaxconnect.com for "Corptax CONNECT").
- *In-person first:* the search asks for in-person US conferences, annual summits, trade shows and regional PE or association forums with a physical city and state. In-person events without a city and state are dropped, and virtual-only events are capped at 20% of what is saved. The tab lists in-person events first and has a **Hide Virtual** pill.
- *Housekeeping:* every sync first removes events nobody has touched (status "discovered") that have a generic address or no city and state, and merges duplicates. Shortlisted and attending events are never removed.
- Which events appear still varies from run to run, because it depends on what Google returns and which event pages load.

## Channel Partners and "Get Email & Phone"

The **Channel Partners** tab finds US agencies, MarTech/RevOps consultancies and data-warehouse implementation partners that serve the industries in your ICP, scores them, and drafts a co-sell email you approve before anything is sent.

Contact details are fetched in three stages so credits are only spent when you decide to:

1. **Discover and scan: no Hunter or Apollo credits.** Gemini reads the agency's `/`, `/about`, `/team`, `/leadership` and `/contact` pages and extracts the decision-maker's name, title and any public phone. A name is kept only when the page quotes it, and the title must be a partner-level title written on the site (`lib/partner-leadership.ts`, `validateLeadership` in `lib/partner-logic.ts`). Nothing is guessed.
2. **Get Email & Phone: on click only** (one agency, or "Get Email & Phone for qualified" for up to 5 at a time; the same waterfall powers `POST /api/companies/[id]/enrich` for Direct Leads). It runs `lib/enrichment-waterfall.ts`:
   - **Hunter first.** Email Finder when a name was scraped, otherwise Domain Search filtered by leadership titles. The email's verification status and any phone are saved.
   - **Apollo automatically second**, when Hunter has no credits left (HTTP 429/402, "insufficient credits", `requests.searches.available = 0`) or returned no email or phone. People Match with `reveal_phone_number` (polled a few times for the phone), or People Search when no name is known. Needs `APOLLO_API_KEY`.
   - **Once per provider per company.** `hunterLookupDone` and `apolloLookupDone` are saved, and a second click makes zero calls. When Hunter reports it is out of credits the state is remembered (`ProviderState`) until its reset date, so later lookups go straight to Apollo.
   - Each saved value records its source (`enrichmentSource`, `phoneSource`: hunter / apollo / website).
3. **Approve and send.** The co-sell draft stays behind the Human-in-the-Loop approval gate; Resend is only called after a person approves.

The header pill shows `Hunter Free Credits Active` or `Hunter Exhausted → Apollo Fallback Active`. Agencies need a score of 60 or more to be looked up.

API: `GET /api/partners`, `POST /api/partners/discover`, `POST /api/partners/step`, `POST /api/partners/action`, `POST /api/partners/send`, `POST /api/partners/[id]/enrich`, `POST /api/partners/enrich` (bulk).

Tests: `npm run test:partners` (mocked Gemini, Hunter and Apollo; no real credits are spent).

## Live Workspace and Demo Mode

The header has two tabs.

- **Live Workspace** (the default): the six-step sidebar connected to your real database (companies, events, competitors, drafts, partners). It never imports or shows demo data.
- **Demo Mode**: a self-contained legal-sector walkthrough with its own six-step sidebar. It reads only static files in the app (`lib/demo/legal-firms.json`, `legal-events.json`, `legal-partners.json`, through `lib/demo-legal.ts`, `lib/demo-partners.ts` and friends) and keeps every edit, filter and approval in the browser tab. It makes no database or API calls and sends no email. The connectors (Gemini AI, Hunter.io, Apollo.io, Serper, Resend) are shown as "Connected (Static Demo Sandbox)".

How the demo data is verified (`scripts/build-demo-data.ts`): every fact carries a page URL and a verbatim quote, and the script fetches the page itself and keeps the fact only if the quote is there. Pages that block plain requests are accepted only for facts listed in `scripts/browser-verified.json` (confirmed in a real browser). Headquarters are shown only where `scripts/hq-verified.json` has a checked statement (`scripts/verify-hq.ts`, `scripts/verify-hq-third-party.ts`).

Tests: `npm run test:demo` checks that Live never touches demo data, that Demo files make no network or database calls, and that the local filtering and rewrite behave. Before any deploy that touches data, take a read-only snapshot and compare row counts (snapshots go to `backups/`, which is gitignored). The deploy never runs a reset or a forced push: Vercel only runs `prisma db push` for additive changes.
