# Stopped work

- An outside service that refuses HQ is a `rate_limit` row keyed `stopped:<service>:<reason>` with the first refusal's time in `last_request` (milliseconds); a paused sending account also has its `gmail-limit:<kind>` row. Browser tests plant these in an `.alone` spec and remove them, because every admin page and the password pages read them.
- A refused account is never shown as "Connected", and a limit has no admins' warning, since only time clears it.
- The new password page reads the same for any address, so it says nothing about who has an account.
