# HQ's data model: Data and API: #123 Clash marks and event suggestions (switch `calendar-reading`)

Part of [HQ's data model](../../../data-model.md).

#### #123 Clash marks and event suggestions (switch `calendar-reading`)

- **Tables read:** `events`, `event_sign_ups`, `event_credits`, `credits`, `requirement_targets` (through `memberProgress`).
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** in `server/calendar-view.ts`, `loadCalendarView` (from #119) marks each chapter event that overlaps a busy event in the member's shown Google calendars (read live, as the calendar views do; copies of chapter events don't count) and says which one (`clashWith`: the first by start). `lists.fits` (the Fits your free time box, its count and its Show) is every upcoming event from today on that the member may sign up for, that isn't full and doesn't clash, ordered by what the member is behind on: the rows of `memberProgress` for the current term with status behind, most behind first. Events giving credit for attending to the most behind requirement come first, then the next, then the rest, each group by start time, and `fitsFirst` names the requirement it leads with. `clashWith(db, memberId, event, deps?)` in `server/free-time.ts` is the same read for one event, for the event page's flash. Both are empty while `calendar-reading` is off or Google Calendar isn't connected. The ticket said the next 4 weeks; the design says from today on, which is what #119 built and what the counters use, so it stays.
- **Routes:** the marks in `/events` views; suggestions, with the line saying why they're in that order, in the "Fits your free time" box and in List with Show on Fits your free time; the flash on `/events/[id]`; not connected shows the connect invitation.
