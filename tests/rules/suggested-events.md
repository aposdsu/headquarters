# Suggested events

- A waiting or declined suggestion (`events.suggestion_state` not null) reaches nobody but its suggester and the calendar's editors (a declined one is on the suggester's calendar and list alone; editors can only open its page), and takes no sign-ups from anyone: a new list, count, email, sync or report that reads events adds itself to `acceptance/suggested-events.test.ts`, because one missed query shows an unapproved event to the chapter.
- Someone who may only suggest never saves a date that has ended (the server refuses `starts`), though an editor may, and a passed suggestion can be declined but not approved, so a test that needs one ended for a suggester writes the times into the row (browser) or pins the clock forward (Vitest).
