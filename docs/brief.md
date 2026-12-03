# headquarters: brief

**Size:** Large · **Client:** @kingsleyramos · **Target date:** January 1, 2027

**Status:** written by the PM with the client, before the tech lead's review. The tech lead reviews every choice here, including the stack, the services and the capabilities table, and is expected to push back where there's a better option. Anything the tech lead would change comes back to the client as a recommendation, and items marked "Preference" are the most open to change.

## Client

A student organization: the Alpha Phi Omega chapter at San Diego State University (`aposdsu`). Kingsley Ramos is the chapter's advisor and the product owner. Kingsley makes every product decision and is the only person who merges. After launch, Kingsley or students in the `aposdsu` GitHub organization maintain it. Most of the building is done by AI agents. There are no outside approval processes. SDSU's IT department may need to trust our Google sign-in (see Assumptions).

## Constraints

| Item | Kind | Why |
|---|---|---|
| Next.js with TypeScript | Requirement | Client's choice. The repo already runs it |
| shadcn/ui components, Tailwind, our own plain styling in the spirit of GitHub | Requirement | Client's choice |
| Vercel, free Hobby plan, on the client's personal account for now | Requirement | Free. Moves to a chapter-owned account before handover. Pro ($20 a month per developer seat) only if a second person has to manage Vercel |
| Neon Postgres, free plan, set up directly with Neon rather than through Vercel's marketplace | Preference, confirmed | Free plan fits. Created directly so the database can move when the Vercel account changes |
| Cloudflare R2 for files, in private buckets shared through links that expire | Preference, confirmed | 10 GB free and downloads always free, against Vercel Blob's 1 GB. Over the free tier it's billed at cents rather than stopping for up to 30 days. Chosen over Vercel Blob on 2026-12-02; the comparison is in `docs/services.md`. Talking to R2 needs one S3 client package, approved with this choice |
| Better Auth for sign-in | Requirement | Free and open source. We install its security updates ourselves |
| Gmail API and Google Calendar API through the chapter's Google Workspace (Nonprofits edition) | Requirement | The chapter already has Workspace, and extra accounts cost nothing |
| HQ lives at `hq.aposdsu.org` | Preference, confirmed | A subdomain, so `aposdsu.org` stays the chapter's marketing site. A custom domain is free on Vercel Hobby. The address is a setting, so other chapters use their own |
| At least two Google accounts on `hq.aposdsu.org`, each named for its job: one sends all app email, with the app's name as the sender name, and one owns the calendars and sends invitations | Requirement | The accounts are split by job, not by volume. The calendar account sends only invitations, which Google limits separately from email, so the sending account carries nearly all of HQ's email (Gmail allows 2,000 recipients a day per account). Splitting them also means each account can reach only what its own job needs. The client is open to more accounts if the tech lead recommends them; extra Workspace accounts cost nothing, and any extra would be another sending account, since that's where the volume is. Otherwise new kinds of notification get a new sender name rather than a new account. The client turned down `app@` as too generic, and leans towards both accounts living on `hq.aposdsu.org`, to match the app's address and keep HQ's email apart from people's own `@aposdsu.org` email. The tech lead confirms this in the plan review and picks each account's name and where replies go, before the Google accounts are created. Open for the tech lead: whether to split the accounts by job, by volume or both (the client worries a split by job doesn't scale), and whether Gmail is the right way to send app email at all, since it ties every chapter that runs HQ to Google Workspace. Using `hq.aposdsu.org` means adding it as a domain in Google Workspace and giving it its own email records |
| Google Cloud project under a Workspace account | Requirement | Client's choice |
| Upstash QStash for timed and background jobs | Preference, confirmed | It holds each job until its exact time, retries it, and calls HQ only when work is due, so the database can sleep. Vercel's free plan runs timed jobs once a day, or every 15 minutes with its Schedules beta. The tech lead weighs it against Vercel Workflows, Cloudflare and Inngest (see `docs/services.md`). For scaling later: if private messages are built, HQ already deploys code to Cloudflare, so moving jobs to Cloudflare Workflows costs little extra and its free plan allows about 3,000 steps a day against QStash's 1,000 messages. The tech lead looks at it again then |
| Sentry, free plan, for error tracking | Preference, confirmed | Vercel's free plan keeps logs for only 1 hour |
| GitHub: public repo, Issues, a Projects board, Actions | Requirement | Already set up. Open source from day one, MIT license |
| Playwright for end-to-end tests, Vitest for unit tests | Preference, confirmed | The standard pair for this stack |
| Web app first, installable on phones (PWA). A React Native (Expo) app later, using the same server API | Requirement | Every feature goes through an API a phone app can call later, and sign-in supports mobile apps |
| Nothing specific to this chapter written into the code | Requirement | Other chapters should be able to run it. Names, words, colors and logo live in settings |
| Running cost of $0 a month apart from the domain | Requirement | Any paid plan needs the client's approval first |

