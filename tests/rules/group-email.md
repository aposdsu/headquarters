# Group email

- Group email: the end-to-end specs (`acceptance/group-email.spec.ts`) stop at queueing the send and never deliver the outbox, so nothing reaches Gmail; delivery and retries are tested in Vitest with `groupEmailHandlers` and the fake Google (`acceptance/group-email.test.ts`). Each test makes its own officer, account type and members.
- A sending email's "from" time comes from the chapter-wide Gmail hold, not from `email_sends.held_until`, so it matches when HQ next asks; its browser test is in `group-email.alone.spec.ts`.
