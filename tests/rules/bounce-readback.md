# Bounce readback

- Bounce read-back: the tests (`acceptance/bounce-readback.test.ts`) fake Gmail's mailbox inside the test. The code reads it with `after:<epoch seconds>` in `q` plus `includeSpamTrash=true`, GET only. The public surface to build is listed in the test's header: `server/email/bounces.ts`, `server/actions/members.ts` (`changeMemberEmail`), and `sendEmails` skipping bouncing addresses and scheduling the 30-minute check.