## Scale and resources

- **Stage:** production use by the whole chapter from launch.
- **Users:** about 70 current members, at most about 150 active, and about 600 people on record including alumni.
- **Lifespan:** years. It's maintained by students and handed over as they graduate.
- **Deadline:** every Launch feature built by **January 1, 2027**. Officers start testing each part as soon as it works, so they can begin planning and entering data. Members are invited from January 1, and spring classes start January 21.
- **Budget:** $0 a month.
- **Client's time:** checks progress a few times a week.

## Quality targets

- Works well on phones first, and installs to the home screen.
- Current Chrome, Safari, Firefox and Edge.
- WCAG 2.2 AA accessibility.
- Light and dark mode, following the device's setting.
- English only. Dates and times follow the chapter's timezone setting (Pacific for this chapter).
- No uptime promise beyond what Vercel provides.

## Change log and parking list

- 2026-12-02: Help that opens beside each page, in a side drawer, is parked for later. Launch has one help page plus tooltips throughout.
- 2026-12-02: The React Native phone app is parked for later. The web app is built so it's ready for one.
- 2026-12-02: The list of document links became a shared file list: files the whole chapter can see, added from the chapter's own `aposdsu.org` Google Drive (never a personal Drive) by people with permission, with who added them, last updated, and a daily check for files that are no longer available. No folders for now.
- 2026-12-02: Added to Launch: to-dos, the admin work members have to get done (pay dues, fill out a form, submit a transcript), shown next to their requirements. Reminders about to-dos are notifications.
- 2026-12-02: The form builder moved from Spring to Launch, behind a feature switch.
- 2026-12-02: Added to Launch: every requirement's calendar is a real Google calendar, and calendars and events can be shared by email or by link, the way Google Calendar does it. People outside the app can join events, and their answers show in HQ. Everything starts members-only. This moves "Inviting non-members to an event through Google Calendar" out of Later.
- 2026-12-02: Added to Launch: members connect their personal Google Calendar (read-only) to see clashes and get event suggestions, and officers get a free-time heat map when creating events. Google must review the app first, so the public home page and privacy notice move to milestone 1.
- 2026-12-02: Private messages moved from Later to Spring, behind a feature switch, on Cloudflare Durable Objects. They are a stretch goal for milestone 4: if the launch work is on schedule, they are built in late December and stay switched off at launch. Otherwise they are built in Spring.
- 2026-12-02: Onboarding asks for pronouns as well as a preferred first name, both optional. HQ shows the preferred first name everywhere in place of the first name, and pronouns next to the name on profiles and the roster.
- 2026-12-02: Files move from Vercel Blob to Cloudflare R2: 10 GB free instead of 1 GB, downloads always free, and billed at cents over the free tier instead of stopping for up to 30 days. It adds a Cloudflare account and one S3 client package, both approved with this choice. The tech lead reviews it with the rest of the stack.
- 2026-12-02: HQ lives at `hq.aposdsu.org`, and app email no longer comes from `app@aposdsu.org`, which felt too generic. The client leans towards both of HQ's Google accounts (sending and calendar) living on `hq.aposdsu.org`; the tech lead confirms it and picks their names.
- 2026-12-02: The client is open to more Google accounts for HQ if the tech lead recommends them. Two remains the starting point. The two accounts are split by job, not by volume: the calendar account sends only invitations, so any extra account would be for sending.

