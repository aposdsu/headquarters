# Reminders and behind notices

- Reminders and behind notices: the tests (`acceptance/reminders-and-behind-notices.test.ts`) pin the clock, make events and tasks through the real actions, run a reminder job with the real `handleDeliver` and the daily work by running every `dailyTasks` entry (the global `fetch` is closed, so anything reaching outside HQ fails and is ignored), and read the result from `notifications` and `scheduled_job`. A week is Sunday to Saturday in the chapter's time zone.
- Falling-behind notices open the member's own Requirements page and count hours waiting to be counted as done, because a member can't close an event themselves and shouldn't be chased for it.
- A percentage requirement that can't be met is left out of falling-behind notices while more than two weeks are left and no later event counts toward it, because more meetings may still be scheduled.
- Falling-behind notices need the term's requirements to have started, so test terms set that day. The rules before the day, and the reminder to choose it, are in `acceptance/requirements-start-day.test.ts`.
