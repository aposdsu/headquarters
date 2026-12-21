# HQ's data model: Data and API: #103 Leaderboards (switch `leaderboards`)

Part of [HQ's data model](../../../data-model.md).

#### #103 Leaderboards (switch `leaderboards`)

Built on the paused branch `feat/103-leaderboards`; the slice reuses it.

- **Tables read:** `credits`, `requirements`, `requirement_terms`, `requirement_targets`, `members`, `member_account_types`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** `leaderboardRequirements(db, termId)` and `loadLeaderboard(db, access, { termId, requirementId })` in `server/leaderboard.ts`, ranking in `lib/leaderboard.ts`: every member owing the requirement that term with their credit (capped as progress caps it), shared ranks, no-credit members last; by PNM class, average, total and count.
- **Routes:** `/leaderboards?term=&requirement=`.