## Assumptions

For the client to confirm or correct:

- Google sign-in with an SDSU account may be blocked until SDSU IT trusts our sign-in app. Personal Gmail accounts are known to work. We'll test one SDSU sign-in early.
- Google doesn't say whether the Nonprofits edition gets full Gmail sending limits (2,000 messages and 2,000 different outside recipients a day per account). It also sets stricter calendar invitation limits that it doesn't publish. We'll test sending in the first week.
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
| An admin (the advisor and two students to start) | Set up the chapter, invite or import members, and set who can do what |
| An alum or anyone invited later | Accept an invitation and see what their account type allows |
| A guest, such as a member of another chapter | Without an HQ account: subscribe to a shared calendar, and join a shared event or ask to join it |

## Rules the app must follow

Each of these is easy to get wrong in a rebuild:

- **Credit comes only from an event, or from an officer who has permission for that requirement.** Members report attendance; they never write their own credit.
- **Each event has one list of people.** Each person is signed up, then marked present or absent. Nobody is deleted from it.
- **Closing an event gives credit once,** even if two officers press close at the same moment. Reopening removes exactly the credit that closing gave.
- **A member's account type and every officer position are recorded per term,** so any past term can still be reported on.
- **A member's progress is added up from their credits when the page loads.** It's never stored as a running total.
- **Every permission is checked on the server before an action runs.** Hiding a button isn't security.
- **Every change is logged** with who made it and when, in the same step as the change.
- **A setting that changes what many people owe shows who it affects before it saves.** Deleting something says what else will change first.
- **The app refuses to remove, demote or lock out the last person who can change permissions.**
- **Nothing is decided by reading words in a position's title.** Whether someone is an officer depends on which group their position sits in.
- **The chapter's own words appear on screen,** for example "line" instead of "family". They come from settings.

## What's in it

Everything below is in the Launch release unless it's marked otherwise.

### 1. Foundation
- Email and password sign-in, invitations, forgot and change password.
- Sign in with Google, connected from the account page. It never creates an account on its own.
- Officers can force a member's password reset, if they have that permission.
- Two-step sign-in, built in. An admin setting can require it, and it's off by default.
- A separate system admin login, plus a recovery command for when nobody can get in.
- Feature switches an admin turns on and off.
- The audit log, with a screen to read it.
- The app installs to a phone's home screen.
- A "Report a bug" button on every page. It files a public GitHub issue labelled `bug`, warns the member that the report is public, and adds only the page and device, never the member's details. The client approves a bug by adding `client-approved`.
- One help page, plus tooltips throughout.

### 2. Chapter setup and members
- A setup checklist that walks a chapter through its first setup. This chapter goes through it too.
- Chapter settings: name (shown as "[chapter] HQ"), timezone, the chapter's own words, color and logo.
- Navigation links in the menu, such as the chapter website or Discord. Adding them is a permission, given to admins by default.
- Terms with names and dates, one marked current.
- Account types the chapter defines, where one type can build on another.
- Member profiles, and a roster grouped by account type.
- Profile fields the chapter adds, each with who can see and edit it.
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
- A page to check and correct the whole roster at once.
- Membership stages and a "graduate members" action.
- A family tree of bigs and littles, and named lines.
- A dated timeline on each member's profile.
- Removing a member from the chapter.
- Deleting an account, which only an exec can do. It removes personal details and keeps the name in the chapter's history.

