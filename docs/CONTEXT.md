# Context: how Sortment Pulse is built

> The technical map of the project. Read [VISION.md](VISION.md) for why it exists and [PROCESS.md](PROCESS.md) for how to work on it.
> **This file is a living document.** Every change that is pushed must add a line to the [Change log](#change-log) at the bottom and fix any section below it made untrue. `CLAUDE.md` tells assistants to do this automatically.

## Stack

- **Next.js 15 (App Router) + React 19 + TypeScript**, Tailwind CSS 3.
- **Prisma 6**: SQLite locally, **Postgres (Neon)** in production. The provider is switched from `DATABASE_URL` by `scripts/prisma-provider.js` (runs on `postinstall` and `build`).
- **Gemini** (`@google/genai`) for structured extraction and drafting, **Hunter** and **Apollo** for contacts, **Serper** (Google search API) for discovery and mining, **Resend** for outbound email, **nodemailer/SMTP** for password emails only.
- **Hosting**: Vercel (auto-deploys from `main`), database on Neon. Two Vercel crons (Hobby plan allows two).
- No test framework: tests are plain `tsx` scripts in `scripts/` that exit non-zero on failure.

## Repository map

| Path | What lives there |
|---|---|
| `app/` | Pages and UI components (client components named after the screen, e.g. `PipelineStep.tsx`, `OutreachStep.tsx`, `PartnersTab.tsx`) |
| `app/api/**/route.ts` | HTTP endpoints (list below). Route files may only export handlers and route config |
| `app/steps.ts` | The six steps (id, title, colour). The sidebar and overview read from it |
| `app/login/` | Sign-in and forgot-password page |
| `lib/` | All server logic (scoring, scraping, enrichment, drafting, auth, caps) |
| `lib/demo/`, `lib/demo-*.ts` | **Demo Mode** data and helpers. Static, verified, offline |
| `config/` | `icp-rules.ts` (default ICP), `industry-map.ts` (industry searches), `competitors-seed.ts` |
| `prisma/schema.prisma` | Database schema (one file, both providers) |
| `scripts/` | Tests (`test-*.ts`), data builders (`build-demo-data.ts`, `build-susb.ts`), verifiers (`verify-*.ts`), deploy helpers (`db-push.js`, `deploy-vercel.js`, `prisma-provider.js`), `worker.ts`, `scraper.ts` CLIs |
| `context/` | Original research brief (`student-research-outreach-context.md`/`.pdf`) |
| `middleware.ts` | Edge auth gate for every page and `/api` route |
| `instrumentation.ts` | Server start hook |
| `vercel.json` | Cron schedule and function settings |
| `README.md` | Long-form module-by-module documentation (older and more detailed than these docs) |

## The product, step by step

1. **Define ICP** (`IcpChat`, `ConfigTab`, `lib/icp.ts`, `lib/icp-assist.ts`): the ICP is a set of weighted metrics, disqualifiers and a threshold stored in `IcpConfig`. The user can describe it in plain English; Gemini turns it into rules. Default ICP (`config/icp-rules.ts`): US firms in Accounting, Taxation, Legal and Compliance, 50 to 2,500 employees, over $20M revenue. A US market-size card (TAM, SAM, SOM) is computed from Census SUSB data (`lib/us-market-sizing.ts`, `scripts/build-susb.ts`) and labelled as an estimate.
2. **Market & Competitors** (`CompetitorTab`, `lib/competitors.ts`, `lib/market-narrative.ts`; the industry opportunity map `OpportunityMap` adds the ranked **Attack order** from `lib/sector-opportunity.ts`): competitor profiles scraped from their sites plus review mining via Serper, a "whitespace" analysis, and an AI market narrative. Refreshed daily by cron.
3. **Target Pipeline** (`PipelineStep`, `lib/pipeline.ts`, `lib/scraper.ts`, `lib/analyze.ts`, `lib/queue.ts`, `lib/discover.ts`): companies enter by discovery (Hunter Discover first, Serper as a capped fallback), industry searches (`SectorPage`), CSV or custom entry. Each is scraped, facts extracted (two stages: neutral facts, then ICP scoring 0 to 100), and shortlisted or rejected. Scraping runs through a queue (`ScrapeQueue`) and a daily batch.
4. **Direct Outreach** (`OutreachStep`, `lib/draft.ts`, `lib/enrichment-waterfall.ts`, `lib/hunter.ts`, `/api/send`): contact lookup runs Hunter first and Apollo as a fallback, only for companies that pass the ICP gate and only once per domain. Gemini drafts an email grounded in evidence; a person edits and approves; the send route emails through Resend.
5. **Events & Seminars** (`EventsTab`, `lib/event-miner.ts`, `lib/event-priority.ts`, `lib/ics.ts`): industry events mined and prioritised, with a calendar feed (`/api/events/calendar.ics`, token-protected) and a daily auto-sync.
6. **Channel Partners** (`PartnersTab`, `lib/partner-*.ts`): finds agencies and consultants that already serve the target firms, enriches leadership, drafts partner-specific outreach and sends with the same approval rules.

**Demo Mode** (`DemoWorkspace` and the `Demo*Step` components, data in `lib/demo*`): a presentable walkthrough for the legal sector built only from static, verified JSON. It performs **no network calls and no database reads**; `scripts/test-demo-isolation.ts` enforces it. Facts there each carry a URL and a verbatim quote that `scripts/build-demo-data.ts` re-fetches and checks (`browser-verified.json` and `hq-verified.json` hold the checked results).

**Cross-cutting UI rules (Step 01 to 06).** Every insight carries a source badge (`app/Provenance.tsx`, rules in `lib/provenance.ts`): **Verified source** = a page, document or database we can link to; **AI-synthesized estimate** = AI or rubric judgement. Long jobs show a real live feed (`app/LiveFeed.tsx`, `useTrace`) that polls `/api/trace`; stages are written by the code doing the work, never by timers. Step 01 industry pills have an (i) fitment tip (`lib/industry-fit.ts`). Step 03 is the company-selection workspace (shortlist, no email buttons in the table); Step 04 has a contact picker, CSV upload, four editable email parts with per-part rewrite, and one review checkbox before "Approve & Queue Send". Demo Mode shows all of this from static data only.

## Data model (Prisma)

Core: `Company` (scored lead with facts, ICP score, contact, funnel stage), `Snapshot` (scraped page text), `Contact`, `Draft` (one per company, with approval and send state), `IcpConfig`.
Jobs and spend: `BatchJob`, `ScrapeQueue`, `CreditLog` (every Hunter, Apollo and Serper call, used for daily caps), `ProviderState`.
Market: `Competitor`, `CompetitorSnapshot`, `CompetitorRun`, `CompetitorSettings`, `MarketWhitespace`, `MarketNarrative`.
Discovery: `SectorSearch`, `SectorCandidate`, `DiscoveryRun`, `DiscoveryQuery`.
Learning loop: `Experiment` (industry, strategy, hand-entered sent/replies/calls/deals). Events: `IndustryEvent`, `EventSyncState`. Partners: `ChannelPartner`.
Live progress: `StageLog` (`stage_log`: one row per real backend stage, keyed by a client-made trace id, pruned after two days; see `lib/stage-log.ts`).

Schema changes must be additive (see PROCESS.md). Recent additions: indexes on frequently filtered columns; `Company.hiringSignals` (JSON, read from saved careers pages only), `Company.outreachQueued` (the Step 03 shortlist for Step 04) and the `StageLog` table. They reach production through the additive `scripts/db-push.js` on the next production build.

## API routes (`app/api`)

All require a signed-in session (middleware) except those listed under Auth. Bodies are parsed with `readBody` (`lib/http.ts`) and errors returned through `publicError`.

- **Companies and pipeline**: `companies`, `companies/shortlist` (queue companies for Step 04), `companies/[id]/enrich`, `companies/custom`, `companies/custom/bulk`, `companies/requalify`, `leads/stage`, `pipeline`, `queue`, `scrape`, `analyze`, `discover`, `sectors`, `status`, `funnel`, `export`, `seed`, `review`
- **Outreach**: `draft-email`, `draft-email/section` (rewrite one of the four parts, nothing saved), `enrich-contacts`, `send`, `contacts` (add, switch recipient, check address), `contacts/import` (CSV: Name, Title, Email, Company, Domain; capped at 500 rows)
- **Live progress**: `trace` (GET `?scope=icp|discover|partners&key=...&after=...` returns the real stage rows a job has written). `icp-config/assist`, `discover`, `cron/daily-batch` and `partners/discover|step` accept an optional `trace` id.
- **ICP**: `icp-config`, `icp-config/assist`
- **Experiments**: `experiments` (GET list, POST create, PATCH update results)
- **Competitors**: `competitors`, `competitors/analyze`, `competitors/narrative`, `competitors/settings`, `competitors/whitespace`, `competitors/auto-sync`
- **Events**: `events`, `events/outbound`, `events/auto-sync`, `events/calendar.ics`
- **Partners**: `partners`, `partners/[id]/enrich`, `partners/action`, `partners/discover`, `partners/enrich`, `partners/send`, `partners/step`
- **Auth**: `auth/login`, `auth/logout`, `auth/me`, `auth/forgot`
- **Cron**: `cron/daily-batch`, plus `competitors/auto-sync` and `events/auto-sync`

## Security model (what is enforced where)

- **Sessions**: `pulse_session` cookie, HMAC-signed with `AUTH_SECRET` (`lib/session.ts`, Web Crypto so it runs on the edge), 10 seconds, `SameSite=Lax`. Login needs an email in `AUTH_ALLOWED_EMAILS` and the shared `AUTH_PASSWORD`. If either or the secret is missing, login is disabled (fail closed). Login and password-reset are rate-limited per instance (`lib/ratelimit.ts`).
- **Middleware** (`middleware.ts`): everything needs a session except `/login`, `/api/auth/*`, `/api/cron/*`, `/api/competitors/auto-sync`, `/api/events/auto-sync` (own secret check) and `/api/events/calendar.ics` (token). It also rejects state-changing `/api` requests whose `Origin` is a different site.
- **Cron auth** (`lib/cronauth.ts`): `GET` needs `Authorization: Bearer $CRON_SECRET` (or `x-cron-secret`); a browser session counts only for non-GET. Long jobs chain themselves in chunks (`chainNext`) to fit serverless time limits.
- **Outbound fetch safety** (`lib/safe-fetch.ts`): blocks private, loopback and link-local addresses, follows at most 5 redirects re-checking each hop, caps responses at 2 MB. Known gap: DNS rebinding.
- **Sending**: both send routes claim the draft atomically in the database (`updateMany` with a conditional where) and use a Resend idempotency key, so double clicks or parallel requests send once (`scripts/test-security.ts` proves 3 parallel sends give 1 send and 2 conflicts). Approval, verification status and rejection are re-read from the database.
- **Spend caps** (`lib/credits.ts`): `HUNTER_DAILY_CREDIT_LIMIT` (default 100, 0 = off), `APOLLO_DAILY_CALL_LIMIT` (default 60), `BATCH_DAILY_LIMIT`, `DISCOVER_MAX_SEARCHES`. A per-process lock (`lib/locks.ts`) stops duplicate parallel runs; it does not span serverless instances.
- **Headers** (`next.config.mjs`): Content-Security-Policy, frame, referrer and content-type protections.
- **Output hygiene**: CSV exports neutralise spreadsheet formulas (`lib/csv.ts`); links from scraped or AI data go through `safeUrl`; ICS output escapes text.
- **Input hygiene**: `lib/http.ts` provides `readBody`, `strList`, `str`, `publicError` (no raw error text leaks to clients).
- **Known, accepted gaps**: DNS rebinding on the SSRF guard; cross-instance race on paid lookups; prompt injection from scraped pages into drafts (mitigated by mandatory human approval); the password-reset email contains the shared password (owner's design); `npm audit` advisories that need Next 16.

## Real-data mode (`lib/strict.ts`)

`REAL_DATA_ONLY=true` (automatic when `VERCEL` is set) refuses: contact lookup without a live Hunter key, drafting without Gemini, "send" without Resend, sample companies and starter competitor profiles. Locally without keys the app falls back to mocks and dry-run sends so it can be explored.

## Verification rules (why outputs can be trusted)

- A contact is **sendable** only if `verificationStatus` is `valid` or `accept_all` (`lib/types.ts`, `lib/enrichment-waterfall.ts`).
- Extracted firmographics must come with a quote found in the evidence (`lib/ground.ts`, `lib/firmographics.ts`); every figure in a draft must appear in the evidence (`lib/email-rubric.ts`).
- Hunter is called once per domain (`hunterEnrichedAt`); Apollo only on explicit "Get Email & Phone".

## Environment variables

Authoritative list with comments: `.env.example`. Never commit real values.

| Group | Variables |
|---|---|
| Database | `DATABASE_URL` |
| AI | `GEMINI_API_KEY`, `GEMINI_MODEL` |
| Contacts | `HUNTER_API_KEY`, `HUNTER_TEST_MODE`, `APOLLO_API_KEY`, `HUNTER_DAILY_CREDIT_LIMIT`, `APOLLO_DAILY_CALL_LIMIT` |
| Search | `SERPER_API_KEY`, `DISCOVER_MAX_SEARCHES` |
| Email | `RESEND_API_KEY`, `RESEND_FROM`, `SENDER_NAME`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` |
| Login | `AUTH_ALLOWED_EMAILS`, `AUTH_PASSWORD`, `AUTH_SECRET`, `APP_URL`, `ICS_SECRET` (optional calendar-link secret) |
| Batches and cron | `CRON_SECRET`, `BATCH_DAILY_LIMIT`, `BATCH_CONCURRENCY`, `BATCH_DELAY_MIN_MS`, `BATCH_DELAY_MAX_MS`, `BATCH_BUDGET_MS`, `BATCH_CHUNK_*`, `COMPETITOR_*` |
| Mode | `REAL_DATA_ONLY` |

## Build and deploy

- `npm run build` = switch Prisma provider, `prisma generate`, `scripts/db-push.js`, `next build`.
- `scripts/db-push.js` runs `prisma db push` **only on Vercel production builds** and never with reset or force flags. Preview builds skip it.
- Crons (`vercel.json`): `0 6 * * *` competitor auto-sync, `0 7 * * *` daily batch. Events auto-sync and other jobs are triggered from within these or from the UI.
- `scripts/deploy-vercel.js` is a helper for first-time setup; the owner handles secrets in the Vercel dashboard.

## Testing

See the table in PROCESS.md. Notes: `test:security` has 79 checks and no network; `test:signals`, `test:parts`, `test:contacts` and `test:bottlenecks` and `test:attack` (attack order) cover hiring signals, the four email parts, contacts/CSV/stage log and the Step 02 bottlenecks; `test:smoke` uses real Gemini and can be flaky once; the demo isolation test fails if Demo Mode touches the network or database.

## Conventions

- Plain-language UI text (`lib/friendly.ts` maps technical states to friendly wording; `test:friendly` guards it).
- Colours come from CSS variables and Tailwind theme, not hard-coded hex values.
- Every daily or paid job has a cap and a lock; every send route is idempotent.
- Prefer additive changes; do not refactor unrelated code in a feature change.
- Comments explain **why**, not what.

## Change log

Newest first. One to three lines per pushed change: date, what, why. Keep it free of secrets and personal data.

- 2026-12-18: Attack order gets a **Next move** summary and a **Download CSV** (`nextMove`, `attackCsv` in `lib/sector-opportunity.ts`, formula-safe via `lib/csv.ts`); the pay-back check can prefill from the logged experiment totals.
- 2026-12-18: Advisor feedback, part 2 (Step 02 opportunity map): a persona-layered **touch plan** per industry, an **experiment log** (learning loop: new additive table `Experiment`, route `/api/experiments`, `lib/experiments.ts`, `lib/experiment-stats.ts`; counts typed in by a person, nothing sent) and a **funnel pay-back check** (`lib/unit-economics.ts`, inputs start as the advisor's example). `npm run test:experiments`.
- 2026-12-18: Opportunity map gets an **Attack order** (`lib/sector-opportunity.ts`, `app/AttackOrder.tsx`, `npm run test:attack`) from the Dec 4 advisor call: per industry a red/amber/grey verdict, Census firm count, where the revenue sits (top-20% share), ability-to-pay by size band with a start band, IT-buyer flag, "no competition" shown as a demand risk, and a strategy to test. Only accounting and law have Census counts; others say "not sized". Revenue pool and can-pay are modelled (thresholds in `ASSUMPTIONS`); IT-buyer is an analyst hypothesis.

- 2026-12-15: Session cookie and token now last 10 seconds (`MAX_AGE` in `lib/session.ts`); `app/page.tsx` polls `/api/auth/me` every 2s and redirects to `/login` on 401. Requested by the owner so the site re-prompts for sign-in every 10 seconds.

- **2026-12-03**: Review fixes on `audit-and-improvements`: Step 04 `Rewrite Section` now merges into the latest parts (no lost edits, dropped if you moved to another company); ICP assist returns the parsed rules even if Census mapping fails (`census: null`); partner live-feed stages are always closed as failed on error (no stuck spinner). `test:contacts` covers the partner stages.
- **2026-12-03**: Ankit review round on `audit-and-improvements`: live execution feed (new `StageLog` table, `/api/trace`, `LiveFeed`) for ICP parsing, Step 03 discovery and Step 06 partners; source badges on every insight; Step 01 fitment tips; narrowed outreach hiring signals (`Company.hiringSignals`); Step 02 sector bottlenecks and no pricing UI; Step 03 shortlist (`Company.outreachQueued`, `companies/shortlist`); Step 04 contact picker, CSV upload, four-part editing with `draft-email/section`, single review gate. Schema changes are additive only. New suites: `test:signals`, `test:parts`, `test:contacts`, `test:bottlenecks`.
- **2026-12-03**: Added `docs/VISION.md`, `docs/PROCESS.md`, `docs/CONTEXT.md` and a root `CLAUDE.md` so collaborators (and their Claude) can load full project context from GitHub; added a docs-freshness check (`npm run docs:check`, CI). Documented new env vars `ICS_SECRET` and `APOLLO_DAILY_CALL_LIMIT` in `.env.example`.
- **2026-12-03**: Security hardening and stability fixes from a full-codebase audit (commit `2c36373`): SSRF-safe fetching, atomic send claims with idempotency, same-origin check and CSP headers, spend caps and locks, input caps, CSV/ICS/URL hygiene, error boundaries, additive DB indexes, preview builds no longer touch the production database, 79-check `test:security` suite. Repo made public.
- **Earlier**: Built the six-step workbench, isolated Demo Mode with verified legal-sector data, US TAM/SAM/SOM sizing (commit `77b74d9`), verified competitor facts and partner changes (commit `bb61dc0`). See `git log` for the full history.
