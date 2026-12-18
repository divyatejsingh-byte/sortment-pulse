# Process: how we work on Sortment Pulse

> Read [VISION.md](VISION.md) for the why and [CONTEXT.md](CONTEXT.md) for how the code is built.
> This file is the **working agreement**: how to run the tool, how to change it safely, and how to ship.
> If you change the way the team works (commands, branching, deploy steps, rules), update this file in the same change.

## Quick start (about 5 minutes)

Requirements: Node 20+, npm, Git. No keys are needed to explore.

```powershell
git clone https://github.com/divyatejsingh-byte/sortment-pulse.git
cd sortment-pulse
npm install
copy .env.example .env
npx prisma generate
npx prisma db push
npm run dev
```

Open http://localhost:3000. To sign in locally, put these in `.env` (any values you like for local use):

```
AUTH_ALLOWED_EMAILS=you@example.com
AUTH_PASSWORD=choose-something
AUTH_SECRET=<32 or more random characters>
```

Generate a secret with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.

Without API keys the app runs in practice mode (mock analysis, mock contacts, dry-run sends). Demo Mode (the second tab in the header) needs no keys and no database.

## Secrets and environment variables

- Real keys live only in your local `.env` and in the Vercel project settings. **Never commit them, never paste them into code, docs, issues or chat.** `.env` is git-ignored; `.env.example` is the public template and must never hold real values.
- Every variable is documented in `.env.example` and summarised in [CONTEXT.md](CONTEXT.md#environment-variables).
- If you add a variable, add it to `.env.example` with a comment and to CONTEXT.md in the same change.
- Ask the owner for access to Vercel, Neon (database), Gemini, Hunter, Apollo, Serper and Resend. Collaborators do not get production keys by default; use practice mode locally.

## Branching and shipping

1. Start from the latest `main`: `git checkout main; git pull`.
2. Make a branch: `git checkout -b <short-topic>` (for example `fix-queue-retry`). Do not work directly on `main`.
3. Make the change (see the checklist below). Keep changes small and focused.
4. Run every check (next section) until they are clean.
5. Update the docs (see "Keeping these docs current").
6. Commit with a clear message and open a pull request into `main`.
7. The owner reviews and merges. **Pushing or merging to `main` deploys to production automatically** (Vercel builds from `main`), so only the owner (or someone they explicitly tell) merges.
8. After a merge, check https://sortment-pulse.vercel.app/login loads and the new behaviour works.

Preview builds (any non-`main` branch) skip the database change step on purpose, so a branch can never alter the production database.

## Checks that must pass before a pull request

| Check | Command | Notes |
|---|---|---|
| Typecheck | `npm run typecheck` | Must have no errors |
| Production build | `npm run build` | Also type-checks the scripts folder |
| Security tests | `npm run test:security` | 79 checks, no network |
| Other suites | `npm run test:partners`, `test:discover`, `test:events`, `test:icp`, `test:narrative`, `test:outreach`, `test:signals`, `test:parts`, `test:contacts`, `test:bottlenecks`, `test:attack`, `test:experiments`, `test:demo`, `test:friendly` | All use throwaway SQLite files and mock every external service |
| Smoke test | `npm run test:smoke` | Uses the **network** and real Gemini; can fail once if Gemini misses a figure, so re-run before treating it as broken |

There is no linter configured. `npm run test:friendly` checks plain-language copy and that screens contain no hard-coded hex colours (colours come from the theme).

## Change checklist

- **Does it send, spend or store anything?** Keep the human approval, the quarantine rule and the credit caps. Send routes claim the draft atomically before emailing; do not bypass that.
- **Does it fetch a web page?** Use `fetchHtml` in `lib/scraper.ts`, which goes through `lib/safe-fetch.ts` (blocks internal addresses, caps size). Never call `fetch` directly on a user-supplied URL.
- **Does it add an API route?** Parse the body with `readBody` from `lib/http.ts`, cap lists and string lengths, return `publicError(e)` instead of raw error text, and remember the middleware already requires a session for everything under `/api` except the paths listed in `middleware.ts`.
- **Does it render a link from scraped or AI data?** Wrap it with `safeUrl` from `lib/safe-url.ts`.
- **Does it add a paid or slow job?** Add a daily cap and a per-job lock (`lib/locks.ts`), and make a double click harmless.
- **Does it change the database?** Only additive changes (new tables, new nullable columns, indexes). See below.
- **Does it touch Demo Mode?** It must stay fully offline: no `fetch`, no database. `npm run test:demo` enforces this.
- **Does it add a visible string?** Use plain language. Run `npm run test:friendly`.
- **Did you add or change behaviour?** Add or extend a test in `scripts/`.

## Database changes

- Local development uses SQLite (`prisma/dev.db`, git-ignored). Production uses Postgres on Neon. `scripts/prisma-provider.js` switches the Prisma provider from `DATABASE_URL`, so one schema serves both. A normal local build may rewrite the `provider` line in `prisma/schema.prisma`; do not commit that rewrite unless the provider really should change.
- Production applies the schema with `prisma db push` during the Vercel production build (`scripts/db-push.js`). That is **additive only** in practice. Never run `--force-reset` or `--accept-data-loss` against production, never delete or rename columns without a migration plan agreed with the owner.
- Before any risky data change, take a read-only snapshot and compare row counts (snapshots go to `backups/`, which is git-ignored).

## Working with an AI assistant

This repo is designed so that a collaborator can give any Claude (or other coding assistant) the full context from GitHub.

1. Open the repo in the assistant (Claude Code: run it inside the cloned folder; it automatically reads [`CLAUDE.md`](../CLAUDE.md)).
2. If your assistant does not load `CLAUDE.md` by itself, tell it: *"Read CLAUDE.md, docs/VISION.md, docs/PROCESS.md and docs/CONTEXT.md before changing anything."*
3. Describe the change you want in plain words. The assistant should follow the checklist above, run the checks, and update the docs.
4. Review the diff yourself before you push. Assistants can be confidently wrong.

Tips for assistants working on Windows:
- Prefer the editor/replace tools over shell one-liners for code containing backslashes or regular expressions; shells and heredocs silently mangle `\s`, `\n` and `\b`.
- The repo is edited on Windows, so Git may warn "LF will be replaced by CRLF". That is harmless.
- Route files under `app/api/**/route.ts` may only export HTTP handlers and route config (`GET`, `POST`, `dynamic`, `maxDuration`, ...). Put shared helpers in `lib/`.

## Keeping these docs current

The three docs are a **living memory** of the project. Whenever you push a change:

1. Add a dated entry to the **Change log** at the bottom of [CONTEXT.md](CONTEXT.md) (one to three lines: what changed and why).
2. Update any section of CONTEXT.md, VISION.md or PROCESS.md that the change made untrue (new route, new env var, new table, new rule, new command, a decision reversed).
3. Keep them factual and short. No secrets, no personal data, no production IDs.

Enforcement:
- `CLAUDE.md` tells every assistant to do this as part of any change.
- `npm run docs:check` compares your branch with `main` and fails if code changed but `docs/CONTEXT.md` did not. A GitHub Action runs it on every push and pull request. For a change that genuinely needs no doc update (typo, formatting), put `[skip-docs]` in the commit message.

## Collaborator access

The repo owner adds collaborators under GitHub, Settings, Collaborators. Collaborators open pull requests; they should not push straight to `main`. If you only need to read the project, the repo is public.

## Who to ask

The repo owner is Divyatej Singh (GitHub: `divyatejsingh-byte`). Open an issue or a pull request with your question.