### 3. Groups, positions and permissions
- Groups such as the exec board or committees, with positions inside them. Several people can hold the same position. Positions are assigned per term.
- Roles (named sets of permissions), given to a group, a position, an account type or one person, for a term.
- Overrides on a single position.
- A screen showing where each of a person's permissions comes from.
- Proposals: a role can be given "with approval", so a chair proposes something and the named approver approves it. A waiting item shows its age to approvers, and nobody approves their own proposal.
- Last-admin protection.

### 4. Requirements and credit
- Requirements the chapter writes, with named parts and a cap on credit earned outside chapter events. Only the exec board sets requirements.
- Requirements come from account types plus a per-member override, which records who set it and why. Committees and positions don't add requirements.
- Targets are whole numbers for count requirements such as meetings, or hours and minutes for hour requirements such as service.
- A target can also be a percentage of events, such as attending 75% of meetings, or there can be no target, which makes a plain counter.
- Officers add and delete credit by hand, and can block hand entry on a requirement.
- A member's progress over this term, this year and all time, plus progress bars.
- An officer's table of everyone's progress on one requirement.
- Leaderboards per requirement and per pledge class.
- To-dos: the admin work members have to get done, such as paying dues, filling out a form or submitting a transcript. Requirements earn credit; a to-do is simply done or not done. Each member sees their to-do list next to their requirements and progress.
  - Officers create a to-do with a title, instructions and a due date, and choose who it's for the same way as a requirement: account types, groups, positions or single members, for a term. Creating to-dos is a permission, given to the exec board by default.
  - Each to-do is completed one of three ways:
    - Ticked off by the member.
    - Done automatically when HQ sees it happen: the Treasurer records the member's dues payment, or the member submits a form from the form builder.
    - A file the member uploads, such as a transcript, which an officer approves or sends back with a note.
  - Officers see a table of who's done, who's waiting for approval and who's overdue, like the requirement progress table.
  - Uploaded files are private: only the member and people with permission to approve that to-do can see them.
  - To-dos last one term. When a term ends, its to-dos close and every file uploaded for them is deleted. The record of who finished what stays for reports, without the files.
  - HQ also adds a few to-dos on its own for things it knows are waiting: submit attendance for an event you went to, approve a waiting proposal, close an event. They tick themselves off when done.
  - Reminders before a to-do is due and when it's overdue are notifications (section 8).
  - Built in milestone 3, alongside dues. Ticking off a to-do when a form is submitted comes with the form builder in milestone 4.

### 5. Events and attendance
- Events with one main requirement (its type and calendar) and any number of extra requirements, each with a credit amount that may be zero.
- Who can see and who can sign up: any mix of account types, groups and positions, or public.
- Signing up and cancelling, with sign-ups that open, lock and close, and a note on a sign-up.
- Repeating events, with the same options as Google Calendar. Every series ends.
- An organiser and event chairs.
- Attendance limits and a waiting list:
  - Members are moved in automatically by default.
  - A member can choose "ask me first" instead. The spot is held for 3 hours, counting only the hours between 8 am and 10 pm in the chapter's timezone, so an offer made at night waits until morning. The hours and the window are app settings.
  - Automatic moves stop shortly before the event.
- Check-in, with the allowed methods set in app settings:
  - First, a QR scan that checks the phone is near the event. The QR code changes often, so a shared photo of it stops working.
  - If that fails, a photo the member uploads. Photos are deleted when the event closes.
  - Whether people can check in without signing up is a setting, off by default.
- Members can also submit attendance with a short summary or their start and end times.
- Closing:
  - The closer works one list and approves or rejects each person.
  - The closer can change any one person's credit amount.
  - Closing gives the credit, and reopening undoes it.
  - Events waiting to be closed sit in a queue.
- Linked events, where credit counts only once a member has attended all of them. Each part can carry a fraction of the credit.
- Carpools: who's driving and how many seats they have.
- Files attached to events.
- Cancelling an event keeps it and tells the people signed up. Deleting it says what will change first.
- Copying all attendees' emails or phone numbers with one click.

