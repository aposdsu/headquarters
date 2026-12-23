# Starting a term automatically

- **Status:** Proposed
- **Decided by:** tech lead, for #734 (Start a new term). Whether last term's officers carry over when nobody has reviewed the new term is the client's to decide (question 71 on the Decisions needed issue); this is built to the recommended answer.
- **Date:** 2026-12-22

## In plain English

HQ keeps statuses, positions, given roles and requirements a term at a time. Without help, a new term starts empty: nobody has a status, nobody is an officer, and only admins can do anything.

So just before midnight on the night before a term, HQ carries those four things over from the term before it. Officers can untick anything beforehand. It happens once, and either all of it is saved or none of it.

When the feature is turned on, HQ decides once, for good, about each term that's already there. One that has begun, is current, or has anyone given a status, position or role in it was set up by hand, and HQ never copies anything into it. An empty one still ahead is carried over like any other. Whoever turns the feature on sees both lists first and has to say yes.

## Context

- A position's permissions count only while its term includes today (`0010-permissions-with-defaults.md`). That stays true: between terms, only admins have permissions.
- Requirements last across terms, but each term says which ones apply and how much is owed (`0017-requirements-last-across-terms.md`).
- Requirements follow the term marked current. Everything else follows the terms' dates.
- Jobs run at least once, in 15-minute slots, and the daily sweep runs at 6:00 am (`0005-background-jobs.md`).
- Spring 2027 is being set up by hand while this is built. Carrying Fall 2026 into it would overwrite nothing, but it would add back people and roles officers had left out on purpose.

## Decision

### Which terms

HQ carries over only terms it has a waiting row for in `term_starts`. A term with no row, or one marked `left_alone_at`, is never touched. Rows are added at two moments only:

- **A term is created while `start-a-term` is on for everyone,** with a term before it, and it isn't over.
- **The switch goes on for everyone.** Every term without a row gets one. It's left alone if it has begun, is marked current, or has any status, position or role recorded in it. Otherwise it's carried over like any other, whenever it was added, so a Fall 2027 added early doesn't open with no officers. A term that was waiting but began while the switch was off is left alone too, because it was run by hand.

What's decided stays decided. New dates, a new current mark, people assigned or removed, and turning the switch off and on again never turn a term that's left alone into one that's carried.

Turning the switch on asks first, naming the terms HQ will carry over and the ones it leaves, and says so first when one it will carry starts within 7 days. The save carries the terms that person was shown. If they've changed since, nothing is saved and it asks again. The developers' command can't ask, so it refuses to turn this one on for everyone.

The migration adds two empty tables and fills in nothing, so the version still running during a deploy can create terms without knowing about them. The switch is read from the database each time rather than from the list each server keeps for a minute, so turning it off stops this at once.

### When

At the earliest of: 11:45 pm chapter time the night before its first day; when it's made current while no term includes today; or when it's created, or given dates, so that it's due already. The daily sweep starts any that was missed.

Making it current while another term includes today carries only the requirements. The rest waits for the night before.

### Once, and all or nothing

One transaction takes the lock that every change of terms takes, then holds the term's rows, then the members. It stops if the term has already started. A job that runs twice, or at the same moment as an officer making the term current, waits and then finds it done.

### Who did it

The record of changes says HQ did it, with an entry for each position and each given role, so an admin can see exactly who was carried over. `term_starts` keeps whose change set it off, and `term_start_choices` keeps what was carried and what was left out.

HQ carries over positions and roles that can change permissions, as it does any other. That gives nobody anything they didn't have last term.

## Consequences

- Turn the switch on after Spring 2027 has begun or is current. Spring 2027 is also safe once anyone is assigned in it, but an empty Spring 2027 would be carried over, which the question says.
- Naming one officer in a later term, or graduating someone into it, before the switch goes on makes HQ leave that whole term alone. After the switch is on it doesn't: that position or status stays as it was set, and the rest is carried over.
- Someone who should have left keeps their position until an officer looks, if nobody reviewed the term.
- Changing question 71's answer to "only admins until someone reviews it" means two things: the starting ticks for positions and roles (one place, `startsTicked` in `server/term-start.ts`) depend on whether the term was reviewed, and the review has to stay open after the first day, then carry what was held back.

## Alternatives considered

- **Mark every existing term as already carried in the migration.** A term added after the deploy but before the switch is on would have no mark, and would be carried over when the switch came on. Missing a mark would do harm; missing a row does nothing.
- **Never touch a term added before the switch was on.** Safest for Spring 2027, but a Fall 2027 added early would open with no officers, which is the problem being solved.
- **Leave alone only terms that have begun or are current.** An officer assigned in a Spring 2027 that hasn't begun would be joined by last term's, unless the switch went on in the right order. The order is still the advice, but nothing depends on it alone.
- **A "Start term" button.** Nothing would happen if nobody pressed it, which is the problem being solved.
- **Reading last term's records when the new term has none.** Nothing to copy, but every read of a status, position, role or requirement would need the rule, and removing the last officer would bring back last term's.
