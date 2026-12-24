# Issue tracker: GitHub

Issues and specs for this repo live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (open blockers only; 0 means startable). `gh issue view <n> --json blockedBy` also lists closed blockers, so filter it: `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: post the explanation with `gh issue comment <number> --body "..."`, then `gh issue close <number>`. On an already-closed issue, `gh issue close --comment` drops the comment and still exits 0.

Infer the repo from `git remote -v`; `gh` does this automatically when run inside a clone.

File issues only into the user's own repo. Never file into `mattpocock/skills` (the repo these skills come from) unless the user owns it. In a fork, `gh` can default to the upstream parent, so before the first `gh issue create` of a session, check the target with `gh repo view --json nameWithOwner` and confirm it with the user if it is not their repo.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number>`, then `gh pr view <number> --comments` (off a TTY, `--comments` prints only the comments, not the body), and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions.
- **Frontier query**: list the map's open children (`gh issue list --state open`, scoped to the map's sub-issues / task list), drop any with an open blocker (see **Count open blockers**, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --body "<answer>"`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.

## Filling in tickets and PRs

Every ticket and PR gets every field filled in when it's created, so the client can read the history and the state of the work at a glance.

**Every ticket sits under an epic, and every PR closes a ticket.**
- A new ticket is created as a sub-issue of its epic (`--parent <epic>`), including follow-ups, bugs and design gaps found mid-work. Only epics and the client's lists (Decisions needed, What we need from you) have no parent.
- Work that isn't a product feature, such as CI, process, agency files, dependency updates or docs, still gets a ticket first, usually under the epic Services, testing and releases (#830). The Foundation epic is full: GitHub allows 100 sub-issues on one. Then the PR says `Closes #<ticket>`. A fix that follows a merged feature PR goes on the same ticket.

**Tickets**
- **Milestone:** the milestone it belongs to, or the label `no-milestone` when it belongs to none, so a forgotten one shows up. Epics and the client's lists have neither.
- **Labels:** the workflow labels (`ready-for-agent`, `blocked`, `needs-client`, `needs-lead` when the tech lead or the designer has to settle something, `change-request`), plus `bug` or `accessibility` where they apply.
- **Type** (`updateIssueIssueType`, ids from `organization(login:"aposdsu"){issueTypes}`):
  - **Bug:** something built behaves wrongly or misses its spec.
  - **Feature:** a new capability, epics included.
  - **Task:** everything else (setup, checks, design-only work, CI and test speed).
- **Priority** (issue field, `setIssueFieldValue`):
  - **High:** milestone 1.
  - **Medium:** milestone 2.
  - **Low:** milestones 3 and 4, and anything with no milestone.
  - **Urgent:** only when it must land within 7 days.
- **Effort** (issue field), the size of the work. Leave it empty on epics.
  - **High:** a foundation other tickets build on, security, permission or data-deletion work, an import, or about 8 or more acceptance criteria.
  - **Low:** copy, design tokens, a small single-screen change, or 3 or fewer criteria.
  - **Medium:** everything else.
- **Target date:** the milestone's due date, if it has one.
- **Assignee:** `kingsleyramos`, set by the session that starts work on the ticket (`gh issue edit <n> --add-assignee kingsleyramos`), at the same time as Status moves to In Progress. A ticket nobody has started stays unassigned, so the board shows what's being worked on.
- **Project:** the board below, with **Status** set to Todo when it's created.

**PRs**
- **Milestone:** the ticket's milestone (`gh pr create --milestone`).
- **Labels:** a type label for the change (`bug` for a fix, `enhancement` for a feature, `documentation` for docs or design only), plus `accessibility` if the ticket has it. Workflow labels stay on tickets. `preview` is added only to build a preview.
- **Assignee:** `kingsleyramos` (`--assignee @me`), the account the work is done from.
- **Board:** PRs are not added to the board. The board holds tickets only, so sub-issues nest under their epics; a ticket shows its PRs in the "Linked pull requests" field.

**Status on the board** follows the work:
- **Todo:** a ticket nobody has started.
- **In Progress:** a ticket being built. The engineer moves the ticket when work starts.
- **Done:** a closed ticket or a merged PR. GitHub's built-in board workflow does this when "Item closed" is on. If it isn't, the agent that merges sets it.

## Project board

The client asked for tickets on a GitHub Projects board as well as in Issues. Issues stay the source of truth (labels, sub-issues, blocked-by links); the board is the view.

- **Board**: the [`headquarters` project](https://github.com/orgs/aposdsu/projects/1) owned by `aposdsu`, linked to this repo. Its number (1) is in `agency.json` under `platform.project_number`.
- **Add a ticket to the board**: `gh project item-add <project-number> --owner aposdsu --url <issue-url>`, right after `gh issue create`.
- Needs the `project` scope on the `gh` token (`gh auth refresh -s project`, run by the client). Without it, create the issue anyway and say in a comment that it isn't on the board yet.
