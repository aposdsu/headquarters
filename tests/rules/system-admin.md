# System admin

- System admins have their own accounts, apart from members': separate tables, a separate sign-in at `/system/sign-in` and a separate cookie (`hq-system`). A test never makes a member to be a system admin, and a system admin never has a member's `user` row.
- A test that needs a system admin makes its own with a fresh email (`makeSystemAdmin`, `acceptance/system-page-helpers.ts`) and takes it away again, so tests run side by side. There is no lock and no shared login. A test about emails to "every system admin" checks its own admins are in the list, never an exact list, since other tests' admins may exist at that moment.
- Only a test about signing in goes through `/system/sign-in`; the rest use `asSystemAdmin` or `signInSystemAdmin` (`systemSessionCookies` in `tests/support/auth.ts`), which sign in with a session.
- Only system admins open the System area; no member, admin included, and no grant does. A system admin's pages open only once their two-step sign-in is set up. `makeSystemAdmin` sets it up; a test of the setup makes one with it off.
- A test of a rule about members that mentions the System page (who may open it, the shell) signs the member in with `sessionCookies`, never `systemSessionCookies`.
