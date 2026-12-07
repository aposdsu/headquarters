/* Screens and the app shell. SCR.render(ctx, id, state) returns one complete HQ app at ctx.size in ctx.theme.
   ctx = { size: 'phone'|'tablet'|'desktop', theme: 'light'|'dark', viewport: bool, role: 'officer'|'sysadmin', unread: n } */
window.SCR = (function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc;
  var VH = { phone: 844, tablet: 1024, desktop: 800 };

  var MEMBER_NAV = [['home', 'Home', 'house'], ['events', 'Events', 'map-pin'], ['calendar', 'Calendar', 'calendar-days'], ['tasks', 'Tasks', 'list-checks'], ['leaderboards', 'Leaderboards', 'list-ordered'], ['roster', 'Roster', 'users'], ['files', 'Shared files', 'folder'], ['announcements', 'Announcements', 'megaphone'], ['owe', 'What I owe', 'wallet'], ['store', 'Store', 'shopping-bag']];
  var OFFICER_NAV = [['closing', 'Closing queue', 'inbox'], ['freetime', 'Free time', 'calendar-clock'], ['requirements', 'Requirements', 'clipboard-list'], ['money', 'Money', 'banknote'], ['reports', 'Reports', 'chart-column']];
  var ADMIN_NAV = [['setup', 'Setup checklist', 'list-checks'], ['members', 'Members and invitations', 'user-plus'], ['groups', 'Groups and positions', 'network'], ['permissions', 'Permissions', 'key-round'], ['switches', 'Feature switches', 'toggle-right'], ['audit', 'Audit log', 'scroll-text'], ['chapter', 'Chapter settings', 'settings'], ['system', 'System', 'gauge']];
  var TABS = [['home', 'Home', 'house'], ['events', 'Events', 'map-pin'], ['calendar', 'Calendar', 'calendar-days'], ['roster', 'Roster', 'users'], ['more', 'More', 'menu']];
  var SYS_NAV = [['system', 'System', 'gauge'], ['admins', 'Admins', 'shield'], ['sysset', 'Settings', 'settings']];
  var ME = function () { return D.member(D.me); };
  var isD = function (ctx) { return ctx.size === 'desktop'; };

  /* ---------------- Shell ---------------- */
  function appbar(ctx, p) {
    var left = p.back
      ? '<a class="back" href="#" data-act="back">' + I('chevron-left', 20) + '<span>' + esc(p.back) + '</span></a>'
      : '<a class="home" href="#" data-go="' + (p.sys ? 'system' : 'home') + '">' + U.mark(28) + '<span class="appname">' + esc(D.chapter.app) + '</span></a>';
    return '<header class="appbar">' + left + '<div class="end">' + U.bell(p.sys ? 0 : ctx.unread == null ? 3 : ctx.unread) +
      '<span class="av-btn" role="button" tabindex="0" aria-label="Account menu" data-act="account">' + (p.sys ? U.av(null, 32, { icon: 'shield' }) : U.av(p.me || ME(), 32)) + '</span></div></header>';
  }
  function tabKey(nav) { return ['home', 'events', 'calendar', 'roster'].indexOf(nav) >= 0 ? nav : 'more'; }
  function noCal(ctx, items) { return ctx.noCal ? items.filter(function (t) { return t[0] !== 'calendar'; }) : items; }
  function tabbar(ctx, p) {
    var items = noCal(ctx, p.sys ? SYS_NAV : TABS), cur = p.sys ? p.nav : tabKey(p.nav);
    return '<nav class="tabbar' + (p.sys ? ' three' : ctx.noCal ? ' four' : '') + '" aria-label="Main">' + items.map(function (t) {
      return '<a href="#" class="tb-item' + (t[0] === cur ? ' cur' : '') + '" ' + (t[0] === 'more' ? 'data-act="more"' : 'data-go="' + t[0] + '"') + (t[0] === cur ? ' aria-current="page"' : '') + '>' + I(t[2], 24) + '<span>' + t[1] + '</span></a>';
    }).join('') + '</nav>';
  }
  function rail(ctx, p) {
    var items = noCal(ctx, p.sys ? SYS_NAV : TABS), cur = p.sys ? p.nav : tabKey(p.nav);
    return '<nav class="rail" aria-label="Main">' + items.map(function (t) {
      return '<a href="#" class="rail-item' + (t[0] === cur ? ' cur' : '') + '" ' + (t[0] === 'more' ? 'data-act="more"' : 'data-go="' + t[0] + '"') + '>' + I(t[2], 24) + '<span>' + t[1] + '</span></a>';
    }).join('') + '</nav>';
  }
  function showOfficer(ctx) { return ctx.role !== 'member' && ctx.role !== 'admin-only'; }
  function showAdmin(ctx) { return ctx.role !== 'member' && ctx.role !== 'officer-only' && ctx.role !== 'money-only'; }
  // Each item shows only with its permission: 'money-only' is a committee chair who has only Money (a budget).
  function officerNav(ctx) { return ctx.role === 'money-only' ? OFFICER_NAV.filter(function (t) { return t[0] === 'money'; }) : OFFICER_NAV; }
  // The Setup checklist comes first in the Admin group while setup is going on, and moves to the end once it's finished.
  function adminNav(ctx) { return ctx.inSetup ? ADMIN_NAV : ADMIN_NAV.slice(1).concat([ADMIN_NAV[0]]); }
  function navItem(t, cur) {
    return '<a href="#" class="nav-item' + (t[0] === cur ? ' cur' : '') + '" data-go="' + t[0] + '"' + (t[0] === cur ? ' aria-current="page"' : '') + '>' + I(t[2], 16) + '<span>' + t[1] + '</span>' + (t[3] ? U.counter(t[3]) : '') + '</a>';
  }
  function sidebar(ctx, p) {
    var cur = p.nav, h = '<aside class="sidebar" aria-label="Main"><div class="sb-top">' + U.mark(32) + '<span class="appname">' + esc(D.chapter.app) + '</span></div><div class="sb-nav">';
    if (p.sys) {
      h += '<div class="sb-group">' + SYS_NAV.map(function (t) { return navItem(t, cur); }).join('') + '</div></div><div class="sb-foot">' +
        navItem(['help', 'Help', 'circle-help'], cur) + navItem(['signout', 'Sign out', 'log-out'], cur) + '</div></aside>';
      return h;
    }
    h += '<div class="sb-group">' + noCal(ctx, MEMBER_NAV).map(function (t) { return navItem(t, cur); }).join('') + '</div>';
    // Roles: member (neither group), officer-only, admin-only, or anything else for an officer who is also an admin.
    if (showOfficer(ctx)) h += '<div class="sb-group"><div class="gh">Officer</div>' + officerNav(ctx).map(function (t) { return navItem(t, cur); }).join('') + '</div>';
    if (showAdmin(ctx)) h += '<div class="sb-group"><div class="gh">Admin</div>' + adminNav(ctx).map(function (t) { return navItem(t, cur); }).join('') + '</div>';
    h += '<div class="sb-group"><div class="gh">Links</div>' + D.links.map(function (l, i) { return navItem(['link' + i, l, 'external-link'], cur); }).join('') + '</div>';
    h += '</div><div class="sb-foot">' + navItem(['help', 'Help', 'circle-help'], cur) + navItem(['bug', 'Report a bug', 'bug'], cur) + '</div></aside>';
    return h;
  }
  function topbar(ctx, p) {
    return '<header class="topbar"><div class="end">' + U.bell(p.sys ? 0 : ctx.unread == null ? 3 : ctx.unread) +
      '<span class="av-btn" role="button" tabindex="0" aria-label="Account menu" data-act="account">' + (p.sys ? U.av(null, 32, { icon: 'shield' }) : U.av(p.me || ME(), 32)) + '</span></div></header>';
  }
  function contentWrap(ctx, p) {
    var cls = 'content' + (p.width === 'wide' ? ' table-wide' : '') + (p.width === 'form' ? ' form-w' : '');
    return '<div class="' + cls + '">' + p.body + '</div>';
  }
  function shell(ctx, p) {
    var cls = 'hq app t-' + ctx.theme + ' sz-' + ctx.size + (ctx.viewport ? ' viewport' : '');
    var style = ctx.viewport ? ' style="--vh:' + (ctx.vh || VH[ctx.size]) + 'px"' : ' style="min-height:' + VH[ctx.size] + 'px"';
    var ov = (p.overlay || '') + (p.toast ? toastSlot(ctx, p) : '');
    if (p.bare) return '<div class="' + cls + '"' + style + '><div class="main-col"><div class="main-scroll" style="flex:1">' + p.body + '</div></div>' + ov + '</div>';
    var gflash = p.gflash ? p.gflash : '';
    var main = '<main class="main main-scroll">' + contentWrap(ctx, p) + '</main>';
    var bar = p.actionBar && !isD(ctx) ? '<div class="actionbar">' + p.actionBar + '</div>' : '';
    if (ctx.size === 'phone') {
      return '<div class="' + cls + '"' + style + '>' + appbar(ctx, p) + gflash + main + bar + tabbar(ctx, p) + ov + '</div>';
    }
    if (ctx.size === 'tablet') {
      return '<div class="' + cls + '"' + style + '>' + appbar(ctx, p) + gflash + '<div class="body-row">' + rail(ctx, p) + '<div class="main-col">' + main + bar + '</div></div>' + ov + '</div>';
    }
    return '<div class="' + cls + '"' + style + '><div class="body-row">' + sidebar(ctx, p) + '<div class="main-col">' + topbar(ctx, p) + gflash + main + '</div></div>' + ov + '</div>';
  }
  function toastSlot(ctx, p) {
    var bottom = ctx.size === 'phone' ? 64 + 8 + (p.actionBar ? 69 : 0) : ctx.size === 'tablet' ? (p.actionBar ? 69 + 8 : 24) : 24; // Toast › Position: tablet bottom right, 24px, or 8px above the action bar
    return '<div class="toast-slot open-in" style="bottom:' + bottom + 'px">' + p.toast + '</div>';
  }

  /* Overlays */
  function sheet(ctx, o) {
    // Tablets get the desktop dialog: a 768px-wide bottom sheet over the rail reads as a stretched phone (pixel review, 2026-12-04).
    if (ctx.size === 'tablet' && !o.keepSheet) { var d = {}; for (var k in o) d[k] = o[k]; d.title = o.title || ''; d.cls = (o.cls ? o.cls + ' ' : '') + 'from-sheet'; return dialog(ctx, d); }
    return '<div class="backdrop" data-act="close-overlay"></div><div class="sheet open-in' + (o.cls ? ' ' + o.cls : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(o.title || 'Sheet') + '"><div class="grab" aria-hidden="true"></div>' +
      (o.title ? '<div class="dlg-h"><h2 class="t-section">' + esc(o.title) + '</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'close-overlay' }) + '</div>' : '') +
      '<div class="dlg-b">' + o.body + '</div>' + (o.foot ? '<div class="dlg-f' + (o.stack ? ' stack-btns' : '') + '">' + o.foot + '</div>' : '') + '</div>';
  }
  function dialog(ctx, o) {
    return '<div class="backdrop" data-act="close-overlay"></div><div class="dialog open-in' + (o.cls ? ' ' + o.cls : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(o.title) + '"><div class="dlg-h"><h2 class="t-section">' + esc(o.title) + '</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'close-overlay', size: 'md' }) + '</div>' +
      '<div class="dlg-b">' + o.body + '</div>' + (o.foot ? '<div class="dlg-f">' + o.foot + '</div>' : '') + '</div>';
  }
  // Sheet on phones and tablets, dialog on desktop
  // Phone: a sheet. Tablet: a dialog with the sheet's buttons reordered (from-sheet). Desktop: a dialog.
  function modal(ctx, o) { return isD(ctx) ? dialog(ctx, o) : sheet(ctx, o); }
  function confirmBox(ctx, o) {
    var body = '<p>' + o.text + '</p>' + (o.affected ? '<div style="margin-top:16px">' + o.affected + '</div>' : '');
    if (ctx.size !== 'phone') return dialog(ctx, { title: o.title, body: body, foot: U.btn(o.cancel || 'Cancel', { act: 'close-overlay', attrs: { 'data-autofocus': '' } }) + o.danger });
    return sheet(ctx, { title: o.title, body: body, foot: o.danger + U.btn(o.cancel || 'Cancel', { act: 'close-overlay', size: 'lg' }), stack: true });
  }

  /* ---------------- Shared pieces ---------------- */
  function pageHead(ctx, title, o) {
    o = o || {};
    var act = '';
    if (o.action) {
      if (isD(ctx)) act = U.btn(o.action.text, { v: 'primary', size: 'lg', go: o.action.go, act: o.action.act });
      else if (o.action.icon) act = U.btn('', { v: 'icon', icon: o.action.icon, aria: o.action.text, go: o.action.go, act: o.action.act, size: 'lg' });
    }
    return '<div class="ph' + (o.sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (o.sub ? '<div class="ph-sub">' + o.sub + '</div>' : '') + '</div>' + act + '</div>' +
      (o.action && !isD(ctx) && !o.action.icon ? U.btn(o.action.text, { full: true, go: o.action.go, act: o.action.act, cls: '', attrs: { style: 'margin:-4px 0 16px' } }) : '');
  }
  function spots(e) { return e.signed + ' of ' + e.cap + ' spots' + (e.waiting ? ' · ' + e.waiting + ' waiting' : ''); }
  function myLabel(e) {
    if (e.my === 'signed') return U.lbl('accent', 'Signed up');
    if (e.my === 'waiting') return U.lbl('attention', 'Waiting list');
    return '';
  }
  function eventRow(e, o) {
    o = o || {};
    var labels = (e.clash && o.clash !== false ? U.lbl('attention', 'Clash') : '') + myLabel(e) +
      (e.locked && e.my !== 'signed' ? U.lbl('', 'Sign-ups locked') : '') + (e.signed >= e.cap && e.my === 'none' ? U.lbl('', 'Full') : '') +
      (o.credit === false ? '' : e.credit.map(function (c) { return U.reqLbl(c); }).join(''));
    var meta = o.meta || (e.date + ' · ' + e.time + ' · ' + spots(e));
    return U.row({ title: esc(e.title), meta: meta, link: true, go: 'event:' + e.id, extra: labels ? '<div class="labels row-labels">' + labels + '</div>' : '' });
  }
  function taskRow(t) {
    return U.row({ title: esc(t.title), meta: esc(t.meta), link: true, go: 'tasks', right: t.label ? U.lbl(t.label[0], t.label[1]) : '' });
  }
  function annRow(a, o) {
    o = o || {};
    var mm = D.member(a.who);
    var img = a.img && !o.noImg ? '<div class="ann-img" style="height:' + a.img.h + 'px" role="img" aria-label="' + esc(a.img.alt) + ' (placeholder image)">' + I('image', 24) + '<span class="t-small">Placeholder image</span></div>' : '';
    return '<div class="row">' + U.av(mm, 32) + '<div class="row-main"><div style="display:flex;gap:8px;align-items:flex-start"><div style="flex:1;min-width:0"><div class="row-title">' + esc(U.name(mm)) + '</div><div class="row-meta">' + esc(a.when + ' · ' + a.aud) + '</div></div>' +
      (a.urgent ? U.lbl('danger', 'Urgent') : '') + '</div><p style="margin-top:8px" class="measure">' + esc(a.text) + '</p>' + img + '</div></div>';
  }
  function memberRow(mm) {
    return U.row({ lead: U.av(mm, 40), title: esc(U.name(mm)) + ' <span class="t-small muted" style="font-weight:400">' + esc(mm.pronouns) + '</span>', meta: esc(mm.cls), link: false, go: 'profile:' + mm.id, cls: 'row-link', right: mm.pos ? U.lbl('', mm.pos) : '' });
  }
  function nd(title) {
    return '<div class="nd"><div class="t-section" style="color:var(--fg-default)">' + esc(title) + '</div><p style="margin-top:8px">Not designed yet. DESIGN.md lists it under “Not designed yet”.</p></div>';
  }
  function findEvent(id) { var all = D.events.concat(D.past); for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i]; return D.events[1]; }

  /* ---------------- Screens ---------------- */
  var S = {};

  // st.newMember: the first home page of someone who just joined (Liam Patel, a Spring 2027 pledge): nothing done yet,
  // no tasks from before he joined, not signed up for anything, no Google Calendar (so no clashes). page.me is the viewer.
  var FRESH = {
    progress: [
      { name: 'Service', status: 'pace', pct: 0, done: '0h of 10h', need: '0h needed by now', aria: '0%, on pace' },
      { name: 'Fellowship', status: 'pace', pct: 0, done: '0 of 4 events', need: '0 needed by now', aria: '0%, on pace' },
      { name: 'Chapter meetings', status: 'pace', pct: 0, done: '0 of 8 attended', need: '0 needed by now', aria: '0%, on pace' }
    ],
    tasks: [
      { id: 'n1', title: 'Pay spring dues', meta: 'Due Fri, Mar 19 · $120.00', label: ['attention', 'Due soon'] },
      { id: 'n2', title: 'Submit your transcript', meta: 'Due Mon, Apr 5', label: null }
    ]
  };
  S.home = function (ctx, st) {
    st = st || {};
    if (st.newMember) {
      var keepP = D.progress, keepT = D.tasks, keepE = D.events.map(function (e) { return [e.my, e.clash]; }), st2 = {};
      for (var k in st) if (k !== 'newMember') st2[k] = st[k];
      st2.freshTasks = true; // marks the tasks box so the sample My tasks box (requirements.js) doesn't replace it
      D.progress = FRESH.progress; D.tasks = FRESH.tasks; D.events.forEach(function (e) { e.my = 'none'; e.clash = null; });
      try { var r = S.home(ctx, st2); r.me = D.member('lp'); return r; }
      finally { D.progress = keepP; D.tasks = keepT; D.events.forEach(function (e, i) { e.my = keepE[i][0]; e.clash = keepE[i][1]; }); }
    }
    var me = ME();
    // The viewer's own figures when the sample has them (a member drawn as the viewer), so home matches their profile.
    var myProg = (D.progressBy || {})[D.me] || D.progress;
    var behind = myProg.filter(function (p) { return p.status === 'behind'; }).length;
    var pace = myProg.length - behind;
    var progress = st.owesNothing ? U.box({ title: 'My progress', body: U.emptyRow('You don’t owe any requirements this term.') }) : U.box({ title: 'My progress', aside: pace + ' on pace · <span class="danger-text strong">' + behind + ' behind</span>', body: st.loading ? U.skelRows(3) : myProg.map(U.progRow).join('') });
    var open = D.tasks.filter(function (t) { return !t.done; });
    var tasks = st.taskFail
      ? U.box({ title: 'My tasks', body: '<div style="padding:12px 16px">' + U.flash('danger', 'Couldn’t load your tasks.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'md', act: 'toast:Loaded.' }) + '</div>' }) + '</div>' })
      : U.box({ title: 'My tasks', cls: st.freshTasks ? 'fresh' : '', counter: st.empty ? 0 : open.length, body: st.loading ? U.skelRows(3) : st.empty ? U.emptyRow('No tasks right now.') : open.map(taskRow).join('') });
    var mine = D.events.filter(function (e) { return e.my === 'signed' || e.my === 'waiting'; });
    var upcoming = U.box({ title: 'My upcoming events', body: st.loading ? U.skelRows(3) : st.empty || !mine.length
      ? '<div class="row-empty">You’re not signed up for anything.<div style="margin-top:8px">' + U.btn('Browse events', { go: 'events', size: 'md' }) + '</div></div>'
      : mine.map(function (e) { return eventRow(e, { credit: false, clash: false, meta: e.date + ' · ' + e.time }); }).join('') });
    var open2 = D.events.filter(function (e) { return e.my === 'none' && e.signed < e.cap && !e.locked; });
    var signup = U.box({ title: 'Events you can sign up for', body: st.loading ? U.skelRows(3) : st.empty ? U.emptyRow('No events open for sign-up.') : open2.map(function (e) {
      return eventRow(e, { credit: false, meta: e.credit[0] + ' · ' + e.signed + ' of ' + e.cap + ' spots' });
    }).join('') });
    var ann = U.box({ title: 'Announcements', aside: '<a href="#" data-go="announcements">See all</a>', body: st.loading ? U.skelRows(2) : st.empty ? U.emptyRow('No announcements.') : D.announcements.slice(0, 2).map(function (a) { return annRow(a, { noImg: true }); }).join('') });
    var term = '<p class="term-line"><b>' + esc(D.chapter.term) + '</b> · ' + esc(D.chapter.week) + '</p>';
    var body;
    if (isD(ctx)) {
      var owe = window.MONEY ? window.MONEY.homeBlock(ctx, st) : '';
      var files = U.box({ title: 'Recently shared files', body: D.files.slice(0, 3).map(function (f) { return U.row({ lead: '<span class="thumb" style="width:32px;height:32px">' + I(f.kind, 16) + '</span>', title: esc(f.name), meta: esc(f.updated), link: true, go: 'files' }); }).join('') });
      body = term + '<div class="two-col"><div class="stack">' + progress + tasks + upcoming + signup + '</div><div class="stack">' + owe + ann + files + '</div></div>';
    } else {
      body = term + '<div class="stack">' + progress + tasks + upcoming + signup + (window.MONEY ? window.MONEY.homeBlock(ctx, st) : '') + ann + '</div>';
    }
    return { nav: 'home', body: body, toast: st.toast };
  };

  S.events = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'upcoming';
    var head = pageHead(ctx, 'Events', { action: ctx.role !== 'member' ? { text: 'New event', icon: 'plus', go: 'event-form' } : null }) +
      '<div class="bleed">' + U.tabs([{ t: 'Upcoming', n: D.events.length, cur: tab === 'upcoming', act: 'tab:upcoming' }, { t: 'Signed up', n: 3, cur: tab === 'signed', act: 'tab:signed' }, { t: 'Past', n: D.past.length, cur: tab === 'past', act: 'tab:past' }]) + '</div><div style="height:16px"></div>';
    var body;
    if (tab === 'past') {
      body = U.box({ title: 'March', body: D.past.map(function (e) {
        return U.row({ title: esc(e.title), meta: e.date + ' · ' + e.time, link: true, go: 'event:' + e.id, extra: '<div class="labels row-labels">' + (e.state === 'closed' ? U.lbl('done', 'Closed') : U.lbl('attention', 'Waiting for approval')) + e.credit.map(function (c) { return U.reqLbl(c); }).join('') + '</div>' });
      }).join('') });
    } else if (tab === 'signed') {
      body = U.box({ title: 'Signed up', body: D.events.filter(function (e) { return e.my === 'signed' || e.my === 'waiting'; }).map(function (e) { return eventRow(e); }).join('') });
    } else {
      var fits = st.notConnected
        ? U.box({ title: 'Fits your free time', body: '<div class="row-empty">Connect Google Calendar to see events that fit your free time.<div style="margin-top:8px">' + U.btn('Connect Google Calendar', { size: 'md', act: 'toast:Connected.' }) + '</div></div>' })
        : U.box({ title: 'Fits your free time', body: '<div class="row t-small muted">You’re behind on Chapter meetings, so those come first.</div>' + [findEvent('e4'), findEvent('e6'), findEvent('e8')].map(function (e) { return eventRow(e); }).join('') });
      var weeks = ['This week', 'Next week', 'April'];
      // Not connected to Google Calendar: no Clash labels (HQ can't see their calendar).
      var rowO = st.notConnected ? { clash: false } : {};
      body = fits + weeks.map(function (w) { return U.box({ title: w, body: D.events.filter(function (e) { return e.week === w; }).map(function (e) { return eventRow(e, rowO); }).join('') }); }).join('');
    }
    return { nav: 'events', body: head + '<div class="stack">' + body + '</div>' };
  };

  // Event page. st.my overrides the member's state: none | signed | waiting | held | full | locked | loading | closed | to-close
  S.event = function (ctx, st) {
    st = st || {};
    // The Google Calendar rules (DESIGN.md › Event page: signing up and Google Calendar) are the default; there's no "Add to my calendar".
    if (st.calPR === undefined) { var st2 = {}; for (var k0 in st) st2[k0] = st[k0]; st2.calPR = true; st = st2; }
    var e = findEvent(st.id || 'e1');
    var my = st.my || (e.state === 'to-close' ? 'to-close' : e.state === 'closed' ? 'closed' : e.locked ? 'locked' : e.my === 'none' && e.signed >= e.cap ? 'full' : e.my);
    var org = D.member(e.org), chair = D.member(e.chair);
    var full = my === 'full' || (e.signed >= e.cap && my !== 'signed');
    // Joining the waiting list adds them to its count; a held spot is the one that opened, so the list is one short of full.
    var waitN = (e.waiting || 3) + (st.my === 'waiting' && e.my !== 'waiting' ? 1 : 0);
    var spotsV = my === 'held' ? Math.min(e.signed, e.cap - 1) + ' of ' + e.cap + ' signed up' : full ? e.cap + ' of ' + e.cap + ' signed up · ' + waitN + ' waiting' : (my === 'signed' && st.my === 'signed' && e.my === 'none' ? Math.min(e.signed + 1, e.cap) : e.signed) + ' of ' + e.cap + ' signed up';
    var spots2 = my === 'held' ? 'Held for you until ' + e.heldUntil : my === 'locked' || my === 'closed' || my === 'to-close' ? 'Sign-ups locked' : 'Sign-ups lock ' + e.lock;
    var heldFlash = my === 'held' ? U.flash('attention', '<b>A spot opened for you.</b>', 'Accept it by ' + e.heldUntil + ', or it goes to the next person on the waiting list.', { icon: 'clock' }) : '';
    // No Google Calendar connected (gcal 'none'), no clash: HQ can only see clashes in a connected calendar.
    var clash = e.clash && st.clash !== false && st.gcal !== 'none' && !(my === 'closed' || my === 'to-close') ? U.flash('attention', 'Clashes with ' + e.clash, 'From your Google Calendar') : '';
    var who = '<div class="t-small muted" style="margin-top:4px">Organiser <b style="color:var(--fg-default)">' + esc(U.name(org)) + '</b>, ' + esc(org.pos) + '</div><div class="t-small muted">Event chair <b style="color:var(--fg-default)">' + esc(U.name(chair)) + '</b></div>';
    var statusLbl = my === 'closed' ? '<div class="labels" style="margin-top:8px">' + U.lbl('done', 'Closed') + '</div>' : '';
    var credit = '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px"><span class="muted">Credit</span>' + e.credit.map(function (c) { return U.reqLbl(c); }).join('') + '</div>';
    var facts = U.box({ body:
      U.fact('calendar', e.date + ', ' + e.time) +
      (e.place ? U.fact('map-pin', esc(e.place), '<a href="#" class="ul">' + esc(e.address) + '</a>') : '') +
      U.fact('users', '<span class="num">' + spotsV + '</span>', spots2) +
      (e.linked ? U.fact('link-2', 'Part ' + e.linked.part + ' of ' + e.linked.of + ' linked events', 'Credit comes after you attend all ' + e.linked.of, { link: true, act: 'linked' }) : '') +
      (e.carpools ? U.fact('car', 'Carpools', e.carpools, { link: true, act: 'note:Carpools' }) : '') +
      (e.cal ? U.fact('calendar-days', U.calDot(e.cal) + ' ' + esc(e.cal), st.calPR && ((my === 'signed' && st.gcal === 'auto') || st.gAdded) ? 'In your Google Calendar (Personal)' : null) : '') });
    // Connected with adding off: "Add to Google Calendar". Not connected: "Add to calendar", a menu the member uses themselves.
    var addG = st.calPR && my === 'signed' && st.gcal === 'manual' && !st.gAdded;
    var addCal = st.calPR && my === 'signed' && st.gcal === 'none';
    var calMenu = addCal && st.overlay === 'addcal' ? '<div class="popover menu open-in" role="menu"><a href="#" class="menu-item" data-act="addcal-done">' + I('external-link', 16) + 'Google Calendar</a><a href="#" class="menu-item" data-act="addcal-done">' + I('download', 16) + 'Apple, Outlook or another app</a><div class="menu-div"></div><a href="#" class="menu-item" data-go="gcal">' + I('calendar', 16) + 'Connect Google Calendar</a></div>' : '';
    var calBtn = function (o) {
      if (addG) return U.btn('Add to Google Calendar', { v: o.v, icon: 'calendar', act: 'gadd' });
      if (addCal) return '<span class="menu-anchor">' + U.btn('Add to calendar', { v: o.v, icon: 'calendar-plus', act: 'addcal' }) + calMenu + '</span>';
      return '';
    };
    var about = '<h2 class="t-section section-h">About</h2><p class="measure">' + esc(e.about || 'Placeholder description of the event: what to bring, where to meet and who to ask.') + '</p>';
    var people = D.members.filter(function (x) { return x.type === 'Active' && x.id !== D.me; }).slice(0, 6);
    // The event being closed: its sign-up list is the closing page's attendance list.
    if (e.id === 'p1' && D.attendance) people = D.attendance.slice(0, 6).map(function (a) { return D.member(a.id); });
    if (my === 'signed') people = [ME()].concat(people.slice(0, 5));
    var list = U.box({ title: 'Sign-up list', counter: my === 'signed' && e.my === 'none' ? Math.min(e.signed + 1, e.cap) : e.signed, body: people.map(function (x) {
      return U.row({ lead: U.av(x, isD(ctx) ? 32 : 40), title: esc(U.name(x)) + ' <span class="t-small muted" style="font-weight:400">' + esc(x.pronouns) + '</span>', meta: esc(x.cls), right: x.id === D.me ? U.lbl('accent', 'You') : '' });
    }).join('') });
    var more = '<div style="text-align:center;margin-top:16px">' + U.btn('Show more', { size: isD(ctx) ? 'md' : 'lg' }) + '</div>';
    var listBlock = '<div style="margin-top:24px">' + list + more + '</div>';
    var officerOwned = my === 'to-close' || my === 'closed';
    var bar, side;
    var sz = isD(ctx) ? 'lg' : 'bar';
    switch (my) {
      case 'signed': bar = U.lbl('accent', 'Signed up') + '<span class="grow"></span>' + U.btn('Edit note', { size: sz, act: 'note:Edit note' }) + U.btn('Cancel sign-up', { size: sz, act: 'cancel-signup' }); break;
      case 'full': bar = U.btn('Join waiting list', { size: sz, cls: 'grow', act: 'waitsheet' }); break;
      case 'locked': bar = U.lbl('', 'Sign-ups locked'); break;
      case 'waiting': bar = U.lbl('attention', 'Waiting list') + '<span class="note">' + esc(e.line || '4th') + ' in line</span><span class="grow"></span>' + U.btn('Leave waiting list', { size: sz, act: 'leave-wait' }); break;
      case 'held': bar = U.btn('Accept spot', { v: 'primary', size: sz, cls: 'grow', act: 'accept-spot' }) + U.btn('Decline', { size: sz, act: 'decline-spot' }); break;
      case 'loading': bar = U.btn('Sign up', { v: 'primary', size: sz, cls: 'grow', loading: true, loadingText: 'Signing up…' }) + U.btn('Add a note', { size: sz, disabled: true }); break;
      case 'to-close': bar = U.btn('Close event', { v: 'primary', size: sz, cls: 'grow', go: 'close:' + e.id }); break;
      case 'closed': bar = U.btn('Reopen event…', { v: 'danger-outline', size: sz, cls: 'grow', act: 'reopen' }); break;
      // Check-in: while it's open, a signed-up member's action is Check in; the organiser's is Open check-in.
      case 'checkin': bar = U.lbl('accent', 'Signed up') + '<span class="grow"></span>' + U.btn('Check in', { v: 'primary', size: sz, icon: 'qr-code', act: 'ci-sheet' }); break;
      case 'checkedin': bar = U.lbl('success', 'Checked in') + '<span class="note">' + esc(e.ciAt || '9:02 AM') + '</span>'; break;
      case 'organiser-live': bar = U.btn('Open check-in', { v: 'primary', size: sz, cls: 'grow', icon: 'qr-code', go: 'checkin-screen' }); break;
      default: bar = U.btn('Sign up', { v: 'primary', size: sz, cls: 'grow', act: 'signup' }) + U.btn('Add a note', { size: sz, act: 'note:Add a note' });
    }
    var overlay = '';
    if (st.overlay === 'waitsheet') {
      overlay = modal(ctx, { title: 'Join waiting list', body: '<p>You’d be 4th in line.</p><div class="f-label" style="margin-top:16px">When a spot opens</div><div class="radios">' +
        U.radio(st.ask !== true, 'Move me in automatically', 'You’ll get a notification.', 'wait-auto') + U.radio(st.ask === true, 'Ask me first', 'HQ holds the spot for 3 hours, counting only 8 AM to 10 PM.', 'wait-ask') + '</div>',
        foot: isD(ctx) ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Join waiting list', { v: 'primary', act: 'join-wait' }) : U.btn('Join waiting list', { v: 'primary', size: 'lg', act: 'join-wait' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
    } else if (st.overlay === 'linked' && e.linked) {
      overlay = modal(ctx, { title: 'Linked events', body: '<p class="muted t-small" style="margin-bottom:8px">Credit comes after you attend all ' + e.linked.of + '.</p>' + U.box({ body: e.linked.parts.map(function (pp, i) {
        return U.row({ title: esc(pp[0]), meta: esc(pp[1]), right: i === 0 && st.attended ? U.lbl('done', 'Attended') : '' });
      }).join('') }) });
    } else if (st.overlay === 'ci-sheet' && window.CHECKIN) {
      overlay = window.CHECKIN.sheet(ctx, st);
    } else if (st.overlay === 'reopen') {
      // Closing gave credit only to those approved: st.approved, else the event's own count, else everyone signed up.
      var gaveN = st.approved != null ? st.approved : e.approved != null ? e.approved : e.signed;
      overlay = confirmBox(ctx, { title: 'Reopen this event?', text: 'This removes the credit closing gave to ' + gaveN + (gaveN === 1 ? ' member' : ' members') + '. Credit added by hand stays.', danger: U.btn('Reopen event', { v: 'danger', size: isD(ctx) ? 'md' : 'lg', act: 'do-reopen' }) });
    }
    var body;
    if (isD(ctx)) {
      // Right column: the primary action (full width), then the facts box, then secondary actions as invisible buttons.
      var full = { size: 'lg', full: true };
      var o2 = function (extra) { var r = {}; for (var k in full) r[k] = full[k]; for (var k2 in extra) r[k2] = extra[k2]; return r; };
      var top = {
        none: U.btn('Sign up', o2({ v: 'primary', act: 'signup' })),
        loading: U.btn('Sign up', o2({ v: 'primary', loading: true, loadingText: 'Signing up…' })),
        signed: '<div>' + U.lbl('accent', 'Signed up') + '</div>' + U.btn('Cancel sign-up', o2({ act: 'cancel-signup' })),
        full: U.btn('Join waiting list', o2({ act: 'waitsheet' })),
        locked: '<div>' + U.lbl('', 'Sign-ups locked') + '</div>',
        waiting: '<div style="display:flex;gap:8px;align-items:center">' + U.lbl('attention', 'Waiting list') + '<span class="t-small muted">' + esc(e.line || '4th') + ' in line</span></div>' + U.btn('Leave waiting list', o2({ act: 'leave-wait' })),
        held: U.btn('Accept spot', o2({ v: 'primary', act: 'accept-spot' })) + U.btn('Decline', o2({ act: 'decline-spot' })),
        'to-close': U.btn('Close event', o2({ v: 'primary', go: 'close:' + e.id })),
        closed: U.btn('Reopen event…', o2({ v: 'danger-outline', act: 'reopen' })),
        checkin: '<div>' + U.lbl('accent', 'Signed up') + '</div>' + U.btn('Check in', o2({ v: 'primary', icon: 'qr-code', act: 'ci-sheet' })),
        checkedin: '<div style="display:flex;gap:8px;align-items:center">' + U.lbl('success', 'Checked in') + '<span class="t-small muted">' + esc(e.ciAt || '9:02 AM') + '</span></div>',
        'organiser-live': U.btn('Open check-in', o2({ v: 'primary', icon: 'qr-code', go: 'checkin-screen' }))
      }[my] || '';
      var noteBtn = officerOwned || my === 'locked' ? '' : U.btn(my === 'signed' ? 'Edit note' : 'Add a note', { v: 'invisible', icon: 'sticky-note', act: 'note:' + (my === 'signed' ? 'Edit note' : 'Add a note') });
      side = '<div class="side"><div style="display:flex;flex-direction:column;gap:8px">' + top + '</div>' + facts +
        '<div>' + (st.calPR ? calBtn({ v: 'invisible' }) : U.btn('Add to my calendar', { v: 'invisible', icon: 'calendar' })) + U.btn('Share', { v: 'invisible', icon: 'share' }) + noteBtn + '</div></div>';
      body = '<div class="detail"><div>' + (heldFlash ? heldFlash + '<div style="height:16px"></div>' : '') + '<h1 class="t-page">' + esc(e.title) + '</h1>' + who + statusLbl + credit + (clash ? '<div style="margin-top:16px">' + clash + '</div>' : '') + about + listBlock + '</div>' + side + '</div>';
    } else {
      body = (heldFlash ? heldFlash + '<div style="height:16px"></div>' : '') + '<h1 class="t-page">' + esc(e.title) + '</h1>' + who + statusLbl + credit +
        '<div class="btn-row" style="margin-top:16px">' + (st.calPR ? calBtn({}) : U.btn('Add to my calendar', { icon: 'calendar' })) + U.btn('Share', { icon: 'share' }) + '</div>' +
        (clash ? '<div style="margin-top:16px">' + clash + '</div>' : '') + '<div style="margin-top:16px">' + facts + '</div>' + about + listBlock;
    }
    return { nav: officerOwned ? 'closing' : 'events', back: officerOwned ? 'Closing queue' : 'Events', body: body, actionBar: bar, overlay: overlay, toast: st.toast };
  };

  S.roster = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'Active';
    var q = st.q || '';
    var people = D.members.filter(function (x) { return x.type === tab; });
    if (q) people = people.filter(function (x) { return (U.name(x) + ' ' + x.pos + ' ' + x.cls).toLowerCase().indexOf(q.toLowerCase()) >= 0; });
    if (st.filtered) people = people.slice(0, 5);
    var nFilters = st.filtered ? 2 : 0;
    var head = pageHead(ctx, 'Roster').replace(/<\/div><\/div>$/, '</div>' + U.btn('Family tree', { icon: 'network', size: isD(ctx) ? 'md' : 'lg', go: 'family-tree' }) + '</div>') + '<div class="bleed">' + U.tabs([{ t: 'Actives', n: D.counts.Active, cur: tab === 'Active', act: 'rtab:Active' }, { t: 'PNMs', n: D.counts['Potential New Member'], cur: tab === 'Potential New Member', act: 'rtab:Potential New Member' }, { t: 'Alumni', n: D.counts.Alum, cur: tab === 'Alum', act: 'rtab:Alum' }]) + '</div>' +
      '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search name, position or class', value: q, clear: !!q, live: !!ctx.demo, id: 'roster-q', aria: 'Search the roster', state: st.focus ? 'focus' : '' }) +
      '<button type="button" class="btn" data-act="filter">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (nFilters ? U.counter(nFilters) : '') + '</button></div>' +
      (st.filtered ? '<div class="chips">' + '<button type="button" class="chip" aria-label="Remove filter: Behind on Service" data-act="unfilter">Behind on <b>Service</b>' + I('x', 16) + '</button>' + '<button type="button" class="chip" aria-label="Remove filter: PNM class Fall 2025" data-act="unfilter">PNM class <b>Fall 2025</b>' + I('x', 16) + '</button><a href="#" data-act="unfilter">Clear filters</a></div>' : '');
    var body;
    if (!people.length) {
      body = U.box({ body: U.empty({ icon: 'search', title: q ? 'No members match “' + q + '”.' : 'Nothing matches these filters.', btn: U.btn(q ? 'Clear search' : 'Clear filters', { act: q ? 'clear-search' : 'unfilter', size: isD(ctx) ? 'md' : 'lg' }) }) });
    } else if (isD(ctx)) {
      var copyBtns = st.filtered ? U.btn('Copy emails', { size: 'sm', icon: 'copy', act: 'toast:Copied ' + people.length + ' emails.' }) + U.btn('Copy phones', { size: 'sm', icon: 'copy', act: 'toast:Copied ' + people.length + ' phone numbers.' }) : '';
      var rowsH = people.map(function (x) {
        return '<tr class="link" data-go="profile:' + x.id + '"><td><span class="who">' + U.av(x, 24) + '<span><span class="strong">' + esc(U.name(x)) + '</span> <span class="muted t-small">' + esc(x.pronouns) + '</span></span></span></td><td>' + (x.pos ? U.lbl('', x.pos) : '<span class="muted">—</span>') + '</td><td class="nw">' + esc(x.cls) + '</td>' +
          '<td class="nw"><a href="#" data-act="toast:Copied." title="Copy">' + esc(x.phone) + '</a></td><td><a href="#" data-act="toast:Copied." title="Copy">' + esc(x.email) + '</a></td></tr>';
      }).join('');
      body = U.box({ head: '<h2 class="t-section">' + (st.filtered ? people.length + ' members' : D.counts[tab] + ' members') + '</h2>', aside: copyBtns,
        body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th><button class="sort on" type="button">Name ' + I('arrow-up', 16) + '</button></th><th>Position</th><th><button class="sort" type="button">PNM class ' + I('arrow-up-down', 16) + '</button></th><th>Phone</th><th>Email</th></tr></thead><tbody>' + rowsH + '</tbody></table></div>' }) +
        '<div class="pager">' + U.btn('Previous', { disabled: true }) + '<span class="tnum">1–' + Math.min(50, D.counts[tab]) + ' of ' + D.counts[tab] + '</span>' + U.btn('Next') + '</div>';
    } else {
      var copyRow = st.filtered ? '<div class="row" style="gap:8px">' + U.btn('Copy emails', { full: true, icon: 'copy', act: 'toast:Copied ' + people.length + ' emails.' }) + U.btn('Copy phones', { full: true, icon: 'copy', act: 'toast:Copied ' + people.length + ' phone numbers.' }) + '</div>' : '';
      body = U.box({ body: copyRow + people.map(memberRow).join('') }) + (st.filtered ? '' : '<div style="text-align:center;margin-top:16px">' + U.btn('Show more', { size: 'lg' }) + '</div>');
    }
    var overlay = st.overlay === 'filter' ? filterPanel(ctx) : '';
    return { nav: 'roster', body: head + body, overlay: overlay, toast: st.toast, width: isD(ctx) ? 'wide' : '' };
  };
  function filterPanel(ctx) {
    var inner = '<div class="field">' + '<div class="f-label">Saved filters</div>' + U.input({ value: 'Behind on service', select: true }) + '</div>' +
      U.field({ label: 'Progress', inp: { value: 'Behind on Service', select: true } }) + U.field({ label: 'PNM class', inp: { value: 'Fall 2025', select: true } }) + U.field({ label: 'Position', inp: { ph: 'Any position', select: true } }) +
      '<div style="margin-top:8px">' + U.check(false, 'Missing required fields') + U.check(false, 'Email bounces') + '</div>' +
      '<a href="#" style="display:inline-flex;align-items:center;gap:8px;margin-top:8px" data-act="note:Save this filter">' + I('bookmark', 16) + 'Save this filter</a>';
    if (isD(ctx)) {
      return '<div class="popover menu open-in" style="top:236px;right:42px;width:360px;padding:16px" role="dialog" aria-label="Filter actives">' + inner + '<div style="margin-top:16px"><a href="#" data-act="unfilter">Clear all</a></div></div>';
    }
    return sheet(ctx, { title: 'Filter actives', body: inner, foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: 'unfilter' }) + U.btn('Show 14 members', { v: 'primary', size: 'lg', cls: 'grow', act: 'apply-filter', attrs: { style: 'flex:1' } }), cls: 'tall' });
  }

  S.profile = function (ctx, st) {
    st = st || {};
    var mm = D.member(st.id || D.me), own = mm.id === D.me;
    var labels = '<div class="labels" style="margin-top:8px">' + U.lbl('', mm.type) + (mm.pos ? U.lbl('', mm.pos) : '') + '</div>';
    var edit = own ? U.btn('Edit profile', { icon: 'pencil', go: 'profile-edit', full: isD(ctx), size: isD(ctx) ? 'md' : 'lg' }) : '';
    var contact = U.fact('phone', '<a href="#">' + esc(mm.phone) + '</a>', null, { tail: U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy phone number', act: 'toast:Copied.', size: isD(ctx) ? 'md' : 'lg' }) }) +
      U.fact('mail', '<a href="#">' + esc(mm.email) + '</a>', null, { tail: U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy email', act: 'toast:Copied.', size: isD(ctx) ? 'md' : 'lg' }) }) +
      U.fact('calendar', esc(mm.birthday || 'June 4'), 'Birthday') + (window.FAMTREE ? window.FAMTREE.profileFact(ctx, mm) : '') +
      (own ? U.fact('user', esc(mm.fullFirst || mm.first), 'Full first name', { tail: U.lbl('', 'Officers only') }) : '');
    var positions = U.box({ title: 'Positions', body: mm.pos ? U.row({ title: esc(mm.pos), meta: 'Executive board · Spring 2027' }) : U.emptyRow('No positions this term.') });
    var prog = U.box({ title: 'Progress', body: (own ? D.progress : D.progressOther).map(U.progRow).join('') });
    var about = U.box({ title: 'About', body: '<div class="fact-l"><span class="k">Major</span><span>Mechanical engineering</span></div><div class="fact-l"><span class="k">PNM class</span><span>' + esc(mm.cls) + '</span></div><div class="fact-l"><span class="k">Big</span><span><a href="#">Priya Raman</a></span></div><div class="fact-l"><span class="k">Hometown</span><span>Chula Vista</span></div>' });
    var body;
    if (isD(ctx)) {
      body = '<div class="detail left"><div>' + U.av(mm, 96) + '<h1 style="font-size:24px;line-height:32px;font-weight:600;margin-top:16px">' + esc(U.name(mm)) + '</h1><div class="t-small muted">' + esc(mm.pronouns) + '</div>' + labels +
        '<div style="margin-top:16px">' + edit + '</div><div class="contact-l" style="margin-top:16px">' + contact + '</div></div><div class="stack">' + prog + positions + about + '</div></div>';
    } else {
      body = '<div style="display:flex;gap:16px;align-items:flex-start">' + U.av(mm, 64) + '<div style="min-width:0"><h1 class="t-page">' + esc(U.name(mm)) + '</h1><div class="t-small muted">' + esc(mm.pronouns) + '</div>' + labels + '</div></div>' +
        (edit ? '<div style="margin-top:16px">' + edit + '</div>' : '') + '<div class="stack" style="margin-top:16px">' + U.box({ title: 'Contact', body: contact }) + positions + prog + about + '</div>';
    }
    var overlay = st.overlay === 'account' ? accountMenu(ctx) : '';
    return { nav: own ? 'home' : 'roster', back: isD(ctx) ? null : own ? null : 'Roster', body: body, toast: st.toast, overlay: overlay };
  };
  function accountMenu(ctx) {
    // DESIGN.md › Member settings: the name and sign-in email (not a button), then Your profile and Settings, then Sign out.
    var me = ME();
    var items = '<div class="menu-who"><div class="row-title">' + esc(U.name(me)) + '</div><div class="row-meta">' + esc(me.email) + '</div></div><div class="menu-div"></div>' +
      '<a href="#" class="menu-item" role="menuitem" data-go="profile:' + D.me + '">' + I('user', 16) + 'Your profile</a><a href="#" class="menu-item" role="menuitem" data-go="settings">' + I('settings', 16) + 'Settings</a><div class="menu-div"></div><a href="#" class="menu-item" role="menuitem" data-go="signin">' + I('log-out', 16) + 'Sign out</a>';
    return '<div class="popover menu acct-menu open-in" style="top:60px;right:' + (isD(ctx) ? 32 : 12) + 'px" role="menu" aria-label="Account">' + items + '</div>';
  }

  S.profileEdit = function (ctx, st) {
    st = st || {};
    var mm = ME();
    var photo = '<div style="display:flex;gap:16px;align-items:center">' + U.av(mm, 96) + '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start">' + U.btn('Change photo', { act: 'crop' }) + U.btn('Remove photo', { v: 'danger-outline' }) + '</div></div>';
    var form = '<div class="field"><div class="f-label">Profile photo<span class="opt">Optional</span></div>' + photo + '</div>' +
      '<div class="form-section"><h2 class="t-section">Name</h2>' + U.field({ label: 'First name', inp: { value: mm.fullFirst } }) + U.field({ label: 'Middle name', opt: true, inp: {} }) + U.field({ label: 'Last name', inp: { value: mm.last } }) + U.field({ label: 'Preferred first name', opt: true, hint: 'Shown everywhere in HQ.', inp: { value: mm.first } }) +
      '<div class="field"><div class="f-label">Pronouns<span class="opt">Optional</span></div><div class="radios">' + U.radio(true, 'He/him') + U.radio(false, 'She/her') + U.radio(false, 'They/them') + U.radio(false, 'Something else') + '</div></div></div>' +
      '<div class="form-section"><h2 class="t-section">Contact</h2>' + U.field({ label: 'Phone', inp: { value: mm.phone } }) + U.field({ label: 'Email', inp: { value: mm.email } }) + '</div>';
    var buttons = isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + U.btn('Save changes', { v: 'primary', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', go: 'profile:' + D.me }) + '</div>' : '';
    var overlay = st.overlay === 'crop' ? cropModal(ctx) : '';
    return { nav: 'home', back: isD(ctx) ? null : 'Profile', width: 'form', body: pageHead(ctx, 'Edit profile') + '<div class="form">' + form + buttons + '</div>', actionBar: U.btn('Save changes', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'profile:' + D.me }), overlay: overlay, toast: st.toast };
  };
  function cropModal(ctx) {
    var body = '<div class="stage" tabindex="0" aria-label="Photo. Drag to move it."><div class="photo">' + I('image', 32) + '<span class="t-small" style="margin-top:-40%">Placeholder photo</span></div><div class="dim"><div class="circ"></div></div></div>' +
      '<div class="slider">' + U.btn('', { v: 'icon', icon: 'zoom-out', aria: 'Zoom out', size: 'md' }) + '<div class="trk"><i style="width:40%"></i><span class="knob" style="left:40%" role="slider" aria-label="Zoom" aria-valuenow="40"></span></div>' + U.btn('', { v: 'icon', icon: 'zoom-in', aria: 'Zoom in', size: 'md' }) + '</div>' +
      '<p class="t-small muted" style="margin-top:12px">Drag to move the photo. The corners don’t show where HQ shows it as a circle.</p>';
    return isD(ctx) ? dialog(ctx, { title: 'Crop your photo', body: body, foot: U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save photo', { v: 'primary', act: 'save-photo' }) })
      : sheet(ctx, { title: 'Crop your photo', body: body, foot: U.btn('Save photo', { v: 'primary', size: 'lg', act: 'save-photo' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true, cls: 'tall' });
  }

  S.tasks = function (ctx, st) {
    return { nav: 'tasks', back: null, body: pageHead(ctx, 'Tasks') + U.box({ title: 'My tasks', counter: D.tasks.filter(function (t) { return !t.done; }).length, body: D.tasks.map(taskRow).join('') }) };
  };

  // st.posted: just after Post announcement on the form, its post on top and the toast "Posted.".
  S.announcements = function (ctx, st) {
    st = st || {};
    var canPost = ctx.role !== 'member'; // "send announcements" (DESIGN.md › Announcements)
    // The form's post (S.announcementForm), by the person posting it.
    var list = st.posted ? [{ who: D.me, when: 'Just now', aud: 'Actives, PNMs', text: 'Spring formal tickets are on sale until Fri, Mar 26. Pay for yours on What I owe.', img: { h: 200, alt: 'Spring formal flyer with the date and ticket price' } }].concat(D.announcements) : D.announcements;
    var body = pageHead(ctx, 'Announcements', canPost ? { action: { text: 'New announcement', icon: 'plus', go: 'announcement-form' } } : {}) +
      U.box({ body: st.empty ? U.empty({ icon: 'megaphone', title: 'No announcements.', btn: canPost ? U.btn('New announcement', { size: isD(ctx) ? 'md' : 'lg' }) : '' }) : list.map(function (a) { return annRow(a); }).join('') });
    var overlay = st.overlay === 'image' ? (isD(ctx) ? dialog(ctx, { title: 'Spring formal flyer', cls: 'image', body: '<div class="ann-img" style="height:420px;margin:0">' + I('image', 32) + '<span class="t-small">Placeholder image</span></div>' }) : '<div class="backdrop"></div><div class="sheet full open-in" role="dialog" aria-label="Image"><div class="dlg-h"><h2 class="t-section">Spring formal flyer</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'close-overlay' }) + '</div><div class="dlg-b" style="display:grid;place-items:center"><div class="ann-img" style="height:480px;width:100%;margin:0">' + I('image', 32) + '<span class="t-small">Placeholder image</span></div></div></div>') : '';
    return { nav: 'announcements', body: body, overlay: overlay, toast: st.posted ? U.toast('Posted.') : st.toast };
  };
  S.announcementForm = function (ctx, st) {
    st = st || {};
    var upload = isD(ctx)
      ? '<div class="drop' + (st.over ? ' over' : '') + '">' + I('upload', 24) + (st.over ? '<div class="lead">Drop to upload</div>' : '<div class="lead">Drag files here or <a href="#">choose files</a></div><div class="t-small">Flyers and photos (PNG or JPG), or PDFs up to 10 MB.</div>') + '</div>'
      : U.btn('Choose file', { icon: 'upload', full: true, size: 'lg' });
    var files = U.box({ cls: '', body: U.fileRow({ name: 'Spring formal flyer.png', meta: 'PNG · 820 KB', icon: 'image', one: true, saved: true }) });
    var form = U.field({ label: 'Text', input: '<div class="ta">Spring formal tickets are on sale until Fri, Mar 26. Pay for yours on What I owe.</div>' }) +
      '<div class="field"><div class="f-label">Image<span class="opt">Optional</span></div>' + (isD(ctx) ? '' : '<div class="f-hint">Flyers and photos (PNG or JPG), or PDFs up to 10 MB.</div>') + (st.noFile ? upload : files) + '</div>' +
      U.field({ label: 'Image description', hint: 'For members who use a screen reader.', inp: { value: 'Spring formal flyer with the date and ticket price' } }) +
      '<div class="field"><div class="f-label">Who it’s for</div>' + U.input({ icon: 'search', ph: 'Search people, groups and positions' }) +
      '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: 'Actives', meta: 'Account type · 52 members' }) + U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: 'PNMs', meta: 'Account type · 18 members' }) + '</div><div class="t-small muted" style="margin-top:8px">Covers 70 members</div></div>' +
      '<div style="margin-top:8px">' + U.check(false, 'Urgent', 'Pushed to phones once push notifications are on.') + '</div>';
    var buttons = isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + U.btn('Post announcement', { v: 'primary', act: 'toast:Posted.' }) + U.btn('Cancel', { v: 'invisible', go: 'announcements' }) + '</div>' : '';
    return { nav: 'announcements', back: isD(ctx) ? null : 'Announcements', width: 'form', body: pageHead(ctx, 'New announcement') + '<div class="form">' + form + buttons + '</div>',
      actionBar: U.btn('Post announcement', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Posted.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'announcements' }) };
  };

  S.notifications = function (ctx, st) {
    st = st || {};
    var all = st.tab === 'all', list = all ? D.notifications : D.notifications.filter(function (n) { return n.unread; });
    var rows = list.map(notifRow).join('');
    // The page header opens notification settings (DESIGN.md › Bell and notifications).
    var nhead = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Notifications</h1></div>' + (isD(ctx) ? U.btn('Notification settings', { icon: 'settings', size: 'lg', go: 'set-notifications' }) : U.btn('', { v: 'icon', icon: 'settings', aria: 'Notification settings', size: 'lg', go: 'set-notifications' })) + '</div>';
    return { nav: 'home', back: isD(ctx) ? null : 'Home', body: nhead + '<div class="bleed">' + U.tabs([{ t: 'Unread', n: D.notifications.filter(function (n) { return n.unread; }).length, cur: !all, act: 'ntab:unread' }, { t: 'All', n: D.notifications.length, cur: all, act: 'ntab:all' }]) + '</div><div style="height:16px"></div>' +
      U.box({ body: st.empty ? U.emptyRow('No notifications.') : rows }) };
  };
  // Each row opens something (DESIGN.md › Notification wording, "Opens"), so it's a link; n.nolink for the one that opens nothing (a deleted event).
  function notifRow(n) { var tag = n.nolink ? 'div' : 'a'; return '<' + tag + ' class="notif-row' + (n.unread ? ' unread' : '') + '"' + (n.nolink ? '' : ' href="#" style="color:inherit;text-decoration:none"') + '>' + I(n.icon, 16) + '<div class="row-main"><div>' + n.html + '</div><div class="row-meta">' + esc(n.when) + '</div></div></' + tag + '>'; }
  function bellMenu(ctx) {
    var inner = D.notifications.slice(0, 5).map(notifRow).join('') + '<div class="notif-foot"><a href="#" data-act="mark-read">Mark all as read</a><a href="#" data-go="notifications">See all notifications</a></div>';
    if (isD(ctx)) return '<div class="popover menu open-in" style="top:60px;right:72px;width:360px;padding:0;overflow:hidden" role="dialog" aria-label="Notifications">' + inner + '</div>';
    return sheet(ctx, { title: 'Notifications', body: '<div style="margin:0 -16px -16px">' + inner + '</div>' });
  }
  function moreSheet(ctx) {
    if (isD(ctx)) return ''; // desktop shows everything in the sidebar
    var it = function (t) { return '<a href="#" class="menu-item" data-go="' + t[0] + '">' + I(t[2], 16) + '<span>' + t[1] + '</span>' + (t[3] ? U.counter(t[3]) : '') + '</a>'; };
    var list = '<div class="more-list">' + [MEMBER_NAV[3], MEMBER_NAV[4], MEMBER_NAV[8], MEMBER_NAV[9], MEMBER_NAV[6], MEMBER_NAV[7]].map(it).join('') +
      (showOfficer(ctx) ? '<div class="gh">Officer</div>' + officerNav(ctx).map(it).join('') : '') + (showAdmin(ctx) ? '<div class="gh">Admin</div>' + adminNav(ctx).map(it).join('') : '') +
      '<div class="gh">Links</div>' + D.links.map(function (l, i) { return it(['link' + i, l, 'external-link']); }).join('') +
      '<div class="menu-div"></div>' + it(['settings', 'Settings', 'settings']) + it(['help', 'Help', 'circle-help']) + it(['bug', 'Report a bug', 'bug']) + it(['signin', 'Sign out', 'log-out']) + '</div>';
    if (ctx.size === 'tablet') return '<div class="backdrop" data-act="close-overlay"></div><div class="sheet left open-in" role="dialog" aria-label="More"><div class="dlg-h"><h2 class="t-section">More</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'close-overlay' }) + '</div><div class="dlg-b">' + list + '</div></div>';
    return sheet(ctx, { title: 'More', body: list, cls: 'tall' });
  }

  S.calendar = function (ctx) {
    return { nav: 'calendar', body: pageHead(ctx, 'Calendar') + nd('The month calendar and the member’s own calendar view') };
  };
  S.placeholder = function (ctx, st) {
    return { sys: !!st.sys, nav: st.nav || 'more', body: pageHead(ctx, st.title || 'Page') + '<div class="nd"><div class="t-section" style="color:var(--fg-default)">Not drawn in DESIGN.md</div><p style="margin-top:8px">' + esc(st.text || 'This page is built from the page patterns, but DESIGN.md doesn’t draw it screen by screen.') + '</p></div>' };
  };

  S.files = function (ctx, st) {
    st = st || {};
    var grid = st.view !== 'list';
    var sw = U.segs([['List', 'list'], ['Large icons', 'layout-grid']], grid ? 1 : 0, { icons: true, aria: 'View', act: 'fview' });
    var tiles = '<div class="grid-tiles">' + D.files.map(function (f) {
      return '<div class="tile" tabindex="0"><div class="tile-prev">' + I(f.kind, 32) + '</div><div class="tile-foot"><div style="flex:1;min-width:0"><div class="nm">' + esc(f.name) + '</div><div class="t-small muted">' + esc(f.updated) + '</div></div>' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + f.name, size: 'md' }) + '</div></div>';
    }).join('') + '</div>';
    var rows = D.files.map(function (f) { return U.row({ lead: '<span class="thumb">' + I(f.kind, 16) + '</span>', title: esc(f.name), meta: esc(f.meta + ' · ' + f.updated), link: true }); }).join('');
    var body = pageHead(ctx, 'Shared files') + '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search files' }) + U.btn('Sort', { icon: 'arrow-up-down' }) + '</div>' +
      U.box({ head: '<h2 class="t-section">Files</h2>' + U.counter(D.files.length), aside: '<span>Last updated</span>' + sw, body: st.empty ? U.empty({ icon: 'folder', title: 'No shared files yet', btn: U.btn('Add from Google Drive', { size: isD(ctx) ? 'md' : 'lg' }) }) : grid ? tiles : rows });
    return { nav: 'files', body: body };
  };

  S.closingQueue = function (ctx, st) {
    st = st || {};
    var rows = D.past.filter(function (e) { return e.state === 'to-close'; }).map(function (e) {
      return U.row({ title: esc(e.title), meta: e.date + ' · ' + e.signed + ' signed up', link: true, go: 'close:' + e.id, extra: '<div class="labels row-labels">' + e.credit.map(function (c) { return U.reqLbl(c); }).join('') + '</div>' });
    }).join('');
    return { nav: 'closing', body: pageHead(ctx, 'Closing queue') + U.box({ title: 'Waiting to be closed', counter: st.empty ? 0 : 1, body: st.empty ? U.emptyRow('No events waiting to be closed.') : rows }) };
  };

  // Closing an event. st.decisions overrides; st.overlay: confirm | credit | menu
  S.close = function (ctx, st) {
    st = st || {};
    var e = findEvent(st.id || 'p1');
    var rows = D.attendance.map(function (a, i) { var d = st.decisions ? st.decisions[i] : a.d; return { a: a, d: d, m: D.member(a.id) }; });
    var undecided = rows.filter(function (r) { return !r.d; }).length;
    var segOpts = [['Approved', 'check', 'ok'], ['Rejected', 'x', 'no'], ['Excused', null, '']];
    var idx = function (d) { return d === 'ok' ? 0 : d === 'no' ? 1 : d === 'ex' ? 2 : -1; };
    var approveAll = U.btn('Approve everyone who checked in', { icon: 'check', size: isD(ctx) ? 'sm' : 'lg', full: !isD(ctx), act: 'approve-all' });
    var box;
    if (isD(ctx)) {
      box = U.box({ head: '<h2 class="t-section">Attendance</h2>' + U.counter(rows.length) + '<span class="t-small muted">' + undecided + ' to decide</span>', aside: approveAll,
        body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Member</th><th>What happened</th><th>Credit</th><th>Decision</th><th style="width:48px"><span style="position:absolute;width:1px;height:1px;overflow:hidden">Actions</span></th></tr></thead><tbody>' + rows.map(function (r, i) {
          return '<tr><td><span class="who">' + U.av(r.m, 24) + '<span class="strong nw">' + esc(U.name(r.m)) + '</span></span></td><td class="t-small muted">' + esc(r.a.what) + '</td><td class="nw">' + (r.a.changed ? '<span style="color:var(--attention-fg)">' + esc(r.a.changed) + '</span>' : esc(e.credit.join(', '))) + '</td><td>' + U.segs(segOpts, idx(r.d), { act: 'decide' + i, aria: 'Decision for ' + U.name(r.m), style: 'width:300px' }) + '</td><td>' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + U.name(r.m), size: 'md', act: 'close-menu' }) + '</td></tr>';
        }).join('') + '</tbody></table></div>' });
    } else {
      box = U.box({ title: 'Attendance', counter: rows.length, aside: undecided + ' to decide', body: '<div class="row">' + approveAll + '</div>' + rows.map(function (r, i) {
        return '<div class="row" style="display:block"><div style="display:flex;gap:12px;align-items:flex-start">' + U.av(r.m, 32) + '<div class="row-main"><div class="row-title">' + esc(U.name(r.m)) + '</div><div class="row-meta">' + esc(r.a.what) + '</div>' + (r.a.changed ? '<div class="t-small" style="color:var(--attention-fg)">Credit changed: ' + esc(r.a.changed) + '</div>' : '') + '</div>' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + U.name(r.m), act: 'close-menu' }) + '</div>' +
          '<div style="margin-top:8px">' + U.segs(segOpts, idx(r.d), { act: 'decide' + i, aria: 'Decision for ' + U.name(r.m) }) + '</div></div>';
      }).join('') });
    }
    var head = pageHead(ctx, 'Close event', { sub: esc(e.date) + ' · Credit: ' + esc(e.credit.join(', ')) });
    var counts = { ok: 0, no: 0, ex: 0 }; rows.forEach(function (r) { if (r.d) counts[r.d]++; });
    var overlay = '';
    if (st.overlay === 'confirm') {
      overlay = confirmBox(ctx, { title: 'Close this event?', text: 'Approved members get their credit now. You can reopen the event later.',
        affected: U.box({ body: U.row({ title: counts.ok + ' approved, ' + counts.no + ' rejected, ' + counts.ex + ' excused', meta: undecided ? undecided + ' with no decision yet. They get no credit.' : 'Everyone has a decision.' }) }),
        danger: U.btn('Close event', { v: 'primary', size: isD(ctx) ? 'md' : 'lg', act: 'do-close' }) });
    } else if (st.overlay === 'credit') {
      overlay = modal(ctx, { title: 'Change credit', body: '<p class="t-small muted" style="margin-bottom:16px">For Marcus Brown at ' + esc(e.title) + '.</p>' + U.field({ label: 'Service', inp: { value: '2', suffix: 'hours' } }) + U.field({ label: 'Fellowship', inp: { value: '1', suffix: 'events' } }),
        foot: isD(ctx) ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save credit', { v: 'primary', act: 'close-overlay' }) : U.btn('Save credit', { v: 'primary', size: 'lg', act: 'close-overlay' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
    } else if (st.overlay === 'menu') {
      overlay = '<div class="popover menu open-in" style="top:' + ({ desktop: 344, tablet: 433, phone: 425 })[ctx.size] + 'px;right:' + ({ desktop: 49, tablet: 41, phone: 33 })[ctx.size] + 'px" role="menu"><a href="#" class="menu-item" data-act="credit">' + I('pencil', 16) + 'Change credit…</a><a href="#" class="menu-item" data-go="profile:mb">' + I('user', 16) + 'View profile</a></div>';
    }
    // Desktop: the table takes the page's width (its 300px decision control doesn't fit beside a right column); Close event sits right of the title.
    var headD = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Close event</h1><div class="ph-sub">' + esc(e.date) + ' · Credit: ' + esc(e.credit.join(', ')) + '</div></div><div class="ph-act">' + U.btn('Close event', { v: 'primary', size: 'lg', act: 'confirm-close' }) + '<span class="t-small muted">' + undecided + ' people have no decision yet.</span></div></div>';
    var body = isD(ctx) ? headD + box : head + box;
    return { nav: 'closing', back: isD(ctx) ? null : e.title, body: body, actionBar: U.btn('Close event', { v: 'primary', size: 'bar', cls: 'grow', act: 'confirm-close' }), overlay: overlay, toast: st.toast };
  };

  // Roster check. st.tab, st.mode: '' | 'unsaved' | 'errors' ; st.overlay: 'leave'
  S.rosterCheck = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'all';
    // A row can carry two flags (r.flag, r.flag2): Noah Williams is missing fields and his email bounces.
    var has = function (r, f) { return [r.flag, r.flag2].some(function (x) { return x && x[1] === f; }); };
    var rows = D.rosterCheck.filter(function (r) { return tab === 'all' || (tab === 'missing' && has(r, 'Missing fields')) || (tab === 'bounce' && has(r, 'Email bounces')); });
    if (st.emptyTab) rows = [];
    var unsaved = st.mode === 'unsaved' || st.mode === 'errors';
    var cell = function (v, key, r) {
      var changed = unsaved && ((r.id === 'nw' && key === 'phone') || (r.id === 'gl' && key === 'email'));
      var bad = st.mode === 'errors' && r.id === 'gl' && key === 'email';
      var val = changed && key === 'phone' ? '(619) 555-0186' : changed && key === 'email' ? 'grace.liu@example' : v;
      var sel = key === 'type';
      return '<td class="edit" data-act="edit-cell">' + U.input({ value: val, ph: sel ? '' : 'Add', select: sel, state: bad ? 'error changed' : changed ? 'changed' : '' }) + (bad ? '<div class="f-err" style="white-space:normal">' + I('circle-alert', 16) + '<span>Enter an email address, like name@example.com.</span></div>' : '') + '</td>';
    };
    var table = rows.length ? '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th class="sticky-col">Name</th><th>Email</th><th>Phone</th><th>Account type, Spring 2027</th><th>Birthday</th><th>Major</th></tr></thead><tbody>' + rows.map(function (r) {
      var mm = D.member(r.id);
      return '<tr><td class="sticky-col" style="min-width:' + (isD(ctx) ? 200 : 150) + 'px"><a href="#" class="strong" data-go="profile:' + r.id + '">' + esc(U.name(mm)) + '</a>' + (r.flag ? '<div class="labels" style="margin-top:4px">' + U.lbl(r.flag[0], r.flag[1]) + (r.flag2 ? U.lbl(r.flag2[0], r.flag2[1]) : '') + '</div>' : '') + '</td>' +
        cell(r.email, 'email', r) + cell(r.phone, 'phone', r) + cell(r.type, 'type', r) + cell(r.birthday, 'birthday', r) + cell(r.major, 'major', r) + '</tr>';
    }).join('') + '</tbody></table>' + '<span class="fade-edge"></span>' + '</div>'
      : U.empty({ icon: 'check', title: tab === 'bounce' ? 'No emails are bouncing.' : 'No one is missing required fields.' });
    var head = unsaved && isD(ctx) ? '<h2 class="t-section">2 unsaved changes</h2>' : '<h2 class="t-section">' + rows.length + (rows.length === 1 ? ' member' : ' members') + '</h2>';
    var aside = unsaved && isD(ctx) ? U.btn('Discard', { size: 'md', act: 'discard' }) + U.btn('Save changes', { v: 'primary', size: 'md', act: 'save-check' }) : '';
    var flash = st.mode === 'errors' ? U.flash('danger', '1 row wasn’t saved. Your other changes are still here.', '<a href="#">Grace Liu: enter an email address, like name@example.com.</a>') + '<div style="height:16px"></div>' : '';
    var body = pageHead(ctx, 'Roster check') + '<div class="bleed">' + U.tabs([{ t: 'All', n: D.rosterCheck.length, cur: tab === 'all', act: 'ctab:all' }, { t: 'Missing fields', n: D.rosterCheck.filter(function (r) { return has(r, 'Missing fields'); }).length, cur: tab === 'missing', act: 'ctab:missing' }, { t: 'Email bounces', n: D.rosterCheck.filter(function (r) { return has(r, 'Email bounces'); }).length, cur: tab === 'bounce', act: 'ctab:bounce' }]) + '</div><div style="height:16px"></div>' +
      flash + U.box({ head: head, aside: aside, body: table });
    var overlay = st.overlay === 'leave' ? confirmBox(ctx, { title: 'Leave without saving?', text: '2 changes will be lost.', cancel: 'Stay', danger: U.btn('Leave', { v: 'danger', size: isD(ctx) ? 'md' : 'lg', act: 'close-overlay' }) }) : '';
    return { nav: 'members', width: 'wide', body: body, actionBar: unsaved ? U.btn('Save 2 changes', { v: 'primary', size: 'bar', cls: 'grow', act: 'save-check' }) + U.btn('Discard', { size: 'bar', act: 'discard' }) : null, overlay: overlay, toast: st.toast };
  };

  // Import a spreadsheet. st.step 1-4; st.file: none|chosen|uploading|wrong|over; st.err (step 2)
  S.import = function (ctx, st) {
    st = st || {};
    var step = st.step || 1, body = '', next = '', back = step > 1 && step < 4;
    var titles = { 1: 'Choose a file', 2: 'Match columns', 3: 'Check the preview', 4: 'Done' };
    if (step === 1) {
      var f = st.file || 'none';
      var upload = isD(ctx)
        ? '<div class="drop' + (f === 'over' ? ' over' : '') + '" data-act="choose-file">' + I('upload', 24) + (f === 'over' ? '<div class="lead">Drop to upload</div>' : '<div class="lead">Drag files here or <a href="#">choose files</a></div><div class="t-small">A CSV file with a column of names and, if you have them, a column of emails.</div>') + '</div>'
        : U.btn('Choose file', { icon: 'upload', full: true, size: 'lg', act: 'choose-file' });
      var fileBox = f === 'chosen' ? U.box({ body: U.fileRow({ name: 'apoonline-members.csv', meta: 'CSV · 48 KB', icon: 'file-spreadsheet', one: true }) })
        : f === 'uploading' ? U.box({ body: U.fileRow({ name: 'apoonline-members.csv', uploading: '1.2 of 3.4 MB', pct: 35, icon: 'file-spreadsheet' }) })
        : f === 'wrong' ? U.box({ body: U.fileRow({ name: 'members.xlsx', bad: 'HQ can’t use this kind of file. Choose a CSV.' }) }) : '';
      body = '<div class="field"><div class="f-label">Spreadsheet</div>' + (isD(ctx) ? '' : '<div class="f-hint">A CSV file with a column of names and, if you have them, a column of emails.</div>') + (f === 'chosen' || f === 'uploading' ? '' : upload) + (fileBox ? '<div style="margin-top:8px">' + fileBox + '</div>' : '') + '</div>';
      next = U.btn(f === 'uploading' ? 'Uploading…' : 'Match columns', { v: 'primary', size: isD(ctx) ? 'md' : 'bar', cls: isD(ctx) ? '' : 'grow', disabled: f !== 'chosen', act: 'import-next' });
    } else if (step === 2) {
      body = U.box({ title: 'Columns', counter: D.importCols.length, body: D.importCols.map(function (c, i) {
        var bad = st.err && i === 0;
        return '<div class="row" style="display:block"><div class="row-title">' + esc(c.col) + '</div><div class="row-meta" style="margin-bottom:8px">' + esc(c.sample) + '</div>' + U.input({ value: bad ? 'Don’t import' : c.to, select: true, state: bad ? 'error' : '' }) + (bad ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Match a column to Name.</span></div>' : '') + '</div>';
      }).join('') });
      next = U.btn('Preview import', { v: 'primary', size: isD(ctx) ? 'md' : 'bar', cls: isD(ctx) ? '' : 'grow', act: 'import-next' });
    } else if (step === 3) {
      var tab = st.tab || 'all';
      var rows = D.importRows.filter(function (r) { return tab === 'all' || (tab === 'ready' ? r[1][0] !== 'danger' : r[1][0] === 'danger'); });
      body = '<p class="measure">Nothing is saved until you import, and HQ doesn’t keep the file.</p><p style="margin-top:12px" class="tnum"><b>197</b> ready · <span class="danger-text strong">3 won’t import</span></p>' +
        '<div class="bleed">' + U.tabs([{ t: 'All', n: 200, cur: tab === 'all', act: 'itab:all' }, { t: 'Ready', n: 197, cur: tab === 'ready', act: 'itab:ready' }, { t: 'Won’t import', n: 3, cur: tab === 'bad', act: 'itab:bad' }]) + '</div><div style="height:16px"></div>' +
        U.box({ body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sticky-col">Name</th><th>Result</th><th>Email</th><th>PNM class</th></tr></thead><tbody>' + rows.map(function (r) {
          return '<tr><td class="sticky-col strong nw">' + esc(r[0]) + '</td><td>' + U.lbl(r[1][0], r[1][1]) + '</td><td>' + (r[2] ? esc(r[2]) : '<span class="muted">—</span>') + '</td><td class="nw">' + esc(r[3]) + '</td></tr>';
        }).join('') + '</tbody></table>' + (isD(ctx) ? '' : '<span class="fade-edge"></span>') + '</div>' });
      next = U.btn('Import 197 people', { v: 'primary', size: isD(ctx) ? 'md' : 'bar', cls: isD(ctx) ? '' : 'grow', act: 'import-next' });
    } else {
      body = U.box({ body: U.empty({ icon: 'check', title: '197 people imported', text: 'Invitations go out over the next few minutes.', btn: U.btn('See invitations', { size: isD(ctx) ? 'md' : 'lg', go: 'members' }) }) });
    }
    var backBtn = back ? U.btn('Back', { size: isD(ctx) ? 'md' : 'bar', act: 'import-back' }) : (step === 1 ? U.btn('Cancel', { v: 'invisible', size: isD(ctx) ? 'md' : 'bar', go: 'members' }) : '');
    var page = U.steps(step, 4) + '<h1 class="t-page" style="margin-bottom:16px">' + titles[step] + '</h1>' + body + (isD(ctx) && step < 4 ? '<div class="btn-row" style="margin-top:24px">' + next + backBtn + '</div>' : '');
    return { nav: 'members', back: isD(ctx) ? null : 'Invitations', width: step === 3 ? '' : 'form', body: '<div class="form" style="' + (step === 3 ? 'max-width:none' : '') + '">' + page + '</div>', actionBar: step < 4 ? next + backBtn : null };
  };

  // Event form, showing the Linked events section. st.err: shares don't add up; st.overlay: picker
  S.eventForm = function (ctx, st) {
    st = st || {};
    var share = function (v, err) { return '<div class="inp' + (err ? ' error' : '') + '" style="width:72px;flex:none"><span class="v tnum">' + v + '</span><span class="suffix">%</span></div>'; };
    var parts = [['Trail restoration at Mission Trails', 'Sat, Mar 27 · This event', st.err ? 40 : 40, false], ['Trail restoration, part 2', 'Sat, Apr 10', 30, true], ['Trail restoration, part 3', 'Sat, Apr 24', st.err ? 20 : 30, true]];
    var linked = '<div class="form-section"><h2 class="t-section">Linked events</h2><p class="f-hint" style="margin:0 0 8px">A member gets the credit only after attending every part. Each part gives its share.</p>' +
      U.box({ body: parts.map(function (pp) {
        return '<div class="row" style="align-items:center"><div class="row-main"><div class="row-title">' + esc(pp[0]) + '</div><div class="row-meta">' + esc(pp[1]) + '</div></div>' + share(pp[2], st.err) + (pp[3] ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + pp[0], size: isD(ctx) ? 'md' : 'lg' }) : '<span style="width:' + (isD(ctx) ? 32 : 40) + 'px;flex:none"></span>') + '</div>';
      }).join('') + '<div class="row" style="background:var(--canvas-subtle);font-weight:600"><div class="row-main">Total</div><span class="tnum">' + (st.err ? '90%' : '100%') + '</span><span style="width:' + (isD(ctx) ? 32 : 40) + 'px;flex:none"></span></div>' }) +
      (st.err ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Shares add up to 90%. Make them add up to 100%.</span></div>' : '') +
      '<div style="margin-top:12px">' + U.btn('Add an event', { icon: 'plus', act: 'event-picker' }) + '</div></div>';
    var details = U.field({ label: 'Title', inp: { value: 'Trail restoration at Mission Trails' } }) +
      U.field({ label: 'Date', input: U.input({ value: 'Sat, Mar 27, 2027', icon: 'calendar' }) + '<div class="t-small muted" style="margin-top:4px">Times are Pacific</div>' }) +
      '<div style="display:flex;gap:12px;margin-top:16px"><div style="flex:1">' + U.field({ label: 'Starts', inp: { value: '8:00 AM' } }) + '</div><div style="flex:1">' + U.field({ label: 'Ends', inp: { value: '12:00 PM' } }) + '</div></div>';
    var buttons = isD(ctx) ? '<div class="btn-row" style="margin-top:32px">' + U.btn('Save event', { v: 'primary', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', go: 'events' }) + '</div>' : '';
    var overlay = st.overlay === 'picker' ? eventPicker(ctx) : '';
    return { nav: 'events', back: isD(ctx) ? null : 'Events', width: 'form', body: pageHead(ctx, 'New event') + '<div class="form">' + details + linked + buttons + '</div>',
      actionBar: U.btn('Save event', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'events' }), overlay: overlay, toast: st.toast };
  };
  function eventPicker(ctx) {
    var evs = [['Canyon cleanup', 'Sat, Apr 3 · Service 3h'], ['Trail restoration, part 2', 'Sat, Apr 10 · Service 4h'], ['Trail restoration, part 3', 'Sat, Apr 24 · Service 4h'], ['Beach cleanup at Mission Bay', 'Thu, Mar 18 · Service 3h']];
    var rows = evs.map(function (x) { return '<div class="pick-row" role="option">' + U.av(null, isD(ctx) ? 24 : 32, { icon: 'calendar' }) + '<div style="min-width:0">' + (isD(ctx) ? '<span class="nm">' + esc(x[0]) + '</span> <span class="t-small muted">' + esc(x[1]) + '</span>' : '<div class="nm">' + esc(x[0]) + '</div><div class="t-small muted">' + esc(x[1]) + '</div>') + '</div></div>'; }).join('');
    if (isD(ctx)) return '<div class="popover menu open-in pick-pop" style="top:341px;left:280px;width:360px;padding:0;overflow:hidden;max-height:360px" role="listbox"><div style="padding:8px">' + U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '</div><div class="pick-h">Events</div>' + rows + '</div>';
    return sheet(ctx, { body: U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '<div style="margin:12px -16px 0"><div class="pick-h">Events</div>' + rows + '</div>', cls: 'tall' });
  }

  S.confirm = function (ctx, st) {
    var ev = findEvent('e1');
    var base = S.event(ctx, { id: 'e1', my: 'none' });
    var affected = U.box({ title: '14 members lose their sign-up', body: D.members.slice(1, 5).map(function (x) { return U.row({ lead: U.av(x, 32), title: esc(U.name(x)) }); }).join('') + U.row({ title: '<a href="#">Show 10 more</a>' }) });
    base.overlay = confirmBox(ctx, { title: 'Delete this event?', text: 'Everyone signed up loses their spot, and ' + esc(ev.title) + ' comes off the Service calendar.', affected: affected, danger: U.btn('Delete event', { v: 'danger', size: isD(ctx) ? 'md' : 'lg' }) });
    return base;
  };

  S.system = function (ctx, st) {
    st = st || {};
    var boxes = D.meters.map(function (b) { return U.box({ title: b.box, aside: esc(b.plan), body: b.items.map(function (mt) { return U.meterRow(mt, st.loading); }).join('') }); }).join('');
    var backup = U.box({ title: 'Backups', body: U.fact('archive', 'Last backup ' + (st.overdue ? 'Tue, Mar 16, 3:12 AM' : 'Thu, Mar 18, 3:12 AM'), st.overdue ? '52 hours ago' : '30 hours ago', { bad: st.overdue, tail: st.overdue ? U.lbl('danger', 'Overdue') : '' }) });
    return { sys: !st.member, nav: 'system', body: '<h1 class="t-page">System</h1><p class="t-small muted" style="margin:4px 0 16px">Read when you opened this page, 9:41 AM. <a href="#" data-act="toast:Read again.">Read again</a></p><div class="stack">' + boxes + backup + '</div>', toast: st.toast };
  };

  /* ---- Pages without the app shell ---- */
  function auth(ctx, inner) { return { bare: true, body: '<div class="auth">' + inner + '</div>' }; }
  function authFoot() { return '<div class="auth-foot muted-links"><a href="#" data-go="about">About</a> · <a href="#" data-go="privacy">Privacy notice</a></div>'; }
  S.signin = function (ctx, st) {
    st = st || {};
    var err = st.error ? U.flash('danger', 'Incorrect email or password.') : '';
    return auth(ctx, U.mark(48) + '<h1>Sign in to ' + esc(D.chapter.app) + '</h1>' + err +
      '<form class="panel" data-act="signin-submit" onsubmit="return false">' + U.field({ label: 'Email', inp: { value: st.error || st.filled ? 'alex.kim@example.edu' : '', live: !!ctx.demo, type: 'email', autocomplete: 'username', aria: 'Email', state: st.focus ? 'focus' : '' } }) +
      U.field({ label: 'Password', right: '<a href="#" data-go="forgot">Forgot password?</a>', inp: { value: st.filled ? '••••••••••' : '', live: !!ctx.demo, type: 'password', autocomplete: 'current-password', aria: 'Password' } }) +
      U.btn('Sign in', { v: 'primary', full: true, size: 'lg', act: 'signin', loading: st.loading, loadingText: 'Signing in…' }) + '</form>' +
      '<div class="or">or</div>' + '<button type="button" class="btn full lg" data-act="signin">' + window.GOOGLE_G + '<span>Sign in with Google</span></button>' + authFoot());
  };
  S.twostep = function (ctx, st) {
    st = st || {};
    var field = st.backup
      ? U.field({ label: 'Backup code', inp: { value: st.used ? '4f7k-29qd' : '', mono: true, state: st.used ? 'error' : '', live: !!ctx.demo, aria: 'Backup code' }, err: st.used ? 'That code has already been used.' : null })
      : U.field({ label: 'Code', inp: { value: st.wrong ? '482 913' : '', mono: true, state: st.wrong ? 'error' : '', live: !!ctx.demo, inputmode: 'numeric', autocomplete: 'one-time-code', aria: 'Code' }, err: st.wrong ? 'That code didn’t work. Try the newest code in the app.' : null });
    return auth(ctx, U.mark(48) + '<h1>Two-step sign-in</h1><div class="panel"><p style="margin-bottom:16px">' + (st.backup ? 'Enter one of your backup codes.' : st.emailed ? 'We emailed a 6-digit code to a•••••@example.edu. It works for 10 minutes.' : 'Enter the 6-digit code from your authenticator app.') + '</p>' + field +
      U.btn('Verify', { v: 'primary', full: true, size: 'lg', act: 'verify' }) + '</div><div class="auth-foot" style="display:flex;flex-direction:column;gap:8px">' +
      (st.backup ? '<a href="#" data-act="use-app-code">Use a code from the app</a>' : '<a href="#" data-act="use-backup">Use a backup code</a>') + (st.emailed ? '<a href="#" data-act="toast:Code sent.">Send another code</a>' : '<a href="#" data-act="rs:twostep:emailed:true">Email me a code</a>') + '</div>');
  };
  S.setup2fa = function (ctx, st) {
    st = st || {};
    if (st.email) {
      return auth(ctx, U.mark(48) + '<h1>Set up two-step sign-in</h1><div class="sub">Your account needs it before you continue.</div><div class="panel"><p style="margin-bottom:16px">Enter the 6-digit code we emailed to p•••••@example.edu.</p>' +
        U.field({ label: 'Code', inp: { mono: true } }) + U.btn('Verify', { v: 'primary', full: true, size: 'lg' }) + '<div style="margin-top:12px;text-align:center" class="t-small muted">Send a new code in 0:45</div></div><div class="auth-foot"><a href="#">Sign out</a></div>');
    }
    return auth(ctx, U.mark(48) + '<h1>Set up two-step sign-in</h1><div class="sub">Your account needs it before you continue.</div><div class="panel">' +
      '<p><b>1.</b> Scan this code with an authenticator app, such as Google Authenticator.</p>' + U.qr() +
      '<p class="t-small muted" style="margin-bottom:8px">Can’t scan it? Enter this key in the app:</p><div class="codebox"><span class="t-mono">' + esc(D.authKey) + '</span>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy key', act: 'toast:Copied.', size: 'lg' }) + '</div>' +
      '<div style="height:1px;background:var(--border-default);margin:16px 0"></div>' +
      '<p style="margin-bottom:16px"><b>2.</b> Enter the 6-digit code the app shows.</p>' + U.field({ label: 'Code', inp: { value: st.wrong ? '482 913' : '', mono: true, state: st.wrong ? 'error' : '' }, err: st.wrong ? 'That code didn’t work. Try the newest code in the app.' : null }) +
      U.btn('Verify', { v: 'primary', full: true, size: 'lg', act: 'go:backup-codes' }) + '</div><div class="auth-foot" style="margin-top:16px"><a href="#" data-go="signin">Sign out</a></div>');
  };
  S.backupCodes = function (ctx, st) {
    st = st || {};
    var codes = '<div class="box"><div class="codes t-mono">' + D.backupCodes.map(function (c) { return '<span>' + c + '</span>'; }).join('') + '</div></div>';
    return auth(ctx, U.mark(48) + '<h1>Save your backup codes</h1><div class="panel"><p style="margin-bottom:16px">If you lose your phone, each code signs you in once. Keep them somewhere safe, like a password manager.</p>' + codes +
      '<div style="display:flex;gap:8px;margin-top:8px">' + U.btn('Copy', { icon: 'copy', cls: 'grow', attrs: { style: 'flex:1' }, act: 'toast:Copied.' }) + U.btn('Download', { icon: 'download', attrs: { style: 'flex:1' }, act: 'toast:Saved apo-hq-backup-codes.txt.' }) + '</div>' +
      '<div style="margin-top:8px">' + U.check(!!st.ticked, 'I’ve saved my backup codes', null, 'tick-codes') + '</div>' + U.btn('Continue', { v: 'primary', full: true, size: 'lg', disabled: !st.ticked, go: 'home' }) + '</div>');
  };
  S.invite = function (ctx, st) {
    st = st || {};
    if (st.expired || st.used) {
      return auth(ctx, U.mark(48) + '<h1>' + (st.used ? 'This invitation was already used' : 'This invitation has expired') + '</h1><div class="sub" style="margin-top:4px">Ask an officer to send you a new one.</div>' + (st.used ? '<div class="auth-foot"><a href="#" data-go="signin">Sign in</a></div>' : ''));
    }
    return auth(ctx, U.mark(48) + '<h1>Join ' + esc(D.chapter.app) + '</h1><div class="sub">liam.patel@example.edu</div><div class="panel">' +
      U.field({ label: 'Password', hint: 'At least 8 characters.', inp: {} }) + U.btn('Create account', { v: 'primary', full: true, size: 'lg', go: 'onboarding' }) + '</div>');
  };
  function readHeader(ctx, signedIn, right) {
    return '<header class="read-h"><a href="#" class="home" data-go="signin" style="display:flex;align-items:center;gap:8px;color:var(--fg-default)">' + U.mark(28) + '<span class="appname">' + esc(D.chapter.app) + '</span></a><div class="end">' + (right || (signedIn ? U.av(p.me || ME(), 32) : '<a href="#" data-go="signin">Sign in</a>')) + '</div></header>';
  }
  S.onboarding = function (ctx, st) {
    st = st || {};
    var step = st.step || 1;
    var titles = { 1: 'About you', 2: 'Contact', 3: 'Chapter details' };
    var body;
    if (step === 1) {
      body = U.field({ label: 'First name', inp: { value: 'Liam' } }) + U.field({ label: 'Middle name', opt: true, inp: {} }) + U.field({ label: 'Last name', inp: { value: 'Patel' } }) + U.field({ label: 'Preferred first name', opt: true, inp: {} }) +
        // Pronouns: a select (He/him, She/her, They/them, Something else); "Something else" shows a text field under it.
        U.field({ label: 'Pronouns', opt: true, inp: st.other ? { select: true, value: 'Something else' } : { select: true, ph: 'Choose your pronouns' } }) +
        (st.other ? U.field({ label: 'Your pronouns', inp: { ph: 'For example, ze/zir', state: 'focus' } }) : '');
    } else if (step === 2) {
      body = U.field({ label: 'Phone', inp: { value: '(619) 555-0119' } }) + U.field({ label: 'Email', inp: { value: 'liam.patel@example.edu' } });
    } else {
      body = U.field({ label: 'Birthday', hint: 'Month and day. Members see it; the year stays private.', inp: { ph: 'Month and day' } }) + U.field({ label: 'Major', inp: {} });
    }
    var nextLabel = { 1: 'Add contact details', 2: 'Add chapter details', 3: 'Go to HQ' }[step];
    // The sticky action bar on phones and tablets (on tablet it lines up with the form); desktop puts the buttons under the form.
    var phone = ctx.size !== 'desktop';
    var next = U.btn(nextLabel, { v: 'primary', size: phone ? 'bar' : 'md', cls: phone ? 'grow' : '', act: 'onb-next' });
    var back = step > 1 ? U.btn('Back', { size: phone ? 'bar' : 'md', act: 'onb-back' }) : '';
    var inner = readHeader(ctx, false, '<a href="#" data-go="signin">Sign out</a>') + '<div style="width:100%;max-width:640px;margin:0 auto;padding:' + (phone ? '16px' : '32px') + '">' + U.steps(step, 3) + '<h1 class="t-page" style="margin-bottom:16px">' + titles[step] + '</h1>' + body +
      (phone ? '' : '<div class="btn-row" style="margin-top:24px">' + next + back + '</div>') + '</div>';
    if (phone) {
      return { bare: true, body: '<div style="display:flex;flex-direction:column;min-height:100%">' + inner + '<div style="flex:1"></div><div class="actionbar" style="position:sticky;bottom:0"><div class="bar-in">' + next + back + '</div></div></div>' };
    }
    return { bare: true, body: inner };
  };
  function reading(ctx, key) {
    return { bare: true, body: readHeader(ctx, false) + '<article class="reading">' + U.md(window.CONTENT[key]) + '<footer class="read-foot muted-links"><a href="#" data-go="about">About</a> · <a href="#" data-go="privacy">Privacy notice</a></footer></article>' };
  }
  S.about = function (ctx) { return reading(ctx, 'about'); };
  S.privacy = function (ctx) { return reading(ctx, 'privacy'); };
  S.offline = function (ctx, st) {
    st = st || {};
    if (st.page) return { nav: 'home', body: U.box({ body: U.empty({ icon: 'wifi-off', title: 'You’re offline', text: 'HQ needs a connection to load this page.', btn: U.btn('Try again', { size: isD(ctx) ? 'md' : 'lg' }) }) }) };
    var r = S.home(ctx, {});
    r.gflash = U.flash('attention', 'You’re offline. Changes won’t save until you reconnect.', null, { cls: 'global-flash' });
    return r;
  };
  S.errors = function (ctx, st) {
    st = st || {};
    var b;
    if (st.kind === 'failed') b = U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: isD(ctx) ? 'md' : 'lg' }) + '</div>' });
    else if (st.kind === 'permission') b = U.box({ body: U.empty({ icon: 'lock', title: 'You don’t have permission to see this.', text: 'Ask an admin if you think you should.' }) });
    else if (st.kind === 'notfound') b = U.box({ body: U.empty({ icon: 'search', title: 'This event doesn’t exist or was deleted.', btn: '<a href="#" data-go="events">Back to Events</a>' }) });
    else if (st.kind === 'google') { var r = S.home(ctx, {}); r.gflash = U.flash('attention', 'HQ lost its connection to Google. Calendars and email won’t update until an admin reconnects it.', '<a href="#">Reconnect Google</a>', { cls: 'global-flash' }); return r; }
    return { nav: st.nav || 'events', body: pageHead(ctx, st.title || 'Events') + b };
  };
  S.toastDemo = function (ctx, st) {
    var r = S.event(ctx, { id: 'e1', my: st.error ? 'none' : 'signed' });
    r.toast = st.error ? U.toast('Couldn’t sign you up. Try again.', 'error') : U.toast('Signed up.', 'ok', 'Undo');
    return r;
  };
  S.overlay = function (ctx, st) {
    var r = st.base === 'event' ? S.event(ctx, { id: 'e1' }) : S.home(ctx, {});
    if (st.kind === 'more') r.overlay = moreSheet(ctx);
    if (st.kind === 'bell') r.overlay = bellMenu(ctx);
    if (st.kind === 'account') r.overlay = accountMenu(ctx);
    return r;
  };

  var NAMES = { 'calendar-m1': 'calendarM1', 'profile-edit': 'profileEdit', 'announcement-form': 'announcementForm', 'closing': 'closingQueue', 'roster-check': 'rosterCheck', 'event-form': 'eventForm', 'setup-2fa': 'setup2fa', 'backup-codes': 'backupCodes', 'chapter': 'chapterSettings' };
  function render(ctx, id, st) {
    if (id === 'setup' || id === 'setup-home' || id === 'setup-exec' || (st && st.inSetup)) { var c2 = {}; for (var k1 in ctx) c2[k1] = ctx[k1]; c2.inSetup = true; ctx = c2; }
    var fn = S[NAMES[id] || id];
    if (!fn) fn = S.placeholder;
    return shell(ctx, fn(ctx, st || {}));
  }
  return { render: render, shell: shell, S: S, VH: VH, moreSheet: moreSheet, bellMenu: bellMenu, accountMenu: accountMenu, sheet: sheet, dialog: dialog, modal: modal, MEMBER_NAV: MEMBER_NAV, OFFICER_NAV: OFFICER_NAV, ADMIN_NAV: ADMIN_NAV, SYS_NAV: SYS_NAV };
})();
