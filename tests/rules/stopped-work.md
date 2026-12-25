# Stopped work

- An outside service that refuses HQ is a `rate_limit` row keyed `stopped:<service>:<reason>` with the first refusal's time in `last_request` (milliseconds); a paused sending account also has its `gmail-limit:<kind>` row, and `asked-while-stopped|<service>` holds in `last_request` when HQ may ask next, so plant it well ahead. A password link or sign-in code is tried whatever that says, and any answer that isn't a refusal ends the stop, so a test that asks for one while email is stopped uses an account whose access ended. Browser tests plant these in an `.alone` spec and remove them, because every admin page and the password pages read them.
- A refused account is never shown as "Connected", and a limit has no admins' warning, since only time clears it.
- The new password page reads the same for any address, so it says nothing about who has an account.
- A sending account without the permission to send is a danger wherever it shows, since no email goes out; other missing permissions read "Needs a permission" more mildly.
