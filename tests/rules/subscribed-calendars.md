# Subscribed calendars

- Subscribed calendars: server tests use `fake-google-calendar-api.ts` (`shared` calendars with sync tokens, 404, 403, 410 and timeouts) and end-to-end tests the fake Google server or rows seeded with `subscribed-calendar-helpers.ts`, never a real feed; a seeded calendar is visible only to the test's own member, so parallel tests' Events pages don't change, and a test that connects the calendar account goes in an `.alone.spec.ts` file.
