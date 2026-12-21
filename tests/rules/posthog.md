# Posthog

- PostHog: it loads only when `VERCEL_ENV=production` and a member is signed in (never decided by page address). Every page carries the content security policy from `server/csp.ts`; a new outside address has to change that test's allowed list. The public surface is in the header of `acceptance/posthog.test.ts`.
