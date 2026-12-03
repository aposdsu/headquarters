# Keeping the database inside its free hours

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review
- **Date:** 2026-12-02

## In plain English

Neon's free plan gives HQ's database about 13 awake hours a day on average. When the month's hours run out, the database stops, and all of HQ with it, until the 1st. The database falls asleep five minutes after it was last used, so anything that touches it at odd hours costs at least five minutes of awake time.

HQ is built so that only real people using HQ keep the database awake. Background jobs are grouped into a few fixed times, outside services never wake it on their own schedule, public pages don't use it, and browsers never check in on a timer. The tech lead watches usage from the first week of officer testing and gets an alert if a month is heading over.

## Context

Checked on Neon's own pages, 2026-12-02:

- The free plan gives 100 compute-hours a month per project. At the smallest size (0.25), that's 400 awake hours a month, about 13 a day. Every branch in a project draws on the same allowance. Free accounts can have up to 100 projects.
- The database sleeps after 5 minutes with no queries, and that can't be changed on Free. Each new connection restarts the 5-minute timer.
- When the hours run out, the database is suspended until the next month or until the plan is upgraded. No data is lost.
- The cheapest paid plan (Launch) bills every compute-hour from the first one, at $0.106 each, with no free allowance and no monthly minimum. A full month of 400 awake hours at size 0.25 costs about $10.60, plus about $0.20 of storage. The roadmap's "$0.106 per extra compute-hour" was wrong: upgrading means paying for all hours, not only the ones over 400.
- Neon's API that reports usage is for paid plans only. The project details may include usage numbers on Free, but Neon doesn't document them.

What this means for HQ: during term, members will use HQ from morning to around midnight. If someone is on HQ in most five-minute stretches of that time, that's up to 16 awake hours a day, which is over budget. So ordinary page views matter as much as background jobs.

## Decision

1. **Smallest size, always.** The production database is fixed at 0.25 with no autoscaling.
2. **Production hours are only for production.** A second Neon project, "dev", serves local development and Vercel preview deployments. Tests run on PGlite, and CI uses a throwaway Postgres in the GitHub runner.
3. **No timers in the browser.** No page, component or service worker calls HQ on a repeating timer. The bell's unread count comes with each page, and new notifications reach phones by push.
4. **Fewer session queries.** Better Auth checks the session from a signed cookie for up to 5 minutes before asking the database again.
5. **Public pages never wake the database.** The home page, privacy notice and help page are static. Guest event and calendar pages are cached and refreshed when the event changes. Any uptime check uses a route that doesn't touch the database.
6. **Background work runs in fixed slots.** Scheduled jobs run only at :00, :15, :30 and :45. Reminders round to the slot before they're due and deadlines to the slot after, so a waiting-list hold never ends early. Jobs that fall in the same slot share one wake. One daily sweep runs at 6:00 am in the chapter's time zone. Nothing repeats more often than daily.
7. **Outside services don't wake it.** HQ doesn't use Google's change notifications (see "Google calendars"). If members get private calendar feeds, the feeds are served from R2 without the database (same record).
8. **Usage is watched.** The daily sweep reads the month's usage from Neon's project details and alerts the tech lead at 50% of the month's hours, or as soon as the month is on pace to run out. If Neon leaves those numbers empty on Free, the tech lead checks Neon's dashboard every Monday instead, starting with officer testing.
9. **Measure before adding caching.** Officers' testing in December gives real numbers. If weekdays run above 11 awake hours, the next step is caching each member's pages and refreshing them when their data changes. That caching isn't built before the numbers ask for it.

## Consequences

- Reminders can arrive up to 15 minutes before their nominal time.
- Engineers can't add polling, short-interval jobs or webhook handlers that query the database without a new decision record. The reviewer checks for these.
- If a month still runs over, HQ stops until the 1st unless it moves to the paid plan, which costs about $10 to $13 for a full month at our size. That needs the client's approval, asked in the Decisions needed issue.

## Sources

- [Neon pricing](https://neon.com/pricing) and [plans](https://neon.com/docs/introduction/plans)
- [Compute lifecycle](https://neon.com/docs/introduction/compute-lifecycle) and [managing computes](https://neon.com/docs/manage/computes)
- [Consumption metrics](https://neon.com/docs/guides/consumption-metrics) and [project details API](https://neon.com/docs/reference/api/projects/get-project)
