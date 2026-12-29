# Background jobs: an outbox in Postgres, delivered by QStash

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review. QStash was the client's choice; this record confirms it for launch and sets how HQ uses it.
- **Date:** 2026-12-02, changed 2026-12-25 (limit alerts always on)

## In plain English

Whenever HQ needs to do something outside itself, like sending an email, updating Google Calendar or sending a push notification, it first writes a note saying so, in the same step as the change that caused it. Upstash QStash then calls HQ back to carry out the note, and retries if it fails. So an email can't be lost when Gmail is down, and a retry can't send it twice. Jobs for later, like reminders, are held until they're due.

QStash stays for launch. Moving these jobs to Cloudflare, where messaging runs, was compared on 2026-12-28 and isn't worth it for launch (see "Moving the jobs to Cloudflare").

## Context

- QStash Free, checked 2026-12-02: 1,000 messages a day, with each retry counted as a message. Up to 7 days' delay, 10 schedules, 1 MB per message, and 3 retries by default with growing waits. A deduplication id is remembered for 10 minutes. QStash can't merge several messages into one delivery. Going over the daily limit is a soft limit: Upstash may get in touch, then refuse with errors. Pay-as-you-go is $1 per 100,000 messages.
- Next.js `after()` can run work after a response, but its docs say it's best-effort and not retried, and to use a background job for things like email.
- The database should wake only when work is due (see "Keeping the database inside its free hours").

## Decision

- **Outbox.** Every outside side effect is a row in an `outbox` table, written in the same transaction as the change, with a unique key.
- **Delivery.** After the transaction, HQ sends QStash one message for that action. QStash calls HQ within seconds, on a route that checks QStash's signature. The route processes every pending outbox row, not only that action's, so anything a lost message left behind goes out with the next one. QStash retries a failed call with growing waits.
- **Safe to repeat.** Every step can run twice without doing it twice:
  - Google Calendar events are created with an id made from HQ's own id, so a repeated create is refused, not duplicated.
  - Each email is recorded per job and person before it's sent and marked sent afterwards. A crash in between can resend one email at most; it can't lose one.
- **Jobs for later.** Reminders, waiting-list holds and similar jobs are rows in a `scheduled_job` table, timed to a 15-minute slot. Jobs due within 7 days go to QStash with that delay. Later ones wait for the daily sweep, which hands over everything due before the next sweep.
- **One message per job, not per person.** "Remind everyone signed up for Saturday's event" is one message. HQ loops over the people and records each one, so a retry skips the people already done. An email to many members is still one message, but several outbox rows of 25 people each, so a failure holds up only its own.
- **Within the function's limit** (added 2026-12-22). Vercel stops a function after 300 seconds.
  - A delivery starts new work for 200 seconds and the daily sweep for 120, which leaves the sweep time for its daily tasks. When that runs out it asks QStash for another delivery and ends. Emails stop between two people, and the next delivery carries on from there. One that got nothing done doesn't ask, so an outage never keeps HQ calling itself all day.
  - A row is held for a minute longer than a function can run, so a hold that's still there when it ends was a delivery that died. QStash's retry arrives before then, so a delivery that finds a row held asks for one more after the hold ends. A delivery that died counts as a try.
  - The rows someone is waiting for (password resets, sign-in codes, an invitation sent by hand) go first, then quick work, an import's invitations, and emails to many people.
- **The daily sweep** (one QStash schedule, 6:00 am in the chapter's time zone) does all the daily work in one wake:
  - hands over jobs and retries stuck outbox rows;
  - checks guests' answers in Google for upcoming events, and puts Google's copies of events back in line with HQ's;
  - refreshes members' busy times for the heat map;
  - checks shared files and linked meeting minutes, and notifies members when minutes changed;
  - adds late fees for dues still owed once their grace period has ended, and sends "Close this event" for events still open the day after they ended and again on day 5. Both are once-a-day checks against today's date, so they need no job per member or per event and nothing to re-time when a date moves;
  - deletes the remaining uploads of tasks whose due date or term has ended (whether a task is closed is worked out from its dates whenever it's read, so the sweep doesn't close tasks);
  - checks usage against Neon's, Gmail's and QStash's limits and sends the limit alerts, which are always on at fixed levels (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`). Only who gets them is a setting, and every system admin always does. Changed 2026-12-25, the client's decision: until then the system admin turned each alert on and set its levels, with only the database-hours alert on to start. Nobody has a reason to go without a warning before a limit, and a level is a number few can judge.
- **Nightly backup.** A scheduled GitHub Actions workflow runs `pg_dump`, encrypts the file, and uploads it to a private R2 bucket. R2 deletes backups after 30 days. The backup is never uploaded as an Actions artifact, because the repo is public. GitHub can skip scheduled runs, so the daily sweep emails the system admin and the client if the newest backup is more than 48 hours old.
- **Budget.** A busy day should use about 300 of the 1,000 messages: about 150 actions with side effects, about 100 scheduled jobs, the sweep and some retries. The day's count shows on the System page, and its alert goes out at 80% (always on since 2026-12-25).

## Consequences

- Side effects arrive a few seconds after the action. Screens say "confirmed, email on its way" rather than waiting.
- If QStash refuses a message or is down, the server that queued the work delivers it itself, right after the answer, for up to a minute (added 2026-12-23). Rows are claimed as in any delivery, so nothing goes twice. It then asks QStash once more for whatever is left. Jobs saved for later that QStash didn't take are handed over by the next delivery. Without one, they wait for the daily sweep.
- A 401 from QStash means `QSTASH_TOKEN` is wrong and every message will be refused, so it's reported on its own.
- Every new kind of side effect goes through the outbox. The reviewer blocks direct calls to Gmail, Google Calendar or push from a request.

## Moving the jobs to Cloudflare

Compared on 2026-12-28, now that messages run on Cloudflare's free plan (limits read from Cloudflare's pages that day). **Decision: stay on QStash for launch.** Moving would be its own ticket, started only if a trigger below happens.

