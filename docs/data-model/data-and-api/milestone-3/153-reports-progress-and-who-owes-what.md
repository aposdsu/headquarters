# HQ's data model: Data and API: #153 Reports: progress and who owes what (switch `reports`)

Part of [HQ's data model](../../../data-model.md).

#### #153 Reports: progress and who owes what (switch `reports`)

- **Tables read:** `credits`, `requirement_targets`, the member balance tables, `members`, `profile_answers`.
- **Tables added:** none.
- **Server functions:** `reports.download-progress({ termId, filters? })` · download-csvs, view-reports in run; `money.download-who-owes({ termId, filters? })` · download-csvs, manage-dues-and-fees in run (switch `dues`). `filters` is the screen's search and filters, so the file holds what the screen shows. Reads for the screens: `viewProgressReport({ termId })` · view-reports; `viewWhoOwes({ termId })` · manage-dues-and-fees (switch `dues`); `copyMemberContacts({ list, termId, field, filters? })` · view-reports for `member-progress` and `whos-behind`, manage-dues-and-fees for `who-owes` (switch `dues`, emails only).
- **Queries:** `progressReport(db, access, termId)` in `server/progress.ts` (every member who owes a requirement, or has credit on one, with `memberProgress`'s figures for each; `owedCents` only when `access` has manage-dues-and-fees); `whoOwesReport(db, access, termId)` in `server/dues.ts` (every member who owes, each charge with the payments toward it, and the dues a money officer changed, `by` and `note` only for money officers; `listWhoOwes` is unchanged); `copyContacts(db, access, { list, termId, field, filters? })` and `copyableFields(db, access, memberIds, fields)` in `server/reports.ts` (every listed member's email or phone the officer may see, by the profile field's visibility). The search and filters are `lib/report-filters.ts`, one definition for the screen, the file and the copy.
- **Payments by charge:** each payment is shown under the charge it was recorded for, oldest first; `paymentsByCharge` in `server/dues.ts` lists them, and they add up to the charge's paid amount.
- **Routes:** `/reports/progress` (the term in `?term=`); Who owes what on `/money`.
