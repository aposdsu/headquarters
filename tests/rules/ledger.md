# Ledger

- Ledger: the tests (`acceptance/ledger*`) make their own Treasurer (`ledger-helpers.ts`), category and entries per test, dated in 2099 and filtered by those dates, and arrange entries through `addEntry`, never the form, except the one test about the form. Amounts are typed as text and kept as whole cents. The CSV needs "Download CSVs" on top of "Manage the ledger".