| | QStash Free (now) | Cloudflare Queues, Workers Free | Cloudflare Workflows, Workers Free |
| --- | --- | --- | --- |
| Daily allowance | 1,000 messages, each retry counted | 10,000 operations; a delivery is about 3 (write, read, delete), each retry adds a read: about 3,300 deliveries | The limits page lists no daily step cap, but up to 1,024 steps per instance, 100 at once, and executions share the 100,000 Workers requests a day. `docs/services.md` says 3,000 steps a day; the two disagree, so it isn't settled |
| Delay | Up to 7 days | Up to 24 hours | Sleeps for weeks |
| Retries | 3 by default, growing waits | Up to 100 | Per step |
| Held if nobody takes it | Retried, then dropped | 24 hours, not changeable | 3 days after finishing |
| Schedules | 10 | 5 cron triggers for the whole account, shared | Started by a Worker |
| Work per call | None: it calls HQ | 10 ms processor time per call on the free plan | 10 ms per step |
| Planned use on a busy day | About 300 of 1,000 | The same jobs would be about 900 of 10,000 operations | Not worked out |

What this means:

- **The jobs can't run on Cloudflare itself.** Sending Gmail, writing Google Calendar and reading the database take far more than 10 ms of processor time, and need HQ's code and secrets. A Cloudflare job could only forward to HQ's own route, which is what QStash does. Moving would add a hop and a Worker to look after, not remove one.
- **More room, but not needed yet.** Queues would give about three times the daily count for deliveries. The planned 300 a day is a third of QStash's 1,000, and the System page counts the real number each day, with an alert. If it passes 60% on ordinary days, that's the trigger to move.
- **Worse in two ways.** Delays stop at 24 hours, so later jobs would all depend on the daily sweep (as they already do past 7 days, only sooner); and the account's 100,000 requests a day, and its daily cut-off that comes late, would be shared with messages. A busy messages day could then stop password resets and sign-in codes too. Today a messages pause leaves HQ's emails alone.
- **A gain.** HQ would check one signature scheme (the messages service's signed calls) instead of two, and lose the QStash token.
- **The outbox stays either way.** Writing the note in the same transaction as the change is what keeps an email from being lost; only the thing that calls HQ back would change.

Triggers for a ticket to move: QStash's daily count over 60% on ordinary days, QStash refusing messages, or Upstash ending the free plan. Until then, the messages service keeps its own alarms and is the only code on Cloudflare.

## Alternatives considered

- **Vercel Cron.** Once a day on Hobby: too coarse for reminders and holds.
- **Vercel Schedules (beta).** Every 15 minutes with up to 15 minutes' jitter, and limits that may change.
- **Vercel Workflows.** Built on Vercel Queues, which is in beta.
- **Inngest.** A more generous free plan (50,000 runs and steps a month), but a larger package and another dashboard, for the same pattern.
- **Cloudflare Workflows.** Needs a second codebase deployed to Cloudflare. Revisited once private messages put one there: see "Moving the jobs to Cloudflare" below.

## Sources

- [QStash pricing](https://upstash.com/pricing/qstash), [retries](https://upstash.com/docs/qstash/features/retry), [deduplication](https://upstash.com/docs/qstash/features/deduplication), [over the limit](https://upstash.com/docs/qstash/overall/pricing)
- [Next.js `after()`](https://nextjs.org/docs/app/api-reference/functions/after)
- Alternatives and their limits: `docs/services.md`
