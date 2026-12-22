/* The "QA scenarios" page (catalog id s-qa): one row per scenario in the QA plan (2026-12-08), grouped by area. Each row's
   Open sets the test data (js/testdata.js) and opens the demo at that screen and state.

   A row: [set, screen, what to look for, target, state patch, size, keepPopups]
     set      'busy' | 'new' | 'edge' (the label and ?data=)
     screen   a few words naming the screen, shown in the row
     look     what to look for
     target   the demo's route, as its address names it ('members', 'profile:g12', 'sys:files', 'calview:week')
     patch    optional: merged into the demo's state once the screen is open (DEMO's merge(), e.g. { rs: { members: { cols: 'all' } } })
     size     optional: 'phone' | 'tablet' | 'desktop' when the scenario is about one width
     popups   optional: true keeps the set's pop-up window (otherwise the link adds &popups=seen)
   The link: #demo/<target>?data=<set>&fresh[&size=…][&popups=seen][&s=<JSON patch>] (demo.js fromHash). */
window.QA = (function () {
  var U = window.U, esc = U.esc;
  var SET_LABEL = { busy: 'Busy', 'new': 'New chapter', edge: 'Edge cases' };
  var GROUPS = [
    ['Shell, home, search, notifications', []],
    ['Announcements, banners and pop-ups', []],
    ['Events and the calendar', []],
    ['Members, officer table, family tree, profiles', []],
    ['Requirements, tasks, money, leaderboards', []],
    ['Shared files, stored files, blog', []],
    ['Forms and dialogs', []]
  ];
  function add(group, rows) { GROUPS.filter(function (g) { return g[0] === group; })[0][1].push.apply(GROUPS.filter(function (g) { return g[0] === group; })[0][1], rows); }

  /* ---------- Rows (each area adds its own below its heading) ---------- */
  var ALL_TYPES = ['members', 'groups', 'events', 'pages', 'ann', 'blog'];
  add('Shell, home, search, notifications', [
    ['busy', 'Home', 'The bell says 99+; the sidebar holds every group and 8 links; every block is full, and the event blocks stop at 5 with See all.', 'home', null, 'desktop'],
    ['busy', 'Home on a phone', 'My tasks and both event blocks show 5 then See all; Announcements shows the 3 newest; What I owe has 6 items.', 'home', null, 'phone'],
    ['busy', 'Home: My progress', 'All 12 requirements, most behind first; the summary’s on pace and behind add up to 12 (Met counts as on pace, Can’t meet as behind).', 'home', null, 'tablet'],
    ['edge', 'Sidebar footer: a 40-character name', 'The account button shows initials (no photo) and cuts the long name with an ellipsis; nothing wraps or spills.', 'home', null, 'desktop'],
    ['edge', 'Home: long announcements', 'Announcements cut each to 3 lines with Read more; the executive board’s announcement isn’t there for this member.', 'home', null, 'phone'],
    ['edge', 'Account menu: a 40-character name', 'The menu’s first line shows the whole name, wrapping to at most 2 lines and then cut short with an ellipsis; nothing spills past its edge.', 'home', { overlay: 'account' }, 'phone'],
    ['edge', 'Account button and menu: a long name on desktop', 'The sidebar’s account button keeps the name on one line with an ellipsis; the open menu above it shows the whole name on up to 2 lines.', 'home', { overlay: 'account' }, 'desktop'],
    ['new', 'Home on day one', 'The setup box comes first; every block shows its empty state.', 'home', null, 'desktop'],
    ['new', 'Home on day one, phone', 'Empty blocks in a single column; no banner area.', 'home', null, 'phone'],
    ['busy', 'Notifications: 250', 'Every kind of notification grouped by day; 50 load at first and scrolling near the end loads the next 50.', 'notifications', { ntab: 'all' }, 'desktop'],
    ['busy', 'Notifications: new ones while scrolled', 'The “3 new notifications” pill over the list; it takes the list back to the top.', 'notifications', { ntab: 'all', rs: { notifications: { pages: 2, incoming: 3 } } }, 'tablet'],
    ['busy', 'Notifications: Needs something from me', 'Only rows with an action; of the 3 held spots, only the newest Accept is green.', 'notifications', { ntab: 'all', rs: { notifications: { fneeds: '1' } } }, 'desktop'],
    ['new', 'Notifications: none', 'The empty state, with nothing to filter.', 'notifications', null, 'phone'],
    ['edge', 'Notifications: something deleted', 'The deleted event’s row isn’t a link and says it’s no longer there; long titles and a URL with no spaces wrap inside their rows.', 'notifications', { ntab: 'all' }, 'phone'],
    ['busy', 'Search: “re”', '40 members, 12 events and the pages, 5 a group, each with See all results; Announcements and Blog posts off.', 'home', { overlay: 'search', srch: { q: 're' } }, 'desktop'],
    ['busy', 'Search: Announcements and Blog posts on', 'The same query with every type on: Announcements and Blog posts get their own groups.', 'home', { overlay: 'search', srch: { q: 're', types: ALL_TYPES } }, 'desktop'],
    ['busy', 'Search: all 40 members', 'Show all for Members: the whole group in the list, scrolling inside the search window.', 'home', { overlay: 'search', srch: { q: 're', all: 'members' } }, 'tablet'],
    ['busy', 'Search results page', 'Results grouped by type with their counts and the What to search filters.', 'search', null, 'desktop'],
    ['busy', 'Search results page: every type', 'Announcements and Blog posts on as well; the groups stack on a phone.', 'search', { rs: { search: { types: ALL_TYPES.join(',') } } }, 'phone'],
    ['edge', 'Search: no results', '“xylophone” finds nothing: the no-match line, no groups.', 'home', { overlay: 'search', srch: { q: 'xylophone' } }, 'desktop'],
    ['edge', 'Search: a typo', '“beach claenup” finds nothing.', 'home', { overlay: 'search', srch: { q: 'beach claenup' } }, 'phone'],
    ['edge', 'Search: only hidden content matches', '“zoom” matches only an executive-board announcement this member can’t see: no results and no “matches” line.', 'search', null, 'desktop']
  ]);
  add('Announcements, banners and pop-ups', [
    ['busy', 'Pop-ups on opening HQ', '3 unseen pop-ups, latest first, paging 1 of 3; Close marks them all seen.', 'home', null, 'desktop', true],
    ['busy', 'Banners', '4 live banners paging 1 of 4; closing one moves to the next.', 'home', null, 'tablet'],
    ['busy', 'A banner and a pop-up from one announcement', 'The first pop-up and the urgent banner under it are the same announcement.', 'home', null, 'phone', true],
    ['busy', 'Announcements: 40', 'Search announcements narrowing the 40 posted to the formal ones.', 'announcements', { rs: { announcements: { q: 'formal' } } }, 'desktop'],
    ['busy', 'Announcements: Scheduled', 'Manage announcements’ Scheduled tab holding 5, each with its posting time, banner or pop-up.', 'ann-scheduled', null, 'tablet'],
    ['busy', 'Manage announcements: a row’s menu', 'The 40 posted, each with a “…”; the first one’s menu holds Edit…, Pin to top and Delete…; Announcements itself has no menus and no New announcement.', 'ann-manage', { rs: { 'ann-manage': { amenu: 'mine' } } }, 'desktop'],
    ['edge', 'Three pinned', 'Pinned ones lead the list with a Pinned label; a fourth row’s menu has Pin to top disabled with “Up to 3 can be pinned. Unpin one first.”', 'ann-manage', { rs: { 'ann-manage': { pins: 'springformalticketsar,exec,notice', amenu: 'pop2' } } }, 'phone'],
    ['edge', 'A pop-up with very long text', 'The text scrolls inside the window; the buttons stay put.', 'home', null, 'phone', true],
    ['edge', 'A pop-up with an image', 'The second pop-up: its image above the text, the window still fitting the screen.', 'home', { mr: { i: 1 } }, 'tablet', true],
    ['edge', 'A banner at 120 characters', 'The banner text wraps inside the banner; the x and Read it stay on screen.', 'home', null, 'desktop'],
    ['edge', 'Exec-board-only and expired', 'The executive board’s announcement (and its pop-up) never shows for this member; the expired pop-up never shows either.', 'announcements', null, 'desktop'],
    ['edge', 'Scheduled in 15 minutes', 'The Scheduled tab: one announcement posting today at 10:45 AM.', 'ann-scheduled', null, 'phone'],
    ['new', 'No announcements', 'The Announcements page’s empty state, with no button; no banner area anywhere.', 'announcements', null, 'tablet'],
    ['new', 'Manage announcements: none yet', '“No announcements yet.” under the header’s green New announcement.', 'ann-manage', null, 'phone']
  ]);
  add('Events and the calendar', [
    ['busy', 'Fits your free time: 20', 'Your sign-ups and Fits your free time beside Month, each listing every item and scrolling inside its box.', 'events', { cal: { view: 'month' } }, 'desktop'],
    ['busy', 'Show: Fits your free time', 'List filtered to the 20 that fit, Service first, with the filter chip.', 'events', { cal: { view: 'list', show: 'fits' } }, 'phone'],
    ['busy', 'Show: Signed up', 'The 25 sign-ups, held spots and waiting-list places.', 'events', { cal: { view: 'list', show: 'signed' } }, 'tablet'],
    ['busy', 'Month: a day with 8 events', 'Thu, Mar 18 shows 3 then “5 more”; the day popover lists all 8.', 'events', { cal: { view: 'month', dayPop: 18 } }, 'desktop'],
    ['busy', 'Week: 4 events at 7:00 PM', 'Scroll to 7 PM on Wed, Mar 17: all 4 drawn side by side as slivers about 18px wide (too thin for words; each still opens its popover), so the clash shows. No “+3 more” chip. Clicking “Wed 17” in the header opens Day view.', 'events', { cal: { view: 'week', date: 17 } }, 'desktop'],
    ['busy', 'Day: a crowded hour', 'Wed, Mar 17 at 7 PM: all 4 side by side, each with its title, and no chip.', 'events', { cal: { view: 'day', date: 17 } }, 'tablet'],
    ['busy', 'Day: crowded hour on a phone', 'Scroll to 7 PM on Wed, Mar 17: 4 events side by side across the day’s width, each with its title.', 'events', { cal: { view: 'day', date: 17 } }, 'phone'],
    ['busy', 'Your sign-ups on a phone', 'View and filter: under Show, “Your sign-ups 25” and “Fits your free time 20”; choosing one shows only those events in the current view.', 'events', { cal: { view: 'list' }, overlay: 'cals' }, 'phone'],
    ['busy', 'Month on a short phone', 'Thu, Mar 18 has 8 entries: the titles that fit, then “+N”; every cell keeps its date and nothing runs under the tab bar.', 'events', { cal: { view: 'month' } }, 'phone'],
    ['busy', 'Fits your free time on a tablet', 'The two buttons in the page header before New event; Fits your free time opens a 360px popover under its button, the why line first, the rows scrolling inside, “Show on calendar” last.', 'events', { cal: { view: 'month' }, overlay: 'calfits' }, 'tablet'],
    ['busy', 'Week: a 3-day event', 'Spring getaway in Julian is one bar across Fri and Sat in the all-day row (it ends Sunday, next week).', 'events', { cal: { view: 'week', date: 26 } }, 'tablet'],
    ['busy', 'Month: a 3-day event', 'The getaway on Fri, Mar 26; on Sat and Sun only its title, no time and no “Day 2 of 3”, with a square left edge. Its popover from Sat says “Day 2 of 3, Fri, Mar 26 – Sun, Mar 28”; List still says “Day 2 of 3”.', 'events', { cal: { view: 'month', date: 26, pop: '27:SpringgetawayinJulian' } }, 'desktop'],
    ['busy', 'Week: an all-day event', 'Service day of action in the all-day row on Sat, Apr 10.', 'events', { cal: { view: 'week', date: 41 } }, 'desktop'],
    ['busy', 'List over several months', 'Day boxes from today on, many days, each with its counter; the multi-day event shows on each day.', 'events', { cal: { view: 'list' } }, 'tablet'],
    ['busy', 'A suggested event on the calendar', 'Fri, Mar 26 at 7 PM: Movie night on the lawn with a dashed border, title not bold; its popover says “Waiting for approval.” with only Open event.', 'events', { cal: { view: 'month', date: 26, sug: true } }, 'desktop'],
    ['busy', 'Closing queue: suggestions', '“Waiting for approval 2” above the tabs, oldest first; a row opens the event page with Approve and Decline….', 'closing', { rs: { closing: { sug: true } } }, 'desktop'],
    ['edge', 'An event with a 90-character title', 'The title wraps on the event page; three credit labels wrap onto lines.', 'event:x1', null, 'phone'],
    ['edge', 'An event in several places', 'An address with a note and a Zoom link with a note, each its own fact.', 'event:x3', null, 'desktop'],
    ['edge', 'Full, with 12 waiting', 'Full: Join waiting list, 12 waiting.', 'event:x4', null, 'tablet'],
    ['edge', 'Every status in a week', 'List from today: Checked in, a clash with the waiting list, Full, Signed up, Cancelled, No credit and a held spot, each on its row.', 'events', { cal: { view: 'list' } }, 'desktop'],
    ['edge', 'Checked in', 'The event page’s bar says you’re checked in at 8:02 AM; the List row has a Checked in label.', 'event:x7', null, 'phone'],
    ['edge', 'Calendar popover: checked in', 'Coffee with alumni’s popover: one line, a success “Checked in” label and “8:02 AM” after it.', 'events', { cal: { view: 'week', date: 15, pop: '15:Coffeewithalumni' } }, 'desktop'],
    ['edge', 'A cancelled event', 'Cancelled label and no sign-up action.', 'event:x8', null, 'desktop'],
    ['edge', 'An event with no credit', 'The credit line shows a default “No credit” label.', 'event:x9', null, 'tablet'],
    ['edge', 'A clash with Google Calendar', 'The clash with CS 210 lab named on the event page.', 'event:x10', null, 'phone'],
    ['edge', 'A repeating event, one date changed', '“Changed for this date only” and “This date was changed on its own”.', 'event:x11', null, 'desktop'],
    ['edge', 'No sign-ups yet', 'The sign-up list says “No one has signed up yet.”', 'event:x12', null, 'phone'],
    ['edge', 'No sign-ups yet, as the organiser', '“No one has signed up yet.” then a Share event link.', 'event:x12', { rs: { 'ev-x12': { org: true } } }, 'desktop'],
    ['edge', '100 sign-ups', 'Everyone on the sign-up list in the page, with your own row marked You; the box scrolls inside on desktop.', 'event:x6', null, 'desktop'],
    ['new', 'Month with no events', 'An empty month; Your sign-ups and Fits your free time say there’s nothing.', 'events', { cal: { view: 'month' } }, 'desktop'],
    ['new', 'List with no events', 'The List’s empty state on a phone.', 'events', { cal: { view: 'list' } }, 'phone'],
    ['new', 'Nothing fits your free time', 'Show: Fits your free time with nothing: “Nothing fits your free time in March.” and Show all events.', 'events', { cal: { view: 'list', show: 'fits' } }, 'tablet']
  ]);
  var ALL_COLS = 'status,cls,pos,pronouns,full,email,phone,bday,grad,natid,family,big,major,hometown,service,owes,last,tfa,bounces,missing';
  add('Members, officer table, family tree, profiles', [
    ['busy', 'Members: Cards', 'The directory as 600 cards, 50 to a page with Rows per page under them; the tabs count 417, 120 and 62.', 'roster', { rs: { roster: { view: 'cards' } } }, 'desktop'],
    ['busy', 'Members on a phone', 'The Actives list: every member on one page (no Show more); long lists never scroll sideways.', 'roster', null, 'phone'],
    ['busy', 'Officer table: Rows per page, All', 'All 600 rows in one table; the Name column stays put while the columns scroll.', 'members', { pg: { route: 'members', per: 'All', open: false } }, 'desktop'],
    ['busy', 'Officer table: every column, sorted by Service', 'Every column on, the table scrolling sideways inside its box; Service sorted most behind first.', 'members', { rs: { members: { cols: ALL_COLS, sort: 'service', dir: 'asc' } } }, 'desktop'],
    ['busy', 'Membership: everyday filters and filter rows', 'Status Active and PNM, Last signed in “Not in the last 30 days”, and Major and Family rows under More filters; the counter at 4 and the chips under the search.', 'members', { rs: { members: { overlay: 'filter', fStatus: 'Active/Potential New Member', fLast: 'Not in the last 30 days', frows: 'major~is empty~;family~is~Phoenix' } } }, 'desktop'],
    ['busy', 'Officer table: Edit… on 50 selected', 'The page’s 50 rows selected, “Select all 600” in the bulk bar, and the Edit 50 members dialog.', 'members', { rs: { members: { sel: 'page', overlay: 'bulkedit' } } }, 'desktop'],
    ['busy', 'Officer table on a phone', '600 members: 50 rows, then “50 of 615” and Show 50 more; the Filter and Columns buttons keep to one line.', 'members', null, 'phone'],
    ['busy', 'Invitations', '40 invitations with Show at All (40): every status label, the bouncing ones with Fix email.', 'members', { rs: { members: { tab: 'invitations', show: 'all' } } }, 'desktop'],
    ['busy', 'Removed', '12 removed, one with Account deleted and no Restore.', 'members', { rs: { members: { tab: 'removed' } } }, 'phone'],
    ['edge', 'Members: the directory', 'José Ñúñez-García, Zoë O’Connor-Łukasiewicz, a 40-character name and no pronouns; Mai Ng’s missing phone and email show “—”.', 'roster', null, 'desktop'],
    ['edge', 'Members: several positions', 'Wilhelmina holds 5 positions: her row shows Historian and a “+4” label, whose tooltip lists all 5; the same on her card and in the officer table.', 'roster', { rs: { roster: { q: 'Wilhelmina' } } }, 'desktop'],
    ['edge', 'Members: several positions on a phone', 'Wilhelmina’s row: Historian and “+4” on the right, never wrapping the name.', 'roster', { rs: { roster: { q: 'Wilhelmina' } } }, 'phone'],
    ['edge', 'Members on a phone', 'Long names wrap inside their row; initials for everyone without a photo.', 'roster', null, 'phone'],
    ['edge', 'Membership: bounces and empty cells', 'No labels under names, every row one height; José’s bouncing email in red and Yes under Email bounces; Mai’s empty cells show “—”.', 'members', { rs: { members: { cols: 'status,pos,email,phone,bday,major,bounces' } } }, 'desktop'],
    ['edge', 'Membership: read only to start', 'Values, not fields; Status then Name, alumni last; “Edit table” in the box header.', 'members', null, 'tablet'],
    ['edge', 'Membership: Edit table pressed', 'Every editable cell a field; no checkboxes; “Editing” and Done.', 'members', { rs: { members: { edit: '1' } } }, 'desktop'],
    ['edge', 'Membership: Littles type-ahead open', 'Typed “l”: PNMs first, then the rest by name; Enter picks the first.', 'members', { rs: { members: { edit: '1', cols: 'status,bigs,littles,pos,cls', ta: 'hp.littles', taq: 'l' } } }, 'desktop'],
    ['edge', 'Membership: a big chip’s menu', 'Official (checked) and Unofficial; an unofficial big has a dotted chip.', 'members', { rs: { members: { edit: '1', cols: 'status,bigs,littles,pos,cls', tam: 'df.bigs.bc', picks: 'df.bigs:bc/ns~unofficial' } } }, 'tablet'],
    ['edge', 'Membership: Bigs and Littles, read only', 'Names comma-separated, cut short with the full list in a tooltip; unofficial bigs marked.', 'members', { rs: { members: { cols: 'status,bigs,littles,pos,cls' } } }, 'desktop'],
    ['edge', 'What PNMs see', 'Two switches, off to start; the line says PNMs don’t see these until they’re on.', 'members', { rs: { members: { overlay: 'pnm' } } }, 'phone'],
    ['edge', 'Members: every account type a tab', 'Actives, Officers, PNMs, Associates, Half actives, Leave of absence, Bad standing, Alumni; what doesn’t fit goes under More.', 'roster', null, 'tablet'],
    ['edge', 'Members: Officers tab', 'Every position holder with their position label.', 'roster', { rs: { roster: { tab: 'Officers' } } }, 'phone'],
    ['edge', 'Members: a type with nobody', '“No associates this term.”, the tab kept with its 0.', 'roster', { rs: { roster: { tab: 'Associate', emptyType: true } } }, 'desktop'],
    ['edge', 'Members: a member picked', 'Photo, name, pronouns, status and position, PNM class, phone and email; nothing about families.', 'roster', { rs: { roster: { panel: 'pr' } } }, 'desktop'],
    ['edge', 'Members as a PNM sees it', 'Families and lines hidden: no Family tree button, no Family filter.', 'roster', { rs: { roster: { asPnm: true, overlay: 'filter' } } }, 'desktop'],
    ['edge', 'Invitations: a very long email', 'An 85-character bouncing address wraps in its row and never pushes the page sideways.', 'members', { rs: { members: { tab: 'invitations' } } }, 'phone'],
    ['edge', 'Family tree: a line 6 generations deep', 'Ben Carter’s line down to Thanh-Hương Lê-Nguyễn, six levels, chosen in the details panel.', 'family-tree', { rs: { 'family-tree': { sel: 'xe' } } }, 'desktop'],
    ['edge', 'Family tree: bigs in two families', 'José Ñúñez-García in the List view: two official bigs, Marco Bianchi (Redwood) and Nina Shah (Phoenix).', 'family-tree', { rs: { 'family-tree': { sel: 'xa', mode: 'list' } } }, 'tablet'],
    ['edge', 'Family tree: a family of one', 'The Lone Pine family: one line with one member, Ifeoma Adébáyọ̀-Okonkwo.', 'family-tree', { rs: { 'family-tree': { view: 'family', fam: 'Lone Pine' } } }, 'desktop'],
    ['edge', 'Families', 'Four families, Lone Pine with 1 line and 1 member.', 'families', null, 'phone'],
    ['edge', 'Profile: every field hidden from others', 'Wilhelmina’s profile as a member sees it: no pronouns, birthday or chapter fields she keeps private; About shows only the PNM class.', 'profile:xh', { role: 'member' }, 'desktop'],
    ['edge', 'Profile: long About values and 5 positions', 'A long major, a 58-letter hometown with no spaces and a long address wrap; 5 position labels and 5 rows in Positions.', 'profile:xh', null, 'phone'],
    ['edge', 'Your profile: a 40-character name', 'Maximiliana-Josefina Okonkwo-Vandenbergh with no photo and no pronouns: the name wraps under the initials.', 'profile:ak', null, 'phone'],
    ['new', 'Members: only the admin', 'One Active and empty PNMs and Alumni tabs.', 'roster', null, 'phone'],
    ['new', 'Officer table: only the admin', 'One row, 1 member, no pagination left to page.', 'members', null, 'desktop'],
    ['new', 'Invitations: none yet', 'The empty state with Invite someone.', 'members', { rs: { members: { tab: 'invitations' } } }, 'tablet'],
    ['new', 'Removed: no one', '“No one has been removed.”', 'members', { rs: { members: { tab: 'removed' } } }, 'tablet'],
    ['new', 'Family tree: no families', '“No family tree yet”, with how to add a big.', 'family-tree', null, 'phone'],
    ['new', 'Families: none yet', 'Only No family, with 0 lines; New family to start one.', 'families', null, 'desktop']
  ]);
  add('Forms and dialogs', [
    ['edge', 'Edit profile: every error at once', '“Fix 4 problems before saving.” listing each as a link, and each message under its field (first name, last name, phone: “Enter a phone number with 10 digits, like 619 555 0134.”, major).', 'profile-edit', { rs: { 'profile-edit': { errs: true } } }, 'desktop']
  ]);
  add('Requirements, tasks, money, leaderboards', [
    ['busy', 'Reports: the report card', 'All 12 requirements split by members on pace and behind (Workshops all red, Campus service all green); Who’s behind shows 8 of 352 with +N labels; Money and Profiles boxes full.', 'reports', null, 'desktop'],
    ['busy', 'Reports on a phone', 'Spring 2027 box first, then Requirements and Who’s behind (5, Copy emails and phones as its first row); nothing scrolls sideways but the tabs.', 'reports', null, 'phone'],
    ['busy', 'Reports: Member progress', '12 requirement columns scroll sideways under the sticky Member column; Behind on first; the Chapter totals row; Owes for a money officer.', 'reports', { rs: { reports: { tab: 'progress' } } }, 'tablet'],
    ['busy', 'Reports: Behind on something', 'Show set to Behind on something (352); the box header says 352 members; Copy emails and Copy phones copy all 352.', 'reports', { rs: { reports: { tab: 'progress', show: 'behind' } } }, 'desktop'],
    ['busy', 'Reports: Profiles', '21 missing fields with which ones, 13 email bounces; 10 rows each then Show all.', 'reports', { rs: { reports: { tab: 'profiles' } } }, 'desktop'],
    ['new', 'Reports on day one', 'No requirements yet (with Set requirements); no Who’s behind or chart; the summary boxes read 0 and $0.00.', 'reports', null, 'desktop'],
    ['new', 'Reports: Member progress and Profiles, empty', 'Member progress: No requirements yet. Profiles: both boxes say nothing needs fixing.', 'reports', { rs: { reports: { tab: 'profiles' } } }, 'phone'],
    ['new', 'Reports: Custom reports, none saved', 'Ready-made reports, and Saved reports: No saved reports yet.', 'reports', { rs: { reports: { tab: 'custom' } } }, 'tablet'],
    ['edge', 'Reports: Profiles with long names and addresses', 'A 41-character name and a very long email wrap inside their rows; Mai Ng is missing four fields.', 'reports', { rs: { reports: { tab: 'profiles' } } }, 'phone'],
    ['busy', 'Requirements', 'All 12 requirements, Can’t meet and Behind first, the summary adding up to 12; 15 tasks to do with every status.', 'tasks', null, 'desktop'],
    ['busy', 'Requirements on a phone', 'Nothing scrolls sideways (it did by 8px in every set): the tab row scrolls inside its column.', 'tasks', null, 'phone'],
    ['busy', 'Manage requirements › Tasks', 'Lists 6 tasks you set and the term’s dues task, each counting “412 of 476 done”; New task is the header’s green button.', 'requirements', { rs: { requirements: { tab: 'tasks' } } }],
    ['busy', 'Requirements (officer)', '12 requirements; the eight colors repeat; Behind counts in the hundreds.', 'requirements', null, 'desktop'],
    ['busy', 'One requirement: Service', '476 members owe it, 50 a page, least done first; the summary column’s figures in the hundreds.', 'req', null, 'desktop'],
    ['busy', 'Service: Credit tab', '1,912 credits, 50 a page, event credit and hand credit with notes.', 'req', { rs: { req: { tab: 'credit' } } }],
    ['busy', 'Who’s done (officers)', '476 members, 41 overdue, 12 waiting, with pagination.', 'task-members'],
    ['busy', 'What I owe', '6 things owed with a $295.00 total, a 6-row History and five due dates.', 'owe', null, 'desktop'],
    ['busy', 'Money: Who owes what', '60 members owe $7,106.00, every one on the page; the summary column in the thousands, and Owed in all is the table’s total.', 'money', null, 'desktop'],
    ['busy', 'Leaderboards', 'About 540 members ranked, 50 a page with Rows per page; 12 board tabs.', 'leaderboards', null, 'desktop'],
    ['busy', 'Leaderboards on a phone', 'Every member on one page, the member’s own row included; the 12 board tabs scroll sideways.', 'leaderboards', null, 'phone'],
    ['busy', 'Leaderboards grouped by PNM class', 'One row per PNM class, ranked by average; the chip “Grouped by PNM class”.', 'leaderboards', { rs: { leaderboards: { group: true } } }, 'tablet'],
    ['busy', 'Leaderboards: 12 tabs on a tablet', 'The tabs that fit, then More; its menu lists the rest with nothing cut off. Filter sits on the title row at its right end, never alone on a row under the tabs.', 'leaderboards', null, 'tablet'],
    ['busy', 'Leaderboards: a tab from the More menu', 'Picking Workshops makes it current; it takes the row’s last place and the tab that was there moves into More.', 'leaderboards', { rs: { leaderboards: { req: 'Workshops' } } }, 'desktop'],
    ['busy', 'Leaderboards: a task’s board', 'Filter › Task “Sign the risk waiver”: no tab is current, the box is headed with the task, Done on is earliest first, and those who haven’t done it share the last rank with “Not yet”. Group by PNM class is disabled.', 'leaderboards', { rs: { leaderboards: { task: 'Sign the risk waiver', overlay: 'filter' } } }, 'desktop'],
    ['edge', 'Requirements', 'The summary says 2 on pace · 3 behind: the Interviews counter (no target) is neither, so the counts add up to the 5 with a target. Met exactly (15h of 15h), far over (9 of 6 events), can’t meet, 0 of 12 attended, a 60-character requirement; every task label, one overdue by 30 days, a title with no spaces.', 'tasks', null, 'desktop'],
    ['edge', 'Requirements on a phone', 'Long task titles wrap, labels sit on their own line, nothing scrolls sideways.', 'tasks', null, 'phone'],
    ['edge', 'Requirements (officer)', 'A 60-character requirement, a percentage at 100%, a counter with nothing required, 1,284 behind.', 'requirements', null, 'desktop'],
    ['edge', 'One requirement: Service', 'Progress at 150% and 8,560%, an adjusted member, a 40-character name; the bars stop at full.', 'req', null, 'desktop'],
    ['edge', 'Service: Credit tab on a phone', 'A note with no spaces, 1,280h of hand credit, a 90-character event title.', 'req', { rs: { req: { tab: 'credit' } } }, 'phone'],
    ['edge', 'What I owe', 'Amounts over $1,000, a 70-character fee name (its due date stays on one line), a −$1,000.00 payment.', 'owe', null, 'desktop'],
    ['edge', 'Money: Who owes what', '$2,695.00 owed by one member, a $1,180.50 store order, $0.01 owed.', 'money', null, 'desktop'],
    ['edge', 'Record payment for more than is left on its charge', 'Refused under the amount, naming the charge, even though Jordan owes more on another: HQ never records a credit, so there’s no negative balance.', 'money-member', { rs: { 'money-member': { overlay: 'payover' } } }],
    ['edge', 'Edit Service: a duration typed every way', '600m, 15:30, 15.5h, 1.5 and “12 hours 30 min”, each read in words under its field.', 'req-form-edit', null, 'phone'],
    ['edge', 'Leaderboards', 'A 40-character name, everyone at 0h sharing one rank, a 60-character board tab.', 'leaderboards', null, 'phone'],
    ['new', 'Requirements', '“You don’t owe any requirements this term.” with no summary, and “No tasks right now.”', 'tasks'],
    ['new', 'Manage requirements › Tasks', '“You haven’t set any tasks this term.” with New task.', 'requirements', { rs: { requirements: { tab: 'tasks' } } }],
    ['new', 'Requirements (officer)', 'The empty state, “No requirements yet”, with New requirement.', 'requirements'],
    ['new', 'What I owe', '“You don’t owe anything”, and History with one muted row, “Nothing yet this term or last.”', 'owe'],
    ['new', 'Money', 'Nobody owes anything; Dues and fees, Ledger and Budgets each show their empty state.', 'money', null, 'desktop'],
    ['new', 'Leaderboards', 'The empty state: the list-ordered icon, “No leaderboards yet”, “A leaderboard shows for each requirement once officers add one.” and Add a requirement (it opens the requirement form); no tabs and no Filter.', 'leaderboards', null, 'desktop'],
    ['new', 'Leaderboards as a member', 'The same empty state without Add a requirement.', 'leaderboards', { role: 'member' }, 'phone']
  ]);
  add('Forms and dialogs', [
    ['edge', 'New requirement: every error at once', 'No name, “1:75” and “15 hrs and a half” as amounts, “five hours” as the cap; the flash lists all 4.', 'req-form', null, 'desktop']
  ]);
  add('Shared files, stored files, blog', [
    ['busy', 'Shared files: list', '“Files 80” in the header; the table holds all 80 with their kinds and dates; one says No longer available.', 'files', null, 'desktop'],
    ['busy', 'Manage shared files: 80', 'The same 80 with a grip and a “…” on every row; New folder and Add file in the header. No folders in this data set.', 'files-manage', null, 'desktop'],
    ['edge', 'Manage shared files: Move to… on a phone', 'A sheet listing every folder, indented under its parent; “Here now” on Shared files; Move here enabled once Rush week is chosen.', 'files-manage', { rs: { 'files-manage': { overlay: 'move', mvid: 'f2', mvto: 'rush' } } }, 'phone'],
    ['busy', 'Shared files: large icons', 'Tiles with thumbnails for docs, sheets, slides, PDFs, images and links; the kind icon where there’s no thumbnail.', 'files', { rs: { files: { view: 'grid' } } }, 'tablet'],
    ['busy', 'Shared files: a preview', 'The preview opens at file 21; “21 of 78” (the two files that no longer open are skipped); Previous and Next move through them all.', 'files', { rs: { files: { overlay: 'preview', pv: 'fb12' } } }, 'desktop'],
    ['busy', 'Stored files', '“2,000 files”; the meter says Near the limit, 8.6 of 10 GB, 86% used; By kind adds up; rows page with Rows per page (25, 50 or 100, no All).', 'sys:files', null, 'desktop'],
    ['busy', 'Stored files on a phone', '2,000 files: 50 rows, then “50 of 2,000” and Show 50 more; no Rows per page.', 'sys:files', null, 'phone'],
    ['busy', 'System page: File storage', '“File storage is 86% used” in the needs-a-look flash; Files stored says Near the limit with the cost line; the No record row counts the stray uploads.', 'sys:system', null, 'tablet'],
    ['busy', 'Blog feed', '60 posts in 12 categories; the featured post first; 20 load at a time as you scroll, then “That’s every post.”', 'blog', null, 'desktop'],
    ['busy', 'Blog: Filter with 12 categories', 'The phone’s filter sheet lists every category and the archive’s nine months.', 'blog', { rs: { blog: { overlay: 'filter', dd: 'fcat' } } }, 'phone'],
    ['busy', 'Blog archive: one month', 'The archive on the right; November 2026 chosen shows its 8 posts and the Month chip.', 'blog', { rs: { blog: { fmonth: '2026-11', batch: 2 } } }, 'desktop'],
    ['edge', 'Shared files: awkward names', 'A 60-character name with no spaces breaks onto two lines; a 91-character name stops at two lines; long “Added by” names wrap.', 'files', null, 'phone'],
    ['edge', 'Shared files: a link with no preview image', 'The preview’s card has no image: the site line and title take the full width.', 'files', { rs: { files: { overlay: 'preview', pv: 'fx2' } } }, 'tablet'],
    ['edge', 'Add file: a Drive file outside the chapter’s Drive', 'The check passes with the warning “This file isn’t in the chapter’s Drive.” and Add file stays enabled.', 'files', { rs: { files: { overlay: 'add', afm: 'link', afl: 'okext', aff: 'pdfx', afurl: 'https://drive.google.com/file/d/1Lm4Xo/view' } } }, 'desktop'],
    ['edge', 'Shared files: a file that no longer opens', 'Filtered to No longer available: the danger label, no link, and the line telling officers how to fix it.', 'files', { rs: { files: { fst: '2' } } }, 'desktop'],
    ['edge', 'Stored files: awkward records', 'Sorted by Size, smallest first: a 0 KB file and a 60-character file name with no record come first; the name wraps in the table.', 'sys:files', { rs: { 'stored-files': { sort: 'size', dir: 'asc' } } }, 'desktop'],
    ['edge', 'Blog post: long title, no cover, 20 tags, 40 comments', 'The title wraps, no cover space is left, the tags wrap in rows, and the comments run long with replies indented.', 'blog-post:xb1', null, 'desktop'],
    ['edge', 'Blog post: comments turned off', '“Comments are off for this post.” in place of the comment box; no Comment button, the count (3: the 2 comments and a reply made before) shown as plain muted text after the icon.', 'blog-post:xb2', null, 'phone'],
    ['edge', 'Blog post: the count includes replies', 'The Comment button and the Comments counter show the same number, replies included.', 'blog-post:xb1', null, 'desktop'],
    ['edge', 'Blog: an author with a long name', 'The author page’s heading and bio with a 31-character hyphenated name.', 'blog-author:pr', null, 'phone'],
    ['new', 'Shared files: nothing yet', 'The empty state “No shared files yet” under the green Add file.', 'files', null, 'phone'],
    ['new', 'Blog: no posts', '“No posts yet” with Write a post; no Archive box; Your drafts holds nothing.', 'blog', null, 'desktop'],
    ['new', 'Blog: no posts, Filter on a phone', 'The filter sheet has no Month select.', 'blog', { rs: { blog: { overlay: 'filter' } } }, 'phone'],
    ['new', 'Stored files: nearly empty', 'Five records: the logo, the admin’s photo and three backups; most kinds at 0; the meter says “1.8 MB of 10 GB”, never “0.00 GB”.', 'sys:files', null, 'phone'],
    ['new', 'System page: small file storage', 'File storage’s Files stored meter says “1.8 MB of 10 GB”.', 'sys:system', null, 'desktop']
  ]);
  add('Forms and dialogs', [
    ['edge', 'New announcement: every error at once', 'Banner and pop-up sections open; the flash “Fix 5 problems before posting.” lists each; no text (“Write the announcement before posting it.”), no account type ticked, a 128-character banner, no Until date, no pop-up title.', 'announcement-form', { rs: { 'announcement-form': { errs: true, bn: true, pop: true, aud: 'types', types: '' } } }, 'desktop'],
    ['edge', 'A sheet with the keyboard up', 'Rename file on a phone: the sheet sits above the keyboard with Save pinned over it; the 60-character name fills the field.', 'files', { rs: { files: { overlay: 'rename', rnName: 'Spring_2027_service_hours_master_spreadsheet_FINAL_v12_copy2', rnDrive: 'Spring_2027_service_hours_master_spreadsheet_FINAL_v12_copy2.xlsx' } } }, 'phone']
  ]);
  add('Forms and dialogs', [
    ['edge', 'Event form: every error at once', 'No title, the end before the start, a series that ends too soon (“Pick an end date after the first one.”), check-in under 30 minutes and an audience clash, all shown together.', 'event-form', null, 'desktop'],
    ['edge', 'Event form on a phone', 'The same errors in one column; Find a time says nobody has connected Google Calendar.', 'event-form', null, 'phone']
  ]);

  function href(x) {
    var q = 'data=' + x[0] + '&fresh' + (x[5] ? '&size=' + x[5] : '') + (x[6] ? '' : '&popups=seen') + (x[4] ? '&s=' + encodeURIComponent(JSON.stringify(x[4])) : '');
    return '#demo/' + x[3] + '?' + q;
  }
  function all() { var out = []; GROUPS.forEach(function (g) { g[1].forEach(function (x) { out.push({ group: g[0], row: x, href: href(x) }); }); }); return out; }
  function doc() {
    var n = 0, list = all();
    return '<div class="doc qa-doc"><h1 class="doc-h1">QA scenarios</h1><p class="doc-lead">Placeholder data only. Each Open link sets the test data for the demo.</p>' +
      '<p class="t-small muted">' + list.length + ' scenarios. Typical is the demo’s everyday data; Busy is a big chapter mid-term, New chapter is day one, Edge cases holds the awkward values. Open sets the data set (and the width where it matters) and starts the demo fresh at that screen; switch back with Test data in the demo’s top bar.</p>' +
      GROUPS.filter(function (g) { return g[1].length; }).map(function (g) {
        return '<h2 class="doc-h2">' + esc(g[0]) + ' ' + U.counter(g[1].length) + '</h2>' + U.box({ body: g[1].map(function (x) {
          var i = n++;
          return '<div class="row qa-row"><div class="qa-set">' + U.lbl(x[0] === 'busy' ? 'accent' : x[0] === 'edge' ? 'attention' : '', SET_LABEL[x[0]]) + '</div>' +
            '<div class="row-main"><div class="row-title">' + esc(x[1]) + (x[5] ? ' <span class="t-small muted">· ' + esc(x[5][0].toUpperCase() + x[5].slice(1)) + '</span>' : '') + '</div><div class="row-meta">' + esc(x[2]) + '</div></div>' +
            '<div class="qa-open">' + U.btn('Open', { icon: 'play', act: 'qa-open:' + i, aria: 'Open: ' + x[1] + ', ' + SET_LABEL[x[0]] }) + '</div></div>';
        }).join('') });
      }).join('') + '</div>';
  }
  return { add: add, all: all, doc: doc, href: function (i) { var l = all()[i]; return l ? l.href : null; }, SET_LABEL: SET_LABEL };
})();
