# Google calendar

- Google Calendar: the end-to-end tests use the fake Google in `acceptance/fake-google-server.ts` (port 3103, started by playwright.config.ts; the app reaches it through GOOGLE_TEST_URL). Each test makes its own member and its own example.com Google address, using `acceptance/calendar-helpers.ts`, so parallel tests never share state. Vitest tests use `acceptance/fake-google-calendar.ts`.
