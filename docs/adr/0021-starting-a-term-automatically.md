# Starting a term automatically

- **Status:** Proposed
- **Decided by:** tech lead, for #734 (Start a new term). Whether last term's officers carry over when nobody has reviewed the new term is the client's to decide (question 71 on the Decisions needed issue); this is built to the recommended answer.
- **Date:** 2026-12-22

## In plain English

HQ keeps statuses, positions, given roles and requirements a term at a time. Without help, a new term starts empty: nobody has a status, nobody is an officer, and only admins can do anything.

So just before midnight on the night before a term, HQ carries those four things over from the term before it. Officers can untick anything beforehand. It happens once, and either all of it is saved or none of it.

HQ only does this for terms added after the feature is turned on for everyone. Any other term, Spring 2027 included, was set up by hand, and HQ never copies anything into it.

## Context

- A position's permissions count only while its term includes today (`0010-permissions-with-defaults.md`). That stays true: between terms, only admins have permissions.
- Requirements last across terms, but each term says which ones apply and how much is owed (`0017-requirements-last-across-terms.md`).
- Requirements follow the term marked current. Everything else follows the terms' dates.
- Jobs run at least once, in 15-minute slots, and the daily sweep runs at 6:00 am (`0005-background-jobs.md`).
- Spring 2027 is being set up by hand while this is built. Carrying Fall 2026 into it would overwrite nothing, but it would add back people and roles officers had left out on purpose.

## Decision

### Which terms

A term gets a row in `term_starts` when it's created while `start-a-term` is on for everyone, another term starts before it, and it isn't over. HQ starts only terms with a row. Nothing else ever adds one.

- The migration adds two empty tables and fills in nothing, so a term the old version creates while it's still running is safe too.
- A term with a row that begins while the switch is off was run by hand. When the switch comes back on, its row is deleted before anything else happens. The date the switch was turned on says which terms those are.
- The switch is read from the database each time rather than from the list each server keeps for a minute, so turning it off stops this at once.

### When

At the earliest of: 11:45 pm chapter time the night before its first day; when it's made current while no term includes today; or when it's created, or given dates, so that it's due already. The daily sweep starts any that was missed.

Making it current while another term includes today carries only the requirements. The rest waits for the night before.

### Once, and all or nothing

One transaction takes the lock that every change of terms takes, then holds the term's rows, then the members. It stops if the term has already started. A job that runs twice, or at the same moment as an officer making the term current, waits and then finds it done.

### Who did it

The record of changes says HQ did it, with an entry for each position and each given role, so an admin can see exactly who was carried over. `term_starts` keeps whose change set it off, and `term_start_choices` keeps what was carried and what was left out.

HQ carries over positions and roles that can change permissions, as it does any other. That gives nobody anything they didn't have last term.

## Consequences

- The switch has to be on for everyone before the first term that should carry over is added. A term added earlier stays by hand.
- Someone who should have left keeps their position until an officer looks, if nobody reviewed the term.
- Changing question 71's answer to "only admins until someone reviews it" means two things: the starting ticks for positions and roles (one place, `startsTicked` in `server/term-start.ts`) depend on whether the term was reviewed, and the review has to stay open after the first day, then carry what was held back.

## Alternatives considered

- **Mark every existing term as already carried in the migration.** A term added after the deploy but before the switch is on would have no mark, and would be carried over when the switch came on. Missing a mark would do harm; missing a row does nothing.
- **A "Start term" button.** Nothing would happen if nobody pressed it, which is the problem being solved.
- **Reading last term's records when the new term has none.** Nothing to copy, but every read of a status, position, role or requirement would need the rule, and removing the last officer would bring back last term's.
