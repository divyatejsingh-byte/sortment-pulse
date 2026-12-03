# CLAUDE.md: read this before changing anything

This is **Sortment Pulse**, a go-to-market tool (Next.js 15, React 19, Prisma, Gemini, Hunter, Apollo, Serper, Resend). Live: https://sortment-pulse.vercel.app. Pushing to `main` deploys to production.

## Load context first

Read these three files (they are short) before you plan or edit:

1. [docs/VISION.md](docs/VISION.md): why the tool exists and the principles that decide arguments.
2. [docs/PROCESS.md](docs/PROCESS.md): how to run, check, branch and ship; the change checklist.
3. [docs/CONTEXT.md](docs/CONTEXT.md): architecture, routes, data model, security model, env vars, change log.

`README.md` has older, more detailed module notes.

## Non-negotiable rules

- **Human approval before any email is sent.** Never add an auto-send path or a "send to all" button. Send routes claim the draft atomically and are idempotent; keep it that way.
- **Real data only.** Never invent companies, contacts, figures, quotes or sources. Unknown stays unknown.
- **Demo Mode stays offline**: no `fetch`, no database. `npm run test:demo` must pass.
- **Never touch production data**: no `prisma db push --force-reset`, no `--accept-data-loss`, no dropping or renaming columns. Schema changes are additive only.
- **Never commit or print secrets.** `.env` is git-ignored; `.env.example` holds names and comments only.
- **Fetch user-supplied URLs only through `lib/safe-fetch.ts`** (via `fetchHtml`). Parse API bodies with `readBody`, return `publicError(e)`. Wrap scraped/AI links with `safeUrl`.
- **Every paid or slow job has a daily cap and a lock** (`lib/credits.ts`, `lib/locks.ts`).
- Route files under `app/api/**/route.ts` export only HTTP handlers and route config.
- Do not push to `main` or merge unless the repo owner told you to. Work on a branch and open a pull request.

## Before you finish any change

Run `npm run typecheck`, `npm run build` and the relevant `npm run test:*` scripts (the full table is in docs/PROCESS.md). `npm run test:security` must stay green.

## Keep the docs current (required, part of every change)

The docs are how the next collaborator's Claude learns what you did. **In the same commit as your code change:**

1. Add a dated line at the top of the **Change log** in `docs/CONTEXT.md` (what changed and why, one to three lines).
2. Edit any section of `docs/CONTEXT.md`, `docs/VISION.md` or `docs/PROCESS.md` that your change made untrue: a new route, table, env var (also add it to `.env.example`), command, rule, or a reversed decision.
3. If you changed the product's purpose, audience or a principle, update `docs/VISION.md`. If you changed how people work (commands, branching, deploy), update `docs/PROCESS.md`.
4. No secrets, personal data or production IDs in the docs.

`npm run docs:check` fails when code changed but `docs/CONTEXT.md` did not (CI runs it too). Use `[skip-docs]` in the commit message only for changes that truly need no doc update (typos, formatting).

## Environment notes

- Windows development: prefer the Edit tool over shell one-liners for code with backslashes or regexes; shells mangle them.
- A local build may rewrite the `provider` line in `prisma/schema.prisma` (SQLite vs Postgres). Do not commit that rewrite unless the provider really changes.
