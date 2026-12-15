# Requirements last across terms

- **Status:** Proposed
- **Decided by:** tech lead, from the model built for #87 (Requirements)
- **Date:** 2026-12-14

## In plain English

A requirement such as "Service" is one lasting thing, not a fresh copy each term. It is set for the terms it applies to, starting with the current term when someone creates it. What it's called, its color, how it's counted, its parts and its cap on outside credit belong to the requirement itself, so they're the same in every term it's set for. What changes from term to term is whether it applies, how much each account type owes, any adjustment for one member, and the credit members earn.

Because of that, a member's Service hours this term, this year and all time are one requirement's credit added up. Deleting Service deletes its credit for every term, as `DESIGN.md` says. The cost is that changing Service's name, color or cap in the current term also changes how past terms show it.

## Context

- The brief asks for a member's progress over this term, this year and all time (section 4), and for leaderboards per requirement. Both need credit from several terms to belong to the same requirement.
- `DESIGN.md` › The requirement form says deleting a requirement deletes "its credit and required amounts … for every term". That only makes sense if one requirement spans terms.
- The same page shows a Term select, and a past term's requirements open read only: "Past terms can't be changed."
- Required amounts come from account types and from adjustments for one member, for a term (`GLOSSARY.md`: Target, Override). They change between terms; the requirement's identity doesn't.
- Credit has to be stored in a unit that never changes under it, or all-time totals would mix hours with counts.

## Decision

### What belongs to the requirement, for every term

- Its name and its color (one of the eight in `DESIGN.md` › Requirement and calendar colors). Calendars and credit labels use them everywhere, so they're the same in every term.
- How it's counted: hours, a count, a percentage of events, or a counter only. It can't change once anyone has credit for it, because credit is stored in its unit.
- Its parts. Each part has its own id, so renaming a part keeps the credit given to it. Removing a part keeps that credit with the requirement, with no part.
- "Block credit added by hand" and the cap on outside credit, in the requirement's unit. A percentage requirement has no cap.

### What belongs to one term

- Whether the requirement is set for that term (`requirement_terms`). Creating a requirement sets it for the current term. Carrying requirements into the next term comes with the term transition work.
- How much each account type owes, and any adjustment for one member (#88), keyed on the requirement and the term.
- Credit. Each credit names its requirement, its term and its member. Its amount is in the requirement's unit: minutes for hours, a whole number for a count or a counter, and one event for a percentage. Credit can only exist for a term the requirement is set for.

### Who can change what

- Only a requirement set for the current term can be edited or deleted, by someone with "Set requirements" (`docs/adr/0010-permissions-with-defaults.md`). A past term's list and pages are read only.
- Deleting a requirement deletes it from every term, with all its credit, after the confirmation says what will change.

## Consequences

- All-time progress and leaderboards add up one requirement's credit with no matching by name.
- Editing a requirement's name, color, parts or cap in the current term changes how past terms show it. Progress in a past term is added up again with the cap as it is now. "Past terms can't be changed" holds for what each term owed and earned, not for the requirement's own settings.
- #88's required amounts and adjustments, #89's credit added by hand and #93's event credit build on `requirement_terms` and `credits` without changing these tables' shape.
- If the chapter needs a past term to keep the cap or name it had then, a later change can copy those settings onto `requirement_terms` for each term. Nothing stored now would need to move for that.

## Alternatives considered

- **A new requirement each term, copied from the last one.** Every term's Service would be a different record, so all-time progress and leaderboards would have to match requirements by name, and a rename would split one requirement's history in two. Deleting "for every term" would mean finding every copy. Rejected.
- **Every setting stored per term.** Past terms would keep exactly the settings they had, but every edit would need a choice of which terms it applies to, which `DESIGN.md` doesn't design, and every read would join one more table. Rejected for now; the last consequence above says how to move to it if the chapter asks.
