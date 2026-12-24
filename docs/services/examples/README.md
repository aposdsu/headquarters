# Example answers

One file for each case, used by the tests and mocks as well as by these pages. A service with a mock has its files beside it, in `server/mocks/answers/` (every service in use). Every person and address is made up (`example.test`, `example.org`).

- **published:** the service's own example, word for word, with only stray commas removed so it's valid JSON. A field can stand in another order.
- **built:** no example is published. Made from the fields or the standard named here. **Replace it with a real answer** the first time we have one, addresses changed.

| File | Kind | Where it comes from |
|---|---|---|
| `server/mocks/answers/calendar/calendar-made.json` | built | Fields from C1. The form of the id has no source |
| `server/mocks/answers/calendar/error-400-bad-request.json` | published | C2 |
| `server/mocks/answers/calendar/error-401-invalid-token.json` | published | C2 |
| `server/mocks/answers/calendar/error-403-not-allowed.json` | built | The reason HQ reads for a calendar someone can only read. No source shows it |
| `server/mocks/answers/calendar/error-403-not-the-organizer.json` | published | C2 |
| `server/mocks/answers/calendar/error-403-too-fast-for-user.json` | published | C2 |
| `server/mocks/answers/calendar/error-403-too-fast.json` | published | C2 |
| `server/mocks/answers/calendar/error-403-use-limit.json` | published | C2 |
| `server/mocks/answers/calendar/error-404-not-found.json` | published | C2 |
| `server/mocks/answers/calendar/error-409-id-taken.json` | published | C2 |
| `server/mocks/answers/calendar/error-410-already-deleted.json` | published | C2 |
| `server/mocks/answers/calendar/error-410-sync-token-expired.json` | published | C2 |
| `server/mocks/answers/calendar/error-412-changed-since.json` | published | C2 |
| `server/mocks/answers/calendar/error-429-too-fast.json` | published | C2 |
| `server/mocks/answers/calendar/error-500.json` | published | C2 |
| `server/mocks/answers/calendar/event-guest-has-not-answered.json` | built | Fields from C1 |
| `server/mocks/answers/calendar/event-guest-said-yes.json` | built | Fields from C1. A new version, as C5 says |
| `server/mocks/answers/calendar/event-left-behind-by-a-move.json` | built | C1: only the id is certain to be there |
| `server/mocks/answers/calendar/list-empty-page-with-more.json` | built | C1 says a page can be empty and still not be the last |
| `server/mocks/answers/calendar/who-can-read-it.json` | built | Fields from C1. The form of the rule ids has no source |
| `server/mocks/answers/drive/error-400-bad-request.json` | published | D1 |
| `server/mocks/answers/drive/error-401-invalid-token.json` | published | D1 |
| `server/mocks/answers/drive/error-403-drive-api-off.json` | built | The reason HQ reads. No source on the page shows it, and the words are a guess |
| `server/mocks/answers/drive/error-403-drive-apps-turned-off.json` | published | D1 |
| `server/mocks/answers/drive/error-403-drive-full.json` | published | D1 |
| `server/mocks/answers/drive/error-403-file-not-given-to-app.json` | published | D1 |
| `server/mocks/answers/drive/error-403-may-not-change-file.json` | published | D1 |
| `server/mocks/answers/drive/error-403-shared-drive-full.json` | published | D1 |
| `server/mocks/answers/drive/error-403-sharing-too-fast.json` | published | D1 |
| `server/mocks/answers/drive/error-403-too-fast-for-user.json` | published | D1 |
| `server/mocks/answers/drive/error-403-too-fast.json` | published | D1 |
| `server/mocks/answers/drive/error-404-not-found.json` | published | D1 |
| `server/mocks/answers/drive/error-429-too-fast.json` | published | D1 |
| `server/mocks/answers/drive/file-in-a-shared-drive.json` | built | Fields from D5: no owners in a shared drive |
| `server/mocks/answers/drive/file-in-someones-drive.json` | built | Fields from D5 |
| `server/mocks/answers/github/error.json` | built | H4 shows `message` and a link. The other fields are a guess |
| `server/mocks/answers/github/installation.json` | published | H2, shortened |
| `server/mocks/answers/github/issue-filed-without-its-label.json` | built | H1: labels are dropped without saying so |
| `server/mocks/answers/github/issue-filed.json` | published | H1, shortened |
| `server/mocks/answers/github/token.json` | published | H2, shortened, with GitHub's sample token replaced |
| `server/mocks/answers/gmail/error-400-bad-request.json` | published | M1 |
| `server/mocks/answers/gmail/error-401-sign-in-refused.json` | published | M1 |
| `server/mocks/answers/gmail/error-403-gmail-turned-off.json` | published | M1 |
| `server/mocks/answers/gmail/error-403-permission-missing.json` | built | The reason seen from Calendar and Drive. Unknown for Gmail |
| `server/mocks/answers/gmail/error-403-project-limit.json` | published | M1 |
| `server/mocks/answers/gmail/error-403-too-fast.json` | published | M1 |
| `server/mocks/answers/gmail/error-404-not-found.json` | built | M1 names the case. The words are a guess |
| `server/mocks/answers/gmail/error-429-sending-limit.json` | built | M1 gives the message. The shape is the other errors' |
| `server/mocks/answers/gmail/error-500.json` | published | M1 |
| `server/mocks/answers/gmail/list-empty.json` | built | Fields from M10. Whether `messages` is left out is unknown |
| `server/mocks/answers/gmail/send-accepted.json` | built | Fields from M10 |
| `server/mocks/answers/google-sign-in/error-access-ended.json` | built | G2 names the code, G6 gives the shape. Status and any description unknown |
| `server/mocks/answers/google-sign-in/error-code-already-used.json` | built | G2 names the code, G6 gives the shape |
| `server/mocks/answers/google-sign-in/error-nothing-to-end.json` | built | G2 says 400 with an error code, and doesn't name it. The code is a guess |
| `server/mocks/answers/google-sign-in/error-wrong-client-secret.json` | built | G2 names the code, G6 gives the shape. Status and any description unknown |
| `server/mocks/answers/google-sign-in/id-token-claims.json` | published | G1. `email_verified` is text in Google's example |
| `server/mocks/answers/google-sign-in/token-ok.json` | published | G2, with Google's sample token replaced |
| `server/mocks/answers/google-sign-in/token-one-permission-unticked.json` | built | Fields from G1. `gmail.readonly` was asked for and left out |
| `server/mocks/answers/google-sign-in/userinfo.json` | built | Fields from G1. Whether `email_verified` is text or not is unknown |
| `server/mocks/answers/neon/error.json` | built | Fields from N1 |
| `server/mocks/answers/neon/project-transfer-nearly-used.json` | built | Fields from N1 |
| `server/mocks/answers/neon/project.json` | published | N1 |
| `server/mocks/answers/posthog/over-the-amount.json` | built | T2 names `quota_limited`. Its values and the other field are a guess |
| `server/mocks/answers/qstash/call-to-us.json` | built | Headers from Q5, claims from Q10 |
| `server/mocks/answers/qstash/error.json` | built | Q7: the shape of 400 and 401. The words are unknown |
| `server/mocks/answers/qstash/publish-accepted.json` | built | Q7 |
| `server/mocks/answers/qstash/publish-repeat.json` | built | Q3 and Q7. Comes with 202 |
| `server/mocks/answers/r2/errors.json` | built | Codes and statuses from R7. `NoSuchKey` has its published words and the others Cloudflare's descriptions, maybe not the real words. The mock puts them in the shape of the published XML |
| `server/mocks/answers/web-push/apple-bad-jwt-token.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `server/mocks/answers/web-push/apple-bad-ttl.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `server/mocks/answers/web-push/apple-payload-too-large.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `server/mocks/answers/web-push/apple-too-many-requests.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `server/mocks/answers/web-push/apple-vapid-pk-hash-mismatch.json` | built | P5 names the key and the reason. Which status goes with it is unknown |
| `server/mocks/answers/web-push/mozilla-error.json` | published | P6 |

**Missing on purpose,** because no source shows it: a refused permission from Calendar. The letter and number is the source, listed at the end of its page: C `chapter-calendars.md`, Q `qstash.md`, P `web-push.md`, G `google-sign-in.md`, D `drive.md`, R `r2.md`, H `github.md`, N `neon.md`, T `posthog.md`, M `gmail.md`.

The examples marked "published" keep their owner's terms: Google's developer pages are under CC BY 4.0 with code samples under Apache 2.0, GitHub's and Cloudflare's documentation under CC BY 4.0. Mozilla's comes from its Autopush documentation, and Neon's from its OpenAPI file.
