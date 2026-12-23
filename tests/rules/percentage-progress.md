# Percentage progress

- A test that needs a member behind on a percentage has them under it over the meetings held so far (done closes, excused ones left out), not merely needing many of those left, because that is what behind means and Can't meet takes its place when the rest can't be made up.
- Percentage requirements: end-to-end tests (`acceptance/percentage-progress*`) make meetings with `setUpMeetings` (`percentage-progress-helpers.ts`), all dated in the past of the seeded term because the clock can't be pinned (a meeting still left is one not closed), and remove them afterwards so they don't stay in other specs' closing queues; the "so far" view is chapter-wide, so its test is `.alone.spec.ts`.
