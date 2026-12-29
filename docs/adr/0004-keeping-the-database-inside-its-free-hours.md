# Keeping the database inside its free hours

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review
- **Date:** 2026-12-02, changed 2026-12-25 (the alert's levels are fixed)

## In plain English

Neon's free plan gives HQ's database about 13 awake hours a day on average. When the month's hours run out, the database stops, and all of HQ with it, until the 1st. The database falls asleep five minutes after it was last used, so anything that touches it at odd hours costs at least five minutes of awake time.

HQ is built so that only real people using HQ keep the database awake. Background jobs are grouped into a few fixed times, outside services never wake it on their own schedule, public pages don't use it, and browsers never check in on a timer. HQ checks its own usage every day and emails the system admin and the client if a month is heading over.

## Context

Checked on Neon's own pages, 2026-12-02:

- The free plan gives 100 compute-hours a month per project. At the smallest size (0.25), that's 400 awake hours a month, about 13 a day. Every branch in a project draws on the same allowance. Free accounts can have up to 100 projects.
- The database sleeps after 5 minutes with no queries, and that can't be changed on Free. Each new connection restarts the 5-minute timer.
- When the hours run out, the database is suspended until the next month or until the plan is upgraded. No data is lost.
- The cheapest paid plan (Launch) bills every compute-hour from the first one, at $0.106 each, with no free allowance and no monthly minimum. A full month of 400 awake hours at size 0.25 costs about $10.60, plus about $0.20 of storage. The roadmap's "$0.106 per extra compute-hour" was wrong: upgrading means paying for all hours, not only the ones over 400.
- Neon's consumption history API is for paid plans only (Free gets "403 Forbidden"). On Free, Neon documents tracking usage through the project details endpoint instead: `compute_time_seconds` (CU-seconds this billing period; 100 CU-hours is 360,000), `active_time_seconds`, `data_transfer_bytes` and `consumption_period_start`. Neon says these are approximate, for monitoring rather than billing.

What this means for HQ: during term, members will use HQ from morning to around midnight. If someone is on HQ in most five-minute stretches of that time, that's up to 16 awake hours a day, which is over budget. So ordinary page views matter as much as background jobs.

## Decision

1. **Smallest size, always.** The production database is fixed at 0.25 with no autoscaling.
2. **Production hours are only for production.** A second Neon project, "aposdsu-app-dev", serves local development and Vercel preview deployments. Tests run on PGlite, and CI uses a throwaway Postgres in the GitHub runner.
3. **No timers in the browser.** No page, component or service worker calls HQ on a repeating timer. The bell's unread count comes with each page, and new notifications reach phones by push.
4. **Fewer session queries.** Better Auth checks the session from a signed cookie for up to 5 minutes before asking the database again.
5. **Public pages never wake the database.** The sign-in screen at `/`, the About page, the privacy notice and the help page are static. A signed-in member's home page is also at `/`, and Next.js picks which of the two to show from the session cookie alone. Guests see events on Google's own public calendars, not in HQ. Any uptime check uses a route that doesn't touch the database. The chapter blog's public RSS feed and its JSON list of public posts (client decision, 2026-12-08, built in milestone 4 since 2026-12-21) are static files too: HQ rebuilds both when a post is published, changed or unpublished, while the member doing it already has the database awake, and they're served from cache or storage, as are public posts' images (`docs/adr/0019-public-blog-images.md`). A visit to the chapter website or an RSS reader checking on its own timer never queries the database; the website does its own search, filtering and sorting over the JSON list.
6. **Background work runs in fixed slots.** Scheduled jobs run only at :00, :15, :30 and :45. Reminders round to the slot before they're due and deadlines to the slot after, so a waiting-list hold never ends early. Jobs that fall in the same slot share one wake. One daily sweep runs at 6:00 am in the chapter's time zone. Nothing repeats more often than daily.
7. **Outside services don't wake it.** HQ doesn't use Google's change notifications (see "Google calendars"). The private calendar feed is parked (client answer to question 18).
8. **Usage is watched by HQ itself, not by a person or an AI.** The daily sweep reads the month's usage from Neon's project details endpoint (`compute_time_seconds` and `data_transfer_bytes`, using a Neon API key kept in Vercel's environment) and emails the system admin and the client at 50% and 80% of the month's hours, or as soon as the month is on pace to run out, with the expected date and cost. It does the same for the 5 GB of data the plan may send out in a month, in an email of its own, because that running out stops the database just as the hours do. This alert is always on at these levels, and only who gets it is a setting (changed 2026-12-25, the client's decision: it used to start on, with its levels a system admin setting). The same numbers show on the System page whenever someone opens it.
9. **Measure before adding caching.** Officers' testing in December gives real numbers. If weekdays run above 11 awake hours, the next step is caching each member's pages and refreshing them when their data changes. That caching isn't built before the numbers ask for it.

## Consequences

- Reminders can arrive up to 15 minutes before their nominal time.
- Engineers can't add polling, short-interval jobs or webhook handlers that query the database without a new decision record. The reviewer checks for these.
- If a month is on pace to run over, HQ's daily check emails the client the expected date and cost, and the client switches the project to the paid plan in the Neon Console (Billing, Change plan), approved in advance (question 20, 2026-12-03). The switch needs the account owner and a card, so agents never make it. If the hours run out first, the database stops, and upgrading brings it back straight away. Neon bills only the hours used after the switch, every one of them: about $2 for the last 5 days of a month, at most $10 to $13 for a whole month at our size, and bills under $0.50 aren't collected. The client moves it back to free at the start of the next month.

## Sources

- [Neon pricing](https://neon.com/pricing) and [plans](https://neon.com/docs/introduction/plans)
- [Compute lifecycle](https://neon.com/docs/introduction/compute-lifecycle) and [managing computes](https://neon.com/docs/manage/computes)
- [Consumption metrics](https://neon.com/docs/guides/consumption-metrics) and [project details API](https://neon.com/docs/reference/api/projects/get-project)
