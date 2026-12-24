# Message reports

- Reports for the officers' pages are put straight into the database with `message-reports-helpers.ts` and removed after each test, because every officer in the shared database sees every report and the Open tab counts them.
- To show a report is hidden from the person it's about, make it about the seeded president and look as them, because a new officer or admin would show up in other specs' lists.
