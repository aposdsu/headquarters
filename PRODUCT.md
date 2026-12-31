# Product

<!-- impeccable:product-schema 1 -->

What the app is, who it's for and how it should feel to use. Every design decision is checked against this page. The visual rules (colors, type, spacing, components) are in `DESIGN.md`. The full scope is in `docs/brief.md`, and the words the app uses are in `GLOSSARY.md`.

## Platform

web

A phone-first web app that installs to the home screen (PWA). A React Native phone app comes later, so nothing in the design should depend on being in a browser.

## Users

Members and officers get equal priority (decided 2026-12-03). Every screen is designed for both from the start: one-handed on a phone and dense on a laptop.

| Who | Situation | What they come to do |
|---|---|---|
| Members (about 70 now, up to about 150 active, about 600 on record with alumni) | College students at San Diego State. Mostly on their phones, between classes or at an event, a few times a week | Check whether they're behind, see what's coming up, sign up for events, check in, submit attendance, see their tasks and what they owe |
| Officers and chairs | At a laptop when planning, and on a phone at the door of an event | Create and run events, close events by approving one list of people, add credit, see who's behind, send group email |
| The Treasurer | At a laptop, working through payments and records | Record dues, payments and fees, keep the ledger and budgets, run the store |
| Admins (the advisor and two students to start; anyone with an account can be given the role by name) | Setting up and maintaining the chapter, mostly at a laptop | Set up the chapter, invite and import members, decide who can do what, turn features on |
| The system admin | A separate login, rarely used | Change system settings and watch the System page |
| Alumni and people invited later | Occasional visits | Accept an invitation and see what their account type allows |

Guests, such as members of another chapter, never use the app. They see public events through Google links and answer in Google.

## Product Purpose

The app replaces APOonline. It lets one chapter run a semester: who's a member, what each member owes, what they've done, and who can do what.

It's working when:

1. By the end of February 2027, no officer keeps a separate spreadsheet of hours or dues.
2. Every event that has happened is closed within one week.
3. Most members sign in during the term and check their own progress.

## Positioning

- **Shaped to how the chapter actually runs.** Requirements, account types, groups, positions and roles all come from settings, so the app matches the chapter instead of the chapter matching the app. APOonline can't be shaped this way.
- **A layer on top of the chapter's Google Workspace.** Calendars are real Google calendars, shared files stay in the chapter's Drive, and email comes from the chapter's own domain. The app keeps the records and the rules, and Google does what it already does well.
- **Credit you can trust.** Credit comes only from a closed event or an officer with permission. Progress is added up from credits every time a page loads, and every change records who made it.
- **One copy per chapter, open source.** Nothing specific to this chapter is written into the code, so any chapter can run its own copy with its own name, color and logo.

## Operating Context

- **The term sets the rhythm.** Terms have start and end dates. The app launches January 1, 2027, and spring classes start January 21. Nobody is behind, or told they are, before the day officers choose for requirements to start. The end of term is the busiest time, as members catch up and officers chase attendance.
- **Events happen in person and online.** Members check in on their phone by scanning a QR code that changes, or with a photo when that fails. At online events the organiser shows the code on their screen during the call. Service events are often outdoors.
- **Closing is a queue.** Officers work through events waiting to be closed, one list of people per event, approving, rejecting or excusing each person.
- **Notifications reach people where they are:** a bell in the app, push to phones with the app installed, and email. Members choose which kinds they get.
- **Members already know what the app is.** `app.aposdsu.org` opens straight to a plain sign-in screen with no explanation of the app. Information about the app and the privacy notice are separate public pages, `/about` and `/privacy`, linked from the sign-in screen (decided 2026-12-03).
- **Features arrive behind switches.** Each feature is switched on first for testers, officers chosen to try it early, and then for everyone.
- **Times are the chapter's.** Dates and times follow the chapter's timezone setting (Pacific for this chapter).
- **Visits are recorded to find problems,** with every name, number and anything typed hidden. Members can turn this off.

## Capabilities and Constraints

**What's in Launch** (details in `docs/brief.md`, "What's in it"):

