# headquarters: brief

**Size:** Large · **Client:** @kingsleyramos · **Target date:** January 1, 2027

**Status:** written by the PM with the client, then reviewed by the tech lead on 2026-12-02. The review's decisions are in `docs/adr/` (records 0002 to 0012) and in the change log below. Its questions for the client are in the Decisions needed issue, and the brief changes again once they're answered.

## Client

A student organization: the Alpha Phi Omega chapter at San Diego State University (`aposdsu`). Kingsley Ramos is the chapter's advisor and the product owner. Kingsley makes every product decision and is the only person who merges. After launch, Kingsley or students in the `aposdsu` GitHub organization maintain it. Most of the building is done by AI agents. There are no outside approval processes. SDSU's IT department may need to trust our Google sign-in (see Assumptions).

## Constraints

| Item | Kind | Why |
|---|---|---|
| Next.js with TypeScript | Requirement | Client's choice. The repo already runs it |
| shadcn/ui components, Tailwind, our own plain styling in the spirit of GitHub | Requirement | Client's choice |
| Vercel, free Hobby plan, on Kingsley's own account for launch | Requirement | Free. HQ is its own project there, so it can move to a chapter account later without touching Kingsley's account, or stay on his Pro team if it outgrows Hobby, with the chapter's services account as a free Viewer. See `docs/accounts.md` |
| Neon Postgres, free plan, set up directly with Neon rather than through Vercel's marketplace | Preference, confirmed | Free plan fits. Created directly so the database can move when the Vercel account changes |
| Cloudflare R2 for files, in private buckets shared through links that expire | Preference, confirmed | 10 GB free and downloads always free, against Vercel Blob's 1 GB. Over the free tier it's billed at cents rather than stopping for up to 30 days. Chosen over Vercel Blob on 2026-12-02; the comparison is in `docs/services.md`. Talking to R2 needs one S3 client package, approved with this choice |
| Better Auth for sign-in | Requirement | Free and open source. We install its security updates ourselves |
| Gmail API and Google Calendar API through the chapter's Google Workspace (Nonprofits edition) | Requirement | The chapter already has Workspace, and extra accounts cost nothing |
| HQ lives at `hq.aposdsu.org` for now | Preference; the name and subdomain aren't final (2026-12-04) | A subdomain, so `aposdsu.org` stays the chapter's marketing site. A custom domain is free on Vercel Hobby. The address and the app's name are settings, never in the code, so changing them later (or another chapter using its own) is a settings change plus Google's branding check again. The steps are in `docs/accounts.md` |
| Google accounts on `hq.aposdsu.org`, split by job: `notifications@hq.aposdsu.org` sends all app email under the app's name, `calendar@hq.aposdsu.org` owns the calendars and sends invitations, and `files@hq.aposdsu.org` uploads shared files to the chapter's shared drive (client decision, 2026-12-08). A third, `services@`, is created when HQ's outside services move to the chapter (`docs/accounts.md`) | Decided in the tech lead's review | One sending account has room for more than twice HQ's busiest expected day (Gmail allows 2,000 messages a day per account), so volume doesn't need more accounts yet; a second sending account is added only if it does. Replies go to the officer who sent a group email, or to the chapter's contact address (a setting). `hq.aposdsu.org` is added to Google Workspace as a secondary domain with its own email records, which keeps HQ's mail apart from people's own `@aposdsu.org` mail. Gmail ties HQ to Google Workspace, but its calendars and shared files already need Workspace. See `docs/adr/0007-app-email-through-gmail.md` |
| Two Google Cloud projects in the chapter's Workspace, created with Kingsley's `@aposdsu.org` account (the chapter's services account is added as an owner when services move): an internal one for HQ's own accounts and the file picker, and an external one for member sign-in and calendar reading | Decided in the tech lead's review | Google sets internal or external once per project. Internal apps aren't reviewed, so HQ can read its own bounces; the external one goes through Google's review. HQ signs in as its own accounts through an admin, not with domain-wide delegation, which could reach every account in the chapter's Workspace. See `docs/adr/0006-how-hq-signs-in-to-google.md` |
| Upstash QStash for timed and background jobs, with an outbox in the database | Preference, confirmed in the tech lead's review | It holds each job until its time, retries it, and calls HQ only when work is due, so the database can sleep. Kept for launch over Vercel's schedules and workflows, Inngest and Cloudflare. If private messages are built, the tech lead looks again at moving jobs to Cloudflare Workflows. See `docs/adr/0005-background-jobs.md` |
| PostHog, free plan, for error tracking (replaces Sentry) | Changed in the tech lead's review on 2026-12-03 | Vercel's free plan keeps logs for only 1 hour. Sentry was the client's preference, but its free plan allows one login, and HQ is maintained by students after handover; its Team plan is $29 a month. PostHog allows 100,000 errors a month with unlimited logins, and links each error to its recording. See `docs/adr/0015-recording-how-members-use-hq.md` |
| PostHog, free plan, for click tracking, recordings of visits and heat maps | Client's choice on 2026-12-03 (question 21) | Shows the bugs and confusing screens nobody reports. Free for 5,000 recordings and 1,000,000 events a month, and it never charges without a card. Details hidden in every recording. See `docs/adr/0015-recording-how-members-use-hq.md` |
| GitHub: public repo, Issues, a Projects board, Actions | Requirement | Already set up. Open source from day one, MIT license |
| Playwright for end-to-end tests, Vitest for unit tests | Preference, confirmed | The standard pair for this stack |
| Web app first, installable on phones (PWA). A React Native (Expo) app later | Requirement, adjusted in the tech lead's review | Every feature is built so a phone app can use it later: its logic lives in one server layer, and the phone app's API is added on top of that layer when the app is built. Better Auth supports phone apps. See `docs/adr/0011-ready-for-a-phone-app-without-building-its-api-now.md` |
| Nothing specific to this chapter written into the code | Requirement | Other chapters should be able to run it. Names, colors and logo live in settings. HQ's words are APO SDSU's own (family, line, big, little, Potential New Member, PNM class) and aren't renamed in settings (client decisions, 2026-12-04 and 2026-12-06). Each chapter runs its own copy of HQ (`docs/adr/0003-one-copy-of-hq-per-chapter.md`) |
| Running cost of $0 a month apart from the domain | Requirement | Any paid plan needs the client's approval first. One is approved in advance (question 20): if the database is on pace to run out of Neon's free hours, HQ emails the client, who moves it to Neon's paid plan for the rest of that month (it needs the account owner and a card), billed only for hours used after the switch (about $2 for the last 5 days of a month, at most about $10 to $13 for a whole one), and back to free at the start of the next month |

## Scale and resources

- **Stage:** production use by the whole chapter from launch.
- **Users:** about 70 current members, at most about 150 active, and about 600 people on record including alumni.
- **Lifespan:** years. It's maintained by students and handed over as they graduate.
- **Deadline:** every Launch feature built by **January 1, 2027**, all on one date (the client's choice on 2026-12-03). Every feature is built behind its own feature switch, so features are worked on side by side and unfinished work never holds back finished work. As soon as a feature is ready to test, it's switched on for the testers (officers the client names) and they try it straight away. It's switched on for everyone once it has passed. A feature that isn't ready by January 1 stays off for members until it is. Officers test each part as soon as it works, so they can begin planning and entering data. Members are invited from January 1, and spring classes start January 21.
- **Budget:** $0 a month.
- **Client's time:** checks progress a few times a week.

## Quality targets

- Works well on phones first, and installs to the home screen.
- Current Chrome, Safari, Firefox and Edge.
- WCAG 2.2 AA accessibility.
- Light and dark mode, following the device's setting.
- English only. Dates and times follow the chapter's timezone setting (Pacific for this chapter).
- No uptime promise beyond what Vercel provides.
- Bugs and UI problems are found before members find them. Every change gets acceptance tests written before it, tests written while it's built, an independent code review, QA with screenshots, and a rerun of every earlier test (regression tests). See `docs/adr/0014-catching-bugs-early.md`.

## Change log and parking list

- 2026-12-02: Help that opens beside each page, in a side drawer, is parked for later. Launch has one help page plus tooltips throughout.
- 2026-12-02: The React Native phone app is parked for later. The web app is built so it's ready for one.
- 2026-12-02: The list of document links became a shared file list: files the whole chapter can see, added from the chapter's own `aposdsu.org` Google Drive (never a personal Drive) by people with permission, with who added them, last updated, and a daily check for files that are no longer available. No folders for now.
- 2026-12-02: Added to Launch: tasks, the admin work members have to get done (pay dues, fill out a form, submit a transcript), shown next to their requirements. Reminders about tasks are notifications.
- 2026-12-02: The form builder moved from Spring to Launch, behind a feature switch.
- 2026-12-02: Added to Launch: every requirement's calendar is a real Google calendar, and calendars and events can be shared by email or by link, the way Google Calendar does it. People outside the app can join events, and their answers show in HQ. Everything starts members-only. This moves "Inviting non-members to an event through Google Calendar" out of Later.
- 2026-12-02: Added to Launch: members connect their personal Google Calendar (read-only) to see clashes and get event suggestions, and officers get a free-time heat map when creating events. Google must review the app first, so the public home page and privacy notice move to milestone 1.
- 2026-12-02: Private messages moved from Later to Spring, behind a feature switch, on Cloudflare Durable Objects. They are a stretch goal for milestone 4: if the launch work is on schedule, they are built in late December and stay switched off at launch. Otherwise they are built in Spring.
- 2026-12-02: Onboarding asks for pronouns as well as a preferred first name, both optional. HQ shows the preferred first name everywhere in place of the first name, and pronouns next to the name on profiles and the roster.
- 2026-12-02: Files move from Vercel Blob to Cloudflare R2: 10 GB free instead of 1 GB, downloads always free, and billed at cents over the free tier instead of stopping for up to 30 days. It adds a Cloudflare account and one S3 client package, both approved with this choice. The tech lead reviews it with the rest of the stack.
- 2026-12-02: HQ lives at `hq.aposdsu.org`, and app email no longer comes from `app@aposdsu.org`, which felt too generic. The client leans towards both of HQ's Google accounts (sending and calendar) living on `hq.aposdsu.org`; the tech lead confirms it and picks their names.
- 2026-12-02: The client is open to more Google accounts for HQ if the tech lead recommends them. Two remains the starting point. The two accounts are split by job, not by volume: the calendar account sends only invitations, so any extra account would be for sending.
- 2026-12-02: Tech lead review. HQ gets two Google accounts of its own, on a new address, `hq.aposdsu.org`, added to the chapter's Google Workspace. `notifications@hq.aposdsu.org` sends every email HQ sends (invitations to join, reminders, notifications, group emails). `calendar@hq.aposdsu.org` owns the chapter's Google calendars and sends the calendar invitations. HQ signs in as these accounts through a Google Cloud project marked internal to the chapter. Member sign-in with Google, and reading members' own calendars, use a second Google Cloud project, which Google reviews.
- 2026-12-02: Tech lead review. Three things the brief said only certain people could do are now permissions an admin can give or take away on HQ's permissions screens. They start with the same people: deleting an account and setting requirements (the exec board), and creating events (the exec board and the "Event organiser" role).
- 2026-12-02: Tech lead review. Two-step sign-in (a code from an authenticator app such as Google Authenticator, asked for after the password or Google sign-in) is required for admins and the system admin login, because they can change everyone's access. The "Report a bug" button files GitHub issues through a GitHub App owned by the `aposdsu` GitHub organization instead of one person's access token, so it keeps working when that person graduates. (Changed on 2026-12-03: two-step sign-in is required only for the system admin; see below.)
- 2026-12-02: Tech lead review. The phone app (Later) will talk to HQ through API endpoints added to this same Next.js app when the phone app is built. The web pages use Next.js server functions that only the web app can call, so they aren't a phone app's API. Until then, every feature's logic sits in one shared server layer, so the endpoints will be thin wrappers and nothing gets rewritten.
- 2026-12-02: Tech lead review. Adding a shared file: officers no longer link their `@aposdsu.org` Google account to HQ once on their account page, where HQ would have kept it. Instead, Google's file picker asks them to sign in when they add a file (Google remembers them after the first time), and HQ uses that only to read the file's name, link and last-updated date, then discards it. The daily check that each file still opens works the way an anonymous visitor opens a link, so it keeps working after the officer who added the file leaves.
- 2026-12-02: Tech lead review. When a member signs up for an event, HQ adds them to the Google Calendar event, so Google emails them an invitation and the event appears in their own calendar. Members who also subscribe to a whole chapter calendar in Google would see their signed-up events twice, so each member has a "Send me Google Calendar invitations" switch on their notification settings page, on by default. HQ asks Google for guests' answers at set moments (when an event is opened in HQ, before sign-ups lock, before closing, and every morning) instead of having Google ping HQ for every answer, which would wake the database at all hours.
- 2026-12-03: Client decision (Decisions needed, question 7): one date. Every Launch feature is still due January 1, and nothing moves to January 21. Every feature gets its own switch, is switched on for testers as soon as it's ready to test, and for everyone once it passes. Finding bugs and UI problems early is a priority, through tests while building, code review, QA and regression tests (`docs/adr/0013-feature-switches.md`, `docs/adr/0014-catching-bugs-early.md`).
- 2026-12-03: Client decision (Decisions needed, question 21): HQ uses PostHog's free plan for click tracking, recordings of visits and heat maps, with every name, number and anything typed hidden. Only real members on the live site are recorded. Members can turn recording off in their settings, the privacy notice says so, and bug reports link to the visit's recording. It starts without a card (`docs/adr/0015-recording-how-members-use-hq.md`).
- 2026-12-03: Tech lead review. Error tracking moves from Sentry to PostHog. Sentry's free plan allows one login, which doesn't work once students maintain HQ, and its paid plan is $29 a month. PostHog allows 100,000 errors a month with unlimited logins and links each error to the recording of that visit. Sentry has stronger error tools, so before officers start testing, every kind of error is checked to reach PostHog; if one can't, Sentry's free plan comes back for server errors (`docs/adr/0015-recording-how-members-use-hq.md`).
- 2026-12-03: Client approval: once PostHog is set up, agents connect to PostHog's MCP server in read-only mode, so engineers can read a bug's error and recording without changing anything in PostHog (`docs/adr/0015-recording-how-members-use-hq.md`, `docs/skills.md`).
- 2026-12-03: Client decisions (Decisions needed, questions 8 to 20):
  - Behind (8 and 9): "on pace" for hour and count targets. Percentage targets are shown over the whole term by default, with "so far" as a chapter setting; a member is behind when they need more than half of the remaining meetings. Closers can mark a member excused.
  - Guests (10 and 19): guests never use HQ. Every calendar is public, and an event's public Google link is how people outside the chapter see it. Organisers add guests in HQ by email (Google invites them, and they answer or cancel in Google) or by name only, and guests count toward the attendance limit. HQ's guest form and "ask to join" are dropped. For members, HQ is the source of truth: a "No" in Google never changes a sign-up.
  - Online check-in (11): the changing code without the location check.
  - Tasks (12, and the client's addition): a task can be due after its term ends. Each task sets when uploads are deleted: after the responsible exec member approves (the default) or when the task closes.
  - Money (13 and 14): budgets belong to a group or a position. Dues waivers are a Treasurer permission.
  - Minutes (15): a linked Google Doc.
  - Form builder (16): milestone 4, tied to tasks and requirements rather than a general Google Forms replacement: common questions, file upload, sections and branching, and approval by the responsible exec member. No public forms. Tasks done by upload now come with the form builder.
  - Reports (17): a report builder with charts at launch, with ready-made reports shipped first.
  - Calendar feed (18): parked. Members get Google invitations only.
  - Neon (20): the paid plan is approved as a fallback, billed only after the switch.
- 2026-12-03: Client addition: a System page for admins showing database hours, email, jobs and storage against their free limits, the Google connection, and the last backup. HQ also emails the client and admins at 50% and 80% of the month's database hours, so the client can switch Neon to its paid plan in time.
- 2026-12-03: Client decision: "to-dos" are called "tasks" everywhere: in HQ's screens, the docs and the glossary.
- 2026-12-03: Client design: transitions between terms. A position can have its own chapter Google account (such as `leadership@aposdsu.org`). Adding next term's holders creates a transition task: the incoming holders first change the position account's backup phone, backup email, two-step verification and password, then an outgoing and an incoming holder tick it off. At that moment the outgoing holders lose the position's permissions and the incoming holders get them, even before their term starts. Without a transition, permissions end on the term's last day. Only holders of a position with its own chapter account can add shared files, signed in to that account.
- 2026-12-03: Client decisions: two-step sign-in is required only for the system admin login; for admins and for every member it's a system admin setting (off or required, and which kinds: authenticator app, email code or both). The admin role is given by name to any person with an HQ account (officer or not, current member or alum) and isn't tied to a position or a term, so transitions never remove it. Events on the public Google calendars show their titles and details; nothing is hidden.
- 2026-12-03: Client decision: every upload is made small on the member's phone before it reaches storage, the way social networks do it. Images are resized and re-saved at two levels: photos compressed more (quality 80), and graphics such as flyers and announcement images compressed lightly and kept larger so text stays crisp (quality 92). A 20 MB profile photo becomes about 60 KB, and re-saving removes hidden GPS locations; PDFs and documents are kept as they are, capped at 10 MB. Added to Launch: an optional profile photo for each member, shown on the roster and their profile.
- 2026-12-03: Client decision: the upload compression values (quality and longest side for photos and graphics, and the size caps) are system admin settings, starting from the defaults in `docs/adr/0002-stack.md`.
- 2026-12-03: Client decision: component screenshot tests from the start, on a test-only page of each component in each state. Full-page screenshot tests come after launch, built with fixed test data, a pinned clock and masks over anything that still changes, so changing content never makes them fail (`docs/adr/0014-catching-bugs-early.md`).
- 2026-12-03: Client decision: a third HQ account, `services@hq.aposdsu.org`, owns every outside service (Vercel, Neon, Cloudflare, Upstash, PostHog) from day one, instead of the client's personal accounts. It's the position account of whoever maintains HQ, so it hands over at transitions. HQ's code never signs in as it.
- 2026-12-03: Client decision: the daily shared-file check has no backup for now. If the December test shows Google won't answer it anonymously, the check is switched off until the chapter creates a new account used only for it.
- 2026-12-03: Client decision: the System page is part of the system admin's pages, and its alerts are system admin settings. Database-hour alerts start on; email, job and storage alerts start off, since those counts are on the page. HQ no longer counts emails to hold any back. The two student admins are added when they're ready.
- 2026-12-03: Client decision: `hq.aposdsu.org` opens straight to a simple sign-in screen with no explanation, because members already know what HQ is. The sign-in screen links to an About page (`/about`) and the privacy notice. The About page says what HQ is, who it's for, why it asks for Google access and how to get help, and it's the home page address Google's branding check is given.
- 2026-12-03: Client decision: a signed-in member's home page is at `hq.aposdsu.org` itself (`/`), not at a separate `/home` address. Next.js picks which page `/` shows from the session cookie alone: the home page for a signed-in member, otherwise the sign-in screen, which stays static and never wakes the database.
- 2026-12-03: Client correction: there is no tech lead person; every agency role is an AI agent. Alerts the plan sent to "the tech lead" (an overdue backup, a broken Google connection, new errors, Cloudflare usage for private messages) go to the system admin and the client, or to the alert channel the client picks. Only the client and the admins he chooses have PostHog logins and change its settings; agents read PostHog through its read-only MCP server. The live error check is done by the client signed in as the system admin, with an agent confirming each error arrived.
- 2026-12-04: Client decisions on the calendar, made while designing it: (1) the calendar has month, week, day and list views, switchable, like Google and Apple Calendar; (2) members see every calendar they can see and show or hide each one, nobody follows or unfollows a calendar, and a calendar doesn't have to belong to a requirement (a meetings calendar, for example); (3) signing up is the only way onto a member's calendar, with no separate "Add to my calendar"; (4) in place of automatic Google Calendar invitations, members who connect Google Calendar get "Add events I sign up for to Google Calendar", on by default once they connect, pick which of their calendars it adds to, and can add this term's signed-up events when they connect; (5) Google's review stays on time: milestone 1 builds only the bare connection (connect, see your own events, show or hide them, disconnect), and the calendar views, the free-time heat map, clash marks and suggestions are milestone 2. Tech lead's follow-up, the same day (decision records 0006 and 0008 in #164): adding events uses Google's `calendar.events.owned` permission, and other calendars are made by people with a new "Manage calendars" permission (admins by default). Questions 31 and 32 were answered the same day (next line).
- 2026-12-04: Client decisions: (1) HQ sends no Google Calendar invitations to members. A member who hasn't connected Google Calendar gets an "Add to calendar" button after signing up, to add the event to their own calendar themselves (Google Calendar, or a file for Apple, Outlook or another app), and the "Send me Google Calendar invitations" switch is dropped (question 32). Guests that organisers add by email still get Google's invitation (question 19). (2) An event that's in both HQ and a member's own Google Calendar shows once in HQ, as the HQ event, marked as signed up and as already in their Google Calendar. (3) Google reviews putting events into members' Google Calendars in a second review, after calendar reading's, sent once adding works in milestone 2 (question 31). Until Google approves, adding stays switched off and every member uses "Add to calendar". Recorded in decision records 0006 and 0008 (#164). (4) Every requirement and calendar has one of eight colors, as in Google Calendar: a requirement's calendar and its credit labels share the requirement's color, and credit labels become filled pills in it. A requirement's color is set with the requirement; other calendars' colors, and making them, need "Manage calendars", which now goes to the exec board by default instead of admins.
- 2026-12-04: Client decision: for launch, HQ's outside services are on Kingsley's own accounts and card, kept separate inside each service, and move to a chapter services account once the app's name and subdomain are final, which they aren't yet. This replaces signing everything up with `services@` from day one. The plan for moving, and for changing the name and address, is in `docs/accounts.md`.
- 2026-12-04: Client decision: proposals, "with approval" grants and the Approvals page move to the Later list. Someone who needs a permission asks the President outside HQ, and whoever can change that position's permissions does it. Form submissions are still approved by the responsible exec member.
- 2026-12-04: Client decision: no dues waivers in HQ. A member asks outside HQ (a form), and the Treasurer lowers that member's dues, with a note only money officers see. No approval step and nothing pending. Lowering the dues to what's already paid ticks off the dues task.
- 2026-12-04: Client decision: chapters no longer rename HQ's words. HQ uses APO SDSU's own words everywhere (family, line, big, little, pledge class), so the "chapter's own words" setting is dropped.
- 2026-12-04: Client approval: Recharts, the chart package shadcn/ui's charts use, for the report builder's charts, styled to match `DESIGN.md`.
- 2026-12-04: Client decision: two-step sign-in for admins and for everyone is a system admin setting with three values: Off, Optional (each member can turn it on for themselves) or Required. Admins never get less than everyone. It's still always required for the system admin login.
- 2026-12-04: Client decision: members can change their own sign-in email, after disconnecting Google sign-in if it's connected. The sign-in email is also the contact email, a connected Google account must use the same address, and an officer can change it for a member.
- 2026-12-04: Client decision: the organiser sets when check-in opens (30 minutes before the start, the default, or at the start) and closes (halfway through the event by default, or a time from the start to the end). It's always open for at least 30 minutes. Organisers can check someone in by hand even when it's closed. "How near counts" is 100 m, 250 m (the default) or 500 m.
- 2026-12-04: Client decision: leaderboards list everyone, members with no credit included.
- 2026-12-04: Client decision: a new notification kind, "An event you signed up for is deleted", for members who were signed up. It always shows in HQ; email and push are the member's choice.
- 2026-12-04: Client decision: every notification always shows in HQ, and members choose push and email for each kind. None is locked on.
- 2026-12-04: Client decision: each budget has a "Who can see this" setting: the committee's chair, the executive board, named people, a group, or a mix. The Treasurer and the President always see every budget, and change it at any time.
- 2026-12-04: Client correction: a family holds several lines. A line is a big, their littles, those littles' littles, and so on, named after its first member ("Ben Carter's line"). Pledge class and new member class are the same thing.
- 2026-12-06: Client decision, from reviewing the design file: Events and the calendar are one page. The Events tab shows every chapter event as a list (Upcoming, Signed up, Past) or on a calendar (day, week and month; on phones, 3 days in place of week, since seven days don't fit a phone). There's no separate Calendar tab or page any more, which frees a tab on phones for Tasks.
- 2026-12-06: Client decision: each member arranges their own home page. "Customize" on the home page lets them reorder the blocks and hide the ones they don't want, saved to their account. The starting order puts Announcements second, after My progress and before What I owe. This replaces the chapter reordering the blocks for everyone.
- 2026-12-06: Client decision: the chapter controls its menu. In Chapter settings, "Menu" shows or hides each page for everyone (for a part of HQ the chapter doesn't use) and sets their order, along with the chapter's own links. On phones, the first three pages after Home become the tabs at the bottom. It's a permission, "Change the menu", given to admins by default. The Admin pages can't be hidden, so the way back to the settings never disappears. Hiding a page doesn't switch the feature off; its pages still open from links and notifications.
- 2026-12-06: Client decision: who can see each profile field. For each field the chapter chooses who sees it (every member, some account types, groups or positions, officers, or only the member and roster officers) and whether the chapter decides that for everyone or each member chooses for their own answer. Phone and email can be set to show to every member, so HQ works as the chapter's directory. Officers who manage the roster always see every field.
- 2026-12-06: Client decision: the account type is "Potential New Member" (PNMs for more than one), not "Pledge", and the members who joined in the same term are a "PNM class", in place of "pledge class" and "new member class".
- 2026-12-06: Client decision: the family tree is drawn as a tree, bigs above their littles joined by lines, which members drag and zoom on any screen. The earlier one-member-at-a-time browsing stays as a List view.
- 2026-12-06: Client decision: the bell opens the notifications page directly, with no dropdown. Its number counts what's new since the member last opened the page. A notification stays unread until it's opened, and a notification that needs a decision (a held spot) has its buttons right in the list, as on LinkedIn.
- 2026-12-06: Client decision, from comparing APOonline with HQ: added to Launch, six features APOonline has. (1) An event can give extra credit to its organiser and chairs, and to members who drive in a carpool, on top of its other credit. (2) An event can let any member volunteer to be an event chair. (3) A weekly email each Sunday evening listing the coming week's events a member can sign up for, which they can turn off. (4) Leaderboards can compare PNM classes with each other, as well as list the members in one. (5) One page to assign every position for a term at once, inviting anyone who isn't in HQ yet, and a warning to admins about positions with nobody in them. (6) National ID (APO's member number) and graduation class are built-in profile fields. The other APOonline features stay in "Not in this version" and the Later list.
- 2026-12-06: Client decision: HQ gets a search, in the sidebar's top row on desktop and the app bar on phones. One box finds members (by name, preferred name or email), groups and positions, events, and HQ's own pages, showing only what that person may see. Pressing / or Ctrl+K opens it. Next to it: the bell, a settings button that opens the member's own settings, and on desktop a button that shrinks the sidebar to icons. This replaces "no global search".
- 2026-12-08: Client decisions, from reviewing the design file: (1) The event form follows Google Calendar's: an "All day" option, a "Find a time" tab that holds the free-time heat map (no longer shown by default), where the officer picks a time by dragging across it. (2) One "Location" field replaces in person or online: it suggests addresses as the officer types and recognises a pasted meeting link (Zoom, Google Meet, Teams, Discord or another link). An event can have several locations, each with an optional note, so an event can be in person and online at once, or have several drop-off points. (3) The description is rich text, with formatting, images and tables, and the event's files sit right under it. (4) One date of a repeating event can be changed on its own (its requirements, who can see it, its credit or anything else); saving a change to a repeating event asks whether it applies to this event, this and following events, or all of them. (5) Editing an event uses the same form, filled in.
- 2026-12-08: Client decisions: leaderboards are a table members sort by any column and filter by PNM class, and comparing PNM classes is a grouping option there. The roster has a card view with larger photos. The family tree fills the screen and can expand to fill the whole window; a member can have more than one big, from the same family or another, each marked official (a solid line, and the member appears in that family's tree) or unofficial (a dotted line). Editing the tree and creating families are permissions ("Edit the family tree", "Manage families"), given to the exec board by default.
- 2026-12-08: Client decisions: the menu has a top group (Home, Events, Tasks and requirements, What I owe) and a Chapter group (Members, Leaderboards, Shared files, Announcements, Store); Members and invitations and Groups and positions move from Admin to Officer. The Tasks page becomes "Tasks and requirements", listing every requirement and task. The home page's progress block lists every requirement, shows the credit a member is already signed up for next to what they've earned, and can be sorted. Opening the notifications page marks what it shows as read, and announcements there are marked by priority (urgent, important or standard).
- 2026-12-08: Client decisions: feature switches are for developers only, with no screen in HQ. The word "stage" goes. A member's **status** (their membership in APO: Potential New Member, Active, Associate, Alumni) shows under their name, and their **account type** is HQ's record of it, which follows the status: screens about a member say "status", screens that set HQ up say "account type". Changing a member's status is a permission ("Change a member's status", exec board by default), and the order "Graduate members" follows is the "graduation order". On a member's own profile, a field only some people can see says who; other members don't see that line. Hours are typed in one field ("1:30", "1h 30m", "1.5"), where a plain number means hours.
- 2026-12-08: Client decisions: the Roster page is renamed Members. On desktop, clicking a member shows only their photo, name and pronouns in the summary column, with a button to their full profile; nothing opens in a drawer, and tablets and phones open the profile directly. Every paginated table offers "All" in rows per page.
- 2026-12-08: Client decisions: the Members page is a directory for everyone, filtering only by PNM class, position and family. Progress, missing fields and email bounce filters, saved filters and copying contacts are for officers, in one officer table in Members and invitations, which also lets them choose columns, filter and sort by any column, and edit many members at once. Roster check merges into it.
- 2026-12-08: Client decision: officers can upload a file to the shared file list straight from HQ, for launch. HQ puts it in a folder in the chapter's shared drive using its own Google account, `files@hq.aposdsu.org`, with "anyone with the link" sharing, so officers no longer have to put it in Drive first. Anyone with "manage shared files" can upload; picking a file already in Drive still needs a position account. Uploading a new version keeps the same link. When a picked file isn't shared by link, HQ offers to turn link sharing on. Event files, task uploads and photos stay in Cloudflare R2.
- 2026-12-08: Client decisions: event files, task uploads and photos stay in Cloudflare R2 (it's nearly free at HQ's size), and if it ever fills up, officers delete old files by hand. Every image HQ stores is still made small before upload except the profile photo, which is cropped to the member's circle and saved at high quality. Profile photos are cropped in a circle the member drags and zooms.
- 2026-12-08: Client decision: HQ keeps a record of every file it stores in Cloudflare R2 (what it is, what it belongs to, its size, who uploaded it and when), so files are never deleted by accident. Replacing a profile photo deletes the old one at once. The system admin gets a Stored files page to see storage by kind and delete files that are no longer needed; current profile photos and the logo can't be deleted there. Every deletion is logged.
- 2026-12-08: Client decisions: (1) Adding a file, to the shared file list or to an event, opens one "Add file" dialog: upload a file (the default) or attach a link instead, one or the other. HQ checks a link opens for anyone without signing in before it can be added; a Google Drive file outside the chapter's Drive is allowed with a warning that it stops opening if its owner deletes it (this relaxes the 2026-12-02 rule that shared files come only from the chapter's Drive). (2) Shared files show previews: a thumbnail where one is available, and a preview of the file inside HQ. (3) An announcement's audience is "Everyone", some account types ticked from a list, or anything else through the usual picker. (4) A link pasted on its own into an event description or an announcement becomes a preview card (title, description, image, site), and pressing Backspace right after turns it back into a plain link.
- 2026-12-08: Client decisions: (1) Announcements are posted only by people with "Post announcements", given to the executive board and chair positions by default. (2) An announcement can be for the executive board only. (3) Announcements can be scheduled, and can add an optional banner (closable, timed, several paging latest first) and an optional pop-up shown once when members open HQ (several together in one window, latest first, like Steam's news window), each set up in its own collapsed section with a live preview. (4) A chapter blog moves from Later to Spring, designed now, with public posts published to the chapter website through a feed.
- 2026-12-08: Client decision: announcements and blog posts are searched on their own pages. HQ's Search offers them as filters that start off, so a search finds members, groups and positions, events and pages unless the member turns them on. "See all results" opens a full Search page with type filters, more filters (dates, status, calendar, author, category), sorting and grouped results. Every result and count shows only what that member may read.
- 2026-12-09: Kingsley's decisions, from reviewing the design file: (1) Three menu items are renamed. The officer page "Requirements" becomes "Manage requirements", the member's page "Tasks and requirements" becomes "Requirements", and "Members and invitations" becomes "Membership". (2) The Members directory has a tab for every account type the chapter defines (such as Active, Half active, Associate, Leave of absence and Bad standing) and one for officers, and never one for admins.
- 2026-12-09: Kingsley's decisions: Membership is only for changing member data, and Reports holds all reporting on members. (1) Membership's table is read-only until an officer presses "Edit table", so nobody changes data by accident. It filters by status, position, PNM class, when someone last signed in and other member details, and lists current members before alumni. Bigs and littles are columns edited there by typing a name: HQ suggests matching members below as the officer types (PNMs first), arrow keys and Enter pick one, and the chosen names show as a list. Email bounces stay a column. There are no progress columns, no missing-fields column and no marks under members' names. (2) Reports becomes the chapter's report card: who's behind, the chapter's total service hours, and the progress of the chapter as a whole and of each member. Missing profile fields are reported there too, saying which fields are missing. This changes the December 8 officer table, which had progress columns and filters for progress and missing fields.
- 2026-12-09: Kingsley's decisions on permissions: (1) Creating events goes to the exec board and to chair positions by default. Members can also be allowed to suggest an event, which goes on the calendar only once someone who can create events approves it. (2) Downloading a CSV, from any table that offers one, is a permission, given to the exec board and admins by default. (3) Members can't create tasks. Only officers and chairs do, under Manage requirements.
- 2026-12-09: Kingsley's decisions on files, announcements and email: (1) Shared files can be put in folders. Each member can star files and folders for themselves, and someone who manages shared files can choose to star one for everyone. Members can't add files. Uploading, moving files into folders and starring for everyone happen on a new officer page, "Manage shared files". This replaces "No folders for now" (2026-12-02). (2) Announcements are managed the same way, on an officer page, and members don't post them. (3) A group email's message is written in the same rich-text editor as event descriptions and announcements.
- 2026-12-09: Kingsley's decisions on positions: (1) A position can be moved to another group, such as the Historian moving under Fellowship, without deleting it and making it again. (2) The picker for assigning positions lists only people already in HQ, current members before alumni, and has no "Invite someone new". This replaces inviting people from the page that assigns every position (2026-12-06).
- 2026-12-09: Kingsley's decisions on Members and families: (1) On desktop, picking a person on Members shows their profile basics beside the list (photo, name, pronouns, position, account type, PNM class, and phone and email when the viewer may see them), without their family. This replaces showing only the photo, name and pronouns (2026-12-08). (2) Two settings on the Membership screen: one hides Families from Potential New Members, and a separate one hides Lines and every mention of bigs and littles from them. Both start hidden, and officers turn them on when the time comes.
- 2026-12-09: Settled after the December 9 review: (1) Suggested events are their own feature, in milestone 4. Nobody can suggest events until officers grant "Suggest events". Suggested events are approved or declined in the Closing queue by people with "Create events"; the person who suggested one sees "Waiting for approval" and is notified when it's approved or declined. This is a narrow exception to moving approvals to the Later list (2026-12-04): proposals, "with approval" grants and the Approvals page stay there. (2) The report card sits above the report builder, which stays. Reports' who's-behind list and member progress table offer Copy emails and Copy phones for the members filtered. (3) Membership has no money column. It's the one place to edit member data in bulk; an officer can still change one member's sign-in email from their profile. (4) Moving a position to another group applies from the current term onward, and past terms keep the old group. (5) Shared file folders are HQ's own way of organising the list, not Drive folders; uploaded files stay in HQ's shared files folder in the chapter's Drive. (6) "Download member details" merges into one "Download CSV" permission, given to the exec board and admins by default. (7) In Membership, a picked big is official by default and can be marked Unofficial. (8) The settings that hide families and lines from Potential New Members need "Manage families".
- 2026-12-09: Kingsley's decisions, also from the December 9 review: (1) Leaderboards cover tasks as well as requirements. Requirements stay as tabs, and a task's leaderboard is chosen in Filter. A task's board ranks everyone the task is for by when they did it; those who haven't share the last rank as "Not yet". (2) Seeing Reports is a permission, "View reports", given to the exec board and admins to start. (3) HQ has a starter role, "Chair", holding "Create events" and "Create tasks", which the admin grants to each chair position, since HQ never decides from a position's name who is a chair.
- 2026-12-09: Kingsley's decisions on calendars: (1) People with "Manage calendars" (the exec board by default) can make calendars that aren't tied to a requirement and choose who can see each one: everyone in the chapter, or any mix of groups, account types, positions and single people. Examples: an Exec calendar; a Potential New Member calendar for PNMs and the officers who teach them; a committee calendar for one committee plus the President, or plus the advisors. A calendar only some people can see is private in Google, and only people who can see it see its events. An event on such a calendar doesn't need a requirement. (2) The same people can add a subscribed calendar: a Google calendar from outside HQ, such as another chapter sharing its whole calendar, shown read-only on the Events page under a name chosen in HQ, without changing its name in Google. Reading one needs a new read-only permission on HQ's own calendar account, which Kingsley decides (Decisions needed; `docs/adr/0016-reading-calendars-shared-with-the-chapter.md`). Both are managed in a new Settings › Chapter › Calendars group, built in milestone 2.

## Assumptions

For the client to confirm or correct:

- Google sign-in with an SDSU account may be blocked until SDSU IT trusts our sign-in app. Personal Gmail accounts are known to work. We'll test one SDSU sign-in early.
- Google doesn't say whether the Nonprofits edition gets full Gmail sending limits (2,000 messages and 2,000 different outside recipients a day per account). It also sets stricter calendar invitation limits that it doesn't publish. We'll test sending in the first week.
- Accounts on `hq.aposdsu.org` belong to the chapter's Workspace, so they should count as internal for HQ's internal Google project. Google doesn't say so outright; we check when the accounts are first connected.
- Reading members' personal calendars needs Google to review the app first. The review needs a public home page and privacy notice on `hq.aposdsu.org`, and a video of the feature working. So a first working version of calendar reading is built alongside milestone 1, and the review is sent by about December 10. Google says the review can take up to 10 days, and approval could still come after January 1. Sign in with Google needs only Google's branding check, which is done by about December 5.
- Vercel's free plan allows only personal or non-commercial use. The app records dues and store orders but never takes payments, ads or donations, so we read it as allowed.
- Cloudflare's R2 pages don't say whether turning R2 on needs a card. Its billing pages say buying any Cloudflare product needs a payment method, so expect to add one even though HQ stays in the free tier. R2 has no spending cap. Cloudflare's budget alerts only send an email, so we set one at $1, keep upload size limits, and check usage monthly.
- Everything by January 1 is a hard target. If a feature isn't working by then, it stays hidden behind a feature switch rather than delaying the rest.

## Goal

Replace APOonline with an app that lets one chapter run a semester: who's a member, what each member owes, what they've done, and who can do what. It's working if officers stop keeping their own spreadsheets, and members can answer "am I behind?" without asking anyone.

## Who it's for

| Person | What they should be able to do on their own |
|---|---|
| A member | See what they owe and what they've done, sign up for events, check in, and submit attendance |
| An officer or chair | Create and run events, approve attendance, add credit for work done outside events, and see who's behind |
| The Treasurer | Track dues, payments, fees, the ledger, budgets and the store |
| An admin: any person with an HQ account, given the admin role by name (an officer, someone not on the board, a current member or an alum). The advisor and two students to start | Set up the chapter, invite or import members, and set who can do what |
| An alum or anyone invited later | Accept an invitation and see what their account type allows |
| A guest, such as a member of another chapter | Never uses HQ: sees public events from their Google links, gets a Google invitation when an organiser adds them, and answers or cancels in Google |

## Rules the app must follow

Each of these is easy to get wrong in a rebuild:

- **Credit comes only from an event, or from an officer who has permission for that requirement.** Members report attendance; they never write their own credit.
- **Each event has one list of people.** Each person is signed up, then marked present or absent. Nobody is deleted from it.
- **Closing an event gives credit once,** even if two officers press close at the same moment. Reopening removes exactly the credit that closing gave.
- **A member's account type and every officer position are recorded per term,** so any past term can still be reported on.
- **A position's permissions run from the start of its term, or from its transition if that comes first, until the next transition or the term's last day, whichever comes first.** The server-side permission check uses these dates, so nobody keeps an officer's access after their time is over.
- **A member's progress is added up from their credits when the page loads.** It's never stored as a running total.
- **Every permission is checked on the server before an action runs.** Hiding a button isn't security.
- **Every change is logged** with who made it and when, in the same step as the change.
- **A setting that changes what many people owe shows who it affects before it saves.** Deleting something says what else will change first.
- **The app refuses to remove, demote or lock out the last person who can change permissions.**
- **Nothing is decided by reading words in a position's title.** Whether someone is an officer depends on which group their position sits in.
- **HQ uses APO SDSU's own words on screen:** family, line, big, little, Potential New Member and PNM class. Chapters don't rename them.

## What's in it

Everything below is in the Launch release unless it's marked otherwise.

### 1. Foundation
- Email and password sign-in, invitations, forgot and change password.
- Sign in with Google, connected from the account page. It never creates an account on its own.
- Officers can force a member's password reset, if they have that permission.
- Members change their own sign-in email in Settings, confirmed by a link sent to the new address. If Google sign-in is connected, they disconnect it first, because a connected Google account must use the same address. The sign-in email is also the contact email other members see. An officer with permission can change it for them from their profile.
- Two-step sign-in, built in (the client's rule, 2026-12-03):
  - Required for the system admin login.
  - For admins and for every member, it's a setting only the system admin can change, separately for admins and for everyone: Off, Optional (each member can turn it on for themselves in Settings) or Required. Admins never get less than everyone. The system admin also picks which kinds are allowed (an authenticator app such as Google Authenticator, a code sent by email, or both). Both settings start Off. Backup codes always come with it.
- A separate system admin login, plus a recovery command for when nobody can get in.
- System admin settings, which only the system admin can change: the two-step sign-in rules above, the System page's alerts, and how much uploads are compressed (quality and longest side for photos and for graphics, and the size caps), starting from the defaults in `docs/adr/0002-stack.md`. Changes apply to new uploads only.
- Feature switches for every feature: off, on for testers, or on for everyone. They are for developers only, changed with a command, with no screen in HQ (client decision, 2026-12-08; `docs/adr/0013-feature-switches.md`).
- The audit log, with a screen to read it.
- A record of every file HQ stores, and a Stored files page for the system admin to see storage by kind and delete files no longer needed (client decision, 2026-12-08). Current profile photos and the logo can't be deleted there, and replacing a profile photo deletes the old one.
- A System page, part of the system admin's pages (the client's addition on 2026-12-03). It reads its numbers only when someone opens it, never in the background:
  - Database hours used this month against Neon's free 100, with the date it's on pace to run out and the cost of switching to the paid plan, plus data transfer against the free 5 GB.
  - Emails sent today against Gmail's 2,000, background jobs today against QStash's 1,000, and file storage against R2's free 10 GB.
  - The connection to Google, and any calendar or email changes still waiting to go out.
  - When the last nightly backup finished.
  - Links to PostHog and Vercel for their own usage.
  - Seeing it is a permission held by the system admin, who can also give it to admins. Each meter is added when the service it measures is built.
  - Alerts are system admin settings: for each meter, on or off, at what level, and who gets them, by email or in-app. Database hours start on, at 50% and 80% of the month, to the system admin and the client, so there's time to switch Neon to its paid plan. Emails, jobs and storage start off: the counts are on the page whenever someone looks.
- The app installs to a phone's home screen.
- A search on every page for members, groups and positions, events and HQ's pages, showing only what each person may see (client decision, 2026-12-06).
- A "Report a bug" button on every page for signed-in members. It files a public GitHub issue labelled `bug` through a GitHub App the `aposdsu` organization owns, warns the member that the report is public, and adds only the page, the device and a link to the visit's recording (which only people with a PostHog login can open), never the member's details. At most 5 reports per member a day. The client approves a bug by adding `client-approved`.
- One help page, plus tooltips throughout.

### 2. Chapter setup and members
- A setup checklist that walks a chapter through its first setup. This chapter goes through it too.
- Chapter settings: name (shown as "[chapter] HQ"), timezone, color and logo.
- The menu: which pages show and in what order, for everyone, plus links such as the chapter website or Discord. Changing it is a permission, "Change the menu", given to admins by default. On phones, the first three pages after Home are the tabs.
- Terms with names and dates, one marked current.
- Account types the chapter defines, where one type can build on another.
- Member profiles, and a roster grouped by status (Potential New Member, Active, Associate, Alumni; each status is an account type in HQ), as a list or as cards with larger photos. The Members directory has a tab for every account type the chapter defines (such as Half active, Leave of absence or Bad standing) and one for officers, never one for admins (Kingsley's decision, 2026-12-09). On desktop, picking a person shows their profile basics beside the list: photo, name, pronouns, position, account type, PNM class, and phone and email when the viewer may see them, but not their family (Kingsley's decision, 2026-12-09, replacing photo, name and pronouns only). Each member can add a profile photo, optional: they choose one, then drag and zoom it inside a circle, and what's in the circle is saved (client decision, 2026-12-08). Profile photos are saved at high quality and not compressed further, unlike every other image. The roster and lists show a small copy and the profile page a larger one, both made small on the phone before upload, as social networks do (`docs/adr/0002-stack.md`). Members see everyone's photo, and the member or an officer who manages the roster can remove it.
- Built-in profile fields include National ID (APO's member number) and graduation class (client decision, 2026-12-06).
- Profile fields the chapter adds, each with who can see it (every member, some account types, groups or positions, officers, or private), whether the chapter decides that or each member chooses for their own answer, and who can edit it. Built-in fields (phone, email, birthday, address) have the same settings.
  - Visible to every member by default: name (with the preferred first name in place of the first name), pronouns, contact phone, contact email, and birthday month and day.
  - Private by default: birth year and home address.
- Inviting people:
  - Invite one person, or import a spreadsheet into an invitation list.
  - An APOonline import that reads the old site's member export.
  - People without an email, such as alumni, become records that nobody contacts. Adding an email later sends that person their invitation.
- Onboarding before the dashboard, when someone accepts their invitation: first, middle and last name, preferred first name, pronouns, phone, email, and any field the chapter marks required.
  - Preferred first name and pronouns are optional, and members can change them at any time on their profile.
  - HQ shows the preferred first name everywhere it shows a name: the roster, profiles, sign-up lists, leaderboards, messages and emails. The full first name is seen only by the member and by officers who manage the roster, for records that need it.
  - Pronouns show next to the member's name on their profile and the roster. Members pick he/him, she/her or they/them, or type their own.
- One officer table in Membership (called Members and invitations until 2026-12-09), the one place officers edit member data in bulk (an officer can still change one member's sign-in email from their profile): officers choose its columns (any profile field, status, positions, PNM class, bigs and littles, sign-in details, email bounces), filter and sort by any column (status, position, PNM class, last signed in and the rest), and select members to edit one field for all of them, graduate them, email them or copy their emails and phone numbers. It replaces the separate roster check page (client decision, 2026-12-08). Kingsley's decisions, 2026-12-09:
  - The table is read-only until the officer presses "Edit table", so nobody changes data by accident.
  - It lists current members before alumni.
  - Bigs and littles are two columns, each edited by typing a name: HQ suggests matching members below as the officer types (Potential New Members first), arrow keys move through them, Enter picks one, and the chosen names show as a list. A picked big is official to start and can be marked Unofficial.
  - It holds member data only, with no money column. Progress on requirements and missing profile fields are reported in Reports (section 9), not here, and nothing is shown under a member's name.
- A graduation order of account types (Potential New Member, then Active, then Alumni) and a "graduate members" action that moves members along it. Changing a member's status is a permission, "Change a member's status", given to the exec board by default (client decision, 2026-12-08).
- A family tree of bigs and littles. A family holds several lines. A line is a big, their littles, those littles' littles, and so on, and it's named after its first member ("Ben Carter's line"). Officers put each line in a family. It's drawn as a tree that members drag and zoom, with a list view too, and can expand to fill the window. A member can have more than one big, from the same family or another: an official big puts them in that family's tree too (a solid line), an unofficial one is a dotted line. Editing bigs and littles ("Edit the family tree") and creating families ("Manage families") are permissions, given to the exec board by default (client decision, 2026-12-08). Bigs and littles can also be edited in Membership's table (Kingsley's decision, 2026-12-09).
  - Hiding families and lines from Potential New Members (Kingsley's decision, 2026-12-09): two settings on the Membership screen. One hides Families from Potential New Members; the other, separately, hides Lines and every mention of bigs and littles from them. Both start hidden, and people with "Manage families" turn them on when the time comes.
- A dated timeline on each member's profile.
- Removing a member from the chapter.
- Deleting an account, a permission given to the exec board by default. It removes personal details and keeps the name in the chapter's history.

### 3. Groups, positions and permissions
- Groups such as the exec board or committees, with positions inside them. Several people can hold the same position. Positions are assigned per term, one position at a time or all on one page. Admins see a warning about positions with nobody in them this term (client decisions, 2026-12-06). The position picker lists only people already in HQ, current members before alumni, and never invites someone new (Kingsley's decision, 2026-12-09, replacing inviting from that page).
- A position can be moved to another group, such as the Historian moving under Fellowship, keeping its holders, without deleting it and making it again (Kingsley's decision, 2026-12-09). The move applies from the current term onward; past terms keep the old group, so who was an officer then doesn't change.
- Roles (named sets of permissions), given to a group, a position, an account type or one person, for a term.
- The admin role is the exception: it's given to people by name, to anyone with an HQ account, and has no term. It lasts until an admin removes it, transitions never touch it, and HQ won't remove the last admin.
- Overrides on a single position.
- A screen showing where each of a person's permissions comes from.
- No permission requests inside HQ. Someone who needs a permission asks the President outside HQ, and whoever can change that position's permissions does it. Proposals and "with approval" grants are in the Later list.
- Last-admin protection.
- A position can have its own chapter Google account, such as `leadership@aposdsu.org`, set by an admin on the position's page. It's shared by everyone holding the position that term.
- **Transitions** between terms (the client's design, 2026-12-03). Positions are held per term, a position can have more than one person in it, and next term's holders can be added early, such as the fall Leadership Chair in spring.
  - When next term's holders are added, HQ creates a transition task for that position, for its outgoing and incoming holders. If nobody is added for next term, there's no transition.
  - For a position with its own chapter Google account, the first steps of the task are for the incoming holders: change that account's backup phone number, backup email, two-step verification and password, so the outgoing holders can no longer sign in to it.
  - The transition is complete when one outgoing holder and one incoming holder have each ticked it off on the task. An admin or the exec board can also complete it, for example when an outgoing holder isn't available.
  - When it's complete, the outgoing holders lose every permission that came from the position straight away, and the incoming holders get them straight away, even before their term starts. Someone who holds the same position in both terms keeps it.
  - With no transition (nobody added for next term, or the task never completed), the outgoing holders' permissions end on the term's last day. That's the end date in the term's settings, which admins can change, and anyone they give the permission to, such as the president.

### 4. Requirements and credit
- Requirements the chapter writes, with named parts and a cap on credit earned outside chapter events. Setting requirements is a permission, given to the exec board by default. Officers set requirements and tasks on the "Manage requirements" page (called "Requirements" until 2026-12-09).
- Each requirement has a color, chosen from eight when it's set up. Its calendar and its credit labels ("Service 3h") use that color, and the labels are filled in it, so a requirement looks the same everywhere (client decision, 2026-12-04).
- Requirements come from account types plus a per-member override, which records who set it and why. Committees and positions don't add requirements.
- Targets are whole numbers for count requirements such as meetings, or hours and minutes for hour requirements such as service.
- A target can also be a percentage of events, such as attending 75% of meetings, or there can be no target, which makes a plain counter.
- **Behind** (question 8 and 9 answers):
  - For hour and count targets, a member is behind when they have less than an even share of the target for how much of the term has passed. Halfway through the term, a member who owes 20 hours is behind with fewer than 10. No falling-behind notices in the first three weeks of term.
  - For percentage targets, progress is shown over the whole term by default: "attended 3 of 12, needs 6 of the 8 left". A member is behind when they need more than half of the remaining meetings (needing 2 of the last 3 is behind, needing 1 of 5 isn't), and sees "can't meet it this term" when they need more than are left. A chapter setting switches everyone to the "so far" view instead: "3 of 4 so far (75%)".
  - Only events the member was allowed to sign up for count, and cancelled events never count.
  - Whoever closes an event can mark a member "excused" (a class or work conflict), which takes that event off both the member's total and what they need.
- Officers add and delete credit by hand, and can block hand entry on a requirement.
- A member's progress over this term, this year and all time, plus progress bars.
- An officer's table of everyone's progress on one requirement.
- Leaderboards per requirement: a table members sort by any column and filter by PNM class, with an option to group by PNM class to compare classes with each other (client decisions, 2026-12-06 and 2026-12-08). Everyone is listed, members with no credit too.
  - Leaderboards per task too (Kingsley's decision, 2026-12-09). Requirements stay as tabs, and a task's leaderboard is chosen in Filter. A task's board ranks everyone the task is for by when they did it, earliest first; those who haven't done it share the last rank, shown as "Not yet".
- Tasks: the admin work members have to get done, such as paying dues, filling out a form or submitting a transcript. Requirements earn credit; a task is simply done or not done. Each member sees their tasks and every requirement with their progress on one page, "Requirements" (client decision, 2026-12-08; called "Tasks and requirements" until 2026-12-09).
  - Officers create a task with a title, instructions and a due date, and choose who it's for the same way as a requirement: account types, groups, positions or single members, for a term. Creating tasks is a permission, given to the exec board by default and to chair positions through the starter "Chair" role, and tasks are created and managed under Manage requirements. Members can't create tasks (Kingsley's decision, 2026-12-09).
  - Each task is completed one of three ways:
    - Ticked off by the member.
    - Done automatically when HQ sees it happen: the Treasurer records the member's dues payment in full, or lowers their dues to what they've already paid.
    - A form the member fills in, from the form builder: a file upload such as a transcript, or answers to questions. The exec member responsible for the task approves the submission or sends it back with a note, and approving ticks the task off.
  - Officers see a table of who's done, who's waiting for approval and who's overdue, like the requirement progress table.
  - Uploaded files are private: only the member and people with permission to approve that task can see them.
  - A task belongs to a term, and closes on its due date or at the end of its term, whichever is later, so work that can only happen after grades come out can be due after the term ends (question 12).
  - Each task has a setting, chosen when it's set up, for when uploaded files are deleted:
    - **After approval (the default).** As soon as the responsible exec member approves a member's submission, that member's files are deleted.
    - **When the task closes.**
    - A file that's sent back is deleted when the member uploads a replacement, or when the task closes. Changing the setting never brings back deleted files.
    - The record of who submitted, who approved and when, and the file's name, stays for reports without the file.
  - HQ also adds a few tasks on its own for things it knows are waiting: submit attendance for an event you went to, close an event. They tick themselves off when done.
  - Reminders before a task is due and when it's overdue are notifications (section 8).
  - Built in milestone 3, alongside dues. Tasks completed by a form or upload come with the form builder in milestone 4.

### 5. Events and attendance
- Events with one main requirement (its type and calendar) and any number of extra requirements, each with a credit amount that may be zero. An event can instead go on a calendar that isn't a requirement's (section 6), and then needs no requirement (Kingsley's decision, 2026-12-09).
- Creating events is a permission, given to the exec board and to chair positions by default (Kingsley's decision, 2026-12-09). Chairs get it through HQ's starter "Chair" role ("Create events" and "Create tasks"), which the admin grants to each chair position, since HQ never decides from a position's name who is a chair. The "Event organiser" role still holds "Create events" too.
- Suggested events (Kingsley's decision, 2026-12-09; built in milestone 4): members can be allowed to suggest an event, through a "Suggest events" permission that nobody has by default and officers grant. A suggested event isn't on the calendar and nobody can sign up for it until it's approved. People with "Create events" approve or decline suggested events in the Closing queue. The person who suggested one sees "Waiting for approval" on it, and is notified when it's approved or declined. This is a narrow exception to approvals being in the Later list (2026-12-04).
- Who can see and who can sign up: any mix of account types, groups and positions, or public.
- Signing up and cancelling, with sign-ups that open, lock and close, and a note on a sign-up.
- Repeating events, with the same options as Google Calendar. Every series ends. One date can be changed on its own (its requirements, who can see it, its credit or anything else); saving a change asks whether it applies to this event, this and following events, or all of them (client decision, 2026-12-08).
- The event form follows Google Calendar's: all-day events, and a "Find a time" tab with the free-time heat map. Its "Location" field suggests addresses and recognises meeting links; an event can have several locations, each with a note. The description is rich text with images and tables (client decision, 2026-12-08).
- An organiser and event chairs. An event can let any member volunteer to be a chair (client decision, 2026-12-06).
- Extra credit for the organiser and chairs, and for members who drive in a carpool, set per event on top of its other credit (client decision, 2026-12-06).
- Attendance limits and a waiting list:
  - Members are moved in automatically by default.
  - A member can choose "ask me first" instead. The spot is held for 3 hours, counting only the hours between 8 am and 10 pm in the chapter's timezone, so an offer made at night waits until morning. The hours and the window are app settings.
  - Automatic moves stop shortly before the event.
  - Guests count toward the limit (question 10), except an invited guest who has answered "No". Guests have no waiting list: when an event is full, organisers can't add more guests.
- Check-in, with the allowed methods set in app settings:
  - First, a QR scan that checks the phone is near the event. The QR code changes often, so a shared photo of it stops working.
  - If that fails, a photo the member uploads. Photos are deleted when the event closes.
  - The organiser sets when check-in opens: 30 minutes before the start (the default) or at the start.
  - The organiser sets when it closes: halfway through the event (the default), at the start, 10, 20 or 30 minutes or 1 hour after the start, 1 hour, 30 minutes or 10 minutes before the end, or at the end. Only times inside the event are offered.
  - Check-in is always open for at least 30 minutes. Choices that would make it shorter aren't offered.
  - Organisers can check someone in by hand at any time, even when check-in is closed.
  - How near counts is a setting: 100 m, 250 m (the default) or 500 m.
  - Whether people can check in without signing up is a setting, off by default.
  - At online events, the same changing code is shown on the organiser's screen during the call, without the location check. Members scan it or type it (question 11).
- Members can also submit attendance with a short summary or their start and end times.
- Closing:
  - The closer works one list and approves or rejects each person, or marks them excused.
  - The closer can change any one person's credit amount.
  - Closing gives the credit, and reopening undoes it.
  - Events waiting to be closed sit in a queue.
- Linked events, where credit counts only once a member has attended all of them. Each part can carry a fraction of the credit.
- Carpools: who's driving and how many seats they have.
- Files attached to events, shown under the description: uploaded, or attached as a link HQ checks anyone can open (client decision, 2026-12-08).
- Cancelling an event keeps it and tells the people signed up. Deleting it says what will change first, and the members who were signed up get a notification.
- Copying all attendees' emails or phone numbers with one click.

### 6. Calendar
- The calendar is the Events page (client decision, 2026-12-06): one page with list, day, week and month views, switchable, like Google and Apple Calendar. Phones get 3 days in place of week. Members see every chapter calendar they can see and choose which to show or hide. Nobody follows or unfollows a calendar (client decision, 2026-12-04).
- Each main requirement is one calendar, and each calendar is a real Google calendar owned by HQ's calendar account on `hq.aposdsu.org`. HQ creates it when the requirement is made and deletes it when the requirement is deleted, after saying who will lose it. HQ keeps the master record of every event, and Google holds a copy that HQ updates automatically.
- A calendar can also be another kind that isn't tied to a requirement, such as a meetings calendar (client decision, 2026-12-04). People with "Manage calendars" make these in Settings › Chapter › Calendars and choose who can see each one: everyone in the chapter (to start), or any mix of groups, account types, positions and single people, such as an Exec calendar for the exec board, a Potential New Member calendar for PNMs and the officers who teach them, or a committee calendar for one committee plus the President or the advisors (Kingsley's decision, 2026-12-09). People with "Manage calendars" always see every calendar.
  - A member sees an event only if they can see its calendar. The event's own "Who can see it" can narrow that, never widen it.
  - A calendar only some people can see is private in Google: it has no public link, and neither do its events.
  - An organiser puts an event on one of these calendars from the event form, which lists the ones they can see. The event then needs no requirement, though it can still count for some.
  - Deleting one says which events are on it and where they go: back to their main requirement's calendar, or to another calendar for events with no requirement.
- **Subscribed calendars** (Kingsley's decision, 2026-12-09): people with "Manage calendars" can add a Google calendar from outside HQ, such as another chapter sharing its whole calendar with us, by pasting its ID or link. It has to be public or shared with HQ's calendar account. It gets its own name in HQ (renaming it never changes the calendar in Google), a color and the same "Who can see it" choice, and its events show read-only on the Events page: nobody signs up, checks in or earns credit for them in HQ. HQ reads it through the day, and if the other chapter stops sharing it, keeps the last copy and tells the people with "Manage calendars". Reading one needs one more read-only Google permission on HQ's calendar account, which Kingsley decides (`docs/adr/0016-reading-calendars-shared-with-the-chapter.md`).
- Every calendar has a color, as in Google Calendar, so it's easy to see what kind of events each day has. A requirement's calendar takes the requirement's color. Another calendar's color is set by people with the "Manage calendars" permission, given to the exec board by default (client decision, 2026-12-04).
- Signing up is the only way onto a member's calendar: a signed-up event shows on their HQ calendar at once. There's no separate "Add to my calendar" (client decision, 2026-12-04).
- Members who connect their Google Calendar have the setting "Add events I sign up for to Google Calendar", on by default once they connect, and choose which of their Google calendars the events go to. Connecting later offers to add the current term's signed-up events. Cancelling in HQ takes the event off again (client decision, 2026-12-04, in place of the automatic Google Calendar invitation). Google reviews this permission separately, after calendar reading, so it may only switch on in early January; until then members use "Add to calendar" (question 31). The private calendar feed is parked for later (question 18).
- HQ never sends a member a Google Calendar invitation. A member who hasn't connected Google Calendar gets an "Add to calendar" button after signing up, which they choose to use: it opens Google Calendar with the event filled in, or downloads it for Apple, Outlook or another calendar app. Nothing is added for them automatically (client decision, 2026-12-04, question 32).
- When an event is in both HQ and a member's own Google Calendar, HQ's calendar shows it once, as the HQ event, marked as signed up (if they are) and as already in their Google Calendar (client decision, 2026-12-04).
- **HQ is the source of truth for members** (question 19). A member signs up or cancels in HQ, and that's their answer. The copy in their own Google Calendar is only a copy: changing or deleting it in Google never changes their sign-up, and its description says to cancel in HQ, with a link.
- Sharing, with the same steps and wording as Google Calendar's own share screens so it feels familiar:
  - Every requirement calendar is public in Google (question 19), and so is every other calendar everyone in the chapter can see, and every event on them (a calendar only some people can see is private, 2026-12-09): anyone with an event's public link can see its title and details and save it to their own calendar. Nothing is hidden there; who can see an event inside HQ is a separate setting (section 5).
  - A calendar can also be shared with specific people by typing their email, or subscribed to from Google or Apple Calendar, with or without the app. Another chapter can follow a whole calendar this way, such as every IC event.
  - **Guests never use HQ; HQ is a layer on top of Google Calendar for them** (question 19). The organiser or an event chair adds guests in HQ:
    - By email: HQ adds them to the Google event, and Google sends a real invitation.
    - By name only, for someone without an email: an entry on the event's list, with no invitation.
  - Guests answer, change their answer or cancel in Google, and their Google answer is their answer. HQ reads guests' answers from Google and shows them on the event's list, marked as guests. Guests never earn credit. Guests can't invite others from Google, so the list only changes through HQ or a guest's own answer.
  - The organiser or an event chair can remove a guest or change their answer from HQ, which changes the Google event.
  - There's no guest form and no "ask to join" in HQ. Anything for people outside the chapter that Google Calendar can't do uses Google Forms for now.
  - Who can share calendars is a permission, given to admins by default. An event's organiser and event chairs can share that event.
- The connection to Google and any changes it hasn't received yet show on the System page (section 1).
- Members can connect their personal Google Calendar. HQ reads it, and adds the events a member signs up for to the calendar they chose, only while that setting is on. It never changes anything else in it (client decision, 2026-12-04). The aim is to have it on at launch, January 1. It's built behind a feature switch and turned on as soon as Google approves the app.
  - Their own calendar shows in HQ next to chapter events, and they choose which of their Google calendars to show or hide.
  - Chapter events that clash with their own plans are marked.
  - Suggestions: chapter events that fit their free time, ranked toward the requirements they're behind on.
  - Disconnecting removes everything HQ read from their calendar.
  - A heat map when an officer creates an event, showing how many of the invited people are free at each time and day, from those who connected a calendar. Officers see counts only, never names or event details. It shows as soon as one invited person has connected. It's part of calendar reading, so it's behind the same feature switch.

### 7. Money
- Dues per account type, a due date, payments recorded by hand, one-off fees, and who owes what.
- Automatic late fees, off by default.
- A ledger of money in and out, with export, and budgets. Each budget belongs to one group (such as a committee) or one position, and the Treasurer records spending against it (question 13).
- Each budget has a "Who can see this" setting: the committee's chair (or the position's holders), the executive board, named people, a group, or a mix. The Treasurer and the President always see every budget and can change the setting at any time.
- Changing one member's dues. There's no waiver request in HQ: a member asks outside HQ (a form), and the Treasurer lowers that member's dues, with a note only money officers can see. No approval step and nothing pending. It's part of the "Manage dues and fees" permission, given to the Treasurer by default. Lowering the dues to what's already paid ticks off the dues task.
- The chapter store: items with sizes and prices. Members order and pay by Venmo outside the app, and the Treasurer marks the order paid. Pickup only.

### 8. Telling people things, and documents
- A home page built from blocks each member can reorder and hide (client decision, 2026-12-06): my progress (every requirement, with the credit the member is signed up for shown next to what they've earned, sorted the way they choose), announcements, my tasks, what I owe, my upcoming events, events I can sign up for, and recently shared files, in that order to start.
- Announcements, with images, for everyone, the executive board, the account types ticked or any audience from the picker, and link preview cards. Posting them is a permission, "Post announcements", given to the executive board and chair positions by default. Each is Standard or Important, can be posted now or scheduled, and can also show, each in its own optional section with a live preview, a banner at the top of every page (closable, several paging latest first) and a pop-up when members open HQ (several in one window, latest first, each shown only once), each with its own start and end time (client decisions, 2026-12-08). Announcements are posted, scheduled and edited on their own officer page, like Manage shared files, and members don't post them (Kingsley's decision, 2026-12-09).
- Notifications:
  - A bell on every page with the number of new notifications. It opens the notifications page (client decision, 2026-12-06).
  - A notifications page listing all of a member's notifications, newest first. Each one links to the event, minutes or other thing it's about, and opening the page marks what it shows as read, but only while the page is visible and its window has focus (client decisions, 2026-12-08). It's one endless list that loads older notifications as the member scrolls, and new ones appear at the top live. Members can filter it by kind, by what needs something from them, and by dates (client decision, 2026-12-08). Announcements in it are marked when they're Important, or carry a banner or pop-up (styled by the banner's tone). One that needs a decision, such as a held spot, has its buttons in the list. It works the same on the web and in the installed phone app.
  - What sends one, and who gets it:

    | What happened | Who's notified |
    |---|---|
    | An event is moved, changed or cancelled | Everyone signed up. Guests hear through Google's own update |
    | An event is deleted | The members who were signed up |
    | A sign-up is confirmed, or a waiting-list spot opens | That member |
    | Attendance is approved or rejected, or credit is added or removed | That member |
    | Meeting minutes are posted or updated | Everyone who can see them |
    | An announcement is posted | Its audience |
    | A file is added to the shared file list | Every member |
    | A shared file is no longer available | The person who added it |
    | An event is waiting to be closed | Whoever can close it |
    | A suggested event is approved or declined | The person who suggested it |
    | Dues are coming due, or a late fee is added | That member |
    | A store order is marked paid | That member |
    | A member is falling behind on a requirement | That member |
    | A task is added for you | That member |
    | A task is coming due, or is overdue | That member |
    | A form submission is approved or sent back | That member |
    | A form submission is waiting for your approval | The exec member responsible for that task |

  - A notification settings page. Every notification always shows in HQ, and each member chooses push to their phone and email for each kind. Sensible defaults start on, and none is locked on.
  - A setting to turn off recordings of their own visits, on by default.
  - Push notifications go to phones that have the app installed. Urgent announcements always go to phones.
- Email from the app, sent from HQ's address on `hq.aposdsu.org`:
  - Emails to a chosen group, with names filled in. The message is written in the same rich-text editor as event descriptions and announcements (Kingsley's decision, 2026-12-09).
  - Reminders before events, and before tasks are due.
  - A weekly email each Sunday evening with the coming week's events the member can sign up for. Members can turn it off (client decision, 2026-12-06).
  - "You're behind" notices near the end of term.
- Filtering members by any column in Membership's table (for example, every Potential New Member in one PNM class), saving the filter, and copying the emails or phone numbers. Who's behind on a requirement is in Reports, which offers Copy emails and Copy phones for the members it lists (decisions of 2026-12-09). The Members page every member sees is a directory: it filters only by PNM class, position and family (client decision, 2026-12-08).
- A shared file list: one list of files shared with the whole chapter, such as documents about events.
  - Every member can see the list and open the files. Adding, renaming and removing files is a permission, given to the exec board by default. Admins can give it to chair positions or to anyone else. Members without it can't add files.
  - **Folders and stars** (Kingsley's decisions, 2026-12-09, replacing "no folders for now"): files can be put in folders. Each member can star files and folders for themselves. Someone who manages shared files can choose, when starring, to star one for everyone. Folders are HQ's own way of organising the list, not Drive folders; uploaded files stay in HQ's shared files folder in the chapter's Drive.
  - **Manage shared files**, a new officer page for people with the permission: uploading, attaching links, moving files into folders, renaming, removing and starring for everyone. The Shared files page in the Chapter group is for reading.
  - **Uploading** (client decision, 2026-12-08): anyone with the permission can upload a file from their device (PDFs, images, Word, Excel and PowerPoint, up to 50 MB). HQ puts it in the "HQ shared files" folder in the chapter's shared drive, as its own account `files@hq.aposdsu.org`, and turns on "anyone with the link" sharing. Uploading a new version keeps the same link. The system admin chooses the folder once.
  - **Picking a file already in Drive:** only someone who holds a position with its own chapter Google account can do this, and Google's file picker must be signed in to that position's account (HQ checks which account it is). So every shared file comes from a position account or the chapter's shared drives, and stays with the position when people change at a transition.
  - Uploaded and picked shared files always live in the chapter's own Google Workspace Drive (`aposdsu.org`), never from anyone's personal Drive. The chapter's domain is a setting, so other chapters use theirs.
  - HQ accounts stay on personal emails. To add a file, a person signs in to Google's file picker with their position's chapter Google account (such as `leadership@aposdsu.org`). Google remembers it after the first time. HQ uses that permission only to check the file, doesn't keep it, and it's separate from how they sign in to HQ.
  - To add a file, the person chooses "Add file": upload it (the default), or attach a link instead, one or the other (client decision, 2026-12-08). Someone who holds a position account can fill the link with Google's own file picker ("Choose from Google Drive"); HQ checks anyone with the link can open it, and offers to turn link sharing on. A file can also be attached by pasting its link, from Drive or anywhere else, once HQ checks anyone can open it; a Drive file outside the chapter's Drive gets a warning that it stops opening if its owner deletes it (client decision, 2026-12-08).
  - HQ never stores the file itself, only its link and details: uploads go to the chapter's Drive, not to HQ's own storage. If a picked file isn't shared by link, HQ offers to turn it on.
  - Each file shows its name (which can be renamed in HQ), who added it, when it was added, and when it was last updated in Drive.
  - HQ checks every file once a day, the way a member's browser would, so the check keeps working after the person who added a file leaves. A file that's been deleted, put in the trash or made private is marked "No longer available", and the person who added it is notified to fix or remove it. If they've left, the people who can manage shared files are notified instead.
  - Filters, sorting, and a list or large-icon view.
- Meeting minutes (question 15): a Google Doc from the chapter's Drive, linked on the meeting's event page and picked the same way as shared files. The secretary keeps writing in Google Docs. Whoever can see the meeting is notified when minutes are linked, and when the Doc changes in Drive (checked in the daily file check).
- A form builder, milestone 4, behind a feature switch (question 16). For now, forms belong to tasks, and through them to requirements: they replace the Google Form, Google Sheet and HQ round trip, so members submit in HQ and the exec member responsible reviews and approves in one place. It isn't a general Google Forms replacement yet.
  - Questions: short answer, paragraph, multiple choice, checkboxes, dropdown, date, and file upload (such as a transcript). Questions can be required.
  - Sections, and "go to a section based on an answer".
  - One submission per member, which they can edit until it's approved or the task closes.
  - Who it's for comes from its task.
  - The responsible exec member sees a table of submissions, opens each one, and approves it or sends it back with a note. Approving ticks off the task. The table downloads as a spreadsheet.
  - Uploaded files follow the task's file deletion setting.
  - No public forms and no anonymous responses. Anything for people outside HQ uses Google Forms until that flow is worked out.

### 9. Reports and records
- Reports holds all reporting on members; Membership is only for changing member data (Kingsley's decision, 2026-12-09). Seeing Reports is a permission, "View reports", given to the exec board and admins to start (Kingsley's decision, 2026-12-09).
- Reports opens on the chapter's report card (Kingsley's decision, 2026-12-09): who's behind, the chapter's total service hours, and the progress of the chapter as a whole and of each member. It also reports missing profile fields, saying which fields each member is missing. Its who's-behind list and member progress table offer Copy emails and Copy phones for the members filtered. The report card sits above the report builder, which stays.
- A report builder with charts at launch (question 17): choose what to report on (members, credit, events, attendance or money), then the columns and filters, see it as a table or a chart, save it, and download it as a spreadsheet.
  - It ships with ready-made reports first: attendance across events, everyone's progress on each requirement, who owes what, and member details. Then the builder, then the charts, so officers have reports even if the builder or charts aren't ready by January 1.
  - Charts are drawn with Recharts, the package shadcn/ui's charts use, approved by the client on 2026-12-04 and styled to match `DESIGN.md`.
- Downloading a CSV, from Reports or any other table that offers one, member details included, is one permission, "Download CSV", given to the exec board and admins by default (Kingsley's decision, 2026-12-09). It replaces the separate "Download member details" permission.

### Spring
- A "start a new term" screen that carries account types and positions forward. Needed before Fall 2027.
- Private messages between members, built behind a feature switch: one-to-one between any two members, and groups of up to 20 that members make themselves, with blocking. Only the people in a conversation can read it. A reported message and the 10 before it go to the exec board and the admins. Messages are deleted after 12 months, and a deleted account's messages are deleted too. Planned to cost $0 on Cloudflare Durable Objects (free plan): it delivers messages live to anyone with HQ open, and push notifications reach everyone else. The tech lead's plan is in `docs/adr/0001-private-messages-on-durable-objects.md`, for the client to review during December. A stretch goal for milestone 4: if the launch work is on schedule, it is built in late December and stays switched off at launch. Otherwise it is built in Spring.
- A chapter blog (client decision, 2026-12-08; designed now, built in Spring): recaps and stories that aren't announcements. It has the standard features of a blog: drafts with autosave and history, scheduling, a featured post, categories and tags, cover images, author pages, an archive by month, related posts, likes and members-only comments, sharing, and a slug, description and social image for public posts. Any member can write a post and submit it; people with "Publish blog posts" (the executive board by default, and anyone it's given to) publish directly and approve or send back others' posts. Each post is members only or public. The Blog page feels like a news feed: search, filters (category, author, who can read it, dates) and sorting (newest, oldest, most read), with categories the chapter manages. Public posts reach the chapter's own website through two static files HQ rebuilds whenever a post is published, changed or unpublished: an RSS feed and a JSON list of public posts with their categories, authors and dates. The website does its own search, filters and sorting over that list for its own news-feed feel, and a visit never wakes HQ's database (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`, rule 5). HQ has no public pages of its own.

### Later
- The React Native phone app.
- Sign in with Facebook.
- A setting to hide who's coming to an event until later.
- Paying online by card.
- Badges and awards.
- A record of LEADS sessions.
- Help in a side drawer on each page.
- A private calendar feed per member (parked, question 18).
- Forms for people outside HQ, and a general Google Forms replacement (question 16).
- Proposals: a role given "with approval", so someone proposes an action and a named approver approves it, with an Approvals page (moved from Launch, 2026-12-04).

## Capabilities

Confirmed in the tech lead's review. Each row links the decision record that explains it.

| Capability | Needed for | Covered by | Skill |
|---|---|---|---|
| Sign members in, invite them, reset passwords, two-step sign-in, Google sign-in | Foundation | Better Auth, with two-step sign-in required for the system admin and set by the system admin for admins and members ([security](adr/0012-security-defaults-for-launch.md)) | None needed |
| Store chapter data | Everything | Neon Postgres through Drizzle and `pg`, inside the free hours ([stack](adr/0002-stack.md), [database hours](adr/0004-keeping-the-database-inside-its-free-hours.md)) | None needed |
| Check every permission on the server, in one place | Everything | One server layer of actions ([phone app later](adr/0011-ready-for-a-phone-app-without-building-its-api-now.md), [permissions](adr/0010-permissions-with-defaults.md)) | `actions`, to write |
| Send email from the chapter's domain | Invitations, resets, reminders, group email | Gmail API as `notifications@hq.aposdsu.org`, through the outbox ([email](adr/0007-app-email-through-gmail.md)) | `side-effects`, to write |
| Read bounced emails | Knowing an invitation didn't arrive | Gmail API, read-only, the same mailbox, in the internal Google project ([Google sign-in](adr/0006-how-hq-signs-in-to-google.md)) | `side-effects`, to write |
| Send calendar invitations | Google Calendar | Google Calendar API as `calendar@hq.aposdsu.org` ([calendars](adr/0008-google-calendars.md)) | `side-effects`, to write |
| Create, delete and share Google calendars, add guests, and read guests' answers | One Google calendar per requirement, sharing, guests | Google Calendar API as `calendar@hq.aposdsu.org`. Answers are read when needed, without change notifications ([calendars](adr/0008-google-calendars.md)) | `side-effects`, to write |
| Read calendars shared with the chapter | Subscribed calendars | Google Calendar API as `calendar@hq.aposdsu.org`, read-only (`calendar.events.readonly`, waiting on Kingsley), in the internal Google project, copied with sync tokens when Events is opened and in the daily sweep ([subscribed calendars](adr/0016-reading-calendars-shared-with-the-chapter.md)) | `side-effects`, to write |
| Read a member's own Google calendars, with their permission | Personal calendar, suggestions, heat map | Google Calendar API, read-only, in the external Google project. Needs Google's app review ([Google sign-in](adr/0006-how-hq-signs-in-to-google.md), [calendars](adr/0008-google-calendars.md)) | None needed |
| Run work later, or on a timer, with retries | Email, calendar changes, waiting-list holds, reminders, the daily sweep | An outbox in Postgres, delivered by Upstash QStash ([background jobs](adr/0005-background-jobs.md)) | `side-effects`, to write |
| Read a pasted link's preview (title, description, image) and check a linked file opens for anyone | Link preview cards, file links, shared file previews | HQ's server fetches the page once: only http and https on ports 80 and 443, refusing private, loopback, link-local and cloud metadata addresses on every redirect (at most 3), 5 seconds and about 1 MB at most, HTML only, no cookies. It keeps only the title, description, site and image (shown through HQ), reads X posts through X's public oEmbed, caches results and limits fetches per member. No package and no outside service (#192) | None needed |
| Upload a shared file to the chapter's shared drive | Shared file list | Google Drive API as `files@hq.aposdsu.org` with the `drive.file` permission, a resumable upload the browser sends straight to Google ([shared files](adr/0009-shared-files-checked-without-anyones-account.md)) | None needed |
| Read the details of a file someone picks from the chapter's Google Drive | Shared file list and its daily check | Google's file picker with a short-lived permission, then a daily check with an API key ([shared files](adr/0009-shared-files-checked-without-anyones-account.md)) | None needed |
| Store files | Profile photos, announcement images, check-in photos, event files, logo, files uploaded for tasks (kept private) | Cloudflare R2 through `aws4fetch`, in private buckets. Every upload is made small in the browser first (a 20 MB photo becomes about 60 KB as a profile photo), which also strips GPS location from photos; documents are capped at 10 MB ([stack](adr/0002-stack.md)). Members get links that last an hour ([stack](adr/0002-stack.md)) | None needed |
| Back up the database nightly and keep 30 days | Recovery beyond Neon's 6-hour window | A scheduled GitHub Actions job runs `pg_dump`, encrypts the file and uploads it to a private R2 bucket. Never an Actions artifact ([background jobs](adr/0005-background-jobs.md)) | None needed |
| Push notifications to phones | Notifications | Standard Web Push with `web-push`. No paid service | None needed |
| Suggest addresses while typing an event's location | The event form | A places search service, chosen and brought to the client for approval before that ticket starts; until then the field takes any address typed in full | None needed |
| Check a phone's location at check-in | QR check-in | The browser's location API | None needed |
| Make QR codes that change | Check-in | `qrcode`, with the changing code computed in HQ | None needed |
| Draw charts in reports | The report builder | Recharts, through shadcn/ui's chart component, approved by the client on 2026-12-04 ([stack](adr/0002-stack.md)) | None needed |
| Read uploaded spreadsheets | Imports | CSV, read with `papaparse`. The file is never kept | None needed |
| File bug reports as GitHub issues | Report a bug | A GitHub App the `aposdsu` organization owns ([security](adr/0012-security-defaults-for-launch.md)) | None needed |
| Track errors | Operations | PostHog, free plan ([Recording how members use HQ](adr/0015-recording-how-members-use-hq.md)) | None needed |
| Switch each feature off, on for testers, or on for everyone | Every feature, from milestone 1, developers only | HQ's own switches in the database, changed with a command, no outside service ([Feature switches](adr/0013-feature-switches.md)) | None needed |
| Catch bugs and UI problems on every change | Every ticket | Every earlier test rerun on every pull request, accessibility checks, component screenshot tests (full-page ones after launch), review, QA and design checks ([Catching bugs early](adr/0014-catching-bugs-early.md)) | None needed |
| Record how members use HQ: clicks, recordings, heat maps | Finding problems nobody reports | PostHog, free plan ([Recording how members use HQ](adr/0015-recording-how-members-use-hq.md)) | None needed |
| Run checks on every PR | Quality | GitHub Actions | None needed |
| Accessible pages, checked automatically | Every screen | Playwright with axe in the acceptance tests | `write-acceptance-tests`, installed |
| Ready for a future phone app | The React Native app later | The same server layer of actions; the phone app's API is added on top when the app is built ([phone app later](adr/0011-ready-for-a-phone-app-without-building-its-api-now.md)) | `actions`, to write |

The two skills marked "to write" are short skills the tech lead adds to this repo after the decision PR merges, so every engineer does these the same way:

- `actions`: how to add an action, with its input schema, permission check, one transaction and audit log entry.
- `side-effects`: how to add an email, calendar change or job, with the outbox, QStash, Google calls, retries and the database's sleep rules.

No third-party skills are needed. There's no stack pack for Next.js, so the tech lead sets up the project by hand ([stack](adr/0002-stack.md)).

## Taste

- **Loves:** GitHub. It's dense and plain, with lots of information and no decoration, clear lists and tabs, and it's obvious where data is and how to navigate to it.
- **Dislikes:** APOonline. It's cluttered, every screen looks the same, things are hard to find, and it can't be shaped to how the chapter actually runs. It also shouldn't look like generic student-organization tools.
- **Feeling words:** clear, quick, trustworthy. Never corporate.
- **Brand:** neutral by default, like GitHub. Each chapter sets its own color and logo in settings. This chapter uses APO blue and gold.
- **Light and dark:** both, following the device.

## Content

- **From the client:** groups, positions, account types, requirements, dues amounts, term dates, the first shared files, logo and colors. Kingsley enters them through the setup checklist.
- **Members:** come from the APOonline member export, through the import tool.
- **Help page text, tooltips and privacy notice:** drafted by the agency and approved by the client.

## Not in this version

- A public sign-up link: the app is invite-only.
- Members recording their own hours: credit comes from events or officers.
- A general file store: chapter documents stay in Google Drive and HQ keeps links to them (the shared file list). HQ stores only files that belong to something in the app, such as announcement images, event files, check-in photos, files uploaded for tasks and the logo, in Cloudflare R2.
- Files in the shared file list shared with only some members. The shared file list is for files the whole chapter can see. (Folders moved into Launch on 2026-12-09.)
- Photo albums.
- Bulk text messages: officers copy phone numbers instead.
- An anonymous feedback form: the chapter uses Google Forms.
- An alumni directory.
- Splitting an event into shifts: make one event per shift.
- Courses and a job board.
- A builder for the chapter's public website.
- Anything that exists only for regions or the national organization.
- Moving past credit, events or history from APOonline. Only the member list comes across.

## Decisions

- The project is sized Large.
- The planning sheet lives in Google Sheets in the client's personal Drive.
- APOonline is kept for one semester as a backup, then cancelled.
- For launch, every outside service (Vercel, Neon, Cloudflare, Upstash, PostHog) is on Kingsley's own accounts, with his card, because he maintains HQ for now and the name and address aren't final. HQ is kept separate inside each one (its own project, organization or login), so it moves to a chapter-owned services account later without touching his own accounts. That services account is created on the final subdomain, is the position account of whoever maintains HQ, and changes hands through the transition task. Who owns what, and the move steps, are in `docs/accounts.md`. HQ's two Google Cloud projects sit in the chapter's Workspace. Files sit in Cloudflare R2.
- The first admins are the client plus two students, named later.
- Deleting an account is a permission, given to the exec board by default. Personal details are removed and the name stays for history.
- Members must sign up to add an event to their own calendar.
- Creating events is a permission, given by default to the exec board, the "Event organiser" role and the starter "Chair" role, which the admin grants to chair positions (Kingsley's decision, 2026-12-09). Members can be granted "Suggest events"; suggested events wait for approval in the Closing queue.
- An event's extra requirements may carry zero credit.
- The app is called "[chapter name] HQ", set in settings.
- A privacy notice is drafted by the agency and approved by the client by about December 5, because Google's branding check needs it. It covers members' details, guests' names and emails, files members upload for tasks (deleted once the responsible exec member approves them, or when the task closes, as each task is set up), and what HQ reads from members' personal Google calendars: that it's used only to mark clashes, suggest events and build the heat map, is never shared or written back, and is removed when a member disconnects. Google's app review requires that last part. It also covers recordings of visits: details are hidden, only people the client chooses can watch them, they're kept up to 30 days, and members can turn them off.
- Private messages: only the people in a conversation can read it, and a reported message (with the 10 before it) goes to the exec board and the admins. Messages are kept for 12 months. The privacy notice is updated with these rules before messaging is switched on.
- Bugs are approved in GitHub. There's no separate review step in the app.
- Reading members' personal Google calendars aims for launch. It's built behind a feature switch and turned on as soon as Google approves the app. A first working version is built alongside milestone 1 so the review can be sent by about December 10, leaving time for approval before January 1. Members never see Google's "unverified app" warning.
- The repo is a fresh start: no earlier documents are carried over or referenced.

## Success

1. By the end of February 2027, no officer keeps a separate spreadsheet of hours or dues.
2. Every event that has happened is closed within one week.
3. Most members sign in during the term and check their own progress, measured from the app's own sign-in records.
