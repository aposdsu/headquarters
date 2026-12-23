# Fixed rules in the brief become permissions with defaults

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review
- **Date:** 2026-12-02

## In plain English

A few rules in the brief were written as facts about who can do something, such as "only an exec can delete an account". HQ already has a full permissions system, so these become permissions like everything else. Each one starts with the same people the brief named, so nothing changes for this chapter on day one, but an admin can give it to someone else later without a code change.

## Context

- The brief already treats most actions this way, for example "Creating tasks is a permission, given to the exec board by default".
- Three rules were written as fixed facts instead:
  - "Only an exec can delete an account."
  - "Only the exec board sets requirements."
  - "Exec board positions, and anyone given the event organiser role, can create events."
- Written as fixed rules, each would need its own check in the code, and another chapter that works differently would need a code change.
- The brief also says nothing is decided by reading a position's title. "Exec" means a position in the group the chapter marks as its executive board.

## Decision

- Each of these is a permission, checked by the same server-side permission check as every other action:

  | Permission | Given by default to |
  |---|---|
  | Delete an account | The executive board group |
  | Set requirements (create, change and delete requirements and their targets) | The executive board group |
  | Edit all calendars (create, change, cancel and delete events on every calendar). Replaced "Create events" on 2026-12-17, when the client made edit access per calendar: each calendar has editors, usually positions, who can also share edit access, and this permission covers every calendar | The executive board group |
  | Manage dues and fees, which includes lowering one member's dues with a note only money officers see. This replaced "Waive dues" (question 14, 2026-12-03) on 2026-12-04, when the client dropped dues waivers | The Treasurer position |
  | Manage the ledger (money in and out, and its CSV). Added on 2026-12-17 from the brief's roles table, where the Treasurer tracks the ledger, and its money section, where the Treasurer records spending | The Treasurer position |
  | Manage the store (items, orders, marking orders paid and picked up). Added on 2026-12-17: the client chose a permission of its own over sharing "Manage dues and fees", so the chapter can give the store to someone else without showing them members' dues (Decisions needed 39) | The Treasurer position |
  | Manage chapter chats (make a chat for groups, positions and account types, and choose who's in it, who can do what there and its group admins). Added on 2026-12-22 for private messages. It never lets anyone read a chat they aren't in | The executive board group |

- HQ creates these default grants when a chapter finishes the setup checklist, once it has said which group is its executive board.
- Admins can change them on the permissions screens like any other grant. Grants "with approval" and proposals moved to the brief's Later list on 2026-12-04.
- Every rule in the brief that names who can do something follows this pattern. Rules that protect the system stay fixed in code: last-admin protection and members never writing their own credit.

## Consequences

- One permission check covers every action, so there's one place to test and review.
- The brief's wording for these three rules changes to "a permission, given to the exec board by default".
