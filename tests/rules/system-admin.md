# System admin

- System admins have their own accounts, apart from members': separate tables, a separate sign-in at `/system/sign-in` and a separate cookie (`hq-system`). A test never makes a member to be a system admin, and a system admin never has a member's `user` row.
- A test that needs a system admin makes its own with a fresh email (`makeSystemAdmin`, `acceptance/system-page-helpers.ts`) and takes it away again, so tests run side by side. There is no lock and no shared login. A test about emails to "every system admin" checks its own admins are in the list, never an exact list, since other tests' admins may exist at that moment.
- Only a test about signing in goes through `/system/sign-in`; the rest use `asSystemAdmin` or `signInSystemAdmin` (`systemSessionCookies` in `tests/support/auth.ts`), which sign in with a session.
- Only system admins open the System area; no member, admin included, and no grant does. A system admin's pages open only once their two-step sign-in is set up. `makeSystemAdmin` sets it up; a test of the setup makes one with it off.
- A test of a rule about members that mentions the System page (who may open it, the shell) signs the member in with `sessionCookies`, never `systemSessionCookies`.
- Your account is its own page at `/system/account`, never a page of Settings; a test that is about something else and needs a confirmed identity calls `markConfirmed` after signing in with a session, so it never types a code it doesn't test.
- Confirm your identity asks for a code from the authenticator app or a backup code, never a password: a test of it checks the dialog has no password field and that a wrong code changes nothing, so a field that quietly accepts the password fails.
- Emails about a system admin's own login (added, reset, removed, new link, email change, password changed) are read from the outbox, and a test checks none carries `/system/set-up/` or a password, since only the system admin who made a setup link may send it.
