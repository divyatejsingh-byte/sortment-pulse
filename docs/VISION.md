# Vision: Sortment Pulse

> Read this first if you are new to the project. It explains **why** the tool exists and what "good" looks like.
> How the work is done day to day is in [PROCESS.md](PROCESS.md). How the code is built is in [CONTEXT.md](CONTEXT.md).
> If you change what the tool is *for*, who it is *for*, or a principle below, update this file in the same change.

## What it is

**Sortment Pulse** is the go-to-market workbench for **Sortment**. It finds the companies Sortment should sell to, explains the market they are in, writes honest outreach, and keeps a person in charge of every email that leaves.

Live at https://sortment-pulse.vercel.app (sign-in required). Code: https://github.com/divyatejsingh-byte/sortment-pulse

Sortment sells to **mid-sized professional-services firms** (accounting, tax, legal, compliance) in the United States that have several offices and a **small marketing team**. These firms hold a lot of client data but have little marketing staff, so Sortment's pitch is: work on the data the firm already has, let anyone ask for an audience in plain English, and hold every message for a partner's sign-off before it goes out.

## The problem the tool solves

A small team that wants to reach hundreds of the right firms normally has three bad options: buy a stale list, hire an agency, or spend weeks on manual research. Each one produces generic outreach that people ignore, and any of them can send something false or embarrassing to a real person.

Sortment Pulse replaces that with one guided path where **every claim is traceable to a source and nothing is sent without a human saying yes**.

## Who uses it

- The Sortment founders and growth team (the people allowed to sign in).
- Student or hackathon contributors extending the tool, usually with an AI coding assistant (see [PROCESS.md](PROCESS.md#working-with-an-ai-assistant)).
- Reviewers watching the **Demo Mode** walkthrough, which needs no sign-in data and touches no real people.

## The six-step path

The sidebar is the product. Each step has its own colour and a plain-language title.

| # | Step | The question it answers |
|---|---|---|
| 01 | Define ICP | Who do we want to reach? (described in plain English, turned into scoring rules) |
| 02 | Market & Competitors | What is changing for them, who else sells to them, where can we stand out? |
| 03 | Target Pipeline | Which companies fit, and how well? (scored 0 to 100 against the ICP) |
| 04 | Direct Outreach | What do we say, and has a person approved it? |
| 05 | Events & Seminars | Where can we meet them in person? |
| 06 | Channel Partners | Which agencies already serve them and could recommend us? |

## Principles (these decide arguments)

1. **Human in the loop, always.** An email is sent only if a person approved that exact text, the recipient's address is verified (`valid` or `accept_all`), and the lead is not rejected. Editing or regenerating a draft clears the approval. This is enforced on the server from database state, never from what the browser says.
2. **Real data only.** No invented companies, contacts, figures or quotes. If a fact cannot be traced to a source, the tool says "unknown" instead of guessing. In production the app refuses anything that could be made up (see `REAL_DATA_ONLY` in CONTEXT.md).
3. **Show the evidence.** Facts carry a source URL and a quote. AI wording is grounded in that evidence and every figure in a draft must appear in it.
4. **Spend credits carefully.** Hunter, Apollo, Serper and Gemini cost money or free-tier allowance. Work is deduplicated, gated by the ICP score, capped per day, and never repeated.
5. **Plain language.** Screens use everyday words, not jargon. A first-time user should know what to press next.
6. **Honest about limits.** Where a number is an estimate (for example market size) or a summary is AI-written, the screen says so.
7. **Safe by default.** Fail closed: missing login settings turn login off, missing keys in production turn features off, internal addresses are never fetched, and the Demo Mode cannot reach the database or the network.
8. **Never destroy data.** The production database is migrated additively. No resets, no forced pushes, no schema changes that drop columns without an explicit decision by the owner.

## Where it is today

All six steps work against a real database, with real discovery, scoring, contact lookup, drafting, events, competitor intelligence and channel-partner discovery. A security and stability audit was completed and merged (see the change log in CONTEXT.md).

## Where it could go next (ideas, not commitments)

Update this list as ideas are built or dropped.

- Per-user accounts and rotatable reset links instead of one shared password.
- A shared-store rate limiter (today it is per server instance).
- Pinning outbound connections to the vetted IP (removes the DNS-rebinding gap in the SSRF guard).
- Cross-instance claims for paid enrichment calls (today they are protected per process).
- More verified Demo Mode sectors beyond Legal, Tax & Accounting and Advisory/Compliance.
- Reply tracking and funnel reporting once emails are sent.
- Upgrading Next.js to the next major version to clear the remaining dependency advisories.

## What the tool is **not**

- Not a bulk email blaster. There is no "send to all" button.
- Not a data broker. It reads public company pages and uses the licensed lookup services the owner configures.
- Not autonomous. The AI proposes; a person decides.
