# Permissions

- Who can change permissions: the admin role tests expect the seeded admin to be the only one, so a test that gives anyone else "Change permissions" holds advisory lock `40000078` (the admin role tests' lock) until it has removed it.
- Hidden permissions: one whose feature is off for everyone isn't offered or listed, so a browser test that expects every permission's label asks `switchOn` for that feature, because the launch check runs with some switches off.
