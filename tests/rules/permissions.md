# Permissions

- Who can change permissions: the admin role tests expect the seeded admin to be the only one, so a test that gives anyone else "Change permissions" holds advisory lock `40000078` (the admin role tests' lock) until it has removed it.
