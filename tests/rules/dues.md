# Dues

- Dues: the tests (`acceptance/dues*`) make their own account type, members and Treasurer per test (`dues-helpers.ts`) and arrange dues through `setDues`, never the form, except the one test about the form. Amounts are typed as text ("85.00") and kept as whole cents. The term's due date is one value shared by the whole database, so no test asserts a due date it didn't set in the same test.
- Dues: a test of a change to who pays what (a status, one or many at once, the member list import, what a type builds on) goes through the action the screen uses and checks the dues task and what's owed, because each is a separate path to the same amounts.
- Dues: in the e2e database a term has one dues task that every spec's dues share, so a spec never asserts its counts, audience or state for anyone but the member it made.
- Dues: the note on changed dues is never in a downloaded file, because files get forwarded and the reason is private to money officers.
- Dues: nothing new is charged to a deleted account (no fee, dues, late fee, raise or put back), because nobody can tell that person; what they owe can still be paid, lowered or removed; their dues follow a drop in their type's dues and may come back up to what they owed on the day of deletion, never above it; a removed member, who can be restored, is charged as before.
