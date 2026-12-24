# Posthog

- PostHog: it loads only when `VERCEL_ENV=production` and a member is signed in (never decided by page address). Every page carries the content security policy from `server/csp.ts`; a new outside address has to change that test's allowed list. The public surface is in the header of `acceptance/posthog.test.ts`.
- PostHog: a server error takes only the session id (never `distinct_id` or another cookie) from PostHog's own cookie, so it links to the visit's recording without saying who it was.
- PostHog: a test of an event of our own reads it whole from the stand-in and lists every property it may have, because the library adds more on its own.
