# Dues

- Dues: the tests (`acceptance/dues*`) make their own account type, members and Treasurer per test (`dues-helpers.ts`) and arrange dues through `setDues`, never the form, except the one test about the form. Amounts are typed as text ("85.00") and kept as whole cents. The term's due date is one value shared by the whole database, so no test asserts a due date it didn't set in the same test.
- Dues: a test of a change to who pays what (a status, a graduation, the member list import, what a type builds on) goes through the action the screen uses and checks the dues task and what's owed, because each is a separate path to the same amounts.