### 6. Calendar
- A month calendar in the app, filtered by the calendars a member follows.
- Each main requirement is one calendar, and each calendar is a real Google calendar owned by HQ's calendar account on `hq.aposdsu.org`. HQ creates it when the requirement is made and deletes it when the requirement is deleted, after saying who will lose it. HQ keeps the master record of every event, and Google holds a copy that HQ updates automatically.
- A private calendar feed link per member, of the events they've signed up for.
- "Add to my calendar" signs the member up.
- Google Calendar invitations from HQ's calendar account when a member signs up.
- Sharing, with the same steps and wording as Google Calendar's own share screens so it feels familiar:
  - Every calendar and event starts members-only.
  - A calendar can be shared with specific people by typing their email, or made public with a link anyone can open or subscribe to from Google or Apple Calendar, with or without the app. Another chapter can be given a whole calendar this way, such as every IC event.
  - An event can be shared by adding guests by email, or by copying its link.
  - Each event has a join setting: members only (the default), open (anyone with the link adds themselves), or ask to join (the organiser or an event chair approves each request).
  - A guest gives their name and email on the event's page, with no HQ account, and gets a real Google invitation.
  - Guests' answers come back from Google and show on the event's list in HQ, marked as guests. Guests never earn credit.
  - Who can share calendars is a permission, given to admins by default. An event's organiser and event chairs can share that event.
- An admin screen showing the connection to Google and any changes it hasn't received yet.
- Members can connect their personal Google Calendar, read-only. HQ never writes to it. The aim is to have it on at launch, January 1. It's built behind a feature switch and turned on as soon as Google approves the app.
  - Their own calendar shows in HQ next to chapter events, and they choose which of their Google calendars to show or hide.
  - Chapter events that clash with their own plans are marked.
  - Suggestions: chapter events that fit their free time, ranked toward the requirements they're behind on.
  - Disconnecting removes everything HQ read from their calendar.
  - A heat map when an officer creates an event, showing how many of the invited people are free at each time and day, from those who connected a calendar. Officers see counts only, never names or event details. It shows as soon as one invited person has connected. It's part of calendar reading, so it's behind the same feature switch.

### 7. Money
- Dues per account type, a due date, payments recorded by hand, one-off fees, and who owes what.
- Automatic late fees, off by default.
- A ledger of money in and out, with export, and budgets per position.
- The chapter store: items with sizes and prices. Members order and pay by Venmo outside the app, and the Treasurer marks the order paid. Pickup only.

### 8. Telling people things, and documents
- A home page built from blocks the chapter can reorder: announcements, my to-dos, my upcoming events, my progress, what I owe, events I can sign up for, and recently shared files.
- Announcements, with images.
- Notifications:
  - A bell on every page with the number unread. It opens the latest few.
  - A notifications page listing all of a member's notifications, newest first. Each one links to the event, minutes or other thing it's about, and can be marked read one at a time or all at once. It works the same on the web and in the installed phone app.
  - What sends one, and who gets it:

    | What happened | Who's notified |
    |---|---|
    | An event is moved, changed or cancelled | Everyone signed up, guests included |
    | A sign-up is confirmed, or a waiting-list spot opens | That member |
    | Attendance is approved or rejected, or credit is added or removed | That member |
    | Meeting minutes are posted or updated | Everyone who can see them |
    | An announcement is posted | Its audience |
    | A file is added to the shared file list | Every member |
    | A shared file is no longer available | The person who added it |
    | A proposal is waiting for approval | The approvers |
    | A proposal is approved or rejected | The person who proposed it |
    | A guest asks to join an event | The organiser and event chairs |
    | An event is waiting to be closed | Whoever can close it |
    | Dues are coming due, or a late fee is added | That member |
    | A store order is marked paid | That member |
    | A member is falling behind on a requirement | That member |
    | A to-do is added for you | That member |
    | A to-do is coming due, or is overdue | That member |
    | An uploaded file is approved or sent back | That member |
    | A file is waiting for your approval | Whoever can approve that to-do |

  - A notification settings page where each member turns each kind on or off, separately for in-app, push to their phone, and email. Sensible defaults start on. A few can't be turned off: event cancellations and anything about money.
  - Push notifications go to phones that have the app installed. Urgent announcements always go to phones.
