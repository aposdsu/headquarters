# What a position was is kept by term, and disabling is a kind of deleting

**Date:** 2026-12-29 · **Status:** accepted

A position keeps its identity when its name or group changes, and a term that's
over keeps the name, the group and whether its holders were officers. A position
that's no longer used is disabled and can be enabled years later.

**Decisions**

- **`position_terms` has a row per position and term that's over**, written just
  before a change for the terms that have none (`keepPastTerms`). A term without
  a row takes the nearest later one's, or what the position is now. The current
  term and later ones never read it.
- **It keeps the group's id as well as its name.** The id says whom the group
  reached in that term, so a move doesn't change a past term's tasks or budgets.
  Correcting a term changes only the words and the officers mark, so it can't
  change what anyone sees.
- **`positions.disabled_at` is always set with `deleted_at`**, and the database
  checks it. Everything that leaves out deleted positions leaves out disabled
  ones without a second rule to remember. Only history and enabling look at it.
- **`position_holders.record_only` marks someone who is history and nothing
  else**: added once the term was over, or a last holder of a position that was
  disabled and enabled between terms. Permissions, audiences, budgets and the
  next term's start leave them out. The import of past holders sets it too. If
  the term's dates or the time zone change so that it isn't over, they hold it
  again, and that goes through the checks on who can change permissions.
- **Undo is a row in `position_undos`** with what the change took away, who made
  it and until when: one minute. It covers a disable that took nobody off (the
  others ask first) and a move. Enabling later restores nothing.

**Why by term, when who leads a group is by date (ADR 0025).** A name in a past
term is corrected, and past holders are imported, a term at a time, and a change
applies to the whole of the current term. A leader changes on a day. The two
agree on the term that ended: a leader is read as of its last day, and a change
between terms leaves its row as it was.

**Why not a row per term for every position from the start.** Each new term would
need them copied, and one that was missed would show today's name.

**What follows**

- Changing a position's name or group, a group's name or the executive board
  calls `keepPastTerms` first. Anything listing who held what in a past term
  reads names through `positionsThen`.
- A calendar row keeps naming exactly one target, or says `nobody`. Pointing the
  row at the disabled position instead would open the calendar to whoever is
  assigned after it's enabled, and enabling gives nothing back.
- A calendar whose last audience row names a disabled position keeps the row,
  marked `nobody`, since no rows means everyone.
- The migration only adds, lets a calendar audience row say nobody, and disables the deleted positions
  someone has held. A version still running ignores the new columns. A held
  position it deletes in those minutes isn't marked as disabled.
