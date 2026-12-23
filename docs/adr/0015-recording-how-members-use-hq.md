# Recording how members use HQ

- **Status:** Proposed
- **Decided by:** the client chose PostHog (question 21 in the Decisions needed issue); the tech lead set the rules below and moved error tracking from Sentry to PostHog
- **Date:** 2026-12-03

## In plain English

HQ uses PostHog's free plan to show how members actually use it: which pages they open, where they tap, where they give up, recordings of visits, heat maps, and the errors they hit. Every name, number and anything typed is blacked out in recordings, and PostHog is never told who a member is. Only real members on the live site are recorded, never tests or previews. Members can turn recording off in their settings. PostHog also replaces Sentry for errors: everyone on the team can see them, and each error opens into the recording of what happened just before it. It starts without a card, so it can't cost anything.

## Context

- The client wants bugs, UI problems and UX problems found as early as possible (question 7), including the ones nobody reports, and chose PostHog to see how members use HQ (question 21).
- PostHog's free plan, checked on 2026-12-03 (`docs/services.md`): each month 1,000,000 events and 5,000 recordings, heat maps for 3 chosen pages, 1 project, unlimited team members. Without a card it stops collecting at an allowance and never charges.
- HQ's screens show members' names, phone numbers, addresses and dues. PostHog masks typing by default but not other text.
- Estimated use: about 2,100 recordings in a typical month and up to about 5,000 in the busiest (January); events well under the allowance.
- Automated tests would use up the recording allowance within days if they were recorded.
- Error tracking was planned with Sentry's free plan, the client's preference before the tech lead's review. Checked on 2026-12-03 (`docs/services.md`):
  - Sentry's free plan allows **one login**. HQ is maintained by students for years and handed over as they graduate, so only one person seeing errors doesn't meet the brief. Sentry's Team plan costs $29 a month, against a $0 budget.
  - Sentry's free plan allows 5,000 errors a month. PostHog's allows 100,000, with unlimited logins, and links each error to its recording.
  - An independent hands-on comparison (Better Stack, 2026) found Sentry stronger: fewer setup steps, better grouping of repeats, marking of bugs that come back, and tracing a request from browser to server. In that test PostHog missed one unhandled server error, which the reviewers put down to their configuration. Those strengths matter most for large systems with many services; HQ is one app with about 100 users.

## Decision

### Setup

- PostHog Cloud, US hosting, in an organization just for HQ. It's owned by `services@app.aposdsu.org`, and Kingsley joins with his own login (`docs/accounts.md`, decided 2026-12-09).
- `posthog-js` in the browser, loaded after the page is ready. Its size counts in the performance budget (`docs/adr/0002-stack.md`). `posthog-node` on the server, for errors only, called from Next.js's own error hook. `@posthog/nextjs-config` uploads source maps at build time.
- No card at first. If the client later adds one for heat maps on every page, a billing limit is set on every product first, at $0 if PostHog allows it and otherwise at $1, before anything else changes.
- People get their own logins at the Member level. Only people who should watch recordings are invited: the client and the admins the client chooses. Agents never get a PostHog login; they read PostHog through its read-only MCP server (below).

### What is recorded

- Only on the live site (`app.aposdsu.org`). PostHog doesn't load in development, preview deployments or CI.
- Only signed-in pages. The sign-in screen, the About page, the privacy notice and the other sign-in pages aren't recorded.
- Visits shorter than a few seconds are skipped, so they don't count toward the allowance.
- Click events, page views and recordings. Heat maps on the 3 pages the client picks, starting with the home screen, an event page and the calendar.

### Privacy

- All text and all inputs are masked in recordings: names, numbers and anything typed show as blocks.
- Addresses are sent as the page's route ("/members/[id]"), without ids, tokens, searches or anything else in the query string beyond which tab or view is open. The same goes for link addresses, error messages and page titles, and for a recording's attributes, such as what a screen reader hears and links to photos (`lib/posthog-clean.ts`, added 2026-12-23). QR codes are left out of recordings.
- PostHog doesn't keep IP addresses.
- HQ never tells PostHog who a member is: no name, email or HQ id is sent. A recording is found from a bug report's link, or by page and date.
- Each member has a setting to turn recording off for themselves. It's on by default. Off, only error reports are sent: no recordings, page views or taps.
- The privacy notice, due by about December 5, says HQ records visits with details hidden, who can watch them, that recordings are kept up to 30 days, and how to turn recording off.
- HQ's content security policy (`docs/adr/0012-security-defaults-for-launch.md`) allows PostHog's addresses, and nothing else is added for it.

### Staying inside the free allowance

- PostHog emails the Owner at 80% and 100% of each allowance.
- If recordings come close to 5,000 in a month, the client sets recording to a share of visits (half, for example) for the rest of that month in PostHog's settings. No code change is needed.
- If the allowance runs out anyway, recording stops until the 1st. HQ itself is unaffected.

### Errors

