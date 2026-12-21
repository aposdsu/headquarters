# Percentage progress

- Percentage requirements: end-to-end tests (`acceptance/percentage-progress*`) make meetings with `setUpMeetings` (`percentage-progress-helpers.ts`), all dated in the past of the seeded term because the clock can't be pinned (a meeting still left is one not closed), and remove them afterwards so they don't stay in other specs' closing queues; the "so far" view is chapter-wide, so its test is `.alone.spec.ts`.
