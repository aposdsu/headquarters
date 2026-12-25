---
name: side-effects
description: "How to add an email, a Google Calendar change, a push notification, a job for later or daily work in HQ: through the outbox and QStash, with retries, steps that don't repeat, 15-minute slots and the database's sleep rules. Use whenever a ticket makes HQ do something outside itself, or do something later."
---

# Adding a side effect or a job

HQ never calls Gmail, Google Calendar or push from a request (`docs/adr/0005`). The action writes a row saying what to do, in its own transaction; QStash then calls HQ back to do it, and retries until it works. The reviewer blocks a direct call.

The code is in `server/jobs/`:

| File | What's there |
|---|---|
| `outbox.ts` | `queueSideEffect`, `processOutbox` and the `Step` a handler gets |
| `schedule.ts` | `scheduleJob`, and the sweep's `handOverJobs` |
| `slots.ts` | `slotFor`: reminders to the slot before, deadlines to the slot after |
| `work/` | one file per feature: its `handlers` and its `daily` tasks |
| `handlers.ts` | the `handlers` and `dailyTasks` lists, built from `work/` |
| `routes.ts` | the delivery and sweep routes (`/api/jobs/deliver`, `/api/jobs/sweep`), and `jobCallsToday` for the System page |
| `qstash.ts` | the only code that talks to QStash |

## Something outside HQ, now (an email, a calendar change)

1. **Queue it inside the action's `run`**, with `tx`:

   ```ts
   await queueSideEffect(tx, {
     key: `invite-email:${invitation.id}`,
     kind: "invite-email",
     payload: { invitationId: invitation.id },
   });
   ```

   - The **key** names this one side effect. Queueing the same key again is ignored, so a retried action queues it once. Build it from HQ's own ids.
   - The **payload** holds ids, not copies of names or addresses: the handler reads the current record, so a member who fixed their email before delivery gets it at the new address.
   - If the action's transaction rolls back, the row is gone too and nothing is sent. `defineAction` asks QStash for a delivery once the change commits; you don't.

2. **Add a handler** for the kind, written next to what it sends (`server/email/invite.ts`, say), and list it in the feature's file under `server/jobs/work/` (make one for a new feature, then run `pnpm lists`, which install, typecheck, dev, build and test also run):

   ```ts
   export default {
     handlers: {
       "invite-email": sendInviteEmail,
     },
   } satisfies Work;
   ```

   Each kind is handled by one file; two files with the same kind fail at startup.

   The handler gets `{ payload, step, db }`. Validate the payload with zod first, since it's whatever was stored.

3. **Wrap each outside call in a `step`** with a name that's unique within the row:

   ```ts
   await step("email", () => gmail.send(message));
   await step("calendar", () => calendar.insert(event));
   ```

   A step that succeeded is recorded and skipped on every retry, so a calendar failure doesn't resend the email. A crash between the call and the record repeats that one step once, so make the call itself safe to repeat where the service allows it: create Google Calendar events with an id made from HQ's own id, so a repeat is refused instead of duplicated.

4. **One row per message, not per person.** "Remind everyone signed up for Saturday" is one row. Loop over the people inside the handler with one step per person, named after them (`email:<member id>`), so a retry skips the people already done. QStash's free plan is 1,000 messages a day, retries included. For an email that can go to many members, queue rows of 25 with `queueInBatches` (`server/email/batches.ts`): each is still one message together.

   A delivery has 200 seconds to start work in (`server/jobs/routes.ts`), and Vercel stops it at 300. `sendEmails` ends the row between two people when the time is up, and the next delivery carries on. Another handler that makes many slow calls does the same by calling `stopIfOutOfTime()` before each one, outside its `step`.

5. **Let failures throw.** A handler that throws leaves the row pending with `attempts` and `last_error` set; the delivery answers 500 and QStash calls again with growing waits. After 5 failed tries, deliveries leave the row to the daily sweep, which tries it once a day. Don't catch an error just to log it. When the service refuses for good but another day may help, report it once in a step of its own and throw `UntilSweep` (`server/jobs/outbox.ts`): the row goes to the daily sweep at once, and isn't a failure each time. When nothing refused it and the work only carries on another day, throw `MoreTomorrow` instead, so the System page doesn't list it as failing.

## Calling Google as HQ's own accounts

