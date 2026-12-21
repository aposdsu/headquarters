# Leaderboards

- Leaderboards: every member is listed, and all specs share one database, so a test (`acceptance/leaderboards.spec.ts`) puts credit only in its own requirement, which makes the ranks of its own members exact (everyone else shares the last rank), finds rows by a tagged last name, and gives members a PNM class of its own through `members.imported_pnm_class` (a season and a year no other test uses) when it filters or groups; it never asserts a rank or an order for members it didn't make.
