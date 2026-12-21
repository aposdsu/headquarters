# Sending address

- Sending address: the seeded chapter has none. A spec that shows it (`giveChapterSendingAddress` in `acceptance/group-email.spec.ts`) inserts the `sendingEmail` row if missing and leaves it. Only the Google connection specs read it, they run alone and restore what they found, so a spec that needs the chapter to have none goes in an `.alone.spec.ts` file.
