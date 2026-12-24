# Bounce readback

- The tests (`acceptance/bounce-readback.test.ts`) fake Gmail's mailbox inside the test, and HQ only ever reads it. The test's header lists what to build.
- A notice that says an address doesn't work marks it. A full inbox, a blocked email or a server that's slow to answer doesn't mark anyone, and neither does a notice HQ can't be sure of.
- HQ goes only by notices from Google, about an email it sent: it finds that email in the sending account's Sent mail and checks it went to the address that failed.
- HQ marks only an address it emailed lately, so a test sends to an address before its notice arrives.
- An address already marked keeps the day it first bounced, so the lists show since when.
- What HQ leaves out is reported to error tracking as counts, naming nobody.
- One read takes only so many notices, oldest first, and books another check for the rest, so sending keeps its pace.
- A notice that can't be read is passed over, and the email a notice returns isn't taken for the notice itself.
- The daily sweep leaves bounce checks to its own read of the mailbox, which finishes them.
- Password resets, sign-in codes, the email after a two-step reset and changes to a sign-in email go to a marked address too, because someone is waiting for them.
- Someone with `manage-the-roster` can mark a bouncing address as working, their own included; someone invited and not yet joined, removed or deleted can't be. The audit entry names the member and never the address.
- After that, only an email sent later can bring the mark back, never a late notice about an older one. HQ tells old from new by when the copy in Sent was sent.
- Marking an address from the Change sign-in email dialog closes it and puts the focus back on the "…" menu's button.
- On your own profile, "Mark email as working" can be the "…" menu's only item, so the menu's button goes once it's pressed. Focus moves to the name heading, so someone on a keyboard never loses their place.
- An invitation whose email comes back for a reason that isn't the address reads Not sent and its link keeps working, since nothing is wrong with the address and the email may still be used.
- Only a notice with the Message-ID of the invitation's current email changes it, so a late notice about an older one never undoes a Resend or a corrected address.
- The fake's copy in Sent has every header of the email HQ really sent, so a test can't pass on headers Gmail wouldn't hold.
