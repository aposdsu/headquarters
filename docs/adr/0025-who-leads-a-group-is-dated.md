# Who leads a group is kept by date, in its own table

**Date:** 2026-12-29 · **Status:** accepted

A group can be led by one position on the executive board, and whoever holds it
is part of the group. A term that's over has to keep saying who led the group
then.

**Decision.** `group_leaders` holds a row for each change: the group, the day it
changed, and the position, or nothing for nobody. A term reads the latest row on
or before its last day; "now" reads the latest row. `server/group-members.ts` is
the one place that turns this and position holdings into who is in a group.

**Why not a column on `groups`.** It keeps only today's answer, so changing the
leader would rewrite every past term.

**Why dates and not a term on each row.** A row per term would have to be copied
into every new term, and a change between terms would have no term to go in
without rewriting the one that ended.

**What follows.** A change made between terms shows from the next term: reaching
people over the break still reads the term that ended. The migration only adds a
table, so the version still running ignores it.
