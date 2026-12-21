# Cancelled events

- Cancelled events: a cancelled event never counts toward progress, so progress code reads events through `countsTowardProgress` (`server/events.ts`), and a later progress test that reads events should include a cancelled one. Cancelling queues one outbox row for the whole action, so tests count outbox rows, not emails, and never send to real Gmail (the fake Google in `acceptance/fake-google.ts`).
