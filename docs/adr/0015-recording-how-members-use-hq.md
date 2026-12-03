# Recording how members use HQ

- **Status:** Proposed
- **Decided by:** the client chose PostHog (question 21 in the Decisions needed issue); the tech lead set the rules below
- **Date:** 2026-12-03

## In plain English

HQ uses PostHog's free plan to show how members actually use it: which pages they open, where they tap, where they give up, recordings of visits, and heat maps. Every name, number and anything typed is blacked out in recordings, and PostHog is never told who a member is. Only real members on the live site are recorded, never tests or previews. Members can turn recording off in their settings. It starts without a card, so it can't cost anything.

## Context

- The client wants bugs, UI problems and UX problems found as early as possible (question 7), including the ones nobody reports, and chose PostHog to see how members use HQ (question 21).
- PostHog's free plan, checked on 2026-12-03 (`docs/services.md`): each month 1,000,000 events and 5,000 recordings, heat maps for 3 chosen pages, 1 project, unlimited team members. Without a card it stops collecting at an allowance and never charges.
- HQ's screens show members' names, phone numbers, addresses and dues. PostHog masks typing by default but not other text.
- Estimated use: about 2,100 recordings in a typical month and up to about 5,000 in the busiest (January); events well under the allowance.
- Automated tests would use up the recording allowance within days if they were recorded.

## Decision

### Setup

- PostHog Cloud, US hosting, in an organization created with a chapter email address so it stays with the chapter. The client is its Owner.
- One package, `posthog-js`, loaded in the browser after the page is ready. Its size counts in the performance budget (`docs/adr/0002-stack.md`). No server package.
- No card at first. If the client later adds one for heat maps on every page, a billing limit is set on every product first, at $0 if PostHog allows it and otherwise at $1, before anything else changes.
- People get their own logins at the Member level. Only people who should watch recordings are invited: the client, the admins the client chooses, and the tech lead.

### What is recorded

- Only on the live site (`hq.aposdsu.org`). PostHog doesn't load in development, preview deployments or CI.
- Only signed-in pages. The public home page and sign-in pages aren't recorded.
- Visits shorter than a few seconds are skipped, so they don't count toward the allowance.
- Click events, page views and recordings. Heat maps on the 3 pages the client picks, starting with the home screen, an event page and the calendar.

### Privacy

- All text and all inputs are masked in recordings: names, numbers and anything typed show as blocks.
- PostHog doesn't keep IP addresses.
- HQ never tells PostHog who a member is: no name, email or HQ id is sent. A recording is found from a bug report's link, or by page and date.
- Each member has a setting to turn recording off for themselves. It's on by default.
- The privacy notice, due by about December 5, says HQ records visits with details hidden, who can watch them, that recordings are kept up to 30 days, and how to turn recording off.
- HQ's content security policy (`docs/adr/0012-security-defaults-for-launch.md`) allows PostHog's addresses, and nothing else is added for it.

### Staying inside the free allowance

- PostHog emails the Owner at 80% and 100% of each allowance.
- If recordings come close to 5,000 in a month, the tech lead sets recording to a share of visits (half, for example) for the rest of that month in PostHog's settings. No code change is needed.
- If the allowance runs out anyway, recording stops until the 1st. HQ itself is unaffected.

### Linking to bug reports

- The "Report a bug" button adds a link to the recording of that visit. The issue is public, but only people with a PostHog login can open the link.

## Consequences

- A new outside service and package, approved by the client with question 21.
- The privacy notice and the member settings page each gain a section, and the brief changes to match.
- PostHog is set up during the account setup (`/agency:request-credentials`): the organization, the US project, the masking settings, the minimum visit length and the 3 heat map pages.
- Ad blockers stop PostHog for the few members who use them, so a few visits go unrecorded. If that turns out to matter, PostHog's free managed proxy can be added later.
- If PostHog's free plan changes, recordings stop or HQ moves to another service. HQ's own features don't depend on PostHog.

## Alternatives considered

- **Sentry only.** Already in use, but at most 50 recordings and only of moments before an error. No heat maps or click tracking.
- **Microsoft Clarity.** Free with unlimited heat maps, but Microsoft keeps the data and uses it for its own products and advertising, and its default settings leave names visible.
- **Vercel Web Analytics.** Page views only on Hobby: no clicks, recordings or heat maps.

## Sources

- [PostHog pricing](https://posthog.com/pricing.md) and [FAQ](https://posthog.com/faq.md)
- [Heat maps on the free plan](https://posthog.com/docs/toolbar/heatmaps.md)
- [Controlling which sessions are recorded](https://posthog.com/docs/session-replay/how-to-control-which-sessions-you-record.md)
- [Recording privacy controls](https://posthog.com/docs/session-replay/privacy)
- [Data collection and IP addresses](https://posthog.com/docs/privacy/data-collection)
- [Billing limits and alerts](https://posthog.com/docs/billing/limits-alerts)
- [Members](https://posthog.com/docs/settings/organizations.md) and [access levels](https://posthog.com/docs/settings/access-control.md)
