/* The clickable demo: HQ with placeholder data, at phone, tablet or desktop width, light or dark. */
window.DEMO = (function () {
  var D = window.DATA, U = window.U, I = window.I, SCR = window.SCR, esc = U.esc;
  var SIZES = { phone: [390, 844], tablet: [768, 1024], desktop: [1280, 800] };
  var stage, device, panel, noteEl, timer, fupTimer;
  var S;
  function fresh() {
    return {
      size: 'phone', theme: 'light', role: 'officer', route: 'home', params: {}, stack: [],
      overlay: null, toast: null, note: null,
      srch: { q: '', sel: 0, all: null }, navMini: false,
      my: { e1: 'none', e2: 'none', e3: 'held', e4: 'signed', e5: 'waiting', e6: 'none', e7: 'signed', e8: 'none' },
      eventsTab: 'upcoming', rosterTab: 'Active', q: '', filtered: false, closed: false,
      decisions: D.attendance.map(function (a) { return a.d; }),
      check: { mode: '', tab: 'all', saves: 0 }, imp: { step: 1, file: 'none', tab: 'all' },
      ticked: false, signinError: false, backup: false, onb: 1, unread: 3, ntab: 'unread', fview: 1, waitAsk: false, loading: null,
      // unread: the bell's badge, what's new since the last visit to the notifications page (visiting clears it).
      // nt: the notifications page (read overrides, what was done from a row, the open "…" menu, what the Unread tab listed when opened).
      nt: { read: {}, done: {}, menu: null, snap: null },
      // hc: the home page's blocks (order, hidden) and Customize home (the open "…" menu, the block picked up with the keyboard).
      hc: { order: null, hidden: [], menu: null, picked: null },
      // Events: view null opens List on phones and Month on tablet and desktop; date is the period's anchor day (day numbers of March 2027).
      cal: { view: null, date: 15, sel: 15, hidden: [], pop: null, dayPop: null, over: {}, show: 'all', early: false, sumHidden: false }, gc: 'connected', gcAuto: true, gcState: 'connected',
      rs: {},
      set: { google: 'connected', tf: 'optional', rec: true, push: 'off', over: {}, flash: null, ticked: false, unsub: 'off' }
    };
  }
  S = fresh();
  // The test data set (js/testdata.js): remembered with the size and theme; ?data=busy|new|edge on the address chooses one.
  var DATASET = 'typical';
  try { var saved = JSON.parse(localStorage.getItem('app-design-file:demo-view') || 'null'); if (saved) { S.size = saved.size || S.size; S.theme = saved.theme || S.theme; DATASET = saved.data || DATASET; } } catch (e) { /* no storage */ }
  function remember() { try { localStorage.setItem('app-design-file:demo-view', JSON.stringify({ size: S.size, theme: S.theme, data: DATASET })); } catch (e) { /* no storage */ } }
  // Switching sets: the data changes under the demo, so everything that remembered the old data starts again (sign-ups,
  // notifications read, banners closed, each screen's state). The screen stays; the set's pop-ups open, as on opening HQ.
  function setData(name, opt) {
    opt = opt || {};
    DATASET = window.TD ? TD.apply(name) : 'typical';
    var keep = { size: S.size, theme: S.theme, role: S.role, route: S.route, params: S.params, stack: S.stack, navMini: S.navMini };
    S = fresh(); for (var k in keep) S[k] = keep[k];
    S.my = {}; D.events.forEach(function (e) { S.my[e.id] = e.my; });
    D.events.concat(D.past).forEach(function (e) { knowTarget('event:' + e.id); }); (D.calOnly || []).forEach(function (e) { knowTarget('event:' + e.id); }); // the set's events and links can be opened by address
    D.links.forEach(function (l, i) { knowTarget('link' + i); });
    S.unread = window.TD ? TD.get('unread', 3) : 3;
    if (D.unread != null) S.unread = D.unread;
    if (window.TD && TD.get('popups.open') && window.BLOG && BLOG.mustCount()) S.mr = { i: 0 };
    if (S.route === 'notifications') openNotifications();
    if (S.route === 'search') S.rs.search = { q: window.TD ? TD.get('search.q', 'an') : 'an' };
    remember();
    if (!opt.quiet) { syncHash(true); render(false); }
  }

  /* ---------- Routes ---------- */
  var JUMPS = [
    ['Member', [['Home', 'home'], ['Events', 'events'], ['Event: open, with a clash', 'event:e1'], ['Event: full', 'event:e2'], ['Event: a spot held for you', 'event:e3'], ['Event: on the waiting list', 'event:e5'], ['Event: linked', 'event:e6'], ['Event: sign-ups locked', 'event:e7'], ['Events: List', 'calview:list'], ['Events: Day', 'calview:day'], ['Events: Week (3 days on a phone)', 'calview:week'], ['Events: Month', 'calview:month'], ['Your settings', 'settings'], ['Your settings: Account', 'set-account'], ['Your settings: Notifications', 'set-notifications'], ['Your settings: Google Calendar', 'gcal'], ['Your settings: Privacy', 'set-privacy'], ['Members', 'roster'], ['Your profile', 'profile:ak'], ['Another member', 'profile:hp'], ['Requirements', 'tasks'], ['Announcements', 'announcements'], ['Notifications', 'notifications'], ['Customize home', 'customize'], ['Shared files', 'files']]],
    ['Officer', [['Closing queue', 'closing'], ['Close event', 'close:p1'], ['Import a spreadsheet', 'import'], ['Chapter settings', 'chapter']]],
    ['Events', [['New event', 'event-form'], ['Edit event', 'ev:edit-form'], ['Event: as its organiser', 'ev-org'], ['Event: ended, submit attendance', 'ev-member'], ['Carpools', 'carpools'], ['Closing queue', 'closing'], ['Share a calendar', 'cal-share']]],
    ['Sign-in and account', [['Sign in', 'signin'], ['Two-step setup', 'setup-2fa'], ['Backup codes', 'backup-codes'], ['Invitation', 'invite'], ['Onboarding', 'onboarding'], ['Unsubscribe page (from an email)', 'unsubscribe'], ['About', 'about'], ['Privacy notice', 'privacy']]],
    ['Group email, files and minutes', [['Group email', 'group-email'], ['New email', 'email-new'], ['A group email that was sent', 'email-sent'], ['Shared files', 'files'], ['Shared files: a folder two levels down', 'files:flyers'], ['Manage shared files', 'files-manage'], ['Meeting minutes on an event', 'meeting']]],
    ['Messages (off at launch)', [['Messages', 'messages'], ['A chat', 'messages:jl'], ['Message reports', 'msg-reports'], ['A report', 'msg-report:r1']]],
    ['Announcements and the blog', [['Announcements', 'announcements'], ['Manage announcements', 'ann-manage'], ['New announcement', 'announcement-form'], ['Manage announcements: scheduled', 'ann-scheduled'], ['Pop-ups on opening HQ', 'mustread'], ['Search results page', 'search'], ['Blog: an author’s page', 'blog-author:jl'], ['Blog (built in milestone 4)', 'blog'], ['A blog post', 'blog-post:b1'], ['Write a post', 'blog-editor'], ['A post waiting for approval', 'blog-post:b7'], ['A post sent back', 'blog-editor:b9'], ['Chapter settings: Blog', 'ch-blog']]],
    ['Free time, setup', [['Free time', 'free-time'], ['Create event: when they’re free', 'event-heat'], ['Setup checklist', 'setup'], ['Admin home during setup', 'setup-home']]],
    ['Family tree', [['Family tree', 'family-tree'], ['Everyone in a family', 'family-members'], ['Manage families', 'families'], ['A family', 'family-form']]],
    ['Check-in, forms, store, reports', [['Check-in screen (organiser)', 'checkin-screen'], ['Check-in page (member)', 'checkin-page'], ['Check in with a photo', 'checkin-photo'], ['Form editor', 'form-editor'], ['A task with a form', 'task-form'], ['Fill in the form', 'form-answer'], ['Approve a submission', 'submission'], ['Store', 'store'], ['Store item', 'store-item'], ['Store orders (whoever runs the store)', 'store-orders'], ['Reports', 'reports'], ['A report', 'report'], ['Attendance across events', 'report-attendance'], ['Chapter settings: Check-in', 'chapter-group']]],
    ['Groups, positions, permissions', [['Groups and positions', 'groups'], ['A group (Service Team)', 'group:service'], ['A position (Treasurer)', 'position'], ['Assign positions for this term', 'groups-assign'], ['Permissions', 'permissions'], ['A role', 'role'], ['Grant a role', 'grant-form'], ['Your permissions', 'my-permissions'], ['Hand-over task', 'handover']]],
    ['Money', [['What I owe', 'owe'], ['Money: who owes what', 'money'], ['A member’s account', 'money-member'], ['Setting dues', 'money-dues-form'], ['Late fees', 'money-late-fees'], ['A budget', 'money-budget']]],
    ['Requirements, credit and tasks', [['Manage requirements', 'requirements'], ['New requirement', 'req-form'], ['Edit a requirement', 'req-form-edit'], ['One requirement: progress, credit, targets', 'req'], ['One member on a requirement', 'req-member'], ['Percentage targets', 'req-pct'], ['Chapter settings: Requirements', 'req-settings'], ['Requirements', 'tasks'], ['A task to tick off', 'task'], ['New task', 'task-new'], ['Completion (officers)', 'task-members'], ['Leaderboards', 'leaderboards']]],
    ['Members and access', [['Membership', 'members'], ['A member’s profile (officer)', 'profile:jl'], ['Edit someone’s profile', 'mprofile-edit'], ['Graduation order', 'stages'], ['Profile fields', 'profile-fields'], ['A profile field', 'profile-field'], ['Set a new password (after a reset)', 'reset-page'], ['Change sign-in email: the emails', 'email-change-mail'], ['Change sign-in email: the link', 'email-changed']]],
    ['Chapter and system admin', [['Chapter settings', 'chapter'], ['Chapter settings: General', 'ch-general'], ['Chapter settings: Menu', 'ch-menu'], ['Chapter settings: Terms', 'ch-terms'], ['Chapter settings: What carries over to a new term', 'ch-start'], ['Chapter settings: Account types', 'ch-types'], ['Chapter settings: Profile fields', 'profile-fields'],['Chapter settings: Calendars', 'ch-calendars'], ['Chapter settings: New calendar', 'ch-calendar'], ['Chapter settings: Add subscribed calendar', 'ch-subscribe'], ['Chapter settings: Subscribed calendar', 'ch-subcal'], ['Audit log', 'audit'], ['Help', 'help'], ['Report a bug', 'bug']]],
    ['System admin login', [['Sign in', 'sys:signin'], ['System page', 'sys:system'], ['Stored files', 'sys:files'], ['Admins', 'sys:admins'], ['System admins', 'sys:sysadmins'], ['Feature switches', 'sys:switches'], ['A feature switch (its page on phones)', 'sys:sw.blog'], ['Settings', 'sys:settings'], ['Name and logo', 'sys:set.name']]],
    ['APOonline features', [['New event: volunteering and extra credit (People)', 'event-form'], ['Event: Volunteer to chair', 'ev-volunteer'], ['Close event: chair and driver credit', 'close:p1'], ['Your settings: This week’s events', 'set-notifications'], ['The Sunday email', 'week-email'], ['Leaderboards: grouped by PNM class', 'lb-classes'], ['Groups and positions: empty positions', 'groups'], ['Assign positions', 'groups-assign'], ['Profile fields: National ID, Graduation class', 'profile-fields'], ['Edit profile', 'profile-edit']]]
  ];
  var PLACEHOLDER = {
    link0: ['Chapter website', 'external-link'], link1: ['Discord', 'external-link'], link2: ['Service hour form', 'external-link']
  };
  // A sidebar link (the chapter's own, from data.js or a test data set) opens the placeholder page with its name.
  function ph(r) { if (PLACEHOLDER[r]) return PLACEHOLDER[r]; var m = /^link(\d+)$/.exec(r); return m && D.links[+m[1]] ? [D.links[+m[1]], 'external-link'] : null; }

  function eventMy(id) {
    var e = D.events.filter(function (x) { return x.id === id; })[0];
    var p = D.past.filter(function (x) { return x.id === id; })[0];
    if (p) return id === 'p1' ? (S.closed ? 'closed' : 'to-close') : 'closed';
    var only = (D.calOnly || []).filter(function (x) { return x.id === id; })[0];
    if (!e && only) return only.my === 'notopen' ? 'notopen' : 'none';
    if (!e) return null; // not in this test data set: the event page says it doesn't exist
    var my = S.my[id];
    if (S.loading === id) return 'loading';
    if (my === 'signed' || my === 'waiting' || my === 'held' || my === 'checkedin') return my;
    if (e.locked) return 'locked';
    if (e.signed >= e.cap) return 'full';
    return 'none';
  }
  function evMerge(st, x, keepOverlay) { for (var k in x || {}) if (keepOverlay || k !== 'overlay') st[k] = x[k]; return st; }
  function screen() {
    var r = S.route, p = S.params, ov = S.overlay;
    var ctx = { size: S.size, theme: S.theme, viewport: true, demo: true, role: S.role, unread: S.unread, vh: SIZES[S.size][1], menu: S.rs['ch-menu'] || null, msgs: S.msgs = S.msgs || /^(messages|msg-reports?)$/.test(r), dock: S.dock, navMini: S.navMini, inSetup: !!D.inSetup };
    var id = r, st = {};
    switch (r) {
      case 'home': st = evMerge({ order: S.hc.order, hidden: S.hc.hidden, hcMenu: S.hc.menu, picked: S.hc.picked, overlay: ov === 'customize' ? 'customize' : null }, S.rs.home); break; // + My progress's sort (S.rs.home.psort, pmenu)
      case 'events': st = { view: S.cal.view, show: S.cal.show, early: S.cal.early, sumHidden: S.cal.sumHidden, date: S.cal.date, sel: S.cal.sel, hidden: S.cal.hidden, over: S.cal.over, pop: S.cal.pop, dayPop: S.cal.dayPop, overlay: ov === 'cals' || ov === 'color' || ov === 'calmine' || ov === 'calfits' ? ov : null, colorCal: S.cal.colorCal, gc: S.gc === 'none' ? false : true, gAuto: S.gcAuto, sug: S.cal.sug, gives: p.id || null }; break;
      case 'event': st = { id: p.id, my: eventMy(p.id), overlay: ov === 'waitsheet' || ov === 'linked' || ov === 'reopen' || ov === 'addcal' ? ov : ov && ov.indexOf('ev-') === 0 ? ov.slice(3) : null, ask: S.waitAsk, attended: false, calPR: true, gcal: S.gc === 'none' ? 'none' : S.gcAuto ? 'auto' : 'manual', gAdded: !!(S.gAdded && S.gAdded[p.id]) }; evMerge(st, S.rs['ev-' + p.id]);
        var evd = D.events.concat(D.calOnly || []).filter(function (x) { return x.id === p.id; })[0]; if (evd && evd.cancelled) st.cancelled = true; // an event's own state (test data: Edge cases)
        break;
      case 'gcal': st = { state: S.gc === 'none' ? 'none' : S.gcState, auto: S.gcAuto, overlay: ov === 'disconnect' ? 'disconnect' : null }; break;
      case 'settings': st = { tf: S.set.tf, push: S.set.push, gc: S.gc !== 'none', rec: S.set.rec, google: S.set.google, flash: S.set.flash }; break;
      case 'set-account': st = { google: S.set.google, tf: S.set.tf, flash: S.set.flash, overlay: ['gdisc', 'tfchange', 'tfsetup', 'tfcodes', 'tfoff'].indexOf(ov) >= 0 ? ov : null }; break;
      case 'set-password': st = { mode: p.id === 'set' ? 'set' : 'change' }; break;
      case 'set-codes': st = { ticked: S.set.ticked }; break;
      case 'set-tfsetup': st = { fresh: p.id === 'new' }; break;
      case 'set-notifications': st = { push: S.set.push, over: S.set.over }; break;
      case 'set-privacy': st = evMerge({ rec: S.set.rec }, S.rs['set-privacy']); break;
      case 'unsubscribe': st = { state: S.set.unsub, kind: S.set.unsubKind }; break;
      case 'roster': st = evMerge({ tab: S.rosterTab, q: S.q, filtered: S.filtered, overlay: ov === 'filter' ? 'filter' : null }, S.rs.roster); break; // S.rs.roster: the List or Cards view (rs:roster:view)
      case 'profile': st = { id: p.id || D.me }; if (st.id !== D.me && SCR.S.memberProfile) { id = 'memberProfile'; var rp0 = S.rs.profile || {}; for (var k0 in rp0) st[k0] = rp0[k0]; st.id = p.id; } break;
      case 'profile-edit': st = evMerge({ overlay: ov === 'crop' ? 'crop' : null }, S.rs['profile-edit']); break; // + who-can-see menus (members.js)
      case 'notifications': st = evMerge({ read: S.nt.read, done: S.nt.done, menu: S.nt.menu, snap: S.nt.snap }, S.rs.notifications); break; // snap: new this visit; S.rs: the filter (this visit only)
      case 'files': case 'files-manage': st = evMerge({ folder: p.id || '' }, S.rs[r], true); break; // comms.js draws them; files:<folder> opens a folder (Kingsley, 2026-12-09)
      case 'messages': case 'msg-report': st = evMerge({}, S.rs[r], true); st.id = p.id; break; // messages.js: the list, or a conversation; one report
      case 'blog-post': st = evMerge({}, S.rs['blog-post'], true); st.id = p.id; break; // blog.js: one post (go() resets its state for another post)
      case 'blog-editor': st = evMerge({}, S.rs['blog-editor'], true); st.id = p.id || ''; break;
      case 'blog-author': st = evMerge({}, S.rs['blog-author'], true); st.id = p.id; break; // an author's page // a new post, or blog-editor:<id> to edit one
      case 'group': case 'position': st = evMerge({}, S.rs[r], true); if (p.id) st.id = p.id; break; // groups.js: the old addresses open the one page
      case 'closing': st = evMerge({ p1closed: S.closed }, S.rs.closing); break;
      case 'close': st = { id: 'p1', extra: true, decisions: S.decisions, overlay: ov === 'confirm' || ov === 'credit' || ov === 'menu' ? ov : null }; break;
      case 'import': st = { step: S.imp.step, file: S.imp.file, tab: S.imp.tab }; break;
      case 'event-form': st = evMerge({}, S.rs['event-form']); break;
      case 'chapter': st = {}; break;
      case 'sam': st = window.SAM ? SAM.state(S, p.id) : {}; break; // the system admin's pages (js/sysadmin.js)
      case 'system': st = {}; break; // the system admin's System page: nobody else opens it
      case 'signin': st = { error: S.signinError, loading: S.loading === 'signin' }; break;
      case 'twostep': st = { backup: S.backup }; break;
      case 'backup-codes': st = { ticked: S.ticked }; break;
      case 'onboarding': st = { step: S.onb }; break;
      default:
        if (!ph(r)) st = evMerge({}, S.rs[r], true); // screens from settings.js, remaining.js and events.js keep their state in S.rs
        if (ph(r)) { id = 'placeholder'; st = { title: ph(r)[0], nav: r, sys: S.role === 'sysadmin', text: null }; }
    }
    if (ov && ov.indexOf('ev-') === 0 && r !== 'event') st.overlay = ov.slice(3); // events.js overlays
    var fnName = { 'ev-org': 'evOrg', 'ev-member': 'evMember', 'cal-share': 'calShare', 'profile-edit': 'profileEdit', 'announcement-form': 'announcementForm', closing: 'closingQueue', 'roster-check': 'rosterCheck', 'event-form': 'eventForm', 'setup-2fa': 'setup2fa', 'backup-codes': 'backupCodes', chapter: 'chapterSettings' }[id] || id;
    // The details panel (tablet and desktop) open over this page's list: the row's id (Components › Details panel).
    if (S.panel && S.panel.route === r && S.size !== 'phone') st.panel = S.panel.id;
    // Only a screen SCR.S really has: the address can name anything.
    var fn = Object.prototype.hasOwnProperty.call(SCR.S, fnName) && typeof SCR.S[fnName] === 'function' ? SCR.S[fnName] : SCR.S.placeholder;
    // Every paginated table's Rows per page: the current page's own choice (U.pager reads it while the page draws).
    window.HQ_PG = S.pg && S.pg.route === r ? S.pg : S.pers && S.pers[r] ? { per: S.pers[r] } : null; // each table keeps its rows per page, after leaving and signing out too
    var page; try { page = fn(ctx, st); } finally { window.HQ_PG = null; }
    if (ov === 'more') page.overlay = SCR.moreSheet(ctx, page);
    if (ov === 'account') page.overlay = page.acct || SCR.accountMenu(ctx); // the bell has no menu: it opens the notifications page
    if (ov === 'search') page.overlay = SCR.searchOverlay(ctx, S.srch); // Components › Search
    if (ov === 'bug' && window.ADMIN) page.overlay = window.ADMIN.bugDialog(ctx, S.rs.bug || {});
    if (ov === 'ask' && S.ask) page.overlay = askDialog(ctx); // a control's confirmation (ask: acts)
    // An urgent announcement's banner on every page (Kingsley, 2026-12-08), one at a time, until each is dismissed; never on bare pages.
    // Phones: on Events the banner hides once the calendar scrolls, for the rest of that visit (Kingsley, 2026-12-09); S.bnHideEv.
    if (r !== 'events' && r !== 'calendar') S.bnHideEv = false;
    if (S.role !== 'sysadmin' && !page.bare && !page.sys && !(S.bnHideEv && S.size === 'phone')) page.urgent = SCR.urgentBanner(S.urgentOff || [], ctx, S.bnAt || 0);
    // Pop-ups open in one window when HQ is opened (Components › Announcement pop-ups): S.mr.i, the one showing; Close, the x or Escape closes it.
    if (S.mr && window.BLOG && !page.bare) page.overlay = BLOG.mustRead(ctx, S.mr.i);
    if (S.toast) page.toast = U.toast(S.toast.text, S.toast.kind, S.toast.undo ? 'Undo' : null);
    if (S.stack.length && !page.back && S.size !== 'desktop' && ['event', 'profile', 'close', 'profile-edit', 'event-form', 'announcement-form', 'carpools', 'ev-org', 'ev-member', 'blog-post', 'blog-editor', 'blog-author'].indexOf(r) >= 0 && !(r === 'profile' && (!p.id || p.id === D.me))) page.back = 'Back'; // top-level pages (Notifications, Your profile) have no way back (Kingsley, 2026-12-08)
    return SCR.shell(ctx, SCR.pageWidth(id, page));
  }

  /* ---------- Render ---------- */
  function fitDevice() {
    if (!device) return;
    var wh = SIZES[S.size], r = stage.getBoundingClientRect();
    var s = Math.min(1, (r.width - 48) / wh[0], (r.height - 48) / wh[1]);
    device.style.width = wh[0] + 'px'; device.style.height = wh[1] + 'px'; device.style.transform = 'translateX(-50%) scale(' + s + ')';
  }
  function render(keepScroll) {
    var sc = device.querySelector('.main-scroll'), top = keepScroll && sc ? sc.scrollTop : 0;
    var hours = device.querySelector('.cal-scroll'), hoursTop = keepScroll && hours ? hours.scrollTop : null; // a time grid keeps the hour it showed
    var active = document.activeElement, activeId = active && active.id, caret = active && active.selectionStart;
    // Components › Motion: an overlay animates only when it opens. The demo redraws the whole screen on every tap, so what was already
    // open (the same sheet, menu or backdrop) is drawn again without its opening animation.
    var ovSig = function (el) { return el.className.replace(/\s*open-in\s*/, ' ').trim() + '|' + (el.getAttribute('aria-label') || ''); };
    var wasOpen = {}; device.querySelectorAll('.open-in').forEach(function (el) { wasOpen[ovSig(el)] = 1; });
    var hadBackdrop = !!device.querySelector('.backdrop');
    device.innerHTML = screen();
    device.querySelectorAll('.open-in').forEach(function (el) { if (wasOpen[ovSig(el)]) el.style.animation = 'none'; });
    if (hadBackdrop) device.querySelectorAll('.backdrop').forEach(function (el) { el.style.animation = 'none'; });
    wire(); // controls the screen left unwired get their standard behaviour
    fitDevice();
    var sc2 = device.querySelector('.main-scroll'); if (sc2) sc2.scrollTop = top;
    if (activeId) { var el = device.querySelector('#' + activeId); if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch (e) { /* not a text input */ } } }
    var auto = device.querySelector('[data-autofocus]'); if (auto) auto.focus();
    // Opens time grids at 7 AM (or keeps the hour), and puts the event, day, Calendars and color popovers beside their controls.
    if (window.CAL) CAL.scroll7(device, hoursTop);
    if (window.REQ) REQ.tabsIntoView(device);
    ntPaging();
    renderNote();
    renderPanel();
  }
  function renderNote() {
    if (!S.note) { noteEl.innerHTML = ''; return; }
    noteEl.innerHTML = '<div class="toast" role="status" style="align-items:flex-start">' + I('info', 16) + '<div style="flex:1"><b>Demo note.</b> ' + S.note.html + '</div>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Dismiss note', act: 'demo-note-close', size: 'md' }) + '</div>';
  }
  function renderPanel() {
    var cur = S.route === 'sam' ? 'sys:' + S.params.id : S.route + (S.params.id ? ':' + S.params.id : '');
    panel.innerHTML = (window.SAM ? SAM.panel(S) : '') + '<div class="gh" style="padding-top:8px">Placeholder data</div><p class="t-small muted" style="padding:0 8px">Every name, number and date is made up. Click through the app, or jump straight to a screen:</p>' +
      JUMPS.map(function (g) { return '<div class="gh">' + g[0] + '</div>' + g[1].map(function (j) { var on = j[1] === cur; return '<a href="#" class="nav-item' + (on ? ' cur' : '') + '" data-act="jump:' + j[1] + '"><span>' + esc(j[0]) + '</span></a>'; }).join(''); }).join('') +
      '<div class="gh">Demo</div><a href="#" class="nav-item" data-act="demo-reset">' + I('rotate-ccw', 16) + '<span>Start over</span></a>';
  }

  /* ---------- Navigation ----------
     Every screen has its own address, #demo/<route>[:<id>] (#demo/sys:<route> for the system admin), so the browser's
     Back and Forward step through the screens like real pages and a copied link opens the same screen. */
  function key(route, params) { return route + (params && params.id ? ':' + params.id : ''); }
  // The system admin's Stored files is /system/files: its address is sys:files, though the demo's route is stored-files (files is Shared files).
  function hashOf() { if (S.route === 'sam') return '#demo/sys:' + S.params.id; return '#demo/' + (S.role === 'sysadmin' && S.route !== 'signin' ? 'sys:' : '') + (S.route === 'stored-files' ? 'files' : key(S.route, S.params)); }
  // The screens an address may open: the jump list's, plus each one this visit has put in the address.
  var KNOWN = [];
  function knowTarget(t) { if (KNOWN.indexOf(t) < 0) KNOWN.push(t); }
  function knownTarget(t) { var i = KNOWN.indexOf(t); return i >= 0 ? KNOWN[i] : null; }
  JUMPS.forEach(function (g) { g[1].forEach(function (j) { knowTarget(j[1]); }); });
  if (window.SAM) SAM.targets().forEach(knowTarget); // every system admin page opens by address (sys:<page>)
  knowTarget('roster-check'); // the old Roster check address: Reports › Profiles
  function syncHash(replace) {
    var h = hashOf();
    knowTarget(h.slice(6));
    if (location.hash === h) return;
    try { history[replace ? 'replaceState' : 'pushState'](null, '', h); } catch (e) { if (!replace) location.hash = h; } // pushState can be refused on some file:// pages
  }
  // Back or Forward in the browser (or a #demo/... link opened): go to the screen the address names, without a new history entry.
  // A link from the QA scenarios page (js/qa.js) is matched to its scenario, and the screen it names and the &s= patch come from
  // that scenario, never from the address, so a crafted link can't put its own text into a screen. Any other &s= is ignored.
  function qaScenario(raw) {
    if (!window.QA || !QA.all) return null;
    var want = [raw, decodeURIComponent(raw)], hit = null;
    QA.all().forEach(function (o) { var h = o.href.slice('#demo/'.length); if (!hit && (want.indexOf(h) >= 0 || want.indexOf(decodeURIComponent(h)) >= 0)) hit = o.row; });
    return hit;
  }
  function fromHash() {
    var m = /^#demo\/(.+)$/.exec(location.hash || '');
    if (!m) return false;
    var asked = decodeURIComponent(m[1]), qa = qaScenario(m[1]);
    // ?data=busy|new|edge|typical after the screen: switch the test data, then open the screen without it.
    var dq = /\?(?:.*&)?data=(typical|busy|new|edge)\b/.exec(asked), SETS = { typical: 'typical', busy: 'busy', new: 'new', edge: 'edge' };
    if (dq) dq = [dq[0], SETS[dq[1]]]; // the set's own name, never the address's text
    if (asked.indexOf('?') >= 0) asked = asked.slice(0, asked.indexOf('?'));
    // The QA scenarios page's Open links (js/qa.js): &fresh starts the set over (as if just switched to, from no screen),
    // &size= picks the width, and &s= is a JSON patch merged into the demo's state once the screen is open (a view, a tab, a dialog).
    var qs = m[1].indexOf('?') >= 0 ? new URLSearchParams(m[1].slice(m[1].indexOf('?') + 1)) : null, patch = null, qsize = qs && qs.get('size');
    if (qa && qa[4]) patch = JSON.parse(JSON.stringify(qa[4])); // the scenario's own patch, copied
    if (qs && qs.has('fresh')) { dataReady = true; setData(dq ? dq[1] : DATASET, { quiet: true }); S.stack = []; S.route = '__qa'; S.params = {}; S.overlay = null; S.panel = null; }
    else if (dq && (dq[1] !== DATASET || !dataReady)) { dataReady = true; setData(dq[1], { quiet: true }); }
    var SIZE_NAMES = { phone: 'phone', tablet: 'tablet', desktop: 'desktop' };
    if (qsize && SIZE_NAMES[qsize]) { S.size = SIZE_NAMES[qsize]; remember(); } // the size's own name, never the address's text
    if (/[?&]popups=seen/.test(m[1])) S.mr = null; // ?popups=seen: the set's pop-ups count as seen (for screenshots of what's under them)
    var after = function () { if (patch) { merge(S, patch); render(false); } };
    if (m[1].indexOf('?') >= 0) { try { history.replaceState(null, '', '#demo/' + asked); } catch (e) { /* file:// */ } }
    if ('#demo/' + asked === hashOf()) { if (m[1].indexOf('?') >= 0) { render(false); after(); return true; } return false; }
    // Only a screen the demo knows, and the demo's own copy of its name: anything else opens Home.
    if (qa) knowTarget(qa[3]); // a QA scenario can name a screen the jump list doesn't (a Busy member's profile)
    var target = knownTarget(asked) || knownTarget(asked.replace(/^sys:/, '')) || 'home';
    var top = S.stack[S.stack.length - 1];
    go(target, { fromHash: true, replace: !!(qs && qs.has('fresh')), pop: !!top && (key(top.route, top.params) === target.replace(/^sys:/, '') || key(top.route, top.params) === target.replace(/^sys:/, 'sam:')) });
    if (target !== asked) syncHash(true); // an unknown address shows Home, and says so
    after();
    return true;
  }
  // Merges a plain-object patch into the demo's state: objects merge key by key; anything else (arrays too) replaces.
  function merge(to, from) { for (var k in from) { if (k === '__proto__' || k === 'constructor' || k === 'prototype' || !Object.prototype.hasOwnProperty.call(from, k)) continue; var v = from[k]; if (v && typeof v === 'object' && !Array.isArray(v) && to[k] && typeof to[k] === 'object' && !Array.isArray(to[k])) merge(to[k], v); else to[k] = v; } return to; }
  // A screen's own state in S.rs, never anything from Object's prototype (the route comes from the address).
  function rsOf(r) { if (r === '__proto__' || r === 'constructor' || r === 'prototype' || !Object.prototype.hasOwnProperty.call(S.rs, r)) return null; return S.rs[r]; }
  function rsClear(r, v) { var o = rsOf(r); if (o) o.overlay = v === undefined ? null : v; }
  function go(target, opt) {
    opt = opt || {};
    if (window.SAM && !opt.force && SAM.guard(S, String(target))) { if (opt.fromHash) syncHash(true); render(true); return; }
    // The officer table with unsaved cells asks first (Members and access › The officer table › Editing; Table › Editable cells).
    if (S.route === 'members' && S.rs.members && S.rs.members.chg && String(target).split(':')[0] !== 'members' && !opt.force) { S.pending = target; S.rs.members.overlay = 'leave'; if (opt.fromHash) syncHash(true); render(true); return; }
    var parts = String(target).split(':'), r = parts[0], id = parts[1];
    // Roster check's old address opens Reports › Profiles, where missing fields are reported (Kingsley, 2026-12-09).
    if (r === 'roster-check') { S.rs.reports = { tab: 'profiles' }; r = 'reports'; id = null; }
    if (r === 'bug') { S.overlay = 'bug'; S.rs.bug = S.rs.bug || {}; render(true); return; } // Report a bug opens over the page
    // The Calendar is part of Events now: old calendar links open Events, calview:<view> in that view.
    if (r === 'calview') { S.cal.view = id; S.cal.pop = S.cal.dayPop = null; r = 'events'; id = null; }
    if (r === 'events' && id === 'your-sign-ups') { S.cal.show = 'signed'; S.cal.view = 'list'; id = null; } // a progress row's "Signed up for enough", while behind
    if (r === 'calendar') { if (!S.cal.view || S.cal.view === 'list') S.cal.view = 'month'; r = 'events'; }
    // The jump list's Edit event (and its address): the event form, filled in.
    if (r === 'ev' && id === 'edit-form') { S.rs['event-form'] = { mode: 'edit' }; if (window.EVENTS && window.EVENTS.resetForm) window.EVENTS.resetForm(); r = 'event-form'; id = null; }
    S.cal.pop = S.cal.dayPop = null; // an event or day popover closes when the member goes anywhere
    S.panel = null; // so does the details panel ("Open full page" goes to the row's page)
    var customize = r === 'customize'; if (customize) r = 'home'; // the demo's jump to Customize home: home with the dialog open
    if (r === 'mustread') { S.mr = { i: 0 }; r = 'home'; } // the demo's "Pop-ups on opening HQ": home, with the pop-up window over it
    if (r === 'ann-scheduled') { S.rs['ann-manage'] = { tab: 'scheduled' }; r = 'ann-manage'; } // Manage announcements on its Scheduled tab
    if (r === 'search' && !S.rs.search) S.rs.search = { q: window.TD ? TD.get('search.q', 'an') : 'an' }; // the jump list's Search results page: a search to start from
    if ((r === 'messages' || r === 'msg-report') && (!S.rs[r] || S.rs[r].id !== (id || ''))) S.rs[r] = { id: id || '' }; // a conversation's own state
    if ((r === 'blog-post' || r === 'blog-editor') && (!S.rs[r] || S.rs[r].id !== (id || ''))) S.rs[r] = { id: id || '' }; // a post's own state (an open menu, a dialog, the editor's fields)
    var viaSys = r === 'sys';
    if (r === 'sys') { S.role = 'sysadmin'; r = id; id = parts[2]; if (!opt.fromHash) S.stack = []; }
    // The system admin's pages (js/sysadmin.js) are one route, sam:<page>; sys:<page> and the older addresses open them.
    if (window.SAM && r !== 'sam' && (viaSys || (S.role === 'sysadmin' && r !== 'signin' && r !== 'help'))) { var sp = SAM.page(r, id); if (sp) { r = 'sam'; id = sp; } }
    if (r === 'sam') S.role = 'sysadmin';
    if (S.role === 'sysadmin' && r === 'files') r = 'stored-files'; // the system admin's Stored files, not Shared files
    else if (S.role === 'sysadmin' && ['system', 'stored-files', 'admins', 'switches', 'fswitch', 'sysset', 'ss-alerts', 'ss-uploads', 'ss-twostep', 'ss-messages', 'help', 'signin', 'sam'].indexOf(r) < 0) S.role = 'officer';
    if (r === 'signin') { S.role = 'officer'; }
    if (opt.pop) S.stack.pop();
    else if (!opt.replace) S.stack.push({ route: S.route, params: S.params });
    if (S.stack.length > 30) S.stack.shift();
    if (S.route === 'set-account' && r !== 'set-account') S.set.flash = null; // a page's flash goes when the member leaves it
    S.route = r; S.params = id ? { id: id } : {};
    if (r === 'import' && !opt.keep) S.imp = { step: 1, file: 'none', tab: 'all' };
    // The test data's starting state for a new event form (Edge cases: every error at once), until the form is changed.
    if (r === 'event-form' && window.TD && TD.has('eventForm.st')) { var rf0 = S.rs['event-form'] || {}; if (!Object.keys(rf0).filter(function (k) { return k !== 'mode'; }).length && rf0.mode !== 'edit') { var d0 = TD.get('eventForm.st'); rf0 = {}; for (var k0 in d0) rf0[k0] = d0[k0]; S.rs['event-form'] = rf0; } }
    if (r === 'onboarding' && !opt.keep) S.onb = 1;
    if (r === 'notifications') openNotifications();
    S.overlay = customize ? 'customize' : null; S.note = null; S.nt.menu = null; S.hc.menu = null; S.hc.picked = null;
    if (ph(r)) S.note = { html: esc(ph(r)[0]) + ' isn’t drawn screen by screen in DESIGN.md, so the demo stops here.' };
    if (!opt.fromHash) syncHash(false);
    render(false);
  }
  // In-app back (the app bar's back button) goes to the parent like a link: a new history entry, so Back returns here.
  function back() {
    var top = S.stack[S.stack.length - 1]; if (window.SAM && top && SAM.guard(S, top.route + (top.params && top.params.id ? ':' + top.params.id : ''))) { render(true); return; } // Back with unsaved changes asks first
    if (S.route === 'stored-files' || (S.route === 'sam' && S.params.id === 'files')) { go('sys:system'); return; } // Stored files' way back is always its parent, the System page
    var prev = S.stack.pop();
    if (!prev) { go('home', { replace: true }); return; }
    S.route = prev.route; S.params = prev.params; S.overlay = null; S.note = null;
    if (S.route === 'notifications') openNotifications();
    syncHash(false);
    render(false);
  }

  /* ---------- Notifications (DESIGN.md › Bell and notifications) ---------- */
  function ntFind(id) { return D.notifications.filter(function (n) { return n.id === id; })[0]; }
  function ntUnread(n) { return S.nt.done[n.id] ? false : S.nt.read[n.id] != null ? !S.nt.read[n.id] : !!n.unread; }
  function ntUnreadIds() { return D.notifications.filter(ntUnread).map(function (n) { return n.id; }); }
  // Opening the page clears the badge and marks what it shows as read (Kingsley, 2026-12-08). What was new stays
  // highlighted until the member leaves the page (S.nt.snap), so they can still see what came in.
  function openNotifications() {
    S.unread = 0; S.nt.menu = null; S.rs.notifications = {}; // the filter resets on each visit
    var ids = ntUnreadIds();
    S.nt.snap = ids; ids.forEach(function (id) { S.nt.read[id] = true; });
  }
  function ntAct(k, v) {
    var n = ntFind(v);
    switch (k) {
      case 'nt-open': if (!n) return; S.nt.read[v] = true; if (n.go) { go(n.go); return true; } break; // opening a row marks it read
      case 'nt-accept': if (n && n.event) S.my[n.event] = 'signed'; S.nt.done[v] = 'accepted'; S.nt.read[v] = true; break;
      case 'nt-decline': if (n && n.event) S.my[n.event] = 'none'; S.nt.done[v] = 'declined'; S.nt.read[v] = true; break;
      case 'nt-done': if (n && n.task) { S.rs.tasks = S.rs.tasks || {}; var tk = S.rs.tasks.ticked = S.rs.tasks.ticked || {}; tk[n.task] = true; window.REQ_TICKED = tk; } S.nt.done[v] = 'done'; S.nt.read[v] = true; break;
      case 'nt-menu': S.nt.menu = v && S.nt.menu !== v ? v : null; return;
      case 'nt-toggle': if (n) S.nt.read[v] = ntUnread(n); break;
      case 'nt-off': S.nt.menu = null; go('set-notifications'); return true;
      case 'nt-allread': D.notifications.forEach(function (x) { S.nt.read[x.id] = true; }); break;
      // The "3 new notifications" pill: the new ones are at the top, and the list goes there.
      case 'nt-top': { var rn = S.rs.notifications = S.rs.notifications || {}; rn.arrived = (rn.arrived || 0) + (+rn.incoming || 0); rn.incoming = 0; S.nt.menu = null; render(false); return true; }
    }
    S.nt.menu = null;
  }

  // One endless list (Bell and notifications): with a test data set's long list, 50 show at first, skeleton rows under them; nearing
  // the end loads 50 more after a moment. Once the member has loaded more than one page, 3 new ones arrive (the pill counts them).
  var ntLoading = null;
  function ntPaging() {
    if (S.route !== 'notifications' || !window.TD || !TD.has('notifications.page')) return;
    var sc = device.querySelector('.main-scroll'); if (!sc) return;
    sc.addEventListener('scroll', function () {
      var rn = S.rs.notifications = S.rs.notifications || {}, per = TD.get('notifications.page'), shown = +rn.pages || 1;
      if (ntLoading || S.route !== 'notifications' || shown * per >= D.notifications.length) return;
      if (sc.scrollTop + sc.clientHeight < sc.scrollHeight - 400) return;
      ntLoading = setTimeout(function () {
        ntLoading = null; if (S.route !== 'notifications') return;
        rn.pages = shown + 1;
        if (rn.pages === 2 && !rn.arrived && !rn.incoming && TD.get('notifications.incoming')) rn.incoming = TD.get('notifications.incoming').length;
        render(true);
      }, 600);
    });
  }

  /* ---------- Customize home (DESIGN.md › Page patterns › Home) ---------- */
  var HOME_KEYS = ['progress', 'announcements', 'tasks', 'owe', 'upcoming', 'signup', 'files'];
  function hcOrder() { return (S.hc.order || HOME_KEYS).slice(); }
  // Moves a block by step (-1 up, +1 down), or next to another block (to, after).
  function hcMove(k, step, to, after) {
    var o = hcOrder(), i = o.indexOf(k);
    if (i < 0) return;
    o.splice(i, 1);
    var j = to ? o.indexOf(to) + (after ? 1 : 0) : Math.max(0, Math.min(o.length, i + step));
    o.splice(j, 0, k);
    S.hc.order = o;
  }
  function hcAct(k, v) {
    var hidden = S.hc.hidden;
    switch (k) {
      case 'hc-open': S.overlay = 'customize'; S.hc.menu = null; S.hc.picked = null; return;
      case 'hc-done': S.overlay = null; S.hc.menu = null; S.hc.picked = null; return;
      case 'hc-reset': S.hc.order = null; S.hc.hidden = []; break;
      case 'hc-up': hcMove(v, -1); break;
      case 'hc-down': hcMove(v, 1); break;
      case 'hc-menu': S.hc.menu = S.hc.menu === v ? null : v; return;
      case 'hc-pick': S.hc.picked = S.hc.picked === v ? null : v; S.hc.menu = null; return;
      case 'hc-toggle': {
        var i = hidden.indexOf(v);
        if (i >= 0) hidden.splice(i, 1);
        else if (HOME_KEYS.length - hidden.length > 1) hidden.push(v); // the last block shown can't be hidden
        break;
      }
    }
    S.hc.menu = null;
  }
  function toast(text, kind, undo) {
    clearTimeout(timer);
    S.toast = { text: text, kind: kind || 'ok', undo: undo || null };
    if (kind !== 'error') timer = setTimeout(function () { S.toast = null; render(true); }, undo ? 8000 : 4000);
  }

  /* ---------- Controls a screen draws without wiring them (feedback 2026-12-08: nothing in the demo may do nothing) ----------
     After each render, wire() gives each such control its standard behaviour by kind (DESIGN.md › Components):
     a sortable header sorts its table (Table › Sortable headers); "Show more" adds the next rows (Page patterns › Long lists);
     a chosen row's x, an option's or a part's x takes it out of the form (Chosen list); Move up and Move down reorder a list;
     a phone number or email beside a Copy button copies it. What a control did is kept per screen in S.dx and replayed.
     Every state (feedback 2026-12-08): a link in a "Fix 2 problems" flash moves to its field (Forms); a single choice's x clears it
     (Picker › Choosing one); a segmented control without its own act picks the segment; "Use $95.00" fills its field (Money);
     "Add size" and "Add option" add an empty row; the crop slider's zoom buttons zoom; a failed box's "Try again" loads it. */
  // An attribute value made safe inside a [aria-label="…"] selector (quotes and backslashes).
  function dxQ(v) { return window.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/[\\"]/g, '\\$&'); }
  var DX_OFF = ['roster', 'members', 'roster-check', 'sam']; // being redesigned separately; the system admin's pages have their own acts (js/sysadmin.js)
  var DX_DROP = '.chosen, .fe-opt, .rq-part, .file-row, .mb-stage, .rp-col, .ev-size, tr, .row';
  var DX_MOVE = '.mb-stage, .rp-col, .chosen, .row, tr, .box';
  function dxState() { var k = key(S.route, S.params); S.dx = S.dx || {}; return S.dx[k] || (S.dx[k] = { drop: [], moves: [], more: false, sort: null, clear: [], segs: {}, fill: [], adds: [], zoom: 0 }); }
  function dxFind(lab) { var p = lab.split('#'), all = device.querySelectorAll('[aria-label="' + dxQ(p[0]) + '"]'); return all[+p[1] || 0] || null; }
  function dxLab(el) { var lab = el.getAttribute('aria-label') || '', all = device.querySelectorAll('[aria-label="' + dxQ(lab) + '"]'); return lab + '#' + Array.prototype.indexOf.call(all, el); }
  function dxFree(el) { return !el.closest('[data-act], [data-go], [data-ft], [data-rte], [data-gp]') && !el.disabled; }
  function dxIcon(b) { var svg = b.querySelector('svg'), t = document.createElement('div'); if (!svg) return ''; t.innerHTML = I('arrow-up', 16); return t.firstChild.innerHTML === svg.innerHTML ? 'arrow-up' : ''; }
  function dxCell(tr, c) { var td = tr.children[c]; return td ? td.textContent.trim() : ''; }
  function dxVal(t) { var n = t.replace(/[$,%\s]|hours?|h\b/gi, ''); if (n !== '' && !isNaN(+n)) return +n; var dt = Date.parse(t.replace(/ at /, ' ') + (/\d{4}/.test(t) ? '' : ' 2027')); return isNaN(dt) || !/\d/.test(t) ? null : dt; }
  // Gives each control a screen drew without an act its standard one, by kind. The demo runs it after each render, and the
  // design file's canvas runs it on every frame, so a frame shows the same wiring the demo uses.
  function tag(root) {
    var tables = root.querySelectorAll('table');
    // Home's Announcements: "Read more" only where the text is really cut at 3 lines (measured after drawing, not guessed).
    root.querySelectorAll('.ann-clamp').forEach(function (p) { var m = p.parentNode.querySelector('.ann-more'); if (m && p.clientHeight) m.hidden = !(p.scrollHeight > p.clientHeight + 1); });
    root.querySelectorAll('button, a, [role=button]').forEach(function (el) {
      if (!dxFree(el)) return;
      var lab = el.getAttribute('aria-label') || '', txt = el.textContent.trim().replace(/\s+/g, ' ');
      if (el.matches('button.sort') && el.closest('table')) {
        var tbl = el.closest('table'), ti = Array.prototype.indexOf.call(tables, tbl), ci = Array.prototype.indexOf.call(el.closest('tr').children, el.closest('th'));
        el.setAttribute('data-act', 'dx-sort:' + ti + ':' + ci);
      } else if (/^Show (\d+ )?more$/.test(txt)) el.setAttribute('data-act', 'dx-more');
      // An x in a form's list (a chosen row, an option, a part, a size, a file being added) takes it out; nothing saves until the form does.
      else if (/^(Remove|Cancel|Dismiss) /.test(lab) && (el.closest('.chosen, .fe-opt, .rq-part, .mb-stage, .file-row, .chip') || (el.closest('.field, .form-section') && el.closest('.row')))) el.setAttribute('data-act', 'dx-drop');
      else if (el.matches('.chip')) el.setAttribute('data-act', 'dx-drop'); // a filter chip's x takes that filter off
      else if (/^Move (.* )?(up|down)$/.test(lab) && el.closest('.mb-stage, .rp-col, .box-h')) el.setAttribute('data-act', 'dx-move');
      else if (el.tagName === 'A' && el.closest('.fact') && el.closest('.fact').querySelector('[aria-label^="Copy"]')) el.setAttribute('data-act', 'toast:Copied.');
      else if (el.tagName === 'A' && el.closest('.flash.danger')) el.setAttribute('data-act', 'dx-field');
      else if (/^Clear( |$)/.test(lab) && el.closest('.inp')) el.setAttribute('data-act', 'dx-clear');
      else if (el.matches('.seg') && el.closest('.segs')) el.setAttribute('data-act', 'dx-seg');
      else if (el.tagName === 'A' && /^Use \$[\d,.]+$/.test(txt)) el.setAttribute('data-act', 'dx-fill');
      else if (/^Add (size|option)$/.test(txt) && el.closest('.field')) el.setAttribute('data-act', 'dx-addrow');
      else if (/^Zoom (in|out)$/.test(lab) && el.closest('.slider')) el.setAttribute('data-act', 'dx-zoom:' + (lab === 'Zoom in' ? 1 : -1));
      else if (txt === 'Try again' && el.closest('.flash')) el.setAttribute('data-act', 'toast:Loaded.');
    });
  }
  function wire() {
    if (DX_OFF.indexOf(S.route) >= 0) return;
    var x = dxState();
    x.drop.forEach(function (lab) { var b = dxFind(lab), r = b && b.closest(DX_DROP); if (r) r.remove(); });
    x.moves.forEach(function (lab) {
      var b = dxFind(lab), r = b && b.parentElement && b.closest(DX_MOVE); if (!r) return;
      var up = /up(#\d+)?$/.test(lab), sib = up ? r.previousElementSibling : r.nextElementSibling;
      if (sib && sib.tagName === r.tagName) r.parentNode.insertBefore(up ? r : sib, up ? sib : r);
    });
    // After moves: the first row's Move up and the last row's Move down are disabled again, and numbered rows renumber.
    device.querySelectorAll('.mb-stage-box .box').forEach(function (bx) {
      var rows = bx.querySelectorAll('.mb-stage');
      rows.forEach(function (r, i) { var u = r.querySelector('[aria-label$=" up"]'), dn = r.querySelector('[aria-label$=" down"]'), n = r.querySelector('.mb-n'); if (u) u.disabled = i === 0; if (dn) dn.disabled = i === rows.length - 1; if (n) n.textContent = (i + 1) + '.'; });
    });
    x.clear.forEach(function (lab) {
      var b = dxFind(lab), inp = b && b.closest('.inp'); if (!inp) return;
      inp.classList.remove('error');
      inp.innerHTML = I('search', 16) + '<span class="v"><span class="ph-text">' + (inp.querySelector('.av.sq') ? 'Search people, groups and positions' : 'Search members') + '</span></span>';
    });
    var segs = device.querySelectorAll('.segs .seg');
    Object.keys(x.segs).forEach(function (i) { var b = segs[+i]; if (!b) return; b.parentElement.querySelectorAll('.seg').forEach(function (o) { var on = o === b; o.classList.toggle('sel', on); o.setAttribute('aria-checked', String(on)); }); });
    var uses = Array.prototype.filter.call(device.querySelectorAll('a'), function (a) { return /^Use \$/.test(a.textContent.trim()); });
    x.fill.forEach(function (i) { var a = uses[i], f = a && a.closest('.field'), v = f && f.querySelector('.inp .v'); if (v) { v.innerHTML = '<span class="vt tnum">' + esc(a.textContent.trim().replace(/^Use \$/, '')) + '</span>'; f.querySelectorAll('.inp').forEach(function (n) { n.classList.remove('error'); }); } });
    x.adds.forEach(function (lab) {
      var b = Array.prototype.filter.call(device.querySelectorAll('button'), function (n) { return n.textContent.trim() === lab; })[0], f = b && b.closest('.field'); if (!f) return;
      var rows = f.querySelectorAll('.fe-opt, .box > .row'), last = rows[rows.length - 1]; if (!last) return;
      var c = last.cloneNode(true); c.querySelectorAll('.vt').forEach(function (t) { t.outerHTML = '<span class="ph-text">' + (lab === 'Add option' ? 'Option ' + (rows.length + 1) : '') + '</span>'; });
      c.querySelectorAll('[aria-label^="Remove "]').forEach(function (n) { n.setAttribute('aria-label', n.getAttribute('aria-label').replace(/^(Remove \w+).*$/, '$1') + ' ' + (rows.length + 1)); });
      last.parentNode.insertBefore(c, last.nextSibling);
    });
    if (x.zoom) device.querySelectorAll('.slider').forEach(function (sl) { var z = Math.max(0, Math.min(100, 40 + 20 * x.zoom)), fill = sl.querySelector('.trk i'), knob = sl.querySelector('.knob'); if (fill) fill.style.width = z + '%'; if (knob) { knob.style.left = z + '%'; knob.setAttribute('aria-valuenow', z); } });
    tag(device);
    if (window.CROP) window.CROP.init(device); // Crop your photo, when it's open
    if (window.BLOG) window.BLOG.init(device, function (a) { act(a); }); // the Blog's endless feed loads more as it scrolls
    if (x.sort) {
      var tbl = device.querySelectorAll('table')[x.sort.t], body = tbl && tbl.tBodies[0];
      if (body) {
        var rows = Array.prototype.slice.call(body.rows).filter(function (r) { return !/total/i.test(r.className + ' ' + dxCell(r, 0)); }), fixed = Array.prototype.slice.call(body.rows).filter(function (r) { return rows.indexOf(r) < 0; });
        var sgn = x.sort.dir === 'asc' ? 1 : -1;
        rows.sort(function (a, b) { var ta = dxCell(a, x.sort.c), tb = dxCell(b, x.sort.c), va = dxVal(ta), vb = dxVal(tb); return sgn * (va != null && vb != null ? va - vb : ta.localeCompare(tb)); });
        rows.concat(fixed).forEach(function (r) { body.appendChild(r); });
        tbl.querySelectorAll('thead th').forEach(function (th, ci) {
          var b = th.querySelector('button.sort'); if (!b) return;
          var on = ci === x.sort.c, svg = b.querySelector('svg');
          b.classList.toggle('on', on); th.setAttribute('aria-sort', on ? (x.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
          if (svg) svg.outerHTML = I(on ? (x.sort.dir === 'asc' ? 'arrow-up' : 'arrow-down') : 'arrow-up-down', 16);
        });
      }
    }
    if (x.more) device.querySelectorAll('[data-act="dx-more"]').forEach(function (b) {
      var mr = b.classList.contains('row') ? b : b.closest('.box .row');
      if (mr) { Array.prototype.slice.call(mr.parentElement.children).forEach(function (r) { if (r !== mr && r.classList.contains('row')) { var c = r.cloneNode(true); c.removeAttribute('id'); mr.parentElement.insertBefore(c, mr); } }); mr.remove(); return; } // a "Show 12 more" row at a list's end
      var wrap = b.parentElement, box = wrap.previousElementSibling; while (box && !box.querySelector('.row, tbody tr')) box = box.previousElementSibling;
      var list = box && (box.querySelector('tbody') || box.querySelector('.row').parentElement);
      if (list) Array.prototype.slice.call(list.children).forEach(function (r) { var c = r.cloneNode(true); c.removeAttribute('id'); list.appendChild(c); });
      wrap.remove();
    });
  }
  function dxAct(k, v, el) {
    var x = dxState();
    switch (k) {
      case 'dx-sort': {
        var p = v.split(':'), t = +p[0], c = +p[1], th = el.closest('th'), was = x.sort && x.sort.t === t && x.sort.c === c ? x.sort.dir : el.classList.contains('on') ? (th.getAttribute('aria-sort') === 'ascending' || dxIcon(el) === 'arrow-up' ? 'asc' : 'desc') : null;
        // A column's first press sorts the way people read it first: names A to Z, numbers and dates largest and newest first.
        var tbl = el.closest('table'), sample = tbl.tBodies[0] && tbl.tBodies[0].rows[0] ? dxCell(tbl.tBodies[0].rows[0], c) : '';
        x.sort = { t: t, c: c, dir: was ? (was === 'asc' ? 'desc' : 'asc') : dxVal(sample) != null ? 'desc' : 'asc' };
        return;
      }
      case 'dx-more': x.more = true; return;
      case 'dx-clear': x.clear.push(dxLab(el)); return;
      case 'dx-seg': x.segs[Array.prototype.indexOf.call(device.querySelectorAll('.segs .seg'), el)] = 1; return;
      case 'dx-fill': x.fill.push(Array.prototype.filter.call(device.querySelectorAll('a'), function (a) { return /^Use \$/.test(a.textContent.trim()); }).indexOf(el)); return;
      case 'dx-addrow': x.adds.push(el.textContent.trim()); return;
      case 'dx-zoom': x.zoom = Math.max(-2, Math.min(3, x.zoom + (+v))); return;
      // A link in a "Fix 2 problems" flash moves to its field (Components › Forms): the field its href names, or the one whose
      // label or error the link's words start with. It scrolls into view and takes focus.
      case 'dx-field': {
        var want = (el.textContent || '').trim(), href = el.getAttribute('href') || '', head = want.split(':')[0].trim().toLowerCase(), msg = want.replace(/^[^:]*:\s*/, '').replace(/\.$/, '').toLowerCase();
        var hit = href.length > 1 && /^#[\w-]+$/.test(href) ? device.querySelector(href) : null;
        if (hit && !hit.closest('.field')) hit = hit.closest('[id]') || hit; else if (hit) hit = hit.closest('.field');
        if (!hit) Array.prototype.some.call(device.querySelectorAll('.field'), function (f) {
          var l = f.querySelector('.f-label'), e = f.querySelector('.f-err'), lt = l ? l.textContent.trim().toLowerCase() : '', et = e ? e.textContent.trim().replace(/\.$/, '').toLowerCase() : '';
          if ((et && (et === msg || msg.indexOf(et) === 0 || et.indexOf(msg) === 0)) || (lt && head && lt.indexOf(head) === 0)) { hit = f; return true; } return false;
        });
        // A row inside a field (one amount per account type): the row whose title the link names.
        if (!hit) Array.prototype.some.call(device.querySelectorAll('.row'), function (r) { var t = r.querySelector('.row-title'); if (t && t.textContent.trim().toLowerCase() === head && r.querySelector('.f-err, .error')) { hit = r; return true; } return false; });
        if (hit) { hit.scrollIntoView({ block: 'center' }); var fc = hit.querySelector('input, textarea, [contenteditable], .inp.error, .inp, .ta') || hit; if (!/^(INPUT|TEXTAREA|BUTTON|A)$/.test(fc.tagName) && !fc.isContentEditable) fc.setAttribute('tabindex', '-1'); fc.focus(); }
        return;
      }
      // Form edits: they're kept until the form's Save (the graduation order saves as it changes).
      case 'dx-drop': x.drop.push(dxLab(el)); return;
      case 'dx-move': x.moves.push(dxLab(el)); return;
    }
  }
  // A confirmation (the confirmation pattern) for a control whose screen has none of its own: ask:<title>~<text>~<button>~<act after>
  function askDialog(ctx) {
    var a = S.ask, d = ctx.size !== 'phone';
    var main = U.btn(a.btn, { v: a.green ? 'primary' : 'danger', size: d && ctx.size === 'desktop' ? 'md' : 'lg', act: 'ask-yes' }), cancel = U.btn('Cancel', { act: 'close-overlay', size: d && ctx.size === 'desktop' ? 'md' : 'lg', attrs: { 'data-autofocus': '' } });
    return d ? SCR.dialog(ctx, { title: a.title, body: '<p>' + esc(a.text) + '</p>', foot: cancel + main }) : SCR.sheet(ctx, { title: a.title, body: '<p>' + esc(a.text) + '</p>', foot: main + cancel, stack: true });
  }

  /* ---------- Actions inside the app ---------- */
  function act(a, el) {
    var p = a.split(':'), k = p[0], v = p.slice(1).join(':');
    var id = S.params.id;
    switch (k) {
      case 'back': return back();
      case 'more': S.overlay = 'more'; break;
      case 'account': S.overlay = S.overlay === 'account' ? null : 'account'; break;
      // Search (Components › Search): open it, type to filter, open a result; Show all.
      case 'search': S.overlay = 'search'; S.srch.q = ''; S.srch.sel = 0; S.srch.all = null; S.srch.types = null; break; // what to search resets each time
      // What to search (Kingsley, 2026-12-08): toggle a type; "See all results" opens the Search results page with the query and the choices.
      case 'srch-type': { var ty = (S.srch.types || SCR.SRCH_ON).slice(), ti = ty.indexOf(v); if (ti >= 0) ty.splice(ti, 1); else ty.push(v); S.srch.types = ty; S.srch.sel = 0; break; }
      case 'srch-page': { S.rs.search = { q: S.srch.q, types: (S.srch.types || SCR.SRCH_ON).join(',') }; S.overlay = null; go('search'); return; }
      case 'srch-go': S.overlay = null; if (v.indexOf('rs|') === 0) { act('rs:' + v.slice(3)); return; } go(v); return;
      case 'srch-all': S.srch.all = v || null; S.srch.sel = 0; break;
      case 'srch-retry': break;
      // The desktop sidebar (The shell › Desktop › Collapsed, Expanding it): collapse to the strip, expand it back.
      case 'nav-collapse': S.navMini = true; break;
      case 'nav-pin': S.navMini = false; break;
      case 'urgent-off': S.urgentOff = (S.urgentOff || []).concat([v]); break; // an announcement's banner, closed for this member for good: the next one shows
      case 'bn-page': S.bnAt = Math.max(0, +v || 0); break; // the banner area's Previous and Next
      case 'pop-page': if (S.mr) S.mr.i = Math.max(0, +v || 0); break; // the pop-up window's Previous and Next
      case 'pop-close': S.mr = null; break; // Close: every pop-up in the window is seen
      case 'pop-stay': return; // a click on the backdrop doesn't close the pop-up window
      case 'mr-got': S.mr = null; break;
      // Messages (messages.js): msg:<command>[:<value>]
      case 'msg': if (window.MSGS && window.MSGS.act(S, v, { go: go, toast: toast, render: function () { render(true); } })) return; break;
      // The chapter blog (blog.js): blog:<command>[:<value>]
      case 'sa': if (window.SAM && window.SAM.act(S, v, { go: go, toast: toast, render: function (k) { render(k !== false); }, el: el, setData: setData, act: act })) return; break;
      case 'blog': if (window.BLOG && window.BLOG.act(S, v, { go: go, toast: toast, render: function () { render(true); } })) return; break;
      // A row opens the details panel (tablet and desktop): panel:<page>:<row id>; Up and Down send the next row's.
      case 'panel': { var pi = v.indexOf(':'); S.panel = { route: v.slice(0, pi), id: v.slice(pi + 1) }; if (S.panel.route === 'notifications') S.nt.read[S.panel.id] = true; break; }
      case 'nt-open': case 'nt-accept': case 'nt-decline': case 'nt-done': case 'nt-menu': case 'nt-toggle': case 'nt-off': case 'nt-allread': case 'nt-top':
        if (ntAct(k, v)) return; break;
      case 'hc-open': case 'hc-done': case 'hc-reset': case 'hc-up': case 'hc-down': case 'hc-menu': case 'hc-pick': case 'hc-toggle':
        hcAct(k, v); break;
      case 'close-overlay': S.panel = null; S.hc.menu = null; S.hc.picked = null; rsClear(S.route); if (S.size === 'phone' && S.cal) S.cal.pop = null; // the subscribed event's sheet if (S.overlay === 'bug') S.rs.bug = {}; // rs: screens keep their overlay in S.rs
        if (S.overlay === 'leave' && el && el.textContent.trim() === 'Leave') { S.check.mode = ''; var t = S.pending; S.pending = null; S.overlay = null; go(t, { force: true }); return; } S.overlay = null; break;
      case 'leave-go': { var lr = rsOf(S.route); if (lr) { lr.chg = ''; lr.failed = ''; lr.overlay = null; } var lg = S.pending; S.pending = null; go(lg || 'home', { force: true }); return; } // Leave without saving? › Leave
      case 'toast': toast(v); rsClear(S.route); break;
      case 'dx-sort': case 'dx-more': case 'dx-drop': case 'dx-move': case 'dx-clear': case 'dx-seg': case 'dx-fill': case 'dx-addrow': case 'dx-zoom': dxAct(k, v, el); break;
      case 'dx-field': dxAct(k, v, el); return; // moves focus; nothing to draw
      // A link to a section of the same page (Help's "On this page"): scrolls to the heading with the link's words.
      // A problem in the System page's summary scrolls to its row the same way (data-to names the row).
      case 'dx-jump': { var want = (el && (el.getAttribute('data-to') || el.textContent) || '').trim(), same = function (h) { return h.textContent.trim() === want && !el.contains(h); }, hd = Array.prototype.filter.call(device.querySelectorAll('h1, h2, h3'), same)[0] || Array.prototype.filter.call(device.querySelectorAll('.row-title'), same)[0]; if (hd) hd.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      // seq:<act>~<ms>~<act>: one act now, the next after a pause (an upload that finishes).
      case 'seq': { var sq2 = v.split('~'); act(sq2[0], el); setTimeout(function () { act(sq2[2], el); }, +sq2[1] || 800); return; }
      // ask:<title>~<text>~<button>~<act after>~green: the confirmation pattern, then the act (an rs, rsm or toast act).
      case 'ask': { var aq = v.split('~'); S.ask = { title: aq[0], text: aq[1], btn: aq[2], then: aq[3] || '', green: aq[4] === 'green' }; S.overlay = 'ask'; break; }
      case 'ask-yes': { var then = S.ask && S.ask.then; S.ask = null; S.overlay = null; if (then) { act(then, el); return; } break; }
      case 'bugsent': S.overlay = null; S.rs.bug = {}; toast('Report sent. Thanks.'); break;
      case 'addcal': S.overlay = S.overlay === 'addcal' ? null : 'addcal'; break;
      case 'calcolor': S.cal.colorCal = v; S.overlay = 'color'; break;
      case 'calsetcolor': var cc = v.split(':'); window.DATA.calColors[cc[0]] = cc[1]; S.overlay = 'cals'; toast('Saved.'); break;
      case 'addcal-done': S.overlay = null; break;
      case 'gadd': S.gAdded = S.gAdded || {}; S.gAdded[id] = true; toast('Added to Google Calendar.'); break;
      case 'ev': if (window.EVENTS && window.EVENTS.act(S, v, { go: go, toast: toast, render: function () { render(true); }, act: act })) return; return;
      // The Add file dialog (comms.js, Components › File upload field › The Add file dialog): af:<command>:<route>[:<value>]
      case 'af': if (window.ADDFILE && window.ADDFILE.act(S, v, { go: go, toast: toast, render: function () { render(true); } })) return; return;
      case 'dismiss-toast': S.toast = null; break;
      case 'tab': S.eventsTab = v; break;
      case 'rtab': S.rosterTab = v; S.q = ''; if (S.rs.roster) S.rs.roster.panel = ''; break;
      case 'ntab': S.ntab = v; S.nt.menu = null; if (v === 'unread') S.nt.snap = ntUnreadIds(); break;
      case 'ctab': S.check.tab = v; break;
      case 'itab': S.imp.tab = v; break;
      case 'fview': S.fview = +v; break;
      case 'clear-search': S.q = ''; break;
      case 'filter': S.overlay = 'filter'; break;
      case 'apply-filter': S.filtered = true; S.overlay = null; break;
      case 'unfilter': S.filtered = false; S.overlay = null; break;
      case 'signup':
        S.loading = id; render(true);
        setTimeout(function () { S.loading = null; S.my[id] = 'signed'; toast('Signed up.', 'ok', { type: 'signup', id: id }); render(true); }, 700);
        return;
      case 'undo': var u = S.toast && S.toast.undo; S.toast = null; if (u && u.fn) u.fn(); if (u && u.type === 'signup') S.my[u.id] = 'none'; if (u && u.type === 'cancel') S.my[u.id] = 'signed'; if (u && u.type === 'tick' && S.rs.tasks && S.rs.tasks.ticked) S.rs.tasks.ticked[u.id] = false; break;
      case 'cancel-signup': S.my[id] = 'none'; toast('Removed from the list.', 'ok', { type: 'cancel', id: id }); break;
      case 'waitsheet': S.overlay = 'waitsheet'; break;
      case 'wait-auto': S.waitAsk = false; break;
      case 'wait-ask': S.waitAsk = true; break;
      case 'join-wait': S.my[id] = 'waiting'; S.overlay = null; toast('You’re 4th in line.'); break;
      case 'leave-wait': S.my[id] = 'none'; toast('Left the waiting list.'); break;
      case 'accept-spot': S.my[id] = 'signed'; toast('Signed up.'); break;
      case 'decline-spot': S.my[id] = 'none'; toast('Declined. The spot goes to the next person.'); break;
      case 'linked': S.overlay = 'linked'; break;
      case 'reopen': S.overlay = 'reopen'; break;
      case 'do-reopen': S.closed = false; S.overlay = null; toast('Reopened.'); break;
      case 'approve-all': D.attendance.forEach(function (x, i) { if (/^Checked in/.test(x.what) && !S.decisions[i]) S.decisions[i] = 'ok'; }); break;
      case 'close-menu': S.overlay = 'menu'; break;
      case 'credit': S.overlay = 'credit'; break;
      case 'confirm-close': S.overlay = 'confirm'; break;
      case 'do-close': S.closed = true; S.overlay = null; S.route = 'event'; S.params = { id: 'p1' }; toast('Closed.'); break;
      case 'edit-cell': if (!S.check.mode) S.check.mode = 'unsaved'; break;
      case 'save-check': S.check.saves++; if (S.check.mode === 'unsaved' && S.check.saves === 1) { S.check.mode = 'errors'; } else { S.check.mode = ''; toast('Saved.'); } break;
      case 'discard': S.check.mode = ''; break;
      // Shared files › Adding a file › Upload › A new version: the device's file chooser is skipped; the dialog opens and the bar runs to 100% over 1.5s
      // (reduce motion: it jumps). fup: | fup:ver (a new version) | fup:resume (Try again picks up where it stopped).
      case 'fup': {
        var fr = S.rs.files = S.rs.files || {}, from = v === 'resume' ? (+fr.pct || 0) : 0;
        if (v !== 'resume') fr.ver = v === 'ver';
        fr.overlay = 'upload'; fr.up = 'progress'; fr.pct = from; S.overlay = null; clearInterval(fupTimer);
        if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { fr.up = 'done'; fr.pct = 100; }
        else {
          var t0 = Date.now() - from * 15;
          fupTimer = setInterval(function () {
            var f = S.rs.files; if (!f || f.overlay !== 'upload' || f.up !== 'progress' || S.route !== 'files') { clearInterval(fupTimer); return; }
            f.pct = Math.min(100, Math.round((Date.now() - t0) / 15));
            if (f.pct >= 100) { clearInterval(fupTimer); f.up = 'done'; render(true); return; }
            // Between steps only the bar and its line change, so the dialog doesn't redraw (and replay its opening) each tick.
            var bar = device.querySelector('.cm-upbar'), line = bar && bar.nextElementSibling;
            if (bar) { bar.setAttribute('aria-valuenow', f.pct); bar.firstChild.style.width = f.pct + '%'; }
            if (line) line.textContent = 'Uploading… ' + f.pct + '%';
          }, 100);
        }
        if (S.route !== 'files') { go('files'); return; }
        break;
      }
      case 'choose-file': S.imp.file = 'uploading'; render(true); setTimeout(function () { if (S.imp.file === 'uploading') { S.imp.file = 'chosen'; render(true); } }, 900); return;
      case 'import-next': if (S.imp.step < 4) S.imp.step++; break;
      case 'import-back': if (S.imp.step > 1) S.imp.step--; break;
      case 'event-picker': S.overlay = 'picker'; break;
      case 'crop': if (window.CROP) window.CROP.clear(); S.overlay = 'crop'; break;
      // Crop your photo (crop.js): the zoom buttons and "Choose another photo" act on the stage without drawing the page again.
      case 'crop-zoom': if (window.CROP) window.CROP.step(+v); return;
      case 'crop-pick': if (window.CROP) window.CROP.pick(device); return;
      case 'save-photo': { var pic = window.CROP && window.CROP.save(); if (pic) window.HQ_ME_PHOTO = pic; S.overlay = null; rsClear(S.route); toast('Photo saved.'); break; }
      case 'photo-clear': window.HQ_ME_PHOTO = null; toast('Photo removed.'); break;
      case 'signin': {
        var pw = device.querySelector('input[type=password]');
        if (pw && !pw.value) { S.signinError = true; break; }
        S.signinError = false; S.loading = 'signin'; render(true);
        setTimeout(function () { S.loading = null; go('twostep'); }, 600); return;
      }
      case 'verify': go('home'); return;
      case 'use-backup': S.backup = true; break;
      case 'use-app-code': S.backup = false; break;
      case 'go': go(v); return;
      case 'tick-codes': S.ticked = !S.ticked; break;
      case 'onb-next': if (S.onb < 3) S.onb++; else { go('home'); return; } break;
      case 'onb-back': if (S.onb > 1) S.onb--; break;
      case 'demo-note-close': S.note = null; renderNote(); return;
      // Events: the view (phones: List, Day, Month in View and filter; tablet and desktop: the switch, with Week), Previous, Next and Today.
      case 'calview': S.cal.view = isNaN(+v) ? v : window.CAL.viewAt(S.size, +v); S.cal.pop = S.cal.dayPop = null; if (isNaN(+v) && S.overlay === 'cals') S.overlay = null; break; // a phone's View and filter sheet closes on choosing a view
      case 'calprev': case 'calnext': {
        var cv = S.cal.view || (S.size === 'phone' ? 'list' : 'month'); if ((cv === 'week' || cv === '3day') && S.size === 'phone') cv = 'day'; if (cv === '3day' && S.size !== 'phone') cv = 'week';
        S.cal.date = window.CAL.step(cv, S.cal.date, k === 'calnext' ? 1 : -1); if (cv === 'month') S.cal.sel = window.CAL.selFor(S.cal.date);
        S.cal.early = false; S.cal.pop = S.cal.dayPop = null; break;
      }
      case 'calshow': S.cal.show = v; S.params = {}; S.cal.pop = S.cal.dayPop = null; break;
      case 'calearly': S.cal.early = true; break;
      case 'calsum': S.cal.sumHidden = !S.cal.sumHidden; break;
      case 'caltoday': S.cal.early = false; S.cal.date = window.CAL.TODAY; S.cal.sel = window.CAL.TODAY; S.cal.pop = S.cal.dayPop = null; break;
      case 'calpopclose': S.cal.pop = S.cal.dayPop = null; break;
      case 'calcals': S.overlay = 'cals'; break;
      // Your sign-ups and Fits your free time (tablets): the button opens its list, again closes it; its Show on calendar chooses that Show and closes it.
      case 'callist': S.overlay = S.overlay === 'cal' + v ? null : 'cal' + v; break;
      case 'callistshow': S.cal.show = v; S.params = {}; S.cal.pop = S.cal.dayPop = null; S.overlay = null; break;
      case 'caltoggle': var hi = S.cal.hidden.indexOf(v); if (hi >= 0) S.cal.hidden.splice(hi, 1); else S.cal.hidden.push(v); break;
      case 'calshowall': S.cal.hidden = []; break;
      case 'calclear': S.cal.hidden = []; S.cal.show = 'all'; break; // the filter panel's Clear all
      case 'calsel': S.cal.sel = +v; break;
      case 'calday': S.cal.dayPop = +v; S.cal.pop = null; break; // Month's "N more" (and a tablet's day cell): the day popover
      case 'caldayview': { var cdv = v.split(':'); S.cal.view = 'day'; S.cal.date = S.cal.sel = +cdv[0]; S.cal.pop = S.cal.dayPop = null; if (cdv[1] && window.CAL.scrollOnce) window.CAL.scrollOnce(+cdv[1].split('-')[0]); render(); return; } // a day's header in Week or 3 days opens that day in Day view
      case 'calpop': var en = window.CAL.findEntry(v); if (!en) return; if (S.size === 'phone' && en.k !== 'x') { S.cal.dayPop = null; go('event:' + en.id); return; } // a subscribed calendar's event opens as a sheet
 S.cal.pop = v; S.cal.dayPop = null; break;
      // The event popover's actions, as on the event page. S.cal.over keeps the member's changes without touching data.js.
      case 'calsignup': case 'calaccept': { var ce = window.CAL.findEntry(S.cal.pop); if (ce) { S.cal.over[S.cal.pop] = { k: 's', held: false, full: false, waiting: false }; if (S.my[ce.id] !== undefined) S.my[ce.id] = 'signed'; } S.cal.pop = null; toast(S.gc !== 'none' && S.gcAuto ? 'Signed up. Added to Google Calendar.' : 'Signed up.'); break; }
      case 'calcancel': { var cx = window.CAL.findEntry(S.cal.pop); if (cx) { S.cal.over[S.cal.pop] = { k: 'c', held: false }; if (S.my[cx.id] !== undefined) S.my[cx.id] = 'none'; } S.cal.pop = null; toast('Removed from the list.'); break; }
      case 'calleavewait': { var cw = window.CAL.findEntry(S.cal.pop); if (cw) { S.cal.over[S.cal.pop] = { waiting: false }; if (S.my[cw.id] !== undefined) S.my[cw.id] = 'none'; } S.cal.pop = null; toast('Left the waiting list.'); break; }
      // Joining a waiting list asks how (move me in, or ask me first), so it opens the event page with that sheet.
      case 'caljoinwait': { var cj = window.CAL.findEntry(S.cal.pop); S.cal.pop = null; if (!cj) break; go('event:' + cj.id); S.overlay = 'waitsheet'; render(true); return; }
      case 'calconnect': S.gc = 'connected'; S.gcState = 'catchup'; go('gcal'); toast('Connected.'); render(true); return;
      case 'calauto': S.gcAuto = !S.gcAuto; if (S.gcAuto) S.gcState = 'catchup'; toast('Saved.'); break;
      case 'caladd6': S.gcState = 'adding'; render(true); setTimeout(function () { S.gcState = 'connected'; toast('Added 6 events.'); render(true); }, 800); return;
      case 'caldisconnect': S.overlay = 'disconnect'; break;
      case 'set-gconnect': S.overlay = 'gconn'; break;
      case 'set-gdoconnect': S.overlay = null; S.set.google = 'connecting'; S.set.flash = null; render(true); setTimeout(function () { S.set.google = 'connected'; toast('Connected.'); render(true); }, 700); return;
      case 'set-gdisc': S.overlay = 'gdisc'; break;
      case 'set-gdodisc': S.set.google = 'none'; S.overlay = null; toast('Disconnected.'); break;
      case 'set-tfchange': S.overlay = 'tfchange'; break;
      case 'set-tfdochange': S.overlay = null; go('set-tfsetup'); return;
      case 'set-tfsetup': S.overlay = 'tfsetup'; break;
      case 'set-tfdosetup': S.overlay = null; go('set-tfsetup:new'); return;
      case 'set-tfverify': if (S.params.id === 'new') { S.set.tf = 'optional'; go('set-account', { replace: true }); return; } go('set-account', { replace: true }); toast('Authenticator app changed.'); render(true); return; // set up from Off: back to Account, the box reads On
      case 'set-tfcodes': S.overlay = 'tfcodes'; break;
      case 'set-tfdocodes': S.overlay = null; S.set.ticked = false; go('set-codes'); return;
      case 'set-tick': S.set.ticked = !S.set.ticked; break;
      case 'set-codesdone': go('set-account', { replace: true }); toast('New backup codes saved.'); render(true); return;
      case 'set-tfoff': S.overlay = 'tfoff'; break;
      case 'set-tfdooff': S.set.tf = 'off'; S.overlay = null; toast('Two-step sign-in turned off.'); break;
      case 'set-pwsave': go('set-account', { replace: true }); toast('Password changed. You’re signed out on your other devices.'); render(true); return;
      case 'set-emailsave': go('set-account', { replace: true }); S.set.flash = 'pending'; toast('Link sent.'); render(true); return;
      case 'set-cancelemail': S.set.flash = null; toast('Change cancelled.'); break;
      case 'set-ntoggle': { var nk = v.split('.'), def = window.SETTINGS_KINDS[+nk[0]][1][+nk[1]][2][+nk[2]], cur = S.set.over[v] != null ? S.set.over[v] : def; S.set.over[v] = cur ? 0 : 1; toast('Saved.'); break; }
      case 'set-pushon': S.set.push = 'on'; toast('Push is on for this device.'); break;
      case 'set-pushoff': S.set.push = 'off'; toast('Push is off for this device.'); break;
      case 'set-rec': S.set.rec = !S.set.rec; toast('Saved.'); break;
      case 'set-unsubundo': S.set.unsub = 'undone'; break;
      case 'week-unsub': S.set.unsub = 'off'; S.set.unsubKind = 'week'; go('unsubscribe'); return; // the Sunday email's "Turn off these emails"
      case 'rs': { var rp = v.split(':'), rr = rp[0], rk = rp[1], rv = rp.slice(2).join(':'); if (rr === '__proto__' || rr === 'constructor' || rr === 'prototype' || rk === '__proto__' || rk === 'constructor' || rk === 'prototype') break; S.rs[rr] = S.rs[rr] || {}; S.rs[rr][rk] = rv === 'true' ? true : rv === 'false' ? false : rv; if (rk === 'overlay') S.overlay = null; if (S.route !== rr) { go(rr); return; } break; }
      case 'rst': { var rq = v.split('|'), rr2 = rq[0].split(':'); if (rr2[0] === '__proto__' || rr2[0] === 'constructor' || rr2[0] === 'prototype' || rr2[1] === '__proto__' || rr2[1] === 'constructor' || rr2[1] === 'prototype') break; S.rs[rr2[0]] = S.rs[rr2[0]] || {}; S.rs[rr2[0]][rr2[1]] = rr2.slice(2).join(':'); S.overlay = null; if (rq[1]) toast(rq[1]); if (S.route !== rr2[0]) { go(rr2[0]); return; } break; }
      case 'tick': { S.rs.tasks = S.rs.tasks || {}; var tk = S.rs.tasks.ticked = S.rs.tasks.ticked || {}; tk[v] = !tk[v]; window.REQ_TICKED = tk; if (tk[v]) toast('Marked done.', 'ok', { type: 'tick', id: v }); else toast('Marked not done.'); break; }
      case 'rsx': { // members.js: rs with comma lists, then close the screen's overlay and show a toast: rsx:<route>:<keys>:<values>:<toast>
        var tp = v.split(':'), tr = tp[0], tk = tp[1], tv = tp[2], tt = tp.slice(3).join(':');
        rsClear(S.route);
        if (tr === '__proto__' || tr === 'constructor' || tr === 'prototype') break;
        S.rs[tr] = S.rs[tr] || {}; var tks = tk.split(','), tvs = tv.split(','); tks.forEach(function (kk, ii) { var vv = tvs[ii]; if (kk === '__proto__' || kk === 'constructor' || kk === 'prototype') return; S.rs[tr][kk] = vv === 'true' ? true : vv === 'false' ? false : vv === '' || vv == null ? null : vv; }); // keys and values may be comma lists S.rs[tr].overlay = null; S.overlay = null;
        if (tt) toast(tt);
        if (S.route !== tr) { go(tr); return; } break; }
      // rsm:<route>:k=v|k=v sets several keys at once; toast=<text> shows a toast; leaving a route closes its overlay.
      case 'rsm': { var mi = v.indexOf(':'), mr = v.slice(0, mi), mt = null; if (mr === '__proto__' || mr === 'constructor' || mr === 'prototype') break; S.rs[mr] = S.rs[mr] || {}; v.slice(mi + 1).split('|').forEach(function (pair) { var q = pair.indexOf('='), mk = pair.slice(0, q), mv = pair.slice(q + 1); if (mk === '__proto__' || mk === 'constructor' || mk === 'prototype') return; if (mk === 'toast') mt = mv; else S.rs[mr][mk] = mv === 'true' ? true : mv === 'false' ? false : mv; if (mk === 'overlay') S.overlay = null; }); if (mt) toast(mt); if (S.route !== mr) { rsClear(S.route, ''); go(mr); return; } break; }
      // pg:open | pg:per:<n> | pg:prev | pg:next — pagination under any table (ui.js › pager). The demo draws each table's first page.
      case 'pg': { if (!S.pg || S.pg.route !== S.route) S.pg = { route: S.route, open: false, per: S.pers && S.pers[S.route] || 50 };
        if (v === 'open') S.pg.open = !S.pg.open; else if (/^(per|long):/.test(v)) { S.pg.per = (v.charAt(0) === 'l' ? [50, 100, 250, 500] : [25, 50, 100, 'All'])[+v.split(':')[1]]; S.pg.open = false; (S.pers = S.pers || {})[S.route] = S.pg.per; } else { S.note = { html: 'The demo draws the first page of each table.' }; renderNote(); return; } break; }
      case 'ci-sheet': S.overlay = 'ci-sheet'; break;
      case 'caldodisconnect': S.gc = 'none'; S.overlay = null; toast('Disconnected.'); break;
      default:
        if (/^decide\d+$/.test(k)) { var i = +k.slice(6), j = +v; S.decisions[i] = ['ok', 'no', 'ex'][j]; break; }
        if (k === 'jump' && v === 'ev:edit-form') { S.rs['event-form'] = { mode: 'edit' }; if (window.EVENTS && window.EVENTS.resetForm) window.EVENTS.resetForm(); go('event-form'); return; }
        if (k === 'jump') { go(v); return; } // go() opens calview:<view> as Events in that view
        return; // rte:<command> and ft:<zoom>: the rich-text toolbar (events.js) and the family tree's zoom (familytree.js) handle their own
    }
    render(true);
  }

  function onClick(e) {
    var t = e.target.closest('[data-act], [data-go]');
    if ((S.cal.pop || S.cal.dayPop) && device.contains(e.target) && !e.target.closest('.cal-pop') && !(t && /^cal(pop|day):/.test(t.getAttribute('data-act') || ''))) { S.cal.pop = S.cal.dayPop = null; if (!t) { render(true); return; } }
    // A click outside an open "…" menu (a notification's, or a block's in Customize home) closes it.
    var ta = t ? t.getAttribute('data-act') || '' : '';
    if (S.nt.menu && device.contains(e.target) && !e.target.closest('.nt-menu') && !/^nt-menu:/.test(ta)) { S.nt.menu = null; if (!t) { render(true); return; } }
    if (S.hc.menu && device.contains(e.target) && !e.target.closest('.hc-menu') && !/^hc-menu:/.test(ta)) { S.hc.menu = null; if (!t) { render(true); return; } }
    if (!t || !device.contains(t) && !noteEl.contains(t)) return;
    e.preventDefault();
    if (t.hasAttribute('data-act')) {
      var a = t.getAttribute('data-act');
      if (a === 'jump:import') { go(a.split(':')[1]); return; }
      if (a === 'demo-note-close') { S.note = null; renderNote(); return; }
      if (t.disabled) return;
      act(a, t); return;
    }
    var g = t.getAttribute('data-go');
    if (g === 'signin' && S.overlay) S.overlay = null;
    go(g);
  }
  function onInput(e) {
    if (e.target.id === 'roster-q') { S.q = e.target.value; render(true); }
    if (window.SAM && SAM.input(S, e.target)) { render(true); return; }
    if (e.target.id === 'srch-q') { S.srch.q = e.target.value; S.srch.sel = 0; S.srch.all = null; render(true); }
  }
  // Search with the keyboard: the arrow keys move the selection, Enter opens it (Components › Search).
  function srchKey(e) {
    var rows = device.querySelectorAll('.srch-b .sr-row'); if (!rows.length) return false;
    if (e.key === 'Enter' && S.srch.sel < 0 && S.srch.q.trim()) { e.preventDefault(); act('srch-page'); return true; } // no row selected: the Search results page
    if (e.key === 'ArrowUp' && S.srch.sel === 0 && S.srch.q.trim()) { e.preventDefault(); S.srch.sel = -1; render(true); return true; } // ↑ off the first row: nothing selected
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); S.srch.sel = (Math.max(-1, S.srch.sel) + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; render(true); var s = device.querySelector('.sr-row.sel'); if (s) s.scrollIntoView({ block: 'nearest' }); return true; }
    if (e.key === 'Enter') { e.preventDefault(); var t = rows[S.srch.sel] || rows[0]; if (t) act(t.getAttribute('data-act'), t); return true; }
    return false;
  }
  // / or Ctrl+K (⌘K) opens Search anywhere outside a text field.
  function globalKey(e) {
    if (!/^#demo/.test(location.hash) || S.overlay === 'search') return;
    // Escape still closes a dialog, sheet or popover when the control that opened it was redrawn and focus fell back to the page.
    if (e.key === 'Escape' && device && !device.contains(e.target)) { onKey(e); return; }
    var el = e.target, typing = el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
    if ((e.key === '/' && !typing && !e.ctrlKey && !e.metaKey) || ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K'))) { e.preventDefault(); act('search'); render(true); }
  }
  // Components › Tooltip for marks drawn inside something that clips (a calendar block): [data-tip] shows HQ's tooltip above it after
  // the pointer rests 400ms, drawn over the page so the block's edges don't cut it off.
  var tipTimer = null;
  function tipHover(e) {
    var t = e.target.closest && e.target.closest('[data-tip]'), old = device.querySelector('.float-tip');
    clearTimeout(tipTimer);
    if (!t) { if (old) old.remove(); return; }
    if (old && old.getAttribute('data-for') === t.getAttribute('data-tip')) return;
    if (old) old.remove();
    tipTimer = setTimeout(function () {
      var app = t.closest('.app-ui'); if (!app) return;
      var br = app.getBoundingClientRect(), tr = t.getBoundingClientRect(), k = br.width / app.offsetWidth || 1;
      var tip = document.createElement('div'); tip.className = 'tip float-tip'; tip.setAttribute('role', 'tooltip'); tip.setAttribute('data-for', t.getAttribute('data-tip')); tip.textContent = t.getAttribute('data-tip');
      app.appendChild(tip);
      var left = (tr.left - br.left) / k + tr.width / (2 * k) - tip.offsetWidth / 2, top = (tr.top - br.top) / k - tip.offsetHeight - 6;
      tip.style.left = Math.round(Math.max(8, Math.min(left, app.offsetWidth - tip.offsetWidth - 8))) + 'px';
      tip.style.top = Math.round(top < 8 ? (tr.bottom - br.top) / k + 6 : top) + 'px';
    }, 400);
  }
  function onHover(e) {
    tipHover(e);
  }
  function onKey(e) {
    if (S.overlay === 'search' && e.target.id === 'srch-q' && srchKey(e)) return;
    if (S.mr && (e.key === 'Escape' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { // the pop-up window: Escape closes it, the arrows page
      if (e.key === 'Escape') S.mr = null; else S.mr.i = Math.max(0, Math.min(BLOG.mustCount() - 1, S.mr.i + (e.key === 'ArrowLeft' ? -1 : 1)));
      render(true); return;
    }
    // Customize home with the keyboard: Space on a row's handle picks the block up, the arrow keys move it, Space puts it down.
    if (S.hc.picked && S.overlay === 'customize') {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); hcMove(S.hc.picked, e.key === 'ArrowUp' ? -1 : 1); render(true); return; }
      if (e.key === 'Escape') { e.preventDefault(); S.hc.picked = null; render(true); return; }
    }
    if (e.key === 'Escape' && S.panel) { S.panel = null; render(true); return; } // Escape closes the details panel
    if (e.key === 'Escape' && (S.nt.menu || S.hc.menu)) { S.nt.menu = null; S.hc.menu = null; render(true); return; }
    if (e.key === 'Escape' && (S.overlay || S.cal.pop || S.cal.dayPop || (rsOf(S.route) && rsOf(S.route).overlay))) { S.overlay = null; rsClear(S.route); S.cal.pop = S.cal.dayPop = null; render(true); }
    if (e.key === 'Enter' && e.target.closest && e.target.closest('form.panel')) { e.preventDefault(); act('signin'); }
  }

  /* ---------- Public ---------- */
  var mounted = false, dataReady = false;
  function show() {
    if (!mounted) {
      stage = document.querySelector('#stage'); device = document.querySelector('#device'); panel = document.querySelector('#demo-left'); noteEl = document.querySelector('#demo-note');
      device.addEventListener('click', onClick); noteEl.addEventListener('click', onClick);
      device.addEventListener('input', onInput); device.addEventListener('keydown', onKey);
      // Phones: a swipe left on the open menu drawer closes it. Nothing opens it but the menu button (Kingsley, 2026-12-09: the screen's
      // left edge is the phone's Back gesture).
      var sw = null;
      device.addEventListener('pointerdown', function (e) { sw = S.size === 'phone' && S.overlay === 'more' && e.target.closest('.drawer') ? { x: e.clientX, y: e.clientY } : null; });
      device.addEventListener('pointermove', function (e) { if (!sw) return; var dx = e.clientX - sw.x; if (Math.abs(e.clientY - sw.y) > 40) { sw = null; return; } if (dx < -48) { sw = null; S.overlay = null; render(true); } });
      device.addEventListener('pointerup', function () { sw = null; });
      // Phones: in Events' Day and Month views (which fill the screen, so nothing scrolls the banner away), the first scroll, wheel or
      // drag over the calendar folds the banner up and it stays hidden for the rest of the visit (Kingsley, 2026-12-09).
      var bnUser = 0; // a scroll counts only after the member touches or clicks the calendar, not the grid opening at 7 AM
      device.addEventListener('pointerdown', function (e) { if (e.target.closest && e.target.closest('.cal-view')) bnUser = Date.now(); }, true);
      var bnFold = function (e) {
        if (e.type === 'scroll' && Date.now() - bnUser > 1500) return;
        if (S.size !== 'phone' || S.bnHideEv || (S.route !== 'events' && S.route !== 'calendar') || !e.target.closest || !e.target.closest('.cal-view')) return;
        var bn = device.querySelector('.bn-urgent'); if (!bn || !device.querySelector('.ev-page.fill')) return;
        S.bnHideEv = true;
        if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { bn.remove(); return; }
        bn.style.height = bn.offsetHeight + 'px'; void bn.offsetHeight; bn.classList.add('bn-fold'); bn.style.height = '0px';
        setTimeout(function () { if (bn.parentNode) bn.remove(); }, 220);
      };
      device.addEventListener('scroll', bnFold, true); device.addEventListener('wheel', bnFold, { passive: true }); device.addEventListener('touchmove', bnFold, { passive: true });
      device.addEventListener('mouseover', onHover);
      document.addEventListener('keydown', globalKey);
      // Dragging a block in Customize home: a line marks where it lands; dropping moves it.
      var dragKey = null;
      var clearDrop = function () { device.querySelectorAll('.hc-row.drop-above, .hc-row.drop-below').forEach(function (n) { n.classList.remove('drop-above', 'drop-below'); }); };
      device.addEventListener('dragstart', function (e) {
        var r = e.target.closest && e.target.closest('.hc-row'); if (!r) return;
        dragKey = r.getAttribute('data-hc'); r.classList.add('is-dragging'); S.hc.menu = null;
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragKey); } catch (x) { /* older browsers */ }
      });
      device.addEventListener('dragover', function (e) {
        if (!dragKey) return;
        var r = e.target.closest && e.target.closest('.hc-row'); clearDrop();
        if (!r || r.getAttribute('data-hc') === dragKey) return;
        e.preventDefault();
        var b = r.getBoundingClientRect(); r.classList.add(e.clientY < b.top + b.height / 2 ? 'drop-above' : 'drop-below');
      });
      device.addEventListener('drop', function (e) {
        if (!dragKey) return;
        e.preventDefault();
        var r = e.target.closest && e.target.closest('.hc-row');
        if (r && r.getAttribute('data-hc') !== dragKey) hcMove(dragKey, 0, r.getAttribute('data-hc'), r.classList.contains('drop-below'));
        dragKey = null; render(true);
      });
      device.addEventListener('dragend', function () { if (dragKey) { dragKey = null; render(true); } });
      // The browser's Back and Forward move between the demo's screens.
      window.addEventListener('popstate', function () { if (/^#demo\//.test(location.hash)) fromHash(); });
      panel.addEventListener('click', function (e) { var t = e.target.closest('[data-act]'); if (!t) return; e.preventDefault(); var a = t.getAttribute('data-act'); if (a.indexOf('sa:') === 0) { act(a, t); return; } if (a === 'demo-reset') { var keep = { size: S.size, theme: S.theme }; S = fresh(); S.size = keep.size; S.theme = keep.theme; syncHash(false); render(false); return; } if (a === 'jump:ev:edit-form' || a === 'jump:event-form') { S.rs['event-form'] = a === 'jump:ev:edit-form' ? { mode: 'edit' } : {}; S.overlay = null; if (window.EVENTS && window.EVENTS.resetForm) window.EVENTS.resetForm(); } if (a === 'jump:ev:edit-form') { document.querySelector('#vw').classList.remove('left-open'); go('event-form'); return; } if (a.indexOf('jump:') === 0) { document.querySelector('#vw').classList.remove('left-open'); go(a.slice(5)); } });
      window.addEventListener('resize', fitDevice);
      if (window.ResizeObserver) new ResizeObserver(fitDevice).observe(stage);
      mounted = true;
    }
    // The remembered test data set: applied when the demo first opens (as opening HQ: its pop-ups show), and again after the
    // design file's canvas (which always draws Typical).
    if (window.TD) { if (!dataReady) { dataReady = true; DATASET = TD.fromAddress() || DATASET; setData(DATASET, { quiet: true }); } else if (TD.active() !== DATASET) TD.apply(DATASET); }
    // #demo/<screen> opens that screen (a link, or Back and Forward); plain #demo shows the current one and names it.
    if (!fromHash()) { syncHash(true); render(true); }
  }
  // Messages runs in an iframe (messages.html) and says when a link in it leaves Messages, or its small window closes.
  window.addEventListener('message', function (e) {
    var d = e.data && e.data.hqMessages, f = d && Array.prototype.filter.call(document.querySelectorAll('#device .ms-live'), function (x) { return x.contentWindow === e.source; })[0];
    if (f && window.MSGS) window.MSGS.heard(d, S, { go: go, render: function () { render(true); } });
  });
  function toolbar() {
    return U.segs([['Phone', 'smartphone'], ['Tablet', 'tablet'], ['Desktop', 'monitor']], ['phone', 'tablet', 'desktop'].indexOf(S.size), { act: 'demo-size', aria: 'Width', alwaysIcon: true });
  }
  // The test data control (js/testdata.js), drawn by the viewer next to Light and Dark.
  function dataBar() {
    if (!window.TD) return '';
    // A segmented control; on a narrow window each segment keeps a short word (the top bar's other controls go icon-only there).
    var SHORT = { typical: 'Typical', busy: 'Busy', 'new': 'New', edge: 'Edge' };
    return '<span class="vw-data"><span class="vw-data-l t-small muted">Test data</span><div class="segs" role="radiogroup" aria-label="Test data">' + TD.SETS.map(function (x, i) {
      var on = x[0] === DATASET;
      return '<button type="button" role="radio" aria-checked="' + on + '" aria-label="' + esc(x[1]) + '" class="seg' + (on ? ' sel' : '') + '" data-act="demo-data:' + i + '"><span class="lt">' + esc(x[1]) + '</span><span class="sh" aria-hidden="true">' + SHORT[x[0]] + '</span></button>';
    }).join('') + '</div></span>';
  }
  function chromeAct(a) {
    if (a.indexOf('demo-size:') === 0) { S.size = ['phone', 'tablet', 'desktop'][+a.split(':')[1]]; S.overlay = null; remember(); render(true); window.VIEWER.topBar('demo'); }
    if (a.indexOf('demo-data:') === 0 && window.TD) { setData(TD.SETS[+a.split(':')[1]][0]); window.VIEWER.topBar('demo'); }
  }
  // Events › Swiping (cal-swipe.js): calPeek draws the page as it would be after a change to the calendar's state, without keeping it,
  // so a swipe can show the next day, week or month beside the current one; calSet makes the change and redraws, keeping the hour.
  function calPeek(fn) { var keep = S.cal, c = JSON.parse(JSON.stringify(S.cal)); fn(c); S.cal = c; try { return screen(); } finally { S.cal = keep; } }
  function calSet(fn) { fn(S.cal); S.cal.pop = S.cal.dayPop = null; S.cal.early = false; render(true); }
  return { refresh: function () { render(true); }, show: show, calPeek: calPeek, calSet: calSet, size: function () { return S.size; }, calDate: function () { return S.cal.date; }, tag: tag, toolbar: toolbar, dataBar: dataBar, chromeAct: chromeAct, theme: function () { return S.theme; }, setTheme: function (t) { S.theme = t; remember(); if (mounted) render(true); } };
})();
