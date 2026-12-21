# HQ's data model: How actions are written

Part of [HQ's data model](../data-model.md).

## How actions are written

Every change goes through one action in `server/actions/<area>.ts` (`docs/adr/0011`, the `actions` skill): `defineAction({ name, input, permission, feature?, run, audit })` checks sign-in, the feature switch, the zod input and the permission, then runs `run` in one transaction with one audit entry. `defineRead` gives a read the same refusals with no transaction or audit. `defineSystemAction` is for the system admin login. Names are `"<area>.<verb>"` in kebab-case; four older names in `members` are camelCase (`members.updateProfile`, `members.saveProfileAnswers`, `members.setPhoto`, `members.removePhoto`) and stay, because the audit log stores them, but aren't a pattern to copy.

`orOwnRecord` lets a member make the change to their own record without the permission (profile, answers, photo). Each area below lists its actions as `name` (export) · permission. "In run" means the permission is `any-member` and `run` checks a role on the record (organiser, chair, the member themself).
