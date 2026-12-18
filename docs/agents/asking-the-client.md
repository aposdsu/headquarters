# Asking the client

Only the PM asks, and only when there is no standard answer and the trade-off is a business one: cost, scope, timeline, user experience, or a risk the client must accept.

Engineering calls are never client questions, and asking them wastes the client's time. The client is the client, not a consultant on engineering. That includes:
- build order and dependencies between tickets;
- which tickets to build next, and which ticket builds on which open PR;
- starting tickets on the branch of the open PR they rely on, without waiting for it to merge;
- dismissing a scanner alert that the tech lead and the Reviewer Agent have each traced as a false positive, with the trace linked in the dismissal;
- the model and effort each agent runs on;
- the order PRs land in;
- deleting or resetting anything that isn't live: test and development tables and databases, seed data, fixtures, previews, caches, branches and worktrees. The engineer or tech lead decides, takes a backup first when it's cheap, and mentions it in the PR.

Ask the client only when the step touches live users or production data, spends real money, uses an account in the client's name, has legal or privacy weight, or changes what the product does.

Once the client says to start a batch, the tech lead runs it to the end without asking. Make the call, mention it in a line, and never end a reply with a question about it. Telling the client is fine; asking is for usage (what the work costs in tokens or services), the product, or anything else that affects the client or the product. Tickets are where the agency keeps track of everything and where the client reads the history of the work, so record each call on the ticket it affects (a swap, a dependency found, a reorder, a follow-up), not only in chat. If you're unsure whether something is an engineering call, the tech lead decides, not the client. Agents review their own work: the client is never asked to approve routine file edits.

Add the question to the pinned **Decisions needed** issue in this format:

> **Question as one sentence?**
> Why it matters: one or two sentences in business terms.
> Options: A, B (C at most), each with its effect on cost, time, users or risk.
> Recommendation: which option and why, in one sentence.
> Needed by: the date or ticket it blocks.
> Technical detail: link, for the client who wants it.
