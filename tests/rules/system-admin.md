# System admin

- System admin: only a test about signing in goes through `/system/sign-in`; the rest use `asSystemAdmin` (`acceptance/system-page-helpers.ts`), which signs in with a session so its lock is held for less time.
