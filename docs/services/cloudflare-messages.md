# Cloudflare Workers and Durable Objects: private messages

What the messages service depends on from Cloudflare, on the free plan. **Messages are off at launch.** The design is in [the decision record](../adr/0001-private-messages-on-durable-objects.md); this page is only about Cloudflare. Files are kept in R2: see `r2.md`.

- **Kept true by:** whoever changes what HQ relies on here, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below.
- **How to read it:** a fact ends with its source, such as [W1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `workers/messages/` (the service) and `lib/messages/` (what both sides share).

## What HQ relies on

- **One object holds every chat.** Cloudflare runs exactly one copy of it, one step at a time, with its own small database.
- **It sleeps after about 10 seconds without anything to do, and connections stay open** [W4]. While it sleeps, its time isn't counted.
- **Connections do end:** when a phone loses signal, and when new code goes out [W5, W6]. Cloudflare's advice is to connect again after a growing, random wait [W5].
- **One alarm at a time.** It runs at least once, so it can run twice. If it fails it's tried up to 6 more times, from 2 seconds on, and then not again [W7]. So the service catches its own errors and sets the next alarm itself.
- **It can go back to any moment of the last 30 days,** all of it together [W8].

## Limits, and what happens at each

For the whole Cloudflare account, and they start over at 00:00 UTC: 4 PM in San Diego in winter, 5 PM in summer.

| Limit | Amount | At the limit |
|---|---|---|
| Requests to the object | 100,000 a day [W2]. Opening a connection and an alarm count as one each. Messages coming in count as one for every 20, going out nothing | Its calls "may fail with an error" [W2] |
| Rows written | 100,000 a day. Deleting counts, and so does each alarm set [W2] | The same |
| Rows read | 5 million a day [W2] | The same |
| Time awake | 13,000 GB-seconds a day [W2] | The same |
| Stored | 5 GB in all, and 1 GB in one object [W1] | Writing fails with `SQLITE_FULL`. Reading and deleting still work [W1] |
| Requests to the Worker in front | 100,000 a day [W3] | Error 1027 [W3] |
| Processor time in the Worker | 10 ms a request [W3] | Error 1102 [W9] |
| Other services in one request | 50 [W3] | Fails |
| One object | About 1,000 requests a second [W1] | "Overloaded" |

There's no bill on the free plan. **What a member notices at a daily limit:** by the design, "Messages are paused until 5:00 PM." The rest of HQ isn't affected.

## How it fails

| What the code sees | Meaning | Try again? |
|---|---|---|
| An error marked `retryable` | A passing fault. The message may have been saved | Yes, because each message has its own ID [W10] |
| An error marked `overloaded` | Too much at once | **No,** that makes it worse [W10] |
| "reset because its code was updated" | New code went out. What was saved is safe, what was only in memory is gone [W6] | Yes |
| Any error | The handle to the object can be broken for good | With a new one [W10] |
| Close code 1006 | The connection ended with no goodbye. The code doesn't say why [W5] | Connect again |

## When an answer is lost

The sender's tab sends the same message again with the same ID, and gets the first answer back. Nothing is saved twice.

## Unknown

- Whether the free plan's cut-off also counts 20 messages as one, or only the bill does. Cloudflare says the rule is for billing. *Find out:* the load test.
- The exact error at a daily limit. *Find out:* the same test.
- Whether exporting an object's data works on the free plan. *Find out:* try it on the preview copy.

## Sources

Read on 2026-12-23.

| | Page |
|---|---|
| W1 | [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/) |
| W2 | [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| W3 | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) |
| W4 | [Lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/) |
| W5 | [WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) |
| W6 | [Troubleshooting](https://developers.cloudflare.com/durable-objects/observability/troubleshooting/) |
| W7 | [Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) |
| W8 | [Point in time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) |
| W9 | [Workers errors](https://developers.cloudflare.com/workers/observability/errors/) |
| W10 | [Error handling](https://developers.cloudflare.com/durable-objects/best-practices/error-handling/) |
