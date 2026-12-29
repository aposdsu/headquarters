# PostHog: errors and recordings

What the app sends to PostHog, and what it answers. The app never reads anything back.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-24 for the limits, 2026-12-23 for the rest, by reading each source below. Nothing was sent.
- **Compared with:** PostHog's own pages. It doesn't seem to publish a machine-readable description of the address events go to.
- **How to read it:** a fact ends with its source, such as [T1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `lib/posthog.ts`, `app/(app)/posthog-loader.tsx` and `server/errors.ts`. The packages `posthog-js` and `posthog-node` make the requests. The messages service has no package: `workers/messages/src/measure.ts` sends its errors to `/i/v0/e/` [T1].

## The short version

1. **Only the live site sends anything.** Previews, tests and computers don't.
2. **PostHog can say yes and still not keep everything.** The answer's body says what it left out [T2].
3. **We never tell it who anyone is.** No names, no addresses, no text from the page.
4. **If it's down, members lose nothing.** The reports are lost.

## What we send

| From | What | When |
|---|---|---|
| The browser, signed-in members only | Page views, clicks without their text, errors | While they use it |
| The browser, unless they turned it off | A recording with every text and field hidden | The same |
| The server | An error, and where: the page's pattern (`/members/[id]`), the kind, `GET` or `POST`, and the visit's random number | At once |
| The browser, from Messages | A message that wasn't sent, or a lost connection, with its reason. Unless they turned visits off, also one summary when a visit to Messages ends | The same |
| The messages service on Cloudflare | An error: its kind, and where in the service's code | At once, the same one at most once an hour |
| The build | The files that make error lines readable | Each release |

Events go to `https://us.i.posthog.com`, with the project's public token [T1].

**From Messages, only words on a list** (`lib/messages/measure.ts`) can go: reasons, bands, features and yes or no. Each of those events has a random ID of its own, so no ID joins two of them, or joins one to a member, a page or a recording. Once Messages has been open in a tab, that tab's errors go without their messages, and taps on links people shared aren't sent.

**How much that is on a busy day,** from the estimate in decision record 0001 (100 members, 1,600 messages, 1,500 connections, a tab shown, hidden or opened 7,500 times):

| | At most |
|---|---|
| Visits: every time a tab is hidden, as if Messages were open in all of them | 3,750 |
| Lost connections: every connection, once | 1,500 |
| Messages not sent: 1 in 20 | 80 |
| **Total** | **5,330, or 0.53% of the month's 1,000,000 events** |

**Errors have an allowance of their own,** 100,000 a month, so they're counted apart. This is a day when everything in the service breaks all day:

| | At most |
|---|---|
| From the chapter's object: 10 different errors, every hour. It keeps when it last told of each, so sleep doesn't start the hour again | 240 |
| From the Worker in front: 2 different errors, every hour, from 10 copies of it at once. It has no storage, so each copy counts for itself. The 10 is an estimate | 480 |
| **Total** | **720, or 0.72% of the month's 100,000 errors** |

Errors in members' browsers and on HQ's server come out of the same 100,000. They aren't in this sum.

**Never sent:** what someone typed, cookies, addresses with their questions, database values, or who was signed in.

## What we ask

Only Services' PostHog page asks PostHog anything (`docs/adr/0024-reading-counts-from-posthog.md`): three queries, `POST /api/projects/{project_id}/query/` on `us.posthog.com`, with `POSTHOG_READ_KEY` (only "Query: Read"). People a day for the 13 days before today (`uniq(person_id)`), visits by page address for 7 days, and this month's `$exception` events. Each answers rows of counts; the app turns each address into the menu page it's under, and drops the rest, so no id or email reaches the screen. They're asked when the page opens, on coming back after more than a minute, and on Refresh, but not again within 30 seconds of the last answer. PostHog allows 240 queries a minute, 2,400 an hour and 3 at once for a project. Over its hourly budget it answers 429, and the page says PostHog didn't answer.

## Limits

On the free plan, PostHog stops collecting a product's data when its month's allowance is used up, until the allowance starts again the next month, and never charges [T6, T7]. Nothing in HQ breaks.

| Limit | Where it applies | How close HQ comes |
|---|---|---|
| 1,000,000 events a month [T6] | Page views, taps and Messages' events, browser and server together | About 0.5% from Messages on a busy day (above). Page views and taps aren't counted yet. **Unknown:** the month's real total. *Find out:* PostHog's billing page after a month of use |
| 100,000 errors a month [T6] | Errors from the browser, the server and the messages service | Under 1% from the messages service on its worst day (above). The rest, unknown until it's in use |
| 5,000 web recordings a month [T6, T7] | One for each visit by a member who didn't turn recording off | About 2,100 in a typical month and up to about 5,000 in January, the busiest (decision record 0015). **This is the one HQ can reach.** If it comes close, the client sets recording to a share of visits in PostHog's settings, with no code change. Nothing in HQ notices when it's used up |
| Recordings kept up to 30 days [T8] | Each recording | HQ needs them only for errors found in that time |
| Events kept 1 year, 1 project [T6] | The whole account | HQ uses one project |
| Heat maps for 3 chosen pages [T6] | The free plan | The client chooses the 3 |
| 20 MB in one request [T1] | Each request to the address events go to | A batch of events is far smaller |
| How many requests a second it takes | The address events go to | **Unknown:** PostHog's pages give no number for sending events. *Find out:* ask PostHog's support, or watch for 429 answers in the browser |

## The settings answer

When the browser's package starts, it asks PostHog for the project's settings: `GET https://us-assets.i.posthog.com/array/<token>/config`. **It sends no taps until that answer says whether they're wanted** [T4].

| `autocapture_opt_out` in the answer | Taps |
|---|---|
| `false` | Sent |
| `true` | Not sent: Autocapture is off in the project's settings |
| Missing, or no answer at all | **Not sent, and nothing says why.** Unless this browser got a `true` or `false` on an earlier visit: it remembers that one |

PostHog's server always puts it in, and `elementsChainAsString: true` for nearly every project [T5]. That second one leaves the list `$elements` out of a tap, so only the line of text in `$elements_chain` says what was tapped.

Page views, errors and recordings don't go by `autocapture_opt_out`.

## What comes back

| Answer | Meaning | What happens |
|---|---|---|
| 200 | Taken | Nothing |
| 200 with `exceptions_over_quota` beside an error, or `quota_limited` on the older address | Over the plan's amount, so that part wasn't kept [T2, T3] | Lost. **For an error from HQ's server,** the System page says so for a month |
| 400 | An event is broken. **The whole request is refused,** the good ones too [T1] | Lost |
| 402 | On the newer address: over the amount, and nothing left to keep [T3] | The same |
| 5xx, or no answer | PostHog's own trouble | **Unknown:** how often the packages try again. *Find out:* read their code, or stop a local server in the middle |

**Which address:** the server's package, `posthog-node` 6.8.4, uses PostHog's newer one, `/i/v1/analytics/events`. That was seen by running it. The browser's package, `posthog-js` 1.458.2, starts with the older `/e/`, and then uses the address in PostHog's settings answer (below). In PostHog's published code that's `/i/v0/e/`, older too [T4, T5]. **Unknown:** whether our project gets another one. *Find out:* look at that answer on the live site. Recordings have an amount of their own, and only the browser sees that answer.

A request can be 20 MB at most [T1].

**What a person notices:** members, nothing. The system admin sees on the System page: "PostHog dropped an error report on ...", with the day, and that new ones may not arrive until the month starts again. HQ notes it at most once a day (`server/errors.ts`, `server/error-quota.ts`).

## When an answer is lost

An error could be counted twice. Harmless.

## What a mock has to be able to do

Keep what was sent, so a test can prove that no name, address or typed text is in it. Answer the settings request with both `autocapture_opt_out: false` and `elementsChainAsString: true`, or no tap arrives, or it arrives in a shape the real one doesn't have. Answer 200, 200 with `exceptions_over_quota`, 402, 400, 500 and nothing, and for the older address 200 with `quota_limited`. The page has to work the same in every case.

## Sources

T1 to T5 read on 2026-12-23. These pages don't show when they were updated.

| | Page |
|---|---|
| T1 | [Sending events](https://posthog.com/docs/api/capture) |
| T2 | [The API, with its limits](https://posthog.com/docs/api) |
| T3 | [Capture v1](https://posthog.com/docs/api/capture-v1), the newer address |
| T4 | The package itself, as installed: `posthog-js` 1.458.2 and `@posthog/browser-common` 0.16.1 (`onRemoteConfig` and `isEnabled` in `autocapture.js`) |
| T5 | PostHog's server code: [remote_config.py](https://github.com/PostHog/posthog/blob/master/posthog/models/remote_config.py), last changed 2026-12-04, and [ingestion.py](https://github.com/PostHog/posthog/blob/master/posthog/settings/ingestion.py) for the address |
| T6 | [Pricing](https://posthog.com/pricing), read 2026-12-24 |
| T7 | [Session replay pricing](https://posthog.com/session-replay/pricing), read 2026-12-24 |
| T8 | [Recording retention](https://posthog.com/docs/session-replay/data-retention), as read for `docs/services.md` on 2026-12-03 |
