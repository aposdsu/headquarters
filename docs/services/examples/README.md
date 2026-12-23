# Example answers

One file for each case. **The tests don't use them yet.** The first test or mock that needs them moves this folder in with the tests, so that there's only ever one copy, and the pages then point there. Every person and address is made up (`example.test`, `example.org`).

- **published:** the service's own example, word for word, with only stray commas removed so it's valid JSON.
- **built:** no example is published. Made from the fields or the standard named here. **Replace it with a real answer** the first time we have one, addresses changed.

| File | Kind | Where it comes from |
|---|---|---|
| `calendar/calendar-made.json` | built | Fields from C1. The form of the id has no source |
| `calendar/error-400-bad-request.json` | published | C2 |
| `calendar/error-401-invalid-token.json` | published | C2 |
| `calendar/error-403-not-the-organizer.json` | published | C2 |
| `calendar/error-403-too-fast-for-user.json` | published | C2 |
| `calendar/error-403-too-fast.json` | published | C2 |
| `calendar/error-403-use-limit.json` | published | C2 |
| `calendar/error-404-not-found.json` | published | C2 |
| `calendar/error-409-id-taken.json` | published | C2 |
| `calendar/error-410-already-deleted.json` | published | C2 |
| `calendar/error-412-changed-since.json` | published | C2 |
| `calendar/error-429-too-fast.json` | published | C2 |
| `calendar/error-500.json` | published | C2 |
| `calendar/event-guest-has-not-answered.json` | built | Fields from C1 |
| `calendar/event-guest-said-yes.json` | built | Fields from C1. A new version, as C5 says |
| `calendar/event-left-behind-by-a-move.json` | built | C1: only the id is certain to be there |
| `calendar/list-empty-page-with-more.json` | built | C1 says a page can be empty and still not be the last |
| `calendar/who-can-read-it.json` | built | Fields from C1. The form of the rule ids has no source |
| `qstash/call-to-us.json` | built | Headers from Q5, claims from Q10 |
| `qstash/error.json` | built | Q7: the shape of 400 and 401. The words are unknown |
| `qstash/publish-accepted.json` | built | Q7 |
| `qstash/publish-repeat.json` | built | Q3 and Q7. Comes with 202 |
| `web-push/apple-bad-jwt-token.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `web-push/apple-bad-ttl.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `web-push/apple-payload-too-large.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `web-push/apple-too-many-requests.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `web-push/apple-vapid-pk-hash-mismatch.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `web-push/mozilla-error.json` | published | P6 |

**Missing on purpose,** because no source shows it: a refused permission from Calendar. The letter and number is the source, listed at the end of its page: C `chapter-calendars.md`, Q `qstash.md`, P `web-push.md`.

The examples marked "published" are Google's, from pages under CC BY 4.0 with code samples under Apache 2.0, and Mozilla's, from its Autopush documentation.
