# Google sign in

- Google sign-in: the tests (`acceptance/google-sign-in*.ts`) use the same fake Google. A connected Google account must use the member's HQ sign-in email, so each test makes its own member with `acceptance/google-sign-in-helpers.ts` and types that email as the Google account on the fake's screen; a Google address with no HQ account must be refused and leave no account or member behind. Google sign-in (Better Auth provider "google") and Google Calendar (provider "google-calendar") are separate connections.
