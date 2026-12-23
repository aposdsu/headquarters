# Starting a term automatically

- **Status:** Proposed
- **Decided by:** tech lead, for #734 (Start a new term). Whether last term's officers carry over when nobody has reviewed the new term is the client's to decide (question 71 on the Decisions needed issue); this is built to the recommended answer.
- **Date:** 2026-12-22

## In plain English

HQ keeps statuses, positions, given roles and requirements a term at a time. Without help, a new term starts empty: nobody has a status, nobody is an officer, and only admins can do anything.

So just before midnight on the night before a term, HQ carries those four things over from the term before it. Officers can untick anything beforehand. It happens once, and either all of it is saved or none of it.

Whoever turns the feature on chooses, once and for good, which of the terms already there HQ carries over. One that has begun or is current can't be chosen: it's being run by hand, and HQ never copies anything into it. People already named in a term always stay, and HQ only fills what's empty.

## Context

- A position's permissions count only while its term includes today (`0010-permissions-with-defaults.md`). That stays true: between terms, only admins have permissions.
- Requirements last across terms, but each term says which ones apply and how much is owed (`0017-requirements-last-across-terms.md`).
- Requirements follow the term marked current. Everything else follows the terms' dates.
- Jobs run at least once, in 15-minute slots, and the daily sweep runs at 6:00 am (`0005-background-jobs.md`).
- Spring 2027 is being set up by hand while this is built. Carrying Fall 2026 into it would overwrite nothing, but it would add back people and roles officers had left out on purpose.

## Decision

### Which terms

HQ carries over only a term that's been settled for it in `term_starts`. A term is settled at two moments, and never again:

- **When it's created while `start-a-term` is on for everyone,** with a term before it, and it isn't over. It's carried over. A chapter's only term, added then, isn't settled, even if an earlier term is set up afterwards: that's rare, and officers set it up by hand.
- **When the switch goes on for everyone,** for the terms there already:
  - One that has begun or is current is left alone.
  - The first time, each other term is a choice for whoever turns it on. It starts ticked, or unticked when it starts within 7 days and nobody has reviewed it, because there's little time to look it over.
  - One with nothing to carry over yet, because no term before it has anything set up or that term was deleted, is treated like any other, the first time and every later one. It's never left alone for that when the switch goes on, because a term before it can still be set up and begin. The start decides on its night, and only then records that there was nothing to copy.
  - After the first time, a term added while the switch was off is carried over like any other.
  - A term that was to be carried over but began while the switch was off is left alone, whatever was ticked. Officers have set it up by hand by then.

New dates, a new current mark, people assigned or removed, and turning the switch off and on again never change what was settled. `left_alone_because` keeps the reason, for the pages that say it.

The save carries an answer for every term with a choice. If those terms have changed since the question was asked, nothing is saved and it asks again. The terms are settled in the same transaction that turns the switch on, so neither the daily check nor the night's job can start one in between. The developers' command can't ask, so it refuses to turn this one on for everyone.

The migration adds two empty tables and fills in nothing, so the version still running during a deploy can create terms without knowing about them. The switch is read from the database each time rather than from the list each server keeps for a minute, so turning it off stops this at once.

### Which term it copies

The term that includes today, or in a break, the last one that did. Dates can change after a term has run, so HQ stores which one that was, in `chapter_settings`, and never works it out from the dates again. It's stored by the daily check, before a change to a term, the time zone or this switch, and again as soon as HQ starts a term, which may be on that term's last day. A term counts only once it has records, because an empty one may have been added by mistake. If the stored term is gone, and no other has run by the new one's night, the new one is left alone.

One case isn't covered: a term HQ didn't start, first set up by hand on its last day after the 6:00 am check. The next term carries over the one before it, unless one of those changes is saved later that day.

### When

At the earliest of: 11:45 pm chapter time the night before its first day; when it's made current while no term includes today; or when it's created, or given dates, so that it's due already. The daily sweep starts any that was missed.

Making it current while another term includes today carries only the requirements. The rest waits for the night before.

### Once, and all or nothing

One transaction takes the lock that every change of terms takes, then holds the term's rows, then the members. Once it holds them it reads the dates again, so a term being moved later at that moment doesn't start, and it stops if the term has already started. Adding a member and importing people take the same first lock, so someone added at that moment has a status in the new term too. A job that runs twice, or at the same moment as an officer making the term current, waits and then finds it done.

### Who did it

The record of changes says HQ did it, with an entry for each position and each given role, so an admin can see exactly who was carried over. `term_starts` keeps whose change set it off, and `term_start_choices` keeps what was carried and what was left out.

HQ carries over positions and roles that can change permissions, as it does any other. Everywhere else, only someone who can change permissions may change who else can. Here it's HQ's own work, allowed by the admin who switched it on, and it gives nobody anything they didn't have last term. So it isn't refused when the officer who added the term, moved its dates or made it current can't change permissions themselves.

### What an officer reviewed

What an officer saw when they saved is what happens, so every checkbox is stored, not only the ones they changed. Storing only the changes would bring back someone they left out, if that person's status changed before the start.

## Consequences

- Turn the switch on after Spring 2027 has begun or is current. Before that it's a choice in the question, and ticking it would carry Fall 2026 into it.
- Someone who should have left keeps their position until an officer looks, if nobody reviewed the term.
- Changing question 71's answer to "only admins until someone reviews it" means two things: the starting ticks for positions and roles (one place, `startsTicked` in `server/term-start.ts`) depend on whether the term was reviewed, and the review has to stay open after the first day, then carry what was held back.

## Alternatives considered

- **Mark every existing term as already carried in the migration.** A term added after the deploy but before the switch is on would have no mark, and would be carried over when the switch came on. Missing a mark would do harm; missing a row does nothing.
- **Never touch a term added before the switch was on.** Safest for Spring 2027, but a Fall 2027 added early would open with no officers, which is the problem being solved.
- **Leave alone any term someone is already named in.** Officers are often named early, for a hand-over, so one name would cost the term all its other officers.
- **A "Start term" button.** Nothing would happen if nobody pressed it, which is the problem being solved.
- **Reading last term's records when the new term has none.** Nothing to copy, but every read of a status, position, role or requirement would need the rule, and removing the last officer would bring back last term's.
