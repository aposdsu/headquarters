# Gmail's limits

- A Gmail limit holds every email for the chapter, in a `rate_limit` row keyed `gmail-limit:<sending|project|speed>` (`last_request` is when HQ asks again, in milliseconds; `count` the refusals so far), because the limit is the account's and not one email's.
- HQ asks again when Gmail says to, or after 15, 30, 60 and then 120 minutes, rounded up to a quarter hour, so a limit that ends early is noticed the same day; a password reset, sign-in code or other at-once email not tried yet gets one try at once, and a hold is never a failed attempt.
- A test that plants a hold in the browser suite goes in an `.alone` spec and removes it, because every send and the System page read it.
