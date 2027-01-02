# Roadmap

What gets built, and in what order. The scope is in [brief.md](brief.md). Ticket status lives in GitHub. This page changes only when the plan changes.

The [planning sheet](https://docs.google.com/spreadsheets/d/1hXj6_-TPrSXO767bX9Z4qHPPiwZrHutLLRGxMqtcZB8/edit) lists every feature by epic, release and milestone, with the parking lot, risks and open decisions. Only the client can open it. Its status columns are copied from GitHub at each milestone review.

## How it runs

- **The tech lead reviews the plan before tickets are written.** The brief, the services list and this roadmap were written by the PM with the client, before the tech lead read them. The tech lead reviews every choice in them (stack, services, capabilities, order of work) and pushes back where there's a better option. Changes go to the client as recommendations through the PM, and anything the client has to decide goes in the Decisions needed issue. Tickets are written from the reviewed plan. The review was done on 2026-12-02 (decision records 0002 to 0012 in `docs/adr/`). Tickets are written once its PR merges, and any ticket that rests on an unanswered question is labelled `needs-client`.

- **Milestone 1 first, and everything else as soon as it can start.** All four milestones are broken into tickets at the start, and each ticket names the tickets it waits on. An agent always takes the highest-priority ticket that has nothing blocking it: milestone 1 first, then the earliest milestone after that. Work on milestones 2 to 4 runs alongside milestone 1 wherever it doesn't wait on unfinished milestone 1 work.
- **A blocker never stops the work.** A ticket that needs an answer, an account, a key or a design from the client is labelled `needs-client`, with what's missing in a comment, and the agent moves on to the next ticket it can do. Questions wait in the Decisions needed issue until the client has time to answer them.
- **Working ahead never puts launch at risk.**
  - A later ticket that relies on an open pull request, or changes the same files as one, doesn't wait for it to merge. Its branch is stacked on that pull request's branch, so conflicts are fixed while the work is being built, not when it lands (see "Stacks and merging" in `docs/agents/platform.md`). It lands with that pull request or after it, never before.
  - Milestone 1 work is never stacked on later work, so milestone 1 can always land on its own.
  - No screen is built until the client has chosen the visual direction and `DESIGN.md` covers that screen.
  - Anything that rests on an unanswered question is labelled `needs-client`, never guessed.
  - If milestone 1 falls behind its dates, working ahead stops and every agent moves to milestone 1 until it's back on track.
  - Work from later milestones stays switched off for everyone except its testers until it has passed.
- **Data first, then each ticket as a slice** (client approval, 2026-12-17; `docs/adr/0018-build-order-before-launch.md`). Every table, server function, query and page left is designed in `docs/data-model.md`, and the schema is built from it before the features. Each feature ticket is then a vertical slice on that schema: its server functions, pages and tests in one pull request, adding no migration, working end to end before it's marked done. A ticket is ready only with a Data and API section in its issue that matches the doc. Whenever the doc changes, the tickets it touches are checked against it the same day. All migrations are squashed into one just before launch. After launch, each feature's data is designed before its tickets, and its migrations only add.
- **When a ticket changes, the tickets after it are updated the same day.** Each ticket lists the tickets it relies on, so the tech lead can always see what sits downstream. Whenever something earlier changes, the tech lead goes through every ticket that relies on it, open or not yet started, and updates them before anyone picks them up. Things that count as a change: a ticket's scope, a client answer, a scope change in the brief, a new decision record, or a merged PR that turned out different from its ticket.
  - Each updated ticket gets a comment saying what changed and why.
  - If its acceptance tests are already written, the test author updates them. Engineers still never edit them.
  - If someone is already building it, the tech lead tells them on the ticket, and they adjust before opening their PR.
  - The PR for the earlier change isn't done until this is. Its description lists the tickets it changed.
- **Every feature has its own switch** (the client's choice on 2026-12-03, Decisions needed question 7). Features are built side by side behind their switches, so one unfinished piece never holds back the rest. How switches work is in `docs/adr/0013-feature-switches.md`.
  - A switch can be on for some people only: the Testers group, or any mix of groups, positions, account types and members. As soon as a feature is ready to test, it's switched on for the officers testing it and they try it straight away. There is no waiting for a milestone to finish.
  - The system admin switches features on the Feature switches page, and admins only if the system admin gives them that permission (client decision, 2026-12-09). Developers keep a command for when nobody can sign in.
  - It's switched on for everyone once it has passed review, QA and the testers' checks, and the client agrees.
  - A feature that isn't ready by January 1 stays off for members until it is.
  - Switches stop releases from waiting on each other. They don't remove real order in the code: a feature that needs another feature's data (check-in needs events) still builds on that work, stacked on its pull request or after it's merged.
- **Officers test as they go.** Each part goes to officers to try as soon as it works, so they can start entering real data.
- **Bugs are caught at every step, not at the end.** Acceptance tests come before the code, other tests come with it, every pull request gets an independent review and QA with screenshots, and every earlier test runs again on every pull request, so a change that breaks something already built can't merge. A bug in a feature that's switched on for anyone is fixed before new feature work. See `docs/adr/0014-catching-bugs-early.md`.
- **The dates are finish dates.** Each milestone's dates say when it should be done. Work on it can start earlier.

## Epics, milestones and tickets

- **Epics are areas of the app.** There are nine, the same as the brief's nine feature groups: foundation; chapter setup and members; groups, positions and permissions; requirements and credit; events and attendance; calendar; money; telling people things and documents; reports and records. Each epic is a parent issue in GitHub, and its tickets are sub-issues under it.
- **Milestones are deadlines.** Each ticket also belongs to one of the four milestones (a GitHub milestone), which says when it must be done.
- **They mostly line up, but not exactly.** Epics 1 to 3 are milestone 1, epics 4 to 6 are milestone 2, and epics 7 to 9 are milestone 3. Milestone 4 takes the remaining features from several epics, such as the store, waiting lists and the form builder. Calendar reading belongs to the calendar epic but starts in milestone 1 for Google's review. So a ticket's epic says what it's about, and its milestone says when it's due.
- **The foundation is milestone 1.** The data model, the schema pull request and the enabler tickets for shared pieces sit in milestone 1 under the Foundation epic. Milestone 4 ends with the migration squash, a step in the launch check.
- **Tickets are small.** Each one is a slice one agent can build, test and open a pull request for in a day or two.

## Milestones

| # | Milestone | Dates | What works at the end |
|---|---|---|---|
| 1 | Foundation and chapter setup | Dec 2 to Dec 21 | Sign in (with members changing their own sign-in email), the setup checklist, chapter settings, terms, account types, groups, positions and permissions (with moving a position to another group, Kingsley's decision 2026-12-09, and who leads each group, shown as a tree, 2026-12-29), inviting and importing members, onboarding, and Membership, the officer table for changing member data (read-only until "Edit table", with bigs and littles, Kingsley's decision 2026-12-09). Alongside these: the public home page, the privacy notice and the bare Google Calendar connection (connect, see your own events, show or hide them, disconnect), so Google's review can be sent by December 10 |
| 2 | Requirements, events and calendar | Dec 9 to Dec 23 | Requirements and progress (set on the officer page Manage requirements, and shown to members on Requirements; Kingsley's decision 2026-12-09), events (edited per calendar, like sharing a Google calendar, with an "Edit all calendars" permission for the exec board and chairs editing their own only if a setting allows it, client decision 2026-12-17, and cancelling only before the start unless a setting allows later), sign-ups, check-in (opening and closing at times the organiser sets), attendance and closing (with chapter settings for who gets the "Close this event" task and an optional second approval, client decision 2026-12-17), a reminder chosen on each event's form (the same decision), extra credit for drivers, and for chairs when the chapter turns that setting on (2026-12-17), members volunteering as chairs, the Events page with its list, day, week and month views (3 days in place of week on phones; Events and the calendar are one page, client decision 2026-12-06), one public Google calendar per requirement, calendars that aren't a requirement's with who can see each one, and subscribed calendars from outside HQ shown read-only (both in Settings › Chapter › Calendars, Kingsley's decisions 2026-12-09; subscribed calendars wait on his answer about one read-only Google permission), adding signed-up events to members' own calendars (HQ adds them for members who connect Google Calendar, once Google's second review approves it; until then, and for everyone else, "Add to calendar"), sharing calendars, guests added by organisers and their answers from Google, and the rest of calendar reading: clash marks, event suggestions and the free-time heat map |
| 3 | Money, notifications and reports | Dec 18 to Dec 26 | Dues (with each payment recorded against one charge, client decision 2026-12-17, and the Treasurer changing one member's dues in place of waivers), the ledger and budgets (each with who can see it), announcements (managed on their own officer page; members don't post), notifications and reminders (with the weekly Sunday email of events, one weekly falling-behind summary, and a "You're behind" email a chapter-set number of days before term ends, client decisions 2026-12-17), the task list shown with requirements (tasks created only by officers and chairs, under Manage requirements), transitions between terms, email from the app (group emails written in the rich-text editor), the shared file list (with folders, personal stars, starring for everyone and the officer page Manage shared files), minutes as linked Google Docs, Reports, behind the "View reports" permission (exec board and admins to start), as the chapter's report card above the report builder (who's behind, the chapter's total service hours, the chapter's and each member's progress, and missing profile fields, with Copy emails and Copy phones for the members filtered), the report builder with charts (ready-made reports first), and the "Download CSV" permission, which replaces "Download member details". The December 9 changes are Kingsley's decisions from reviewing the design file |
| 4 | The rest, and ready to launch | Dec 26 to Dec 31 | The store (run with its own "Manage the store" permission, the Treasurer's by default, client decision 2026-12-17), leaderboards (listing everyone, sortable and filtered by PNM class, with grouping by PNM class to compare classes; requirements as tabs, and each task's board chosen in Filter, ranking everyone it's for by when they did it, with "Not yet" last, Kingsley's decision 2026-12-09), waiting lists (a freed spot goes straight to the next person, with "ask me first" as a chapter setting, client decision 2026-12-17), carpools, linked events (a set), suggested events (Kingsley's decision, 2026-12-09: "Suggest events" is granted by officers, nobody has it to start, and people who can edit calendars approve or decline suggestions in the Closing queue, a narrow exception to approvals being in the Later list), push notifications, uploading shared files straight to the chapter's Drive (client decision, 2026-12-08), the Stored files page for clearing R2 (client decision, 2026-12-08), the help page and tooltips, the form builder for tasks, including tasks done by upload (behind a switch until it's ready), the chapter blog behind its `blog` switch (moved from Spring, client decision 2026-12-21), private messages (epic #600, part of launch, client decision 2026-12-24; switched on once everything under "Before private messages are switched on" is true), and a full test import |
| Launch | Members invited | January 1, 2027 | Every Launch feature is built, and members start accepting invitations |
| Spring | During the semester | January to May 2027 | The "start a new term" screen, full-page screenshot tests (`docs/adr/0014-catching-bugs-early.md`), and fixes from real use |
| Later | After Spring | | Everything in the brief's Later list, starting with the React Native phone app |

## Milestone 1 in detail

The order inside the milestone, so that each step stands on the one before:

1. **Project skeleton:**
   - The project setup, by hand because there's no Next.js stack pack: test tools, the `agency.json` commands and CI (`docs/adr/0002-stack.md`).
   - Next.js with the database and Better Auth.
   - The one server-side permission check, the audit log and feature switches with their command (`docs/adr/0013-feature-switches.md`). The system admin's Feature switches page follows later in milestone 1.
   - The System page in the system admin's pages, starting with database hours and the last backup, and its alerts, with the database-hours alert (50% and 80%) on by default (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`).
   - The system admin login and the recovery command.
   - Error tracking and recordings of visits with PostHog on the live site, with details hidden, including the check that every kind of error arrives (`docs/adr/0015-recording-how-members-use-hq.md`), so officers' testing in December is recorded from the start.
   - The PWA shell (with its search, bell, settings button and collapsible sidebar, client decision 2026-12-06) and the bug report button.
2. **Google's app approval, worked on alongside steps 3 to 6 so it can be sent as soon as possible:**
   - The About page (`/about`, the home page address Google is given) and the privacy notice on `app.aposdsu.org`, both linked from the sign-in screen at `app.aposdsu.org`, then Google's branding check, sent by about December 5. This also covers sign in with Google, which needs no other review.
   - A first working version of calendar reading, live on the real web address behind its feature switch: connect a Google Calendar on Google's permission screen, see your own events in HQ (the Events page's List view), show or hide each of your calendars, and disconnect. The heat map moved to milestone 2 (client decision, 2026-12-04). The review should ask for every calendar permission HQ will need, including adding the events members sign up for, for the tech lead to confirm.
   - A short video of that flow, then Google's permission review, sent by about December 10. Google says the review can take up to 10 days.
3. **Chapter settings and the setup checklist,** with terms, account types (National ID, graduation class and the fields taken from APOonline are built-in profile fields) and the Menu group (which pages show, their order and the chapter's links; client decision, 2026-12-06).
4. **Groups, positions, roles and grants** (on one page, with "Assign Fall 2027" to fill next term's positions; no banner for positions not assigned, client decision 2026-12-29):
   - The position picker lists only people already in HQ, current members before alumni, with no inviting from it, and a position can be moved to another group without making it again, from the current term onward, with past terms keeping the old group (Kingsley's decisions, 2026-12-09).
   - Who leads each group, a position on the executive board, whose holder is part of the group; and Groups and positions as one page, with each position's holders in every term, names kept by term, and disabling (Kingsley's decision, 2026-12-29).
   - Last-admin protection.
   - "Assign roles", the permission that decides who gives or takes away any role, the admin role included; nobody gives a role to themselves, and every admin is told when someone is made one (client decision, 2026-12-31).
   - Position dates: next term's holders added early, position accounts, and permissions that end on the term's last day. Transitions themselves come with tasks in milestone 3.
   - The screen that shows where each permission comes from.
5. **Members:**
   - Profiles and profile fields with who can see them, decided by the chapter or chosen by each member (client decision, 2026-12-06).
   - The invitation list, the spreadsheet and APOonline imports, and records without an email (a member with no email can't sign in; an admin or exec member adds one on the profile or by importing HQ's own member export back, which updates members matched by their HQ ID, client decision 2026-12-17). The APOonline import fills the built-in fields taken from APOonline: nickname, maiden name, suffix, chapter ID number, and the two APOonline dates (client decision, 2026-12-10). The app keeps no APOonline ID, and an import holds its invitations until an officer sends them (client decision, 2026-12-31).
   - Invitation email from `notifications@app.aposdsu.org`, through the outbox and QStash, with bounces read back.
   - Onboarding.
   - Members changing their own sign-in email (after disconnecting Google sign-in), and officers changing it for them.
6. **Roster tools:**
   - The officer table in Membership, called Members and invitations until 2026-12-09 (choose columns, filter and sort by any column, edit in place and in bulk; it replaces the roster check page), changing a member's status (a permission). Membership is for changing member data only: read-only until "Edit table", current members before alumni, bigs and littles as type-ahead columns (a picked big is official to start and can be marked Unofficial), email bounces as a column, and no progress or missing-fields columns, which move to Reports in milestone 3 (Kingsley's decisions, 2026-12-09).
   - The Members directory, with a tab for every account type the chapter defines and one for officers, never one for admins, and on desktop a picked person's profile basics beside the list, without their family (Kingsley's decisions, 2026-12-09).
   - The family tree: families, each holding several lines, drawn as a tree members drag, zoom and expand to the whole window, with a list view too. Several bigs per member, official or unofficial, and the "Edit the family tree" and "Manage families" permissions (client decision, 2026-12-08). The two Membership settings that hide Families, and separately Lines with every mention of bigs and littles, from Potential New Members, both hidden to start and changed by people with "Manage families" (Kingsley's decision, 2026-12-09).
   - The member timeline.
   - Removing and deleting members.

**Done when:** Kingsley goes through the setup checklist with the chapter's real groups, positions and account types, imports the APOonline export, and a test member accepts an invitation and finishes onboarding. Google's branding check is done and its permission review for calendar reading has been sent.

## Milestones 2 to 4

Broken into tickets right after milestone 1, so any ticket with nothing blocking it can start early. Their contents are the brief's sections 4 to 9. Proposals and "with approval" grants moved to Later on 2026-12-04, so they're in no milestone. Most of their tickets wait on milestone 1's project skeleton and permission check, so in practice they get going once those are merged.

Added to milestone 3 on 2026-12-22, to finish the report card the brief promises (section 9):

- #772: the chapter's total and progress on each requirement, with the term's members summed up, on Reports › Overview.
- #773: which profile fields each member is missing, on Reports › Profiles.

Decided on 2026-12-23, each in the milestone its area belongs to:

- Milestone 1: whether a member's profile keeps a position they were taken off while the term ran is a chapter setting that starts on, and officers who manage the roster can correct a member's PNM class.
- Milestone 2: each term has the day its requirements start, chosen by someone who can change term dates. With no day chosen, requirements don't start at all, and nobody is behind or reminded. For a percentage target only events from that day on count; hours and counts earned earlier still count. Terms that had begun keep their first day.
- Milestone 2: a new event saves itself as a draft, and Events has a Drafts button beside New event that opens a drawer of the person's own drafts, to continue or discard (client decision, 2026-12-31). Drafts are private to their maker and appear nowhere members see events. Discarding a draft deletes its pictures and files; the daily clean-up leaves a draft and what's in it alone.
- Milestone 3: before an announcement is posted or scheduled, the officer sees it as members will, with who it goes to, how they're notified and when, and confirms. People added to a posted announcement are the only ones notified, once, and the form says how many before it saves.

### Before private messages are switched on

Private messages are part of the January 1 launch (client decision, 2026-12-24). The `messages` switch goes on for members only when all of this is true:

- Every ticket of epic #600 is closed but #618, which turns the switch on. On 2026-12-24 the open ones were #611, #612, #614, #615, #616, #617, #656, #657, #658, #660, #789, #794 and #795.
- The messages service is online (#616).
- The load test has passed on Cloudflare (#789).
- One chat has been restored for real (#794).
- The rehearsal of a busy week has passed (#618).
- Messages have been tried on a real iPhone and a real Android phone (#618).
- The privacy notice covering messages is live (#617).

Until then the switch stays off for members, on January 1 too, and the rest of launch goes ahead.

## Risks

| Risk | What we do about it |
|---|---|
| Everything by January 1 is about four weeks of work for a Large app, and the client chose to keep one date (question 7) | Work on every milestone as soon as its tickets are unblocked, with milestone 1 first. Switch each feature on for testers the moment it's ready, and keep anything unfinished switched off for members |
| With one date, the features built last get the least testing before members arrive | Bugs are caught on every pull request rather than in a test phase at the end: regression tests, review and QA each time (`docs/adr/0014-catching-bugs-early.md`). A feature is switched on for everyone only after it passes, and bugs in switched-on features are fixed before new work |
| Google limits on the Nonprofits edition aren't published | Test sending and invitations in milestone 1. Send in batches with retries |
| Google's review of calendar reading takes up to two weeks, and could ask for changes | Build a first working version alongside milestone 1 and send the review by about December 10, which leaves about a week of slack if Google asks for changes. The feature is built behind a switch and turned on only once Google approves, so a late approval delays that one feature and nothing else |
| Working ahead on later milestones means rework if milestone 1 changes something they rely on, or slows milestone 1 down | The rules under "Working ahead never puts launch at risk" above: later tickets stack on the work they rely on and land after it, milestone 1 never stacks on later work, never build screens before the design is chosen, and stop entirely if milestone 1 falls behind |
| Milestone 2 is the heaviest milestone, after calendar sharing and guests were added | Build the Google calendar link first, since sharing, guests and invitations all sit on it. Anything not working by December 23 carries into milestone 4 behind a switch |
| Private messages are part of launch, with much of their epic still open a week before, and the last steps need Cloudflare set up and a real iPhone and Android phone | They're launch work: their tickets are picked up with the rest, built side by side against one contract, and Kingsley's setup steps are asked for together. The switch goes on only once the list under "Before private messages are switched on" is true, so anything unfinished delays messages and nothing else |
| One small service might not carry the whole chapter's messages | A load test runs as soon as the service can send, list and catch up, and before it's put online. The screens and HQ's side don't wait for it. If it fails, the second design in `docs/adr/0001-private-messages-on-durable-objects.md` changes only the inside of that service |
| SDSU may block Google sign-in for school accounts | Test one SDSU sign-in in milestone 1. Email and password always works |
| Neon's free plan only restores the last 6 hours | Nightly backup to private storage, kept for 30 days |
| Neon's free plan allows about 13 awake hours a day on average. If members use HQ from morning to midnight, the month's compute-hours could run out, and then all of HQ stops until the next month | The rules in `docs/adr/0004-keeping-the-database-inside-its-free-hours.md`: smallest size, a separate Neon project for development and previews, no polling, public pages that don't use the database, background jobs in fixed slots, and an alert at 50% of the month's hours. Usage is measured from officer testing in December. If it's still too close, HQ emails the client, who switches to Neon's paid plan for the rest of the month, approved in advance (question 20): billed only for hours after the switch, about $2 for the last 5 days of a month, and back to free on the 1st |
| Google revokes HQ's own sign-in to its Google accounts, for example after a password change | Email and calendar changes wait in the outbox, every admin page says so, the System page tells the system admin which command gives new access, and an error alert goes to the channel the client picked (`docs/adr/0023-hqs-google-accounts-in-its-environment.md`) |
| Kingsley graduates or steps back | Every outside service except Vercel is on `services@app.aposdsu.org` from the start, a position account that changes hands through the transition task. Vercel moves to it at handover, or it joins Kingsley's Pro team. The steps are in `docs/accounts.md` |
| Vercel Hobby allows one person per account | Only the client manages Vercel until a chapter account or Pro ($20 a month per seat, with the client's approval) is needed |
| Cloudflare R2 has no spending cap, so a bug or abuse could run up a bill | Upload size and type limits, uploads only by signed-in members, a $1 budget alert by email, and a monthly usage check. HQ's expected use is well under the free tier |