- Email from the app, sent from HQ's address on `hq.aposdsu.org`:
  - Emails to a chosen group, with names filled in.
  - Reminders before events, and before to-dos are due.
  - "You're behind" notices near the end of term.
- Filtering the member list (for example, everyone behind on service), saving the filter, and copying the emails or phone numbers.
- A shared file list: one list of files shared with the whole chapter, such as documents about events. No folders for now.
  - Every member can see the list and open the files. Adding, renaming and removing files is a permission, given to the exec board by default. Admins can give it to chair positions or to anyone else.
  - Shared files always come from the chapter's own Google Workspace Drive (`aposdsu.org`), never from anyone's personal Drive. The chapter's domain is a setting, so other chapters use theirs.
  - HQ accounts stay on personal emails. To add files, a person connects their chapter Google account (such as their `@aposdsu.org` address) once from their account page. It's used only for the file picker and is separate from how they sign in.
  - To add a file, the person picks it with Google's own file picker ("Add from Google Drive"). HQ accepts it only if the chapter's domain owns it or it sits in one of the chapter's shared drives, and anyone with the link can open it. Otherwise HQ says what to change. There's no pasting links.
  - HQ never stores the file, only its link and details.
  - Each file shows its name (which can be renamed in HQ), who added it, when it was added, and when it was last updated in Drive.
  - HQ checks every file once a day. A file that's been deleted, put in the trash or made private is marked "No longer available", and the person who added it is notified to fix or remove it.
  - Filters, sorting, and a list or large-icon view.
- Meeting minutes.
- A form builder to replace Google Forms. It's built behind a feature switch and turned on once it's ready, so it never holds up launch. What it covers is settled when it's planned in detail.

### 9. Reports and records
- A report builder with spreadsheet download.
- An attendance report across events.
- Downloading member details is a permission, given to the exec board by default.

### Spring
- A "start a new term" screen that carries account types and positions forward. Needed before Fall 2027.
- Private messages between members, built behind a feature switch: one-to-one between any two members, and groups of up to 20 that members make themselves, with blocking. Only the people in a conversation can read it. A reported message and the 10 before it go to the exec board and the admins. Messages are deleted after 12 months, and a deleted account's messages are deleted too. Planned to cost $0 on Cloudflare Durable Objects (free plan): it delivers messages live to anyone with HQ open, and push notifications reach everyone else. The tech lead's plan is in `docs/adr/0001-private-messages-on-durable-objects.md`, for the client to review during December. A stretch goal for milestone 4: if the launch work is on schedule, it is built in late December and stays switched off at launch. Otherwise it is built in Spring.

### Later
- The React Native phone app.
- Sign in with Facebook.
- A setting to hide who's coming to an event until later.
- Paying online by card.
- Badges and awards, and a chapter blog.
- A record of LEADS sessions.
- Help in a side drawer on each page.

## Capabilities

