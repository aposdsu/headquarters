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
| Colors, Typography, Spacing, Icons | Every token in `DESIGN.md`'s frontmatter, with contrast measured live against `DESIGN.md`'s table |
| Actions and status, Boxes, Fields, Feedback | Every component in `DESIGN.md`'s Components section, with its states, at phone (390), tablet (768) and desktop (1280) |
| Shell and navigation | App bar and tab bar, tablet rail, desktop sidebar and top bar, More sheet, bell and account menus, the system admin's navigation |
| Home and events, Roster and more, Officer screens, Forms and settings, Sign-in, Reading pages | Every designed screen and its states, full length, at the three widths |
| Settings | The member's own Settings, proposed in PR #166: the account menu and More doors, Account (email, password, Google sign-in, two-step sign-in), Notifications, Google Calendar, Privacy and the unsubscribe page, with their states |
| Groups, positions, permissions | Proposed in PR #168: groups and positions, a position's page (holders this term and next, the hand-over, the position account, roles and overrides), Permissions (roles, grants, admins), a role, granting a role, where someone's permissions come from, Approvals, a proposal, sending for approval and the hand-over task, with their states (`js/permissions.js`) |
| Money | Proposed in the PR "Design: money": What I owe and its home block, the Treasurer's Money page (who owes what, dues and fees, late fees, ledger, budgets), a member's account, payments, fees and waivers, with their states. `js/money.js` draws it |
| Family tree | Proposed in PR #161: the family tree (#74) with families that hold lines (decided 2026-12-04). The member and officer views, the family picker, a family's lines, all families, Edit big, Edit big and family, Manage families and a family's form, with their states. The Roster header gets its "Family tree" button and the profile its family row. `js/familytree.js` draws it |
| Page patterns | One example of each of the eight patterns |
| Not designed yet | Empty, labelled frames for the screens `DESIGN.md` hasn't designed |
| Gaps | What `DESIGN.md` doesn't say yet, and the smallest choice the mock made in each case |

## Sources

- `DESIGN.md` and `PRODUCT.md` on `main` at `22744a0`.
- PR #159 (`design/missing-components` at `20eb255`), which adds pickers, file uploads, the step indicator, meters, filters and the screens built on them. It wasn't merged when this was drawn.
- PR #166 (`design/member-settings`), which adds the member's own Settings. `js/settings.js` draws it.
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