- Sign-in, invitations, two-step sign-in, feature switches, the audit log, the System page, a "Report a bug" button on every page, one help page plus tooltips.
- Chapter setup, terms, account types, member profiles with optional photos and pronouns, the roster, imports, onboarding, the family tree.
- Groups, positions, roles, permissions with approval, transitions between terms.
- Requirements, credit, progress, "behind", leaderboards, tasks.
- Events, sign-ups, waiting lists, check-in, attendance, closing, carpools.
- The calendar, Google calendars and sharing, reading a member's own Google Calendar.
- Dues, fees (including changing one member's dues), the ledger, budgets, the store.
- The home page of blocks, announcements, notifications, group email, the shared file list, meeting minutes, the form builder.
- Reports, ready-made first, then a report builder with charts.

**Constraints the design must respect:**

- Built with Next.js 16, shadcn/ui components and Tailwind 4, in "our own plain styling in the spirit of GitHub".
- The chapter's name, color and logo come from chapter settings. The app uses APO SDSU's own words (family, line, big, little, pledge class), which aren't renamed in settings (decided 2026-12-04). The design must work with any chapter's color and with names of any length.
- The app is called "[chapter name] App" for now, set in settings (decided 2026-12-22). Its final name isn't decided yet.
- English only.
- $0 a month to run. Fonts count as dependencies, so they need approval like any package, and they're self-hosted.
- Engineers never pick fonts, colors or spacing; they build only to `DESIGN.md`.

**Words:** the code, docs and screens use the words in `GLOSSARY.md` (Member, Requirement, Credit, Task, Event, Sign-up list, Check-in, Attendance, Closing, Term, Group, Position, Account type, Shared file), and avoid the words it lists under "Avoid", such as "points" or "to-do".

## Brand Commitments

- **Voice:** plain, neutral and direct, and never wordy. The app is a utility, like GitHub (decided 2026-12-03). For example: "You need 4 more service hours by May 9." Professional, with the standard term for each thing ("Not assigned", not "Nobody yet"). Not chatty, not cute, not corporate, no exclamation marks about money, credit or deadlines.
- **Taste, from the brief:**
  - Loves GitHub: dense and plain, with lots of information and no decoration, clear lists and tabs, and it's obvious where data is and how to get to it.
  - Dislikes APOonline: cluttered, every screen looks the same, things are hard to find, and it can't be shaped to how the chapter runs. The app shouldn't look like generic student-organization tools either.
  - Feeling words: clear, quick, trustworthy. Never corporate.
- **Look: GitHub-style** (chosen 2026-12-03 from five directions). The app follows GitHub's own interface conventions, played straight, and GitHub's web and mobile apps set the quality bar. The details are in `DESIGN.md`.
- **Brand color:** neutral by default, like GitHub. Each chapter sets its own color and logo in settings. This chapter uses APO blue and gold.
- **Logo:** a placeholder until the chapter's file is added (decided 2026-12-03). It's added later through chapter settings.
- **Light and dark mode,** following the device.

## Evidence on Hand

- No real member data yet. Members come across from the APOonline export after launch setup. Every name, number, event, price and date in design comps is placeholder and must be labelled as placeholder.
- No logo file and no photography. Comps use a placeholder mark and initials in place of profile photos.
- No quotes, testimonials or usage numbers exist, and none should be made up.
- Source documents: `docs/brief.md`, `GLOSSARY.md`, the decision records in `docs/adr/`.

## Product Principles

1. **Answer "am I behind?" without asking anyone.** A member can see what they owe, what they've done and what to do next within seconds of opening the app, on a phone.
2. **Every thing has one obvious place.** Each kind of data lives on one screen that's easy to find, and screens look different when they do different jobs. This is the opposite of APOonline, where every screen looks the same.
3. **Show the rule before it bites.** A change that affects many people shows who it affects before it saves. Deleting says what else will change. Credit shows where it came from. Money and credit are never ambiguous.
4. **The chapter's app, not ours.** The chapter's structure, color and logo come from settings. The design leaves room for them and never depends on one chapter's choices.
5. **Same product on a phone and a laptop.** Member tasks are fast with one hand on a phone. Officer tables are dense on a laptop and still usable on a phone at the door of an event.

## Accessibility & Inclusion

- WCAG 2.2 AA, checked automatically with axe in the acceptance tests.
- Light and dark mode, following the device's setting.
- Current Chrome, Safari, Firefox and Edge.
- Touch targets sized for thumbs on phones, and nothing that only works on hover.
- Motion respects the device's "reduce motion" setting.
- The app shows each member's preferred first name everywhere, with their pronouns next to their name on profiles and the roster.
- Personal details stay private by default: birth year and home address are hidden unless the chapter changes that.
