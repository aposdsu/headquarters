# One copy of HQ per chapter

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review
- **Date:** 2026-12-02

## In plain English

Each chapter that uses HQ runs its own copy: its own website address, database, Google accounts and file storage. There is no single HQ that many chapters sign in to. The code is shared on GitHub, and nothing in it is specific to this chapter, so another chapter can set up its own copy from the setup guide.

## Context

- The brief requires that other chapters can run HQ, with names, words, colors and logo in settings.
- Everything HQ runs on is sized for one chapter on a free plan: Neon's 1 GB and about 13 awake hours a day, 2,000 emails a day per Gmail account, 1,000 QStash jobs a day, and Vercel Hobby, which allows one person and non-commercial use.
- HQ's calendars, email and shared files already belong to the chapter's own Google Workspace, so they're separate per chapter whichever way HQ runs.
- A shared HQ would make this chapter's students responsible for every other chapter's members' data, uptime and running costs.

## Decision

- One copy per chapter. Each copy has its own Vercel project, Neon database, Cloudflare R2 bucket, QStash account, Google Workspace accounts and Google Cloud projects.
- No chapter id on tables, and no code for choosing between chapters. Everything a chapter would change lives in settings or environment variables.
- `docs/setup-accounts.md` is written so a new chapter can follow it without help.

## Consequences

- Every other chapter repeats the setup: about six accounts, and Google's app review if it wants members to connect their personal calendars. Without that review, the calendar-reading switch simply stays off for them.
- Each chapter installs HQ's updates itself, by updating its copy from GitHub.
- If a region or the national organization later wants one HQ for many chapters, that is a new project: a chapter id on every table, Google connections per chapter, and paid hosting.

## Alternatives considered

- **One shared HQ for every chapter.** One Google review and one place to update. Rejected for launch: it touches every table and every query, it would take weeks before January 1, and the free plans couldn't carry more than one chapter.
