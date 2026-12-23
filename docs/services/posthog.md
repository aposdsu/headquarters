# PostHog: errors and recordings

What the app sends to PostHog, and what it answers. The app never reads anything back.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. Nothing was sent.
- **Compared with:** PostHog's own pages. It doesn't seem to publish a machine-readable description of the address events go to.
- **How to read it:** a fact ends with its source, such as [T1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `lib/posthog.ts`, `app/(app)/posthog-loader.tsx` and `server/errors.ts`. The packages `posthog-js` and `posthog-node` make the requests.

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
| The build | The files that make error lines readable | Each release |

Events go to `https://us.i.posthog.com`, with the project's public token [T1].

**Never sent:** what someone typed, cookies, addresses with their questions, database values, or who was signed in.

## What comes back

| Answer | Meaning | What happens |
|---|---|---|
| 200 | Taken | Nothing |
| 200 with `exceptions_over_quota` beside an error, or `quota_limited` on the older address | Over the plan's amount, so that part wasn't kept [T2, T3] | Lost. **For an error from HQ's server,** the System page says so for a month |
| 400 | An event is broken. **The whole request is refused,** the good ones too [T1] | Lost |
| 402 | On the newer address: over the amount, and nothing left to keep [T3] | The same |
| 5xx, or no answer | PostHog's own trouble | **Unknown:** how often the packages try again. *Find out:* read their code, or stop a local server in the middle |

**Which address:** the server's package, `posthog-node` 6.8.4, uses PostHog's newer one, `/i/v1/analytics/events`. That was seen by running it. **Unknown:** which one the browser's package uses. *Find out:* look at one request in the browser on the live site. Recordings have an amount of their own, and only the browser sees that answer.

A request can be 20 MB at most [T1].

**What a person notices:** members, nothing. The system admin sees on the System page: "PostHog dropped an error report on ...", with the day, and that new ones may not arrive until the month starts again. HQ notes it at most once a day (`server/errors.ts`, `server/error-quota.ts`).

## When an answer is lost

An error could be counted twice. Harmless.

## What a mock has to be able to do

Keep what was sent, so a test can prove that no name, address or typed text is in it. Answer 200, 200 with `exceptions_over_quota`, 402, 400, 500 and nothing, and for the older address 200 with `quota_limited`. The page has to work the same in every case.

## Sources

Read on 2026-12-23. These pages don't show when they were updated.

| | Page |
|---|---|
| T1 | [Sending events](https://posthog.com/docs/api/capture) |
| T2 | [The API, with its limits](https://posthog.com/docs/api) |
| T3 | [Capture v1](https://posthog.com/docs/api/capture-v1), the newer address |
