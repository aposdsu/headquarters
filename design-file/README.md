# HQ design file

A browsable design file for HQ, drawn from `DESIGN.md` and `PRODUCT.md`, plus a clickable demo with placeholder data. It's plain HTML, CSS and JavaScript with no build step and no packages, so it works offline from this folder.

## Open it

Open `index.html` in a browser. Nothing needs installing or serving.

- **Canvas:** pages on the left, frames on the canvas. Drag or scroll to pan; Ctrl or ⌘ + scroll (or pinch) to zoom. Keys: `+` and `−` zoom, `0` is 100%, `1` fits the page, `2` fits the width. Click a frame to open it larger, then use the arrows to step through frames.
- **Light, Dark, Both:** the switch at the top redraws every frame in light, dark, or both side by side.
- **Clickable demo:** "Open demo" at the top. Switch between phone, tablet and desktop widths, and light and dark. The list on the left jumps straight to any screen.

## What's in it

| Pages | What they show |
|---|---|
| Flows (eight pages, by topic) | Getting in, Events, Calendar and Google, Requirements, Roster and members, Money, Messages and settings, Chapter and system admin: 86 processes. Each is a chart of real screens: each step is a screen in one state, the arrow after it says what the person taps, and lanes below the main path are the other conditions (full, wrong code, too far away). An orange ring marks the control tapped. Officer work is drawn at desktop width. `js/flows.js` and `js/flows-*.js` draw them |
| Views by role | The same app for a member, an officer, an admin, an officer who is also an admin, and the system admin: navigation and home. Then profiles by account type (active, pledge, alumni, associate) and by who's looking |
| Colors, Typography, Spacing, Icons | Every token in `DESIGN.md`'s frontmatter, with contrast measured live against `DESIGN.md`'s table |
| Actions and status, Boxes, Fields, Feedback | Every component in `DESIGN.md`'s Components section, with its states, at phone (390), tablet (768) and desktop (1280) |
| Shell and navigation | App bar and tab bar, tablet rail, desktop sidebar and top bar, More sheet, bell and account menus, the system admin's navigation |
| Home and events, Roster and more, Officer screens, Forms and settings, Sign-in, Reading pages | Every designed screen and its states, full length, at the three widths |
| Settings | The member's own Settings: the account menu and More doors, Account (email, password, Google sign-in, two-step sign-in), Notifications, Google Calendar, Privacy and the unsubscribe page, with their states. `js/settings.js` draws it |
| Groups, positions, permissions | Groups and positions, a position's page (holders this term and next, the hand-over, the position account, roles and overrides), Permissions (roles, grants, admins), a role, granting a role, where someone's permissions come from, Approvals, a proposal, sending for approval and the hand-over task, with their states (`js/permissions.js`) |
| Money | What I owe and its home block, the Treasurer's Money page (who owes what, dues and fees, late fees, ledger, budgets), a member's account, payments, fees and waivers, with their states. `js/money.js` draws it |
| Family tree | The family tree with families that hold lines (decided 2026-12-04). The member and officer views, the family picker, a family's lines, all families, Edit big, Edit big and family, Manage families and a family's form, with their states. The Roster header gets its "Family tree" button and the profile its family row. `js/familytree.js` draws it |
| Free time, setup, app icon | The free-time heat map and its place on the create-event form, the setup checklist with its states and the admin's home box, and the app icon set. `js/milestone1.js` draws it |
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
| `css/hq.css` | HQ's tokens and components, as `DESIGN.md` specifies them |
| `css/viewer.css` | The canvas viewer, built from the same tokens |
| `js/screens.js` | The shell and every screen, drawn for a given width, theme and state |
| `js/specimens.js` | The component sheets |
| `js/catalog.js` | The pages and frames, the token pages and the Gaps list |
| `js/demo.js` | The clickable demo |
| `js/ui.js`, `js/icons.js`, `js/data.js`, `js/content.js` | Shared builders, icons, placeholder data, reading-page text |