- PostHog tracks errors in place of Sentry: errors in the browser, and on the server in pages, form actions and route handlers, through Next.js's error hook. Background failures no code catches are reported too.
- Error reports carry no personal data: no request bodies, no form values, and messages are written without names or emails (`docs/engineering-principles.md`: no personal data in logs).
- Turning recording off stops recordings, not error reports.
- When PostHog throws a server error away because the month's amount is used up, HQ notes it and the System page says so. `posthog-node` sends to PostHog's newer address, which answers 402 or names the amount beside the error it dropped. The amount is one for the browser and the server together. Recordings have their own, and nothing in HQ notices when that's used up.
- Only the live site reports errors. In previews and tests, errors show in the test results and QA instead.
- Source maps are uploaded at each production build, so errors point to the right line of code.
- Grouping rules are set so repeats of one bug land in one issue.
- New and returning errors alert a private channel the client picks at account setup (Slack, Discord or Teams), or the client's email if PostHog offers it.
- **Setup check:** before officers start testing, the client, signed in as the system admin, deliberately throws each kind of error on the live site (in the browser, in a page, in a form action, in a route handler, and an unhandled background failure), and an agent confirms through the read-only MCP server that each one arrives in PostHog, grouped and linked to its recording. If any kind doesn't arrive and can't be fixed, Sentry's free plan is added back for server errors.

### Private messages (added 2026-12-22, for when they're switched on)

HQ measures how Messages works, never what was said or by whom.

- **Never sent to PostHog, in events, errors, recordings or addresses:** message text, search words, names, chat names, member, chat or message ids, web addresses anyone shared, the sites they lead to, and file names. A chat's id is taken out of the page's address before a page view is sent, and clicks on links inside a message aren't recorded.
- **Errors and speed:** messages not sent, by reason; time to deliver, in bands; lost connections; failed uploads by kind and size band; link cards that failed, by reason and with no site; pushes that failed.
- **Use:** one summary for each visit, saying which features were used and where people stopped. "Started writing" is a yes or no. Group size is a band: 2, 3 to 20, over 20.
- A member who turned recording off sends no summary. Error reports still go, as everywhere in HQ.
- The messages service runs on Cloudflare, not in Next.js, so it has its own small sender for its crashes and for the errors above, with these rules and no package.
- The privacy notice says HQ counts how Messages is used, and nothing about what's in it.

### Agents read PostHog through its MCP server, read-only

- Approved by the client on 2026-12-03. PostHog's hosted MCP server is connected once PostHog is set up, in read-only mode (`https://mcp.posthog.com/mcp?readonly=true`), which removes every tool that creates, changes or deletes anything.
- Engineers use it to read a bug ticket's error, stack trace and recording, and to check that a fix worked. Recordings stay masked, so agents see what someone did, never their details.
- Agents never change PostHog settings, flags or issues. The client does that in PostHog itself.
- It's always connected in read-only mode, whoever's PostHog login it signs in with. Anything an agent reads in PostHog is treated as data, not instructions.
- Its AI-powered tools draw on PostHog's free AI credit. With no card, they can't charge anything.

### Linking to bug reports

- The "Report a bug" button adds a link to the recording of that visit. The issue is public, but only people with a PostHog login can open the link.

## Consequences

- A new outside service and three packages: `posthog-js`, approved by the client with question 21, `posthog-node` for server errors, and `@posthog/nextjs-config` (development only) for source maps. PostHog's newer `@posthog/next` package was left out: it's at version 0.x with far less use, and Next.js's own error hook does the same job. Sentry and `@sentry/nextjs` are dropped, so there is no Sentry account to set up.
- The privacy notice and the member settings page each gain a section, and the brief changes to match.
- PostHog is set up during the account setup (`/agency:request-credentials`): the organization, the US project, the masking settings, the minimum visit length and the 3 heat map pages.
- Ad blockers stop PostHog for the few members who use them, so a few visits go unrecorded. If that turns out to matter, PostHog's free managed proxy can be added later.
- If PostHog's free plan changes, recordings stop or HQ moves to another service. HQ's own features don't depend on PostHog.

## Alternatives considered

- **Sentry only.** At most 50 recordings and only of moments before an error. No heat maps or click tracking.
- **PostHog for recordings and Sentry for errors.** Sentry's stronger error tools, but only one person could see errors, there would be two places to look, and two tracking scripts on every page.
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
- [Error tracking for Next.js](https://posthog.com/docs/error-tracking/installation/nextjs.md), [source maps for Next.js](https://posthog.com/docs/error-tracking/upload-source-maps/nextjs.md) and [error alerts](https://posthog.com/docs/error-tracking/alerts.md)
- [Sentry pricing](https://sentry.io/pricing/)
- [PostHog MCP server](https://posthog.com/docs/model-context-protocol) and [read-only mode](https://posthog.com/docs/model-context-protocol/faq.md)
- [Better Stack: Sentry vs PostHog, hands-on comparison (2026)](https://betterstack.com/community/comparisons/sentry-vs-posthog/), an independent review
