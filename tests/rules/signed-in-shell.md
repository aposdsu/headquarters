# Signed in shell

- Signed-in shell: the tests use the menu names "Requirements" (route `/tasks`), "Manage requirements" and "Membership", and there is no More tab on phones (the app bar's "Open menu" opens the drawer). Shared helpers are in `acceptance/shell-helpers.ts`.
- Wide tables: a table too wide for its box scrolls inside it, and the page around it never scrolls sideways, words only screen readers hear included. A new page with a wide table is added to the list in `acceptance/shell-wide-tables.spec.ts`.
