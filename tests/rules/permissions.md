# Permissions

- Who can change permissions: the admin role tests expect the seeded admin to be the only one, so a test that gives anyone else "Change permissions" holds advisory lock `40000078` (the admin role tests' lock) until it has removed it.
- Hidden permissions: one whose feature is off for everyone isn't offered or listed, so a browser test that expects every permission's label asks `switchOn` for that feature, because the launch check runs with some switches off.
- Who can assign roles: "Assign roles", not "Change permissions", decides who assigns or takes away a role or the admin role, and nobody can assign one to themselves. A test that assigns a role or makes an admin as someone other than an admin signs in as a member with "Assign roles" (the executive board's starter role has it), and one that makes the new admin holds the admin role tests' lock, as above. "Change permissions" alone is for creating and editing roles and position overrides.