Inside a step, call Google only through `googleRequest` in `server/google/client.ts` (#29), never `fetch` or the `googleapis` package:

```ts
await step("email", async () => {
  await googleRequest({
    db,
    account: "sending", // notifications@; "calendar" is calendar@
    url: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    method: "POST",
    body: { raw },
    schema: z.object({ id: z.string() }),
  });
});
```

- It times out after 10 seconds and retries 5xx and "too fast" (429, or a 403 for the rate) with growing waits, then throws `GoogleUnavailable`, which reaches error tracking. Every answer is checked against `schema`; one that doesn't match throws `GoogleBadResponse`. Let these throw: the row stays pending and is retried.
- If Google ended the account's access, HQ notes it, reports it once, and throws `GoogleConnectionBroken`. Rows that throw it wait without counting attempts or failing the delivery, and HQ makes no calls for that account until its environment variable has new access, which `pnpm google-account` makes (`tryNewAccess` in `server/google/ask-again.ts`). The first delivery after that sends them in order.
- Refresh tokens are in `GOOGLE_SENDING_ACCOUNT`, `GOOGLE_CALENDAR_ACCOUNT` and `GOOGLE_FILES_ACCOUNT` (`server/google/accounts.ts`). Never store or log one, or Google's answer.
- In tests, pass `{ fetch, sleep }` from `createFakeGoogle()` in `tests/acceptance/fake-google.ts` as the second argument.

## Sending email

Every email goes through `sendEmails` in `server/email/send.ts` (#31, `docs/adr/0007`), never `googleRequest` or nodemailer directly. Call it from the handler with the row's key and one `Email` per person:

```ts
await sendEmails({
  db,
  jobKey: `event-reminder:${event.id}`,
  emails: members.map((m) => ({
    kind: "event-reminder",
    to: { name: m.name, address: m.email },
    subject, text, html, // html is the message; the shared layout wraps it
    unsubscribe: { url }, // kinds a member can turn off
    // replyTo: officer.contactEmail, for a group email
  })),
});
```

- It writes a record per job and person (`email_sends`) before calling Gmail and marks it sent after, so a retried job sends only to the people it hadn't reached. Don't wrap it in a `step`.
- From is the chapter's sender name (or the app's name) at the sending address; Reply-To is `replyTo` or the chapter's contact address. With `unsubscribe` the email gets the one-click unsubscribe headers and the "Turn off these emails · Notification settings" footer; otherwise pass `footer` for the line DESIGN.md gives that email.
- It keeps to Gmail's limit a minute across every delivery (`server/email/pace.ts`). `server/jobs/priority.ts` says which kinds go first: add a kind someone waits for at a screen, or one that goes to many people.
- When Gmail refuses one email, the rest still go and then it throws. A handler that calls it once per person does the same with `Refusals` (`server/email/refusals.ts`).
- With no sending account set or connected, the row waits (`Waiting`) without a try, and goes out as soon as an admin connects it.
- If Gmail refuses for being over its daily limit, the person's record is held until the next chapter day and the row waits (`Waiting`, no attempt counted); the next day's sweep sends it. A Gmail outage throws as usual, so the row is retried.
- Ask `wants` (`server/notifications/preferences.ts`) before a notice, as `sendNotification` does: it's false for someone who hasn't accepted their invitation, who gets only the emails about it.
- It skips anyone whose address is a member's email marked bouncing (`members.emailBouncedAt`, #32), without failing the rest, and schedules a `bounce-check` job for the 15-minute slot at least 30 minutes later, shared by every email sent before it, that reads Gmail's failure notices (`server/email/bounces.ts`; the daily sweep reads them too). `changeMemberEmail` (`server/actions/members.ts`) clears the mark when an officer saves a corrected address, and `markEmailWorking` when they say the address works; after that, only a notice about an email sent later marks it again.
- `emailsSentToday(db)` is the System page's count.
- Test with `createFakeGoogle()`: respond to `https://gmail.googleapis.com/gmail/v1/users/me/messages/send` and pass its `{ fetch, sleep }` as the second argument.

## Something later (a reminder, a hold that ends)

Call `scheduleJob` inside the action's `run`:

```ts
await scheduleJob(tx, getQStash(), {
  key: `event-reminder:${event.id}`,
  kind: "event-reminder",
  payload: { eventId: event.id },
  timing: "reminder", // or "deadline"
  due: event.startsAt,
});
```

- **`timing`** picks the slot (`docs/adr/0004`): a `"reminder"` runs at the 15-minute slot before it's due, so it's never late; a `"deadline"` at the slot after, so something like a waiting-list hold never ends early. Nothing in HQ runs between slots.
- A job due within 7 days is handed to QStash with that delay; a later one waits for the daily sweep, which hands over everything due before the next sweep.
- When its slot comes, the job moves to the outbox (keyed `job:<key>`) and runs like any other row: add a handler for its kind, use steps, let failures throw.
- If the plan changes (the event moves), a job still waiting can be moved: `timeJob` takes the same key and the new time, and makes, moves or removes the job from it (an event's reminder is timed this way). One that already ran for an earlier time runs again at the new one, so put what makes the work new, such as the event's day, in the keys its handler writes. A job already handed to QStash runs anyway, so the handler checks the record is still as expected.

## Daily work

Add the task to the `daily` list of the feature's file under `server/jobs/work/`, with an `order` for where it runs among the others (lower first; leave gaps). The sweep runs once a day at 6:00 am chapter time (a QStash schedule set up in production), after handing over jobs and retrying the outbox. Each task gets `{ db, qstash }`. A task must be safe to run twice: if one throws, the others still run, the sweep answers 500 and QStash repeats the whole sweep.

## The database's sleep rules

The database sleeps after 5 minutes unused and has about 13 awake hours a day (`docs/adr/0004`). So:

- No polling, no timers and no jobs more often than daily. Anything timed goes through `scheduleJob`, in slots.
- No webhook from an outside service that queries the database on the service's schedule, without a new decision record.
- Don't add a second QStash schedule; add a daily task.

## Testing

Use PGlite (`createTestDb()`) and the fake QStash in `tests/acceptance/fake-qstash.ts`: `createFakeQstash()` records what's published, and `qstashRequest(path)` makes a signed call. Call `handleDeliver` or `processOutbox` with your handler and check: the work happens once, a failing step is retried without repeating the steps before it, and nothing is queued when the action is refused or rolls back. Fake only the outside service the handler calls.

## Environment

`QSTASH_URL`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` and `BETTER_AUTH_URL` (`docs/environment-variables.md`). Where any is missing (previews, tests), nothing is sent to QStash, both routes refuse every call, and queued work waits in the outbox. Locally, run QStash's own server (`npx @upstash/qstash-cli dev`) for its values.

Google calls also need `GOOGLE_INTERNAL_CLIENT_ID`, `GOOGLE_INTERNAL_CLIENT_SECRET` and the account's own variable. Without them the account's work waits, and nothing is lost.
