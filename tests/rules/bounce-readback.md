# Bounce readback

- Bounce read-back: the tests (`acceptance/bounce-readback.test.ts`) fake Gmail's mailbox inside the test. The code reads it with `after:<epoch seconds>` in `q` plus `includeSpamTrash=true`, GET only. The public surface to build is listed in the test's header: `server/email/bounces.ts`, `server/actions/members.ts` (`changeMemberEmail`), and `sendEmails` skipping bouncing addresses (but for emails someone is waiting for) and scheduling the 30-minute check.
- Bounce notices in tests are `multipart/report` with a `message/delivery-status` part, the delivery report standard's shape: the same kind of notice comes for a full inbox or a block, so only each person's `Action` and `Status` say whether the address is bad. Gmail's own shape and `X-Failed-Recipients` aren't documented, so say they're believed, not confirmed.
- Only `Action: failed` with `5.1.1`, `5.1.2`, `5.1.3`, `5.1.6` or `5.1.10` marks an address, and no other code does, because these say nobody will ever get mail there; a notice that is only words, naming one person and quoting such a code (`550 5.1.1`), marks them too.
- HQ marks only an address it emailed in the last 8 days (a row in `email_sends`), because a notice comes within days of the email it's about, so a test sends to an address before its notice arrives.
- An address already marked keeps the day it first bounced, so the lists show since when.
- Failures that aren't a bad address are reported as counts by code (property `reasons`), and notices with no readable reason as a count (property `notices`), naming nobody, so someone can look into them.
- One read takes at most 100 notices, oldest first, and books another check for the rest, so each delivery ends in good time.
- A notice that can't be read is counted once and passed over, and a report inside the returned email is that email's content, not the notice's.
- The daily sweep leaves `bounce-check` rows to its last task, which reads the mailbox once and marks them done.
- Password resets, sign-in codes, the email after a two-step reset and changes to a sign-in email go to a marked address too, because someone is waiting for them.