| Capability | Needed for | Covered by (tech lead to confirm) |
|---|---|---|
| Sign members in, invite them, reset passwords, two-step sign-in, Google sign-in | Foundation | Better Auth |
| Store chapter data | Everything | Neon Postgres, through Drizzle |
| Send email from the chapter's domain | Invitations, resets, reminders, group email | Gmail API, as HQ's sending account on `hq.aposdsu.org` |
| Read bounced emails | Knowing an invitation didn't arrive | Gmail API (reading the same mailbox) |
| Send calendar invitations | Google Calendar | Google Calendar API, as HQ's calendar account on `hq.aposdsu.org` |
| Create, delete and share Google calendars, add guests, and hear back when guests answer | One Google calendar per requirement, sharing, guests | Google Calendar API, as HQ's calendar account on `hq.aposdsu.org`, with Google's change notifications sent to HQ |
| Read a member's own Google calendars, with their permission | Personal calendar, suggestions, heat map | Google Calendar API, read-only, using the member's own Google permission. Needs Google's app review (see Assumptions) |
| Run work later, or on a timer, with retries | Email outbox, Google Calendar outbox, waiting-list holds, reminders, nightly backup | Upstash QStash |
| Read the details of a file someone picks from the chapter's Google Drive | Shared file list: name, owner (to check it's the chapter's domain), last updated, and the daily check | Google's file picker and the Drive API, with access to only the files picked. Google rates this permission non-sensitive, so the branding check covers it |
| Store files | Announcement images, check-in photos, event files, calendar feed files, logo, files uploaded for to-dos (kept private) | Cloudflare R2, in private buckets. Members get links that expire |
| Back up the database nightly and keep 30 days | Recovery beyond Neon's 6-hour window | Scheduled job to private storage. Never the public repo |
| Push notifications to phones | Notifications | Standard Web Push from the PWA. No paid service |
| Check a phone's location at check-in | QR check-in | The browser's location API |
| Make QR codes that change | Check-in | Generated in the app |
| Generate calendar feed files | Each member's private feed | Generated in the app and stored in R2. HQ serves each feed at its own private address, because R2's signed links expire after at most 7 days. Shared and public calendars use Google's own links |
| Read uploaded spreadsheets | Imports | Parsed in the app. The file is never kept |
| File bug reports as GitHub issues | Report a bug | GitHub API with a token limited to opening issues |
| Track errors | Operations | Sentry, free plan |
| Run checks on every PR | Quality | GitHub Actions |
| An API a future phone app can call | The React Native app later | The app's own API, with sign-in that works from a phone app |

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
- A general file store: chapter documents stay in Google Drive and HQ keeps links to them (the shared file list). HQ stores only files that belong to something in the app, such as announcement images, event files, check-in photos, files uploaded for to-dos and the logo, in Cloudflare R2.
- Folders in the shared file list, and files shared with only some members. The shared file list is for files the whole chapter can see.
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
- The service accounts (Vercel, Neon, Cloudflare) start on the client's personal accounts and move to chapter accounts before handover, tracked as a ticket. The Google Cloud project sits under a Workspace account. Files sit in Cloudflare R2.
- The first admins are the client plus two students, named later.
- Only an exec can delete an account. Personal details are removed and the name stays for history.
- Members must sign up to add an event to their own calendar.
- Exec board positions, and anyone given the event organiser role, can create events.
- An event's extra requirements may carry zero credit.
- The app is called "[chapter name] HQ", set in settings.
- A privacy notice is drafted by the agency and approved by the client by about December 5, because Google's branding check needs it. It covers members' details, guests' names and emails, files members upload for to-dos (deleted at the end of each term), and what HQ reads from members' personal Google calendars: that it's used only to mark clashes, suggest events and build the heat map, is never shared or written back, and is removed when a member disconnects. Google's app review requires that last part.
- Private messages: only the people in a conversation can read it, and a reported message (with the 10 before it) goes to the exec board and the admins. Messages are kept for 12 months. The privacy notice is updated with these rules before messaging is switched on.
- Bugs are approved in GitHub. There's no separate review step in the app.
- Reading members' personal Google calendars aims for launch. It's built behind a feature switch and turned on as soon as Google approves the app. A first working version is built alongside milestone 1 so the review can be sent by about December 10, leaving time for approval before January 1. Members never see Google's "unverified app" warning.
- The repo is a fresh start: no earlier documents are carried over or referenced.

## Success

1. By the end of February 2027, no officer keeps a separate spreadsheet of hours or dues.
2. Every event that has happened is closed within one week.
3. Most members sign in during the term and check their own progress, measured from the app's own sign-in records.
