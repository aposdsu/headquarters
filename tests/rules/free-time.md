# Free time

- Free time: the tests use `acceptance/free-time-helpers.ts` (a made-up account type or group of new members per test, on top of the calendar helpers). The Free time page is `/free-time`; the audience is `?accountTypes=<ids>&groups=<ids>&positions=<ids>` and the week `?week=<Sunday, yyyy-mm-dd>`. Each heat map cell's accessible name is its text ("Wednesday, February 10, 10:00 AM: 1 of 2 free"); find cells by it, never by position.
