/* Screens and the app shell. SCR.render(ctx, id, state) returns one complete HQ app at ctx.size in ctx.theme.
   ctx = { size: 'phone'|'tablet'|'desktop', theme: 'light'|'dark', viewport: bool, role: 'officer'|'sysadmin', unread: n } */
window.SCR = (function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc;
  var VH = { phone: 844, tablet: 1024, desktop: 800 };

  // The chapter's menu in its starting order (DESIGN.md › The shell; Chapter settings › Menu; Kingsley, 2026-12-08). Events
  // holds the calendar, so there's no Calendar item. The top group (no heading) is the member's own pages; the phone tab bar
  // is that group (Home and the three after it), then More. The Chapter group is the chapter's shared pages.
  var MEMBER_NAV = [['home', 'Home', 'house'], ['events', 'Events', 'calendar-days'], ['tasks', 'Requirements', 'list-checks'], ['owe', 'What I owe', 'wallet']];
  var CHAPTER_NAV = [['roster', 'Members', 'users'], ['leaderboards', 'Leaderboards', 'list-ordered'], ['files', 'Shared files', 'folder'], ['announcements', 'Announcements', 'megaphone'], ['blog', 'Blog', 'newspaper'], ['store', 'Store', 'shopping-bag']]; // Blog: built in milestone 4 (The chapter blog)
  var TAB_NAMES = {}; // tabs use the page's own name: the phone bar shows icons only until there's room for every name (Kingsley, 2026-12-09)
  var OFFICER_NAV = [['closing', 'Closing queue', 'inbox'], ['free-time', 'Free time', 'calendar-clock'], ['requirements', 'Manage requirements', 'clipboard-list'], ['money', 'Money', 'banknote'], ['reports', 'Reports', 'chart-column'], ['ann-manage', 'Manage announcements', 'square-pen'], ['files-manage', 'Manage shared files', 'folder-cog'], ['members', 'Membership', 'user-plus'], ['groups', 'Groups and positions', 'network']];
  var ADMIN_NAV = [['setup', 'Setup checklist', 'list-checks'], ['permissions', 'Permissions', 'key-round'], ['audit', 'Audit log', 'scroll-text']]; // Chapter settings is the Chapter group of Settings (Kingsley, 2026-12-07); Feature switches are the system admin's (Kingsley, 2026-12-09); an admin given them finds them after System
  // Settings (DESIGN.md › Settings): one page, a You group for the member's own account and, under it, a Chapter group
  // for anyone who can open at least one chapter group. Each entry: [key, name, icon, demo route].
  var YOU_GROUPS = [['account', 'Account', 'shield', 'set-account'], ['notifications', 'Notifications', 'bell', 'set-notifications'], ['gcal', 'Google Calendar', 'calendar', 'gcal'], ['privacy', 'Privacy', 'eye', 'set-privacy']];
  function canChapter(ctx) { return ctx.role !== 'member' && ctx.role !== 'officer-only' && ctx.role !== 'money-only' && ctx.role !== 'sysadmin'; }
  // The sub-navigation (tablet and desktop): cur is the current group's name or route; ch replaces the chapter groups (Requirements adds one).
  function setSub(ctx, cur, ch, warn) {
    // warn: { group key: [danger | attention, its summary line] }, a group with a problem: a mark at the row's end.
    var item = function (g) { var on = g[1] === cur || g[3] === cur || g[0] === cur, w = warn && warn[g[0]]; return '<a href="#" class="nav-item' + (on ? ' cur' : '') + '" data-go="' + g[3] + '"' + (on ? ' aria-current="page"' : '') + '>' + I(g[2], 16) + '<span>' + esc(g[1]) + '</span>' + (w ? '<span class="set-mark ' + w[0] + '" title="' + esc(w[1]) + '">' + I('circle-alert', 16) + '<span class="sr-only">' + esc(w[1]) + '</span></span>' : '') + '</a>'; };
    var chg = ch || window.CH_GROUPS || [];
    return '<nav class="set-sub" aria-label="Settings"><div class="set-gh">You</div>' + YOU_GROUPS.map(item).join('') +
      (canChapter(ctx) || ctx.role === 'officer-only' && ch && ch.length === 1 ? '<div class="set-gh">Chapter</div>' + chg.map(item).join('') : '') +
      '<p class="set-prof">Your name, pronouns and photo are on your profile. <a href="#" data-go="profile-edit">Edit profile</a></p></nav>';
  }
  var TABS = MEMBER_NAV.slice(0, 4).concat([['more', 'More', 'menu']]);
  var SYS_NAV = [['sam:system', 'System', 'gauge'], ['sam:services', 'Services', 'server'], ['sam:switches', 'Feature switches', 'toggle-right'], ['sam:admins', 'Admins', 'shield'], ['sam:sysadmins', 'System admins', 'key-round'], ['sam:log', 'Logs', 'scroll-text'], ['sam:settings', 'Settings', 'settings']]; // js/sysadmin.js draws these pages
  var ME = function () { return D.member(D.me); };
  var isD = function (ctx) { return ctx.size === 'desktop'; };

  /* ---------------- Shell ---------------- */
  function appbar(ctx, p) {
    // Phones (Kingsley, 2026-12-09): the menu button on the left opens the drawer, the logo mark sits centred, the bell and avatar on the right.
    // A detail page keeps its back button on the left and has no centred mark, so a long parent name never runs into it.
    if (ctx.size === 'phone') {
      var pl = p.back ? '<a class="back" href="#" data-act="back">' + I('chevron-left', 20) + '<span>' + esc(p.back) + '</span></a>'
        : '<button type="button" class="ibtn ab-menu" aria-label="Open menu" aria-haspopup="dialog" data-act="more">' + I('panel-left', 20) + '</button><a class="ab-mark" href="#" data-go="' + (p.sys ? (p.sysHome || 'system') : 'home') + '" aria-label="' + esc(p.appName || D.chapter.app) + ', home">' + (p.mark ? p.mark(28) : U.mark(28)) + '</a>';
      return '<header class="appbar phone">' + pl + '<div class="end">' + (p.sysMe ? '' : curBell(U.bell(p.sys ? 0 : ctx.unread == null ? 3 : ctx.unread), p)) +
        '<span class="av-btn" role="button" tabindex="0" aria-label="Account menu" data-act="account">' + (p.sys ? (p.sysMe ? U.av(p.sysMe, 32) : U.av(null, 32, { icon: 'shield' })) : U.av(p.me || ME(), 32)) + '</span></div></header>';
    }
    var left = p.back
      ? '<a class="back" href="#" data-act="back">' + I('chevron-left', 20) + '<span>' + esc(p.back) + '</span></a>'
      : '<a class="home" href="#" data-go="' + (p.sys ? (p.sysHome || 'system') : 'home') + '">' + (p.mark ? p.mark(28) : U.mark(28)) + '<span class="appname">' + esc(p.appName || D.chapter.app) + '</span></a>';
    return '<header class="appbar">' + left + '<div class="end">' + (p.sys ? '' : srchBtn('sq-btn')) + (p.sysMe ? '' : curBell(U.bell(p.sys ? 0 : ctx.unread == null ? 3 : ctx.unread), p)) +
      '<span class="av-btn" role="button" tabindex="0" aria-label="Account menu" data-act="account">' + (p.sys ? (p.sysMe ? U.av(p.sysMe, 32) : U.av(null, 32, { icon: 'shield' })) : U.av(p.me || ME(), 32)) + '</span></div></header>';
  }
  // Search (DESIGN.md › Components › Search): a bordered square in the app bar, an invisible icon button in the sidebar.
  function srchBtn(cls) { return '<button type="button" class="' + cls + '" aria-label="Search" data-act="search">' + I('search', 16) + '</button>'; }
  // On the notifications page the bell is current (DESIGN.md › Bell and notifications).
  function curBell(h, p) { return p.nav === 'notifications' ? h.replace('class="bell', 'class="bell cur').replace('data-go="notifications"', 'data-go="notifications" aria-current="page"') : h; }
  // A page's nav key as the menu knows it: the calendar lives in Events now.
  function navKey(nav) { return nav === 'calendar' ? 'events' : nav; }
  // Chapter settings › Menu: ctx.menu = { order, oorder, hidden } (dot-separated keys). Home stays first; the Admin group never changes.
  function byOrder(list, order) { if (!order) return list.slice(); var by = {}; list.forEach(function (t) { by[t[0]] = t; }); var out = String(order).split('.').map(function (k) { return by[k]; }).filter(Boolean); list.forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); }); return out; }
  function hiddenKeys(ctx) { return ctx && ctx.menu && ctx.menu.hidden ? String(ctx.menu.hidden).split('.').filter(Boolean) : []; }
  function memberNav(ctx) { var h = hiddenKeys(ctx), m = ctx && ctx.menu; return [MEMBER_NAV[0]].concat(byOrder(MEMBER_NAV.slice(1), m && m.order)).concat(msgsOn(ctx) ? [['messages', 'Messages', 'message-square', MSGS.unread(ctx)]] : []).filter(function (t) { return h.indexOf(t[0]) < 0; }); }
  // Messages (js/messages.js) is behind a feature switch that's off at launch: ctx.msgs turns it on for its own frames and the demo.
  function msgsOn(ctx) { return !!(ctx && ctx.msgs && window.MSGS); }
  // The Chapter group: reordered and hidden within itself (ctx.menu.corder).
  function chapterNav(ctx) { var h = hiddenKeys(ctx), m = ctx && ctx.menu; return byOrder(CHAPTER_NAV, m && m.corder).filter(function (t) { return h.indexOf(t[0]) < 0; }); }
  function tabsFor(ctx) { return memberNav(ctx).slice(0, 5).map(function (t) { return TAB_NAMES[t[0]] ? [t[0], TAB_NAMES[t[0]], t[2]] : t; }).concat([['more', 'More', 'menu']]); }
  // 'none': a page that isn't in the menu (your own profile, a page you can't open), and the notifications page: nothing is current.
  function tabKey(nav, ctx) { nav = navKey(nav); if (nav === 'none' || nav === 'notifications') return null; return (ctx ? tabsFor(ctx) : TABS).some(function (t) { return t[0] === nav; }) ? nav : 'more'; }
  // The Messages tab carries its count, as the bell does.
  function msgLabel(ctx, t) { var n = t[0] === 'messages' ? MSGS.unread(ctx) : 0; return n ? ' aria-label="Messages, ' + n + ' unread"' : ''; }
  function msgIcon(ctx, t) { var n = t[0] === 'messages' ? MSGS.unread(ctx) : 0; return n ? '<span class="tb-ic">' + I(t[2], 24) + '<span class="badge" aria-hidden="true"><span class="lt">' + n + '</span></span></span>' : I(t[2], 24); }
  function tabbar(ctx, p) {
    var items = p.sys ? (p.sysTabs || p.sysNav || SYS_NAV) : tabsFor(ctx).filter(function (t) { return t[0] !== 'more'; }), cur = p.sys ? p.nav : tabKey(p.nav, ctx);
    return '<nav class="tabbar' + (items.length === 4 ? ' four' : items.length === 3 ? ' three' : '') + '" aria-label="Main">' + items.map(function (t) {
      return '<a href="#" class="tb-item' + (t[0] === cur ? ' cur' : '') + '" ' + (t[0] === 'more' ? 'data-act="more"' : 'data-go="' + t[0] + '"') + (t[0] === cur ? ' aria-current="page"' : '') + ' title="' + t[1] + '"' + msgLabel(ctx, t) + '>' + msgIcon(ctx, t) + '<span class="tb-lbl">' + t[1] + '</span></a>';
    }).join('') + '</nav>';
  }
  function rail(ctx, p) {
    var items = p.sys ? (p.sysNav || SYS_NAV) : tabsFor(ctx), cur = p.sys ? p.nav : tabKey(p.nav, ctx);
    return '<nav class="rail" aria-label="Main">' + items.map(function (t) {
      return '<a href="#" class="rail-item' + (t[0] === cur ? ' cur' : '') + (t[1].length > 12 ? ' two' : '') + '" ' + (t[0] === 'more' ? 'data-act="more"' : 'data-go="' + t[0] + '"') + msgLabel(ctx, t) + '>' + msgIcon(ctx, t) + '<span>' + t[1] + '</span></a>';
    }).join('') + (p.sys && p.sysMe ? railHelp(p) : '') + '</nav>';
  }
  // The system admin's rail ends with Help, at its foot; the account button is the avatar in the app bar, as a member's.
  function railHelp(p) {
    var h = p.sysHelp || 'help';
    return '<a href="#" class="rail-item rail-foot' + (p.nav === h ? ' cur' : '') + '" data-go="' + h + '"' + (p.nav === h ? ' aria-current="page"' : '') + '>' + I('circle-help', 24) + '<span>Help</span></a>';
  }
  function showOfficer(ctx) { return ctx.role !== 'member'; }
  function showAdmin(ctx) { return ctx.role !== 'member' && ctx.role !== 'officer-only' && ctx.role !== 'money-only'; }
  // Each item shows only with its permission: 'money-only' is a committee chair who has only Money (a budget).
  function officerNav(ctx) { var h = hiddenKeys(ctx), list = byOrder(OFFICER_NAV, ctx.menu && ctx.menu.oorder).concat(msgsOn(ctx) ? [['msg-reports', 'Message reports', 'flag']] : []).filter(function (t) { return h.indexOf(t[0]) < 0; }); return ctx.role === 'money-only' ? list.filter(function (t) { return t[0] === 'money'; }) : ctx.role === 'admin-only' ? list.filter(function (t) { return t[0] === 'members' || t[0] === 'groups'; }) : list; }
  // The Setup checklist comes first in the Admin group while setup is going on, and moves to the end once it's finished.
  function adminNav(ctx) { return ctx.inSetup ? ADMIN_NAV : ADMIN_NAV.slice(1).concat([ADMIN_NAV[0]]); }
  // An item with pages under it (t[4] {open, act, items, cur}): the name opens its page, the arrow shows or hides the list.
  // Closed, the item itself is marked for a page inside it, so there's always one marked.
  function navTree(t, cur, one) {
    var k = t[4], here = k.cur && k.open ? '' : cur;
    return '<div class="nav-tree">' + one(t.slice(0, 4), here) + '<button type="button" class="nav-tog" data-act="' + k.act + '" aria-expanded="' + !!k.open + '" aria-label="' + (k.open ? 'Hide ' : 'Show ') + 'each of the ' + t[1].toLowerCase() + '">' + I(k.open ? 'chevron-down' : 'chevron-right', 16) + '</button></div>' +
      (k.open ? '<div class="nav-kids" role="group" aria-label="' + t[1] + '">' + k.items.map(function (x) { return one(x, k.cur); }).join('') + '</div>' : '');
  }
  function navItem(t, cur) {
    if (t[4]) return navTree(t, cur, navItem);
    return '<a href="#" class="nav-item' + (t[0] === cur ? ' cur' : '') + '" data-go="' + t[0] + '"' + (t[0] === cur ? ' aria-current="page"' : '') + '>' + I(t[2], 16) + '<span>' + t[1] + '</span>' + (t[3] ? U.counter(t[3]) : '') + '</a>';
  }
  // Desktop (DESIGN.md › The shell › Desktop): everything about the member lives in the sidebar. The top row holds the
  // logo and app name, then Search, the bell, Your settings and Collapse (Kingsley, 2026-12-06); the bottom holds Help,
  // Report a bug, a divider and the account button. There's no top bar: the content area starts with the page's own header.
  // ctx.navMini: collapsed to the 56px strip, whose first button is Expand sidebar (nothing slides out over the page);
  // ctx.tipOn: draw one tooltip (search, bell, settings, collapse, pin).
  function sbTools(ctx, p) {
    var n = p.sys ? 0 : ctx.unread == null ? 3 : ctx.unread;
    var setCur = !!p.yours || p.nav === 'chapter';
    return '<div class="sb-tools">' + (p.sys ? '' : srchBtn('ibtn')) + (p.sysMe ? '' : curBell(U.bell(n), p)) +
      (p.sys ? '' : '<button type="button" class="ibtn' + (setCur ? ' cur' : '') + '" aria-label="Settings" data-go="settings"' + (setCur ? ' aria-current="page"' : '') + '>' + I('settings', 16) + '</button>') +
      '<button type="button" class="ibtn" aria-label="Collapse sidebar" data-act="nav-collapse">' + I('panel-left-close', 16) + '</button>' + '</div>';
  }
  // One tooltip, drawn at the shell's level so the sidebar's edge never clips it (Tooltip: inverted, small type).
  var TIP_NAMES = { search: 'Search', bell: 'Notifications', settings: 'Settings', collapse: 'Collapse sidebar', pin: 'Expand sidebar' };
  function sbTip(ctx, p) {
    var k = ctx.tipOn; if (!k || !TIP_NAMES[k]) return '';
    var order = p.sys ? ['search', 'bell', 'collapse'] : ['search', 'bell', 'settings', 'collapse'];
    if (ctx.navMini) { // 8px right of the strip, beside the button (the mark's 56px row, then 32px buttons 4px apart)
      var mo = ['pin'].concat(order.slice(0, -1)), i = mo.indexOf(k); if (i < 0) return '';
      return '<span class="tip sb-tip" role="tooltip" style="left:64px;top:' + (56 + i * 36 + 4) + 'px">' + TIP_NAMES[k] + '</span>';
    }
    var j = order.indexOf(k); if (j < 0) return '';
    var x = 280 - 8 - 1 - (order.length - j) * 32 - (order.length - 1 - j) * 4 + 16; // the button's centre
    return '<span class="tip sb-tip" role="tooltip" style="left:' + x + 'px;top:48px;transform:translateX(-50%)">' + TIP_NAMES[k] + '</span>';
  }
  function sidebar(ctx, p) {
    if (ctx.navMini) return miniStrip(ctx, p) + sbTip(ctx, p);
    return fullSidebar(ctx, p) + sbTip(ctx, p);
  }
  // The collapsed strip: icons only, each with its name as a tooltip and aria-label; the bell's badge becomes a dot.
  function miniItem(t, cur) { return '<a href="#" class="sbm-item' + (t[0] === cur ? ' cur' : '') + '" data-go="' + t[0] + '" aria-label="' + esc(t[1]) + '"' + (t[0] === cur ? ' aria-current="page"' : '') + '>' + I(t[2], 16) + '</a>'; }
  function miniStrip(ctx, p) {
    var cur = navKey(p.nav), n = p.sys ? 0 : ctx.unread == null ? 3 : ctx.unread, me = p.me || ME();
    var tools = '<button type="button" class="ibtn" aria-label="Expand sidebar" data-act="nav-pin">' + I('panel-left-open', 16) + '</button>' + (p.sys ? '' : srchBtn('ibtn')) + (p.sysMe ? '' : curBell(U.bell(n), p)) +
      (p.sys ? '' : '<button type="button" class="ibtn' + (p.yours || p.nav === 'chapter' ? ' cur' : '') + '" aria-label="Settings" data-go="settings">' + I('settings', 16) + '</button>');
    var groups = p.sys ? [p.sysNav || SYS_NAV] : [memberNav(ctx), chapterNav(ctx)].concat(showOfficer(ctx) ? [officerNav(ctx)] : []).concat(showAdmin(ctx) ? [adminNav(ctx)] : []).concat([D.links.map(function (l, i) { return ['link' + i, l, 'external-link']; })]).filter(function (g) { return g.length; });
    var nav = groups.map(function (g) { return g.map(function (t) { return miniItem(t, cur); }).join(''); }).join('<div class="sbm-div" role="separator"></div>');
    var foot = p.sys && p.sysMe ? miniItem([p.sysHelp || 'help', 'Help', 'circle-help'], cur) + '<div class="sbm-div" role="separator"></div><button type="button" class="sbm-acct" data-act="account" aria-haspopup="menu" aria-label="Account menu, ' + esc(U.name(p.sysMe)) + '">' + U.av(p.sysMe, 24) + '</button>' : p.sys ? miniItem(['help', 'Help', 'circle-help'], cur) + miniItem(['signout', 'Sign out', 'log-out'], cur)
      : miniItem(['help', 'Help', 'circle-help'], cur) + miniItem(['bug', 'Report a bug', 'bug'], cur) + '<div class="sbm-div" role="separator"></div>' +
        '<button type="button" class="sbm-acct' + (ctx.acctOpen ? ' is-open' : '') + '" data-act="account" aria-haspopup="menu" aria-expanded="' + (ctx.acctOpen ? 'true' : 'false') + '" aria-label="Account menu, ' + esc(U.name(me)) + '">' + U.av(me, 24) + '</button>';
    return '<aside class="sidebar mini" aria-label="Main"><div class="sbm-top"><a class="sbm-home" href="#" data-go="' + (p.sys ? (p.sysHome || 'system') : 'home') + '" aria-label="Home">' + (p.mark ? p.mark(32) : U.mark(32)) + '</a></div>' +
      '<div class="sbm-tools">' + tools + '</div><div class="sbm-nav">' + nav + '</div><div class="sbm-foot">' + foot + '</div></aside>';
  }
  function fullSidebar(ctx, p) {
    var cur = navKey(p.nav), open = ctx.acctOpen && !ctx.navMini;
    var h = '<aside class="sidebar" aria-label="Main"><div class="sb-top"><a class="sb-home" href="#" data-go="' + (p.sys ? (p.sysHome || 'system') : 'home') + '">' + (p.mark ? p.mark(32) : U.mark(32)) + '<span class="appname">' + esc(p.appName || D.chapter.app) + '</span></a>' +
      sbTools(ctx, p) + '</div><div class="sb-nav">';
    if (p.sys) {
      h += '<div class="sb-group">' + (p.sysNav || SYS_NAV).map(function (t) { return navItem(t, cur); }).join('') + '</div></div><div class="sb-foot">' +
        (p.sysMe ? navItem([p.sysHelp || 'help', 'Help', 'circle-help'], cur) + '<div class="sb-div" role="separator"></div>' + '<button type="button" class="acct-btn' + (open ? ' is-open' : '') + '" data-act="account" aria-haspopup="menu" aria-expanded="' + (open ? 'true' : 'false') + '" aria-label="Account menu, ' + esc(U.name(p.sysMe)) + '">' + U.av(p.sysMe, 24) + '<span class="acct-name">' + esc(U.name(p.sysMe)) + '</span>' + I('chevrons-up-down', 16) + '</button>' : navItem(['help', 'Help', 'circle-help'], cur) + navItem(['signout', 'Sign out', 'log-out'], cur)) + '</div></aside>';
      return h;
    }
    h += '<div class="sb-group">' + memberNav(ctx).map(function (t) { return navItem(t, cur); }).join('') + '</div>';
    var chn = chapterNav(ctx);
    if (chn.length) h += '<div class="sb-group"><div class="gh">Chapter</div>' + chn.map(function (t) { return navItem(t, cur); }).join('') + '</div>';
    // Roles: member (neither group), officer-only, admin-only, or anything else for an officer who is also an admin.
    if (showOfficer(ctx)) h += '<div class="sb-group"><div class="gh">Officer</div>' + officerNav(ctx).map(function (t) { return navItem(t, cur); }).join('') + '</div>';
    if (showAdmin(ctx)) h += '<div class="sb-group"><div class="gh">Admin</div>' + adminNav(ctx).map(function (t) { return navItem(t, cur); }).join('') + '</div>';
    if (D.links.length) h += '<div class="sb-group"><div class="gh">Links</div>' + D.links.map(function (l, i) { return navItem(['link' + i, l, 'external-link'], cur); }).join('') + '</div>';
    var me = p.me || ME();
    h += '</div><div class="sb-foot">' + navItem(['help', 'Help', 'circle-help'], cur) + navItem(['bug', 'Report a bug', 'bug'], cur) + '<div class="sb-div" role="separator"></div>' +
      '<button type="button" class="acct-btn' + (open ? ' is-open' : '') + '" data-act="account" aria-haspopup="menu" aria-expanded="' + (open ? 'true' : 'false') + '" aria-label="Account menu, ' + esc(U.name(me)) + '">' + U.av(me, 24) + '<span class="acct-name">' + esc(U.name(me)) + '</span>' + I('chevrons-up-down', 16) + '</button></div></aside>';
    return h;
  }
  // Page width (DESIGN.md › The shell › Page width, Kingsley 2026-12-07): tables, the calendar's grids and home use the whole
  // width right of the sidebar or rail (p.width 'full'); the content of everything else stops at 1280px, on the same left edge; forms at 640px.
  // The page header runs the whole width on every page, whatever the content's width (Kingsley, 2026-12-29).
  function contentWrap(ctx, p) {
    // The shell › Desktop › The way back: a page with a back button on phones and tablets gets the same link, at the start of its header row.
    // p.deskPath: two or more levels down, every page above is a link in the way back's place ([name, go, folder]).
    var back = isD(ctx) && p.deskPath ? p.deskPath.map(function (x, i) { return '<a class="desk-back" href="#" data-go="' + x[1] + '" data-fdrop="' + x[2] + '">' + (i ? '' : I('chevron-left', 16)) + '<span>' + esc(x[0]) + '</span></a>'; }).join('') : isD(ctx) && p.back && p.deskBack !== false ? '<a class="desk-back" href="#" data-act="back">' + I('chevron-left', 16) + '<span>' + esc(p.back) + '</span></a>' : '';
    var html = p.width === 'form' ? '<div class="form-w">' + p.body + '</div>' : p.body;
    // An urgent announcement (p.urgent, Components › Banner, 2026-12-08) sits at the very top of the content, above the page's header.
    return '<div class="content' + (p.width === 'full' ? ' full' : p.width === 'feed' ? ' feed' : '') + '">' + (p.urgent ? '<div class="bn-top bn-urgent">' + p.urgent + '</div>' : '') + headerRow(ctx, p, html, back) + '</div>';
  }
  // The page header (DESIGN.md › Page patterns › Page header, Kingsley 2026-12-07). Tablet and desktop: one 48px row, level with
  // the sidebar's top row: the way back, the title, (desktop) the page's underline tabs right beside it and the search and
  // filters, then the actions on the right. Tablets and phones keep the tabs on the next line (624px can't hold them all).
  // A banner (p.banner) is a full-width strip under the header, on every size.
  function headerRow(ctx, p, html, back) {
    if (typeof document === 'undefined') return back + html;
    var t = document.createElement('template'); t.innerHTML = html;
    var host = t.content.firstElementChild && t.content.firstElementChild.classList.contains('form-w') ? t.content.firstElementChild : t.content;
    // A page that fills the screen (the family tree on phones and tablets) keeps its header inside its own column; it's still the page header.
    if (host.firstElementChild && host.firstElementChild.classList.contains('ft-page') && host.firstElementChild.firstElementChild && host.firstElementChild.firstElementChild.classList.contains('ph')) host = host.firstElementChild;
    var first = host.firstElementChild, head = null;
    if (first && first.classList.contains('ph')) head = first;
    else if (first && first.matches('h1.t-page')) { head = document.createElement('div'); head.className = 'ph'; host.insertBefore(head, first); head.appendChild(first); }
    if (!head) { // a page with its own header (the event page, the calendar's tools)
      return (p.banner ? '<div class="bn-top">' + p.banner + '</div>' : '') + '<div class="no-ph">' + back + t.innerHTML + '</div>';
    }
    var after = head;
    if (ctx.size !== 'phone') {
      head.classList.add('row1');
      var h1 = head.querySelector('h1'), wrap = h1 && h1.parentElement !== head ? h1.parentElement : null;
      if (wrap) { var sub = wrap.querySelector('.ph-sub'); head.insertBefore(h1, wrap); if (sub) { head.after(sub); after = sub; } wrap.remove(); }
      if (back) head.insertAdjacentHTML('afterbegin', back);
      var gap = document.createElement('span'); gap.className = 'ph-gap'; (h1 || head.firstChild).after(gap);
      var nx = after.nextElementSibling, tabs = nx && nx.matches('nav.tabs') ? nx : nx && nx.classList.contains('bleed') && nx.children.length === 1 && nx.firstElementChild.matches('nav.tabs') ? nx.firstElementChild : null;
      if (tabs && isD(ctx)) { if (tabs !== nx) nx.remove(); tabs.classList.add('ph-tabs'); gap.before(tabs); head.classList.add('has-tabs'); nx = after.nextElementSibling; }
      // The search and filters join the row only beside a single action; a page with more actions keeps them on their own line.
      var nActs = head.querySelectorAll(':scope > .btn, :scope > .btn-row > .btn, :scope > .ph-acts > .btn, :scope > .ph-acts > .menu-anchor > .btn').length;
      if (isD(ctx) && nx && nx.classList.contains('searchrow') && nActs <= 1) { nx.classList.add('in-ph'); gap.after(nx); }
      // Never a lone button on an empty row (Kingsley, 2026-12-09): a search row with no search field (Leaderboards' Filter) sits
      // on the title row on tablet and desktop, before the actions, and stays there when the tabs drop to their own line.
      var lone = nx && nx.classList.contains('searchrow') ? nx : nx && (nx.matches('nav.tabs') || nx.classList.contains('bleed')) && nx.nextElementSibling && nx.nextElementSibling.classList.contains('searchrow') ? nx.nextElementSibling : null;
      if (lone && !lone.querySelector(':scope > .inp')) { lone.classList.add('in-ph', 'ctl-only'); if (lone.parentElement !== head) gap.after(lone); }
    }
    // The row sits in a wrapper the width of the page, so it can tell when its search and filters no longer fit beside the title.
    if (head.classList.contains('row1')) { var pw = document.createElement('div'); pw.className = 'ph-wrap'; head.before(pw); pw.appendChild(head); if (after === head) after = pw; }
    // The line under the header (Kingsley, 2026-12-09): every page header ends in one 1px line. Tabs in the row (desktop) or on
    // their own line under it (phones, tablets) carry it; otherwise it goes under the sub line, or under the header row itself.
    var endNx = after.nextElementSibling, tabsNext = endNx && (endNx.matches('nav.tabs') || (endNx.classList.contains('bleed') && !!endNx.querySelector(':scope > nav.tabs')));
    if (!tabsNext && !head.classList.contains('has-tabs')) (after === pw ? head : after).classList.add('ph-line');
    // Space after the header: 16px, or 24px when the page starts with a section title or a form's first field.
    var probe = endNx;
    for (var d = 0; probe && d < 4 && !probe.matches('h2, .t-section, .field, .f-label, .form-section, .set-gh, .set-cols, .box, .flash, .searchrow, .banner, nav, table, p, .btn'); d++) probe = probe.firstElementChild;
    if (probe && probe.matches('h2, .t-section, .field, .f-label, .form-section, .set-gh, .set-cols')) { (after === pw ? head : after).classList.add('ph-more'); probe.classList.add('ph-first'); }
    if (p.banner) after.insertAdjacentHTML('afterend', p.banner);
    return t.innerHTML;
  }
  // Pages whose content uses the whole width (Page width): tables of five columns or more and the tabs beside them, the calendar,
  // free time's grid, the family tree, home, and a list with its details beside it. Everything else stops at 1280px.
  // A feed people read (announcements) stops at 800px, where its text does.
  // Settings groups that are a list or a table fill the space beside the settings menu (.set-main.wide), up to the same 1280px.
  function pageWidth(id, r) { if (r && LISTS.indexOf(id) >= 0) r.body = r.body.replace('class="set-main"', 'class="set-main wide"'); if (r && FEED.indexOf(id) >= 0 && !r.width) r.width = 'feed'; if (r && r.width === 'wide') r.width = 'full'; if (r && !r.width && (FULL.indexOf(id) >= 0 || /class="cal-(week|day|tg-head)/.test(r.body || ''))) r.width = 'full'; return r; }
  var FULL = ['home', 'roster', 'reqs', 'audit', 'close', 'report', 'members', 'store-orders', 'roster-check', 'rosterCheck', 'money', 'reports', 'free-time', 'freeTime', 'family-tree', 'familyTree', 'groups', 'group', 'position', 'groups-assign'];
  var FEED = ['announcements', 'ann-manage'];
  var LISTS = ['ch-terms', 'ch-types', 'ch-fields', 'ch-calendars'];
  function shell(ctx, p) {
    var cls = 'app-ui app t-' + ctx.theme + ' sz-' + ctx.size + (ctx.viewport ? ' viewport' : '') + (p.shellCls ? ' ' + p.shellCls : '');
    var style = ctx.viewport ? ' style="--vh:' + (ctx.vh || VH[ctx.size]) + 'px"' : ' style="min-height:' + VH[ctx.size] + 'px"';
    var ov = (p.overlay || '') + (p.toast ? toastSlot(ctx, p) : '');
    // A bare page (no shell) can still have a sticky action bar on phones and tablets (onboarding): pinned to the bottom of the screen.
    var bareBar = p.bare && p.actionBar && !isD(ctx) ? '<div class="actionbar">' + (p.barIn ? '<div class="bar-in">' + p.actionBar + '</div>' : p.actionBar) + '</div>' : '';
    if (p.bare) return '<div class="' + cls + '"' + style + '><div class="main-col"><div class="main-scroll" style="flex:1">' + p.body + '</div>' + bareBar + '</div>' + ov + '</div>';
    if (msgsOn(ctx)) ov = MSGS.dock(ctx, p) + ov;
    var gflash = p.gflash ? p.gflash : '';
    var main = '<main class="main main-scroll">' + contentWrap(ctx, p) + '</main>';
    var bar = p.actionBar && (!isD(ctx) || p.deskBar) ? '<div class="actionbar">' + p.actionBar + '</div>' : '';
    if (ctx.size === 'phone') {
      // Form pages hide the tab bar on phones (The shell: their save bar is the way out, Kingsley 2026-12-09).
      return '<div class="' + cls + '"' + style + '>' + (p.noBar ? '' : appbar(ctx, p)) + gflash + main + bar + (formPage(p) || p.noTabs ? '' : tabbar(ctx, p)) + ov + '</div>';
    }
    if (ctx.size === 'tablet') {
      return '<div class="' + cls + '"' + style + '>' + appbar(ctx, p) + gflash + '<div class="body-row">' + rail(ctx, p) + '<div class="main-col">' + main + bar + '</div></div>' + ov + '</div>';
    }
    return '<div class="' + cls + '"' + style + '><div class="body-row">' + sidebar(ctx, p) + '<div class="main-col">' + gflash + main + bar + '</div></div>' + ov + '</div>';
  }
  // A form page: its save bar plus a form body (Page patterns › 4. Form page). Detail pages with a sticky action (Sign up) keep the tab bar.
  function formPage(p) { return !!p.actionBar && (p.form || />(Cancel|Back)</.test(p.actionBar) && (p.width === 'form' || /class="(form|evf)[" ]/.test(p.body || ''))); }
  function toastSlot(ctx, p) {
    var bottom = ctx.size === 'phone' ? (formPage(p) ? 0 : 48 + 8) + (p.actionBar ? 69 + 8 : 0) : ctx.size === 'tablet' ? (p.actionBar ? 69 + 8 : 24) : 24; // Toast › Position: tablet bottom right, 24px, or 8px above the action bar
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

  /* ---------------- Search (DESIGN.md › Components › Search) ---------------- */
  // HQ's pages and settings: [name, icon, where it lives, route, everyday words, who may open it ('' everyone, 'o' officers, 'a' admins)].
  var SRCH_PAGES = [
    ['Home', 'house', 'Menu', 'home', '', ''], ['Events', 'calendar-days', 'Menu', 'events', 'calendar', ''], ['Requirements', 'list-checks', 'Menu', 'tasks', 'tasks to do progress hours', ''],
    ['What I owe', 'wallet', 'Menu', 'owe', 'dues pay payment fees money', ''], ['Members', 'users', 'Chapter', 'roster', 'members directory', ''], ['Leaderboards', 'list-ordered', 'Chapter', 'leaderboards', 'ranking', ''],
    ['Shared files', 'folder', 'Chapter', 'files', 'documents bylaws', ''], ['Announcements', 'megaphone', 'Chapter', 'announcements', 'news', ''], ['Blog', 'newspaper', 'Chapter', 'blog', 'posts news recap stories', ''], ['Store', 'shopping-bag', 'Chapter', 'store', 'merch shop', ''],
    ['Notifications', 'bell', 'Your account', 'notifications', 'alerts', ''], ['Your profile', 'user', 'Your account', 'profile:' + D.me, 'photo', ''],
    ['Settings', 'settings', 'Your account', 'settings', 'preferences account', ''], ['Notification settings', 'bell', 'Settings › You', 'set-notifications', 'email push', ''],
    ['Change password', 'lock', 'Settings › You', 'set-password:change', 'password', ''], ['Two-step sign-in', 'shield', 'Settings › You', 'set-account', '2fa two factor verification security authenticator', ''],
    ['Google Calendar', 'calendar', 'Settings › You', 'gcal', 'sync', ''], ['Privacy', 'eye', 'Settings › You', 'set-privacy', 'recording', ''],
    ['Closing queue', 'inbox', 'Officer', 'closing', 'close events', 'o'], ['Free time', 'calendar-clock', 'Officer', 'free-time', 'heat map availability', 'o'],
    ['Manage requirements', 'clipboard-list', 'Officer', 'requirements', 'credit tasks', 'o'], ['Money', 'banknote', 'Officer', 'money', 'dues budget payments', 'o'],
    ['Reports', 'chart-column', 'Officer', 'reports', 'export', 'o'], ['Group email', 'mail', 'Officer', 'comms', 'email send', 'o'],
    ['Manage announcements', 'square-pen', 'Officer', 'ann-manage', 'post announcement schedule pin banner', 'o'], ['Manage shared files', 'folder-cog', 'Officer', 'files-manage', 'upload add file folder documents', 'o'],
    ['Membership', 'user-plus', 'Officer', 'members', 'members and invitations invite import graduate edit bigs littles', 'o'], ['Groups and positions', 'network', 'Officer', 'groups', 'committees officers', 'o'],
    ['Permissions', 'key-round', 'Admin', 'permissions', 'roles access', 'a'],
    ['Audit log', 'scroll-text', 'Admin', 'audit', 'history', 'a'], ['General', 'settings', 'Settings › Chapter', 'ch-general', 'chapter logo name color time zone', 'a'],
    ['Menu', 'panel-left', 'Settings › Chapter', 'ch-menu', 'navigation order', 'a'], ['Terms', 'calendar-range', 'Settings › Chapter', 'ch-terms', 'semester dates', 'a'], ['Blog', 'newspaper', 'Settings › Chapter', 'ch-blog', 'categories feed rss website', 'a'],
    ['Help', 'circle-help', 'Help', 'help', 'support', '']
  ];
  // Where a word starts matching (start of the text or of a word), else -1.
  function srchAt(text, q) { var t = String(text).toLowerCase(), i = t.indexOf(q); while (i > 0 && /[a-z0-9]/.test(t.charAt(i - 1))) i = t.indexOf(q, i + 1); return i; }
  function srchHl(text, q) { var i = srchAt(text, q); if (i < 0) return esc(text); return esc(text.slice(0, i)) + '<b>' + esc(text.slice(i, i + q.length)) + '</b>' + esc(text.slice(i + q.length)); }
  function evStart(e) { var t = e.time.split('–'), a = t[0], ap = /[AP]M/.exec(t[1] || ''); return /[AP]M/.test(a) || !ap ? a : a + ' ' + ap[0]; }
  // The results as groups of rows: [{ key, title, rows: [{ html, act, two }] }], each group in DESIGN.md's order.
  function srchGroups(ctx, q) {
    q = String(q || '').trim().toLowerCase(); if (!q) return [];
    var everyone = D.members.concat((D.others || []).filter(function (o) { return o && o.first; }));
    var mem = everyone.filter(function (m) { return srchAt(U.name(m), q) >= 0 || srchAt(m.last, q) >= 0 || (m.fullFirst && srchAt(m.fullFirst, q) >= 0) || (m.email && m.email.toLowerCase().indexOf(q) === 0); }).map(function (m) {
      return { act: 'srch-go:profile:' + m.id, html: U.av(m, ctx.size === 'desktop' ? 24 : 32) + '<span class="sr-t">' + srchHl(U.name(m), q) + '</span><span class="sr-m">' + esc(m.type) + '</span>' };
    });
    var grp = [];
    (window.PM_GROUPS || []).forEach(function (g) {
      if (srchAt(g.name, q) >= 0) grp.push({ act: 'srch-go:rs|group:id:' + g.id, html: I('network', 16) + '<span class="sr-t">' + srchHl(g.name, q) + '</span><span class="sr-m">Group</span>' });
      g.pos.forEach(function (p) { if (srchAt(p[0], q) >= 0) grp.push({ act: 'srch-go:rs|position:id:' + p[0], html: I('network', 16) + '<span class="sr-t">' + srchHl(p[0], q) + '</span><span class="sr-m">Position</span>' }); });
    });
    var evs = D.events.map(function (e) { return [e, false]; }).concat(D.past.map(function (e) { return [e, true]; })).filter(function (x) { return srchAt(x[0].title, q) >= 0; }).map(function (x) {
      return { two: true, act: 'srch-go:event:' + x[0].id, html: I('calendar-days', 16) + '<span class="sr-t">' + srchHl(x[0].title, q) + '<span class="sr-d">' + esc(x[0].date + ' · ' + evStart(x[0]) + (x[1] ? ' · Past' : '')) + '</span></span>' };
    });
    var off = ctx.role === 'member', noAdmin = off || ctx.role === 'officer-only' || ctx.role === 'money-only', noOff = off || ctx.role === 'admin-only';
    var pages = SRCH_PAGES.filter(function (p) { return !(p[5] === 'o' && noOff) && !(p[5] === 'a' && noAdmin); }).filter(function (p) {
      return srchAt(p[0], q) >= 0 || p[4].split(' ').some(function (w) { return w && w.indexOf(q) === 0; });
    }).map(function (p) { return { act: 'srch-go:' + p[3], html: I(p[1], 16) + '<span class="sr-t">' + srchHl(p[0], q) + '</span><span class="sr-m">' + esc(p[2]) + '</span>' }; });
    // Announcements and blog posts (Kingsley, 2026-12-08): only what this member may read; the overlay shows them only when their filter is on.
    var ann = annAll(ctx).filter(function (a) { return (a.text + ' ' + U.name(D.member(a.who))).toLowerCase().indexOf(q) >= 0; }).map(function (a) {
      return { two: true, act: 'srch-go:announcements', snip: srchSnip(a.text, q), html: I('megaphone', 16) + '<span class="sr-t">' + srchHl(a.text.split(/[.:]/)[0], q) + '<span class="sr-d">' + esc(U.name(D.member(a.who)) + ' · ' + a.when) + '</span></span>' };
    });
    var posts = (window.BLOG ? window.BLOG.searchable(ctx) : []).filter(function (p) { return (p.title + ' ' + p.excerpt + ' ' + U.name(D.member(p.by))).toLowerCase().indexOf(q) >= 0; }).map(function (p) {
      return { two: true, act: 'srch-go:blog-post:' + p.id, snip: srchSnip(p.excerpt, q), html: I('newspaper', 16) + '<span class="sr-t">' + srchHl(p.title, q) + '<span class="sr-d">' + esc(U.name(D.member(p.by)) + ' · ' + p.date) + '</span></span>' };
    });
    return [['members', 'Members', mem], ['groups', 'Groups and positions', grp], ['events', 'Events', evs], ['pages', 'Pages', pages], ['ann', 'Announcements', ann], ['blog', 'Blog posts', posts]]
      .filter(function (g) { return g[2].length; }).map(function (g) { return { key: g[0], title: g[1], rows: g[2] }; });
  }
  // A one-line snippet around the first match, cut with an ellipsis at both ends, the match in 600 (Search results page).
  function srchSnip(text, q) { var t = String(text), i = t.toLowerCase().indexOf(q); if (i < 0) return esc(t.slice(0, 90)) + (t.length > 90 ? '…' : ''); var a = Math.max(0, i - 30), b = Math.min(t.length, i + q.length + 50); return (a ? '…' : '') + esc(t.slice(a, i)) + '<b>' + esc(t.slice(i, i + q.length)) + '</b>' + esc(t.slice(i + q.length, b)) + (b < t.length ? '…' : ''); }
  // What Search looks in (Components › Search › What to search): the first four on to start; Announcements and Blog posts off.
  var SRCH_TYPES = [['members', 'Members'], ['groups', 'Groups and positions'], ['events', 'Events'], ['pages', 'Pages'], ['ann', 'Announcements'], ['blog', 'Blog posts']];
  var SRCH_ON = ['members', 'groups', 'events', 'pages'];
  function srchTypeChips(types, actPre, counts) {
    return '<div class="srch-types" role="group" aria-label="What to search">' + SRCH_TYPES.map(function (t) {
      var on = types.indexOf(t[0]) >= 0;
      return '<button type="button" class="tchip' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-act="' + actPre + t[0] + '">' + (on ? I('check', 16) : '') + '<span>' + t[1] + (counts ? ' <span class="tnum">' + (counts[t[0]] || 0) + '</span>' : '') + '</span></button>';
    }).join('') + '</div>';
  }
  // "2 announcements match. Include announcements": when the groups that are on find nothing, and an off one would.
  function srchInclude(all, types, actPre) {
    return all.filter(function (g) { return (g.key === 'ann' || g.key === 'blog') && types.indexOf(g.key) < 0; }).map(function (g) {
      var n = g.rows.length, one = n === 1, what = g.key === 'ann' ? (one ? 'announcement matches' : 'announcements match') : (one ? 'blog post matches' : 'blog posts match');
      return '<p class="srch-inc t-small muted">' + n + ' ' + what + '. <a href="#" data-act="' + actPre + g.key + '">Include ' + (g.key === 'ann' ? 'announcements' : 'blog posts') + '</a></p>';
    }).join('');
  }
  function srchRow(r, i, sel) { return '<div class="sr-row' + (r.two ? ' two' : '') + (i === sel ? ' sel' : '') + (r.cls ? ' ' + r.cls : '') + '" id="sr-' + i + '" role="option" aria-selected="' + (i === sel) + '" data-act="' + r.act + '">' + r.html + '</div>'; }
  // st: { q, sel, all: a group's key ('Show all'), loading, error, offline } (Search keeps no recent searches)
  function searchOverlay(ctx, st) {
    st = st || {};
    var q = st.q || '', sel = st.sel == null ? 0 : st.sel, body = '', n = 0, count = 0, types = st.types || SRCH_ON; // st.types: what to search (resets on opening)
    if (st.offline) body = '<div class="srch-none">You’re offline. Search needs a connection.</div>';
    else if (st.error) body = '<div class="srch-none">Couldn’t search right now.<div style="margin-top:16px">' + U.btn('Try again', { act: 'srch-retry' }) + '</div></div>';
    else if (st.loading) body = [0, 1].map(function (g) { return '<div class="srch-gh"><span class="skel" style="width:' + (g ? 56 : 72) + 'px;margin:4px 0"></span></div>' + [0, 1, 2].map(function (k) { return '<div class="srch-sk"><span class="skel sk16"></span><span class="skel" style="width:' + [180, 140, 210][k] + 'px"></span></div>'; }).join(''); }).join('');
    else if (!q.trim()) {
      body = '<div class="srch-hint">Try a name, a group, an event or a page.</div>';
    } else {
      // At most 5 per group, then "See all results for …", the Search results page (Kingsley, 2026-12-08: replaces Show all).
      var all = srchGroups(ctx, q), groups = all.filter(function (g) { return types.indexOf(g.key) >= 0; });
      groups.forEach(function (g) { count += g.rows.length; });
      if (!types.length) body = '<div class="srch-none">Choose what to search.</div>';
      else if (!groups.length) body = '<div class="srch-none">Nothing matches “' + esc(q.length > 40 ? q.slice(0, 40) + '…' : q) + '”.' + srchInclude(all, types, 'srch-type:') + '</div>';
      else body = groups.map(function (g) {
        var h = '<div role="group" aria-labelledby="srg-' + g.key + '"><div class="srch-gh" id="srg-' + g.key + '">' + g.title + '</div>' + g.rows.slice(0, 5).map(function (r) { return srchRow(r, n++, sel); }).join('');
        return h + '</div>';
      }).join('') + srchRow({ cls: 'more', act: 'srch-page', html: I('search', 16) + '<span class="sr-t">See all results for “' + esc(q.length > 40 ? q.slice(0, 40) + '…' : q) + '”</span>' }, n++, sel);
    }
    var live = '<span class="sr-only" aria-live="polite">' + (q.trim() && !st.loading ? (count ? count + ' results' : 'No results') : '') + '</span>';
    var input = '<input id="srch-q" class="srch-in" type="search" role="combobox" aria-expanded="true" aria-controls="srch-list" aria-autocomplete="list" aria-label="Search" autocomplete="off" placeholder="' + (ctx.size === 'phone' ? 'Search' : 'Search members, groups, events and pages') + '" value="' + esc(q) + '"' + (q || st.loading ? ' aria-activedescendant="sr-' + sel + '"' : '') + ' data-autofocus>';
    var list = srchTypeChips(types, 'srch-type:') + '<div class="srch-b" id="srch-list" role="listbox" aria-label="Results">' + body + '</div>';
    if (ctx.size === 'phone') {
      return '<div class="srch-full open-in" role="dialog" aria-modal="true" aria-label="Search"><div class="srch-f"><span class="inp">' + I('search', 16) + input + '</span>' + U.btn('Cancel', { v: 'invisible', act: 'close-overlay' }) + '</div>' + list + live + '</div>';
    }
    var end = ctx.size === 'desktop' ? '<kbd class="kbd">Esc</kbd>' : U.btn('', { v: 'icon', icon: 'x', size: 'lg', aria: 'Close', act: 'close-overlay' });
    return '<div class="backdrop" data-act="close-overlay"></div><div class="dialog srch open-in" role="dialog" aria-modal="true" aria-label="Search"><div class="srch-f">' + I('search', 16) + input + end + '</div>' + list +
      (ctx.size === 'desktop' ? '<div class="srch-foot">↑↓ to move · Enter to open · Esc to close</div>' : '') + live + '</div>';
  }
  // How many rows the open results have, for the demo's arrow keys.
  function searchCount(ctx, st) { var d = document.createElement('div'); d.innerHTML = searchOverlay(ctx, st); return d.querySelectorAll('.sr-row').length; }

  /* ---------------- Shared pieces ---------------- */
  // The details panel's content: the row's own page, arranged as on phones (the panel is phone-narrow), with its sticky
  // action bar as the panel's footer and desktop's control sizes on desktop. o: { title, list (row ids), key, at (the page), total, st }
  function pagePanel(ctx, route, o) {
    var parts = String(route).split(':'), id = parts[0], pc = {}; for (var k in ctx) pc[k] = ctx[k]; pc.size = 'phone'; pc.inPanel = true;
    var st = o.st || {}; if (parts[1] && st.id == null) st.id = parts.slice(1).join(':');
    var fn = S[NAMES[id] || id] || S.placeholder, r = fn(pc, st);
    var fix = function (h) { h = String(h || ''); return isD(ctx) ? h.replace(/(class="btn[^"]*?) (lg|bar)\b/g, '$1 md') : h.replace(/(class="btn[^"]*?) bar\b/g, '$1 lg'); };
    var list = o.list || [], i = list.indexOf(o.key);
    return detailsPanel(ctx, { title: o.title, body: fix(r.body), foot: r.actionBar ? fix(r.actionBar) : '', full: route, pos: list.length ? (i + 1) + ' of ' + (o.total || list.length) : '',
      first: i <= 0, last: i >= list.length - 1, prevAct: i > 0 ? 'panel:' + o.at + ':' + list[i - 1] : '', nextAct: i < list.length - 1 ? 'panel:' + o.at + ':' + list[i + 1] : '' });
  }
  // Tablet and desktop: a row that opens a page opens it in the details panel instead (data-go="<route>:<id>" becomes
  // data-act="panel:<at>:<id>"); the open row is marked. Phones keep opening the full page.
  function panelRows(ctx, html, route, at, cur) {
    if (ctx.size === 'phone') return html;
    return html.replace(new RegExp('data-go="' + route + ':([\\w-]+)"', 'g'), function (m, id) { return 'data-act="panel:' + at + ':' + id + '"' + (id === String(cur) ? ' data-dp-on=""' : ''); });
  }
  // The term in the title (DESIGN.md › Page patterns › The period in the title): ‹ Spring 2027 › after the page's name, the
  // arrows stepping to the term before and after. o.next false: no later term yet, so › is disabled.
  function termTitle(ctx, name, o) {
    o = o || {};
    var sz = isD(ctx) ? 'md' : 'lg', t = o.term || 'Spring 2027';
    return '<h1 class="t-page has-term"><span>' + esc(name) + '</span><span class="t-term">' + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous term, ' + (o.prev || 'Fall 2026'), size: sz, act: o.act ? o.act + ':prev' : 'toast:Fall 2026' }) +
      '<span class="tt">' + esc(t) + '</span>' + U.btn('', { v: 'icon', icon: 'chevron-right', aria: o.next === false ? 'No later term' : 'Next term, ' + (o.next || 'Fall 2027'), size: sz, disabled: o.next === false, act: o.act ? o.act + ':next' : 'toast:Fall 2027' }) + '</span></h1>';
  }
  // Summary column (DESIGN.md › Page patterns › Summary column, our layout's name, never on screen): the main column and a 296px
  // column of boxes on desktop; on tablets the boxes sit above, two across; on phones above, stacked. Its Hide button (tablet and
  // desktop) is remembered. label: the column's accessible name, what it holds ("Totals" unless the page says otherwise).
  function summaryCols(ctx, main, boxes, hidden, label) {
    var side = hidden && ctx.size !== 'phone' ? '' : '<aside class="sum-side" aria-label="' + esc(label || 'Totals') + '">' + boxes.join('') + '</aside>';
    return '<div class="sumcols' + (side ? '' : ' hid') + '"><div class="sum-main">' + main + '</div>' + side + '</div>';
  }
  // what: the words for what the column holds, "totals" unless the page says otherwise ("sign-ups and free time" on Events). Kingsley, 2026-12-09: "Hide summary" named our layout, not what it hides.
  function hideSummaryBtn(ctx, hidden, act, what) {
    if (ctx.size === 'phone') return '';
    // A labelled default button at the header row's height, 32px on desktop and 40px on tablets (Kingsley, 2026-12-08: the icon-only square next to New event was unclear).
    what = what || 'totals';
    return U.btn((hidden ? 'Show ' : 'Hide ') + what, { icon: hidden ? 'panel-right-open' : 'panel-right-close', size: isD(ctx) ? 'md' : 'lg', act: act || 'sum-toggle' });
  }
  // Where the member stands on an event, said in words by the action itself (Kingsley, 2026-12-08: no floating "Signed up" pill).
  // The status line: a 16px icon in its tone, the words in 600, an optional small muted line. In the desktop action box
  // (o.box: the buttons under it) or at the start of the sticky bar.
  function myStatus(icon, tone, text, sub, o) {
    o = o || {};
    var line = '<div class="ev-stat"><span class="ev-stat-i ' + tone + '">' + I(icon, 16) + '</span><div class="ev-stat-w"><div class="ev-stat-t">' + (/^You’re /.test(text) ? '<span class="st-full">' + esc(text) + '</span><span class="st-short">' + esc(text.charAt(7).toUpperCase() + text.slice(8)) + '</span>' : esc(text)) + '</div>' + (sub ? '<div class="t-small muted">' + esc(sub) + '</div>' : '') + '</div></div>';
    return o.box != null ? '<div class="ev-act">' + line + (o.box ? '<div class="ev-act-b">' + o.box + '</div>' : '') + '</div>' : line;
  }
  // n placeholder people for a sign-up list (not the viewer): the sample members first, then made-up names.
  var MORE_FIRST = ['Ava', 'Noah', 'Mia', 'Ethan', 'Zoe', 'Lucas', 'Chloe', 'Mateo', 'Ivy', 'Owen', 'Nora', 'Leo', 'Ruby', 'Kai', 'Elena', 'Sam', 'Iris', 'Theo', 'Lena', 'Max'];
  var MORE_LAST = ['Nguyen', 'Garcia', 'Patel', 'Lopez', 'Wong', 'Rivera', 'Singh', 'Hernandez', 'Tran', 'Morales'];
  function signupPeople(n) {
    // The chapter's own people first, so no name shows twice; made-up ones only for a test data set bigger than that.
    var out = D.members.concat(D.others || []).filter(function (x) { return x.id !== D.me && x.type !== 'Alum'; });
    // Then the rest of the chapter, so nobody is on a list twice; made-up names only past that.
    var more = (D.others || []).filter(function (x) { return x && x.type !== 'Alum'; }), qa = function (x) { return /^qa/.test(x.id) ? 0 : 1; };
    out = out.concat(more.sort(function (a, b) { return qa(a) - qa(b); }));
    for (var i = 0; out.length < n; i++) out.push({ id: 'x' + i, first: MORE_FIRST[i % 20], last: MORE_LAST[(i * 3) % 10], pronouns: ['she/her', 'he/him', 'they/them'][i % 3], cls: ['Fall 2025', 'Spring 2026', 'Fall 2026', 'Spring 2025'][i % 4], type: 'Active' });
    return out.slice(0, Math.max(0, n));
  }
  // The sign-up list box: everyone signed up, in the page, at every width (Kingsley, 2026-12-09: no fixed height and no scrolling
  // inside it on tablet and desktop either; the page scrolls).
  function signupList(ctx, o) {
    return U.box({ title: o.title, counter: o.counter, aside: o.aside, cls: 'ev-lbox' + (o.cls ? ' ' + o.cls : ''), body: o.body });
  }
  // Details panel (DESIGN.md › Components › Details panel): tablet and desktop, 480px from the right over the dimmed list, with its
  // own address. Its header: Open full page, Up and Down (step through the rows), where it is in the list, and the x.
  // o: { title, body, foot, full (route), pos 'n of m', first, last }
  function detailsPanel(ctx, o) {
    var sz = isD(ctx) ? 'md' : 'lg';
    // o.beside: the list stays usable next to the panel, so there's no backdrop (the audit log: reading one entry against the others).
    return (o.beside ? '' : '<div class="backdrop" data-act="close-overlay"></div>') + '<aside class="dpanel' + (o.beside ? ' beside' : '') + '" role="dialog"' + (o.beside ? '' : ' aria-modal="true"') + ' aria-label="' + esc(o.title) + '"><div class="dp-h">' +
      (o.full ? U.btn('Open full page', { v: 'invisible', icon: 'maximize-2', size: sz, go: o.full, cls: 'dp-full' }) : U.btn('Copy link', { v: 'invisible', icon: 'link', size: sz, act: 'toast:Copied.', cls: 'dp-full' })) + '<span style="flex:1"></span>' +
      (o.pos ? '<span class="dp-pos">' + esc(o.pos) + '</span>' : '') +
      U.btn('', { v: 'icon', icon: 'chevron-up', aria: 'Previous', size: sz, disabled: !!o.first, act: o.prevAct || 'toast:Previous' }) + U.btn('', { v: 'icon', icon: 'chevron-down', aria: 'Next', size: sz, disabled: !!o.last, act: o.nextAct || 'toast:Next' }) +
      U.btn('', { v: 'icon', icon: 'x', aria: 'Close', size: sz, act: 'close-overlay' }) + '</div><div class="dp-b">' + o.body + '</div>' + (o.foot ? '<div class="dp-f">' + o.foot + '</div>' : '') + '</aside>';
  }
  function pageHead(ctx, title, o) {
    o = o || {};
    var act = '';
    if (o.action) {
      if (ctx.size !== 'phone') act = U.btn(o.action.text, { v: 'primary', size: 'lg', go: o.action.go, act: o.action.act });
      else if (o.action.icon) act = U.btn('', { v: 'icon', icon: o.action.icon, aria: o.action.text, go: o.action.go, act: o.action.act, size: 'lg' });
    }
    return '<div class="ph' + (o.sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (o.sub ? '<div class="ph-sub">' + o.sub + '</div>' : '') + '</div>' + act + '</div>' +
      (o.action && ctx.size === 'phone' && !o.action.icon ? U.btn(o.action.text, { full: true, go: o.action.go, act: o.action.act, cls: '', attrs: { style: 'margin:-4px 0 16px' } }) : '');
  }
  function spots(e) { return e.signed + ' of ' + e.cap + ' spots' + (e.waiting ? ' · ' + e.waiting + ' waiting' : ''); }
  function myLabel(e) {
    if (e.my === 'signed') return U.lbl('accent', 'Signed up');
    if (e.my === 'checkedin') return U.lbl('success', 'Checked in'); // the member checked in (Components › Label, 2026-12-08)
    if (e.my === 'waiting') return U.lbl('attention', 'Waiting list');
    if (e.my === 'held') return U.lbl('attention', 'Spot held');
    return '';
  }
  function eventRow(e, o) {
    o = o || {};
    var labels = (e.clash && o.clash !== false ? U.lbl('attention', 'Clash') : '') + myLabel(e) +
      (e.locked && e.my !== 'signed' ? U.lbl('', 'Sign-ups locked') : '') + (e.signed >= e.cap && e.my === 'none' ? U.lbl('', 'Full') : '') +
      (o.credit === false ? '' : e.credit.map(function (c) { return U.reqLbl(c); }).join(''));
    var meta = o.meta || (e.date + ' · ' + e.time + ' · ' + spots(e));
    return U.row({ title: esc(e.title), meta: meta, link: true, go: 'event:' + e.id, extra: (o.meta2 ? '<div class="row-meta">' + esc(o.meta2) + '</div>' : '') + (labels ? '<div class="labels row-labels">' + labels + '</div>' : '') });
  }
  function taskRow(t) {
    return U.row({ title: esc(t.title), meta: esc(t.meta), link: true, go: 'tasks', right: t.label ? U.lbl(t.label[0], t.label[1]) : '' });
  }
  // The row's labels (Announcements › The labels, Kingsley 2026-12-08): Pinned, Important, then Exec board. "Banner" in its tone's variant and
  // "Pop-up" show on Manage announcements only (live), where officers see what's running (Kingsley, 2026-12-09).
  var TONE = { urgent: ['danger', 'Urgent'], warning: ['attention', 'Warning'], notice: ['accent', 'Notice'] };
  function toneOf(a) { return a.banner || (a.urgent ? 'urgent' : null); }
  function annLabels(a, live) {
    var t = live && toneOf(a);
    var l = (ANN_PINS.indexOf(annKey(a)) >= 0 ? U.lbl('', 'Pinned', 'pin') : '') + (a.important ? U.lbl('attention', 'Important') : '') + (t ? U.lbl(TONE[t][0], 'Banner') : '') + (live && a.popup && !a.popEnded ? U.lbl('', 'Pop-up') : '') + (a.exec ? U.lbl('', 'Exec board') : '');
    return l ? '<span class="ann-lbls">' + l + '</span>' : '';
  }
  // Every announcement in date order: data.js's, with the 2026-12-08 ones (banners, pop-ups, one for the exec board) in their places.
  // A member outside the executive board never sees one for the exec board (ctx.role 'member').
  // Pinned first (Kingsley, 2026-12-09): up to 3, newest pinned first, on Announcements, Manage announcements and home. extra: just posted, on top.
  var ANN_PINS = ['springformalticketsar'];
  function annKey(a) { return a.key || String(a.text).slice(0, 24).replace(/[^A-Za-z]+/g, '').toLowerCase(); }
  // byDate: a banner or a pop-up takes the latest first, whatever is pinned.
  function annAll(ctx, extra, byDate) {
    var out = (extra || []).slice();
    D.announcements.forEach(function (a, i) { out.push(a); (D.annMore || []).forEach(function (x) { if (x.after === i) out.push(x); }); });
    out = out.filter(function (a) { return !(a.exec && ((ctx && ctx.role === 'member') || D.viewerOffExec)); });
    if (byDate) return out;
    var pin = function (a) { var i = ANN_PINS.indexOf(annKey(a)); return i < 0 ? 1e3 : ANN_PINS.length - i; };
    return out.map(function (a, i) { return [a, i]; }).sort(function (x, y) { return pin(x[0]) - pin(y[0]) || x[1] - y[1]; }).map(function (x) { return x[0]; });
  }
  // Home's Announcements cut each to 3 lines with Read more (2026-12-08). Read more shows only when the text is actually cut: it's
  // drawn hidden, and after drawing DEMO.tag measures the text (scrollHeight past clientHeight) and shows it.
  function annRow(a, o) {
    o = o || {};
    var mm = D.member(a.who);
    var img = a.img && !o.noImg ? '<div class="ann-img" style="height:' + a.img.h + 'px" role="img" aria-label="' + esc(a.img.alt) + ' (placeholder image)">' + I('image', 24) + '<span class="t-small">Placeholder image</span></div>' : '';
    // The avatar sits beside the name line (DESIGN.md › Avatar: in a tall row); on phones the text and image use the full row.
    return '<div class="row ann-row"><div class="ann-h">' + U.av(mm, 32) + '<div class="ann-who"><div class="row-title">' + esc(U.name(mm)) + '</div><div class="row-meta">' + esc(a.when + (a.aud === 'Executive board' ? '' : ' · ' + a.aud)) + '</div></div>' +
      annLabels(a, o.live) + (o.more || '') + '</div><div class="ann-b"><p style="margin-top:8px" class="measure' + (o.clamp ? ' ann-clamp' : '') + '">' + esc(a.text) + '</p>' + (o.clamp ? '<a href="#" class="ann-more" data-go="announcements" hidden>Read more</a>' : '') + (a.links && !o.noImg ? '<div class="lp-read">' + U.linkText(a.links) + '</div>' : '') + img + '</div></div>'; // its links' preview cards (Components › Link preview card), not on home
  }
  function memberRow(mm) {
    // The name alone on its line; pronouns join the PNM class under it, so a long name beside a position label never wraps.
    return U.row({ lead: U.av(mm, 40), title: esc(U.name(mm)), meta: esc((mm.pronouns ? mm.pronouns + ' · ' : '') + mm.cls), link: false, go: 'profile:' + mm.id, cls: 'row-link', right: U.posLbl(mm) });
  }
  function nd(title) {
    return '<div class="nd"><div class="t-section" style="color:var(--fg-default)">' + esc(title) + '</div><p style="margin-top:8px">Not designed yet. DESIGN.md lists it under “Not designed yet”.</p></div>';
  }
  // A linked event later on: this is its second part, and the first was attended.
  function linkedLater(e) { return Object.assign({}, e, { linked: { part: 2, of: 3, parts: [['Trail restoration, part 1', 'Sat, Mar 6'], ['Trail restoration at Mission Trails', 'Sat, Mar 27'], ['Trail restoration, part 3', 'Sat, Apr 24']] } }); }
  function findEvent(id) { var all = D.events.concat(D.past, D.calOnly || []); for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i]; return D.events[1] || D.events[0] || null; }

  /* ---------------- Screens ---------------- */
  var S = {};

  // st.newMember: the first home page of someone who just joined (Liam Patel, a Spring 2027 pledge): nothing done yet,
  // no tasks from before he joined, not signed up for anything, no Google Calendar (so no clashes). page.me is the viewer.
  var FRESH = {
    progress: [
      { name: 'Service', status: 'pace', pct: 0, done: '0h of 10h', need: '0h needed by now', aria: '0%, on pace', signed: 0, more: '10h more to sign up for' },
      { name: 'Fellowship', status: 'pace', pct: 0, done: '0 of 4 events', need: '0 needed by now', aria: '0%, on pace', signed: 0, more: '4 more to sign up for' },
      { name: 'Chapter meetings', status: 'pace', pct: 0, done: 'No events yet', need: '75% required', aria: '0%, on pace, no events yet', year: 'no events' }
    ],
    tasks: [
      { id: 'n1', title: 'Pay Spring 2027 dues', meta: 'Due Fri, Mar 19 · Ticks off when your dues are paid', label: ['attention', 'Due soon'] },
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
    var myProg = (st.empty && (D.progressBy || {}).gl) || (D.progressBy || {})[D.me] || D.progress; // st.empty: signed up for nothing, so progress without sign-ups
    var behind = myProg.filter(function (p) { return p.status === 'behind' || p.status === 'cant'; }).length; // Met counts as on pace, Can't meet as behind, so the two add up (2026-12-08)
    var pace = myProg.filter(function (p) { return p.status !== 'count'; }).length - behind; // a plain counter (no target) is neither on pace nor behind
    // My progress (Kingsley, 2026-12-08): every requirement, no cap, with what's signed up for; sorted from its "…" menu.
    var progress = st.owesNothing || !myProg.length ? U.box({ title: 'My progress', body: U.emptyRow('You don’t owe any requirements this term.') }) : U.box({ title: 'My progress', aside: st.loading ? '' : progAside(ctx, st, pace, behind, 'home'), body: st.loading ? U.skelRows(3) : sortProg(myProg, st.psort).map(U.progRow).join('') + U.row({ title: 'See all in Requirements', link: true, go: 'tasks', cls: 'pg-all' }) });
    var open = D.tasks.filter(function (t) { return !t.done; });
    var tasks = st.taskFail
      ? U.box({ title: 'My tasks', body: '<div style="padding:12px 16px">' + U.flash('danger', 'Couldn’t load your tasks.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'md', act: 'toast:Loaded.' }) + '</div>' }) + '</div>' })
      : U.box({ title: 'My tasks', cls: st.freshTasks ? 'fresh' : '', counter: st.loading ? null : st.empty || st.owesNothing ? 0 : open.length, body: st.loading ? U.skelRows(3) : st.empty || st.owesNothing ? U.emptyRow('No tasks right now.') : open.map(taskRow).join('') });
    var mine = D.events.filter(function (e) { return e.my === 'signed' || e.my === 'waiting' || e.my === 'held'; });
    // A held spot runs out, so it comes first, whatever the event's date, with until when (DESIGN.md › My upcoming events box)
    var heldOnes = mine.filter(function (e) { return e.my === 'held'; });
    mine = heldOnes.concat(mine.filter(function (e) { return e.my !== 'held'; }));
    var accept = function (e, row) { return e.my === 'held' && e.heldUntil ? row.replace('<div class="labels', '<div class="row-meta" style="color:var(--attention-fg);font-weight:600">Accept it by ' + e.heldUntil + '</div><div class="labels') : row; };
    var upcoming = U.box({ title: 'My upcoming events', body: st.loading ? U.skelRows(3) : st.empty || !mine.length
      ? '<div class="row-empty">You’re not signed up for anything.<div style="margin-top:8px">' + U.btn('Browse events', { go: 'events', size: 'md' }) + '</div></div>'
      : mine.slice(0, Math.max(5, heldOnes.length)).map(function (e) { return accept(e, eventRow(e, { credit: false, clash: false, meta: e.date + ' · ' + e.time, meta2: e.place })); }).join('') + seeAll(mine) });
    var open2 = D.events.filter(function (e) { return e.my === 'none' && e.signed < e.cap && !e.locked; });
    var signup = U.box({ title: 'Events you can sign up for', body: st.loading ? U.skelRows(3) : st.empty || !open2.length ? U.emptyRow('No events open for sign-up.') : open2.slice(0, 5).map(function (e) {
      return eventRow(e, { credit: false, meta: e.date + ' · ' + e.time, meta2: (e.credit[0] && !/ 0$/.test(e.credit[0]) ? e.credit[0] : 'No credit') + ' · ' + (e.cap - e.signed) + (e.cap - e.signed === 1 ? ' spot left' : ' spots left') });
    }).join('') + seeAll(open2) });
    var ann = U.box({ title: 'Announcements', aside: '<a href="#" data-go="announcements">See all announcements</a>', body: st.loading ? U.skelRows(3) : st.empty || !annAll(ctx).length ? U.emptyRow('No announcements.') : annAll(ctx).slice(0, 3).map(function (a) { return annRow(a, { noImg: true, clamp: ctx.size }); }).join('') });
    var owe = window.MONEY ? window.MONEY.homeBlock(ctx, st) : '';
    var files = filesBlock(ctx, st);
    var blocks = { progress: progress, announcements: ann, tasks: tasks, owe: owe, upcoming: upcoming, signup: signup, files: files };
    // The member's own order, without the blocks they hid (DESIGN.md › Page patterns › Home).
    var shown = homeOrder(st, ctx).filter(function (k) { return (st.hidden || []).indexOf(k) < 0 && blocks[k]; });
    var cust = ctx.size === 'phone' ? U.btn('', { v: 'icon', icon: 'layout-grid', aria: 'Customize home', size: 'lg', act: 'hc-open' })
      : U.btn('Customize', { icon: 'layout-grid', size: isD(ctx) ? 'md' : 'lg', act: 'hc-open' });
    var term = '<div class="home-term"><p class="term-line"><b>' + esc(D.chapter.term) + '</b> · ' + esc(D.chapter.week) + '</p>' + cust + '</div>';
    var body;
    if (ctx.size !== 'phone') {
      // Tablet and desktop: two equal columns; the blocks alternate (1st, 3rd, 5th, 7th left; 2nd, 4th, 6th right), each column stacking its own.
      var left = shown.filter(function (k, i) { return i % 2 === 0; }), right = shown.filter(function (k, i) { return i % 2 === 1; });
      var col = function (keys) { return '<div class="stack">' + keys.map(function (k) { return blocks[k]; }).join('') + '</div>'; };
      body = term + '<div class="home-cols">' + col(left) + col(right) + '</div>';
    } else {
      body = term + '<div class="stack">' + shown.map(function (k) { return blocks[k]; }).join('') + '</div>';
    }
    // An admin's home until setup is finished (Setup checklist › On an admin's home page): the setup box first (milestone1.js).
    if (D.inSetup && S.setupBox && !st.loading && ctx.role !== 'member') body = body.replace(/(<div class="home-term">[\s\S]*?<\/div>)/, '$1<div class="su-home">' + S.setupBox(ctx) + '</div>');
    return { nav: 'home', body: body, toast: st.toast, overlay: st.overlay === 'customize' ? customizeHome(ctx, st) : null };
  };
  // A long event block (2026-12-08, found with the Busy and Edge test data): the next 5, then a See all link row to Events.
  function seeAll(list) { return list.length > 5 ? U.row({ title: 'See all', link: true, go: 'events', cls: 'pg-all' }) : ''; }
  // Sorting the member's progress rows: Most behind first (the starting sort), Most still needed, Name.
  var PSORTS = [['behind', 'Most behind first'], ['needed', 'Most still needed'], ['name', 'Name']];
  function sortProg(list, by) {
    var rank = { cant: 0, behind: 1, pace: 2, met: 3, count: 4 };
    return list.slice().sort(function (a, b) {
      if (by === 'name') return a.name < b.name ? -1 : 1;
      if (by === 'needed') return (100 - (b.pct || 0)) - (100 - (a.pct || 0)) || (a.name < b.name ? -1 : 1);
      return (rank[a.status] - rank[b.status]) || ((a.pct || 0) - (b.pct || 0));
    });
  }
  // The box header's right side: the summary and the "…" menu with Sort. "See all" is the box's last row, so a 282px tablet column keeps the title on one line.
  // route: the screen whose state holds the sort (home, or tasks).
  function progAside(ctx, st, pace, behind, route, noSeeAll) {
    var cur = st.psort || 'behind';
    var menu = st.pmenu ? '<div class="popover menu open-in pg-sort-menu" role="menu" aria-label="Sort requirements"><div class="menu-h">Sort</div>' + PSORTS.map(function (s) {
      return '<a href="#" class="menu-item" role="menuitemradio" aria-checked="' + (s[0] === cur) + '" data-act="rsm:' + route + ':psort=' + s[0] + '|pmenu=false"><span class="sel-ck">' + (s[0] === cur ? I('check', 16) : '') + '</span><span>' + s[1] + '</span></a>';
    }).join('') + '</div>' : '';
    return '<span>' + [pace ? pace + ' on pace' : '', behind ? '<span class="danger-text strong">' + behind + ' behind</span>' : ''].filter(Boolean).join(' · ') + '</span>' +
      '<span class="menu-anchor pg-sort">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for My progress', size: 'sm', act: 'rs:' + route + ':pmenu:' + !st.pmenu }) + menu + '</span>';
  }
  // The home blocks in their starting order, with the icon each shows in Customize home.
  var HOME_BLOCKS = [['progress', 'My progress', 'clipboard-list'], ['announcements', 'Announcements', 'megaphone'], ['tasks', 'My tasks', 'list-checks'], ['owe', 'What I owe', 'wallet'], ['upcoming', 'My upcoming events', 'calendar-check'], ['signup', 'Events you can sign up for', 'calendar-days'], ['files', 'Recently shared files', 'folder']];
  // A page the chapter hides in Chapter settings › Menu takes its home block with it (DESIGN.md › Page patterns › Home).
  // Announcement banners (Components › Banner, Kingsley 2026-12-08): on every page in their window, at the very top of the content. One
  // area pages through the live ones, latest first ("1 of 3", Previous and Next); the x closes one for good. off: closed keys; at: the one showing.
  function urgentKey(a) { return a.who + '|' + a.when; }
  var BN_VARIANT = { urgent: 'danger', warning: 'attention', notice: 'info' };
  function urgentBanner(off, ctx, at) {
    var left = annAll(ctx, null, true).filter(function (x) { return toneOf(x) && (off || []).indexOf(urgentKey(x)) < 0; });
    if (!left.length) return '';
    var i = Math.max(0, Math.min(left.length - 1, +at || 0)), a = left[i], ph = ctx && ctx.size === 'phone';
    var pager = left.length > 1 ? '<span class="bn-pg">' + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous banner', size: ph ? 'lg' : 'md', act: 'bn-page:' + (i - 1), disabled: i === 0 }) +
      '<span class="bn-n t-small muted tnum">' + (i + 1) + ' of ' + left.length + '</span>' + U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next banner', size: ph ? 'lg' : 'md', act: 'bn-page:' + (i + 1), disabled: i === left.length - 1 }) + '</span>' : '';
    var lead = '<b>' + esc(U.name(D.member(a.who))) + (a.exec ? ' · Exec board' : '') + ':</b> ';
    var text = esc(a.bnText || a.text);
    var h = U.banner(BN_VARIANT[toneOf(a)], lead + text + ' <a href="#" data-go="announcements">Read it</a>' + (ph ? pager : ''), { icon: 'megaphone', dismiss: true, dismissAct: 'urgent-off:' + urgentKey(a) });
    return ph ? h : h.replace(/(<button[^>]*aria-label="Dismiss")/, pager + '$1');
  }
  S.homeUrgent = function (ctx, st) { var r = S.home(ctx, st); r.urgent = urgentBanner(st.off ? String(st.off).split(',') : [], ctx, st.at); return r; };
  function homeOrder(st, ctx) { var h = hiddenKeys(ctx); return ((st && st.order) || HOME_BLOCKS.map(function (b) { return b[0]; })).filter(function (k) { return h.indexOf(k) < 0; }); }
  // "Recently shared files" (DESIGN.md › Shared files › On the home page): comms.js draws it; this takes its box.
  function filesBlock(ctx, st) {
    if (st.loading) return U.box({ title: 'Recently shared files', body: U.skelRows(3) });
    var r = S.filesBlock ? S.filesBlock(ctx, { empty: !!st.empty }) : null, m = r && /<section[\s\S]*<\/section>/.exec(r.body);
    return m ? m[0] : U.box({ title: 'Recently shared files', aside: '<a href="#" data-go="files">All files</a>', body: st.empty ? U.emptyRow('No shared files yet.') : D.files.slice(0, 3).map(function (f) { return U.row({ lead: '<span class="thumb" style="width:32px;height:32px">' + I(f.kind, 16) + '</span>', title: esc(f.name), meta: esc(f.updated), link: true, go: 'files' }); }).join('') });
  }
  // Customize home: a sheet on phones, a 480px dialog on tablet and desktop. One 48px row per block: the drag handle, the
  // block's icon and name, the Show switch, and a "…" menu with Move up and Move down. The last block shown can't be hidden.
  // st: { order, hidden, hcMenu (the block whose "…" menu is open), picked (the block picked up with the keyboard) }
  function customizeHome(ctx, st) {
    var order = homeOrder(st, ctx), hidden = st.hidden || [];
    var shownN = order.filter(function (k) { return hidden.indexOf(k) < 0; }).length;
    var by = {}; HOME_BLOCKS.forEach(function (b) { by[b[0]] = b; });
    var item = function (t, icon, act) { return '<a href="#" class="menu-item" role="menuitem" data-act="' + act + '">' + I(icon, 16) + '<span>' + t + '</span></a>'; };
    var rows = order.map(function (k, i) {
      var b = by[k], on = hidden.indexOf(k) < 0, keep = on && shownN === 1, picked = st.picked === k;
      var menu = st.hcMenu === k ? '<div class="popover menu open-in hc-menu' + (i >= order.length - 2 ? ' up' : '') + '" role="menu" aria-label="More for ' + esc(b[1]) + '">' +
        (i > 0 ? item('Move up', 'arrow-up', 'hc-up:' + k) : '') + (i < order.length - 1 ? item('Move down', 'arrow-down', 'hc-down:' + k) : '') + '</div>' : '';
      return '<div class="hc-row' + (picked ? ' is-picked' : '') + '" role="listitem" data-hc="' + k + '" draggable="true">' +
        U.btn('', { v: 'icon', icon: 'grip-vertical', aria: picked ? 'Moving ' + b[1] + '. Arrow keys move it, Space puts it down.' : 'Move ' + b[1], size: 'md', cls: 'hc-grip', act: 'hc-pick:' + k, attrs: { id: 'hc-h-' + k, 'aria-pressed': picked ? 'true' : 'false' } }) +
        '<span class="hc-ic">' + I(b[2], 16) + '</span><div class="hc-name"><div class="hc-t">' + esc(b[1]) + '</div>' + (keep ? '<div class="row-meta">Keep at least one block on your home page.</div>' : '') + '</div>' +
        '<label class="hc-show' + (keep ? ' is-disabled' : '') + '"' + (keep ? '' : ' data-act="hc-toggle:' + k + '"') + '><span>Show</span><span class="sw' + (on ? ' on' : '') + '" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" aria-label="Show ' + esc(b[1]) + '"' + (keep ? ' aria-disabled="true"' : '') + '></span></label>' +
        '<span class="menu-anchor">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + b[1], size: 'md', act: 'hc-menu:' + k }) + menu + '</span></div>';
    }).join('');
    var body = '<div class="hc-list" role="list" aria-label="Home blocks, in order">' + rows + '</div>';
    if (ctx.size === 'phone') return sheet(ctx, { title: 'Customize home', body: body, cls: 'hc-dlg', stack: true, foot: U.btn('Done', { v: 'primary', size: 'lg', act: 'hc-done' }) + U.btn('Reset to the starting order', { v: 'invisible', size: 'lg', act: 'hc-reset' }) });
    var sz = isD(ctx) ? 'md' : 'lg';
    return dialog(ctx, { title: 'Customize home', body: body, cls: 'hc-dlg', foot: U.btn('Reset to the starting order', { v: 'invisible', size: sz, act: 'hc-reset' }) + U.btn('Done', { v: 'primary', size: sz, act: 'hc-done' }) });
  }

  // Events (one page with its calendar views: List, Day, 3 days or Week, Month) is drawn in calendar.js.

  // Event page. st.my overrides the member's state: none | signed | waiting | held | full | locked | loading | closed | to-close
  S.event = function (ctx, st) {
    st = st || {};
    // The Google Calendar rules (DESIGN.md › Event page: signing up and Google Calendar) are the default; there's no "Add to my calendar".
    if (st.calPR === undefined) { var st2 = {}; for (var k0 in st) st2[k0] = st[k0]; st2.calPR = true; st = st2; }
    var e = findEvent(st.id || 'e1');
    if (!e) return S.errors(ctx, { kind: 'notfound' }); // not in this test data set (Error states › Not found)
    var my = st.my || (e.state === 'to-close' ? 'to-close' : e.state === 'closed' ? 'closed' : e.locked ? 'locked' : e.my === 'none' && e.signed >= e.cap ? 'full' : e.my);
    if (st.attended && e.linked) e = linkedLater(e);
    if (st.my === 'notopen') e = Object.assign({}, e, { signed: 0 }); // nobody can be on the list yet
    if (st.online) e = Object.assign({}, e, { place: null, carpools: null, drive: null, locs: [{ link: 'https://meet.google.com/abc-defg-hij', kind: 'Google Meet' }] }); // its only location is a call link
    var org = D.member(e.org), chair = D.member(e.chair);
    // st.result attended | excused | didnt: a closed event, for a member who was on its list: what closing decided for them.
    var RESULT = !st.result ? null : { attended: ['done', 'Attended', 'You got ' + e.credit.join(' and ') + '.'], excused: ['', 'Excused', 'No credit, and it doesn’t count against you.'], didnt: ['', 'Didn’t attend', 'No credit. If that’s wrong, tell ' + U.name(org) + '.'] }[st.result];
    var full = my === 'full' || (e.signed >= e.cap && my !== 'signed');
    // Joining the waiting list adds them to its count; a held spot is the one that opened, so the list is one short of full.
    var waitN = (e.waiting || 3) + (st.my === 'waiting' && e.my !== 'waiting' ? 1 : 0);
    var spotsV = my === 'held' || (my === 'waiting' && st.room) ? Math.min(e.signed, e.cap - 1) + ' of ' + e.cap + ' signed up' : full && my !== 'closed' && my !== 'to-close' ? e.cap + ' of ' + e.cap + ' signed up · ' + waitN + ' waiting' : (my === 'signed' && st.my === 'signed' && e.my === 'none' ? Math.min(e.signed + 1, e.cap) : e.signed) + ' of ' + e.cap + ' signed up';
    // Signed up, and sign-ups have locked: the page still says they're going, and who to tell if they can't.
    var going = my === 'locked' && e.my === 'signed', LOCKED = 'Sign-ups are locked. If you can’t come, tell ' + U.name(org) + '.';
    // st.room: waiting while the event has room, so they can sign up
    // st.notOpen: a place on the list, or a sign-up, before sign-ups open
    var OPENS = 'Sign-ups open Tue, Mar 16 at 5:00 PM. ';
    var how = st.notOpen ? OPENS + (st.ask ? 'HQ asks you first when a spot opens.' : 'You get the next spot at once.') : st.room ? 'There’s room now, so you can sign up.' : st.closeSoon ? 'Sign-ups lock soon, so the next spot is yours at once.' : st.ask ? 'HQ asks you first when a spot opens.' : 'You get the next spot at once.';
    // What the action box says under the status on desktop, the spots fact says on phones and tablets.
    var UNDER = { cant: 'It’s for some members only.', fullnowait: 'If someone cancels, you can sign up here.', waiting: st.room && ctx.size === 'phone' ? 'You’re ' + (e.line || '4th') + ' in line. ' + how + ' Sign-ups lock ' + e.lock + '.' : st.closeSoon || st.notOpen ? how : 'Sign-ups lock ' + e.lock + '. ' + how };
    if (my === 'fullnowait') spotsV = e.cap + ' of ' + e.cap + ' signed up';
    var spots2 = !isD(ctx) && going ? LOCKED : going ? null : !isD(ctx) && UNDER[my] ? UNDER[my] : my === 'held' ? 'Held for you until ' + e.heldUntil : my === 'locked' || my === 'closed' || my === 'to-close' || my === 'checkin' || my === 'checkedin' || my === 'organiser-live' ? 'Sign-ups locked' : 'Sign-ups lock ' + e.lock;
    // Desktop says it in the action box instead (myStatus); phones and tablets keep the flash, since the bar holds only the buttons.
    var heldFlash = my === 'held' && !isD(ctx) ? U.flash('attention', '<b>A spot opened for you.</b>', 'Accept it by ' + e.heldUntil + ', or it goes to the next person on the waiting list.', { icon: 'clock' }) : '';
    // No Google Calendar connected (gcal 'none'), no clash: HQ can only see clashes in a connected calendar.
    var clash = e.clash && st.clash !== false && st.gcal !== 'none' && !(my === 'closed' || my === 'to-close') ? U.flash('attention', 'Clashes with ' + e.clash, 'From your Google Calendar') : '';
    var who = '<div class="t-small muted" style="margin-top:4px">Organiser <b style="color:var(--fg-default)">' + esc(U.name(org)) + '</b>, ' + esc(org.pos) + '</div><div class="t-small muted">Event chair <b style="color:var(--fg-default)">' + esc(U.name(chair)) + '</b></div>';
    var statusLbl = my === 'closed' ? '<div class="labels" style="margin-top:8px">' + U.lbl('done', 'Closed') + '</div>' : e.changed ? '<div class="labels" style="margin-top:8px">' + U.lbl('', 'Changed for this date only') + '</div>' : '';
    var credit = '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px"><span class="muted">Credit</span>' + (e.credit.map(function (c) { return U.reqLbl(c); }).join('') || U.lbl('', 'No credit')) + '</div>' + (e.drive ? '<div class="t-small muted" style="margin-top:4px">Drivers get ' + esc(e.drive) + ' on top.</div>' : '');
    var facts = U.box({ body:
      U.fact('calendar', e.date + ', ' + e.time) +
      // The place row: the whole row opens maps, an external-link icon where a chevron goes (Facts list › Links).
      // Several locations (Components › Location field): each its own row, its note under it in small fg-muted; a link is the video row.
      (e.locs ? e.locs.map(function (l) { return l.link ? U.fact('video', esc(l.kind || 'Link'), '<a href="#" class="ul" data-act="toast:Opens in a new tab.">' + esc(l.link.replace(/^https?:\/\//, '')) + '</a>', { second2: l.note ? esc(l.note) : null }) : U.fact('map-pin', esc(l.place), esc(l.address), { link: true, act: 'toast:Opens in maps.', second2: l.note ? esc(l.note) : null }).replace(I('chevron-right', 16, 'chev'), I('external-link', 16, 'chev')); }).join('')
        : e.place ? U.fact('map-pin', esc(e.place), esc(e.address), { link: true, act: 'toast:Opens in maps.' }).replace(I('chevron-right', 16, 'chev'), I('external-link', 16, 'chev')) : '') +
      (e.changed ? U.fact('repeat', 'Repeats every Thursday', 'This date was changed on its own') : '') +
      U.fact('users', '<span class="num">' + spotsV + '</span>', spots2) +
      (e.linked ? U.fact('link-2', 'Part ' + e.linked.part + ' of ' + e.linked.of + ' linked events', 'Credit comes after you attend all ' + e.linked.of, { link: true, act: 'linked' }) : '') +
      (e.carpools ? U.fact('car', 'Carpools', e.carpools, { link: true, act: 'go:carpools' }) : '') +
      (e.cal ? U.fact('calendar-days', U.calDot(e.cal) + ' ' + esc(e.cal), st.calPR && (((my === 'signed' || going) && st.gcal === 'auto') || st.gAdded) ? 'In your Google Calendar (Personal)' : null) : '') });
    // Connected with adding off: "Add to Google Calendar". Not connected: "Add to calendar", a menu the member uses themselves.
    var addG = st.calPR && my === 'signed' && st.gcal === 'manual' && !st.gAdded;
    var addCal = st.calPR && my === 'signed' && st.gcal === 'none';
    var calMenu = addCal && st.overlay === 'addcal' ? '<div class="popover menu open-in" role="menu"><a href="#" class="menu-item" data-act="addcal-done">' + I('external-link', 16) + 'Google Calendar</a><a href="#" class="menu-item" data-act="addcal-done">' + I('download', 16) + 'Apple, Outlook or another app</a><div class="menu-div"></div><a href="#" class="menu-item" data-go="gcal">' + I('calendar', 16) + 'Connect Google Calendar</a></div>' : '';
    var calBtn = function (o) {
      if (addG) return U.btn('Add to Google Calendar', { v: o.v, icon: 'calendar', act: 'gadd' });
      if (addCal) return '<span class="menu-anchor">' + U.btn('Add to calendar', { v: o.v, icon: 'calendar-plus', act: 'addcal' }) + calMenu + '</span>';
      return '';
    };
    // An event with no description has no About: the heading over nothing would say something's missing.
    var about = !e.about ? '' : '<h2 class="t-section section-h">About</h2><p class="measure">' + esc(e.about) + '</p>' + (e.aboutLinks ? '<div class="lp-read">' + U.linkText(e.aboutLinks) + '</div>' : ''); // its links' preview cards (Components › Link preview card)
    // Everyone signed up, with no "Show more" (Kingsley, 2026-12-08): the whole list in the page at every width (2026-12-09; signupList).
    var signedN = my === 'signed' && e.my === 'none' ? Math.min(e.signed + 1, e.cap) : my === 'held' ? Math.min(e.signed, e.cap - 1) : e.signed; // a held spot is the one that opened
    var onIt = my === 'signed' || my === 'checkin' || my === 'checkedin' || going || !!RESULT, people = signupPeople(signedN - (onIt ? 1 : 0));
    // The event being closed: its sign-up list is the closing page's attendance list.
    if (e.id === 'p1' && D.attendance) people = D.attendance.map(function (a) { return D.member(a.id); }).slice(0, signedN).sort(function (a, b) { return (b.id === D.me) - (a.id === D.me); }); // the viewer first, as on every list
    if (onIt) people = [ME()].concat(people);
    // Nobody yet (2026-12-08, found with the Busy and Edge test data): one muted row (the organiser's page, events.js, adds Share event).
    var list = !people.length ? U.box({ title: 'Sign-up list', counter: 0, body: U.emptyRow('No one has signed up yet.') }) : signupList(ctx, { title: 'Sign-up list', counter: signedN, body: people.map(function (x) {
      return U.row({ lead: U.av(x, isD(ctx) ? 32 : 40), title: esc(U.name(x)) + ' <span class="t-small muted" style="font-weight:400">' + esc(x.pronouns) + '</span>', right: x.id === D.me ? U.lbl('accent', 'You') : '' });
    }).join('') });
    var listBlock = '<div style="margin-top:24px">' + list + '</div>';
    var officerOwned = (my === 'to-close' || my === 'closed') && !RESULT;
    // Whoever closes it may have been there too: their own attendance is a second button, since Home sends them here for both.
    // Who closed it and when (events.js keeps the placeholder dates), and Reopen event… where Delete goes.
    var closedLine = my === 'closed' ? (window.EVENTS ? window.EVENTS.closedLine(e) : 'Closed by ' + U.name(org)) : '';
    var reopen = my === 'closed' && !RESULT ? U.btn('Reopen event…', { v: 'danger-outline', size: isD(ctx) ? 'md' : 'lg', act: 'reopen' }) : '';
    var bar, side;
    var sz = isD(ctx) ? 'lg' : 'bar';
    switch (my) {
      case 'signed': bar = myStatus('circle-check', 'success', 'You’re signed up') + '<span class="grow"></span>' + (ctx.size === 'phone' ? U.btn('', { v: 'icon', icon: 'sticky-note', aria: 'Edit note', size: 'lg', cls: 'bar-ic', act: 'ev:ov:note' }) : U.btn('Edit note', { size: sz, act: 'ev:ov:note' })) + U.btn('Cancel sign-up', { size: sz, act: 'cancel-signup' }); break;
      case 'full': bar = U.btn('Join waiting list', { size: sz, cls: 'grow', act: 'waitsheet' }); break;
      case 'locked': bar = going ? myStatus('circle-check', 'success', 'You’re signed up') : myStatus('lock', 'muted', 'Sign-ups are locked'); break;
      case 'notopen': bar = myStatus('clock', 'muted', 'Sign-ups open Mon, Mar 22', '9:00 AM'); break;
      case 'cant': bar = myStatus('lock', 'muted', 'You can’t sign up for this event'); break;
      case 'fullnowait': bar = myStatus('users', 'muted', 'This event is full'); break;
      case 'waiting': // with room, a phone's bar holds only the two buttons, and the spots fact says the place
        bar = (st.room && ctx.size === 'phone' ? '' : myStatus('clock', 'attention', 'You’re ' + (e.line || '4th') + ' in line') + '<span class="grow"></span>') + U.btn('Leave waiting list', { size: sz, act: 'leave-wait' }) + (st.room ? U.btn('Sign up', { v: 'primary', size: sz, cls: ctx.size === 'phone' ? 'grow' : '', act: 'signup' }) : ''); break;
      case 'held': bar = U.btn('Accept spot', { v: 'primary', size: sz, cls: 'grow', act: 'accept-spot' }) + U.btn('Decline', { size: sz, act: 'decline-spot' }); break;
      case 'loading': bar = U.btn('Sign up', { v: 'primary', size: sz, cls: 'grow', loading: true, loadingText: 'Signing up…' }) + U.btn('Add a note', { size: sz, disabled: true }); break;
      case 'to-close': bar = U.btn('Close event', { v: 'primary', size: sz, cls: 'grow', go: 'close:' + e.id }); break;
      // Closed: the bar holds the status; Reopen goes where Delete goes (Sticky action bar › Not for something destructive).
      case 'closed': if (RESULT) { bar = '<div class="ev-result">' + U.lbl(RESULT[0], RESULT[1]) + '<span class="t-small muted">' + esc(RESULT[2]) + '</span></div>'; break; }
        bar = U.lbl('done', 'Closed') + '<span class="note">' + esc(closedLine) + '</span>'; break;
      // Check-in: while it's open, a signed-up member's action is Check in; the organiser's is Open check-in.
      case 'checkin': bar = myStatus('circle-check', 'success', 'You’re signed up') + '<span class="grow"></span>' + U.btn('Check in', { v: 'primary', size: sz, icon: 'qr-code', act: 'ci-sheet' }); break;
      case 'checkedin': bar = myStatus('circle-check', 'success', 'You’re checked in', e.ciAt || '9:02 AM'); break; // ciAt: the sample event's own check-in time
      case 'organiser-live': bar = U.btn('Open check-in', { v: 'primary', size: sz, cls: 'grow', icon: 'qr-code', go: 'checkin-screen' }); break;
      default: bar = U.btn('Sign up', { v: 'primary', size: sz, cls: 'grow', act: 'signup' }) + U.btn('Add a note', { size: sz, act: 'ev:ov:note' });
    }
    var overlay = '';
    if (st.overlay === 'waitsheet') {
      // A freed spot goes straight to the next person (Kingsley, 2026-12-17). Only while the chapter lets members choose
      // (st.choose; Chapter settings › Events) does the sheet offer Ask me first.
      overlay = modal(ctx, { title: 'Join waiting list', body: '<p>You’d be 4th in line.</p>' + (st.choose ? '<div class="f-label" style="margin-top:16px">Spot offers</div><div class="radios">' +
        U.radio(st.ask !== true, 'Move me in at once', 'You get the spot and a notification.', 'wait-auto') + U.radio(st.ask === true, 'Ask me first', 'HQ holds the spot for you for 3 hours, counting only 8 AM to 10 PM. In the last 3 hours before sign-ups lock, you’re moved in at once.', 'wait-ask') + '</div>'
        : '<p style="margin-top:8px">When a spot opens, you get it at once and HQ tells you. If you can’t go anymore, leave the waiting list.</p>'),
        foot: isD(ctx) ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Join waiting list', { v: 'primary', act: 'join-wait' }) : U.btn('Join waiting list', { v: 'primary', size: 'lg', act: 'join-wait' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
    } else if (st.overlay === 'linked' && e.linked) {
      overlay = modal(ctx, { title: 'Linked events', body: '<p class="muted t-small" style="margin-bottom:8px">Credit comes after you attend all ' + e.linked.of + '.</p>' + U.box({ body: e.linked.parts.map(function (pp, i) {
        return U.row({ title: esc(pp[0]), meta: esc(pp[1]), right: i === 0 && st.attended ? U.lbl('done', 'Attended') : '' }); // events.js draws the page's own sheet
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
      // Right column: the primary action (full width), then the facts box, then secondary actions as invisible buttons (Page patterns ›
      // Detail page). Tablets keep the phone's one column (The event page keeps one column on tablets too).
      var full = { size: 'lg', full: true };
      var o2 = function (extra) { var r = {}; for (var k in full) r[k] = full[k]; for (var k2 in extra) r[k2] = extra[k2]; return r; };
      var top = {
        none: U.btn('Sign up', o2({ v: 'primary', act: 'signup' })),
        loading: U.btn('Sign up', o2({ v: 'primary', loading: true, loadingText: 'Signing up…' })),
        // The action box says where the member stands, its button under it (Kingsley, 2026-12-08).
        signed: myStatus('circle-check', 'success', 'You’re signed up', null, { box: U.btn('Cancel sign-up', o2({ act: 'cancel-signup' })) }),
        full: U.btn('Join waiting list', o2({ act: 'waitsheet' })),
        locked: going ? myStatus('circle-check', 'success', 'You’re signed up', LOCKED, { box: '' }) : myStatus('lock', 'muted', 'Sign-ups are locked', null, { box: '' }),
        notopen: myStatus('clock', 'muted', 'Sign-ups open Mon, Mar 22', '9:00 AM', { box: '' }),
        cant: myStatus('lock', 'muted', 'You can’t sign up for this event', UNDER.cant, { box: '' }),
        fullnowait: myStatus('users', 'muted', 'This event is full', UNDER.fullnowait, { box: '' }),
        waiting: myStatus('clock', 'attention', 'You’re ' + (e.line || '4th') + ' on the waiting list', how, { box: (st.room ? U.btn('Sign up', o2({ v: 'primary', act: 'signup' })) : '') + U.btn('Leave waiting list', o2({ act: 'leave-wait' })) }),
        held: myStatus('clock', 'attention', 'A spot is held for you', 'Accept it by ' + e.heldUntil + ', or it goes to the next person on the waiting list.', { box: U.btn('Accept spot', o2({ v: 'primary', act: 'accept-spot' })) + U.btn('Decline', o2({ act: 'decline-spot' })) }),
        'to-close': U.btn('Close event', o2({ v: 'primary', go: 'close:' + e.id })),
        closed: RESULT ? '<div class="ev-closed">' + U.lbl(RESULT[0], RESULT[1]) + '<div class="t-small muted">' + esc(RESULT[2]) + '</div></div>' : '<div class="ev-closed">' + U.lbl('done', 'Closed') + '<div class="t-small muted">' + esc(closedLine) + '</div></div>',
        checkin: myStatus('circle-check', 'success', 'You’re signed up', null, { box: U.btn('Check in', o2({ v: 'primary', icon: 'qr-code', act: 'ci-sheet' })) }),
        checkedin: myStatus('circle-check', 'success', 'You’re checked in', e.ciAt || '9:02 AM', { box: '' }),
        'organiser-live': U.btn('Open check-in', o2({ v: 'primary', icon: 'qr-code', go: 'checkin-screen' }))
      }[my] || '';
      var noteBtn = my !== 'none' && my !== 'signed' ? '' : U.btn( // it signs up with a note, so only where signing up is possible
        my === 'signed' ? 'Edit note' : 'Add a note', { v: 'invisible', icon: 'sticky-note', act: 'ev:ov:note' });
      side = '<div class="side">' + (isD(ctx) ? '<div style="display:flex;flex-direction:column;gap:8px">' + top + '</div>' : '') + facts +
        '<div>' + (st.calPR ? calBtn({ v: 'invisible' }) : U.btn('Add to my calendar', { v: 'invisible', icon: 'calendar' })) + U.btn('Share', { v: 'invisible', icon: 'share' }) + noteBtn + (reopen && isD(ctx) ? '<div style="margin-top:8px">' + reopen + '</div>' : '') + '</div></div>';
      body = '<div class="detail"><div>' + (heldFlash ? heldFlash + '<div style="height:16px"></div>' : '') + '<h1 class="t-page">' + esc(e.title) + '</h1>' + who + statusLbl + credit + (clash ? '<div style="margin-top:16px">' + clash + '</div>' : '') + about + listBlock + (reopen && !isD(ctx) ? '<div style="margin-top:24px">' + reopen + '</div>' : '') + '</div>' + side + '</div>';
    } else {
      body = (heldFlash ? heldFlash + '<div style="height:16px"></div>' : '') + '<h1 class="t-page">' + esc(e.title) + '</h1>' + who + statusLbl + credit +
        '<div class="btn-row" style="margin-top:16px">' + (st.calPR ? calBtn({}) : U.btn('Add to my calendar', { icon: 'calendar' })) + U.btn('Share', { icon: 'share' }) + '</div>' +
        (clash ? '<div style="margin-top:16px">' + clash + '</div>' : '') + '<div style="margin-top:16px">' + facts + '</div>' + about + listBlock + (reopen ? '<div style="margin-top:24px">' + reopen + '</div>' : '');
    }
    return { nav: officerOwned ? 'closing' : 'events', back: officerOwned ? 'Closing queue' : 'Events', body: body, actionBar: bar, overlay: overlay, toast: st.toast };
  };

  S.roster = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'Active';
    var q = st.q || '';
    // A test data set's whole chapter (roster.people, js/testdata.js: Busy's 600), drawn a page at a time.
    var everyone = (window.TD ? TD.get('roster.people', D.members) : D.members).concat(window.TD && TD.has('roster.people') ? [] : D.rosterMore || []);
    // A tab per account type, in Chapter settings' order, and Officers second (Kingsley, 2026-12-09; never Admins).
    var nOf = function (k) { return D.counts[k] != null ? D.counts[k] : everyone.filter(function (x) { return k === 'Officers' ? !!x.pos : x.type === k; }).length; };
    var people = everyone.filter(function (x) { return tab === 'Officers' ? !!x.pos : x.type === tab; });
    if (st.emptyType) { people = []; var nOf1 = nOf; nOf = function (k) { return k === tab ? 0 : nOf1(k); }; } // a type with nobody this term
    // st.asPnm: the directory as a PNM sees it while PNM visibility hides families (no Family filter) and lines (no Family tree).
    var pnm = !!st.asPnm, famOn = !pnm || !!st.pnmFam, linesOn = !pnm || !!st.pnmLines;
    var hit = function (x) { return (U.name(x) + ' ' + x.pos + ' ' + x.cls).toLowerCase().indexOf(q.toLowerCase()) >= 0; };
    if (q) people = people.filter(hit);
    // Search looks through every tab: matches elsewhere go in a second box, "In other tabs" (DESIGN.md › Members (phone) › Search).
    var TAB_ORDER = ['Active', 'Potential New Member', 'Associate', 'Half active', 'Leave of absence', 'Bad standing', 'Alum'], stName = function (x) { return { Alum: 'Alumni' }[x.type] || x.type; };
    var others = q ? everyone.filter(function (x) { return hit(x) && (tab === 'Officers' ? !x.pos : x.type !== tab); }).sort(function (a, b) { return TAB_ORDER.indexOf(a.type) - TAB_ORDER.indexOf(b.type) || U.name(a).localeCompare(U.name(b)); }) : [];
    // A directory, not an audit (Kingsley, 2026-12-08): the only filters are PNM class, Position and Family (S.rs.roster fCls, fPos, fFam).
    // st.filtered (older frames): PNM class Fall 2025.
    var fCls = st.fCls || (st.filtered && st.fCls == null ? 'Fall 2025' : ''), fPos = st.fPos || '', fFam = st.fFam || '';
    var famOf = function (x) { return window.FAMTREE && window.FAMTREE.famOf ? window.FAMTREE.famOf(x.id) : 'No family'; };
    if (fCls) people = people.filter(function (x) { return x.cls === fCls; });
    if (fPos) people = people.filter(function (x) { return x.pos === fPos; });
    if (fFam) people = people.filter(function (x) { return famOf(x) === fFam; });
    var nFilters = (fCls ? 1 : 0) + (fPos ? 1 : 0) + (fFam ? 1 : 0);
    st.filtered = nFilters > 0;
    // Sorting (desktop): Name A to Z to start; PNM class newest first on its first press; pressing again reverses (st.sort, st.dir).
    var rSort = st.sort === 'cls' ? 'cls' : 'name', rDir = st.dir || (rSort === 'cls' ? 'desc' : 'asc');
    var rTerm = function (c) { var p = String(c).split(' '); return +p[1] * 2 + (p[0] === 'Fall' ? 1 : 0); };
    people = people.slice().sort(function (a, b) { var s = rDir === 'desc' ? -1 : 1; return s * (rSort === 'cls' ? rTerm(a.cls) - rTerm(b.cls) : U.name(a).localeCompare(U.name(b))) || U.name(a).localeCompare(U.name(b)); });
    // How a list loads more (DESIGN.md › Page patterns): a tab sized by the actives shows everyone at every width (rule A); only a long
    // tab (Alum, 531) pages: Rows per page on desktop, the count and Show 50 more on phones and tablets, whose list is rows (rule B).
    var longTab = tab === 'Alum', shown = people; // Alum grows every year; every other tab grows only with the actives
    if (longTab && window.TD && TD.has('roster.people') && !q && !nFilters) { var rPer = isD(ctx) ? (window.HQ_PG && window.HQ_PG.per) || 50 : st.more ? 100 : 50; if (rPer !== 'All') shown = people.slice(0, rPer); }
    var roSort = function (k, label) { var on = rSort === k, next = on ? (rDir === 'asc' ? 'desc' : 'asc') : (k === 'cls' ? 'desc' : 'asc'); return '<button class="sort' + (on ? ' on' : '') + '" type="button" data-act="rsm:roster:sort=' + k + '|dir=' + next + '">' + label + ' ' + I(on ? (rDir === 'asc' ? 'arrow-up' : 'arrow-down') : 'arrow-up-down', 16) + '</button>'; };
    var roMore = longTab ? U.showMore({ shown: st.more ? 100 : 50, total: nOf(tab), act: 'rs:roster:more:true' }) : '';
    var fs = { cls: fCls, pos: fPos, fam: fFam, list: st.fl || '', tab: tab, n: nFilters || q ? people.length : nOf(tab), noFam: !famOn };
    // Kingsley, 2026-12-08: the filter panel opens under its button (4px below, right-aligned), and List / Cards switch the view.
    var fOpen = st.overlay === 'filter', cards = st.view === 'cards' || st.view === '1';
    var filterBtn = '<button type="button" class="btn' + (fOpen ? ' is-open' : '') + '" aria-haspopup="dialog" aria-expanded="' + fOpen + '" data-act="' + (fOpen ? 'rs:roster:overlay:' : 'filter') + '">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (nFilters ? U.counter(nFilters) : '') + '</button>';
    // A segmented control switches the view (2 options); phones show it icon only, so the search keeps its width.
    var viewSw = U.segs([['List', 'list'], ['Cards', 'layout-grid']], cards ? 1 : 0, { icons: true, act: 'rs:roster:view', aria: 'Show members as', style: 'flex:none' }); // icon only, like Shared files' view switch, so the header row keeps its tabs
    var RO_TABS = [['Active', 'Actives'], ['Officers', 'Officers'], ['Potential New Member', 'PNMs'], ['Associate', 'Associates'], ['Half active', 'Half actives'], ['Leave of absence', 'Leave of absence'], ['Bad standing', 'Bad standing'], ['Alum', 'Alumni']];
    var tabRow = U.tabs(RO_TABS.map(function (t) { return { t: t[1], n: nOf(t[0]), cur: tab === t[0], act: 'rtab:' + t[0] }; }));
    var head = pageHead(ctx, 'Members').replace(/<\/div><\/div>$/, '</div>' + (linesOn ? U.btn('Family tree', { icon: 'network', size: 'lg', go: 'family-tree' }) : '') + '</div>') + '<div class="bleed">' + tabRow + '</div>' +
      '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search members', value: q, clear: !!q, live: !!ctx.demo, id: 'roster-q', aria: 'Search members', state: st.focus ? 'focus' : '' }) +
      '<span class="menu-anchor r ro-fanchor">' + filterBtn + (fOpen && ctx.size !== 'phone' ? filterPanel(ctx, fs) : '') + '</span>' + viewSw + '</div>' +
      (st.filtered ? '<div class="chips">' + roChip('PNM class', fCls, 'fCls') + roChip('Position', fPos, 'fPos') + roChip('Family', fFam, 'fFam') + '<a href="#" data-act="' + RO_CLEAR + '">Clear filters</a></div>' : '');
    var body;
    if (!people.length && !q && !nFilters) {
      // A type with nobody this term keeps its tab (Kingsley, 2026-12-09): one muted row.
      body = U.box({ body: U.emptyRow('No ' + (RO_TABS.filter(function (t) { return t[0] === tab; })[0] || [0, 'members'])[1].toLowerCase().replace(/^pnms$/, 'PNMs') + ' this term.') });
    } else if (!people.length && others.length) {
      body = '';
    } else if (!people.length) {
      body = U.box({ body: U.empty({ icon: 'search', title: q ? 'No members match “' + q + '”.' : 'Nothing matches these filters.', btn: U.btn(q ? 'Clear search' : 'Clear filters', { act: q ? 'clear-search' : RO_CLEAR, size: isD(ctx) ? 'md' : 'lg' }) }) });
    } else if (cards) {
      // Cards (Kingsley, 2026-12-08; DESIGN.md › Components › Member cards): a 96px photo, the name, pronouns, PNM class and position.
      var cardsH = shown.map(function (x) {
        return '<a href="#" class="ro-card" data-go="profile:' + x.id + '">' + U.av(x, 96) + '<span class="ro-cn">' + esc(U.name(x)) + '</span>' +
          (x.pronouns ? '<span class="ro-cm">' + esc(x.pronouns) + '</span>' : '') + '<span class="ro-cm">' + esc(x.cls) + ' PNM class</span>' +
          (x.pos ? '<span class="ro-cp">' + U.posLbl(x) + '</span>' : '') + '</a>';
      }).join('');
      // No Copy emails or Copy phones here (Kingsley, 2026-12-08: a directory); officers copy from the officer table.
      body = '<div class="ro-cards-h"><h2 class="t-section">' + (st.filtered || q ? people.length : nOf(tab)) + ' members</h2></div>' +
        '<div class="ro-cards">' + cardsH + '</div>' + (st.filtered || !longTab ? '' : isD(ctx) ? U.pager({ total: nOf(tab) }) : roMore);
    } else if (isD(ctx)) {
      // An empty phone or email (Edge cases: missing required fields) is an empty cell, "—" in fg-muted, with nothing to copy.
      var copyCell = function (v, cls) { return '<td' + cls + '>' + (v ? '<button type="button" class="ro-copy" title="Copy" data-act="toast:Copied."><span>' + esc(v) + '</span>' + I('copy', 16) + '</button>' : '<span class="muted">—</span>') + '</td>'; };
      var rowsH = shown.map(function (x) {
        return '<tr class="link" data-go="profile:' + x.id + '"><td><span class="who">' + U.av(x, 24) + '<span><span class="strong">' + esc(U.name(x)) + '</span> <span class="muted t-small">' + esc(x.pronouns) + '</span></span></span></td><td>' + (x.pos ? U.posLbl(x) : '<span class="muted">—</span>') + '</td><td class="nw">' + esc(x.cls) + '</td>' +
          copyCell(x.phone, ' class="nw"') + copyCell(x.email, '') + '</tr>';
      }).join('');
      body = U.box({ head: '<h2 class="t-section">' + (st.filtered || q ? people.length + (people.length === 1 ? ' member' : ' members') : nOf(tab) + ' members') + '</h2>',
        body: '<div style="position:relative"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>' + roSort('name', 'Name') + '</th><th>Position</th><th>' + roSort('cls', 'PNM class') + '</th><th>Phone</th><th>Email</th></tr></thead><tbody>' + rowsH + '</tbody></table></div>' + (st.panel ? '<span class="fade-edge"></span>' : '') + '</div>' }) +
        (longTab ? U.pager({ total: nOf(tab) }) : '');
    } else {
      // Phones and tablets: rows (no copy buttons: the directory doesn't copy contacts).
      body = U.box({ body: shown.map(memberRow).join('') }) + (st.filtered ? '' : roMore);
    }
    if (others.length) {
      var oth = others.slice(0, 10), moreO = others.length > 10 ? U.row({ title: '<span class="linkish">Show ' + (others.length - 10) + ' more</span>', act: 'toast:Showing everyone who matches.', link: true }) : '';
      var oHead = '<h2 class="t-section">In other tabs</h2>' + U.counter(others.length);
      body += (body ? '<div style="height:' + (isD(ctx) ? 24 : 16) + 'px"></div>' : '') + (cards
        ? '<div class="ro-cards-h">' + oHead + '</div><div class="ro-cards">' + oth.map(function (x) { return '<a href="#" class="ro-card" data-go="profile:' + x.id + '">' + U.av(x, 96) + '<span class="ro-cn">' + esc(U.name(x)) + '</span><span class="ro-cm">' + esc(stName(x)) + '</span><span class="ro-cm">' + esc(x.cls) + ' PNM class</span></a>'; }).join('') + '</div>'
        : isD(ctx)
          ? U.box({ head: oHead, body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Status</th><th>Position</th><th>PNM class</th><th>Phone</th><th>Email</th></tr></thead><tbody>' + oth.map(function (x) { return '<tr class="link" data-go="profile:' + x.id + '"><td><span class="who">' + U.av(x, 24) + '<span><span class="strong">' + esc(U.name(x)) + '</span> <span class="muted t-small">' + esc(x.pronouns) + '</span></span></span></td><td>' + esc(stName(x)) + '</td><td>' + (x.pos ? U.posLbl(x) : '<span class="muted">—</span>') + '</td><td class="nw">' + esc(x.cls) + '</td><td class="nw">' + esc(x.phone || '—') + '</td><td>' + esc(x.email || '—') + '</td></tr>'; }).join('') + '</tbody></table></div>' + moreO })
          : U.box({ head: oHead, body: oth.map(function (x) { return U.row({ lead: U.av(x, 40), title: esc(U.name(x)), meta: esc([stName(x), x.pronouns, x.cls].filter(Boolean).join(' · ')), go: 'profile:' + x.id, cls: 'row-link', right: U.posLbl(x) }); }).join('') + moreO }));
    }
    var overlay = fOpen && ctx.size === 'phone' ? filterPanel(ctx, fs) : ''; // tablet and desktop: the popover sits under the Filter button
    // Kingsley, 2026-12-08: no drawer and no full profile beside the list. On desktop a row (or card) picks the member and the
    // summary column shows just them: photo, name, pronouns and "View profile"; everything else is on their profile. Tablets and
    // phones open the profile itself.
    var sel = isD(ctx) && st.panel ? D.member(st.panel) : null;
    if (isD(ctx)) body = body.replace(/data-go="profile:([\w-]+)"/g, function (m, id) { return 'data-act="rs:roster:panel:' + id + '"' + (sel && id === sel.id ? ' data-dp-on="" aria-current="true"' : ''); });
    if (sel) {
      // Kingsley, 2026-12-09: the member's basics, minus family ("Members is about members, not about the chapter").
      var copyFact = function (icon, v, what) { return v ? U.fact(icon, '<button type="button" class="ro-copy" aria-label="Copy ' + esc(U.name(sel)) + '’s ' + what + '" data-act="toast:Copied."><span>' + esc(v).replace('@', '<wbr>@') + '</span>' + I('copy', 16) + '</button>') : ''; };
      var status = { Alum: 'Alumni', 'Potential New Member': 'Potential New Member' }[sel.type] || sel.type;
      var card = U.box({ cls: 'ro-pick', body: '<div class="ro-pick-b">' + U.av(sel, 96) + '<div class="ro-pick-n">' + esc(U.name(sel)) + '</div>' + (sel.pronouns ? '<div class="t-small muted">' + esc(sel.pronouns) + '</div>' : '') +
        '<div class="labels ro-pick-l">' + U.lbl('', status) + (sel.pos ? U.posLbl(sel) : '') + '</div></div>' +
        '<div class="ro-pick-f">' + U.fact('users', esc(sel.cls) + ' PNM class') + copyFact('phone', sel.phone, 'phone number') + copyFact('mail', sel.email, 'email') + '</div>' +
        '<div class="ro-pick-a">' + U.btn('View profile', { icon: 'user', full: true, go: 'profile:' + sel.id }) + '</div>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'rs:roster:panel:', cls: 'ro-pick-x' }) });
      body = summaryCols(ctx, body, [card], false, 'Chosen member');
    }
    return { nav: 'roster', body: head + body, overlay: overlay, toast: st.toast, width: isD(ctx) ? 'wide' : '' };
  };
  // The directory's filters (DESIGN.md › Members (phone) › A directory, not an audit): PNM class and Position are comboboxes with
  // search (long or growing lists), Family a select. No saved filters, progress, missing fields or bounces, for anyone.
  var RO_CLEAR = 'rsm:roster:fCls=|fPos=|fFam=|fl=|filtered=false';
  function roChip(k, v, key) { return v ? '<button type="button" class="chip" aria-label="Remove filter: ' + esc(k + ' ' + v) + '" data-act="rsm:roster:' + key + '=|filtered=false">' + esc(k) + ' <b>' + esc(v) + '</b>' + I('x', 16) + '</button>' : ''; }
  function roCombo(label, ph, key, list, cur, opts, select) {
    var open = list === key, chosen = cur || '';
    var clear = chosen && !select ? U.btn('', { v: 'icon', icon: 'x', aria: 'Clear ' + label, size: 'md', cls: 'clear', act: 'rsm:roster:' + key + '=|fl=|filtered=false' }) : '';
    var box = '<div class="inp rq-combo' + (select ? ' select' : '') + (open ? ' focus' : '') + '" role="' + (select ? 'button' : 'combobox') + '" aria-haspopup="listbox" aria-expanded="' + open + '" aria-label="' + esc(label) + '" data-act="rsm:roster:fl=' + (open ? '' : key) + '" tabindex="0">' +
      (select ? '' : I('search', 16)) + '<span class="v">' + (chosen ? '<span class="vt">' + esc(chosen) + '</span>' : '<span class="ph-text">' + esc(ph) + '</span>') + '</span>' + clear + I('chevron-down', 16) + '</div>';
    var items = open ? '<div class="rq-combo-list" role="listbox" aria-label="' + esc(label) + '">' + [[ph, '']].concat(opts.map(function (o) { return [o, o]; })).map(function (o) {
      var on = o[1] === chosen;
      return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + on + '" data-act="rsm:roster:' + key + '=' + o[1] + '|fl=|filtered=false"><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(o[0]) + '</span></a>';
    }).join('') + '</div>' : '';
    return U.field({ label: label, input: box + items });
  }
  function filterPanel(ctx, fs) {
    fs = fs || { list: '', tab: 'Active', n: 0 };
    var classes = [], positions = [];
    (window.TD ? TD.get('roster.people', D.members) : D.members).forEach(function (x) { if (classes.indexOf(x.cls) < 0) classes.push(x.cls); if (x.pos && positions.indexOf(x.pos) < 0) positions.push(x.pos); });
    var termN = function (c) { var p = String(c).split(' '); return +p[1] * 2 + (p[0] === 'Fall' ? 1 : 0); };
    classes.sort(function (a, b) { return termN(b) - termN(a); }); positions.sort();
    var inner = roCombo('PNM class', 'Any PNM class', 'fCls', fs.list, fs.cls, classes) + roCombo('Position', 'Any position', 'fPos', fs.list, fs.pos, positions) +
      (fs.noFam ? '' : roCombo('Family', 'Any family', 'fFam', fs.list, fs.fam, ['Phoenix', 'Redwood', 'Tidepool', 'No family'], true));
    var title = 'Filter ' + ({ Active: 'actives', Officers: 'officers', 'Potential New Member': 'PNMs', Alum: 'alumni', Associate: 'associates', 'Half active': 'half actives' }[fs.tab] || 'members');
    // Tablet and desktop: a 360px popover under the Filter button, 4px below it and right-aligned to it, inside the button's
    // menu-anchor (so it never drifts down the page); filters apply as they change.
    if (ctx.size !== 'phone') {
      return '<div class="popover menu open-in ro-fpop" role="dialog" aria-label="' + title + '">' + inner + '<div style="margin-top:16px"><a href="#" data-act="' + RO_CLEAR + '">Clear all</a></div></div>';
    }
    return sheet(ctx, { title: title, body: inner, foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: RO_CLEAR }) + U.btn('Show ' + fs.n + (fs.n === 1 ? ' member' : ' members'), { v: 'primary', size: 'lg', cls: 'grow', act: 'rs:roster:overlay:', attrs: { style: 'flex:1' } }), cls: 'tall' });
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
    return { nav: own ? 'home' : 'roster', back: own ? null : 'Members', body: body, toast: st.toast, overlay: overlay };
  };
  function accountMenu(ctx) {
    // DESIGN.md › Member settings › Getting there: the name and sign-in email (not a button), then Your profile and
    // Your settings (user-cog, never the chapter's settings icon), then Sign out. Phone and tablet: under the avatar,
    // right-aligned, 4px below the app bar. Desktop: above the sidebar's account button, left-aligned, 4px above it.
    var me = ME();
    ctx.acctOpen = true;
    var items = '<div class="menu-who"><div class="row-title" title="' + esc(U.name(me)) + '">' + esc(U.name(me)) + '</div><div class="row-meta">' + esc(me.email) + '</div></div><div class="menu-div"></div>' +
      '<a href="#" class="menu-item" role="menuitem" data-go="profile:' + D.me + '">' + I('user', 16) + 'Your profile</a><a href="#" class="menu-item" role="menuitem" data-go="settings">' + I('settings', 16) + 'Settings</a><div class="menu-div"></div><a href="#" class="menu-item" role="menuitem" data-go="signin">' + I('log-out', 16) + 'Sign out</a>';
    var pos = isD(ctx) ? (ctx.navMini ? 'left:8px' : 'left:16px') + ';bottom:60px' : 'top:60px;right:12px'; // desktop: the sidebar's padding (8px in the collapsed strip); 16px + the 40px button + 4px from the bottom
    return '<div class="backdrop clear" data-act="close-overlay"></div><div class="popover menu acct-menu open-in' + (isD(ctx) ? ' up' : '') + '" style="' + pos + '" role="menu" aria-label="Account">' + items + '</div>';
  }

  S.profileEdit = function (ctx, st) {
    st = st || {};
    var mm = ME();
    var photo = '<div style="display:flex;gap:16px;align-items:center">' + U.av(mm, 96) + '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start">' + U.btn(window.HQ_ME_PHOTO ? 'Change photo' : 'Add photo', { act: 'crop' }) + (window.HQ_ME_PHOTO ? U.btn('Remove photo', { v: 'danger-outline', act: 'ask:Remove your photo?~Your initials show in its place.~Remove photo~photo-clear' }) : '') + '</div></div>';
    var form = '<div class="field"><div class="f-label">Profile photo<span class="opt">Optional</span></div>' + photo + '</div>' +
      '<div class="form-section"><h2 class="t-section">Name</h2>' + U.field({ label: 'First name', inp: { value: mm.fullFirst } }) + U.field({ label: 'Middle name', opt: true, inp: {} }) + U.field({ label: 'Last name', inp: { value: mm.last } }) + U.field({ label: 'Preferred first name', opt: true, hint: 'Shown everywhere in APO App.', inp: { value: mm.first } }) +
      '<div class="field"><div class="f-label">Pronouns<span class="opt">Optional</span></div><div class="radios">' + U.radio(true, 'He/him') + U.radio(false, 'She/her') + U.radio(false, 'They/them') + U.radio(false, 'Something else') + '</div></div></div>' +
      '<div class="form-section"><h2 class="t-section">Contact</h2>' + U.field({ label: 'Phone', inp: { value: mm.phone } }) + U.field({ label: 'Email', inp: { value: mm.email } }) + '</div>';
    var buttons = isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + U.btn('Save changes', { v: 'primary', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', go: 'profile:' + D.me }) + '</div>' : '';
    var overlay = st.overlay === 'crop' ? cropModal(ctx) : '';
    return { nav: 'home', back: 'Profile', width: 'form', body: pageHead(ctx, 'Edit profile') + '<div class="form">' + form + buttons + '</div>', actionBar: U.btn('Save changes', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'profile:' + D.me }), overlay: overlay, toast: st.toast };
  };
  function cropModal(ctx) {
    if (window.CROP) {
      var cb = window.CROP.body(), pick = U.btn('Choose another photo', { v: 'invisible', act: 'crop-pick', cls: 'crop-pick' });
      return isD(ctx) ? dialog(ctx, { title: 'Crop your photo', body: cb, foot: pick + U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save photo', { v: 'primary', act: 'save-photo' }) })
        : sheet(ctx, { title: 'Crop your photo', body: cb, foot: U.btn('Save photo', { v: 'primary', size: 'lg', act: 'save-photo' }) + (ctx.size === 'phone' ? U.btn('Choose another photo', { size: 'lg', act: 'crop-pick' }) + U.btn('Cancel', { v: 'invisible', size: 'lg', act: 'close-overlay' }) : U.btn('Cancel', { size: 'lg', act: 'close-overlay' }) + U.btn('Choose another photo', { v: 'invisible', size: 'lg', act: 'crop-pick', cls: 'crop-pick' })), stack: true, cls: 'tall' });
    }
    var body = '<div class="stage" tabindex="0" aria-label="Photo. Drag to move it."><div class="photo">' + I('image', 32) + '<span class="t-small" style="margin-top:-40%">Placeholder photo</span></div><div class="dim"><div class="circ"></div></div></div>' +
      '<div class="slider">' + U.btn('', { v: 'icon', icon: 'zoom-out', aria: 'Zoom out', size: 'md' }) + '<div class="trk"><i style="width:40%"></i><span class="knob" style="left:40%" role="slider" aria-label="Zoom" aria-valuenow="40"></span></div>' + U.btn('', { v: 'icon', icon: 'zoom-in', aria: 'Zoom in', size: 'md' }) + '</div>' +
      '<p class="t-small muted" style="margin-top:12px">Drag to move the photo. The corners don’t show where HQ shows it as a circle.</p>';
    return isD(ctx) ? dialog(ctx, { title: 'Crop your photo', body: body, foot: U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save photo', { v: 'primary', act: 'save-photo' }) })
      : sheet(ctx, { title: 'Crop your photo', body: body, foot: U.btn('Save photo', { v: 'primary', size: 'lg', act: 'save-photo' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true, cls: 'tall' });
  }

  S.tasks = function (ctx, st) {
    return { nav: 'tasks', back: null, body: pageHead(ctx, 'Tasks') + U.box({ title: 'My tasks', counter: D.tasks.filter(function (t) { return !t.done; }).length, body: D.tasks.map(taskRow).join('') }) };
  };

  // Announcements and Manage announcements (Kingsley, 2026-12-09: "members don't post"): reading is one page for everyone; writing,
  // scheduling, pinning, editing and deleting are on Manage announcements (Officer group, with "Post announcements").
  // st.posted: just after Post announcement on the form, its post on top and the toast "Posted.". st.postedPrio: important ; st.postedAud: exec ;
  // st.postedBn: a banner tone ; st.postedPop ; st.q: Search announcements (text, who posted, who it's for: only what the member may read) ; st.empty
  // Manage only: st.tab posted | scheduled ; st.amenu (a row's "…" open: its key) ; st.overlay delete | delsched (st.del: its key) ;
  // st.gone (keys deleted) ; st.edited (a key just edited: "· Edited") ; st.pins (pinned keys, comma-separated)
  // Who a posted announcement reached, on its row: what was chosen first, then the account types a chosen one brings with it, up to
  // three names, then "and 3 more" (DESIGN.md › Announcements › Audience, on the row). others: groups and so on, by name.
  function postedTypes(list, others) {
    var ids = String(list == null ? 'act' : list).split(',').filter(Boolean), out = [], add = function (id) { if (out.indexOf(id) < 0) out.push(id); };
    var own = U.ATYPES.map(function (t) { return t[0]; }).filter(function (id) { return ids.indexOf(id) >= 0 && !U.atAbove(id).some(function (o) { return ids.indexOf(o) >= 0; }); });
    var more = []; own.forEach(function (id) { U.atInclude(id).forEach(function (t) { if (more.indexOf(t[0]) < 0) more.push(t[0]); }); });
    own.forEach(add);
    var names = out.map(function (id) { return U.atype(id)[2]; }).concat(others || [], more.map(function (id) { return U.atype(id)[2]; }));
    return names.length > 3 ? names.slice(0, 3).join(', ') + ' and ' + (names.length - 3) + ' more' : names.join(', ');
  }
  function annPage(ctx, st, manage) {
    st = st || {};
    var R = manage ? 'ann-manage' : 'announcements', d = isD(ctx);
    // In a frame, st.pins is for that frame alone; in the demo, pinning carries to Announcements and home.
    if (manage) ANN_PINS = st.pins != null ? String(st.pins).split(',').filter(Boolean) : ctx.demo ? ANN_PINS : ['springformalticketsar'];
    var mine = { key: 'mine', who: D.me, when: 'Just now', aud: st.postedAud === 'exec' ? 'Executive board' : st.postedAud === 'types' ? postedTypes(st.postedTypes) : st.postedAud === 'other' ? (st.postedEx === 'types' ? postedTypes('pnm', ['Executive Board']) : 'Service committee, Executive Board') : 'Everyone', exec: st.postedAud === 'exec', banner: st.postedBn || null, popup: st.postedPop ? 'Spring formal tickets' : null, important: st.postedPrio === 'important', text: 'Spring formal tickets are on sale until Fri, Mar 26. What I owe says how to pay for yours.', img: { h: 200, alt: 'Spring formal flyer with the date and ticket price' } };
    var gone = String(st.gone || '').split(',');
    var list = annAll(ctx, st.posted ? [mine] : null).filter(function (a) { return gone.indexOf(annKey(a)) < 0; });
    var tab = manage && st.tab === 'scheduled' ? 'scheduled' : 'posted';
    var q = String(st.q || '').trim().toLowerCase();
    if (q) list = list.filter(function (a) { return (a.text + ' ' + U.name(D.member(a.who)) + ' ' + a.aud).toLowerCase().indexOf(q) >= 0; });
    var sched = (D.annScheduled || []).filter(function (a) { return !st.schedPosted && gone.indexOf(annKey(a)) < 0; });
    var tabs = manage ? U.tabs([{ t: 'Posted', cur: tab === 'posted', act: 'rsm:ann-manage:tab=posted|amenu=' }, { t: 'Scheduled', n: sched.length, cur: tab === 'scheduled', act: 'rsm:ann-manage:tab=scheduled|amenu=' }]) : '';
    var search = '<div class="searchrow">' + U.input({ live: true, id: manage ? 'annm-q' : 'ann-q', icon: 'search', ph: 'Search announcements', aria: 'Search announcements', value: st.q || '', clear: !!st.q, clearAct: 'rsm:' + R + ':q=' }) + '</div>';
    // A row's "…" (Manage announcements): Edit…, Pin to top or Unpin, Delete… ; a scheduled row's holds only Delete…
    var menuItems = function (a, sch) {
      var k = annKey(a), pinned = ANN_PINS.indexOf(k) >= 0, full = !pinned && ANN_PINS.length >= 3;
      var del = '<a href="#" class="menu-item danger" role="menuitem" data-act="rsm:ann-manage:amenu=|overlay=' + (sch ? 'delsched' : 'delete') + '|del=' + k + '">' + I('trash-2', 16) + 'Delete…</a>';
      if (sch) return del;
      var pinAct = 'rsm:ann-manage:amenu=|pins=' + (pinned ? ANN_PINS.filter(function (x) { return x !== k; }) : ANN_PINS.concat([k])).join(',') + '|toast=' + (pinned ? 'Unpinned.' : 'Pinned.');
      return '<a href="#" class="menu-item" role="menuitem" data-act="rsm:announcement-form:overlay=|edit=' + k + '">' + I('pencil', 16) + 'Edit…</a>' +
        (full ? '<div class="menu-item mb-dis" role="menuitem" aria-disabled="true">' + I('pin', 16) + '<span><span class="mb-dis-t">Pin to top</span><span class="row-meta">Up to 3 can be pinned. Unpin one first.</span></span></div>'
          : '<a href="#" class="menu-item" role="menuitem" data-act="' + pinAct + '">' + I('pin', 16) + (pinned ? 'Unpin' : 'Pin to top') + '</a>') +
        '<div class="menu-div"></div>' + del;
    };
    var more = function (a, sch) {
      if (!manage) return '';
      var k = annKey(a), open = st.amenu === k, nm2 = U.name(D.member(a.who));
      var b = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + nm2 + '’s announcement', size: d ? 'md' : 'lg', act: 'rsm:ann-manage:amenu=' + (open ? '' : k) });
      return open ? '<span class="menu-anchor">' + b + '<div class="popover menu open-in cm-r ann-menu" role="menu">' + menuItems(a, sch) + '</div></span>' : b;
    };
    var rows;
    if (tab === 'scheduled') rows = sched.length ? sched.map(function (a) { return annRow(a, { more: more(a, true), live: manage }).replace(/<\/div><\/div>$/, '<div class="btn-row ann-sbtns">' + U.btn('Edit', { size: 'sm', act: 'rsm:announcement-form:overlay=|edit=' + annKey(a) }) + U.btn('Post now', { size: 'sm', act: 'rsm:ann-manage:schedPosted=true|tab=posted|toast=Posted.' }) + '</div></div></div>'); }).join('') : U.emptyRow('Nothing scheduled.');
    else rows = st.empty ? U.empty({ icon: 'megaphone', title: manage ? 'No announcements yet.' : 'No announcements.' })
      : !list.length ? U.empty({ icon: 'search', title: 'No announcements match “' + String(st.q) + '”.', btn: U.btn('Clear search', { size: d ? 'md' : 'lg', act: 'rsm:' + R + ':q=' }) })
      : list.map(function (a) { var k = annKey(a); return annRow(st.edited === k ? Object.assign({}, a, { when: a.when + ' · Edited' }) : a, { more: more(a), live: manage }); }).join('');
    // Manage's header: a green New announcement on the title line; on phones a green large button at full width under the title.
    var NEW = 'rsm:announcement-form:overlay=|edit=';
    var header = manage ? (ctx.size === 'phone' ? pageHead(ctx, 'Manage announcements') + U.btn('New announcement', { v: 'primary', size: 'lg', full: true, icon: 'plus', act: NEW, attrs: { style: 'margin:-4px 0 16px' } }) : pageHead(ctx, 'Manage announcements', { action: { text: 'New announcement', icon: 'plus', act: NEW } })) : pageHead(ctx, 'Announcements');
    var body = header + tabs + (!st.empty ? search : '') + U.box({ cls: st.amenu ? 'cm-open' : '', body: rows });
    // Tablets get the desktop's dialog (as wide as the area right of the rail allows), never a full-screen sheet over the rail.
    var overlay = st.overlay === 'image' ? (ctx.size !== 'phone' ? dialog(ctx, { title: 'Spring formal flyer', cls: 'image', body: '<div class="ann-img" style="height:' + (d ? 420 : 360) + 'px;margin:0">' + I('image', 32) + '<span class="t-small">Placeholder image</span></div>' }) : '<div class="backdrop"></div><div class="sheet full open-in" role="dialog" aria-label="Image"><div class="dlg-h"><h2 class="t-section">Spring formal flyer</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'close-overlay' }) + '</div><div class="dlg-b" style="display:grid;place-items:center"><div class="ann-img" style="height:480px;width:100%;margin:0">' + I('image', 32) + '<span class="t-small">Placeholder image</span></div></div></div>') : '';
    if (manage && (st.overlay === 'delete' || st.overlay === 'delsched')) {
      var sch2 = st.overlay === 'delsched', dk = st.del || '';
      var fb = function (sz) { return U.btn('Delete announcement', { v: 'danger', size: sz, act: 'rsm:ann-manage:overlay=|del=|gone=' + (st.gone ? st.gone + ',' : '') + dk + '|toast=Deleted.' }); };
      var cb = function (sz) { return U.btn('Cancel', { size: sz, act: 'rsm:ann-manage:overlay=|del=' }); };
      overlay = modal(ctx, { title: sch2 ? 'Delete this scheduled announcement?' : 'Delete this announcement?', body: '<p>' + (sch2 ? 'It won’t post, and nobody is notified.' : 'Members won’t see it anymore, and its banner and pop-up stop showing. Nobody is notified.') + '</p>', foot: d ? cb('md') + fb('md') : fb('lg') + cb('lg'), stack: true });
    }
    return { nav: R, body: body, overlay: overlay, toast: st.toast || (st.posted && !ctx.demo ? U.toast('Posted.') : null) }; // the demo shows its own toast, which goes
  }
  S.announcements = function (ctx, st) { return annPage(ctx, st, false); };
  S['ann-manage'] = function (ctx, st) { return annPage(ctx, st, true); };
  /* 2026-12-08: audience and link previews (DESIGN.md › Announcements › The form; Components › Link preview card).
     Audience: st.aud all (to start) | types | other; st.types the ticked account types, comma-separated (Actives to start);
     st.audOpen the select's list. Text: a textarea whose links pasted alone get cards under it (ui.js does the pasting and keeps
     the demo's text in window.HQ_ANN). st.lp draws a state: loading | drive | min (a private Drive file) | x | web | video |
     none (no preview) | removed (Backspace straight after) | four (three cards and a fourth plain link). */
  // The account types and what builds on what are U.ATYPES (ui.js): ticking a type includes the types that build on it.
  var ANN_NOTE = 'To leave a type out, choose groups or members under Something else…';
  function typeChecks(R, ticked) {
    return '<div class="ann-types" id="ann-types" role="group" aria-label="Account types">' + U.ATYPES.map(function (t) {
      var on = ticked.indexOf(t[0]) >= 0, next = on ? ticked.filter(function (k) { return k !== t[0]; }) : ticked.concat([t[0]]);
      var up = U.atAbove(t[0]).filter(function (k) { return ticked.indexOf(k) >= 0; }), inc = U.atInclude(t[0]);
      if (up.length) return U.check(true, t[2], 'Included with ' + U.atNames(up.map(U.atype), 9), '', { locked: R + '-inc-' + t[0] });
      return U.check(on, t[2], U.atMembers(U.atCount(t[0])) + (inc.length ? ', includes ' + U.atNames(inc, 3) : ''), 'rs:' + R + ':types:' + next.join(','));
    }).join('') + '</div>';
  }
  function typeCover(ticked) {
    return ticked.length ? '<div class="t-small muted ann-cover">Covers ' + U.atCovers(ticked) + ' members' + (ticked.some(function (k) { return U.atInclude(k).length; }) ? '. ' + ANN_NOTE : '') + '</div>'
      : '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose at least one account type.</span></div>';
  }
  window.TYPE_CHECKS = { checks: typeChecks, cover: typeCover };
  function annAudience(ctx, st) {
    var R = 'announcement-form', aud = st.aud || 'all', after = '';
    var ticked = st.types != null ? String(st.types).split(',').filter(Boolean) : ['act'];
    if (aud === 'types') after = typeChecks(R, ticked) + typeCover(ticked);
    if (aud === 'other' && st.ex === 'types') after = '<div class="ann-other">' + U.input({ icon: 'search', ph: 'Search people, groups and positions' }) +
      '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'users' }), name: 'PNMs', meta: 'Account type · ' + U.atMembers(U.atCount('pnm')), meta2: 'Includes ' + U.atNames(U.atInclude('pnm'), 3) }) +
      U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'users' }), name: 'Actives', meta: 'Account type · ' + U.atMembers(U.atCount('act')), meta2: 'Included with PNMs' }) + U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'users' }), name: 'Executive Board', meta: 'Group · 9 members' }) +
      '</div><div class="t-small muted ann-cover">Covers ' + U.atCovers(['pnm']) + ' members. To leave a type out, choose groups or members instead.</div></div>';
    else if (aud === 'other') after = '<div class="ann-other">' + U.input({ icon: 'search', ph: 'Search people, groups and positions' }) +
      '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: 'Service committee', meta: 'Group · 6 members' }) + U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: 'Executive Board', meta: 'Group · 9 members' }) +
      '</div><div class="t-small muted ann-cover">Covers 13 members</div></div>';
    return U.descSelect({ label: 'Audience', id: 'ann-aud', options: [['all', 'Everyone', 'Covers all 615 members.'], ['exec', 'Executive board', 'Only this term’s executive board and the admins see it. Covers 11 members.'], ['types', 'Some account types', 'Choose which account types. Types that build on them are included.'], ['other', 'Something else…', 'Groups, positions or single members.']],
      cur: aud, open: !!st.audOpen, act: 'rs:' + R + ':audOpen:' + !st.audOpen, pick: 'rsm:' + R + ':audOpen=false|aud=', w: isD(ctx) ? 320 : 0, after: after });
  }
  var ANN_TEXT = 'Spring formal tickets are on sale until Fri, Mar 26. What I owe says how to pay for yours.';
  var ANN_LP = { drive: 'https://drive.google.com/file/d/1aB2/view', min: 'https://drive.google.com/file/d/private-9xQ/view', x: 'https://x.com/sdsuvolunteer/status/1897', web: 'https://missionbayconservancy.org/volunteer', video: 'https://www.youtube.com/watch?v=food-bank-101', none: 'https://example.org/spring-formal' };
  function annLinks(ctx, st) {
    if (st.txt != null) return { text: st.txt, cards: [], limit: false }; // editing: the announcement's own text
    if (!st.lp) return ctx.demo ? (window.HQ_ANN || (window.HQ_ANN = { text: ANN_TEXT, cards: [], limit: false })) : { text: ANN_TEXT, cards: [], limit: false };
    var urls = st.lp === 'four' ? [ANN_LP.drive, ANN_LP.web, ANN_LP.x, 'https://docs.google.com/spreadsheets/d/carpools'] : [ANN_LP[st.lp] || ANN_LP.drive];
    var A = { text: ANN_TEXT + '\n' + urls.join('\n'), cards: [], limit: st.lp === 'four' };
    urls.slice(0, 3).forEach(function (u, i) { if (st.lp !== 'removed' && U.linkMeta(u)) A.cards.push({ id: 'f' + i, url: u, text: u, loading: st.lp === 'loading' }); });
    return A;
  }
  function annText(ctx, st) {
    // st.errs (every error at once): the text left empty (Forms, 2026-12-08: "Write the announcement before posting it.").
    if (st.errs) return '<div class="field has-err"><div class="f-label"><span>Text</span></div><textarea class="ta lp-ta error" id="ann-text" data-lp-ta aria-label="Text" aria-invalid="true" rows="3"></textarea>' +
      '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Write the announcement before posting it.</span></div></div>';
    var A = annLinks(ctx, st);
    return '<div class="field"><div class="f-label"><span>Text</span></div><textarea class="ta lp-ta" id="ann-text" data-lp-ta aria-label="Text" rows="' + Math.min(12, Math.max(3, A.text.split('\n').reduce(function (n, l) { return n + Math.max(1, Math.ceil(l.length / (isD(ctx) ? 96 : ctx.size === 'tablet' ? 76 : 44))); }, 0))) + '">' + esc(A.text) + '</textarea>' +
      '<div class="lp-list">' + U.annCards(A, true) + '</div>' + (A.limit ? '<div class="lp-note">Only the first 3 links get a preview.</div>' : '') + '</div>';
  }
  // Editing fills the form in from the announcement (st.edit: its key). st.isSched: one that hasn't posted yet, which keeps its time.
  function annFill(st) {
    var a = !st.edit ? null : annAll({}, null, true).concat(D.annScheduled || []).filter(function (x) { return annKey(x) === st.edit; })[0];
    if (!a) return st;
    var sch = /^Posts /.test(a.when), at = sch ? a.when.slice(6).split(', ') : [], tone = toneOf(a), from = sch ? at.slice(0, 2).join(', ') : a.when.split(', ').length > 2 ? a.when.split(', ').slice(0, 2).join(', ') : 'Today', ft = sch ? at[2] : a.when.split(', ')[2] || '2:15 PM';
    var f = { txt: a.text, noFile: !a.img, imgAlt: a.img && a.img.alt, prio: a.important ? 'important' : 'standard', aud: a.aud === 'Everyone' ? 'all' : a.exec ? 'exec' : 'types', types: /^PNMs/.test(a.aud) ? 'pnm' : 'act',
      bn: tone ? 'true' : '', bnTone: tone || 'warning', bnFromD: from, bnFromT: ft, bnUntilD: sch ? 'Tue, Mar 23' : 'Thu, Mar 18', pop: a.popup ? 'true' : '', popTitle: a.popup || undefined, popFromD: from, popFromT: ft, isSched: sch, by: a.who };
    if (sch) { f.sched = true; f.schedD = from; f.schedT = ft; }
    for (var k in st) if (st[k] !== undefined) f[k] = st[k];
    return f;
  }
  S.announcementForm = function (ctx, st) {
    st = annFill(st || {});
    var upload = isD(ctx)
      ? '<div class="drop' + (st.over ? ' over' : '') + '">' + I('upload', 24) + (st.over ? '<div class="lead">Drop to upload</div>' : '<div class="lead">Drag an image here or <a href="#" data-act="rs:announcement-form:noFile:">choose one</a></div><div class="t-small">One image, PNG or JPG. It shows under the text.</div>') + '</div>'
      : U.btn('Choose file', { icon: 'upload', full: true, size: 'lg', act: 'rs:announcement-form:noFile:' });
    var files = U.box({ cls: '', body: U.fileRow({ name: 'Spring formal flyer.png', meta: 'PNG · 820 KB', icon: 'image', one: true, saved: true }) });
    var form = annText(ctx, st) +
      '<div class="field"><div class="f-label">Image<span class="opt">Optional</span></div>' + (isD(ctx) || !st.noFile ? '' : '<div class="f-hint">One image, PNG or JPG. It shows under the text.</div>') + (st.noFile ? upload : files) + '</div>' +
      (st.noFile ? '' : U.field({ label: 'Image description', hint: 'For members who use a screen reader.', inp: { value: st.imgAlt || 'Spring formal flyer with the date and ticket price' } })) +
      annAudience(ctx, st) +
      // Priority: a select with the chosen one's description under it (Components › Fields › Which control to use, Kingsley 2026-12-08).
      U.descSelect({ label: 'Priority', id: 'ann-prio', options: ANN_PRIO, cur: st.prio || 'standard', open: !!st.prioOpen, act: 'rs:announcement-form:prioOpen:' + !st.prioOpen, pick: 'rsm:announcement-form:prioOpen=false|prio=', w: isD(ctx) ? 320 : 0 }) +
      // The optional Banner and Pop-up sections, each with its live preview (blog.js › annExtras, Kingsley 2026-12-08).
      (window.ANN_X ? window.ANN_X.sections(ctx, st) : '');
    // Post: a green split button, "Post" with Post now or Schedule… (blog.js › annExtras).
    var px = window.ANN_X ? window.ANN_X.post(ctx, st) : { desk: '', bar: '', overlay: '' }, LEAVE = 'rsm:announcement-form:overlay=leave';
    // Editing a posted one (Manage announcements' Edit…): "Edit announcement", a plain green "Save changes", back to Manage announcements.
    var ed = st.edit || '', SAVE = 'rsm:ann-manage:edited=' + ed + '|toast=Saved. Nobody is notified again.';
    if (ed && !st.isSched) px = { desk: U.btn('Save changes', { v: 'primary', act: SAVE }), bar: U.btn('Save changes', { v: 'primary', size: 'bar', cls: 'grow', act: SAVE }), overlay: '' };
    var buttons = isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + px.desk + U.btn('Cancel', { v: 'invisible', act: LEAVE }) + '</div>' : '';
    // st.errs: Post with every problem at once (Forms: two or more errors get a danger flash at the top listing each, linked to its field).
    var probs = !st.errs ? [] : [['#ann-text', 'Write the announcement before posting it.'], st.aud === 'types' && !String(st.types == null ? 'act' : st.types).split(',').filter(Boolean).length ? ['#ann-types', 'Choose at least one account type.'] : null,
      st.bn && st.bnText == null ? ['#ax-bntext', 'Keep the banner text to 120 characters or fewer.'] : null, st.bn ? ['#ax-bnuntil', 'Choose when the banner ends.'] : null,
      st.pop && !st.popTitle ? ['#ax-poptitle', 'Give the pop-up a title.'] : null].filter(Boolean);
    var errFlash = probs.length > 1 ? U.flash('danger', 'Fix ' + probs.length + ' problems before posting.', probs.map(function (x) { return '<a href="' + x[0] + '" class="ul">' + esc(x[1]) + '</a>'; }).join('<br>')) + '<div style="height:16px"></div>' : '';
    // Nobody hears about an edit, so the form says it before the change is made, not in the toast after it.
    var edFlash = ed && !st.isSched ? U.flash('info', 'Nobody is notified when you save.', 'For a change members have to see, post a new announcement.') + '<div style="height:16px"></div>' : '';
    if (st.overlay === 'leave') { // Form page › Leaving with changes
      var lv = function (sz) { return U.btn('Leave', { v: 'danger', size: sz, act: 'rsm:ann-manage:tab=posted' }); }, kp = function (sz) { return U.btn('Keep editing', { size: sz, act: 'rsm:announcement-form:overlay=' }); };
      px.overlay = modal(ctx, { title: 'Leave without saving?', body: '<p>Your changes won’t be saved.</p>', foot: isD(ctx) ? kp('md') + lv('md') : lv('lg') + kp('lg'), stack: true });
    }
    return { nav: 'ann-manage', back: 'Manage announcements', width: 'form', body: pageHead(ctx, ed ? 'Edit announcement' : 'New announcement') + errFlash + edFlash + '<div class="form">' + form + buttons + '</div>', overlay: px.overlay,
      form: true, actionBar: px.bar + (ctx.size === 'phone' ? '' : U.btn('Cancel', { v: 'invisible', size: 'bar', act: LEAVE })) }; // phones: the app bar's back leaves
  };
  // Priority: two levels (Kingsley, 2026-12-08), each described under the select. Banners and pop-ups are the form's optional sections.
  var ANN_PRIO = [['standard', 'Standard', 'Shows in Announcements and on home, and members are notified as they chose.'], ['important', 'Important', 'Marked Important in Announcements and in members’ notifications.']];

  /* ---------------- Notifications (DESIGN.md › Bell and notifications) ----------------
     The bell opens this page; there's no bell menu. The badge counts what's new since the last visit (opening the page
     clears it); each notification stays unread until it's opened, marked read from its "…" menu, or "Mark all as read".
     st: { tab: 'unread'|'all' (default: Unread while anything is unread), read: { id: true|false }, done: { id: 'accepted'|'declined'|'done' },
           menu: id (its "…" menu open), snap: [ids] (what the Unread tab listed when it was opened, so a row read there stays until the tab is opened again),
           twoSpots (a second held spot: only the newest Accept spot is green), empty } */
  var NT_DAYS = ['Today', 'Yesterday', 'Earlier this week', 'Older'];
  var NT_DONE = { accepted: 'You accepted the spot.', declined: 'You declined the spot.', done: 'Marked as done.' };
  var NT_SPOT2 = { id: 'n-spot2', icon: 'clock', html: 'A spot opened for you at <b>Food bank sorting shift</b>. Accept it by 5:15 PM Mon, Mar 15.', when: '2h ago', unread: true, go: 'event:e2', action: 'spot', event: 'e2' };
  // st.newKinds: the kinds added 2026-12-17 (event reminders, a close to approve, Sign-up confirmed when moved in or added), each at its time.
  var NT_REMIND = { id: 'n-remind', icon: 'bell', html: '<b>Library book sale setup</b> is tomorrow at 3:00 PM, at Love Library.', when: '1h ago', day: 'Today', unread: true, go: 'event:e7' }; // 24 hours before Tue, Mar 16
  var NT_REMIND2 = { id: 'n-remind2', icon: 'bell', html: '<b>Food drive at Vons</b> starts at 10:00 AM, in 2 hours, at Vons, College Ave.', when: 'Sun, Mar 14', day: 'Yesterday', unread: false, go: 'event:p4' };
  var NT_NEW = [
    { id: 'n-approve', icon: 'check-check', html: '<b>Priya Raman</b> closed <b>Blood drive volunteers</b>. It’s waiting for your approval.', when: '10m ago', unread: true, go: 'close:p1' },
    { id: 'n-movedin', icon: 'circle-check', html: 'A spot opened at <b>Leadership workshop</b> on Wed, Mar 24, so you’re signed up.', when: '15m ago', unread: true, go: 'event:e5' },
    { id: 'n-added', icon: 'circle-check', html: '<b>Diego Flores</b> signed you up for <b>Chapter meeting</b> on Sun, Mar 21.', when: '18m ago', unread: true, go: 'event:e4' }];
  function ntDay(n) {
    if (n.day) return n.day;
    if (/ago$/.test(n.when) || n.when === 'Just now') return 'Today';
    if (n.when === 'Yesterday') return 'Yesterday';
    if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/.test(n.when)) return 'Earlier this week';
    return 'Older';
  }
  // The notifications with this page's state applied, newest first. Lists other files swap in (comms.js) have no ids, so they get one.
  function ntList(st) {
    st = st || {};
    var src = D.notifications.slice();
    if (st.twoSpots) src.splice(3, 0, NT_SPOT2);
    if (st.newKinds) {
      src = NT_NEW.concat(src);
      var at = function (id) { return src.map(function (x) { return x.id; }).indexOf(id) + 1; };
      src.splice(at('n-spot'), 0, NT_REMIND); src.splice(at('n-signed'), 0, NT_REMIND2);
    }
    if (st.arrived && window.TD) src = TD.get('notifications.incoming', []).slice(0, +st.arrived).concat(src); // arrived while scrolled (test data)
    return src.map(function (n, i) {
      var x = {}; for (var k in n) x[k] = n[k];
      x.id = n.id || 'n' + i;
      if (st.read && st.read[x.id] != null) x.unread = !st.read[x.id];
      if (st.done && st.done[x.id]) { x.done = st.done[x.id]; x.unread = false; }
      return x;
    });
  }
  function ntRow(n, o) {
    o = o || {};
    var btns = '';
    var bs = o.touch ? 'md' : 'sm'; // Medium (32px) on phones and tablets: a decision with a deadline isn't a dense desktop row
    if (!n.done && n.action === 'spot') btns = U.btn('Accept spot', { v: o.green ? 'primary' : null, size: bs, act: 'nt-accept:' + n.id }) + U.btn('Decline', { size: bs, act: 'nt-decline:' + n.id });
    if (!n.done && n.action === 'task') btns = U.btn('Mark as done', { size: bs, act: 'nt-done:' + n.id });
    var text = '<span class="sr-only">' + (n.unread ? 'Unread. ' : '') + '</span><span class="nt-text">' + n.html + '</span><span class="row-meta">' + esc(n.when) + '</span>';
    var main = n.nolink ? '<div class="nt-link">' + text + '</div>' : '<a href="#" class="nt-link" data-act="nt-open:' + n.id + '">' + text + '</a>';
    // Opening the page marks everything read (Kingsley, 2026-12-08), so the menu has nothing to mark.
    var menu = o.menu ? '<div class="popover menu nt-menu open-in' + (o.menuUp ? ' up' : '') + '" role="menu" aria-label="More for this notification">' +
      '<a href="#" class="menu-item" role="menuitem" data-act="nt-off:' + n.id + '">Turn off notifications like this</a></div>' : '';
    // An announcement's priority styles its row: Urgent (danger), Important (attention), Standard (nothing).
    // A banner's tone colors the icon; the labels are only "Important" and "Exec board" ("Banner" and "Pop-up" are for Manage announcements,
    // Kingsley 2026-12-09).
    var tone = n.tone || (n.prio === 'urgent' ? 'urgent' : null);
    var prio = n.prio === 'important' ? ['attention', 'Important'] : null, styled = tone || prio;
    if (tone) n = Object.assign({}, n, { prio: tone === 'warning' ? 'important' : tone === 'notice' ? 'notice' : 'urgent' }); // the icon's color class
    if (prio || n.exec) main = main.replace('<span class="row-meta">' + esc(n.when) + '</span>', '<span class="row-meta nt-prio">' + (prio ? U.lbl(prio[0], prio[1]) : '') + (n.exec ? U.lbl('', 'Exec board') : '') + '<span>' + esc(n.when) + '</span></span>');
    return '<div class="nt-row' + (n.unread ? ' unread' : '') + (styled ? ' prio-' + n.prio : '') + (n.nolink ? '' : ' is-link') + (o.menu ? ' menu-open' : '') + '"><span class="nt-dot" aria-hidden="true"></span>' + I(n.icon, 16) +
      '<div class="nt-main">' + main + (btns ? '<div class="nt-acts">' + btns + '</div>' : '') + (n.done ? '<div class="nt-did">' + esc(NT_DONE[n.done]) + '</div>' : '') + '</div>' +
      '<span class="menu-anchor nt-more">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for this notification', size: 'md', act: 'nt-menu:' + n.id }) + menu + '</span></div>';
  }
  S.notifications = function (ctx, st) {
    st = st || {};
    ctx.unread = 0; // opening the page clears the bell's badge
    var d = ctx.size !== 'phone';
    // Opening the page marks what it shows as read (Kingsley, 2026-12-08): no tabs and no "Mark all as read". What was new
    // when the page opened (st.snap; without one, what's unread) keeps the new styling until the member leaves the page.
    var list = (st.empty ? [] : ntList(st)).map(function (n) { if (st.snap) n.unread = st.snap.indexOf(n.id) >= 0 && !n.done; return n; });
    // Filtering (Kingsley, 2026-12-08): Kind, Only and From/To. It never changes what's marked read; it resets on the next visit.
    var fk = st.fk ? String(st.fk).split(',').filter(Boolean) : [], nf = fk.length + (st.fneeds ? 1 : 0) + (st.fimp ? 1 : 0) + (st.ffrom ? 1 : 0);
    var match = function (n) { return (!fk.length || fk.indexOf(ntKind(n)) >= 0) && (!st.fneeds || n.action) && (!st.fimp || n.prio || n.tone || n.popup) && (!st.ffrom || n.day !== 'Older'); };
    var shown = list.filter(match);
    // A long list (test data): a page at a time, skeleton rows under it until everything is loaded (demo.js loads more on scrolling).
    var per = window.TD && ctx.demo ? TD.get('notifications.page', 0) : 0;
    if (per && !st.end) { var upTo = per * (+st.pages || 1) + (+st.arrived || 0); if (shown.length > upTo) { shown = shown.slice(0, upTo); st = Object.assign({}, st, { more: true }); } else st = Object.assign({}, st, { end: true }); }
    // Only the newest held spot's "Accept spot" is green: it's the page's one green button.
    var green = (list.filter(function (n) { return n.action === 'spot' && !n.done; })[0] || {}).id;
    var fBtn = '<button type="button" class="btn lg' + (d ? '' : ' icon-txt') + '" aria-expanded="' + (st.fopen === 'true' || st.fopen === true) + '" data-act="rsm:notifications:fopen=' + (st.fopen ? '' : 'true') + '">' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (nf ? U.counter(nf) : '') + '</button>';
    var fPanel = st.fopen ? ntFilter(ctx, st, list, fk, shown.length) : '';
    var head = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Notifications</h1></div><div class="btn-row nt-head">' +
      (d && fPanel ? '<span class="menu-anchor nt-fanchor">' + fBtn + fPanel + '</span>' : fBtn) +
      (d ? U.btn('Notification settings', { icon: 'settings', size: 'lg', go: 'set-notifications' })
        : U.btn('', { v: 'icon', icon: 'settings', aria: 'Notification settings', size: 'lg', go: 'set-notifications' })) + '</div></div>';
    var CLR = 'rsm:notifications:fk=|fneeds=|fimp=|ffrom=';
    var chip = function (label, val, act) { return '<button type="button" class="chip" aria-label="Remove filter: ' + label + ' ' + val + '" data-act="' + act + '">' + label + ' <b>' + val + '</b>' + I('x', 16) + '</button>'; };
    var chips = nf ? '<div class="chips nt-chips">' + fk.map(function (k) { return chip('Kind', NT_KINDS.filter(function (x) { return x[0] === k; })[0][1], 'rsm:notifications:fk=' + fk.filter(function (y) { return y !== k; }).join(',')); }).join('') +
      (st.fneeds ? chip('Only', 'Needs something from me', 'rsm:notifications:fneeds=') : '') + (st.fimp ? chip('Only', 'Important, banners and pop-ups', 'rsm:notifications:fimp=') : '') + (st.ffrom ? chip('Dates', 'Mar 13 to Mar 15', 'rsm:notifications:ffrom=') : '') +
      '<a href="#" data-act="' + CLR + '">Clear filters</a></div>' : '';
    var tabs = ''; // no chips row (Kingsley, 2026-12-08: "keep the notifications page clean"): the button's counter and the panel's Clear all
    var body;
    if (!shown.length && nf && list.length) {
      body = U.box({ body: U.empty({ icon: 'search', title: 'No notifications match these filters.', btn: U.btn('Clear filters', { size: isD(ctx) ? 'md' : 'lg', act: CLR }) }) });
    } else if (!shown.length) {
      body = U.box({ body: U.empty({ icon: 'bell', title: 'No notifications yet', text: 'HQ tells you here when an event, task or payment needs you.' }) });
    } else {
      var rows = '', last = null;
      shown.forEach(function (n, i) {
        var day = ntDay(n);
        if (day !== last) { rows += '<div class="nt-day">' + day + '</div>'; last = day; }
        rows += ntRow(n, { green: n.id === green, menu: st.menu === n.id, menuUp: i >= shown.length - 2 && i > 1, touch: !isD(ctx) });
      });
      // One endless list (Kingsley, 2026-12-08): older ones load as the member nears the bottom (skeleton rows while they come),
      // newest far above are let go and come back on scrolling up; at the very end, one muted row.
      var tail = st.end ? '<div class="nt-end">That’s everything from the last 12 months.</div>' : st.more ? '<div class="nt-more" aria-hidden="true">' + U.skelRows(3) + '</div>' : '';
      body = U.box({ cls: 'nt-box', body: rows + tail, attrs: st.more ? { 'aria-busy': 'true' } : null });
      // A new one while scrolled down: the pill under the header counts it and jumps to the top.
      if (st.incoming) body = '<div class="nt-pillwrap"><button type="button" class="nt-pill" data-act="nt-top">' + I('arrow-up', 16) + st.incoming + (st.incoming === 1 ? ' new notification' : ' new notifications') + '</button></div>' + body;
    }
    // Details panel (tablet and desktop): a notification about an event or a task opens it in the panel.
    var pl = shown.filter(function (n) { return /^(event:|task)/.test(n.go || ''); }), np = null;
    if (d) pl.forEach(function (n) { body = body.replace('data-act="nt-open:' + n.id + '"', 'data-act="panel:notifications:' + n.id + '"' + (n.id === st.panel ? ' data-dp-on=""' : '')); if (n.id === st.panel) np = n; });
    var ntOv = np ? pagePanel(ctx, np.go === 'task' ? 'task' : np.go, { title: U.plain(np.html), list: pl.map(function (n) { return n.id; }), key: np.id, at: 'notifications' }) : '';
    // A top-level page: no back link or breadcrumb (Layout › Page patterns › Breadcrumbs and back links).
    var fSheet = !d && st.fopen ? fPanel : ''; // phones: the filter is a sheet
    return { nav: 'notifications', back: null, body: head + tabs + body, toast: st.toast, overlay: ntOv || fSheet || undefined };
  };
  // The notifications filter (Bell and notifications › Filtering, Kingsley 2026-12-08): Kind with counts, Only, From and To.
  var NT_KINDS = [['events', 'Events and sign-ups'], ['credit', 'Attendance and credit'], ['tasks', 'Tasks'], ['money', 'Money'], ['ann', 'Announcements'], ['blog', 'Blog'], ['members', 'Members and access'], ['system', 'System']];
  var NT_KIND_OF = { 'n-behind': 'credit', 'n-att': 'credit', 'n-spot': 'events', 'n-signed': 'events', 'n-close': 'events', 'n-task': 'tasks', 'n-overdue': 'tasks', 'n-dues': 'money', 'n-blog': 'blog', 'n-blog2': 'blog' };
  function ntKind(n) { return n.kind || NT_KIND_OF[n.id] || (n.icon === 'megaphone' ? 'ann' : n.icon === 'wallet' ? 'money' : 'system'); }
  function ntFilter(ctx, st, list, fk, n) {
    var R = 'notifications', toggle = function (k) { var a = fk.slice(), i = a.indexOf(k); if (i >= 0) a.splice(i, 1); else a.push(k); return a.join(','); };
    var count = function (k) { return list.filter(function (x) { return ntKind(x) === k; }).length; };
    var body = '<div class="nt-fg"><div class="f-label">Kind</div>' + NT_KINDS.map(function (k) { return U.check(fk.indexOf(k[0]) >= 0, k[1] + ' · ' + count(k[0]), null, 'rsm:' + R + ':fk=' + toggle(k[0])); }).join('') + '</div>' +
      '<div class="nt-fg"><div class="f-label">Only</div>' + U.check(!!st.fneeds, 'Needs something from me', 'Rows with an action, like Accept spot or Mark as done', 'rsm:' + R + ':fneeds=' + (st.fneeds ? '' : 'true')) + U.check(!!st.fimp, 'Important, banners and pop-ups', null, 'rsm:' + R + ':fimp=' + (st.fimp ? '' : 'true')) + '</div>' +
      '<div class="nt-dates">' + U.field({ label: 'From', inp: { value: st.ffrom ? 'Mar 13, 2027' : '', ph: 'Any date', icon: 'calendar' } }) + U.field({ label: 'To', inp: { value: st.ffrom ? 'Mar 15, 2027' : '', ph: 'Today', icon: 'calendar' } }) + '</div>' +
      (st.ffrom ? '' : '<a href="#" class="nt-dlink" data-act="rsm:' + R + ':ffrom=true">Last 3 days</a>');
    var CLR = 'rsm:' + R + ':fk=|fneeds=|fimp=|ffrom=';
    if (ctx.size !== 'phone') return '<div class="popover open-in nt-fpop" role="dialog" aria-label="Filter notifications">' + body + '<div class="bl-fpop-f"><a href="#" data-act="' + CLR + '">Clear all</a></div></div>';
    return sheet(ctx, { title: 'Filter notifications', body: body, foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: CLR }) + '<span style="flex:1"></span>' + U.btn('Show ' + n + ' notification' + (n === 1 ? '' : 's'), { v: 'primary', size: 'lg', act: 'rsm:' + R + ':fopen=' }) });
  }
  function moreSheet(ctx, p) {
    if (isD(ctx)) return '';
    if (ctx.size === 'phone') return drawer(ctx, p || {}); // desktop shows everything in the sidebar
    var it = function (t) { return '<a href="#" class="menu-item" data-go="' + t[0] + '">' + I(t[2], 16) + '<span>' + t[1] + '</span>' + (t[3] ? U.counter(t[3]) : '') + '</a>'; };
    // DESIGN.md › The shell › More: the rest of the top group (what the tab bar doesn't hold), Chapter, Officer, Admin, Links,
    // then Your settings (user-cog, never the chapter's settings icon), Help, Report a bug and Sign out.
    var tabs = tabsFor(ctx), rest = memberNav(ctx).filter(function (t) { return !tabs.some(function (x) { return x[0] === t[0]; }); });
    var chn = chapterNav(ctx);
    var srch = '';
    var list = '<div class="more-list">' + rest.map(it).join('') + (chn.length ? '<div class="gh">Chapter</div>' + chn.map(it).join('') : '') +
      (showOfficer(ctx) ? '<div class="gh">Officer</div>' + officerNav(ctx).map(it).join('') : '') + (showAdmin(ctx) ? '<div class="gh">Admin</div>' + adminNav(ctx).map(it).join('') : '') +
      (D.links.length ? '<div class="gh">Links</div>' + D.links.map(function (l, i) { return it(['link' + i, l, 'external-link']); }).join('') : '') +
      '<div class="menu-div"></div>' + it(['settings', 'Settings', 'settings']) + it(['help', 'Help', 'circle-help']) + it(['bug', 'Report a bug', 'bug']) + it(['signin', 'Sign out', 'log-out']) + '</div>';
    if (ctx.size === 'tablet') return '<div class="backdrop" data-act="close-overlay"></div><div class="sheet left open-in" role="dialog" aria-label="More"><div class="dlg-h"><h2 class="t-section">More</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'close-overlay' }) + '</div><div class="dlg-b">' + list + '</div></div>';
    return sheet(ctx, { title: 'More', body: list, cls: 'tall' });
  }
  // Phones: the menu drawer (Kingsley, 2026-12-09), the desktop sidebar's contents in a panel from the left. Its header carries the app's
  // name (the app bar shows only the mark), then Search, then every page by group with the current one marked, then the account items.
  function drawer(ctx, p) {
    var cur = navKey(p.nav || ''), it = function (t, c) { if (t[4]) return navTree(t, cur, it); c = typeof c === 'string' ? c : cur; return '<a href="#" class="nav-item' + (t[0] === c ? ' cur' : '') + '" data-go="' + t[0] + '"' + (t[0] === c ? ' aria-current="page"' : '') + '>' + I(t[2], 16) + '<span>' + t[1] + '</span>' + (t[3] ? U.counter(t[3]) : '') + '</a>'; };
    var grp = function (h, list) { return list.length ? '<div class="sb-group">' + (h ? '<div class="gh">' + h + '</div>' : '') + list.map(it).join('') + '</div>' : ''; };
    var body = p.sys ? grp('', p.sysNav || SYS_NAV) : grp('', memberNav(ctx)) + grp('Chapter', chapterNav(ctx)) + (showOfficer(ctx) ? grp('Officer', officerNav(ctx)) : '') + (showAdmin(ctx) ? grp('Admin', adminNav(ctx)) : '') +
      grp('Links', D.links.map(function (l, i) { return ['link' + i, l, 'external-link']; }));
    var foot = '<div class="sb-group">' + (p.sysFoot || [['settings', 'Settings', 'settings'], ['help', 'Help', 'circle-help'], ['bug', 'Report a bug', 'bug'], ['signin', 'Sign out', 'log-out']]).map(it).join('') + '</div>';
    return '<div class="backdrop" data-act="close-overlay"></div><div class="sheet left drawer open-in" role="dialog" aria-modal="true" aria-label="Menu"><div class="dr-h"><a class="home" href="#" data-go="' + (p.sys ? (p.sysHome || 'system') : 'home') + '">' + (p.mark ? p.mark(28) : U.mark(28)) + '<span class="appname">' + esc(p.appName || D.chapter.app) + '</span></a>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close menu', act: 'close-overlay' }) + '</div>' +
      '<div class="dlg-b">' + (p.sys ? '' : '<button type="button" class="more-search" data-act="search">' + I('search', 16) + '<span>Search</span></button>') + body + '<div class="menu-div"></div>' + foot + '</div></div>';
  }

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
      U.box({ head: '<h2 class="t-section">Files</h2>' + U.counter(D.files.length), aside: '<span>Last updated</span>' + sw, body: st.empty ? U.empty({ icon: 'folder', title: 'No shared files yet', btn: U.btn('Add file', { size: isD(ctx) ? 'md' : 'lg', icon: 'plus', act: 'af:open:files' }) }) : grid ? tiles : rows });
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
    var e = findEvent(st.id || 'p1') || (window.TD ? TD.typical('past').filter(function (x) { return x.id === (st.id || 'p1'); })[0] : null); // New chapter has no past events: the sample one
    var rows = D.attendance.map(function (a, i) { var d = st.decisions ? st.decisions[i] : a.d; return { a: a, d: d, m: D.member(a.id), i: i }; });
    // Whoever closes it records their own attendance here, so their row comes first, with "You" and the question.
    rows = rows.filter(function (r) { return r.a.id === D.me; }).concat(rows.filter(function (r) { return r.a.id !== D.me; }));
    var you = function (r) { return r.a.id === D.me ? ' ' + U.lbl('accent', 'You') : ''; };
    // The row menu sits under its own "…", so it's right whatever rows come before it.
    var more = function (r, o) { o.v = 'icon'; o.icon = 'ellipsis'; o.aria = 'More for ' + U.name(r.m); o.act = 'close-menu';
      return st.overlay === 'menu' && r.a.id === (ctx.size === 'phone' ? 'gl' : 'mb') ? '<span style="position:relative;display:inline-block">' + U.btn('', o) + '<div class="popover menu open-in" style="position:absolute;top:calc(100% + 4px);right:0;text-align:left;font-weight:400" role="menu"><a href="#" class="menu-item" role="menuitem" data-act="credit">' + I('pencil', 16) + 'Change credit…</a><a href="#" class="menu-item" role="menuitem" data-go="profile:mb">' + I('user', 16) + 'View profile</a></div></span>' : U.btn('', o); };
    var what = function (r) { return esc(r.a.what) + (r.a.id === D.me && !r.d && /didn/.test(r.a.what) ? '. Were you there?' : ''); };
    // Extra credit (decided 2026-12-06): with st.extra, the event gives its chair and its drivers 1h on top, named under their names.
    var XC = st.extra ? { ak: 'Chair · +1h', mb: 'Drove · +1h', gl: 'Drove · +1h' } : {};
    var xc = function (r) { return XC[r.a.id] ? '<span class="xc-line">' + XC[r.a.id] + '</span>' : ''; };
    var undecided = rows.filter(function (r) { return !r.d; }).length;
    var segOpts = [['Approved', 'check', 'ok'], ['Rejected', 'x', 'no'], ['Excused', null, '']];
    var idx = function (d) { return d === 'ok' ? 0 : d === 'no' ? 1 : d === 'ex' ? 2 : -1; };
    // Closing needs a second approval (Kingsley, 2026-12-17): st.wait closer|approver. While the close waits, the decisions are read-only.
    var wait = st.wait === 'closer' || st.wait === 'approver' ? st.wait : null;
    var dec = function (r, o) { return wait ? (r.d === 'ok' ? U.lbl('success', 'Approved') : r.d === 'no' ? U.lbl('danger', 'Rejected') : r.d === 'ex' ? U.lbl('', 'Excused') : '<span class="t-small muted">No decision</span>') : U.segs(segOpts, idx(r.d), o); };
    // Only people who checked in and have no decision yet; a photo is looked at first. With nobody left for it, it isn't there.
    var left = rows.filter(function (r) { return !r.d && /^Checked in/.test(r.a.what); }).length;
    var photoB = function (r) { return r.a.photo ? '<button type="button" class="thumb cl-photo" aria-label="Open ' + esc(U.name(r.m)) + '’s photo" data-act="toast:Opens the photo full size.">' + I('image', 16) + '</button>' : ''; };
    var approveAll = wait || !left ? '' : U.btn('Approve everyone who checked in', { icon: 'check', size: isD(ctx) ? 'sm' : 'lg', full: !isD(ctx), act: 'approve-all' });
    var box;
    if (isD(ctx)) {
      box = U.box({ head: '<h2 class="t-section">Attendance</h2>' + U.counter(rows.length) + (wait ? '' : '<span class="t-small muted">' + undecided + ' to decide</span>'), aside: approveAll,
        body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Member</th><th>Sign-up and check-in</th><th>Credit</th><th>Decision</th><th style="width:48px"><span style="position:absolute;width:1px;height:1px;overflow:hidden">Actions</span></th></tr></thead><tbody>' + rows.map(function (r) { var i = r.i;
          return '<tr><td><span class="who">' + U.av(r.m, 24) + (XC[r.a.id] ? '<span class="xc-who"><span class="strong nw">' + esc(U.name(r.m)) + '</span>' + xc(r) + '</span>' : '<span class="strong nw">' + esc(U.name(r.m)) + you(r) + '</span>') + '</span></td><td class="t-small muted">' + (r.a.photo ? '<span class="cl-what">' + photoB(r) + esc(r.a.what) + '</span>' : what(r)) + '</td><td class="nw">' + (r.a.changed ? '<span style="color:var(--attention-fg)">' + esc(r.a.changed) + '</span>' : esc(e.credit.join(', '))) + '</td><td>' + dec(r, { act: 'decide' + i, aria: 'Decision for ' + U.name(r.m), style: 'width:300px' }) + '</td><td>' + more(r, { size: 'md' }) + '</td></tr>';
        }).join('') + '</tbody></table></div>' });
    } else if (ctx.size === 'tablet') {
      // Tablet: one row per person, the 300px decision control (40px) on the right, then "…"; Approve everyone in the box header.
      box = U.box({ head: '<h2 class="t-section">Attendance</h2>' + U.counter(rows.length) + (wait ? '' : '<span class="t-small muted">' + undecided + ' to decide</span>'), aside: approveAll.replace(' full', ''),
        body: rows.map(function (r) { var i = r.i;
          return '<div class="row cl-trow">' + U.av(r.m, 32) + '<div class="row-main"><div class="row-title">' + esc(U.name(r.m)) + you(r) + '</div>' + xc(r) + '<div class="row-meta">' + what(r) + '</div>' + (r.a.changed ? '<div class="t-small" style="color:var(--attention-fg)">Credit changed: ' + esc(r.a.changed) + '</div>' : '') + '</div>' + photoB(r) +
            dec(r, { act: 'decide' + i, aria: 'Decision for ' + U.name(r.m), style: 'width:300px;flex:none' }) + more(r, { size: 'lg' }) + '</div>';
        }).join('') });
    } else {
      box = U.box({ title: 'Attendance', counter: rows.length, aside: wait ? '' : undecided + ' to decide', body: (approveAll ? '<div class="row">' + approveAll + '</div>' : '') + rows.map(function (r) { var i = r.i;
        return '<div class="row" style="display:block"><div style="display:flex;gap:12px;align-items:flex-start">' + U.av(r.m, 32) + '<div class="row-main"><div class="row-title">' + esc(U.name(r.m)) + you(r) + '</div>' + xc(r) + '<div class="row-meta">' + what(r) + '</div>' + (r.a.changed ? '<div class="t-small" style="color:var(--attention-fg)">Credit changed: ' + esc(r.a.changed) + '</div>' : '') + '</div>' + photoB(r) + more(r, {}) + '</div>' +
          '<div style="margin-top:8px">' + dec(r, { act: 'decide' + i, aria: 'Decision for ' + U.name(r.m) }) + '</div></div>';
      }).join('') });
    }
    var head = pageHead(ctx, 'Close event', { sub: '<b class="cl-ev">' + esc(e.title) + '</b> · ' + esc(e.date) + ' · Credit: ' + esc(e.credit.join(', ')) });
    var counts = { ok: 0, no: 0, ex: 0 }; rows.forEach(function (r) { if (r.d) counts[r.d]++; });
    var overlay = '';
    if (st.overlay === 'confirm') {
      overlay = confirmBox(ctx, { title: 'Close this event?', text: 'Approved members get their credit now. You can reopen the event later.',
        affected: U.box({ body: U.row({ title: counts.ok + ' approved, ' + counts.no + ' rejected, ' + counts.ex + ' excused', meta: undecided ? undecided + ' with no decision yet. They get no credit.' : 'Everyone has a decision.' }) }),
        danger: U.btn('Close event', { v: 'primary', size: isD(ctx) ? 'md' : 'lg', act: 'do-close' }) });
    } else if (st.overlay === 'credit') {
      overlay = modal(ctx, { title: 'Change credit', body: '<p class="t-small muted" style="margin-bottom:16px">For Marcus Brown at ' + esc(e.title) + '.</p>' + U.field({ label: 'Service', inp: { value: '2', suffix: 'hours' } }) + U.field({ label: 'Fellowship', inp: { value: '1', suffix: 'events' } }),
        foot: isD(ctx) ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save credit', { v: 'primary', act: 'close-overlay' }) : U.btn('Save credit', { v: 'primary', size: 'lg', act: 'close-overlay' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
    } else if (st.overlay === 'menu') overlay = '<div class="backdrop clear" data-act="close-overlay"></div>'; // the menu is in its row
    // Desktop: the table takes the page's width (its 300px decision control doesn't fit beside a right column); Close event sits right of the title.
    var headD = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Close event</h1><div class="ph-sub"><b class="cl-ev">' + esc(e.title) + '</b> · ' + esc(e.date) + ' · Credit: ' + esc(e.credit.join(', ')) + '</div></div><div class="ph-act">' + U.btn('Close event', { v: 'primary', size: 'lg', act: 'confirm-close' }) + '<span class="t-small muted">' + undecided + ' people have no decision yet.</span></div></div>';
    var body = isD(ctx) ? headD + box : head + box;
    if (wait) {
      // The closer sees where it stands and can't approve it; an approver gets Approve and Reopen…, with a flash saying who closed it.
      var closedBy = 'Closed Sat, Mar 13 by ' + U.name(ME()) + '.', label = '<div class="labels" style="margin-top:8px">' + U.lbl('attention', 'Waiting for approval') + '</div>';
      var line = closedBy + ' The organiser or anyone else who can close events approves it.';
      var approve = function (s, full) { return U.btn('Approve', { v: 'primary', size: s, full: full, cls: s === 'bar' ? 'grow' : '', act: 'rs:close:overlay:approve' }); };
      var reopenB = function (s, full) { return U.btn(wait === 'closer' ? 'Reopen event…' : 'Reopen…', { v: wait === 'closer' ? 'danger-outline' : 'default', size: s, full: full, act: 'rs:close:overlay:reopen' }); };
      var flash = wait === 'approver' ? U.flash('info', '<b>Priya Raman</b> closed this event on Sat, Mar 13.', 'Check the decisions, then approve it. Members get their hours and credit when you do.') + '<div style="height:16px"></div>'
        : !isD(ctx) ? U.flash('info', closedBy, 'The organiser or anyone else who can close events approves it.') + '<div style="height:16px"></div>' : ''; // desktop says it beside the title
      var sub = '<div class="ph-sub"><b class="cl-ev">' + esc(e.title) + '</b> · ' + esc(e.date) + ' · Credit: ' + esc(e.credit.join(', ')) + '</div>';
      if (isD(ctx)) {
        // Desktop: where Close event sits, right of the title: the approver's Approve and Reopen…, or the closer's status line.
        body = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Close event</h1>' + (wait === 'approver' ? sub.replace(/<\/div>$/, label + '</div>') : sub) + '</div><div class="' + (wait === 'approver' ? 'ph-acts' : 'ph-act') + '"' + (wait === 'closer' ? ' style="max-width:360px"' : '') + '>' +
          (wait === 'approver' ? reopenB('lg') + approve('lg') : SCR.myStatus('clock', 'attention', 'Waiting for approval', line)) + '</div></div>' + flash + box + (wait === 'closer' ? '<div style="margin-top:24px">' + reopenB('md') + '</div>' : '');
      } else {
        body = head + label + '<div style="height:16px"></div>' + flash + box + (wait === 'closer' ? '<div style="margin-top:24px">' + reopenB('lg', true) + '</div>' : '');
      }
      var wbar = wait === 'approver' ? approve('bar') + reopenB('bar') : SCR.myStatus('clock', 'attention', 'Waiting for approval');
      if (st.overlay === 'approve') overlay = confirmBox(ctx, { title: 'Approve this close?', text: counts.ok + ' members get their hours and credit, and are told. ' + counts.no + ' rejected and ' + counts.ex + ' excused are told too.',
        danger: U.btn('Approve', { v: 'primary', size: isD(ctx) ? 'md' : 'lg', act: 'rsm:close:wait=|overlay=|toast=Approved. Members have their credit.' }) });
      if (st.overlay === 'reopen') overlay = confirmBox(ctx, { title: 'Reopen this event?', text: wait === 'approver' ? 'It goes back to waiting to be closed, with the decisions kept. Priya Raman is told.' : 'Nobody has their credit yet, so nothing is taken back. The decisions stay.',
        danger: U.btn('Reopen', { v: 'primary', size: isD(ctx) ? 'md' : 'lg', act: 'rsm:close:wait=|overlay=|toast=Reopened.' }) });
      return { nav: 'closing', back: e.title, body: body, actionBar: wbar, overlay: overlay, toast: st.toast };
    }
    // Closing needs a second approval: the confirmation says who approves it.
    if (st.overlay === 'confirm' && st.needsApproval) overlay = overlay.replace('Approved members get their credit now. You can reopen the event later.', 'Members get their hours and credit once someone else approves it: the organiser, or anyone who can close events.');
    return { nav: 'closing', back: e.title, body: body, actionBar: U.btn('Close event', { v: 'primary', size: 'bar', cls: 'grow', act: 'confirm-close' }), overlay: overlay, toast: st.toast };
  };

  // Roster check's old address: members.js replaces this with Reports › Profiles (Kingsley, 2026-12-09).
  S.rosterCheck = function (ctx, st) {
    return S.members(ctx, st || {});
  };

  // Import a spreadsheet. st.step 1-4; st.file: none|chosen|uploading|wrong|over; st.err (step 2)
  // Invitations that wait for January 1 (DESIGN.md › When invitations wait for January 1). held: 'same' (this device's clock
  // agrees with the chapter's time zone) | 'zone' (it doesn't).
  var HELD_THERE = 'That’s December 31, 2026 at 4:00 PM on this device.';
  function heldText(h) { return 'Invitations go out on January 1, 2027 at 12:00 AM, ' + (h === 'zone' ? 'UTC' : 'Pacific time (Los Angeles)') + '.'; }
  function heldLine(h) {
    if (!h) return '';
    if (h === 'same') return '<p style="margin-top:12px">' + heldText(h) + '</p>';
    return '<div style="margin-top:12px">' + U.flash('attention', '<b>Check the chapter’s time zone.</b> ' + heldText(h) + ' ' + HELD_THERE, null, { extra: '<div style="margin-top:8px"><a href="#" data-act="toast:Opens Settings in a new tab.">Change the time zone</a></div>' }) + '</div>';
  }
  S.import = function (ctx, st) {
    st = st || {};
    var step = st.step || 1, body = '', next = '', back = step > 1 && step < 4;
    var titles = { 1: 'Choose a file', 2: 'Match columns', 3: 'Check the preview', 4: 'Done' };
    if (step === 1) {
      var f = st.file || 'none';
      var upload = ctx.size !== 'phone' // tablets get the drop area too (File upload field)
        ? '<div class="drop' + (f === 'over' ? ' over' : '') + '" data-act="choose-file">' + I('upload', 24) + (f === 'over' ? '<div class="lead">Drop to upload</div>' : '<div class="lead">Drag a file here or <a href="#">choose a file</a></div><div class="t-small">A CSV file with a column of names and, if you have them, a column of emails.</div>') + '</div>'
        : U.btn('Choose file', { icon: 'upload', full: true, size: 'lg', act: 'choose-file' });
      var fileBox = f === 'chosen' ? U.box({ body: U.fileRow({ name: 'apoonline-members.csv', meta: 'CSV · 48 KB', icon: 'file-spreadsheet', one: true }) })
        : f === 'uploading' ? U.box({ body: U.fileRow({ name: 'apoonline-members.csv', uploading: '17 of 48 KB', pct: 35, icon: 'file-spreadsheet' }) })
        : f === 'wrong' ? U.box({ body: U.fileRow({ name: 'members.xlsx', bad: 'The app can’t use this kind of file. Save your spreadsheet as a CSV, then choose that.' }) }) : '';
      body = '<div class="field"><div class="f-label">Spreadsheet</div>' + (ctx.size !== 'phone' ? '' : '<div class="f-hint">A CSV file with a column of names and, if you have them, a column of emails.</div>') + (f === 'chosen' || f === 'uploading' ? '' : upload) + (fileBox ? '<div style="margin-top:8px">' + fileBox + '</div>' : '') + '</div>';
      next = U.btn(f === 'uploading' ? 'Uploading…' : 'Match columns', { v: 'primary', size: isD(ctx) ? 'md' : 'bar', cls: isD(ctx) ? '' : 'grow', disabled: f !== 'chosen', act: 'import-next' });
    } else if (step === 2) {
      body = U.box({ title: 'Columns', counter: D.importCols.length, body: D.importCols.map(function (c, i) {
        var bad = st.err && i === 0;
        // Tablet and desktop: two columns, the column's name and values on the left, a 240px select on the right.
        return '<div class="row im-row"><div class="im-col"><div class="row-title">' + esc(c.col) + '</div><div class="row-meta">' + esc(c.sample) + '</div></div><div class="im-sel">' + U.input({ value: bad ? 'Don’t import' : c.to, select: true, state: bad ? 'error' : '' }) + (bad ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Match a column to Name.</span></div>' : '') + '</div></div>';
      }).join('') });
      next = U.btn('Preview import', { v: 'primary', size: isD(ctx) ? 'md' : 'bar', cls: isD(ctx) ? '' : 'grow', act: 'import-next' });
    } else if (step === 3) {
      var tab = st.tab || 'all';
      // st.check: 2 rows share a name with someone (the "To check" tab) ; st.changed: HQ changed after the preview was made
      var CHECK = [['Alex Kim', ['success', 'Ready'], 'alexkim.sd@example.com', 'Spring 2022', 'Same name as someone who already has a profile. Check they aren’t the same person.', 'Alumni', '(760) 555-0118'], ['Sam Rivera', ['success', 'Ready'], 'sam.rivera2@example.com', 'Fall 2021', 'Same name as another row. Check they aren’t the same person.', 'Alumni', '(619) 555-0163']];
      var chk = !!(st.check || st.changed), src = chk ? D.importRows.slice(0, 2).concat(CHECK, D.importRows.slice(2)) : D.importRows;
      // st.first: an earlier try did import: 'some' (others are left to add) | 'all' (nothing is left to do)
      var all = st.first === 'all', IN = ['', 'Already in APO App'];
      if (st.first) src = src.filter(function (r) { return !all || r[1][0] !== 'danger'; }).map(function (r, i) { return all || i < 2 ? [r[0], IN, r[2], r[3], '', r[5], r[6]] : r; });
      var rows = src.filter(function (r) { return tab === 'all' || (tab === 'check' ? CHECK.indexOf(r) >= 0 : tab === 'ready' ? r[1][0] !== 'danger' : r[1][0] === 'danger'); });
      // The intro stays in the 640px column with the step indicator; the tabs and table take the page's full width.
      body = (st.changed ? U.flash('attention', '<b>Nothing was imported.</b> The members changed after you opened this preview.', 'Look through To check, then import again.') : (st.first ? U.flash('attention', '<b>Your first try did go through.</b> It added 40 people, and importing again won’t change them.') + (all ? '' : '<div style="height:12px"></div>') : '') + (all ? '' : '<p class="measure">Nothing ' + (st.first ? 'else ' : '') + 'is saved until you import, and HQ doesn’t keep the file.</p>')) + '<p style="margin-top:12px" class="tnum"><b>' + (all ? 0 : st.first ? 157 : 197) + '</b> ready' + (chk ? ', <span class="attention-text strong">2 to check</span>' : '') + (st.first ? ' · 40 already in APO App' : '') + (all ? '' : ' · <span class="danger-text strong">3 won’t import</span>') + '</p>' + heldLine(st.held) + '</div><div class="im-wide">' +
        '<div class="bleed">' + U.tabs([{ t: 'All', n: all ? 40 : 200, cur: tab === 'all', act: 'itab:all' }].concat(chk ? [{ t: 'To check', n: 2, cur: tab === 'check', act: 'itab:check' }] : [], [{ t: 'Ready', n: all ? 40 : 197, cur: tab === 'ready', act: 'itab:ready' }, { t: 'Won’t import', n: all ? 0 : 3, cur: tab === 'bad', act: 'itab:bad' }])) + '</div><div style="height:16px"></div>' + (tab === 'check' ? '<p class="t-small muted" style="max-width:640px;margin-bottom:16px">These import too. To leave someone out, delete their row from the file and choose it again.</p>' : '') +
        U.box({ body: ctx.size === 'phone' ? '<ul class="im-list" aria-label="People in the file">' + rows.map(function (r) {
          return '<li class="row" style="display:block"><div class="im-top"><span class="row-title">' + esc(r[0]) + '</span>' + U.lbl(r[1][0], r[1][1]) + '</div><div class="row-meta im-vals">' + esc([r[5], r[2], r[6], r[3] && r[3] + ' PNM class'].filter(Boolean).join(' · ')) + '</div>' + (r[4] ? '<div class="row-meta im-warn">' + esc(r[4]) + '</div>' : '') + '</li>';
        }).join('') + '</ul>' : '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sticky-col">Name</th><th>Result</th><th>Status</th><th>Email</th><th>Phone</th><th>PNM class</th></tr></thead><tbody>' + rows.map(function (r) {
          return '<tr><td class="sticky-col strong nw">' + esc(r[0]) + '</td><td class="im-res">' + U.lbl(r[1][0], r[1][1]) + (r[4] ? '<div class="row-meta im-warn">' + esc(r[4]) + '</div>' : '') + '</td><td class="nw">' + esc(r[5]) + '</td><td>' + (r[2] ? esc(r[2]) : '<span class="muted">—</span>') + '</td><td class="nw">' + (r[6] || '<span class="muted">—</span>') + '</td><td class="nw">' + esc(r[3]) + '</td></tr>';
        }).join('') + '</tbody></table><span class="fade-edge"></span></div>' });
      next = all ? U.btn('See invitations', { size: isD(ctx) ? 'md' : 'bar', cls: isD(ctx) ? '' : 'grow', go: 'members' }) : U.btn(st.checking ? 'Checking…' : st.first ? 'Import 157 people' : 'Import 197 people', { disabled: !!st.checking, v: 'primary', size: isD(ctx) ? 'md' : 'bar', cls: isD(ctx) ? '' : 'grow', act: 'import-next' });
    } else {
      body = U.box({ body: U.empty({ icon: 'check', title: '197 people imported', text: st.held ? heldText(st.held) + (st.held === 'zone' ? ' ' + HELD_THERE + ' If the time zone is wrong, change it before then, and the invitations move with it.' : '') : U.goOutLine(st.mail), btn: U.btn('See invitations', { size: isD(ctx) ? 'md' : 'lg', go: 'members' }) }) });
    }
    var backBtn = back ? U.btn('Back', { size: isD(ctx) ? 'md' : 'bar', act: 'import-back' }) : (step === 1 ? U.btn('Cancel', { v: 'invisible', size: isD(ctx) ? 'md' : 'bar', go: 'members' }) : '');
    var page = U.steps(step, 4) + '<h1 class="t-page" style="margin-bottom:16px">' + titles[step] + '</h1>' + body + (isD(ctx) && step < 4 ? '<div class="btn-row" style="margin-top:24px">' + next + backBtn + '</div>' : '');
    return { nav: 'members', back: 'Membership', width: step === 3 ? '' : 'form', body: '<div class="form" style="max-width:640px">' + page + '</div>', actionBar: step < 4 ? next + backBtn : null,
      toast: step === 4 && st.first ? U.toast('Your first try did go through. What you changed after it for 8 people wasn’t saved.', 'error', 'View') : null };
  };

  // Event form, showing the Linked events section. st.overlay: picker
  S.eventForm = function (ctx, st) {
    st = st || {};
    var parts = [['Trail restoration at Mission Trails', 'Sat, Mar 27 · This event', false], ['Trail restoration, part 2', 'Sat, Apr 10', true], ['Trail restoration, part 3', 'Sat, Apr 24', true]];
    var linked = '<div class="form-section"><h2 class="t-section">Linked events</h2><p class="f-hint" style="margin:0 0 8px">Each part gives its own credit. A member gets every part’s credit once they’ve attended every part that still exists. An excused part counts as attended.</p>' +
      U.box({ body: parts.map(function (pp) {
        return '<div class="row" style="align-items:center"><div class="row-main"><div class="row-title">' + esc(pp[0]) + '</div><div class="row-meta">' + esc(pp[1]) + '</div></div>' + (pp[2] ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + pp[0], size: isD(ctx) ? 'md' : 'lg' }) : '<span style="width:' + (isD(ctx) ? 32 : 40) + 'px;flex:none"></span>') + '</div>';
      }).join('') }) +
      '<div style="margin-top:12px">' + U.btn('Add an event', { icon: 'plus', act: 'event-picker' }) + '</div></div>';
    var details = U.field({ label: 'Title', inp: { value: 'Trail restoration at Mission Trails' } }) +
      U.field({ label: 'Date', input: U.input({ value: 'Sat, Mar 27, 2027', icon: 'calendar' }) + '<div class="t-small muted" style="margin-top:4px">Times are Pacific</div>' }) +
      '<div style="display:flex;gap:12px;margin-top:16px"><div style="flex:1">' + U.field({ label: 'Starts', inp: { value: '8:00 AM' } }) + '</div><div style="flex:1">' + U.field({ label: 'Ends', inp: { value: '12:00 PM' } }) + '</div></div>';
    var buttons = isD(ctx) ? '<div class="btn-row" style="margin-top:32px">' + U.btn('Save event', { v: 'primary', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', go: 'events' }) + '</div>' : '';
    var overlay = st.overlay === 'picker' ? eventPicker(ctx) : '';
    return { nav: 'events', back: 'Events', width: 'form', body: pageHead(ctx, 'New event') + '<div class="form">' + details + linked + buttons + '</div>',
      actionBar: U.btn('Save event', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'events' }), overlay: overlay, toast: st.toast };
  };
  function eventPicker(ctx) {
    var evs = [['Canyon cleanup', 'Sat, Apr 3 · Service 3h'], ['Trail restoration, part 2', 'Sat, Apr 10 · Service 4h'], ['Trail restoration, part 3', 'Sat, Apr 24 · Service 4h'], ['Beach cleanup at Mission Bay', 'Thu, Mar 18 · Service 3h']];
    var rows = evs.map(function (x) { return '<div class="pick-row" role="option">' + U.av(null, isD(ctx) ? 24 : 32, { icon: 'calendar' }) + '<div style="min-width:0">' + (isD(ctx) ? '<span class="nm">' + esc(x[0]) + '</span> <span class="t-small muted">' + esc(x[1]) + '</span>' : '<div class="nm">' + esc(x[0]) + '</div><div class="t-small muted">' + esc(x[1]) + '</div>') + '</div></div>'; }).join('');
    if (isD(ctx)) return '<div class="popover menu open-in pick-pop" style="top:277px;left:280px;width:360px;padding:0;overflow:hidden;max-height:360px" role="listbox"><div style="padding:8px">' + U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '</div><div class="pick-h">Events</div>' + rows + '</div>';
    return sheet(ctx, { body: U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '<div style="margin:12px -16px 0"><div class="pick-h">Events</div>' + rows + '</div>', cls: 'tall' });
  }

  S.system = function (ctx, st) {
    st = st || {};
    var boxes = D.meters.map(function (b) { return U.box({ title: b.box, aside: esc(b.plan), body: b.items.map(function (mt) { return U.meterRow(mt, st.loading); }).join('') }); }).join('');
    var backup = U.box({ title: 'Backups', body: U.fact('archive', 'Last backup ' + (st.overdue ? 'Sat, Mar 13, 3:12 AM' : 'Mon, Mar 15, 3:12 AM'), st.overdue ? '54 hours ago' : '6 hours ago', { bad: st.overdue, tail: st.overdue ? U.lbl('danger', 'Overdue') : '' }) });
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
      '<div class="or">or</div>' +
      // st.inapp: opened inside another app, where Google may refuse (DESIGN.md › Sign-in page)
      (st.inapp ? '<p class="t-small muted" style="margin:0 0 8px;text-align:center">Google may not work inside this app. Open HQ in Safari or Chrome, or use your password.</p>' : '') + '<button type="button" class="btn full lg" data-act="signin">' + window.GOOGLE_G + '<span>Sign in with Google</span></button>' + authFoot());
  };
  S.twostep = function (ctx, st) {
    st = st || {};
    var field = st.backup
      ? U.field({ label: 'Backup code', inp: { value: st.used ? '4f7k-29qd' : '', mono: true, state: st.used ? 'error' : '', live: !!ctx.demo, aria: 'Backup code' }, err: st.used ? 'That code didn’t work. Check it, or try another one: each works once.' : null })
      : U.field({ label: 'Code', inp: { value: st.wrong ? '482 913' : '', mono: true, state: st.wrong ? 'error' : '', live: !!ctx.demo, inputmode: 'numeric', autocomplete: 'one-time-code', aria: 'Code' }, err: st.wrong ? 'That code didn’t work. Try the newest code in the app.' : null });
    return auth(ctx, U.mark(48) + '<h1>Two-step sign-in</h1>' + (st.sendFail ? U.flash('danger', 'Couldn’t send the code. Check your connection and try again.') : st.mail === 'stopped' ? U.flash('attention', 'The app can’t send email right now.', 'A code may not come. ' + (st.only ? 'Try again later, or ask an officer for help.' : 'Use your authenticator app or a backup code.')) : '') + '<div class="panel"><p style="margin-bottom:16px">' + (st.backup ? 'Enter one of your backup codes.' : st.mail === 'stopped' ? 'If a code comes to a•••••@example.edu, it works for 10 minutes.' : st.sending ? 'Sending a code to a•••••@example.edu…' : st.emailed ? 'We emailed a 6-digit code to a•••••@example.edu. It works for 10 minutes.' : 'Enter the 6-digit code from your authenticator app.') + '</p>' + field +
      U.btn('Verify', { v: 'primary', full: true, size: 'lg', act: 'verify' }) + '</div><div class="auth-foot" style="display:flex;flex-direction:column;gap:8px">' +
      (st.backup ? '<a href="#" data-act="use-app-code">Use a code from the app</a>' : '<a href="#" data-act="use-backup">Use a backup code</a>') + (st.emailed ? '<a href="#" data-act="toast:Code sent.">Send another code</a>' : '<a href="#" data-act="rs:twostep:emailed:true">Email me a code</a>') + '</div><p class="t-small muted" style="margin-top:16px;text-align:center">Lost your phone and your backup codes? Ask an officer to reset your two-step sign-in. If the officer can’t, ask the system admin.</p>');
  };
  // Two-step setup, step 1. Below 1024px the authenticator is usually on this same device, which can't scan its own screen:
  // lead with an otpauth:// link and the key, the QR code behind "Show QR code". Desktop shows the QR code first. st.qr: the disclosure open.
  function tfStep1(ctx, st) {
    var key = '<div class="codebox"><span class="t-mono">' + esc(D.authKey) + '</span>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy key', act: 'toast:Copied.', size: 'lg' }) + '</div>';
    if (isD(ctx)) return '<p><b>1.</b> Scan this code with an authenticator app, such as Google Authenticator.</p>' + U.qr() + '<p class="t-small muted" style="margin-bottom:8px">Can’t scan it? Enter this key in the app:</p>' + key;
    var open = !!st.qr;
    return '<p><b>1.</b> Add HQ to your authenticator app, such as Google Authenticator.</p>' +
      '<a class="btn full lg tf-add" href="#" data-act="toast:Opened your authenticator app." aria-label="Add to authenticator app (opens your authenticator app)">' + I('key-round', 16) + '<span class="lt">Add to authenticator app</span></a>' +
      '<p class="t-small muted" style="margin:12px 0 8px">Or enter this key in the app:</p>' + key +
      '<button type="button" class="tf-disc" aria-expanded="' + open + '" data-act="rs:' + (st.route || 'setup-2fa') + ':qr:' + (open ? '' : 'true') + '">Setting up on another device? ' + (open ? 'Hide' : 'Show') + ' QR code' + I('chevron-down', 16) + '</button>' +
      (open ? '<div class="tf-qr">' + U.qr() + '</div>' : '');
  }
  S.tfStep1 = tfStep1;
  S.setup2fa = function (ctx, st) {
    st = st || {};
    if (st.email) {
      return auth(ctx, U.mark(48) + '<h1>Set up two-step sign-in</h1><div class="sub">Your account needs it before you continue.</div><div class="panel"><p style="margin-bottom:16px">Enter the 6-digit code we emailed to p•••••@example.edu.</p>' +
        U.field({ label: 'Code', inp: { mono: true } }) + U.btn('Verify', { v: 'primary', full: true, size: 'lg', act: 'verify' }) + '<div style="margin-top:12px;text-align:center" class="t-small muted">Send a new code in 0:45</div></div><div class="auth-foot"><a href="#" data-go="signin">Sign out</a></div>');
    }
    return auth(ctx, U.mark(48) + '<h1>Set up two-step sign-in</h1><div class="sub">Your account needs it before you continue.</div><div class="panel">' + tfStep1(ctx, st) +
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
      return auth(ctx, U.mark(48) + '<h1>' + (st.used ? 'You already have an account' : 'This invitation has expired') + '</h1><div class="sub" style="margin-top:4px">' + (st.used ? 'Sign in with your email. It’s the one your invitation went to, unless you’ve changed it since.' : 'Open the newest invitation in your email. If that one doesn’t work either, ask an officer to send another.') + '</div>' +
        (st.used ? '<div style="width:100%;margin-top:16px">' + U.btn('Sign in', { full: true, size: 'lg', go: 'signin' }) + '</div><div class="auth-foot" style="margin-top:16px"><a href="#" data-go="forgot">Forgot password?</a></div>' : '') + authFoot());
    }
    return auth(ctx, U.mark(48) + '<h1>Join ' + esc(D.chapter.app) + '</h1><div class="sub">liam.patel@example.edu</div><div class="panel">' +
      U.field({ label: 'Password', hint: 'At least 8 characters.', inp: {} }) + U.btn('Create account', { v: 'primary', full: true, size: 'lg', go: 'onboarding' }) + '</div>' + authFoot());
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
      // The email is the one the invitation went to, read only: it's what they sign in with, and a new one has to be confirmed (Settings › Account).
      body = U.field({ label: 'Phone', hint: 'Every member can see it.', inp: { value: '(619) 555-0119' } }) + U.field({ label: 'Email', hint: 'You sign in with this, and every member can see it. You can change it later in Settings, under Account.', inp: { value: 'liam.patel@example.edu', state: 'disabled' } });
    } else {
      // Birthday: two selects side by side, Month and Day, never a date typed by hand.
      body = '<div class="field"><div class="f-label"><span>Birthday</span></div><div class="f-hint">Every member can see it.</div><div class="ob-bday">' + U.input({ select: true, ph: 'Month' }) + U.input({ select: true, ph: 'Day' }) + '</div></div>' + U.field({ label: 'Major', inp: {} });
    }
    var nextLabel = { 1: 'Add contact details', 2: 'Add chapter details', 3: 'Go to HQ' }[step];
    // The sticky action bar on phones and tablets (on tablet it lines up with the form); desktop puts the buttons under the form.
    var phone = ctx.size !== 'desktop';
    var next = U.btn(nextLabel, { v: 'primary', size: phone ? 'bar' : 'md', cls: ctx.size === 'phone' ? 'grow' : '', act: 'onb-next' });
    var back = step > 1 ? U.btn('Back', { size: phone ? 'bar' : 'md', act: 'onb-back' }) : '';
    var signOut = U.btn('Sign out', { v: 'invisible', size: phone ? 'lg' : 'md', go: 'signin' });
    var inner = readHeader(ctx, false, signOut) + '<div class="ob-col" style="width:100%;max-width:' + (ctx.size === 'tablet' ? 688 : 640) + 'px;margin:0 auto;padding:' + (ctx.size === 'phone' ? '16px' : ctx.size === 'tablet' ? '24px' : '32px') + '">' + U.steps(step, 3) + '<h1 class="t-page" style="margin-bottom:16px">' + titles[step] + '</h1>' + body +
      (phone ? '' : '<div class="btn-row" style="margin-top:24px">' + next + back + '</div>') + '</div>';
    // Phones and tablets: the sticky bar pinned to the bottom of the screen (no tab bar here); on tablets its buttons line up with the form column.
    if (phone) return { bare: true, body: inner, actionBar: ctx.size === 'tablet' ? back + next : next + back, barIn: ctx.size === 'tablet' };
    return { bare: true, body: inner };
  };
  function reading(ctx, key) {
    return { bare: true, body: readHeader(ctx, false) + '<article class="reading">' + U.md(window.CONTENT[key].replace(/\[App name\]/g, 'APO App').replace(/\[contact address\]/g, 'hq@example.org').replace('[Privacy notice](/privacy) · Contact', 'Contact')) + '<footer class="read-foot muted-links"><a href="#" data-go="about">About</a> · <a href="#" data-go="privacy">Privacy notice</a></footer></article>' };
  }
  S.about = function (ctx) { return reading(ctx, 'about'); };
  S.privacy = function (ctx) { return reading(ctx, 'privacy'); };
  S.offline = function (ctx, st) {
    st = st || {};
    if (st.page) return { nav: 'home', body: U.box({ body: U.empty({ icon: 'wifi-off', title: 'You’re offline', text: 'The app needs a connection to load this page.', btn: U.btn('Try again', { size: isD(ctx) ? 'md' : 'lg', go: 'home' }) }) }) }; // back online, the page loads
    var r = S.home(ctx, {});
    r.gflash = U.flash('attention', 'You’re offline. Changes won’t save until you reconnect.', null, { cls: 'global-flash' });
    return r;
  };
  S.errors = function (ctx, st) {
    st = st || {};
    var b;
    if (st.kind === 'failed') b = U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: isD(ctx) ? 'md' : 'lg' }) + '</div>' });
    else if (st.kind === 'permission') {
      // Someone without the permission doesn't have the page in their menu, so nothing is current (drawn for a member).
      ctx.role = 'member';
      return { nav: 'none', body: pageHead(ctx, st.title || 'Events') + U.box({ body: U.empty({ icon: 'lock', title: 'You don’t have permission to see this.', text: 'Ask an admin if you think you should.' }) }) };
    }
    else if (st.kind === 'notfound') b = U.box({ body: U.empty({ icon: 'search', title: 'This event doesn’t exist or was deleted.', btn: U.btn('Back to Events', { size: isD(ctx) ? 'md' : 'lg', go: 'events' }) }) });
    // Something went wrong (Error states): a mistake in HQ's own code, caught as close to it as possible and reported with no detail shown.
    else if (st.kind === 'crash') b = U.flash('danger', 'Something went wrong on this page. Reload it to try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Reload page', { size: isD(ctx) ? 'md' : 'lg' }) + '</div>' });
    else if (st.kind === 'crashapp') return auth(ctx, U.mark(48) + '<h1>Something went wrong</h1><p class="muted" style="margin-top:8px;text-align:center">Reload HQ to try again. If it keeps happening, tell an officer.</p><div style="margin-top:24px;width:100%">' + U.btn('Reload HQ', { full: true, size: 'lg' }) + '</div>');
    else if (st.kind === 'signedout') {
      // Signed out while working: the save didn't go through and what was typed is kept for after signing in.
      var rf = S.eventForm(ctx, { mode: 'edit' });
      rf.overlay = modal(ctx, { title: 'You’re signed out', body: '<p>Your session ended, so this wasn’t saved. Sign in again and HQ brings you back here with what you typed.</p>', foot: isD(ctx) ? U.btn('Not now', { act: 'close-overlay' }) + U.btn('Sign in', { v: 'primary', go: 'signin' }) : U.btn('Sign in', { v: 'primary', size: 'lg', go: 'signin' }) + U.btn('Not now', { size: 'lg', act: 'close-overlay' }), stack: true });
      return rf;
    }
    else if (st.kind === 'google') {
      var r = S.home(ctx, {});
      // An admin warning: a banner under the page header, with no x (Components › Banner).
      r.banner = U.banner('attention', '<b>The app lost its connection to Google.</b> Calendars and email won’t update until it’s fixed. Ask the system admin to fix it. The System page tells them how.');
      return r;
    }
    return { nav: st.nav || 'events', body: pageHead(ctx, st.title || 'Events') + b };
  };
  S.toastDemo = function (ctx, st) {
    var r = S.event(ctx, { id: 'e1', my: st.error ? 'none' : 'signed' });
    r.toast = st.error ? U.toast('Couldn’t sign you up. Try again.', 'error') : U.toast('Signed up.', 'ok', 'Undo');
    return r;
  };
  // Search open over home (or the event page): the canvas frames on the Shell page.
  S.searchOpen = function (ctx, st) { var r = (st.base === 'event' ? S.event(ctx, { id: 'e1' }) : S.home(ctx, {})); r.overlay = searchOverlay(ctx, st); return r; };
  S.overlay = function (ctx, st) {
    var r = st.base === 'event' ? S.event(ctx, { id: 'e1' }) : S.home(ctx, {});
    if (st.kind === 'more') r.overlay = moreSheet(ctx, r);
    if (st.kind === 'account') r.overlay = accountMenu(ctx);
    return r;
  };

  var NAMES = { 'calendar-m1': 'calendarM1', 'profile-edit': 'profileEdit', 'announcement-form': 'announcementForm', 'closing': 'closingQueue', 'roster-check': 'rosterCheck', 'event-form': 'eventForm', 'setup-2fa': 'setup2fa', 'backup-codes': 'backupCodes', 'chapter': 'chapterSettings' };
  function render(ctx, id, st) {
    if (id === 'setup' || id === 'setup-home' || id === 'setup-exec' || (st && st.inSetup)) { var c2 = {}; for (var k1 in ctx) c2[k1] = ctx[k1]; c2.inSetup = true; ctx = c2; }
    var fn = S[NAMES[id] || id];
    if (!fn) fn = S.placeholder;
    var r = fn(ctx, st || {});
    return shell(ctx, pageWidth(id, r));
  }
  return { render: render, shell: shell, S: S, VH: VH, moreSheet: moreSheet, accountMenu: accountMenu, searchOverlay: searchOverlay, searchCount: searchCount, setSub: setSub, termTitle: termTitle, summaryCols: summaryCols, hideSummaryBtn: hideSummaryBtn, myStatus: myStatus, signupPeople: signupPeople, signupList: signupList, detailsPanel: detailsPanel, pagePanel: pagePanel, panelRows: panelRows, pageWidth: pageWidth, urgentBanner: urgentBanner, annAll: annAll, pageHead: pageHead, toneOf: toneOf, srchGroups: srchGroups, srchTypeChips: srchTypeChips, srchInclude: srchInclude, SRCH_ON: SRCH_ON, SRCH_TYPES: SRCH_TYPES, canChapter: canChapter, YOU_GROUPS: YOU_GROUPS, ntRow: ntRow, ntList: ntList, sheet: sheet, dialog: dialog, modal: modal, progAside: progAside, sortProg: sortProg, MEMBER_NAV: MEMBER_NAV, CHAPTER_NAV: CHAPTER_NAV, OFFICER_NAV: OFFICER_NAV, ADMIN_NAV: ADMIN_NAV, SYS_NAV: SYS_NAV };
})();
