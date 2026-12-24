# Member progress

- Member progress: the end-to-end tests (`acceptance/member-progress.spec.ts`) can't pin the clock, so they use amounts that read the same on any day of the term (1h of 100h is always behind, enough credit is always met) and never assert "needed by now". The exact pace rules, with a pinned clock halfway through a term, are in `acceptance/member-progress.test.ts`.
- Member progress, year and all time: the seeded Spring 2026 shares Fall 2026's calendar year, so credit there counts as "this year"; credit for "all time" only goes in a one-day term the test adds in an earlier year and removes afterwards (`withEarlierYearTerm` in `acceptance/member-progress.spec.ts`), because other specs share the seeded terms.
- Hours waiting to be counted: the member's own row is checked by rendering it from real progress figures in `acceptance/member-progress.test.ts`, because what's on pace depends on the day and the end-to-end tests can't pin it.
- Terms in these tests are given the day their requirements start (the first day unless the test is about that day); without one nobody is behind, no pace figure shows and no meeting counts toward a percentage.
