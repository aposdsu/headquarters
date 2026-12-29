# HQ design file

A browsable design file for HQ, drawn from `DESIGN.md` and `PRODUCT.md`, plus a clickable demo with placeholder data. It's plain HTML, CSS and JavaScript with no build step and no packages, so it works offline from this folder.

## Open it

Open `index.html` in a browser. Nothing needs installing or serving.

- **Canvas:** pages on the left, frames on the canvas. Drag or scroll to pan; Ctrl or ⌘ + scroll (or pinch) to zoom. Keys: `+` and `−` zoom, `0` is 100%, `1` fits the page, `2` fits the width. Click a frame to open it larger, then use the arrows to step through frames.
- **Light, Dark, Both:** the switch at the top redraws every frame in light, dark, or both side by side.
- **Clickable demo:** "Open demo" at the top. Switch between phone, tablet and desktop widths, and light and dark. The list on the left jumps straight to any screen. Each screen has its own address (`#demo/events`, `#demo/event:e3`), so the browser's Back and Forward step through the screens like real pages, and opening such an address opens that screen.
- **Search in the demo:** the Search button (the app bar on phone and tablet, the sidebar's top row on desktop), or `/` or Ctrl+K (⌘K) outside a text field, opens Search. Type to filter the placeholder members, groups and positions, events and pages; the arrow keys move the selection, Enter opens it, Escape closes.
- **Collapsing the sidebar in the demo (desktop):** Collapse (`panel-left-close`) in the sidebar's top row shrinks it to the icon strip. Expand sidebar (`panel-left-open`), the strip's first button, puts it back. Nothing slides out over the page.
- **The details panel in the demo (tablet and desktop):** click a row on Money › Ledger, the closing queue, Tasks or Notifications (a notification about an event or a task). The row's page opens in a 480px panel from the right; Up and Down step through the rows, "Open full page" goes to the page, and Escape, the x or the backdrop closes it. On a phone the row opens the full page. On Members (desktop) a row shows that person's basics beside the list instead.
- **Test data in the demo:** the Test data switch in the top bar, next to Light and Dark, swaps the placeholder data: Typical (the everyday data), Busy (a big chapter mid-term), New chapter (day one, every empty state) and Edge cases (long names, every status at once, zero and maximum values). It's remembered with the size and theme; `#demo/home?data=busy` picks one by address.
- **QA scenarios:** the page of that name lists every QA scenario by area with its data set and what to look for; each Open starts the demo at that screen, state and width with that data set.
- **The summary column and banners in the demo:** What I owe, Money (Balances, Dues and fees), a requirement and a report have the summary column; the header's "Hide totals" button hides and shows it. Every page shows the announcement banners at the top, one at a time with "1 of 3" and Previous and Next, each until its x is clicked; "Pop-ups on opening HQ" in the jump list opens the pop-up window. Money and Leaderboards have the term in the title, "‹ Spring 2027 ›".

## What's in it

| Pages | What they show |
|---|---|
| Flows (nine pages, by topic) | Getting in, Events, Calendar and Google, Requirements, Members and membership, Money and the store, Messages, files and settings, Chapter and system admin, and the few that fit nowhere else. Each is a chart of real screens: each step is a screen in one state, the arrow after it says what the person taps, and lanes below the main path are the other conditions (full, wrong code, too far away). An orange ring marks the control tapped. Officer work is drawn at desktop width. `js/flows.js` and `js/flows-*.js` draw them |
| Views by role | The same app for a member, an officer, an admin, an officer who is also an admin, and the system admin: navigation and home. Then profiles by account type (active, Potential New Member, alumni, associate) and by who's looking |
| Colors, Typography, Spacing, Icons | Every token in `DESIGN.md`'s frontmatter, with contrast measured live against `DESIGN.md`'s table |
| Actions and status, Boxes, Fields, Feedback | Every component in `DESIGN.md`'s Components section, with its states, at phone (390), tablet (768) and desktop (1280) |
| Shell and navigation | The phone's app bar (the menu button, the logo mark, the bell and the avatar), its four-tab bar (Home, Events, Requirements, What I owe; the chapter picks the last three) and the menu drawer that holds everything else, Search first; the tablet's app bar (with Search), rail and More sheet; the 280px desktop sidebar (its top row holding Search, the bell, Settings and Collapse; Help, Report a bug and the account button at its bottom; no top bar), its tooltips, the collapsed 56px icon strip with Expand sidebar, one page width, Search (nothing typed, results in groups, Show all, no match, loading, couldn't search, offline, and what a member without officer pages sees), the account menu, the bell, the system admin's navigation |
| Home and events, Members, profile and more, Officer screens, Forms and settings, Sign-in, Reading pages | Every designed screen and its states, full length, at the three widths. Home has its blocks in the member's order (two equal columns on desktop) and Customize home; Members, profile and more has the Members directory (a tab per account type), profiles, and the notifications page (one list, newest first, actions on a row, the "…" menu) |
| Announcements and blog | Announcements, Manage announcements, the form's banner and pop-up sections, banners and pop-ups as members see them, notification filters, and the blog (feed, a post, writing, its settings). `js/blog.js` draws the blog and pop-ups |
| Events | The event form, event files, the event page for organisers, notes and attendance, closing and its second approval, the sign-up list, carpools and sharing calendars. `js/events.js` draws it |
| Requirements, credit and tasks | Manage requirements, the requirement form, an officer's progress table, credit, required amounts, percentage targets, tasks and Completion, and Leaderboards. `js/requirements.js` draws it |
| Check-in, forms, store, reports | Check-in for the organiser and the member, forms for tasks, the chapter store, and Reports: the report card, Member progress, Profiles, custom reports and Attendance across events. `js/remaining.js` draws it |
| Group email, files, minutes | Group email, shared files (folders, uploading, previews) and meeting minutes. `js/comms.js` draws it |
| Events and the calendar | The one Events page (decided 2026-12-06: Events and Calendar are the same page): List, Day, 3 days on phones or Week on tablet and desktop, and Month, with the pinned header, the time views filling the screen, every List tab, the event popover in each status, Calendars, the milestone 1 List, Google Calendar settings and calendar colors. Time-view frames are drawn at viewport height, because only their hours scroll. `js/calendar.js` draws it |
| Settings | One Settings page (2026-12-07): the You group, with the account menu and More doors, Account (email, password, Google sign-in, two-step sign-in), Notifications, Google Calendar, Privacy and the unsubscribe page, with their states. `js/settings.js` draws it |
| Groups, positions, permissions | Groups and positions, a position's page (holders this term and next, the hand-over, the position account, roles and overrides), Permissions (roles, grants, admins), a role, granting a role, where someone's permissions come from, Approvals, a proposal, sending for approval and the hand-over task, with their states (`js/permissions.js`) |
| Money | What I owe and its home block, the Treasurer's Money page (who owes what, dues and fees, late fees, ledger, budgets), a member's account, payments, fees and changed dues, with their states. The figures are one set: any two screens that show the same thing agree. `js/money.js` draws it |
| Family tree | The family tree with families that hold lines (decided 2026-12-04), drawn as a tree (2026-12-06). The Tree view: 136px person cards joined by lines, each line under its name, drag to pan, and zoom in, zoom out, fit the family and find me; zoomed far out, a card is its photo alone. On phones it fills the screen and a tapped person opens a sheet; on tablet and desktop the details panel opens over the tree's right side, and Expand fills the window. The List view: one member's big and littles with the path above. Then the family picker, a family's lines, all families, Edit bigs, Edit littles, Edit bigs and family, Everyone in a family, Manage families and a family's form, with their states. The Members header has the "Family tree" button and a profile its family row. The Phoenix family has three lines of up to five generations. `js/familytree.js` draws it; the tree frames are drawn at viewport height, since the diagram fills the screen |
| Members and access | Membership (the officer table, with Edit table, Filter, Columns and bulk changes; Invitations; Removed; importing people and updating members; changing statuses, removing, deleting and resetting), a member's profile (a centred header, About first, each field shown only to those its setting allows, and on your own profile an eye that says who else sees it), Edit profile with every profile field and who can see each, and Chapter settings › Profile fields with "Who can see it" and "Who decides". `js/members.js` draws it |
| Chapter and system admin | Settings › Chapter: General, Menu (which pages everyone's menu shows, their order, and the chapter's links), Terms, what carries over to a new term, Account types (rows on phones, a table on desktop, the "…" menu, New account type, the form, deleting and its refusals, and Graduation order), Check-in and Money; the audit log. `js/admin.js` draws it, and the System page, Stored files and the system admin's Settings pages that `js/sysadmin.js` reuses |
| Free time, setup, app icon | The free-time heat map and its place on the create-event form, the setup checklist with its states and the admin's home box, and the app icon set. `js/milestone1.js` draws it |
| APOonline features | The six features decided 2026-12-06: volunteering to chair and extra credit (the event form's People section, the event page's Volunteer to chair, the closing list's "Chair · +1h" and "Drove · +1h"), This week's events (its row in notification settings and the Sunday email), Group by PNM class on Leaderboards, Assign positions with the empty-positions flash, and the National ID and Graduation class built-in profile fields. The demo's jump list has them under "APOonline features" |
| QA scenarios | Every scenario of the QA plan (2026-12-08), grouped by area, each with its test data set, what to look for and an Open button into the demo |
| Messages | Private messages, off at launch: the list, a chat, writing, photos and links, event cards and polls, groups, blocking and reporting, the small window, and Message reports. The chat screens are one working page, `messages.html`: open it by itself to use it, or its Moments tab to jump to a state. Each frame here opens it at one moment, named in its address (`messages.html#v=phone&s=open:jl~info`). `js/messages-live.js` runs it; `js/messages.js` puts it in the frames and the demo, and draws the reports |
| Page patterns | One example of each of the eight patterns |
| Gaps | None open: every question the file once answered for itself is settled in `DESIGN.md` |

## Sources

- `DESIGN.md` and `PRODUCT.md` on `main`.
- `content/about-page.md` and `content/privacy-notice.md` for the reading pages. After either changes, run `node design-file/tools/embed-content.mjs` from the repo root to refresh `js/content.js`.
- Icons are [Lucide](https://lucide.dev) (ISC licence), copied as inline SVG.

Every name, number, date, place, price and image is a placeholder.

## Files

| File | What it holds |
|---|---|
| `css/app.css` | HQ's tokens and components, as `DESIGN.md` specifies them |
| `css/viewer.css` | The canvas viewer, built from the same tokens |
| `messages.html`, `css/messages.css`, `js/messages-live.js` | Messages, working on its own page. Its colors are `DESIGN.md`'s |
| `js/screens.js` | The shell and every screen, drawn for a given width, theme and state. Also Search: its pages list with their everyday words, and the matching that fills its groups; the one-row page header, page widths, banners, the summary column, the details panel and the Settings sub-navigation |
| `js/specimens.js` | The component sheets |
| `js/catalog.js` | The pages and frames, the token pages and the Gaps list |
| `js/calendar.js` | The Events page and its calendar views, the event popover, Calendars and Google Calendar settings. The old Calendar route opens Events in a calendar view |
| `js/demo.js` | The clickable demo. Events' view switch, Previous, Next, Today, the List tabs, the popover and its buttons work at each width, and so do Search, collapsing the sidebar and expanding it again, the details panel, the summary column's Hide button and dismissing the urgent banner |
| `js/testdata.js` | The Busy, New chapter and Edge cases data sets (`TD.get` in the screens reads them; Typical is the screens' own data) |
| `js/qa.js` | The QA scenarios page: one row per scenario, each with its demo address |
| `js/blog.js` | The chapter blog (built in milestone 4): the feed, a post, the editor, an author's page and Chapter settings › Blog; announcement pop-ups and the announcement form's banner and pop-up sections; the Search results page |
| `js/messages.js` | Private messages, behind a feature switch that is off at launch: puts `messages.html` in the frames, the demo and the small window, and draws Message reports and the Messages box in Settings › Privacy. `ctx.msgs` turns it on for a frame; the demo turns it on once you open Messages from its jump list |
| `js/ui.js`, `js/icons.js`, `js/data.js`, `js/content.js` | Shared builders (a select that opens its list, and the pagination with Rows per page that every paginated table uses), icons, placeholder data (the members the lists draw, the rest of the chapter for the leaderboards and the family tree, and where each member stands this term, which Reports, Leaderboards and profiles all read), reading-page text |
| `js/money.js`, `js/remaining.js`, `js/events.js`, `js/comms.js`, `js/calendars.js`, `js/settings.js`, `js/permissions.js`, `js/milestone1.js` | One area's screens each, as the table above says (`calendars.js` is Settings › Chapter › Calendars) |
| `js/sysadmin.js` | The system admin's pages: its menu and account button, System (with Get started in a new copy), Stored files, Admins, System admins and Confirm your identity, Feature switches with the chosen feature in the summary column and the save bar, Settings (Name and logo, Alerts, Uploads, Two-step sign-in, Messages), Your account, Services, Logs, Help, and its own sign-in, setup and name pages. The demo opens them at `#demo/sys:<page>`; frames pass their state to `SCR.S.sam` |
| `js/flows.js`, `js/flows-*.js` | The flow charts |
| `js/crop.js`, `js/cal-swipe.js` | Cropping a profile photo, and swiping between days, weeks and months, in the demo |
| `js/viewer.js` | The canvas viewer |
| `js/members.js`, `js/admin.js`, `js/familytree.js`, `js/requirements.js` | Profiles, Edit profile and Profile fields; Settings › Chapter (Menu, Account types); the family tree; requirements, tasks and the leaderboards (everyone on one page, the Filter panel, a task's board) |
