# The app reads counts from PostHog, never who

- **Status:** Proposed
- **Decided by:** Kingsley (2026-12-25, the Services design: counts only, never names); the way it's done, tech lead, for #931
- **Date:** 2026-12-28
- **Builds on:** [0015](0015-recording-how-members-use-hq.md), which sends visits and errors to PostHog

## In plain English

Until now the app only sent things to PostHog. PostHog's page on Services now shows how many people used the app each day for 13 days, which pages were opened most in the last 7, and the month's errors. The app asks PostHog for those numbers when a system admin opens the page or presses Refresh. It never asks who: no names, emails or member ids come back, and none are shown.

## Context

- **PostHog has every visit,** with the member's PostHog id and the address of each page they opened (0015). Some addresses hold an id, such as a member's profile.
- **Its query API** takes one SQL-like query (HogQL) and answers with rows [1]. It allows 240 queries a minute, 2,400 an hour and 3 at once for a project, and works on the free plan [1, 2].
- **A personal key can be limited** to one scope, `query:read`, and one project [3]. It can read anything in the project, so what keeps names out is the questions the app asks, and what it does with the answers.
- **Embedding PostHog's own dashboard** was ruled out in the design: on the free plan a shared link opens for anyone who has it.

## Decision

1. **Three queries, each answering only numbers:** people a day (`uniq(person_id)` by day, so each person is counted and never named), visits by page address, and the month's `$exception` events. Nothing asks for a person's properties, an email or a distinct id.
2. **Addresses become page names.** Each address is turned into the name of the menu page it's under ("/members/…" is Members), and one under no menu page is dropped, so an id or an email in an address never reaches the screen.
3. **The key** is `POSTHOG_READ_KEY`, a personal key with only "Query: Read" for the one project. It's separate from `POSTHOG_API_KEY`, which uploads source maps and needs other scopes. Without it, PostHog's page says the app has no key yet.
4. **When it's asked:** only when a Services page that shows PostHog opens, when someone comes back to it after more than a minute, and on Refresh. A visit within 30 seconds of the last answer uses that answer. Three queries a read is far under PostHog's limits.
5. **What's kept:** the last answer, counts and page names only, so the page shows it while it asks again.

## Consequences

- Whoever holds the key can read every event in the project, names included, if they use it outside the app. It's a Production secret, made by someone in the PostHog organization, and replaced when they leave it.
- A new page in the menu shows in the list by its name with no change here; a page outside the menu isn't counted.

## Sources

1. [PostHog: Queries API](https://posthog.com/docs/api/queries) (checked 2026-12-28)
2. [PostHog: API rate limits](https://posthog.com/docs/api) (checked 2026-12-28)
3. [PostHog: API scopes](https://posthog.com/docs/api/scopes) (checked 2026-12-28)
