/* Chapter settings, the audit log, the Google connection, the System page's boxes, the system admin's
   Admins and Settings, the Help page, tooltips and Report a bug
   (DESIGN.md › Layout). Every name, number, date and address is placeholder data. In the demo, buttons marked
   rs:<route>:<key>:<value> change that screen's state (demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  // Lucide icons these screens use that the shared set doesn't have (ISC licence, from lucide-icons/lucide main, 2026-12-04).
  var ICONS = window.ICONS;
  ICONS['type'] = '<path d="M12 4v16" /><path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2" /><path d="M9 20h6" />';
  ICONS['calendar-range'] = '<rect width="18" height="18" x="3" y="4" rx="2" /><path d="M16 2v4" /><path d="M3 10h18" /><path d="M8 2v4" /><path d="M17 14h-6" /><path d="M13 18H7" /><path d="M7 14h.01" /><path d="M17 18h.01" />';
  ICONS['id-card'] = '<path d="M16 10h2" /><path d="M16 14h2" /><path d="M6.17 15a3 3 0 0 1 5.66 0" /><circle cx="9" cy="11" r="2" /><rect x="2" y="5" width="20" height="14" rx="2" />';
  ICONS['cog'] = '<path d="M11 10.27 7 3.34" /><path d="m11 13.73-4 6.93" /><path d="M12 22v-2" /><path d="M12 2v2" /><path d="M14 12h8" /><path d="m17 20.66-1-1.73" /><path d="m17 3.34-1 1.73" /><path d="M2 12h2" /><path d="m20.66 17-1.73-1" /><path d="m20.66 7-1.73 1" /><path d="m3.34 17 1.73-1" /><path d="m3.34 7 1.73 1" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="12" r="8" />';

  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var ic = function (name) { return '<span class="set-ic">' + I(name, 16) + '</span>'; };
  var who = function (id) { return D.member(id); };
  var nm = function (id) { return U.name(who(id)); };
  var SEND = 'notifications@app.aposdsu.org', CALA = 'calendar@app.aposdsu.org', FILESA = 'files@app.aposdsu.org';
  function failFlash(ctx) { return U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' }); }
  function addBtnHead(text, act) { return U.btn(text, { size: 'sm', icon: 'plus', act: act }); }
  // Tablet and desktop: the small default button in the box header (Layout › Tablets); phones: full width under the box.
  function addBtnBelow(ctx, text, act) { return !isP(ctx) ? '' : '<div style="margin-top:12px">' + U.btn(text, { size: 'lg', icon: 'plus', full: true, act: act }) + '</div>'; }

  /* ---------- One settings frame for Chapter settings and the system admin's Settings (the Member settings layout) ---------- */
  var CH = { title: 'Settings', nav: 'chapter', home: 'chapter', groups: [
    ['general', 'General', 'settings', 'ch-general'], ['menu', 'Menu', 'panel-left', 'ch-menu'],
    ['terms', 'Terms', 'calendar-range', 'ch-terms'], ['types', 'Account types', 'users', 'ch-types'], ['fields', 'Profile fields', 'id-card', 'profile-fields'],
    ['checkin', 'Check-in', 'qr-code', 'ch-checkin'], ['money', 'Money', 'banknote', 'ch-money'], ['events', 'Events', 'calendar-check', 'ch-events'], ['requirements', 'Requirements', 'clipboard-list', 'req-settings'], ['positions', 'Treasurer and President', 'briefcase', 'ch-positions'], ['google', 'Google connection', 'link-2', 'ch-google']] };
  var SYS = { title: 'Settings', nav: 'sysset', home: 'sysset', sys: true, groups: [['alerts', 'Alerts', 'bell', 'ss-alerts'], ['uploads', 'Uploads', 'image', 'ss-uploads'], ['twostep', 'Two-step sign-in', 'key-round', 'ss-twostep']] };
  // With the messages switch on for anyone, Settings gains Messages.
  var SYSM = Object.assign({}, SYS, { groups: SYS.groups.concat([['messages', 'Messages', 'message-square', 'ss-messages']]) });
  window.CH_GROUPS = CH.groups; // members.js, remaining.js and requirements.js draw their Chapter settings sub-navigation from this
  // A group shows only to people with its permission: o.only / st.only (group labels, e.g. ['Terms']) keeps just those.
  function visible(cfg, only) { return only ? cfg.groups.filter(function (g) { return only.indexOf(g[1]) >= 0; }) : cfg.groups; }
  // o: { back, bar, deskFoot, overlay, toast, flash, lead, only }
  function frame(ctx, cfg, key, title, body, o) {
    o = o || {};
    var fl = o.flash ? o.flash + '<div class="set-gap"></div>' : '';
    var lead = o.lead ? '<p class="set-lead ad-lead">' + o.lead + '</p>' : '';
    if (!isP(ctx)) {
      // Chapter groups sit under You in the one Settings sub-navigation (DESIGN.md › Settings); the system admin's Settings keeps its own.
      var sub = cfg.sys ? '<nav class="set-sub" aria-label="' + esc(cfg.title) + '">' + visible(cfg, o.only).map(function (g) {
        return '<a href="#" class="nav-item' + (g[0] === key ? ' cur' : '') + '" data-go="' + g[3] + '"' + (g[0] === key ? ' aria-current="page"' : '') + '>' + I(g[2], 16) + '<span>' + g[1] + '</span></a>';
      }).join('') + '</nav>' : SCR.setSub(ctx, key, visible(cfg, o.only), o.warn);
      return { sys: !!cfg.sys, nav: cfg.nav, body: '<h1 class="t-page set-h1">' + esc(cfg.title) + '</h1><div class="set-cols">' + sub + '<div class="set-main"><h2 class="t-section set-h2">' + esc(title) + '</h2>' + lead + fl + body + (isD(ctx) ? o.deskFoot || '' : '') + '</div></div>', actionBar: isD(ctx) ? null : o.bar, overlay: o.overlay, toast: o.toast };
    }
    return { sys: !!cfg.sys, nav: cfg.nav, back: o.back || cfg.title, width: 'form', body: '<h1 class="t-page set-h1">' + esc(title) + '</h1>' + lead + fl + body, actionBar: o.bar, overlay: o.overlay, toast: o.toast };
  }
  function home(ctx, cfg, summaries, st) {
    var rows = visible(cfg, st.only).map(function (g, i) {
      var sm = summaries[g[0]];
      return U.row({ lead: ic(g[2]), title: g[1], meta: st.loading ? '<span class="skel" style="width:' + [70, 55, 65, 50][i % 4] + '%;margin-top:4px"></span>' : sm, link: true, go: g[3] });
    }).join('');
    return { sys: !!cfg.sys, nav: cfg.nav, width: 'form', body: '<h1 class="t-page set-h1">' + esc(cfg.title) + '</h1>' + U.box({ body: rows }), toast: st.toast };
  }
  function saveBtns(ctx, label, busy, saving, cancelGo, act) {
    var green = function (size, cls) { return U.btn(label, { v: 'primary', size: size, cls: cls, act: act || 'toast:Saved.', loading: saving, loadingText: busy }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: cancelGo }); };
    return { bar: green('bar', 'grow') + cancel('bar'), deskFoot: '<div class="btn-row" style="margin-top:24px">' + green('md') + cancel('md') + '</div>' };
  }
  // A confirmation: phone sheet with stacked buttons; tablet and desktop a 480px dialog.
  function confirmIt(ctx, o) {
    var body = (o.top || '') + '<p>' + o.text + '</p>' + (o.extra || '');
    var main = U.btn(o.loading ? o.loadingText : o.go, { v: o.green ? 'primary' : 'danger', size: isP(ctx) ? 'lg' : ctx.size === 'tablet' ? 'lg' : 'md', act: o.act || 'close-overlay', loading: o.loading, loadingText: o.loadingText });
    if (!isP(ctx)) return SCR.dialog(ctx, { title: o.title, body: body, foot: U.btn('Cancel', { act: 'close-overlay', size: ctx.size === 'tablet' ? 'lg' : 'md', attrs: { 'data-autofocus': '' } }) + main });
    return SCR.sheet(ctx, { title: o.title, body: body, foot: main + U.btn('Cancel', { act: 'close-overlay', size: 'lg' }), stack: true });
  }
  // A dialog that refuses, with one Close button.
  function refuse(ctx, title, body) {
    var close = U.btn('Close', { act: 'close-overlay', size: isD(ctx) ? 'md' : 'lg', attrs: { 'data-autofocus': '' } });
    return isP(ctx) ? SCR.sheet(ctx, { title: title, body: body, foot: close, stack: true }) : SCR.dialog(ctx, { title: title, body: body, foot: close });
  }
  function rowMenu(label, items, style) {
    return '<div class="menu open-in ad-menu" role="menu" aria-label="' + esc(label) + '" style="' + (style || '') + '">' + items.map(function (it) {
      if (it === '-') return '<div class="menu-div"></div>';
      return '<a href="#" class="menu-item' + (it[2] ? ' danger' : '') + '" role="menuitem" data-act="' + (it[1] || 'close-overlay') + '"><span>' + esc(it[0]) + '</span></a>';
    }).join('') + '</div>';
  }

  /* ================= Chapter settings ================= */
  var CH_SUM = { general: 'APO HQ · Pacific time', menu: '20 pages · 3 links', terms: 'Spring 2027 is current', types: 'Potential New Member, Active, Alumni', fields: '11 fields' /* as the Profile fields page lists: 9 built in, 2 the chapter's */, checkin: 'QR code, photo, typed code', events: 'Nothing extra turned on', requirements: 'Including events to come · email 14 days before', positions: 'Treasurer · No President chosen', money: 'Venmo @apo-sdsu', google: 'All three accounts connected' };
  window.CH_SUM = CH_SUM; // settings.js lists the Chapter group on phones with these
  // /chapter and /chapter/... redirect to /settings and /settings/chapter/... : on phones, the Settings list (You, then Chapter).
  S.chapterSettings = function (ctx, st) {
    st = st || {};
    if (!isP(ctx) || st.group) return S.chGeneral(ctx, st);
    return S.settingsHome(ctx, st);
  };

  // General. st.logo: placeholder | uploaded | uploading | small | notpng | notsquare ; st.badColor ; st.nameErr ; st.saving ; st.overlay: rmlogo
  S.chGeneral = function (ctx, st) {
    st = st || {};
    var logo = st.logo || 'placeholder', d = isD(ctx);
    var nameV = st.nameErr === 'long' ? 'Alpha Phi Omega San Diego' : st.nameErr === 'empty' ? '' : 'APO';
    var nameErr = st.nameErr === 'long' ? 'Keep the name to 24 characters or fewer.' : st.nameErr === 'empty' ? 'Enter the chapter’s name.' : null;
    var name = U.field({ label: 'Name', hint: 'HQ calls itself “' + esc(nameV || 'APO') + ' HQ” in the app bar and in emails. Keep it short so it fits the app bar. The sign-in page changes the next time HQ is updated.', inp: { value: nameV, state: nameErr ? 'error' : '' }, err: nameErr });
    // Address for replies. st.reply: 'empty' | 'bad'
    var rep = st.reply === 'bad' ? 'officers@aposdsu' : st.reply === 'empty' ? '' : 'officers@aposdsu.org';
    var reply = U.field({ label: 'Address for replies', opt: true, hint: 'When someone replies to an email from HQ, it goes here. Use one that several officers read, like a Google Group, so it doesn’t change with each term.', inp: { value: rep, ph: 'officers@yourchapter.org', state: st.reply === 'bad' ? 'error' : '' }, err: st.reply === 'bad' ? 'Enter an email address, like name@example.com.' : null }) +
      (st.reply === 'empty' ? '<div class="warn-line" style="margin:8px 0 0">' + I('circle-alert', 16) + '<span>Replies go to notifications@app.aposdsu.org, where nobody may read them.</span></div>' : '');
    // st.givers: a time zone where today is another day, which would change who can change permissions
    var refused = !st.givers ? '' : U.flash('danger', 'Only someone who can change permissions can choose Hawaii time now, because it’s a different day there and that changes who else can.', 'Ask an admin to do it.') + '<div style="height:16px"></div>';
    var tz = U.field({ label: 'Time zone', hint: 'Event times, due dates and the audit log use it.', inp: { value: st.givers ? 'Hawaii time' : st.overlay === 'tz' ? 'Mountain time (Denver)' : 'Pacific time (Los Angeles)', select: true } });
    var prev = logo === 'uploaded' || logo === 'notsquare' ? '<span class="logo-prev ad-logo">' + window.M1.logo(48, { k: 0.86, r: 6 / 28 }) + '</span>' : '<span class="logo-prev">' + U.mark(48) + '</span>';
    var under = { placeholder: 'Using the placeholder mark', uploaded: 'Your chapter’s logo', notsquare: 'Your chapter’s logo' }[logo];
    var logoCtl;
    if (logo === 'uploading') logoCtl = U.box({ body: U.fileRow({ name: 'apo-logo.png', uploading: '0.4 of 1.1 MB', pct: 36 }) });
    else if (logo === 'small' || logo === 'notpng') logoCtl = U.box({ body: U.fileRow({ name: logo === 'small' ? 'apo-logo-small.png' : 'apo-logo.jpg', bad: logo === 'small' ? 'This logo is 300 × 300 pixels. Choose one at least 512 × 512.' : 'Choose a PNG file. PNGs keep the logo’s transparent background.' }) });
    else logoCtl = '<div style="display:flex;gap:16px;align-items:center">' + prev + '<div><div class="btn-row">' + U.btn('Upload logo', { icon: 'upload', size: bsz(ctx), act: 'seq:rs:ch-general:logo:uploading~1200~rs:ch-general:logo:uploaded' }) + (logo === 'uploaded' || logo === 'notsquare' ? U.btn('Remove logo', { v: 'danger-outline', size: d ? 'sm' : 'md', act: 'rs:ch-general:overlay:rmlogo' }) : '') + '</div><div class="t-small muted" style="margin-top:8px">' + esc(under) + '</div></div></div>' +
      (logo === 'notsquare' ? '<div class="t-small muted" style="margin-top:8px">Your logo isn’t square, so HQ fits it inside the square.</div>' : '');
    var logoF = '<div class="field"><div class="f-label">Logo</div><div class="f-hint">A PNG with a transparent background, at least 512 × 512 pixels.</div>' + logoCtl + '</div>';
    var color = '<div class="field"><div class="f-label">Chapter color</div><div class="f-hint">Used only for the logo mark, the app icon and the installed app’s opening screen.</div><div style="display:flex;gap:8px;align-items:center"><label class="swatch ad-swatch" style="background:' + esc(st.color || '#003087') + '"><input type="color" class="sr-only" value="' + esc(st.color || '#003087') + '" aria-label="Choose a color" data-chcolor></label>' + U.input({ value: st.badColor ? '#00308' : st.color || '#003087', state: st.badColor ? 'error' : '', style: 'width:136px' }) + '</div>' +
      (st.badColor ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Enter a color like #003087.</span></div>' : '') +
      '<div class="strip" style="margin-top:12px">' + (logo === 'uploaded' || logo === 'notsquare' ? window.M1.logo(28, { k: 0.86, r: 6 / 28 }) : st.color ? U.mark(28).replace('class="mark"', 'class="mark" style="background:' + esc(st.color) + '"') : U.mark(28)) + '<span class="appname">APO HQ</span><span class="t-small muted" style="margin-left:auto">Preview</span></div><div class="t-small muted" style="margin-top:8px">HQ puts white or dark letters on the color, whichever is easier to read.</div></div>';
    var domV = st.domErr ? '@aposdsu' : st.overlay === 'domchange' ? 'newchapter.org' : st.overlay === 'domclear' ? '' : 'aposdsu.org';
    var domain = U.field({ label: 'Google Workspace domain', hint: 'The part after the @ in the chapter’s Google accounts. Position accounts must be on it.', inp: { value: domV, ph: 'yourchapter.org', state: st.domErr ? 'error' : '' }, err: st.domErr ? 'Enter a domain like yourchapter.org, without the @.' : null });
    var b = saveBtns(ctx, 'Save changes', 'Saving…', st.saving || logo === 'uploading', 'chapter');
    if (logo === 'uploading') { b = saveBtns(ctx, 'Uploading…', 'Uploading…', false, 'chapter'); b.bar = b.bar.replace('class="btn primary', 'disabled class="btn primary'); b.deskFoot = b.deskFoot.replace('class="btn primary', 'disabled class="btn primary'); }
    var overlay = st.overlay === 'rmlogo' ? confirmIt(ctx, { title: 'Remove the logo?', text: 'HQ shows the placeholder mark until you upload another.', go: 'Remove logo', act: 'rs:ch-general:logo:placeholder' })
      : st.overlay === 'tz' ? confirmIt(ctx, { title: 'Change the time zone to Mountain time?', text: '38 upcoming events keep the moment they start, so a 7:00 PM event will show as 8:00 PM. Scheduled announcements and blog posts also go out at the same moment, so check their times. Reminders and due dates follow the new time instead.', go: 'Change time zone', green: true, act: 'toast:Saved.' })
      : st.overlay === 'domchange' ? confirmIt(ctx, { title: 'Change the Google Workspace domain?', text: '3 position accounts are on @aposdsu.org. They keep working, but new position accounts must be on @newchapter.org.', go: 'Change domain', green: true, act: 'toast:Saved.' })
      : st.overlay === 'domclear' ? confirmIt(ctx, { title: 'Clear the Google Workspace domain?', text: '3 position accounts are on @aposdsu.org. They keep working, but nobody can set a position account until a domain is set.', go: 'Clear domain', green: true, act: 'toast:Saved.' }) : '';
    return frame(ctx, CH, 'general', 'General', refused + '<div class="form ad-form">' + name + reply + tz + logoF + color + domain + '</div>', { bar: b.bar, deskFoot: b.deskFoot, overlay: overlay, toast: st.toast === 'reply' ? U.toast('Saved. Replies go to officers@aposdsu.org.') : st.toast, warn: st.gbroken ? { google: ['danger', 'Sending account disconnected'] } : st.noTreasurer ? { positions: ['attention', 'No Treasurer chosen'] } : st.calCant ? { calendars: ['attention', 'Gamma Omicron can’t be read'] } : null });
  };

  // A "…" menu anchored to its button, so it sits 4px under it wherever the row is. items: [text, act, danger] or '-'.
  function anchoredMenu(btn, label, items, open, up) {
    return '<span class="sel-anchor ad-anchor">' + btn + (open ? '<div class="popover menu open-in ad-amenu' + (up ? ' up' : '') + '" role="menu" aria-label="' + esc(label) + '">' + items.map(function (it) {
      if (it === '-') return '<div class="menu-div"></div>';
      return '<a href="#" class="menu-item' + (it[2] ? ' danger' : '') + '" role="menuitem" data-act="' + (it[1] || 'close-overlay') + '"><span>' + esc(it[0]) + '</span></a>';
    }).join('') + '</div>' : '') + '</span>';
  }

  /* ---------- Menu (decided 2026-12-06, replaces Menu links): which pages everyone's menu shows, their order, and the chapter's links ----------
     st.hidden: pages hidden ('.'-separated keys) ; st.order, st.oorder: the member and officer pages' order ('.'-separated) ; st.menu: a page's … menu open
     The Links box keeps Menu links' states: st.empty ; st.added (Instagram) ; st.removed (Discord gone) ; st.overlay: add | edit | remove | menu ; st.err: url | long
     The demo changes this page's own drawing. The sidebar, tab bar and More are screens.js's, which keeps its own list. */
  // The groups of the menu (Kingsley, 2026-12-08): the top group (Home, then the member's own pages), Chapter and Officer.
  // Each reorders and hides within itself; nothing moves between groups.
  var MENU_PAGES = [['home', 'Home', 'house'], ['events', 'Events', 'calendar-days'], ['tasks', 'Requirements', 'list-checks'], ['owe', 'What I owe', 'wallet']];
  var MENU_CHAPTER = [['roster', 'Members', 'users'], ['leaderboards', 'Leaderboards', 'list-ordered'], ['files', 'Shared files', 'folder'], ['announcements', 'Announcements', 'megaphone'], ['blog', 'Blog', 'newspaper'], ['store', 'Store', 'shopping-bag']]; // Blog: built in milestone 4
  var MENU_OFFICER = [['closing', 'Closing queue', 'inbox'], ['free-time', 'Free time', 'calendar-clock'], ['requirements', 'Manage requirements', 'clipboard-list'], ['money', 'Money', 'banknote'], ['reports', 'Reports', 'chart-column'], ['group-email', 'Group email', 'mail'], ['ann-manage', 'Manage announcements', 'square-pen'], ['files-manage', 'Manage shared files', 'folder-cog'], ['members', 'Membership', 'user-plus'], ['groups', 'Groups and positions', 'network']];
  var KEEP = { members: true, groups: true }; // how people get their permissions, so they can move but never hide
  function ordered(list, order) { if (!order) return list.slice(); var by = {}; list.forEach(function (p) { by[p[0]] = p; }); return String(order).split('.').map(function (k) { return by[k]; }).filter(Boolean); }
  function moved(keys, i, by) { var k = keys.slice(), t = k[i]; k[i] = k[i + by]; k[i + by] = t; return k.join('.'); }
  var LINKS0 = [['Chapter website', 'https://aposdsu.org'], ['Discord', 'https://discord.gg/apo-sdsu-placeholder'], ['Service hour form', 'https://forms.gle/placeholder']];
  S.chMenu = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), hidden = String(st.hidden || '').split('.').filter(Boolean);
    var isHidden = function (k) { return hidden.indexOf(k) >= 0; };
    var hiddenWith = function (k, hide) { var h = hidden.filter(function (x) { return x !== k; }); if (hide) h.push(k); return h.join('.'); };
    var pages = ordered(MENU_PAGES.slice(1), st.order), chapterPages = ordered(MENU_CHAPTER, st.corder), officerPages = ordered(MENU_OFFICER, st.oorder);
    // The top group's shown pages after Home are the phone's tabs.
    var tabs = pages.filter(function (p) { return !isHidden(p[0]); }).slice(0, 3).map(function (p) { return p[0]; });
    function pageRow(p, i, list, key, ok) {
      var k = p[0], off = !!KEEP[k], shown = !isHidden(k);
      var keys = list.map(function (x) { return x[0]; });
      var note = off ? 'Always shown, to people with its permission' : key === 'order' && tabs.indexOf(k) >= 0 ? 'Phone tab' : '';
      var items = [];
      if (i > 0) items.push(['Move up', 'rsm:ch-menu:' + key + '=' + moved(keys, i, -1) + '|menu=|toast=Moved.']);
      if (i < list.length - 1) items.push(['Move down', 'rsm:ch-menu:' + key + '=' + moved(keys, i, 1) + '|menu=|toast=Moved.']);
      var open = st.menu === k;
      var more = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + p[1], size: d ? 'md' : 'lg', act: 'rs:ch-menu:menu:' + (open ? '' : k) });
      var sw = '<label class="ad-show' + (off ? ' is-off' : '') + '"' + (off ? '' : ' data-act="rsm:ch-menu:hidden=' + hiddenWith(k, shown) + '|toast=' + (shown ? 'Hidden from the menu.' : 'Shown in the menu.') + '"') + '><span>Show</span><span class="sw' + (shown ? ' on' : '') + '" role="switch" aria-checked="' + shown + '" aria-label="Show ' + esc(p[1]) + '"' + (off ? ' aria-disabled="true"' : '') + '></span></label>';
      // The handle: pressing it (Space, or a click) picks the page up; the arrow keys move it, and pressing again puts it down.
      var picked = st.picked === k;
      var grip = U.btn('', { v: 'icon', icon: 'grip-vertical', aria: 'Move ' + p[1] + '. Space picks it up, the arrow keys move it.', size: 'md', cls: 'ad-grip' + (picked ? ' is-picked' : ''), act: 'rs:ch-menu:picked:' + (picked ? '' : k),
        attrs: { id: 'grip-' + k, 'aria-pressed': String(picked), 'data-up': i > 0 ? 'rsm:ch-menu:' + key + '=' + moved(keys, i, -1) + '|menu=|toast=Moved.' : null, 'data-down': i < list.length - 1 ? 'rsm:ch-menu:' + key + '=' + moved(keys, i, 1) + '|menu=|toast=Moved.' : null } });
      return '<div class="row ad-mrow' + (picked ? ' is-picked' : '') + '">' + grip +
        '<span class="ad-mic">' + I(p[2], 16) + '</span><div class="row-main"><div class="row-title">' + esc(p[1]) + '</div>' + (note ? '<div class="row-meta">' + note + '</div>' : '') + '</div>' + sw + anchoredMenu(more, 'More for ' + p[1], items, open) + '</div>';
    }
    var home = '<div class="row ad-mrow"><span class="ad-grip-gap"></span><span class="ad-mic">' + I('house', 16) + '</span><div class="row-main"><div class="row-title">Home</div><div class="row-meta">Always first</div></div></div>';
    var shownN = pages.filter(function (p) { return !isHidden(p[0]); }).length + 1;
    var open = !!st.menu;
    var pagesBox = U.box({ title: 'Your pages', counter: shownN, body: home + pages.map(function (p, i) { return pageRow(p, i, pages, 'order'); }).join(''), cls: open && st.menu !== 'none' && pages.some(function (p) { return p[0] === st.menu; }) ? 'ad-open' : '' });
    var chapterBox = U.box({ title: 'Chapter', counter: chapterPages.filter(function (p) { return !isHidden(p[0]); }).length, body: chapterPages.map(function (p, i) { return pageRow(p, i, chapterPages, 'corder'); }).join(''), cls: chapterPages.some(function (p) { return p[0] === st.menu; }) ? 'ad-open' : '' });
    var officerBox = U.box({ title: 'Officer', counter: officerPages.filter(function (p) { return !isHidden(p[0]); }).length, body: officerPages.map(function (p, i) { return pageRow(p, i, officerPages, 'oorder'); }).join(''), cls: officerPages.some(function (p) { return p[0] === st.menu; }) ? 'ad-open' : '' });
    // The Links box (what was Menu links).
    // st.removed: removed links' names ('|'-separated; true is Discord) ; st.lorder: the links' order by name ; st.link: whose menu or form is open
    var gone = st.removed === true || st.removed === 'true' ? ['Discord'] : String(st.removed || '').split('|');
    var LINKS = LINKS0.filter(function (l) { return gone.indexOf(l[0]) < 0; }).concat(st.added ? [['Instagram', 'https://instagram.com/aposdsu']] : []);
    if (st.lorder) { var lo = String(st.lorder).split('|'); LINKS.sort(function (a, b) { return (lo.indexOf(a[0]) + 1 || 99) - (lo.indexOf(b[0]) + 1 || 99); }); }
    var lnames = LINKS.map(function (l) { return l[0]; }), lmove = function (i, step) { var c = lnames.slice(); c.splice(i + step, 0, c.splice(i, 1)[0]); return c.join('|'); };
    var linkWho = st.link || 'Discord';
    var linkRows = st.empty ? U.emptyRow('No links yet. Links show in every member’s menu, under Links.') : LINKS.map(function (l, i) {
      var lopen = st.overlay === 'menu' && l[0] === linkWho;
      var items = [['Edit', 'rs:ch-menu:overlay:edit']].concat(i > 0 ? [['Move up', 'rsm:ch-menu:overlay=|lorder=' + lmove(i, -1) + '|toast=Moved.']] : []).concat(i < LINKS.length - 1 ? [['Move down', 'rsm:ch-menu:overlay=|lorder=' + lmove(i, 1) + '|toast=Moved.']] : []).concat(['-', ['Remove…', 'rs:ch-menu:overlay:remove', true]]);
      var more = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + l[0], size: d ? 'md' : 'lg', act: lopen ? 'rs:ch-menu:overlay:' : 'rsm:ch-menu:overlay=menu|link=' + l[0] });
      return '<div class="row ad-row">' + U.av(null, 32, { icon: 'external-link' }) + '<div class="row-main"><div class="row-title">' + esc(l[0]) + '</div><div class="row-meta ad-ell">' + esc(l[1]) + '</div></div>' + anchoredMenu(more, 'More for ' + l[0], items, lopen, true) + '</div>';
    }).join('');
    var linksBox = U.box({ head: '<h2 class="t-section">Links</h2>' + (st.empty ? '' : U.counter(LINKS.length)), aside: !isP(ctx) ? addBtnHead('Add link', 'rs:ch-menu:overlay:add') : '', body: linkRows, cls: 'ad-relbox' + (st.overlay === 'menu' ? ' ad-open' : '') });
    var overlay = '';
    if (st.overlay === 'add' || st.overlay === 'edit') {
      var e = st.err;
      var form = U.field({ label: 'Name', hint: 'As it shows in the menu, like Discord.', inp: { value: st.overlay === 'edit' ? 'Discord' : e === 'long' ? 'The chapter’s Instagram, for photos' : e ? 'Instagram' : '', state: e === 'long' ? 'error' : st.overlay === 'add' && !e ? 'focus' : '' }, err: e === 'long' ? 'Keep the name to 30 characters or fewer.' : null }) +
        U.field({ label: 'Address', inp: { value: st.overlay === 'edit' ? 'https://discord.gg/apo-sdsu-placeholder' : e === 'url' ? 'instagram.com/aposdsu' : e ? 'https://instagram.com/aposdsu' : '', ph: 'https://', state: e === 'url' ? 'error' : '' }, err: e === 'url' ? 'Enter an address that starts with https:// or http://.' : null });
      var label = st.overlay === 'edit' ? 'Save link' : 'Add link';
      var green = U.btn(label, { v: 'primary', size: isP(ctx) || ctx.size === 'tablet' ? 'lg' : 'md', act: st.overlay === 'add' ? (e === 'url' ? 'rsm:ch-menu:overlay=|err=|added=true|toast=Link added. Members see it in their menu.' : 'rs:ch-menu:err:url') : 'rsx:ch-menu:overlay::Saved.' });
      var cancel = U.btn('Cancel', { act: 'close-overlay', size: isP(ctx) || ctx.size === 'tablet' ? 'lg' : 'md' });
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: st.overlay === 'edit' ? 'Edit link' : 'Add a link', body: '<div class="ad-dlgform">' + form + '</div>', foot: green + cancel, stack: true }) : SCR.dialog(ctx, { title: st.overlay === 'edit' ? 'Edit link' : 'Add a link', body: '<div class="ad-dlgform">' + form + '</div>', foot: cancel + green });
    }
    if (st.overlay === 'remove') overlay = confirmIt(ctx, { title: 'Remove ' + esc(linkWho) + ' from the menu?', text: 'Members stop seeing it in their menu.', go: 'Remove link', act: 'rsm:ch-menu:overlay=|removed=' + gone.concat([linkWho]).filter(Boolean).join('|') + '|toast=Removed.' });
    var body = pagesBox + chapterBox + officerBox + linksBox + addBtnBelow(ctx, 'Add link', 'rs:ch-menu:overlay:add');
    return frame(ctx, CH, 'menu', 'Menu', body, { lead: 'Pages move and hide within their group. Home is always first; on phones this group is the tabs at the bottom, and every page is in the menu.', overlay: overlay, toast: st.toast });
  };
  S.chLinks = function (ctx, st) { return S.chMenu(ctx, st); };

  /* ---------- Account types (feedback 2026-12-06: drawn in full, after Kingsley couldn't find how to add, change or delete one) ----------
     [name, name for more than one, builds on, place in the graduation order, members this term, id]. The order is the order of the tabs in Members. */
  // APO SDSU's seven, in the Members directory's tab order (Kingsley, 2026-12-09).
  var TYPES0 = [['Active', 'Actives', 'Potential New Member', '2nd', 52, 'active'], ['Potential New Member', 'PNMs', '', '1st', 18, 'pledge'], ['Associate', 'Associates', 'Potential New Member', '', 3, 'associate'], ['Half active', 'Half actives', 'Active', '', 6, 'half'], ['Leave of absence', 'Leave of absence', 'Active', '', 3, 'leave'], ['Bad standing', 'Bad standing', 'Active', '', 2, 'bad'], ['Alumni', 'Alumni', '', '3rd', 531, 'alumni']];
  var HONORARY = ['Honorary', 'Honorary members', '', '', 0, 'honorary'];
  var TYPE_BY = {}; TYPES0.concat([HONORARY]).forEach(function (t) { TYPE_BY[t[5]] = t; });
  // Deleting: refused while members have it this term or another type builds on it; otherwise confirmed.
  function typeDelete(ctx, id) {
    var t = TYPE_BY[id] || TYPE_BY.active;
    var on = TYPES0.filter(function (x) { return x[2] === t[0]; }).map(function (x) { return x[0]; });
    if (t[4] > 0 && !on.length) return refuse(ctx, t[0] + ' can’t be deleted', '<p>' + (t[4] === 1 ? '1 member has' : t[4] + ' members have') + ' it this term. Give them another status first.</p><p style="margin-top:12px"><a href="#" data-go="roster">See them in Members</a></p>');
    if (on.length) return refuse(ctx, t[0] + ' can’t be deleted', '<p>' + esc(on.length > 1 ? on.slice(0, -1).join(', ') + ' and ' + on[on.length - 1] + ' build on ' + t[0] + '. Change them first.' : on[0] + ' builds on ' + t[0] + '. Change it first.') + '</p>');
    return confirmIt(ctx, { title: 'Delete ' + t[0] + '?', text: 'Members who had it in past terms keep it in those terms’ records. Roles and feature switches given to it are taken away.', extra: '<div style="margin-top:16px">' + U.box({ body: U.row({ title: '2 roles: Event organiser, Service money' }) + U.row({ title: '1 feature switch: Blog' }) }) + '</div>', go: 'Delete account type', act: 'rsm:ch-types:overlay=|menu=|deleted=' + t[5] + '|toast=Deleted.' });
  }
  // st.empty ; st.added (Honorary, just made, at the end) ; st.deleted (an id) ; st.order ('.'-separated ids) ; st.menu (a type's … menu open) ; st.overlay: delete
  // st.stageAdded, st.stageMenu: the Graduation order section under the list (members.js)
  S.chTypes = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    var all = TYPES0.concat(st.added ? [HONORARY] : []).filter(function (t) { return t[5] !== st.deleted; });
    if (st.order) { var by = {}; all.forEach(function (t) { by[t[5]] = t; }); all = String(st.order).split('.').map(function (k) { return by[k]; }).filter(Boolean); }
    var ids = all.map(function (t) { return t[5]; });
    var editAct = function (t) { return 'rsm:ch-type:mode=edit|id=' + t[5] + '|err=|overlay='; };
    var menuFor = function (t, i) {
      var items = d ? [['Edit', editAct(t)]] : [];
      if (i > 0) items.push(['Move up', 'rsm:ch-types:order=' + moved(ids, i, -1) + '|menu=|toast=Moved.']);
      if (i < all.length - 1) items.push(['Move down', 'rsm:ch-types:order=' + moved(ids, i, 1) + '|menu=|toast=Moved.']);
      items.push('-', ['Delete…', 'rsm:ch-types:menu=|overlay=delete|del=' + t[5], true]);
      var open = st.menu === t[5];
      return anchoredMenu(U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + t[0], size: d ? 'md' : 'lg', act: 'rs:ch-types:menu:' + (open ? '' : t[5]) }), 'More for ' + t[0], items, open);
    };
    var add = 'rsm:ch-type:mode=new|id=|err=|overlay=';
    var listBody;
    if (d) {
      listBody = '<div class="tbl-wrap"><table class="tbl ad-types"><thead><tr><th>Account type</th><th>Builds on</th><th>Graduation order</th><th class="r">Members this term</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>' + all.map(function (t, i) {
        return '<tr><td><a href="#" class="strong" data-act="' + editAct(t) + '">' + esc(t[0]) + '</a></td><td>' + (t[2] ? esc(t[2]) : '<span class="muted">Nothing</span>') + '</td><td>' + (t[3] || '<span class="muted">Not in it</span>') + '</td>' +
          '<td class="r"><a href="#" data-go="roster">' + t[4] + '</a></td><td class="r ad-tmore">' + menuFor(t, i) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    } else {
      listBody = all.map(function (t, i) {
        return '<div class="row ad-row">' + U.av(null, 32, { icon: 'users' }) + '<a href="#" class="row-main ad-rowlink" data-act="' + editAct(t) + '"><div class="row-title">' + esc(t[0]) + '</div><div class="row-meta">' + (t[2] ? 'Builds on ' + esc(t[2]) + ' · ' : '') + (t[4] === 1 ? '1 member' : t[4] + ' members') + ' this term</div></a>' + menuFor(t, i) + '</div>';
      }).join('');
    }
    var list = st.empty
      ? U.box({ body: U.empty({ icon: 'users', title: 'No account types yet', text: 'Add the kinds of member your chapter has, like Potential New Member, Active and Alumni.', btn: U.btn('New account type', { size: bsz(ctx), icon: 'plus', act: add }) }) })
      : U.box({ head: '<h2 class="t-section">Account types</h2>' + U.counter(all.length), aside: !isP(ctx) ? addBtnHead('New account type', add) : '', body: listBody, cls: st.menu ? 'ad-open' : '' }) + addBtnBelow(ctx, 'New account type', add);
    var stages = window.MB && !st.empty ? window.MB.stagesSection(ctx, st) : '';
    var overlay = st.overlay === 'delete' ? typeDelete(ctx, st.del) : '';
    return frame(ctx, CH, 'types', 'Account types', list + stages, { lead: 'The order here is the order of the tabs in Members.', overlay: overlay, toast: st.toast, only: st.only });
  };
  // The Graduation order page is this group, opened at its section.
  S.stages = function (ctx, st) { st = st || {}; return S.chTypes(ctx, { stageMenu: st.menu, stageAdded: st.added, toast: st.toast }); };
  // An account type. st.mode: new | edit ; st.id: active (to start) | pledge | associate | alumni | honorary ; st.err: loop | name ; st.overlay: refuse | builds | delete
  var TYPE = { active: ['Active', 'Actives', 'Potential New Member'], pledge: ['Potential New Member', 'PNMs', 'Nothing'], associate: ['Associate', 'Associates', 'Potential New Member'], half: ['Half active', 'Half actives', 'Active'], alumni: ['Alumni', 'Alumni', 'Nothing'], honorary: ['Honorary', 'Honorary members', 'Nothing'] };
  // What a type inherits: everything set for the type it builds on and the types that one builds on (Chapter settings › Account types › Builds on).
  function chainOf(parent) { var out = [], n = parent; while (n && n !== 'Nothing') { out.push(n); var t = TYPES0.filter(function (x) { return x[0] === n; })[0]; n = t && t[2] ? t[2] : ''; } return out; }
  function chainLine(parent) {
    var c = chainOf(parent); if (!c.length) return '';
    var names = c.length > 1 ? c.slice(0, -1).join(', ') + ' and ' + c[c.length - 1] : c[0];
    return '<p class="t-small muted ad-chain" style="margin-top:8px">Also gets everything set for ' + esc(names) + ': ' + (c.length > 1 ? 'their' : 'its') + ' roles, required amounts, dues amounts, and what’s meant for ' + (c.length > 1 ? 'them' : 'it') + ', like announcements, tasks, events and calendars.</p>';
  }
  var DEL_OF = { active: 'refuse', pledge: 'refuse', associate: 'refuse', half: 'refuse', alumni: 'refuse', honorary: 'delete' };
  S.chType = function (ctx, st) {
    st = st || {};
    var isNew = st.mode === 'new', e = st.err;
    var id = TYPE[st.id] ? st.id : e === 'loop' ? 'pledge' : 'active', ty = TYPE[id];
    var builds = e === 'loop' ? 'Active' : st.builds ? st.builds : isNew ? 'Nothing' : ty[2];
    var form = U.field({ label: 'Name', inp: { value: isNew ? (e === 'name' ? 'Active' : '') : ty[0], state: e === 'name' ? 'error' : isNew ? 'focus' : '' }, err: e === 'name' ? 'There’s already an account type called Active.' : null }) +
      U.field({ label: 'Name for more than one', hint: 'For the tabs in Members.', inp: { value: isNew ? (e === 'name' ? 'Actives' : '') : ty[1] } }) +
      U.field({ label: 'Builds on', hint: 'Gets everything the type it builds on has. You can change an amount for this type, but nothing can be taken away.', inp: { value: builds, select: true, state: e === 'loop' ? 'error' : '' }, err: e === 'loop' ? 'Active builds on Potential New Member already, so Potential New Member can’t build on Active. Choose another type.' : null }) +
      (e ? '' : chainLine(builds));
    var b = saveBtns(ctx, isNew ? 'Create account type' : 'Save changes', isNew ? 'Creating…' : 'Saving…', false, 'ch-types', isNew ? 'rsm:ch-types:added=true|toast=Account type created.' : 'rsm:ch-types:toast=Saved.');
    var del = isNew ? '' : '<div class="ad-del">' + U.btn('Delete account type…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:ch-type:overlay:' + DEL_OF[id] }) + '</div>';
    // Changing what a saved type builds on: the confirmation names what changes for its members (st.overlay: changes).
    var change = confirmIt(ctx, { green: true, title: 'Change what ' + ty[0] + ' builds on?', text: 'Its ' + (TYPE_BY[id] || [])[4] + ' members get what ' + esc(builds) + ' has instead of what ' + esc(ty[2]) + ' has. Amounts set for ' + esc(ty[0]) + ' itself stay.', go: 'Save changes', act: 'rsm:ch-types:overlay=|toast=Saved.',
      extra: '<div style="margin-top:16px">' + U.box({ body: (st.overpaid ? ['Required amounts: Service 15h → 10h', 'Dues: $85.00 → $0.00'] : ['Required amounts: Service 10h → 15h']).concat(['Roles: 1 added, 1 no longer given', 'What’s meant for them: 4 announcements, 2 calendars']).map(function (r) { return U.row({ title: esc(r) }); }).join('') }) + '</div>' +
        // Lowering dues below what someone has paid still saves, and says so (Chapter settings › Account types › Builds on).
        (st.overpaid ? '<div style="margin-top:16px">' + U.flash('attention', '6 half actives have paid more toward Spring 2027 dues than they’ll owe, up to $85.00 more. It still saves, and their dues show as paid in full. The Treasurer can give back the difference outside HQ and change those payments to match.') + '</div>' : '') });
    var overlay = st.overlay === 'changes' ? change : st.overlay ? typeDelete(ctx, id) : '';
    return frame(ctx, CH, 'types', isNew ? 'New account type' : ty[0], '<div class="form ad-form">' + form + '</div>' + (isD(ctx) ? '' : del), { back: 'Account types', bar: b.bar, deskFoot: b.deskFoot + (isD(ctx) ? del : ''), overlay: overlay, toast: st.toast });
  };

  // Profile fields: members.js draws the group (Members and access › Profile fields).
  S.chFields = function (ctx, st) { return S.profileFields(ctx, st); };

  // Start a new term (DESIGN.md › Chapter settings › Start a new term). [key, group, position, person, reason it starts unticked]
  var TS_POS = [['p0', 'Executive Board', 'President', 'Diego Flores'], ['p1', 'Executive Board', 'VP Service', 'Priya Raman'], ['p2', 'Executive Board', 'VP Fellowship', 'Hannah Park'], ['p3', 'Executive Board', 'VP Leadership', 'am'], ['p4', 'Executive Board', 'Secretary', 'Alex Kim'],
    ['', 'Executive Board', 'Treasurer', 'Grace Liu and Ethan Nguyen, named for Fall 2027'], ['p5', 'Executive Board', 'Parliamentarian', 'Marcus Brown', 'Alumni in Fall 2027'], ['p6', 'Executive Board', 'Historian', 'Jordan Lee'],
    ['p7', 'Fellowship Committee', 'Fellowship Chair', 'sg'], ['p8', 'Fellowship Committee', 'Social Lead', 'Noah Williams'], ['p9', 'Fellowship Committee', 'Social Lead', 'Grace Liu'], ['p10', 'Membership Committee', 'Potential New Member Educator', 'Ethan Nguyen'], ['p11', 'Membership Committee', 'Recruitment Chair', 'Grace Liu'],
    ['p12', 'Leadership Committee', 'Leadership Chair', 'am'], ['p13', 'Leadership Committee', 'Workshop Lead', 'Hannah Park'], ['p14', 'Leadership Committee', 'Retreat Lead', 'Marcus Brown', 'Alumni in Fall 2027'], ['p15', 'Finance Committee', 'Fundraising Chair', 'Jordan Lee'], ['p16', 'Finance Committee', 'Store Manager', 'Noah Williams'], ['p17', 'Finance Committee', 'Budget Lead', 'Alex Kim'],
    ['p18', 'Service Committee', 'Service Chair', 'sg'], ['p19', 'Service Committee', 'Project Lead', 'Noah Williams'], ['p20', 'Service Committee', 'Project Lead', 'Grace Liu'], ['p21', 'Service Committee', 'Campus Liaison', 'Alex Kim']];
  var TS_ROLES = [['r0', 'Executive board', 'Group: Executive Board'], ['r1', 'Event organiser', 'Group: Executive Board'], ['r2', 'Event organiser', 'Position: Service Chair'], ['r3', 'Event organiser', 'Given to Alex Kim', 'Roles given to one person start unticked.'], ['r4', 'Treasurer money', 'Position: Treasurer'], ['r5', 'Chair', 'Position: Service Chair'], ['', 'Chair', 'Position: Fellowship Chair, already given for Fall 2027']];
  var TS_REQS = [['q0', 'Service', 'Hours · Potential New Member 10h · Active 15h'], ['q1', 'Fellowship', 'Count · Potential New Member 4 · Active 6'], ['q2', 'Leadership', 'Count · Active 2'], ['q3', 'Chapter meetings', 'Percentage of events · Potential New Member 75% · Active 75%'], ['q4', 'Interviews', 'Counter only']];
  var TS_START = ['p5', 'p14', 'r3']; // unticked to start
  // st.unnamed: nobody is named for Treasurer yet, so last term's two are listed (t0, t1)
  // st.off: what's unticked, as "p5,p14" ; st.reviewed ; st.ro: parts that are read only, "positions,roles,requirements" ; st.err: conflict | started ; st.wait ; st.loading ; st.saving ; st.nostatus
  // st.moved: the requirements went early, when the term was made current ; st.handed: Treasurer's hand-over is done and nobody is left
  // st.done: reviewed | unreviewed | current | late | dates (the term has started: a record)
  S.chStart = function (ctx, st) {
    st = st || {};
    var POS = !st.unnamed ? TS_POS : TS_POS.reduce(function (l, p) { return l.concat(p[0] ? [p] : [['t0', p[1], p[2], 'Maya Chen'], ['t1', p[1], p[2], 'Ethan Nguyen']]); }, []);
    var done = st.done, ro = st.err === 'started' ? ['positions', 'roles', 'requirements'] : String(st.moved ? 'requirements' : st.ro || '').split(','), off = st.off != null ? String(st.off).split(',').filter(Boolean) : TS_START;
    var who = function (x) { return x.length === 2 ? U.name(D.member(x)) : x; };
    var sm = isD(ctx) ? 'sm' : 'md';
    var note = function (t) { return '<p class="ts-note t-small muted">' + t + '</p>'; };
    var line = function (icon, sr, title, meta) { return '<div class="row ts-row">' + I(icon, 16) + '<div class="row-main"><div class="row-title">' + (sr ? '<span class="sr-only">' + sr + ': </span>' : '') + esc(title) + '</div><div class="row-meta">' + esc(meta) + '</div></div></div>'; };
    var item = function (part, key, title, meta) {
      var on = off.indexOf(key) < 0;
      if (done) return line(on ? 'check' : 'minus', on ? 'Carried over' : 'Left out', title, meta);
      if (ro.indexOf(part) >= 0) return line(on ? 'check' : 'minus', on ? 'Carries over' : 'Doesn’t carry over', title, meta);
      var to = on ? off.concat([key]) : off.filter(function (k) { return k !== key; });
      return '<label class="row ts-row" data-act="rs:ch-start:off:' + to.join(',') + '"><span class="cb' + (on ? ' on' : '') + '" role="checkbox" aria-checked="' + on + '" aria-label="' + esc(title + ', ' + meta) + '">' + (on ? I('check', 16) : '') + '</span><div class="row-main"><div class="row-title">' + esc(title) + '</div><div class="row-meta">' + esc(meta) + '</div></div></label>';
    };
    var lead = done ? { reviewed: 'HQ started it on Mon, Aug 23 at 11:45 PM, with the choices Priya Raman saved on Mar 15.', unreviewed: 'HQ started it on Mon, Aug 23 at 11:45 PM.', current: 'It started when Priya Raman made it the current term, on Fri, May 21 at 10:02 AM.', late: 'It started when Priya Raman created it, on Wed, Aug 25 at 9:30 AM.', dates: 'It started when Priya Raman changed its dates, on Fri, Aug 20 at 9:30 AM.' }[done]
      : st.err === 'started' ? '' : st.moved ? 'HQ carries the rest over from Spring 2027 just before Fall 2027 starts on Tue, Aug 24. Nothing else changes until then.' : 'HQ carries these over from Spring 2027 just before Fall 2027 starts on Tue, Aug 24. Nothing changes until then.' + (st.reviewed ? ' Priya Raman reviewed this on Mar 15 at 4:12 PM.' : '');
    if (st.again) lead = lead.replace('Spring 2027', 'Summer 2027') + ' Priya Raman reviewed this on Mar 15 at 4:12 PM.';
    var title = st.wait ? 'What carries over to Spring 2028' : done ? 'What carried over to Fall 2027' : 'What carries over to Fall 2027';
    // st.before: the term was already under way when the feature was switched on, so nothing carried over
    if (st.before) return frame(ctx, CH, 'terms', st.before === 'hand' ? 'What carries over to Fall 2027' : 'What carried over to Spring 2027', U.box({ title: 'Set it up', body: (st.before === 'hand' ? [['briefcase', 'Assign positions', '2 of 24 filled', 'rsm:groups-assign:term=next'], ['key-round', 'Give roles', 'None for Fall 2027', 'rsm:permissions:tab=grants|term=Fall 2027'], ['clipboard-list', 'Set requirements', 'None for Fall 2027', 'go:requirements'], ['users', 'Set statuses', '614 members have none', 'go:roster'], ['wallet', 'Set dues', 'Not set for Fall 2027', 'go:money-dues-form'], ['banknote', 'Set budgets', 'None for Fall 2027', 'go:money']]
      : [['briefcase', 'Assign positions', '21 of 24 filled', 'rsm:groups-assign:term='], ['check', 'Give roles', 'Done', 'rsm:permissions:tab=grants'], ['check', 'Set requirements', 'Done', 'go:requirements'], ['users', 'Set statuses', '12 members have none', 'go:roster'], ['check', 'Set dues', 'Done', 'go:money-dues-form'], ['banknote', 'Set budgets', 'None for Spring 2027', 'go:money']]).map(function (r) { return U.row({ lead: ic(r[0]), title: r[1], meta: r[2], link: true, act: r[3] }); }).join('') }), { back: 'Terms', lead: st.none ? { first: 'Nothing carries over to Fall 2027, because no term before it has anything set up yet. Set up what’s missing here, before it starts on Tue, Aug 24.', deleted: 'Nothing carries over to Fall 2027, because the term before it was deleted. Set up what’s missing here, before it starts on Tue, Aug 24.' }[st.none] : st.before === 'hand' ? 'Nothing carries over to Fall 2027. That was chosen when HQ began doing this. Set up what’s missing here, before it starts on Tue, Aug 24.' : 'Nothing carried over to Spring 2027, because it was already under way when HQ began doing this. Set up what’s missing here.' });
    if (st.wait) return frame(ctx, CH, 'terms', title, U.box({ body: U.empty({ icon: 'calendar-range', title: 'Fall 2027 starts first', text: 'What carries over to Spring 2028 shows here once Fall 2027 has started, on Aug 24.' }) }), { back: 'Terms' });
    var gap = '<div style="height:24px"></div>', smallBtn = function (t, act) { return { extra: '<div style="margin-top:8px">' + U.btn(t, { size: sm, act: act }) + '</div>' }; };
    if (st.loading) return frame(ctx, CH, 'terms', title, ['Positions', 'Roles given', 'Requirements', 'Statuses'].map(function (t) { return U.box({ title: t, body: U.skelRows(3) }); }).join(gap), { back: 'Terms', lead: lead });
    var allow = { positions: 'manage groups and positions', roles: 'change permissions', requirements: 'set requirements' };
    var intro = function (part, t) { return part === 'requirements' && st.moved ? note('These carried over on Mar 15, when Priya Raman made Fall 2027 current. Change them in <a href="#" data-go="requirements">Manage requirements</a>.') : done || st.err === 'started' ? '' : note(ro.indexOf(part) >= 0 ? 'People who can ' + allow[part] + ' choose these.' : t); };
    // Rows under group headings; in the record, what was left out comes last under its own heading.
    var kept = function (k) { return !done || !k || off.indexOf(k) < 0; }, head2 = function (t) { return '<div class="pick-h">' + esc(t) + '</div>'; };
    var posRow = function (p) { return p[0] ? item('positions', p[0], p[2], who(p[3]) + (p[4] ? ' · ' + p[4] : '')) : st.handed ? line('minus', '', p[2], 'Nobody. The hand-over to Fall 2027 is done.') : line('user-check', '', p[2], p[3]); };
    var g0 = '', posRows = POS.filter(function (p) { return kept(p[0]); }).map(function (p) { var h = p[1] !== g0 ? head2(p[1]) : ''; g0 = p[1]; return h + posRow(p); }).join('');
    var cut = function (list, fn) { var l = done ? list.filter(function (x) { return !kept(x[0]); }) : []; return l.length ? head2('Left out') + l.map(fn).join('') : ''; };
    var roleRow = function (r) { return !r[0] ? line('user-check', '', r[1], r[2]) : item('roles', r[0], r[1], r[2] + (r[3] && !done ? '. ' + r[3] : '')); }, reqRow = function (q) { return item('requirements', q[0], q[1], q[2]); };
    var n = POS.filter(function (p) { return p[0]; }), nOn = n.filter(function (p) { return off.indexOf(p[0]) < 0; }).length;
    var noExec = !done && !POS.some(function (p) { return p[1] === 'Executive Board' && (!p[0] || off.indexOf(p[0]) < 0); });
    var pad = function (h) { return '<div class="ts-pad">' + h + '</div>'; };
    var pos = U.box({ title: 'Positions', aside: '<span class="tnum">' + nOn + ' of ' + n.length + (done ? ' carried on' : ' carry on') + '</span>', body: intro('positions', 'Untick anyone who’s leaving. To put someone new in, name them in <a href="#" data-act="rsm:groups-assign:term=next">Assign positions</a>, and they replace whoever is here.') +
      (noExec ? pad(U.flash('attention', 'Nobody on the executive board carries on, so Fall 2027 starts with no officers.')) : '') + posRows + cut(n, posRow) + '<p class="ts-end t-small muted">Nobody ' + (done ? 'held' : 'holds') + ' Mentorship Lead, Sponsorship Lead or Publicity, so they ' + (done ? 'started' : 'start') + ' empty.</p>' });
    var roles = U.box({ title: 'Roles given', body: intro('roles', 'What each position, group and person can do beyond every member. They’re added to any role already given for Fall 2027, so untick one that shouldn’t carry over.') + TS_ROLES.filter(function (r) { return kept(r[0]); }).map(roleRow).join('') + cut(TS_ROLES, roleRow) });
    var reqs = U.box({ title: 'Requirements', body: intro('requirements', 'Their required amounts come with them. Adjustments for one member don’t.') + TS_REQS.filter(function (r) { return kept(r[0]); }).map(reqRow).join('') + cut(TS_REQS, reqRow) });
    var counts = { active: 51, alumni: st.nostatus ? 530 : 532 };
    var stat = U.box({ title: 'Statuses', aside: '<span class="tnum">615 members</span>', body: (done ? '' : note('Everyone keeps the status they have when ' + (st.again ? 'Summer' : 'Spring') + ' 2027 ends. Starting a term doesn’t graduate anyone.')) +
      (st.nostatus ? pad(U.flash('attention', done ? '2 members have no status in Fall 2027.' : '2 members have no status, so they start Fall 2027 without one.')) + ['Nina Shah', 'Omar Haddad'].map(function (x) { return U.row({ title: x, meta: 'No status', right: U.btn('Set status', { size: sm, go: 'profile', aria: 'Set status for ' + x }) }); }).join('') : '') +
      TYPES0.map(function (t) { return '<div class="row ts-count"><span>' + esc(t[0]) + '</span><span class="tnum">' + (counts[t[5]] || t[4]) + '</span></div>'; }).join('') + '<p class="ts-end t-small muted">Marcus Brown ' + (done ? 'was already set to Alumni for Fall 2027, and stayed so.' : 'is already set to Alumni for Fall 2027, and stays so.') + '</p>' });
    var todo = done ? U.box({ title: 'Left to do', body: [['graduation-cap', 'Graduate members', '18 Potential New Members', 'roster'], ['users', 'Assign positions', '5 have nobody', 'groups-assign'], ['wallet', 'Set dues', 'Not set for Fall 2027', 'money-dues-form'], ['banknote', 'Set budgets', 'None for Fall 2027', 'money']].map(function (r) { return U.row({ lead: ic(r[0]), title: r[1], meta: r[2], link: true, go: r[3] }); }).join('') }) + gap : '';
    // st.err 'source': it carries over from another term than the page listed ; st.again: loaded after that, and reviewed before it
    var flash = st.err === 'gone' ? U.flash('danger', 'This changed after you opened it. The term before Fall 2027 was deleted, so nothing carries over. Your choices weren’t saved.', null, smallBtn('Load the latest', 'rsm:ch-start:err=|before=hand|none=deleted')) : st.err === 'source' ? U.flash('danger', 'This changed after you opened it. Fall 2027 carries over from Summer 2027 now. Your choices weren’t saved.', null, smallBtn('Load the latest', 'rsm:ch-start:err=|again=true')) :
      st.again ? U.flash('attention', 'This was reviewed with what Spring 2027 had. Fall 2027 carries over from Summer 2027 now, so review it again.') : done === 'unreviewed' ? U.flash('attention', 'Nobody reviewed this, so last term’s officers carried on.', 'Someone who should have left may still have a position.', smallBtn('Assign positions', 'rsm:groups-assign:term=')) :
      st.err === 'conflict' ? U.flash('danger', 'Priya Raman saved this at 4:12 PM, after you opened it. Your choices weren’t saved.', null, smallBtn('Load the latest', 'rsm:ch-start:err=|off=|reviewed=true')) :
      st.err === 'started' ? U.flash('danger', 'Fall 2027 has started, so this can’t change anymore.', null, smallBtn('See what carried over', 'rsm:ch-start:err=|done=reviewed')) : null;
    var b = done || st.err === 'started' ? {} : saveBtns(ctx, 'Save choices', 'Saving…', !!st.saving, 'ch-terms', 'rst:ch-terms:reviewed:true|' + (st.moved ? 'Saved. The rest starts on Aug 24.' : 'Saved. Fall 2027 starts with these on Aug 24.'));
    var after = done ? '' : '<p class="t-small muted" style="margin-top:16px">Dues, fees, budgets, tasks and credit don’t carry over. What someone still owes stays on their account.</p>';
    return frame(ctx, CH, 'terms', title, todo + pos + gap + roles + gap + reqs + gap + stat + after, { back: 'Terms', lead: lead, flash: flash, bar: b.bar, deskFoot: b.deskFoot, toast: st.toast });
  };

  // Terms. st.near (a term starts within 14 days, not reviewed) ; st.last (nothing after the last term: soon | ended) ; st.reviewed ; st.empty ; st.nocurrent ; st.noNext (Fall 2027 not made yet, or deleted)
  var TERMS0 = [['Fall 2027', 'Aug 24 – Dec 17, 2027'], ['Spring 2027', 'Jan 26 – May 14, 2027', true], ['Fall 2026', 'Aug 24 – Dec 18, 2026'], ['Spring 2026', 'Jan 21 – May 16, 2026']];
  S.chTerms = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), TERMS = st.noNext ? TERMS0.slice(1) : TERMS0;
    var body = st.empty
      ? U.box({ body: U.empty({ icon: 'calendar-range', title: 'No terms yet', text: 'Add the term you’re in now, then make it current.', btn: U.btn('New term', { size: bsz(ctx), icon: 'plus', act: 'rs:ch-term:mode:new' }) }) })
      : U.box({ head: '<h2 class="t-section">Terms</h2>' + U.counter(TERMS.length), aside: !isP(ctx) ? addBtnHead('New term', 'rs:ch-term:mode:new') : '', body: TERMS.map(function (t) {
        return U.row({ title: esc(t[0]), meta: esc(t[1]), extra: t[0] === 'Fall 2027' ? '<div class="row-meta">' + (st.reviewed ? 'Reviewed Mar 15' : 'Not reviewed yet') + '</div>' : '', right: t[2] && !st.nocurrent ? U.lbl('accent', 'Current') : '', link: true, act: t[2] ? (st.nocurrent ? 'rsm:ch-term:mode=edit|notcur=true|first=|overlay=' : 'rs:ch-term:mode:current') : 'rsm:ch-term:mode=edit|notcur=|first=|overlay=' });
      }).join('') }) + addBtnBelow(ctx, 'New term', 'rs:ch-term:mode:new');
    var flash = st.nocurrent ? U.flash('attention', 'No term is current, so requirements are empty. Open the term you’re in and make it current.') : null;
    var tb = function (t, act) { return { extra: '<div style="margin-top:8px">' + U.btn(t, { size: isD(ctx) ? 'sm' : 'md', act: act }) + '</div>' }; };
    if (st.near) flash = U.flash('attention', 'Fall 2027 starts on Tue, Aug 24, and nobody has reviewed what carries over.', null, tb('Review it', 'rs:ch-start:err:'));
    if (st.last) flash = U.flash('attention', st.last === 'ended' ? 'Spring 2027 ended on Fri, May 14, and there’s no term after it. Only admins have their permissions.' : 'Spring 2027 ends on Fri, May 14, and there’s no term after it. Only admins have their permissions until the next one starts.', null, tb('New term', 'rs:ch-term:mode:new'));
    return frame(ctx, CH, 'terms', 'Terms', body, { flash: flash, toast: st.toast && !/^</.test(st.toast) ? U.toast(st.toast) : st.toast, only: st.only });
  };

  // A term. st.mode: new | edit ; st.err: dates | overlap | name ; st.overlay: current | lastday | delete | refuse ; st.datesOnly ; st.cur (this is the current term) ; st.notcur (Spring 2027 while no term is current)
  S.chTerm = function (ctx, st) {
    st = st || {};
    var isNew = st.mode === 'new', cur = !!st.cur || st.mode === 'current', e = st.err, dis = st.datesOnly ? 'disabled' : '';
    var spring = cur || !!st.notcur;
    var title = isNew ? 'New term' : spring ? 'Spring 2027' : 'Fall 2027';
    var first = isNew ? (e ? 'Aug 24, 2027' : '') : spring ? (st.overlay === 'outside' || st.givers ? 'Mar 22, 2027' : 'Jan 26, 2027') : st.overlay === 'startdates' ? 'Aug 20, 2027' : 'Aug 24, 2027';
    var last = isNew ? (e === 'dates' ? 'Aug 20, 2027' : e === 'overlap' ? 'Dec 17, 2027' : e ? 'Dec 17, 2027' : '') : spring ? (st.overlay === 'lastday' ? 'May 8, 2027' : 'May 14, 2027') : 'Dec 17, 2027';
    if (e === 'overlap') first = 'May 10, 2027';
    var lastErr = e === 'dates' ? 'Enter a last day after the first day.' : e === 'overlap' ? 'These dates overlap Spring 2027 (Jan 26 – May 14, 2027). Choose dates outside it.' : null;
    var tipLast = '<span class="ad-tipwrap">' + U.btn('', { v: 'icon', icon: 'info', aria: 'About Last day', size: 'sm', cls: 'ad-info' }) + '</span>';
    var carry = isNew || spring || st.datesOnly ? '' : U.box({ body: U.row({ lead: ic('calendar-range'), title: 'What carries over from Spring 2027', meta: st.started ? 'Started Aug 23' : st.reviewed ? 'Reviewed by Priya Raman, Mar 15' : 'Not reviewed yet', link: true, go: 'ch-start' }) });
    var form = carry + (st.datesOnly ? '<p class="set-lead ad-lead">You can change this term’s dates.</p>' : '') +
      U.field({ label: 'Name', inp: { value: isNew ? (e === 'name' ? 'Spring 2027' : e ? 'Fall 2027' : '') : title, ph: 'Spring 2027', state: e === 'name' ? 'error' : dis }, err: e === 'name' ? 'There’s already a term called Spring 2027.' : null }) +
      '<div class="ad-dates">' + U.field({ label: 'First day', inp: { value: first, ph: 'mm/dd/yyyy', state: e === 'overlap' ? 'error' : '' } }) +
      U.field({ label: 'Last day', inp: { value: last, ph: 'mm/dd/yyyy', state: lastErr ? 'error' : '' }, err: lastErr }) + '</div><div class="f-hint ad-under">Officers have their permissions from the first day to the end of the last, unless a hand-over moves them sooner. Between terms, only admins have theirs.</div>' +
      '<div class="field' + (st.datesOnly || cur ? ' ad-dis' : '') + '">' + U.check(cur || st.overlay === 'current' || !!st.first, 'This is the current term', cur && !st.datesOnly ? null : 'Only one term is current. Requirements use it, and so does everything else between terms.', st.datesOnly || cur ? null : st.notcur ? 'rs:ch-term:first:' + (st.first ? '' : 'true') : 'rs:ch-term:overlay:current') + '</div>' +
      (cur && !st.datesOnly ? '<p class="t-small muted ad-why">To change it, open another term and make that one current.</p>' : ''); // under the box, not dimmed with it
    // No term includes today: being current gives nobody their permissions.
    if (st.ahead) form += '<div style="margin-top:12px">' + U.flash('attention', 'Only admins have their permissions until Jan 26, when this term starts. If it has already started, change its first day.') + '</div>';
    var b = saveBtns(ctx, isNew ? 'Create term' : 'Save changes', isNew ? 'Creating…' : 'Saving…', false, 'ch-terms', isNew ? 'rst:ch-start:err:|Created Fall 2027.' : cur ? 'rs:ch-term:overlay:lastday' : 'toast:Saved.');
    var del = isNew || st.datesOnly ? '' : cur ? '<p class="t-small muted ad-del">The current term can’t be deleted.</p>' : '<div class="ad-del">' + U.btn('Delete term…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:ch-term:overlay:refuse' }) + '</div>';
    var overlay = '';
    if (st.overlay === 'current') overlay = confirmIt(ctx, { title: 'Make Fall 2027 the current term?', text: st.between ? 'Spring 2027 stops being current. Fall 2027 starts now, with what’s ticked in What carries over. Officers get their permissions on Aug 24, its first day.' : 'Spring 2027 stops being current. Requirements switch to Fall 2027 now. The ones ticked in What carries over come with it. Everything else follows the dates, so it switches on Aug 24.', extra: st.reviewed ? '' : '<p style="margin-top:12px">Nobody has reviewed what carries over. <a href="#" data-go="ch-start">Review it first</a></p>', go: 'Make current', green: true, act: 'toast:Saved.' });
    if (st.overlay === 'lastday') overlay = confirmIt(ctx, { title: 'Change Spring 2027’s last day to May 8?', text: 'Officers whose position has no hand-over lose their permissions at the end of May 8, not May 14. After that, only admins have theirs until Fall 2027 starts on Aug 24.', go: 'Change last day', green: true, act: 'toast:Saved.' });
    if (st.overlay === 'startnow') overlay = confirmIt(ctx, { title: 'Start Fall 2027 now?', text: 'Its first day was Aug 24. Last term’s officers, roles, requirements and statuses carry over as soon as you save.', go: 'Create and start', green: true, act: 'rs:ch-start:done:late' });
    // New dates that include today start a later term. Someone who can change only the dates can't open the review.
    if (st.overlay === 'startdates') overlay = confirmIt(ctx, { title: 'Start Fall 2027 now?', text: 'With these dates it includes today, so what’s ticked in What carries over takes effect as soon as you save.', extra: '<p style="margin-top:12px">' + (st.datesOnly ? 'Nobody has reviewed what carries over, so last term’s officers carry on.' : 'Nobody has reviewed what carries over. <a href="#" data-go="ch-start">Review it first</a>') + '</p>', go: 'Save and start', green: true, act: st.datesOnly ? 'rst:ch-terms:reviewed:|Saved. Fall 2027 has started.' : 'rs:ch-start:done:dates' });
    // Dates that leave today out take every officer's permissions away at once, so the button is red.
    if (st.overlay === 'outside') overlay = confirmIt(ctx, { title: 'Spring 2027 won’t include today', text: 'Officers lose their permissions as soon as you save. Only admins have theirs until a term includes today.', go: 'Change dates', act: 'toast:Saved.' });
    // New dates that change who can change permissions, saved by someone who can't
    if (st.givers) form = U.flash('danger', 'Only someone who can change permissions can save these dates, because they change who else can.', 'Ask an admin to do it.') + '<div style="height:16px"></div>' + form;
    // Refused, and someone else changed it meanwhile: a term saves only what was changed on it, so nothing of theirs is replaced
    if (st.kept) form = U.flash('danger', 'This has changed since you opened it.', null, { extra: '<div style="margin-top:8px">' + U.btn('Load the latest', { size: isD(ctx) ? 'sm' : 'md', act: 'rsm:ch-term:kept=|err=' }) + '</div>' }) + form;
    if (st.overlay === 'delete') overlay = confirmIt(ctx, { title: 'Delete Fall 2027?', text: 'It has no records yet.', go: 'Delete term', act: 'toast:Deleted.' });
    if (st.overlay === 'refuse') overlay = refuse(ctx, 'Fall 2027 can’t be deleted', '<p>These records belong to it:</p><div style="margin-top:16px">' + U.box({ body: U.row({ title: '18 members’ statuses' }) + U.row({ title: '14 positions held' }) + U.row({ title: 'Dues amounts' }) + U.row({ title: '3 hand-overs' }) }) + '</div>');
    var page = frame(ctx, CH, 'terms', title, '<div class="form ad-form">' + form + '</div>' + (isD(ctx) ? '' : del), { back: 'Terms', bar: b.bar, deskFoot: b.deskFoot + (isD(ctx) ? del : ''), overlay: overlay, toast: st.toast, only: st.only });
    return page;
  };

  // Check-in and Money: the groups from DESIGN.md › Check-in and The chapter store, unchanged, in this frame.
  // st.group: Check-in | Money ; st.venmo: empty | bad (the Venmo account left empty, or one Venmo wouldn't take)
  S.chapterGroup = function (ctx, st) {
    st = st || {};
    var g = st.group === 'Money' ? 'Money' : 'Check-in', form;
    if (g === 'Money') form = U.field({ label: 'Venmo account', hint: 'Members pay dues, fees and store orders to it. What I owe and each order show it, with a copy button.', inp: { value: st.venmo === 'empty' ? '' : st.venmo === 'bad' ? '@apo' : '@apo-sdsu', ph: '@yourchapter', state: st.venmo === 'bad' ? 'error' : '' }, err: st.venmo === 'bad' ? 'Enter a Venmo username, like @apo-sdsu: 5 to 30 letters, numbers, - or _ after the @.' : null }) +
      (st.venmo === 'empty' ? '<p class="t-small muted" style="margin-top:8px">Left empty, HQ tells members to pay the Treasurer and shows no Venmo account.</p>' : '');
    else form = '<div class="field"><div class="f-label">Ways to check in</div>' + U.check(true, 'Scan a QR code (checks location)') + U.check(true, 'Send a photo') + U.check(true, 'Type the code (each event chooses)', 'Untick it and the event form stops offering it.') + '</div>' +
      U.field({ label: 'How near counts', hint: 'Phones indoors can be up to 1,000 feet off.', inp: { value: 'About 800 feet', select: true } }) + '<div class="field">' + U.check(false, 'Let people check in without signing up', 'They’re added to the list when they check in.') + '</div>'; // a checkbox: it saves with the form
    var b = saveBtns(ctx, 'Save changes', 'Saving…', false, 'chapter');
    return frame(ctx, CH, g === 'Money' ? 'money' : 'checkin', g, '<div class="form ad-form">' + form + '</div>', { bar: b.bar, deskFoot: b.deskFoot, toast: st.toast });
  };
  S.chCheckin = function (ctx, st) { return S.chapterGroup(ctx, { group: 'Check-in', toast: (st || {}).toast }); };

  /* ================= Events: rules for every event (Kingsley, 2026-12-17) ================= */
  // st.on (what's ticked: edit, late, chair, ask, approve; comma-separated) ; st.from (what was saved, the same keys) ;
  // st.closeTo org|all ; st.overlay chair-off|approve-on|approve-off
  S.chEvents = function (ctx, st) {
    st = st || {};
    var R = 'ch-events', from = String(st.from || '').split(',').filter(Boolean), on = st.on != null ? String(st.on).split(',').filter(Boolean) : from;
    var has = function (k) { return on.indexOf(k) >= 0; }, was = function (k) { return from.indexOf(k) >= 0; };
    var tog = function (k) { return 'rs:' + R + ':on:' + (has(k) ? on.filter(function (x) { return x !== k; }) : on.concat([k])).join(','); };
    var ck = function (k, label, hint, extra) { return '<div class="field">' + U.check(has(k), label, hint, tog(k)) + (extra || '') + '</div>'; };
    var sec = function (t, inner, first) { return '<div class="form-section' + (first ? ' ad-first' : '') + '"><h3 class="t-section">' + t + '</h3>' + inner + '</div>'; };
    var late = has('late') ? '<div class="warn-line">' + I('circle-alert', 16) + '<span>Cancelling an event that has started takes back every credit it gave, from closing, chairs and linked events.</span></div>' : '';
    var all = st.closeTo === 'all';
    // While Ask me first is ticked: how long a spot is held, and the waking hours it counts in (2026-12-17). st.err: hold | wake
    var wakeErr = st.err === 'wake';
    var qpick = function (name, v, bad) { return '<span class="tp-a"><button type="button" class="inp select selbtn tp-q' + (bad ? ' error' : '') + '" aria-haspopup="listbox" aria-expanded="false" aria-label="' + name + ', ' + v + '"><span class="v"><span class="vt tnum">' + v + '</span></span>' + I('chevron-down', 16) + '</button></span>'; };
    var hold = has('ask') ? '<div class="ck-sub">' +
      U.field({ label: 'Hold a spot for', hint: 'How long someone who chose Ask me first has to accept a spot, from 1 to 48 hours. Only waking hours count.',
        input: U.duration({ value: st.err === 'hold' ? '72h' : '3h', w: 120, aria: 'Hold a spot for', err: st.err === 'hold' ? 'Enter a hold from 1 to 48 hours.' : null }) }) +
      '<fieldset class="field ck-wake"><legend class="f-label"><span>Waking hours</span></legend><div class="f-hint">HQ offers held spots and counts their time only between these hours, in the chapter’s time zone, so nobody is woken up to answer.</div>' +
        '<div class="wake">' + qpick('Waking hours start', wakeErr ? '10:00 PM' : '8:00 AM') + '<span class="wake-end"><span>to</span>' + qpick('Waking hours end', wakeErr ? '8:00 AM' : '10:00 PM', wakeErr) + '</span></div>' +
        (wakeErr ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Enter an end time after the start time.</span></div>' : '') + '</fieldset></div>' : '';
    var form = sec('Editing and cancelling', ck('edit', 'Chairs can edit their events', 'The organiser and chairs of an event can change it, cancel it and delete it, even without edit access to its calendar. Off: only the calendar’s editors can.') +
        ck('late', 'Events can be cancelled after they start', 'Off: an event can be cancelled only before it starts.', late), true) +
      sec('Credit', ck('chair', 'Extra credit for chairs', 'On the event form, the organiser can give chosen chairs extra credit, for a requirement and amount they pick. It’s given when the event closes, never on its own.')) +
      sec('Waiting lists', ck('ask', 'Members can choose “Ask me first”', 'Off: when a spot opens, the next person waiting gets it at once and is told. On: each member joining chooses, and a spot is held for anyone who chose Ask me first, for as long as you set. In the last 3 hours before sign-ups lock, everyone is moved in at once.', hold)) +
      sec('Closing events', '<div class="field"><div class="f-label">Who gets the Close task</div><div class="radios">' +
          U.radio(!all, 'The event’s organiser and chairs', 'Others who can close events still can, from the Closing queue.', 'rs:' + R + ':closeTo:org') +
          U.radio(all, 'Everyone who can close the event', 'Each of them gets the task, and it’s done for everyone once one of them closes the event.', 'rs:' + R + ':closeTo:all') + '</div></div>' +
        ck('approve', 'Closing needs a second approval', 'After someone closes an event, the organiser or anyone else who can close events approves it. Members’ hours and credit count from the approval. Whoever closed it can’t approve it.'));
    var done = 'rsm:' + R + ':overlay=|on=|from=' + on.join(',') + '|toast=Saved.';
    var saveAct = was('chair') && !has('chair') ? 'rs:' + R + ':overlay:chair-off' : !was('approve') && has('approve') ? 'rs:' + R + ':overlay:approve-on' : was('approve') && !has('approve') ? 'rs:' + R + ':overlay:approve-off' : done;
    var b = saveBtns(ctx, 'Save changes', 'Saving…', false, 'chapter', saveAct);
    var evBox = function (rows) { return '<div style="margin-top:16px">' + U.box({ body: rows.map(function (r) { return U.row({ title: esc(r[0]), meta: r[1] }); }).join('') }) + '</div>'; };
    var overlay = st.overlay === 'chair-off' ? confirmIt(ctx, { title: 'Turn off extra credit for chairs?', green: true, go: 'Save changes', act: done,
        text: '4 upcoming events have chair credit chosen. They won’t give it when they close. Credit already given stays.',
        extra: evBox([['Beach cleanup at Mission Bay', 'Thu, Mar 18'], ['Trivia night', 'Fri, Mar 19'], ['Leadership workshop', 'Wed, Mar 24'], ['Canyon cleanup', 'Sat, Apr 3']]) })
      : st.overlay === 'approve-on' ? confirmIt(ctx, { title: 'Make closing need a second approval?', green: true, go: 'Turn on approval', act: done,
        text: 'From now on, members get their hours and credit only once someone approves the close. Events already closed keep theirs.' })
      : st.overlay === 'approve-off' ? confirmIt(ctx, { title: 'Stop needing a second approval?', green: true, go: 'Save changes', act: done,
        text: '3 closed events are still waiting. They still need an approval; events closed from now on count at once.',
        extra: evBox([['Park cleanup at Balboa', 'Closed Sat, Mar 13 by Priya Raman'], ['Chapter meeting', 'Closed Sun, Mar 14 by Alex Kim'], ['Study night', 'Closed Mon, Mar 15 by Hannah Park']]) }) : '';
    return frame(ctx, CH, 'events', 'Events', '<p class="set-lead ad-lead">Rules for every event in the chapter.</p><div class="form ad-form">' + form + '</div>', { bar: b.bar, deskFoot: b.deskFoot, overlay: overlay, toast: st.toast });
  };
  S.chMoney = function (ctx, st) { return S.chapterGroup(ctx, { group: 'Money', toast: (st || {}).toast }); };

  /* ================= Treasurer and President (2026-12-17): the setup step's two position selects, after setup ================= */
  // st.president: the chosen position's name, or none ; st.none: the chapter has no positions yet ;
  // st.noTreasurer: no position is the Treasurer (before setup's step, or its position deleted) ; st.err: saved with none chosen ;
  // st.overlay change: who starts and stops seeing every budget, before it saves
  S.chPositions = function (ctx, st) {
    st = st || {};
    var w = ctx.size === 'phone' ? '' : 'max-width:320px', R = 'ch-positions';
    var tErr = st.noTreasurer && st.err ? 'Choose a position.' : null;
    var body = st.none ? U.flash('attention', 'Add groups and positions first.', null, { extra: '<a href="#" data-go="groups">Groups and positions</a>' })
      : '<p class="set-lead ad-lead">The executive board is marked on its group, in <a href="#" data-go="groups">Groups and positions</a>.</p><div class="form ad-form">' +
        U.field({ label: 'Treasurer', hint: 'Whoever holds it this term is who members pay, and sees every budget.', inp: st.noTreasurer ? { ph: 'Choose a position', select: true, style: w, state: tErr ? 'error' : '' } : { value: 'Treasurer', select: true, style: w }, err: tErr }) +
        U.field({ label: 'President', opt: true, hint: 'Whoever holds it this term sees every budget and can change who sees each one.', inp: { value: st.president || 'Not chosen', select: true, style: w } }) +
        '<p class="t-small muted" style="margin-top:16px">These choices decide who sees every budget and who What I owe tells members to pay. A position keeps any permissions it was given. Change those in <a href="#" data-go="permissions">Permissions</a>.</p></div>';
    var done = 'rsm:' + R + ':overlay=|toast=Saved.';
    var b = st.none ? {} : saveBtns(ctx, 'Save changes', 'Saving…', false, 'chapter', st.noTreasurer ? 'rs:' + R + ':err:1' : st.president ? 'rs:' + R + ':overlay:change' : done);
    // Placeholder people: Diego Flores holds President; Grace Liu holds the position chosen before.
    var overlay = st.overlay === 'change' ? confirmIt(ctx, { title: 'Change the President?', green: true, go: 'Save changes', act: done,
      text: 'The Treasurer and the President see every budget, and the President can change who sees each one.',
      extra: '<div style="margin-top:16px">' + U.box({ body: U.row({ title: '<b>Grace Liu</b> stops seeing every budget' }) + U.row({ title: '<b>Diego Flores</b> starts seeing every budget' }) }) + '</div>' }) : '';
    var fl = st.noTreasurer && !st.none ? U.flash('attention', 'No position is the Treasurer.', 'Choose one so What I owe tells members who to pay.') : null;
    return frame(ctx, CH, 'positions', 'Treasurer and President', body, { flash: fl, bar: b.bar, deskFoot: b.deskFoot, overlay: overlay, toast: st.toast });
  };

  /* ================= Google connection ================= */
  // st.send, st.cal, st.files: connected | broken | wrong (connected as another account) | unread (the saved sign-in can't be read) | none | connecting ;
  // st.down: the key that protects the saved sign-ins is missing or wrong, so none works and nothing can be connected ; st.flash: wrong | cancelled
  // The three accounts: [icon, name, address, what it's for, what waits while it's broken]
  var G_ACC = {
    send: ['mail', 'Sending account', SEND, 'Sends HQ’s emails and reads bounces.', '37 emails are waiting to go out.'],
    cal: ['calendar', 'Calendar account', CALA, 'Keeps the chapter’s calendars and shares them.', '5 calendar changes are waiting.'],
    files: ['folder', 'Files account', FILESA, 'Uploads files to the chapter’s shared files.', 'Uploads to shared files are off.']
  };
  // o.to: a new address, saved while the account is still connected as the old one ; o.view: someone who can't change the addresses
  function gAccount(ctx, kind, state, ro, o) {
    o = o || {};
    var d = isD(ctx), acc = G_ACC[kind];
    var addr = o.to || acc[2], title = acc[1], what = acc[3];
    var label = { connected: U.lbl('success', 'Connected'), broken: U.lbl('danger', 'Disconnected'), wrong: U.lbl('danger', 'Wrong account'), unread: U.lbl('danger', 'Disconnected'), down: U.lbl('danger', 'Not working'), blocked: U.lbl('danger', 'Not working'), limit: U.lbl('attention', 'Paused'), nosend: U.lbl('danger', 'Needs reconnecting'), perm: U.lbl('attention', 'Needs reconnecting'), noaddr: U.lbl('', 'Not set up'), none: U.lbl('', 'Not connected'), connecting: '' }[state];
    var line = state === 'connected' ? 'Connected Mar 2 by Priya Raman' : state === 'broken' ? 'Google ended HQ’s access on Mar 14 at 9:20 AM.' : state === 'wrong' ? 'Connected as ' + (o.to ? acc[2] : 'priya.raman@aposdsu.org') + ', not ' + addr + '.' : state === 'unread' ? 'HQ’s saved sign-in to this account doesn’t work anymore.' : state === 'nosend' ? 'HQ doesn’t have permission to send email from this account.' : state === 'blocked' ? 'Google Workspace has Gmail turned off for this account. HQ has been refused since Mar 14 at 9:20 AM.' : state === 'limit' ? (kind === 'cal' ? 'Google’s limit for calendar changes was reached on Mar 15 at 2:40 PM. It clears by itself, but Google doesn’t say when. HQ tries again by Tue, Mar 16 at 6:00 AM.' : 'Gmail isn’t taking more email from HQ for now. That can last several hours. HQ tries again at 3:15 PM, and sends the rest once one goes through.') : state === 'perm' ? 'HQ needs a permission it didn’t ask for before.' : '';
    var waiting = state === 'broken' || state === 'wrong' || state === 'unread' || state === 'down' || state === 'blocked' || state === 'nosend' ? '<div class="row-meta ad-bad">' + acc[4] + '</div>' : state === 'limit' ? '<div class="row-meta" style="color:var(--attention-fg);font-weight:600">' + acc[4] + '</div>' : '';
    // Stopped by the chapter's Google Workspace: reconnecting can't help, so it says who can, with Try now (DESIGN.md › Stopped work)
    if (state === 'blocked') waiting += '<div class="row-meta">Whoever manages the chapter’s Google Workspace can turn it on. Reconnecting won’t help.</div>' + (ro && !o.tryNow ? '' : '<div style="margin-top:8px">' + U.btn('Try now', { size: d ? 'sm' : 'md', act: 'toast:Working again. HQ is sending 37 waiting emails now.' }) + '</div>');
    var gbtn = function (text, busy) { return '<button type="button" class="btn ' + (d ? 'md' : 'lg') + '"' + (busy ? ' disabled aria-busy="true"' : ' data-act="rs:ch-google:' + kind + ':connecting"') + '>' + (busy ? I('loader-circle', 16, 'spin') : window.GOOGLE_G) + '<span class="lt">' + text + '</span></button>'; };
    var btn = ro ? '' : state === 'none' ? gbtn('Continue with Google') : state === 'connecting' ? gbtn('Connecting…', true) : state === 'broken' || state === 'wrong' || state === 'unread' || state === 'perm' || state === 'nosend' ? gbtn('Reconnect') : '';
    var meta = '<div class="row-meta">' + (state === 'noaddr' ? 'No address yet.' + (ro || o.view ? '' : ' Add it below.') : addr) + '</div>' + (ro ? '' : '<div class="row-meta">' + what + '</div>') + (line ? '<div class="row-meta">' + line + '</div>' : '') + waiting;
    if (d) return '<div class="row">' + ic(acc[0]) + '<div class="row-main"><div class="row-title">' + title + '</div>' + meta + '</div><div class="ad-gright">' + label + btn + '</div></div>';
    // Phones and tablets: the state label on the first line, beside the account's name; the button under the text.
    return '<div class="row">' + ic(acc[0]) + '<div class="row-main"><div class="row-title ad-gtop"><span>' + title + '</span>' + label + '</div>' + meta + (btn ? '<div class="ad-gunder">' + btn + '</div>' : '') + '</div></div>';
  }
  var G_DOWN = 'HQ can’t use any of its Google accounts right now.', G_ASK = 'A setting HQ needs is missing or wrong, and only the system admin can fix it. Ask them to open the System page, which tells them how.';
  S.chGoogle = function (ctx, st) {
    st = st || {};
    if (st.down) st = Object.assign({}, st, { send: 'down', cal: 'down', files: 'down' });
    var send = st.send || 'connected', cal = st.cal || 'connected', files = st.files || 'connected';
    var flash = st.down ? U.flash('danger', G_DOWN, G_ASK) : st.flash === 'wrong' ? U.flash('danger', 'You signed in as priya.raman@aposdsu.org. Sign in as ' + SEND + ' to connect the sending account.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' })
      // A box left unticked on Google's page
      : st.flash === 'box' ? U.flash('danger', 'The box that lets HQ send email wasn’t ticked on Google’s page.', 'Connect the sending account again and tick every box.', { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' })
      : st.flash === 'cancelled' ? U.flash('attention', 'Google wasn’t connected. Connect it when you’re ready.')
      : st.flash === 'failed' ? U.flash('danger', 'Couldn’t connect to Google. Try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' }) : null;
    // The addresses (DESIGN.md › Google connection › Account addresses). st.to: the sending account's new address, saved ; st.typed: what's typed
    // over it ; st.err: bad | cleared ; st.view: someone who can only see them ; st.ask: send | cal | files | two
    var to = { send: 'mail@app.aposdsu.org', cal: 'events@app.aposdsu.org', files: 'uploads@app.aposdsu.org' };
    var stops = { send: 'Emails wait until you connect ', cal: 'Calendar changes wait until you connect ', files: 'Uploads to shared files are off until you connect ' };
    var also = { send: '.', cal: '. The calendars HQ already made stay in ' + CALA + ', where HQ can’t update them anymore.', files: ' and the system admin chooses their folder again.' };
    var body = U.box({ title: 'HQ’s Google accounts', body: gAccount(ctx, 'send', send, false, { to: st.to ? to.send : null, view: st.view }) + gAccount(ctx, 'cal', cal, false, { view: st.view }) + gAccount(ctx, 'files', files, false, { view: st.view }) });
    var b = null, overlay = '';
    if (st.view) body += '<p class="t-small muted" style="margin-top:8px">You also need Change chapter settings to change these addresses.</p>';
    else {
      var state = { send: send, cal: cal, files: files }, bad = st.err === 'bad' ? 'Enter an email address, like name@example.com.' : st.err === 'cleared' ? 'An address can’t be removed, only changed. Type the new one.' : null;
      var addrF = function (kind, ph) {
        var hit = bad && kind === (st.err === 'bad' ? 'cal' : 'send'), asked = st.ask === kind || (st.ask === 'two' && kind !== 'files');
        return U.field({ label: G_ACC[kind][1], inp: { value: hit ? (st.err === 'bad' ? 'calendar' : '') : asked || (st.to && kind === 'send') ? to[kind] : state[kind] === 'noaddr' ? '' : G_ACC[kind][2], ph: ph, state: hit ? 'error' : '' }, err: hit ? bad : null });
      };
      b = saveBtns(ctx, 'Save changes', 'Saving…', st.saving, 'chapter');
      body += '<div style="margin-top:32px"><h2 class="t-section">Account addresses</h2><p class="t-small muted measure" style="margin:4px 0 16px">The Google account HQ signs in as for each job. Save an address, then connect the account above.</p><div class="form ad-form">' +
        addrF('send', 'notifications@yourchapter.org') + addrF('cal', 'calendar@yourchapter.org') + addrF('files', 'files@yourchapter.org') + '</div></div>';
      if (st.ask === 'two') overlay = confirmIt(ctx, { title: 'Change 2 accounts?', text: 'HQ stops using the old ones now.', go: 'Change addresses', act: 'rsm:ch-google:ask=',
        extra: '<div style="margin-top:16px">' + U.box({ body: ['send', 'cal'].map(function (k) { return U.row({ title: G_ACC[k][1], meta: stops[k] + to[k] + also[k] }); }).join('') }) + '</div>' });
      else if (st.ask) overlay = confirmIt(ctx, { title: 'Change the ' + G_ACC[st.ask][1].toLowerCase() + '?', text: 'From now on HQ uses only ' + to[st.ask] + '. ' + stops[st.ask].replace('connect ', 'connect it') + also[st.ask], go: 'Change address', act: st.ask === 'send' ? 'rsm:ch-google:ask=|to=true|send=wrong' : 'rsm:ch-google:ask=' });
    }
    return frame(ctx, CH, 'google', 'Google connection', body, { bar: b && b.bar, deskFoot: b && b.deskFoot, overlay: overlay, lead: 'HQ sends email, keeps calendars and uploads files as three of the chapter’s Google accounts. Connect each one by signing in as it on Google’s screen.', flash: flash, toast: st.toast });
  };

  // The admins' warning, on every page. st.which: send | cal | files | both (sending and calendar) | two (the files account and one other) | all,
  // and connected as the wrong account: sendwrong | calwrong | fileswrong | twowrong (2 accounts, one or both wrong) | allwrong (all 3, any wrong) ;
  // the saved sign-in can't be read: sendunread | calunread | filesunread ; down: the key itself is missing or wrong, with no link
  function gWarn(which) {
    var t = { send: ['HQ can’t send email.', 'Google ended its access to the sending account. 37 emails are waiting.'], cal: ['HQ can’t update calendars.', 'Google ended its access to the calendar account. 5 changes are waiting.'], files: ['HQ can’t upload files.', 'Google ended its access to the files account. Uploads to shared files are off.'], blocked: ['HQ can’t send email.', 'Google Workspace has Gmail turned off for the sending account. 37 emails are waiting. Ask whoever manages the chapter’s Google Workspace to turn it on.'], pushsome: ['Some devices don’t get push notifications.', 'They still show in HQ. Ask the system admin to fix it. The System page tells them how.'], push: ['Push notifications have stopped.', 'They still show in HQ. Ask the system admin to fix it. The System page tells them how.'], nosend: ['HQ can’t send email.', 'It doesn’t have permission to send from the sending account. 37 emails are waiting. Reconnect it, and tick every box on Google’s page.'], drive: ['HQ can’t upload files.', 'The files account’s Google storage is full. Ask whoever manages the chapter’s Google Workspace to make room.'], late: ['Reminders may go out late.', 'Reminders and waiting lists wait until someone saves something in HQ, or until 6:00 AM. Ask the system admin to fix it. The System page tells them how.'], sendunread: ['HQ can’t send email.', 'Its saved sign-in to the sending account doesn’t work anymore. 37 emails are waiting.'], calunread: ['HQ can’t update calendars.', 'Its saved sign-in to the calendar account doesn’t work anymore. 5 changes are waiting.'], filesunread: ['HQ can’t upload files.', 'Its saved sign-in to the files account doesn’t work anymore. Uploads to shared files are off.'], down: ['HQ can’t send email.', 'Calendar changes and uploads to shared files have stopped too. Ask the system admin to fix it. The System page tells them how.'], sendwrong: ['HQ can’t send email.', 'The sending account is connected as the wrong Google account. 37 emails are waiting.'], calwrong: ['HQ can’t update calendars.', 'The calendar account is connected as the wrong Google account. 5 changes are waiting.'], fileswrong: ['HQ can’t upload files.', 'The files account is connected as the wrong Google account.'], both: ['HQ lost its Google connection.', 'Email and calendar changes are waiting until it’s reconnected.'], two: ['HQ lost its Google connection.', 'Google ended its access to 2 of HQ’s accounts.'], all: ['HQ lost its Google connection.', 'Google ended its access to all 3 of HQ’s accounts.'], twowrong: ['HQ lost its Google connection.', '2 of HQ’s accounts need reconnecting.'], allwrong: ['HQ lost its Google connection.', 'All 3 of HQ’s accounts need reconnecting.'] }[which || 'send'];
    // An admin warning is a banner under the page header, with no x: it stays until the connection is fixed (Components › Banner).
    return U.banner('attention', '<b>' + t[0] + '</b> ' + t[1] + (which === 'down' || /^(blocked|late|push|pushsome|drive)$/.test(which) ? '' : ' <a href="#" data-go="ch-google">Reconnect</a>'));
  }
  // No sending account was ever connected: never | neverdue (invitations are held for a coming day) | neverdue1 (one is) ; senddue: Google ended its access before that day
  var G_HELD = { never: ['HQ can’t send email.', 'The sending account isn’t connected. 37 emails are waiting.'], neverdue: ['HQ can’t send email yet.', '600 invitations are due to go out on January 1. They won’t until the sending account is connected.'], neverdue1: ['HQ can’t send email yet.', '1 invitation is due to go out on January 1. It won’t until the sending account is connected.'], senddue: ['HQ can’t send email.', 'Google ended its access to the sending account. 600 invitations are due to go out on January 1, and won’t until this is fixed.'] };
  S.googleWarn = function (ctx, st) {
    var r = S.home(ctx, {}), w = (st || {}).which, h = G_HELD[w];
    r.banner = h ? U.banner('attention', '<b>' + h[0] + '</b> ' + h[1] + ' <a href="#" data-go="ch-google">' + (w === 'senddue' ? 'Reconnect' : 'Connect it') + '</a>') : gWarn(w);
    return r;
  };
  var errors0 = S.errors;
  S.errors = function (ctx, st) { if (st && st.kind === 'google') return S.googleWarn(ctx, { which: 'send' }); return errors0(ctx, st); };

  /* ================= Feature switches (Kingsley, 2026-12-09) =================
     Features still being built: Off, Some people (groups, positions, account types, members) or Everyone. The system admin's
     page; an admin only once the system admin gives them "Change feature switches" (DESIGN.md › Feature switches). */
  // [key, name, what it covers, state 0 off | 1 some | 2 everyone, who (some), people reached, last changed]
  var FSW = [['calendar-reading', 'Calendar reading', 'Members connecting Google Calendar', 1, 'Testers', 6, 'Mar 12 by Priya Raman'],
    ['check-in', 'Check-in', 'QR check-in at events', 2, '', 0, 'Feb 27 by a developer'],
    ['two-step-sign-in', 'Two-step sign-in', 'Two-step sign-in for admins and members', 1, 'Testers', 6, 'Mar 1 by System admin'],
    ['reports', 'Reports', 'Reports and charts', 1, 'Testers, VP Service', 6, 'Mar 10 by System admin'],
    ['blog', 'Blog', 'Posts, the Blog page and its settings', 1, 'Testers, Diego Flores', 7, 'Mar 14 by System admin'],
    ['messages', 'Private messages', 'Messages between members, and Message reports', 0, '', 0, 'Never changed'],
    ['suggested-events', 'Suggested events', 'Events suggested from members’ free time', 0, '', 0, 'Never changed'],
    ['subscribed-calendars', 'Subscribed calendars', 'Adding calendars other chapters share, and their events on Events', 0, '', 0, 'Never changed'],
    ['minutes', 'Meeting minutes', 'The Minutes box on an event’s page, and linking a Google Doc to it', 0, '', 0, 'Never changed'],
    ['start-a-term', 'Start a new term', 'Reviewing what carries over to a new term, starting it by itself, and the reminders', 1, 'Testers', 6, 'Mar 9 by System admin']];
  function fswOf(key) { return FSW.filter(function (s) { return s[0] === key; })[0] || FSW[4]; }
  function fswLabel(s, v) { return v === 2 ? U.lbl('success', 'Everyone') : v === 1 ? U.lbl('accent', 'Some people') : U.lbl('', 'Off'); }
  function fswWho(s, v) { return v === 1 ? s[4] + ' · ' + s[5] + ' people' : ''; }
  // st.loading ; st.empty
  S.switches = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    var head = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Feature switches</h1><div class="ph-sub">Features still being built. Changes reach everyone within a minute.</div></div></div>';
    var body;
    if (st.empty) body = U.box({ body: U.empty({ icon: 'toggle-right', title: 'No feature switches', text: 'Every feature is out for everyone.' }) });
    else if (st.loading) body = U.box({ body: d ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Feature</th><th>Who sees it</th><th>Last changed</th></tr></thead><tbody>' + [60, 45, 70, 50, 65].map(function (w) { return '<tr><td><span class="skel" style="width:' + w + '%"></span></td><td><span class="skel" style="width:60%"></span></td><td><span class="skel" style="width:50%"></span></td></tr>'; }).join('') + '</tbody></table></div>' : U.skelRows(3) });
    else if (d) body = U.box({ body: '<div class="tbl-wrap"><table class="tbl ad-sw"><thead><tr><th>Feature</th><th>Who sees it</th><th>Last changed</th></tr></thead><tbody>' + FSW.map(function (s) {
        var w = fswWho(s, s[3]);
        return '<tr class="tr-link" data-go="sys:fswitch:' + s[0] + '"><td><a href="#" class="strong" data-go="sys:fswitch:' + s[0] + '">' + esc(s[1]) + '</a><div class="t-small muted">' + esc(s[2]) + '</div></td><td>' + fswLabel(s, s[3]) + (w ? ' <span class="t-small muted">' + esc(w) + '</span>' : '') + '</td><td class="t-small muted nw">' + esc(s[6]) + '</td></tr>';
      }).join('') + '</tbody></table></div>' });
    else body = U.box({ body: FSW.map(function (s) {
        var w = fswWho(s, s[3]);
        return U.row({ title: s[1] + ' ', link: true, go: 'sys:fswitch:' + s[0], meta: esc(s[2]) + '<br>' + (w ? esc(w) + ' · ' : '') + (s[6] === 'Never changed' ? 'Never changed' : 'Changed ' + esc(s[6])) }).replace('</div>', ' ' + fswLabel(s, s[3]) + '</div>');
      }).join('') });
    return { sys: true, nav: 'switches', body: head + body, toast: st.toast };
  };
  // One switch. st.id ; st.state (0 | 1 | 2, the radios) ; st.none (some people, nobody chosen) ; st.overlay: everyone | off | who ; st.ready ; st.fail
  S.fswitch = function (ctx, st) {
    st = st || {};
    var s = fswOf(st.id), d = isD(ctx), was = st.was != null ? +st.was : s[3], v = st.state != null ? +st.state : (st.ready ? 2 : was);
    var radios = '<div class="field" style="margin-top:0"><div class="f-label" id="fsw-who">Who sees it</div><div role="radiogroup" aria-labelledby="fsw-who">' +
      U.radio(v === 0, 'Off', 'Nobody sees it. Its pages answer not found.', 'rs:fswitch:state:0') +
      U.radio(v === 1, 'Some people', 'Only the people you choose. Members who aren’t chosen don’t see it.', 'rs:fswitch:state:1');
    if (v === 1) {
      var people = st.none ? [] : was === 1 ? [['users', 'Testers', 'Group · 6 people']].concat(s[0] === 'reports' ? [['briefcase', 'VP Service', 'Position · Diego Flores']] : s[0] === 'blog' ? [['@df', 'Diego Flores', 'Active']] : []) : [['users', 'Testers', 'Group · 6 people']];
      var n = s[5] || 6;
      radios += '<div class="ad-fsw-who">' + U.input({ icon: 'search', ph: 'Add who sees it', state: st.none ? 'error' : '' }) +
        (st.none ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose at least one person, group, position or account type.</span></div>' : '<div class="box" style="margin-top:8px">' + people.map(function (p) {
          var lead = p[0].charAt(0) === '@' ? U.av(who(p[0].slice(1)), d ? 24 : 32) : U.av(null, d ? 24 : 32, { icon: p[0] });
          return U.chosen({ lead: lead, name: p[1], meta: p[2] }).replace('aria-label="Remove ' + p[1] + '"', 'aria-label="Remove ' + p[1] + '"' + (people.length === 1 ? ' data-act="rs:fswitch:none:true"' : ''));
        }).join('') + '</div><p class="t-small muted" style="margin-top:8px">' + n + ' people see it. <a href="#" data-act="rs:fswitch:overlay:who">See who</a></p>') + '</div>';
    }
    radios += U.radio(v === 2, 'Everyone', 'Every member sees it.', 'rs:fswitch:state:2') + '</div></div>';
    var save = v === was ? 'toast:Saved.' : v === 2 ? 'rs:fswitch:overlay:everyone' : v === 0 ? 'rs:fswitch:overlay:off' : (st.none ? 'rs:fswitch:none:true' : 'toast:Saved.');
    if (st.fail) save = 'toast:Couldn’t change ' + s[1] + '. Try again.';
    var b = saveBtns(ctx, 'Save changes', 'Saving…', false, 'sys:switches', save);
    var CH = s[0] === 'check-in' ? [['dev', 'turned it on for everyone.', 'Feb 27, 10:12 AM'], ['sys', 'turned it on for some people (Testers).', 'Feb 20, 3:40 PM']]
      : s[3] === 0 ? [] : [['sys', 'turned it on for some people (' + s[4] + ').', 'Mar 14, 4:22 PM'], ['pr', 'turned it on for some people (Testers).', 'Mar 3, 11:05 AM'], ['dev', 'turned it off.', 'Mar 1, 9:30 AM']];
    var chRows = CH.length ? CH.map(function (c) {
      var lead = c[0] === 'sys' ? U.av(null, 32, { icon: 'shield' }) : c[0] === 'dev' ? U.av(null, 32, { icon: 'user-cog' }) : U.av(who(c[0]), 32);
      var name = c[0] === 'sys' ? 'System admin' : c[0] === 'dev' ? 'A developer' : nm(c[0]);
      return '<div class="row">' + lead + '<div class="row-main"><div><b>' + esc(name) + '</b> ' + esc(c[1]) + '</div><div class="row-meta">' + esc(c[2]) + '</div></div></div>';
    }).join('') : U.emptyRow('No changes yet.');
    var changes = '<div style="margin-top:24px">' + U.box({ title: 'Changes', body: chRows }) + '</div>';
    var flash = st.ready || (s[0] === 'check-in' && st.state == null) ? U.flash('info', 'On for everyone since Feb 27. A developer can now take this switch out of HQ.') + '<div class="set-gap"></div>' : '';
    // Start a new term: whoever turns it on chooses once which terms carry over. st.unt: Fall 2027 unticked ; st.soon: it starts in 5 days, so
    // it starts unticked, and Spring 2027 is over (no row) ; st.again: it was on before, so what was chosen then stands
    var isTerm = s[0] === 'start-a-term', unt = st.unt != null && st.unt !== '' ? String(st.unt) === 'true' : !!st.soon;
    var plain = function (icon, name, line) { return '<div class="row ts-row">' + I(icon, 16) + '<div class="row-main"><div class="row-title">' + name + '</div><div class="row-meta">' + line + '</div></div></div>'; };
    var UNDER = plain('minus', 'Spring 2027', 'Left as it is: it’s under way'), HANDSET = 'It starts on Aug 24 with only what’s been set up by hand.';
    var pick = '<label class="row ts-row" data-act="rs:fswitch:unt:' + !unt + '"><span class="cb' + (unt ? '' : ' on') + '" role="checkbox" aria-checked="' + !unt + '">' + (unt ? '' : I('check', 16)) + '</span><div class="row-main"><div class="row-title">Carry over into Fall 2027</div><div class="row-meta' + (unt ? ' ad-att' : '') + '">' +
      (unt ? (st.soon ? 'Not ticked, because it starts in 5 days and there’s little time to review it. ' : '') + HANDSET : 'Officers, roles, requirements and statuses from Spring 2027, on Aug 24. Keeps the 2 people already named.') + '</div></div></label>';
    var termBox = !isTerm || was === 2 ? '' : '<div style="margin-top:24px">' + U.box({ title: 'What happens to your terms', body: (st.soon ? plain('minus', 'Fall 2027', 'Starts in 5 days, so it isn’t carried over unless you choose it when you turn this on') : UNDER + plain('check', 'Fall 2027', 'Carried over from Spring 2027 on Aug 24, unless you choose otherwise when you turn this on')) }) + '</div>';
    var overlay = '';
    // st.moved: Spring 2028 was added while the question was open
    if (st.moved) pick += '<label class="row ts-row"><span class="cb on" role="checkbox" aria-checked="true">' + I('check', 16) + '</span><div class="row-main"><div class="row-title">Carry over into Spring 2028</div><div class="row-meta">Officers, roles, requirements and statuses from Fall 2027, on Jan 25.</div></div></label>';
    if (st.overlay === 'everyone' && isTerm) overlay = confirmIt(ctx, { title: 'Turn on Start a new term for everyone?', go: 'Turn on for everyone', green: true, act: 'toast:Saved.',
      top: st.moved ? U.flash('danger', 'The terms changed while you had this open, so nothing was saved.', 'What’s below is the latest. Check what’s ticked before you turn it on.') + '<div style="height:16px"></div>' : '',
      text: st.again ? 'What was chosen when it was first switched on still stands:' : 'What you choose here is final for the terms there are:',
      extra: '<div style="margin-top:16px">' + (st.again ? U.box({ title: 'What was chosen for your terms', body: UNDER + plain('check', 'Fall 2027', 'Carried over from Spring 2027 on Aug 24') }) : U.box({ title: 'Your terms', body: (st.soon ? '' : UNDER) + pick })) + '</div>' + (st.again ? '' : '<p style="margin-top:16px">Each term added from now on is carried over.</p>') });
    else if (st.overlay === 'everyone') overlay = confirmIt(ctx, { title: 'Turn on ' + s[1] + ' for everyone?', text: 'Every member sees it within a minute.', go: 'Turn on for everyone', green: true, act: 'toast:Saved.' });
    if (st.overlay === 'off') overlay = confirmIt(ctx, { title: 'Turn off ' + s[1] + '?', text: isTerm && was === 2 ? 'Within a minute, no term starts by itself and no reminders go out. Fall 2027 won’t have last term’s officers on Aug 24 unless this is back on by then.' : s[0] === 'two-step-sign-in' ? 'Members sign in with only their password or Google within a minute. What they set up is kept.' : 'People stop seeing its pages within a minute. Nothing in it is deleted.', go: 'Turn off', act: 'toast:Saved.' });
    if (st.overlay === 'who') {
      var list = ['am', 'df', 'hp', 'jl', 'mc', 'mb', 'pr'].slice(0, s[5] || 6).map(function (id) { return who(id); }).sort(function (x, y) { return U.name(x) < U.name(y) ? -1 : 1; });
      var wb = '<div class="box">' + list.map(function (m) { return '<div class="row">' + U.av(m, 32) + '<div class="row-main"><div class="row-title">' + esc(U.name(m)) + '</div><div class="row-meta">' + esc(m.pos || m.type || '') + '</div></div></div>'; }).join('') + '</div>';
      var close = U.btn('Close', { act: 'close-overlay', size: d ? 'md' : 'lg' });
      wb = '<p class="t-small muted" style="margin-bottom:8px">' + (s[5] || 6) + ' people</p>' + wb;
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: 'Who sees it', body: wb, foot: close }) : SCR.dialog(ctx, { title: 'Who sees it', body: wb, foot: close });
    }
    var head = '<h1 class="t-page">' + esc(s[1]) + '</h1><p class="t-small muted" style="margin:4px 0 16px">' + esc(s[2]) + '</p>';
    return { sys: true, nav: 'switches', back: 'Feature switches', width: 'form', body: head + flash + '<div class="form ad-form">' + radios + '</div>' + termBox + (d ? b.deskFoot : '') + changes, actionBar: b.bar, overlay: overlay, toast: st.toast };
  };

  // What testers see: Reports (on for testers only) with the Testers label after its title. remaining.js draws Reports.
  S['reports-testers'] = function (ctx, st) {
    var r = S.reports(ctx, st || {});
    r.body = r.body.replace('<span>Reports</span>', '<span>Reports</span>' + U.lbl('', 'Testing'));
    return r;
  };

  /* ================= Audit log ================= */
  var AUDIT = [['pr', 'changed {r}’s last day from Dec 10 to Dec 17.', 'Fall 2027', 'Term', 'Mar 15, 9:41 AM'], ['df', 'changed {r}’s status to Active.', 'Maya Chen', 'Member', 'Mar 15, 9:12 AM'],
    ['mc', 'approved Jordan Lee’s attendance at {r}.', 'Park cleanup at Balboa', 'Event', 'Mar 14, 6:05 PM'], ['app', 'added the task {r}.', 'Close Blood drive volunteers', 'Task', 'Mar 14, 9:00 AM'],
    ['pr', 'gave {r} the admin role.', 'Hannah Park', 'Member', 'Mar 13, 4:22 PM'], ['sys', 'turned on the jobs alert at 80%.', 'Alerts', 'System setting', 'Mar 13, 10:03 AM', true],
    ['jl', 'changed {r}’s home address.', 'Jordan Lee', 'Member', 'Mar 12, 8:47 PM'], ['am', 'deleted the event {r}.', 'Bake sale', 'Event', 'Mar 12, 3:30 PM', false, true]];
  // Filtered to Priya Raman, last 7 days: her two rows above and more of her changes, newest first (38 in all; the newest 10 drawn).
  var AUDIT_PR = [AUDIT[0], ['pr', 'changed {r}’s first day from Aug 30 to Aug 24.', 'Fall 2027', 'Term', 'Mar 15, 9:30 AM'], ['pr', 'added the menu link {r}.', 'Service hour form', 'Menu link', 'Mar 14, 5:12 PM'],
    ['pr', 'granted Event organiser to {r} for Spring 2027.', 'Service Chair', 'Position', 'Mar 14, 11:48 AM'], ['pr', 'added the account type {r}.', 'Honorary', 'Account type', 'Mar 13, 4:40 PM'], AUDIT[4],
    ['pr', 'changed the time zone in {r}.', 'Settings › General', 'Chapter setting', 'Mar 12, 2:05 PM'], ['pr', 'renamed the position {r}.', 'Publicity', 'Position', 'Mar 11, 10:17 AM'],
    ['pr', 'added the profile field {r}.', 'Hometown', 'Profile field', 'Mar 10, 7:55 PM'], ['pr', 'made {r} the executive board.', 'Executive Board', 'Group', 'Mar 9, 1:22 PM']];
  var AUDIT_GO = { Task: 'tasks', Term: 'ch-terms', Event: 'event:p1', Dues: 'money-dues-form', 'System setting': 'system', 'Menu link': 'ch-menu', Position: 'position', 'Account type': 'ch-types', 'Chapter setting': 'ch-general', 'Profile field': 'profile-fields', Group: 'groups' };
  function auditWho(id, size) {
    if (id === 'app') return [U.av(null, size, { icon: 'cog' }), 'HQ'];
    if (id === 'sys') return [U.av(null, size, { icon: 'shield' }), 'System admin'];
    return [U.av(who(id), size), nm(id)];
  }
  // st.filtered ; st.empty ; st.nomatch ; st.loading ; st.overlay: filter | dates ; st.failed
  S.audit = function (ctx, st) {
    st = st || {};
    if (st.nomatch) st = Object.assign({}, st, { filtered: true }); // the filters that leave nothing stay in view
    var d = !isP(ctx), rows = st.filtered ? AUDIT_PR : AUDIT, // the table and its filters on tablet and desktop, rows on phones
      kindV = st.nomatch ? 'Money' : 'All changes';
    var head = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Audit log' + (st.testers ? ' ' + U.lbl('', 'Testing') : '') + '</h1><div class="ph-sub">Every change in HQ, newest first. Times are Pacific time.</div></div></div>';
    var filters;
    if (d) {
      var person = st.filtered ? '<div class="inp ad-f1"><span class="v" style="gap:8px">' + U.av(who('pr'), 24) + '<span>Priya Raman</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear person', size: 'md' }) + '</div>' : U.input({ icon: 'search', ph: 'Person', cls: 'ad-f1' });
      filters = '<div class="ad-filters">' + person + U.input({ value: kindV, select: true, cls: 'ad-f2' }) + U.input({ value: st.overlay === 'dates' ? 'Choose dates…' : st.filtered ? 'Last 7 days' : 'Any time', select: true, cls: 'ad-f3', }) + (st.overlay === 'dates' ? U.input({ value: 'Mar 1, 2027', aria: 'From', style: 'width:140px;flex:none' }) + U.input({ value: 'Mar 15, 2027', aria: 'To', style: 'width:140px;flex:none' }) : '') + (st.filtered ? '<a href="#" data-act="rs:audit:filtered:false">Clear filters</a>' : '') + '</div>';
    } else {
      filters = '<div class="ad-filters">' + '<button type="button" class="btn lg" data-act="rs:audit:overlay:filter">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (st.filtered ? U.counter(st.nomatch ? 3 : 2) : '') + '</button></div>' +
        (st.filtered ? '<div class="chips"><button type="button" class="chip">Person <b>Priya Raman</b>' + I('x', 16) + '</button>' + (st.nomatch ? '<button type="button" class="chip">Kind of change <b>Money</b>' + I('x', 16) + '</button>' : '') + '<button type="button" class="chip">Dates <b>Last 7 days</b>' + I('x', 16) + '</button><a href="#" data-act="rs:audit:filtered:false">Clear filters</a></div>' : '');
    }
    // A record opens its own page (a member's profile, the event, the term…).
    var recGo = function (a) { var m = (D.members || []).filter(function (x) { return U.name(x) === a[2]; })[0]; return a[3] === 'Member' && m ? 'profile:' + m.id : AUDIT_GO[a[3]] || 'home'; };
    var linkR = function (a) { return a[6] ? '<span>' + esc(a[2]) + '</span>' : '<a href="#" data-go="' + recGo(a) + '">' + esc(a[2]) + '</a>'; };
    var body;
    if (st.failed) body = failFlash(ctx);
    else if (st.empty || st.nomatch) body = U.box({ body: st.empty ? U.emptyRow('Nothing has been recorded yet.') : U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: bsz(ctx), act: 'rsm:audit:nomatch=|filtered=' }) }) });
    else if (d) {
      var tr = st.loading ? [1, 2, 3, 4, 5].map(function (i) { return '<tr><td><span class="skel" style="width:80%"></span></td><td><span class="skel" style="width:70%"></span></td><td><span class="skel" style="width:' + [85, 60, 75, 55, 70][i - 1] + '%"></span></td><td><span class="skel" style="width:60%"></span></td></tr>'; }).join('')
        : rows.map(function (a) { var w = auditWho(a[0], 24); return '<tr><td class="nw tnum">' + a[4] + '</td><td><span class="who">' + w[0] + '<span class="nw">' + esc(w[1]) + '</span></span></td><td>' + esc(a[1].charAt(0).toUpperCase() + a[1].slice(1)).replace('{r}', esc(a[2])) + '</td><td>' + linkR(a) + '<div class="t-small muted">' + (a[6] ? 'Deleted' : esc(a[3])) + '</div></td></tr>'; }).join('');
      body = U.box({ body: '<div class="tbl-wrap"><table class="tbl ad-audit"><thead><tr>' + (isD(ctx) ? '<th style="width:150px">When</th><th style="width:180px">Who</th><th>What</th><th style="width:220px">Record</th>' : '<th>When</th><th>Who</th><th>What</th><th>Record</th>') + '</tr></thead><tbody>' + tr + '</tbody></table></div>' }) +
        (st.loading ? '' : U.pager({ total: st.filtered ? 38 : 2184, noAll: true }));
    } else {
      body = U.box({ body: st.loading ? U.skelRows(3) : rows.map(function (a) {
        // The whole row links to the record (a 44px target); the record's name is plain 600 text. A deleted record's row isn't a link.
        var w = auditWho(a[0], 32), tag = a[6] ? 'div' : 'a';
        return '<' + tag + ' class="row' + (a[6] ? '' : ' row-link') + '"' + (a[6] ? '' : ' href="#" data-go="' + recGo(a) + '"') + '>' + w[0] + '<div class="row-main"><div><b>' + esc(w[1]) + '</b> ' + esc(a[1]).replace('{r}', '<b>' + esc(a[2]) + '</b>') + '</div><div class="row-meta">' + a[4] + ' · ' + (a[6] ? 'Event, deleted' : esc(a[3])) + '</div></div>' + (a[6] ? '' : I('chevron-right', 16, 'chev')) + '</' + tag + '>';
      }).join('') }) + (st.loading ? '' : U.showMore({ shown: Math.min(50, st.filtered ? 38 : 2184), total: st.filtered ? 38 : 2184 }));
    }
    var overlay = '';
    if ((st.overlay === 'filter' || st.overlay === 'dates') && !d) {
      var inner = U.field({ label: 'Person', input: '<div class="inp"><span class="v" style="gap:8px">' + U.av(who('pr'), 24) + '<span>Priya Raman</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear person', size: 'md' }) + '</div>' }) +
        U.field({ label: 'Kind of change', inp: { value: 'All changes', select: true } }) + U.field({ label: 'Dates', inp: { value: st.overlay === 'dates' ? 'Choose dates…' : 'Last 7 days', select: true } }) +
        (st.overlay === 'dates' ? '<div class="ad-dates" style="margin-top:16px">' + U.field({ label: 'From', inp: { value: 'Mar 1, 2027' } }) + U.field({ label: 'To', inp: { value: 'Mar 15, 2027' } }) + '</div>' : '');
      var showB = U.btn('Show 38 changes', { v: 'primary', size: 'lg', cls: 'grow', act: 'rs:audit:filtered:true', attrs: { style: 'flex:1' } }), clearB = U.btn('Clear all', { v: 'invisible', size: 'lg', act: 'rsm:audit:filtered=false|overlay=' });
      overlay = SCR.sheet(ctx, { title: 'Filter the audit log', body: '<div class="ad-dlgform">' + inner + '</div>', foot: clearB + showB });
    }
    return { nav: 'audit', width: d ? 'wide' : '', body: head + filters + body, overlay: overlay, toast: st.toast };
  };

  /* ================= System page boxes ================= */
  function nearRow(mt) {
    return '<div class="row" style="display:block"><div class="prog-top"><span class="row-title">' + esc(mt.name) + '</span>' + U.lbl('attention', 'Near the limit') + '</div>' +
      '<div class="pbar meter" role="meter" aria-valuenow="' + mt.pct + '" aria-valuemin="0" aria-valuemax="100" aria-valuetext="' + esc(mt.aria) + '"><i style="width:' + mt.pct + '%"></i></div>' +
      '<div class="prog-bot"><span>' + esc(mt.fig) + '</span><span class="need ad-warn">' + esc(mt.note) + '</span></div><div class="prog-note">' + esc(mt.cost) + '</div></div>';
  }
  // st.member (an admin given the permission) ; st.gbroken ; st.near ; st.fail ; st.loading ; st.emailOut ; st.overdue (no backup for 48 hours) ;
  // st.clean (the daily check found no files HQ has no record of)
  function gbLimit(st) { return st.gbroken === 'limit'; }
  S.system = function (ctx, st) {
    st = st || {};
    var sysadmin = !st.member;
    var db = D.meters[0];
    // st.ok: every meter within its limit (the database's compute hours too).
    var dbItems = st.ok ? db.items.map(function (mt) { return mt.state === 'out' ? { name: mt.name, state: 'ok', pct: 38, fig: '38 of 100 hours', note: 'Resets Apr 1', aria: mt.name + ', 38 of 100 used, within limit' } : mt; }) : db.items;
    // st.xfer: the database's 5 GB sent out a month is running out
    if (st.xfer) dbItems = dbItems.map(function (mt) { return mt.name === 'Data transfer' ? { name: mt.name, state: 'out', pct: 80, fig: '4 of 5 GB', note: 'Runs out Mar 24 at this pace', aria: 'Data transfer, 4 of 5 GB used, runs out early' } : mt; });
    var boxes = [U.box({ title: db.box, aside: esc(db.plan), body: dbItems.map(function (mt) { return U.meterRow(mt, st.loading); }).join('') })];
    var email = gbLimit(st) ? { name: 'Emails sent today', state: 'paused', pct: 62, fig: '1,240 of 2,000', note: 'HQ tries again at 3:15 PM', cost: 'Gmail isn’t taking more email from HQ for now. That can last several hours.', aria: 'Emails sent today, 1,240 of 2,000, paused' } : st.fail ? { name: 'Emails sent today', state: 'fail', service: 'Gmail' } : st.emailOut ? { name: 'Emails sent today', state: 'out', pct: 82, fig: '1,640 of 2,000', note: 'Runs out around 8 PM at this pace', aria: 'Emails sent today, 1,640 of 2,000, runs out early' } : { name: 'Emails sent today', state: 'ok', pct: 6, fig: '120 of 2,000', note: 'Counted since midnight', aria: 'Emails sent today, 120 of 2,000, within limit' };
    boxes.push(U.box({ title: 'Email', aside: 'Gmail, through the sending account', body: U.meterRow(email, st.loading) }));
    boxes.push(U.box({ title: 'Background jobs', aside: 'Upstash QStash free plan', body: U.meterRow({ name: 'Jobs run today', state: 'ok', pct: 4, fig: '40 of 1,000', note: 'Resets at 4:00 PM', aria: 'Jobs run today, 40 of 1,000, within limit' }, st.loading).replace(st.jobsStopped ? U.lbl('success', 'Within limit') : '\u0000', U.lbl('danger', 'Not working')) +
      // st.jobsStopped: Upstash refuses HQ's token (DESIGN.md › Stopped work)
      (st.jobsStopped && !st.loading ? '<div class="row" style="display:block;border-top:0;padding-top:0"><div class="row-meta">Upstash has refused HQ’s token since Mar 14 at 9:20 AM. What people do in HQ still goes out at once. Reminders, waiting-list offers that run out and second tries wait until someone next saves something in HQ, or until 6:00 AM.</div><div class="row-meta ad-bad">4 jobs are waiting.</div><div class="row-meta">' + (sysadmin ? '<span class="t-mono">QSTASH_TOKEN</span> is missing or wrong in HQ’s settings on Vercel. Copy it again from Upstash, then redeploy.' : 'A setting HQ needs is missing or wrong, and only the system admin can fix it.') + '</div>' + (sysadmin ? '<div style="margin-top:8px">' + U.btn('Try now', { size: isD(ctx) ? 'sm' : 'md', act: 'toast:Working again.' }) + '</div>' : '') + '</div>' : '') }));
    // In the demo, the figure follows what the system admin deleted on Stored files (window.HQ_SF).
    // A test data set's own figure (js/testdata.js 'stored.meter'); what was deleted counts only within the same set.
    var sfSet = window.TD ? TD.active() : 'typical';
    var sf = ctx.demo && window.HQ_SF && (window.HQ_SF.set || 'typical') === sfSet ? window.HQ_SF : window.TD ? TD.get('stored.meter', { fig: '1.4 of 10 GB', pct: 14, norec: 3 }) : { fig: '1.4 of 10 GB', pct: 14, norec: 3 };
    // From 80% the meter says Near the limit (System page › File storage).
    var files = st.near || sf.pct >= 80 ? nearRow({ name: 'Files stored', pct: st.near ? 86 : Math.round(sf.pct), fig: st.near ? '8.6 of 10 GB' : sf.fig, note: (st.near ? 86 : Math.round(sf.pct)) + '% used', cost: 'Past 10 GB, R2 charges about $0.015 per GB a month.', aria: 'Files stored, 8.6 of 10 GB, near the limit' })
      : U.meterRow({ name: 'Files stored', state: 'ok', pct: sf.pct, fig: sf.fig, note: 'No monthly reset', aria: 'Files stored, ' + sf.fig + ', within limit' }, st.loading);
    // The system admin: a "Stored files" link in the aside (2026-12-08), and a last row when the daily check found files HQ has no record of.
    var SF_OPEN = 'rsm:stored-files:kind=|status=|before=|q=|fo=|sel=|more=|overlay=|tip=';
    var norec = sysadmin && !st.loading && !st.clean && sf.norec ? '<a href="#" class="row row-link ad-norec" data-act="' + SF_OPEN.replace('status=|', 'status=norec|') + '"><div class="row-main">' + sf.norec + (sf.norec === 1 ? ' file' : ' files') + ' in R2 that HQ has no record of</div>' + I('chevron-right', 16, 'chev') + '</a>' : '';
    boxes.push(U.box({ title: 'File storage', aside: sysadmin ? '<span>Cloudflare R2 free plan</span><a href="#" data-act="' + SF_OPEN + '">Stored files</a>' : 'Cloudflare R2 free plan', body: files + norec }));
    // st.gbroken: true (Google ended its access) | unread ; st.gdown: the key that protects the saved sign-ins is missing or wrong
    var gd = st.gdown, gb = st.gbroken || gd, gs = function (s) { return gd ? 'down' : s; };
    var gflash = gd ? '<div style="padding:16px">' + U.flash('danger', G_DOWN, sysadmin && gd === 'client' ? 'Google has refused HQ’s sign-in details since Mar 14 at 9:20 AM. <span class="t-mono" style="overflow-wrap:anywhere">GOOGLE_INTERNAL_CLIENT_ID</span> or <span class="t-mono" style="overflow-wrap:anywhere">GOOGLE_INTERNAL_CLIENT_SECRET</span> is wrong in HQ’s settings on Vercel. Put the right one back, then redeploy. HQ’s environment variables guide says where to find both.<div style="margin-top:8px">' + U.btn('Try now', { size: isD(ctx) ? 'sm' : 'md', act: 'toast:Working again. HQ is sending 37 waiting emails now.' }) + '</div>' : sysadmin ? '<span class="t-mono" style="overflow-wrap:anywhere">GOOGLE_TOKEN_ENCRYPTION_KEY</span> is missing or wrong in HQ’s settings on Vercel. Put back the copy from the password manager, then redeploy. If there’s no copy, HQ’s environment variables guide says how to make a new one, and then an admin reconnects each account.' : G_ASK) + '</div>' : '';
    var waiting = '<div class="row">' + ic('inbox') + '<div class="row-main"><div class="row-title">Waiting to go out</div><div class="row-meta">' + (gb === 'blocked' || gb === 'limit' ? '37 emails · oldest from ' + (gb === 'limit' ? 'Mar 15, 2:40 PM' : 'Mar 14, 9:20 AM') : gb ? '37 emails, 5 calendar changes · oldest from Mar 14, 9:20 AM' : 'Nothing waiting') + '</div></div></div>';
    boxes.push(U.box({ title: 'Google connection', aside: sysadmin ? '' : '<a href="#" data-go="ch-google">Google connection</a>', body: st.loading ? U.skelRows(3) : gflash + gAccount(ctx, 'send', gs(gb === 'unread' || gb === 'blocked' || gb === 'limit' ? gb : gb ? 'broken' : 'connected'), true, { tryNow: true }) + gAccount(ctx, 'cal', gs('connected'), true) + gAccount(ctx, 'files', gs('connected'), true) + waiting + (sysadmin && !gd && gb !== 'blocked' && gb !== 'limit' ? '<div class="row t-small muted">An admin reconnects it in Settings › Google connection.</div>' : '') }));
    boxes.push(U.box({ title: 'Backups', body: st.loading ? U.skelRows(1) : U.fact('archive', 'Last backup ' + (st.overdue ? 'Sat, Mar 13, 3:12 AM' : 'Mon, Mar 15, 3:12 AM'), st.overdue ? '54 hours ago' : '6 hours ago', { bad: st.overdue, tail: st.overdue ? U.lbl('danger', 'Overdue') : '' }) }));
    // st.push: 'refused' (Apple refuses HQ's key) | 'pair' (the two keys are wrong) | 'key' (no device uses HQ's key) | 'some' (12 devices still have another key): a box only while something is wrong (DESIGN.md › Stopped work)
    var mono = function (t) { return '<span class="t-mono" style="overflow-wrap:anywhere">' + t + '</span>'; };
    var pushRow = function (t, lines) { return '<div class="row">' + ic('bell-ring') + '<div class="row-main"><div class="row-title ad-gtop"><span>' + t + '</span>' + (st.push === 'some' ? U.lbl('', 'Off') : U.lbl('danger', 'Not working')) + '</div>' + lines.map(function (l) { return '<div class="row-meta">' + l + '</div>'; }).join('') + '</div></div>'; };
    var other = st.push === 'key' || st.push === 'some';
    var pushDo = other ? (sysadmin ? 'If HQ’s push key wasn’t meant to change, put back both copies from the password manager, then redeploy, and they get push again. If it was, each member turns push on again in Settings, under Notifications.' : 'If that was on purpose, each member turns push on again in Settings, under Notifications. If not, ask the system admin to open this page.')
      : sysadmin ? mono('VAPID_PUBLIC_KEY') + ' and ' + mono('VAPID_PRIVATE_KEY') + ' in HQ’s settings on Vercel have to be from the same pair. Put back both copies from the password manager, then redeploy.' + (st.push === 'pair' ? '' : ' This goes away once a push gets through.') : 'A setting HQ needs is missing or wrong, and only the system admin can fix it.';
    var pushBox = st.push && !st.loading ? U.box({ title: 'Push notifications', body: (other ? pushRow('12 devices', ['They turned push on with another key, so push is off there.']) : st.push === 'pair' ? pushRow('Every device', ['HQ’s two push keys are wrong or don’t belong together, so nobody gets push.']) : pushRow('Apple', ['iPhones, iPads and Safari', 'Apple has refused HQ’s push key since Mar 14 at 9:20 AM, so these devices get no push.'])) + '<div class="row t-small muted" style="display:block">' + pushDo + '</div>' }) : '';
    // Messages: only while it's switched on. Run time and storage are numbers HQ doesn't ask Cloudflare for yet.
    var msgMeter = function (name, pct, fig) { return U.meterRow({ name: name, state: 'ok', pct: pct, fig: fig, note: 'Counted for Mar 14', aria: name + ', ' + fig + ', within limit' }, st.loading); };
    var unchecked = function (name) { return '<div class="row" style="display:block"><div class="row-title ad-gtop"><span>' + name + '</span>' + U.lbl('', 'Not checked') + '</div><div class="row-meta">HQ doesn’t read this number yet. Cloudflare’s dashboard shows it.</div></div>'; };
    var msgBox = ctx.msgs ? U.box({ title: 'Messages', aside: 'Cloudflare Workers free plan', body: msgMeter('Requests', 1, '1,234 of 100,000') + msgMeter('Rows written', 2, '2,000 of 100,000') + msgMeter('Rows read', 1, '30,000 of 5,000,000') + unchecked('Run time') + unchecked('Storage') }) : '';
    var ext = function (t, s) { return '<a href="#" class="row row-link" data-act="toast:Opens ' + t + ' in a new tab.">' + '<div class="row-main"><div class="row-title">' + t + '</div><div class="row-meta">' + s + '</div></div>' + I('external-link', 16, 'chev') + '</a>'; };
    boxes.push(U.box({ title: 'Usage elsewhere', body: ext('PostHog', st.errs ? '<span style="color:var(--attention-fg)">PostHog dropped an error report on Mar 12. The month’s free amount was used up, so new ones may not reach it until its month starts again.</span>' : 'Errors and recordings') + ext('Vercel', 'Hosting') }));
    // What needs a look, at the top (DESIGN.md › System page: email, jobs, storage and Google): each problem a link to its row.
    var look = [], danger = false;
    var LOOK_TO = { 'Compute hours run out Mar 24': 'Compute hours', 'Emails run out around 8 PM': 'Emails sent today', 'Emails sent today couldn’t be read': 'Emails sent today', 'File storage is 86% used': 'Files stored', 'Sending account disconnected': 'Google connection', 'Google accounts not working': 'Google connection', 'Sending account not working': 'Google connection', 'Emails paused until 3:15 PM': 'Emails sent today', 'Data transfer runs out Mar 24': 'Data transfer', 'Push notifications not working': 'Push notifications', 'Push is off on 12 devices since its key changed': 'Push notifications', 'PostHog dropped an error report on Mar 12': 'PostHog', 'Background jobs not working': 'Jobs run today', 'Backup overdue': 'Backups' };
    if (!st.ok && dbItems.some(function (mt) { return mt.state === 'out'; })) { look.push('Compute hours run out Mar 24'); danger = true; }
    if (st.xfer) { look.push('Data transfer runs out Mar 24'); danger = true; }
    if (st.emailOut) { look.push('Emails run out around 8 PM'); danger = true; }
    if (st.fail) look.push('Emails sent today couldn’t be read');
    if (st.near) look.push('File storage is 86% used');
    else if (sf.pct >= 80) { var nearLook = 'File storage is ' + Math.round(sf.pct) + '% used'; LOOK_TO[nearLook] = 'Files stored'; look.push(nearLook); } // a test data set's (Busy: 86%)
    if (st.jobsStopped) { look.push('Background jobs not working'); danger = true; }
    if (gb === 'limit') look.push('Emails paused until 3:15 PM');
    else if (gb) { look.push(gd ? 'Google accounts not working' : gb === 'blocked' ? 'Sending account not working' : 'Sending account disconnected'); danger = true; }
    if (st.overdue) { look.push('Backup overdue'); danger = true; }
    if (st.push) { look.push(other ? 'Push is off on 12 devices since its key changed' : 'Push notifications not working'); danger = danger || st.push !== 'some'; }
    if (st.errs) look.push('PostHog dropped an error report on Mar 12');
    var summary = st.loading ? '' : look.length ? U.flash(danger ? 'danger' : 'attention', look.length === 1 ? '1 thing needs a look' : look.length + ' things need a look', null, { extra: '<ul class="ad-look">' + look.map(function (t) { return '<li><a href="#" data-act="dx-jump" data-to="' + esc(LOOK_TO[t] || '') + '">' + esc(t) + '</a></li>'; }).join('') + '</ul>' }) : '<p class="t-small muted">Everything is within its limit.</p>';
    // Desktop: the service boxes in two alternating columns, as Home's blocks; Usage elsewhere full width under both.
    var grid = isD(ctx) ? '<div class="ad-syscols"><div class="stack">' + [boxes[0], boxes[2], boxes[4]].join('') + msgBox + '</div><div class="stack">' + [boxes[1], boxes[3], boxes[5], pushBox].join('') + '</div></div>' + boxes[6] : '<div class="stack">' + boxes.slice(0, 6).join('') + msgBox + pushBox + boxes[6] + '</div>';
    return { sys: sysadmin, nav: 'system', body: '<h1 class="t-page">System</h1><p class="t-small muted" style="margin:4px 0 16px">Read when you opened this page, 9:41 AM. <a href="#" data-act="toast:Read again.">Read again</a></p>' + (summary ? '<div class="ad-sum">' + summary + '</div>' : '') + grid, banner: !sysadmin && gb && gb !== 'limit' ? gWarn(gd ? 'down' : gb === 'unread' ? 'sendunread' : gb === 'blocked' ? 'blocked' : 'send') : !sysadmin && st.jobsStopped ? gWarn('late') : !sysadmin && st.push && st.push !== 'some' ? gWarn(st.push === 'refused' ? 'pushsome' : 'push') : '', toast: st.toast };
  };

  /* ================= System admin: Admins ================= */
  // The same three as the chapter's Admins tab (permissions.js).
  var ADMINS = [['pr', 'Admin since Dec 10 · Added by System admin'], ['df', 'Admin since Dec 10 · Added by System admin'], ['hp', 'Admin since Mar 13 · Added by Priya Raman']];
  // st.overlay: add | remove | last | menu ; st.empty ; st.one
  S.admins = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), list = st.one ? ADMINS.slice(0, 1) : ADMINS;
    var act = !isP(ctx) ? U.btn('Add an admin', { v: 'primary', size: 'lg', act: 'rs:admins:overlay:add' }) : U.btn('', { v: 'icon', icon: 'plus', aria: 'Add an admin', size: 'lg', act: 'rs:admins:overlay:add' });
    var head = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Admins</h1><div class="ph-sub">Admins can change every permission in HQ. They don’t need a position, and their role has no term.</div></div>' + act + '</div>';
    var box1 = st.empty ? U.box({ title: 'Admins', body: U.empty({ icon: 'shield', title: 'No admins yet', text: 'Add the first admin. They set up the chapter from there.' }) })
      : U.box({ head: '<h2 class="t-section">Admins</h2>' + U.counter(list.length), cls: 'ad-relbox' + (st.overlay === 'menu' ? ' ad-open' : ''), body: list.map(function (a, i) {
        return '<div class="row ad-row">' + U.av(who(a[0]), d ? 32 : 40) + '<div class="row-main"><div class="row-title">' + esc(nm(a[0])) + '</div><div class="row-meta">' + esc(a[1]) + '</div></div>' + anchoredMenu(U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + nm(a[0]), size: d ? 'md' : 'lg', act: st.overlay === 'menu' && (st.who || 'pr') === a[0] ? 'rs:admins:overlay:' : 'rsm:admins:overlay=menu|who=' + a[0] }), 'More for ' + nm(a[0]), [['Reset two-step sign-in…', 'rs:admins:overlay:reset2'], ['Remove admin role…', st.one ? 'rs:admins:overlay:last' : 'rs:admins:overlay:remove', true]], st.overlay === 'menu' && (st.who || 'pr') === a[0]) + '</div>';
      }).join('') });
    var box2 = st.empty ? '' : '<div style="margin-top:24px">' + U.box({ title: 'Who can see the System page', body: '<div class="row" style="display:block"><p class="t-small muted" style="margin-bottom:12px">These admins find System in their Admin menu. They see the numbers but can’t change these settings.</p><div class="ad-w640">' + U.input({ icon: 'search', ph: 'Add an admin' }) + '</div></div>' +
      // Its x takes them off at once (adding and removing save at once), with "Saved."
      (st.one || st.seeOff ? U.emptyRow('Only you can see the System page.') : U.chosen({ lead: U.av(who('pr'), d ? 24 : 32), name: nm('pr'), meta: 'Admin' }).replace('aria-label="Remove ' + nm('pr') + '"', 'aria-label="Remove ' + nm('pr') + '" data-act="rsm:admins:seeOff=true|toast=Saved."')) }) + '</div>';
    // Others who can change permissions, once they've set two-step sign-in up: only the system admin resets theirs.
    var others = st.empty || st.one ? '' : '<div style="margin-top:24px">' + U.box({ title: 'Others who can change permissions', counter: 2, body: '<div class="row"><p class="t-small muted">They aren’t admins, but a role or position lets them change permissions, so only you can reset their two-step sign-in. People who haven’t set it up aren’t listed.</p></div>' +
      ['am', 'mb'].map(function (id) { var b = U.btn('Reset two-step sign-in…', { size: isP(ctx) ? 'md' : 'sm', act: 'rsm:admins:overlay=reset2|who=' + id }); return U.row({ lead: U.av(who(id), d ? 32 : 40), title: esc(nm(id)), extra: isP(ctx) ? '<div style="margin-top:8px">' + b + '</div>' : '', right: isP(ctx) ? '' : b }); }).join('') }) + '</div>';
    // "Who can change feature switches" (Kingsley, 2026-12-09): no admin to start; the system admin adds them here, never on Permissions.
    var box3 = st.empty ? '' : '<div style="margin-top:24px">' + U.box({ title: 'Who can change feature switches', body: '<div class="row" style="display:block"><p class="t-small muted" style="margin-bottom:12px">These admins find Feature switches in their Admin menu and can turn features still being built on or off.</p><div class="ad-w640">' + U.input({ icon: 'search', ph: 'Add an admin' }) + '</div></div>' +
      (st.swOn ? U.chosen({ lead: U.av(who('pr'), d ? 24 : 32), name: nm('pr'), meta: 'Admin' }).replace('aria-label="Remove ' + nm('pr') + '"', 'aria-label="Remove ' + nm('pr') + '" data-act="rsm:admins:swOn=|toast=Saved."') : U.emptyRow('Only you can change feature switches.')) }) + '</div>';
    var overlay = '';
    if (st.overlay === 'menu') overlay = '<div class="backdrop clear" data-act="close-overlay"></div>'; // the menu sits under its "…" (anchoredMenu)
    if (st.overlay === 'add') {
      var body = '<div class="field" style="margin-top:0"><div class="f-label">Person</div><div class="inp"><span class="v" style="gap:8px">' + U.av(who('jl'), 24) + '<span>Jordan Lee</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear', size: 'md' }) + '</div></div><p class="t-small muted" style="margin-top:12px">They can change every permission until an admin or you remove it.</p>';
      var green = U.btn('Add admin', { v: 'primary', size: d ? 'md' : 'lg', act: 'toast:Jordan Lee is an admin.' }), cancel = U.btn('Cancel', { act: 'close-overlay', size: d ? 'md' : 'lg' });
      overlay = isP(ctx) ? SCR.sheet(ctx, { title: 'Add an admin', body: body, foot: green + cancel, stack: true }) : SCR.dialog(ctx, { title: 'Add an admin', body: body, foot: cancel + green });
    }
    var wn = nm(st.who || 'pr');
    if (st.overlay === 'remove') overlay = confirmIt(ctx, { title: 'Remove ' + wn + '’s admin role?', text: wn + ' can no longer change permissions. Roles that come from positions stay.', go: 'Remove admin role', act: 'toast:Removed.' });
    if (st.overlay === 'reset2') overlay = MB.reset2(ctx, who(st.who || 'pr'), 'rsx:admins:overlay::');
    if (st.overlay === 'last') overlay = refuse(ctx, 'Priya Raman is the only admin', '<p>HQ needs someone who can change permissions. Add another admin first.</p>');
    return { sys: true, nav: 'admins', body: head + box1 + others + box2 + box3, overlay: overlay, toast: st.toast };
  };

  /* ================= System admin: Settings ================= */
  S.sysset = function (ctx, st) {
    st = st || {};
    if (!isP(ctx)) return S.ssAlerts(ctx, st);
    return home(ctx, ctx.msgs ? SYSM : SYS, { alerts: ctx.msgs ? '2 on; 3 off' : 'Database hours on; 3 off', uploads: 'Photos 80, graphics 92', twostep: 'Off for admins and members', messages: 'Groups up to everyone' }, st);
  };
  var ALERTS = [['Database hours', 'At 50% and 80% · System admin, Advisor', true], ['Emails sent today', 'Off'], ['Jobs run today', 'Off'], ['Files stored', 'Off'], ['Messages', 'At 60% and 80% · System admin, Advisor', true]];
  S.ssAlerts = function (ctx, st) {
    st = st || {};
    var box = U.box({ title: 'Alerts', body: ALERTS.map(function (a, i) { return U.row({ title: a[0], meta: a[1], right: a[2] ? U.lbl('success', 'On') : U.lbl('', 'Off'), link: true, go: a[2] ? 'ss-alert' : 'ss-alert-off' }); }).join('') });
    // The advisor's address, for the alerts sent to them. A default Save: it's a second box, not the page's main act.
    box += '<div style="margin-top:24px">' + U.box({ title: 'The advisor', body: '<div style="padding:16px">' + U.field({ label: 'Advisor email', opt: true, hint: 'Gets the alerts you choose, and the email when a backup is late.', inp: { value: 'advisor@example.org' } }) +
      '<div style="margin-top:12px">' + U.btn('Save', { size: bsz(ctx), act: 'toast:Saved.' }) + '</div></div>' }) + '</div>';
    return frame(ctx, SYS, 'alerts', 'Alerts', box, { lead: 'HQ checks the System page’s numbers once a day and emails the people you choose when one passes a level.', toast: st.toast });
  };
  // One alert. st.off (the jobs alert, off) ; st.err: level | order | nobody
  S.ssAlert = function (ctx, st) {
    st = st || {};
    var off = !!st.off, e = st.err, dis = off ? 'disabled' : '';
    var name = off ? 'Jobs run today' : 'Database hours';
    var lv1 = e === 'level' ? '120' : off ? '80' : '50', lv2 = e === 'order' ? '40' : off ? '' : '80';
    var tip = '<span class="ad-tipwrap">' + U.btn('', { v: 'icon', icon: 'info', aria: 'About alert levels', size: 'sm', cls: 'ad-info', act: 'rs:ss-alert:tip:' + (st.tip ? '' : 'pop') }) + (st.tip === 'pop' ? '<span class="menu open-in ad-pop ad-popu" role="dialog" aria-label="About alert levels">HQ checks once a day and emails the people chosen when a meter passes a level.</span>' : st.tip ? '<span class="tip ad-tip" role="tooltip">HQ checks once a day and emails the people chosen when a meter passes a level.</span>' : '') + '</span>';
    var form = '<div class="field" style="margin-top:0">' + U.check(!off, 'Send this alert', off ? null : 'Also warns about the 5 GB of data the database can send out a month. HQ stops for everyone when either runs out.', off ? 'rs:ss-alert-off:off:false' : null) + '</div>' +
      '<div class="ad-levels">' + U.field({ label: 'First alert at', right: tip, inp: { value: lv1, suffix: '%', state: e === 'level' ? 'error' : dis, cls: 'ad-num' } }) + U.field({ label: 'Second alert at', opt: true, inp: { value: lv2, suffix: '%', state: e === 'order' ? 'error' : dis, cls: 'ad-num' } }) + '</div>' +
      '<div class="f-hint" style="margin-top:8px">Of the limit.</div>' +
      (e === 'level' ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Enter a level from 1 to 100.</span></div>' : e === 'order' ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Make the second level higher than the first.</span></div>' : '') +
      (off ? '' : '<div class="field">' + U.check(true, 'Also when the month is on pace to run out') + '</div>') +
      '<div class="field' + (off ? ' ad-dis' : '') + '"><div class="f-label">Who gets it</div>' + U.check(!off && e !== 'nobody', 'Me (the system admin)', 'sysadmin@hq.aposdsu.org') + U.check(!off && e !== 'nobody', 'The advisor', 'advisor@example.org') + '<div style="margin-top:8px">' + U.input({ icon: 'search', ph: 'Add people', state: dis }) + '</div>' +
      (e === 'nobody' ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Choose at least one person.</span></div>' : '') + '</div>' +
      '<p class="t-small muted" style="margin-top:16px">Sent by email. In-app alerts come with notifications.</p>';
    var b = saveBtns(ctx, 'Save changes', 'Saving…', false, 'ss-alerts', off ? 'toast:Saved.' : 'rs:ss-alert:err:order');
    return frame(ctx, SYS, 'alerts', name, '<div class="form ad-form">' + form + '</div>', { back: 'Alerts', bar: b.bar, deskFoot: b.deskFoot, toast: st.toast });
  };
  S.ssAlertOff = function (ctx, st) { st = st || {}; return S.ssAlert(ctx, { off: st.off !== false, err: st.err, toast: st.toast }); };

  // Uploads. st.err: quality | cap ; st.folder: 'none' (shared file uploads not set up) ; st.overlay: 'folder' (Google's folder picker, not drawn)
  // st.files: 'none' (HQ's files account not connected, or Google ended its access) | 'wrong' (connected as another account): no Choose folder…, since the picker opens as that account.
  S.ssUploads = function (ctx, st) {
    st = st || {};
    var e = st.err, num = function (label, v, suffix, hint, err, cls) { return U.field({ label: label, hint: hint, inp: { value: v, suffix: suffix, state: err ? 'error' : '', cls: cls || 'ad-num' }, err: err }); };
    var sec = function (t, inner, first) { return '<div class="form-section' + (first ? ' ad-first' : '') + '"><h3 class="t-section">' + t + '</h3>' + inner + '</div>'; };
    var form = sec('Photos', num('Quality', e === 'quality' ? '40' : '80', null, 'From 50 to 100. 80 to start: lower is smaller and softer.', e === 'quality' ? 'Enter a quality from 50 to 100.' : null) + num('Longest side', '1,600', 'px', '1,600 to start. Check-in photos stay at 1,280 and profile photos at 512.', null, 'ad-num w'), true) +
      sec('Graphics', num('Quality', '92', null, 'Flyers and screenshots. 92 to start.') + num('Longest side', '2,048', 'px', '2,048 to start.', null, 'ad-num w')) +
      sec('Size caps', num('Images', e === 'cap' ? '8' : '2', 'MB', '2 MB to start, at most 5.', e === 'cap' ? 'Enter a cap of 5 MB or less. Bigger images fail on phones.' : null) + num('Documents', '10', 'MB', '10 MB to start.')) +
      // Where uploaded shared files go: chosen once in Google's picker, signed in as HQ's files account. Saved at once.
      sec('Shared file uploads', (st.files === 'none' ? U.box({ body: U.fact('folder', 'HQ shared files', '<span class="ad-attn">HQ’s files account isn’t connected, so uploads to shared files are off. An admin connects it in Settings › Google connection.</span>') })
        : st.files === 'wrong' ? U.box({ body: U.fact('folder', 'HQ shared files', 'HQ’s files account is connected as priya.raman@aposdsu.org, not files@app.aposdsu.org, so uploads to shared files are off. An admin reconnects it as files@app.aposdsu.org in Settings › Google connection.', { bad: true }) })
        : (st.folder === 'again' ? '<p class="ad-attn">HQ’s files account is now uploads@app.aposdsu.org. Uploads to shared files are off until you choose the folder again.</p>' : st.folder === 'none' ? '<p class="ad-attn">Not set up yet. Uploads to shared files are off until you choose a folder.</p>'
        : U.box({ body: U.fact('folder', 'HQ shared files', 'In the HQ shared drive · as files@app.aposdsu.org') })) +
        '<div style="margin-top:8px">' + U.btn('Choose folder…', { size: 'sm', act: 'rs:ss-uploads:overlay:folder' }) + '</div>')) +
      '<p class="t-small muted" style="margin-top:24px">Changes apply to new uploads. Files already stored don’t change. <a href="#" data-act="toast:Defaults filled in. Save to use them.">Put back the defaults</a></p>';
    var b = saveBtns(ctx, 'Save changes', 'Saving…', false, 'sysset', 'rs:ss-uploads:err:quality');
    var picker = st.overlay === 'folder' ? '<div class="backdrop"></div><div class="cm-google open-in" role="img" aria-label="Google’s own screen opens here"><div class="nd"><div class="t-section" style="color:var(--fg-default)">Google’s folder picker</div><p style="margin-top:8px">Google’s own screen opens here, signed in as files@app.aposdsu.org, to choose the folder uploads go to. HQ draws nothing of its own while it’s open.</p><div class="btn-row" style="justify-content:center;margin-top:16px">' +
      U.btn('Demo: pick a folder', { act: 'rsm:ss-uploads:overlay=|folder=set|toast=Saved.' }) + U.btn('Demo: close it', { act: 'rs:ss-uploads:overlay:' }) + '</div></div></div>' : '';
    return frame(ctx, SYS, 'uploads', 'Uploads', '<div class="form ad-form">' + form + '</div>', { bar: b.bar, deskFoot: b.deskFoot, toast: st.toast, overlay: picker });
  };

  // Two-step sign-in (Kingsley, 2026-12-04: Off, Optional or Required). st.admins / st.everyone: off | optional | required ; st.overlay: require | turnoff ; st.switchOff ; st.noKind
  var RANK = { off: 0, optional: 1, required: 2 };
  S.ssTwostep = function (ctx, st) {
    st = st || {};
    var ev = st.everyone || 'off', ad = st.admins || 'off', off = !!st.switchOff;
    if (RANK[ad] < RANK[ev]) ad = ev; // Admins never get less than everyone.
    // A select with the chosen setting's description under it (Components › Fields › Which control to use, Kingsley 2026-12-08).
    // Settings below Everyone's aren't offered for admins.
    var radios = function (label, val, act, hints, min, hint) {
      var key = act.split(':').pop(), opts = [['off', 'Off', hints[2]], ['optional', 'Optional', hints[0]], ['required', 'Required', hints[1]]].filter(function (o) { return RANK[o[0]] >= min; });
      var h = U.descSelect({ label: label, hint: hint, options: opts, cur: val, open: !off && st.open === key, act: off ? null : 'rs:ss-twostep:open:' + (st.open === key ? '' : key), disabled: off, pick: act.replace(/^rs:ss-twostep:(\w+)$/, 'rsm:ss-twostep:open=|$1='), w: isP(ctx) ? 0 : 320 });
      return off ? h.replace('<div class="field"', '<div class="field ad-dis"') : h;
    };
    // For everyone first: it limits For admins, so a change shows its effect below it.
    var form = radios('For everyone', ev, 'rs:ss-twostep:everyone', ['Each member can turn it on in their own Settings.', 'Every member sets it up the next time they sign in.', 'Nobody is asked for a code, except the system admin.'], 0) +
      radios('For admins', ad, 'rs:ss-twostep:admins', ['Each admin can turn it on in their own Settings.', 'Admins set it up the next time they sign in.', 'Admins aren’t asked for a code.'], RANK[ev], ev === 'required' ? 'Included in Everyone.' : ev === 'optional' ? 'Can’t be lower than Everyone’s setting.' : null) +
      '<div class="field' + (off ? ' ad-dis' : '') + '"><div class="f-label">Kinds allowed</div>' + U.check(!st.noKind, 'An authenticator app (like Google Authenticator)') + U.check(false, 'A code sent by email', 'Less safe: anyone who can read the member’s email can sign in.') +
      (st.noKind ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Choose at least one kind.</span></div>' : '') + '<p class="t-small muted" style="margin-top:8px">Backup codes always come with it.</p></div>';
    var b = saveBtns(ctx, 'Save changes', 'Saving…', false, 'sysset', !st.overlay && (ad === 'required' || ev === 'required') ? 'rs:ss-twostep:overlay:require' : 'toast:Saved.');
    var overlay = '';
    if (st.overlay === 'require') overlay = confirmIt(ctx, { title: ev === 'required' ? 'Require two-step sign-in for everyone?' : 'Require two-step sign-in for admins?', text: ev === 'required' ? '71 members haven’t set it up. They have to before they can use HQ again.' : '3 admins haven’t set it up. They have to before they can use HQ again.', go: 'Require it', green: true, act: 'toast:Saved.' });
    if (st.overlay === 'turnoff') overlay = confirmIt(ctx, { title: 'Turn off two-step sign-in for everyone?', text: '12 members set it up. HQ stops asking them for a code. What they set up is kept, in case you turn it back on.', go: 'Turn it off', act: 'toast:Saved.' });
    var flash = off ? U.flash('info', 'Two-step sign-in for members isn’t switched on yet. HQ’s developers turn it on once it’s ready.') : null;
    return frame(ctx, SYS, 'twostep', 'Two-step sign-in', '<div class="form ad-form">' + form + '</div>', { lead: 'Your own two-step sign-in is always on.', flash: flash, bar: off ? null : b.bar, deskFoot: off ? '' : b.deskFoot, overlay: overlay, toast: st.toast });
  };

  // Messages: the most people a group can have. st.set: a number is chosen ; st.err
  S.ssMessages = function (ctx, st) {
    st = st || {}; var set = st.set || st.err;
    var form = '<div class="field" role="radiogroup" aria-label="Most people in a group"><div class="f-label"><span>Most people in a group</span></div>' + U.radio(!set, 'Everyone in the chapter', null, 'rs:ss-messages:set:') + U.radio(!!set, 'A set number', null, 'rs:ss-messages:set:1') +
      (set ? '<div style="margin:8px 0 0 24px">' + U.field({ hint: 'Counts everyone in the group, including the person who started it.', inp: { value: st.err ? '2' : '40', suffix: 'people', state: st.err ? 'error' : '', cls: 'ad-num w' }, err: st.err ? 'Enter a number from 3 to 500.' : null }) + '</div>' : '') + '</div>' +
      '<p class="t-small muted" style="margin-top:24px">Groups that are already bigger keep everyone, but nobody can be added.</p>' +
      '<div style="margin-top:24px">' + U.field({ label: 'Space for photos and files', hint: 'They share HQ’s file storage: 10 GB is free, and more costs about 2 cents per GB a month. When the space runs out, members can still send text.', inp: { value: st.gberr ? '0' : '5', suffix: 'GB', state: st.gberr ? 'error' : '', cls: 'ad-num w' }, err: st.gberr ? 'Enter a number from 1 to 100.' : null }) + '<p class="t-small muted" style="margin-top:8px">1.2 GB used.</p></div>';
    var b = saveBtns(ctx, 'Save changes', 'Saving…', false, 'sysset', 'toast:Saved.');
    return frame(ctx, SYSM, 'messages', 'Messages', '<div class="form ad-form">' + form + '</div>', { bar: b.bar, deskFoot: b.deskFoot, toast: st.toast });
  };

  /* ================= Help page ================= */
  S.help = function (ctx, st) {
    st = st || {};
    var md = String(window.HELP_MD || '');
    // Signed in (st.out not set): inside the app shell, the text in the 720px reading column. Phones: "On this page" as a box of 44px link rows.
    if (!st.out) {
      var html = U.md(md);
      if (isP(ctx)) html = html.replace(/<ul>([\s\S]*?)<\/ul>/, function (m, inner) {
        var rows = inner.replace(/<li>\s*<a ([^>]*)>([\s\S]*?)<\/a>\s*<\/li>/g, function (x, at, t) { return '<a class="row row-link ad-toc" ' + at + '><div class="row-main"><div class="row-title">' + t + '</div></div>' + I('chevron-right', 16, 'chev') + '</a>'; });
        return '<section class="box ad-tocbox">' + rows + '</section>';
      });
      return { nav: 'help', body: '<article class="reading ad-help">' + html + '</article>' };
    }
    var head = '<header class="read-h"><a href="#" class="home" data-go="home" style="display:flex;align-items:center;gap:8px;color:var(--fg-default)">' + U.mark(28) + '<span class="appname">' + esc(D.chapter.app) + '</span></a><div class="end"><a href="#" data-go="signin">Sign in</a></div></header>';
    return { bare: true, body: head + '<article class="reading">' + U.md(md) + '<footer class="read-foot muted-links"><a href="#" data-go="about">About</a> · <a href="#" data-go="privacy">Privacy notice</a></footer></article>' };
  };

  /* ================= Tooltips: the info button, shown on a form ================= */
  S.tooltips = function (ctx, st) {
    st = st || {};
    var r = S.ssAlert(ctx, { tip: isD(ctx) ? true : ctx.size === 'tablet' ? 'pop' : false }); // tablets are touch: a tap opens the popover under the button
    if (isP(ctx)) r.overlay = '<div class="backdrop clear" data-act="close-overlay"></div><div class="menu open-in ad-pop" role="dialog" aria-label="About alert levels" style="top:250px;left:16px">HQ checks once a day and emails the people chosen when a meter passes a level.</div>';
    return r;
  };

  /* ================= Report a bug ================= */
  // st.state: empty | typed | err | sending | failed | limit | long | offline | norec
  function bugDialog(ctx, st) {
    var s = st.state || 'empty', d = isD(ctx), big = !d;
    var text = 'I tapped Sign up on the beach cleanup and the button kept spinning. After a minute it said it couldn’t sign me up, but the event shows me on the list.';
    if (s === 'limit') return refuse(ctx, 'Report a bug', '<p>You’ve sent 5 reports today. You can send more tomorrow.</p>');
    var top = s === 'failed' ? U.flash('danger', 'Your report didn’t go through. Your text is still here. Try again in a few minutes.') + '<div class="set-gap"></div>' : '';
    var warn = U.flash('attention', '<b>Reports are public.</b> Anyone can read them on GitHub. Leave out names, phone numbers and anything private.');
    var long = s === 'long';
    var val = s === 'empty' || s === 'err' ? '' : long ? text + ' ' + text + ' …' : text;
    var field = '<div class="field"><div class="f-label">What went wrong?</div><div class="f-hint">What you did, what you expected, and what happened instead.</div><div class="ta ad-ta' + (s === 'err' ? ' error' : s === 'empty' ? ' focus' : '') + '"' + (s === 'empty' || s === 'err' ? ' data-act="rs:bug:state:typed"' : '') + '><span class="v">' + (val ? '<span class="vt">' + esc(val) + '</span>' : '') + '</span></div>' +
      (s === 'err' ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Describe what went wrong before sending.</span></div>' : '') + (long ? '<div class="t-small muted tnum ad-count">1,850 of 2,000</div>' : '') + '</div>';
    var adds = s === 'norec' ? 'HQ adds this page’s address and your device (' + (d ? 'Mac, Chrome' : isP(ctx) ? 'iPhone, Safari' : 'iPad, Safari') + '). It doesn’t add your name or email.' : 'HQ adds this page’s address, your device (' + (d ? 'Mac, Chrome' : isP(ctx) ? 'iPhone, Safari' : 'iPad, Safari') + ') and a link to a recording of this visit. It doesn’t add your name or email.';
    var body = warn + '<div class="set-gap"></div>' + top + field + '<p class="t-small muted" style="margin-top:12px">' + adds + '</p>';
    var send = U.btn('Send report', { v: 'primary', size: big ? 'lg' : 'md', act: s === 'empty' || s === 'err' ? 'rs:bug:state:err' : 'bugsent', loading: s === 'sending', loadingText: 'Sending…', disabled: s === 'offline' });
    var cancel = U.btn('Cancel', { act: 'close-overlay', size: big ? 'lg' : 'md' });
    var off = s === 'offline' ? '<span class="t-small muted ad-offline">You’re offline.</span>' : '';
    // Phones: the reason sits centred directly above the stacked buttons, next to the disabled one.
    return isP(ctx) ? SCR.sheet(ctx, { title: 'Report a bug', body: body, foot: off + send + cancel, stack: true }) : SCR.dialog(ctx, { title: 'Report a bug', body: body, foot: off + cancel + send });
  }
  // The demo's Menu handle and color field: a picked-up handle moves with the arrow keys (Escape puts it down), and the
  // color input is the device's own color picker. A change reaches the demo as a click on a hidden button carrying its action.
  if (typeof document !== 'undefined' && !window.__AD_WIRED) {
    window.__AD_WIRED = true;
    var fire = function (from, a) { var root = from.closest('.app-ui.app'); if (!root) return; var b = document.createElement('button'); b.type = 'button'; b.hidden = true; b.setAttribute('data-act', a); root.appendChild(b); b.click(); b.remove(); };
    document.addEventListener('keydown', function (e) {
      var g = e.target && e.target.closest && e.target.closest('.ad-grip.is-picked'); if (!g) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); var a = g.getAttribute(e.key === 'ArrowUp' ? 'data-up' : 'data-down'); if (a) fire(g, a); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fire(g, 'rs:ch-menu:picked:'); }
    }, true);
    document.addEventListener('input', function (e) { var t = e.target; if (t && t.hasAttribute && t.hasAttribute('data-chcolor')) t.parentElement.style.background = t.value; });
    document.addEventListener('change', function (e) { var t = e.target; if (t && t.hasAttribute && t.hasAttribute('data-chcolor')) fire(t, 'rs:ch-general:color:' + t.value); });
  }
  window.ADMIN = { bugDialog: bugDialog, gWarn: gWarn };
  S.bug = function (ctx, st) {
    st = st || {};
    var r = S.home(ctx, {});
    r.overlay = bugDialog(ctx, st);
    if (st.sent) { r.overlay = ''; r.toast = '<div class="toast" role="status">' + I('check', 16, 'ok') + '<span>Report sent. Thanks.</span><a class="act" href="#" data-act="toast:Opens in a new tab.">View it</a></div>'; }
    return r;
  };

  /* ================= Stored files (system admin) (DESIGN.md › Stored files (system admin), 2026-12-08) =================
     Every file HQ keeps in Cloudflare R2, with its record. /system/files; the demo's address is #demo/sys:files.
     State (S.rs['stored-files']): q (search) ; kind ; status (use | unused | norec) ; before (Uploaded before, 2027-03-dd) ; showDel ;
     sort, dir ; sel (selected ids, a comma list) ; gone (ids deleted here, a comma list) ; more (phones and tablets: 100 rows, not 50) ;
     overlay: filter | sort | menu | del1 | delN ; fo (the Filter panel's open list: kind | status | before) ; mon (the month calendar,
     0 = March 2027) ; who (the row whose … menu or confirmation is open) ; tip (the row whose disabled checkbox shows its tooltip) ;
     busy (Deleting…) ; empty (nothing stored yet) ; loading. */
  var SF = 'stored-files';
  // The By kind box: [key, name, icon, count, MB]. Placeholder totals: 657 files, 1,433.6 MB (1.4 GB).
  var SF_KINDS0 = [['photo', 'Profile photos', 'user', 212, 84], ['ann', 'Announcement images', 'megaphone', 46, 61], ['desc', 'Images in descriptions', 'image', 88, 37],
    ['event', 'Event files', 'file-text', 134, 198], ['checkin', 'Check-in photos', 'camera', 57, 142], ['task', 'Task uploads', 'list-checks', 71, 44],
    ['store', 'Store photos', 'shopping-bag', 18, 23], ['logo', 'Logo', 'frame', 1, 0.2], ['backup', 'Backups', 'archive', 30, 844.4]];
  var SF_KINDS = SF_KINDS0, SF_KIND = {}; SF_KINDS.forEach(function (k) { SF_KIND[k[0]] = k; });
  // Belongs to: [what, where it goes, its group in What changes (past: a past event)]
  var SF_P1 = ['Blood drive volunteers, Sat, Mar 13', 'event:p1', 'past'], SF_P2 = ['Coffee social, Wed, Mar 10', 'event:p2', 'past'], SF_P3 = ['Park cleanup at Balboa, Sat, Mar 6', 'event:p3', 'past'];
  var SF_E1 = ['Beach cleanup at Mission Bay, Thu, Mar 18', 'ev-org', 'event'], SF_BK = ['Backups', 'sys:system', 'backup'];
  // [id, name, kind, belongs (null: Nothing), MB, uploaded, by (a member id, 'HQ', or '' when nobody knows), status, deleted [date, by]]
  var SF_FILES0 = [
    ['bk15', 'hq-backup-2027-03-15.sql.gz', 'backup', SF_BK, 28.4, '2027-03-15', 'HQ', 'use'], ['bk14', 'hq-backup-2027-03-14.sql.gz', 'backup', SF_BK, 28.3, '2027-03-14', 'HQ', 'use'],
    ['cd', 'Blood drive consent form.pdf', 'event', SF_P1, 6.2, '2027-03-08', 'pr', 'use'], ['bm', 'Balboa park map.pdf', 'event', SF_P3, 5.6, '2027-03-01', 'pr', 'use'],
    ['bs', 'Blood drive sign-up sheet.pdf', 'event', SF_P1, 4.8, '2027-03-08', 'pr', 'use'], ['ur1', 'upload-7f3a2c.jpg', 'photo', null, 4.1, '2027-03-11', '', 'norec'],
    ['bfl', 'Blood drive flyer.png', 'event', SF_P1, 3.9, '2027-03-05', 'pr', 'use'], ['cf', 'Coffee social flyer.png', 'event', SF_P2, 3.4, '2027-03-03', 'hp', 'use'],
    ['ci', 'IMG_4821.jpg', 'checkin', SF_P1, 3.1, '2027-03-13', 'en', 'use'], ['bcf', 'Balboa cleanup flyer.png', 'event', SF_P3, 2.9, '2027-03-01', 'jl', 'use'],
    ['ur2', 'upload-91be04.pdf', 'event', null, 2.7, '2027-03-09', '', 'norec'], ['srf', 'Spring rush flyer.png', 'ann', null, 2.6, '2027-03-02', 'hp', 'unused'],
    ['bf', 'Beach cleanup flyer.png', 'event', SF_E1, 0.184, '2027-03-09', 'pr', 'use'], ['ski', 'Ski trip flyer.pdf', 'event', null, 2.3, '2027-03-01', 'hp', 'unused', ['Mar 10', 'the system admin']],
    ['mx', 'Mixer flyer.pdf', 'event', null, 2.2, '2027-03-04', 'hp', 'unused'], ['cm', 'Coffee social menu.pdf', 'event', SF_P2, 2.1, '2027-03-03', 'hp', 'use'],
    ['hf', 'Hoodie front.jpg', 'store', null, 1.9, '2027-03-02', 'mc', 'unused'], ['sff', 'Spring formal flyer.png', 'ann', ['Announcement by Hannah Park, Mar 14', 'announcements', 'ann'], 1.6, '2027-03-14', 'hp', 'use'],
    ['cw', 'Crewneck front.jpg', 'store', ['Crewneck sweatshirt in the store', 'store-item', 'store'], 1.4, '2027-03-06', 'mc', 'use'], ['bw', 'Balboa cleanup waiver.pdf', 'event', SF_P3, 1.3, '2027-03-01', 'pr', 'use'],
    ['cv', 'Conservancy waiver.pdf', 'event', SF_E1, 1.2, '2027-03-09', 'pr', 'use'], ['ob', 'Old banner.png', 'desc', null, 1.1, '2027-03-02', 'df', 'unused'],
    ['tm', 'Trivia night map.png', 'desc', ['Trivia night, Fri, Mar 19', 'event:e3', 'event'], 0.8, '2027-03-12', 'hp', 'use'], ['sw', 'Signed waiver.png', 'task', ['Sign the risk waiver, Jordan Lee', 'submission', 'task'], 0.6, '2027-03-10', 'jl', 'use'],
    ['ak', 'alex-kim.jpg', 'photo', ['Alex Kim’s profile', 'profile:ak', 'profile'], 0.4, '2027-03-07', 'ak', 'use'], ['prold', 'priya-raman.jpg', 'photo', null, 0.4, '2027-03-02', 'pr', 'unused', ['Mar 12', 'HQ']],
    ['jlp', 'jordan-lee.jpg', 'photo', ['Jordan Lee’s profile', 'profile:jl', 'profile'], 0.3, '2027-03-12', 'jl', 'use'], ['logo', 'apo-logo.png', 'logo', ['Settings › General', 'ch-general', 'logo'], 0.2, '2027-03-01', 'df', 'use'],
    ['tp', 'test.png', 'desc', null, 0.1, '2027-03-12', '', 'norec']
  ];
  // The selection a bulk deletion starts from (the catalog and the flow): 8 files from 3 past events and 4 not in use, 38 MB.
  var SF_TWELVE = 'cd,bs,bfl,cf,cm,bm,bcf,bw,srf,mx,hf,ob';
  // The event page shows "Removed to save space Mar 15" in place of these (events.js reads window.HQ_SF.freed in the demo).
  var SF_ON_EVENT = { bf: 'Beach cleanup flyer.png', cv: 'Conservancy waiver.pdf' };
  var SF_FILES = SF_FILES0, SF_TOTAL = SF_KINDS.reduce(function (n, k) { return n + k[3]; }, 0), SF_MB = SF_KINDS.reduce(function (n, k) { return n + k[4]; }, 0);
  // A test data set's records and kinds (js/testdata.js 'stored.files', 'stored.kinds'), else the ones above.
  function sfUse() {
    var f = window.TD ? TD.get('stored.files', SF_FILES0) : SF_FILES0, k = window.TD ? TD.get('stored.kinds', SF_KINDS0) : SF_KINDS0, x = window.TD ? TD.get('stored.extra', null) : null;
    if (x && SF_FILES.__x === x) return; // 'stored.extra': records added in front of the rest, their kinds counted too
    if (x) { f = x.concat(f); f.__x = x; k = k.map(function (kk) { var add = x.filter(function (r) { return r[2] === kk[0]; }); return [kk[0], kk[1], kk[2], kk[3] + add.length, kk[4] + add.reduce(function (s, r) { return s + r[4]; }, 0)]; }); }
    else if (f === SF_FILES && k === SF_KINDS) return;
    SF_FILES = f; SF_KINDS = k; SF_KIND = {}; SF_KINDS.forEach(function (x) { SF_KIND[x[0]] = x; });
    SF_TOTAL = SF_KINDS.reduce(function (n, x) { return n + x[3]; }, 0); SF_MB = SF_KINDS.reduce(function (n, x) { return n + x[4]; }, 0);
  }
  var SF_STATUS = { use: ['', 'In use'], unused: ['attention', 'Not in use'], norec: ['danger', 'No record'] };
  var SF_SORTS = [['name', 'Name', 'asc'], ['kind', 'Kind', 'asc'], ['belongs', 'Belongs to', 'asc'], ['size', 'Size', 'desc'], ['up', 'Uploaded', 'desc'], ['status', 'Status', 'asc']];
  var SF_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function sfSize(v) { if (v < 1) return Math.round(v * 1000) + ' KB'; if (v < 10) return (Math.round(v * 10) / 10) + ' MB'; if (v < 1000) return Math.round(v).toLocaleString('en-US') + ' MB'; return (Math.round(v / 100) / 10) + ' GB'; }
  // The storage meter's figure (2026-12-08): GB from 1 GB ("1.4 of 10 GB"), MB under it ("840 MB of 10 GB"), KB under 1 MB; never "0.00 GB".
  function sfFig(mb) { mb = Math.max(0, mb); var v = mb >= 1024 ? String(+(mb / 1024).toFixed(2)) : mb >= 1 ? (mb < 10 ? String(Math.round(mb * 10) / 10) : Math.round(mb).toLocaleString('en-US')) + ' MB' : Math.round(mb * 1000) + ' KB'; return v + ' of 10 GB'; }
  function sfDay(iso) { return SF_MON[+iso.slice(5, 7) - 1] + ' ' + (+iso.slice(8)); }
  function sfBy(f) { return f[6] === 'HQ' ? 'HQ' : f[6] ? nm(f[6]) : 'Not known'; }
  function sfList(v) { return String(v || '').split(',').filter(Boolean); }
  function sfPl(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  // Why a file can't be selected here (its tooltip), or null when it can be deleted.
  function sfLock(f) { return f[2] === 'logo' ? 'Change it in Settings.' : f[2] === 'photo' && f[7] === 'use' ? 'Remove it from the profile.' : f[2] === 'backup' ? 'Backups delete themselves after 30 days.' : null; }
  function sfGone(st, f) { return !!f[8] || sfList(st.gone).indexOf(f[0]) >= 0; }
  function sfDeletedLine(st, f) { return f[8] ? 'Deleted ' + f[8][0] + ' by ' + f[8][1] : 'Deleted Mar 15 by the system admin'; }
  // What's left after this visit's deletions: the meter's figure and each kind's count and size.
  function sfTotals(st) {
    var kinds = {}, n = SF_TOTAL, mbs = SF_MB;
    SF_KINDS.forEach(function (k) { kinds[k[0]] = [k[3], k[4]]; });
    sfList(st.gone).forEach(function (id) { var f = sfFile(id); if (!f || f[8]) return; kinds[f[2]][0]--; kinds[f[2]][1] -= f[4]; n--; mbs -= f[4]; });
    if (st.empty) { n = 0; mbs = 0; SF_KINDS.forEach(function (k) { kinds[k[0]] = [0, 0]; }); }
    var gb = mbs / 1024;
    return { kinds: kinds, n: n, gb: gb, fig: sfFig(mbs), pct: Math.round(gb * 100) / 10 };
  }
  function sfFile(id) { return SF_FILES.filter(function (f) { return f[0] === id; })[0]; }
  function sfFilters(st) { return (st.kind ? 1 : 0) + (st.status ? 1 : 0) + (st.before ? 1 : 0); }
  function sfRows(st) {
    var q = String(st.q || '').toLowerCase(), key = st.sort || 'size', dir = st.dir || (key === 'size' ? 'desc' : 'asc'), sgn = dir === 'asc' ? 1 : -1;
    var ORDER = { use: 0, unused: 1, norec: 2 };
    var val = function (f) { return key === 'name' ? f[1].toLowerCase() : key === 'kind' ? SF_KIND[f[2]][1] : key === 'belongs' ? (f[3] && f[7] === 'use' ? f[3][0] : 'zzzz') : key === 'size' ? f[4] : key === 'up' ? f[5] : (sfGone(st, f) ? 3 : ORDER[f[7]]); };
    return SF_FILES.filter(function (f) {
      if (sfGone(st, f) && !st.showDel) return false;
      if (st.kind && f[2] !== st.kind) return false;
      if (st.status && (f[7] !== st.status || sfGone(st, f))) return false;
      if (st.before && f[5] >= st.before) return false;
      if (q && f[1].toLowerCase().indexOf(q) < 0 && (!f[3] || f[3][0].toLowerCase().indexOf(q) < 0)) return false;
      return true;
    }).sort(function (a, b) { var x = val(a), y = val(b); return sgn * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) || b[4] - a[4]; });
  }
  // A select drawn as the field, its list under it while open (the officer table's pattern). items: [[text, act, on]]
  function sfSelect(aria, value, open, openAct, items) {
    var b = '<button type="button" class="inp select selbtn' + (open ? ' focus' : '') + '" aria-haspopup="listbox" aria-expanded="' + open + '" aria-label="' + esc(aria) + '" data-act="' + openAct + '"><span class="v"><span class="vt">' + esc(value) + '</span></span>' + I('chevron-down', 16) + '</button>';
    return '<span class="sel-anchor sf-sel">' + b + (open ? '<div class="popover menu open-in sel-menu sf-list" role="listbox" aria-label="' + esc(aria) + '">' + items.map(function (it) {
      return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + !!it[2] + '" data-act="' + it[1] + '"><span class="sel-ck">' + (it[2] ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(it[0]) + '</span></a>';
    }).join('') + '</div>' : '') + '</span>';
  }
  // Uploaded before: the date picker (Components › Date picker), its month calendar under the field.
  function sfDate(ctx, st) {
    var open = st.fo === 'before', mon = +st.mon || 0, first = new Date(Date.UTC(2027, 2 + mon, 1)), mm = first.getUTCMonth(), yy = first.getUTCFullYear();
    var len = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate(), lead = first.getUTCDay(), cells = '';
    var label = function (dt) { return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()] + ', ' + SF_MON[dt.getUTCMonth()] + ' ' + dt.getUTCDate(); };
    var iso = function (dt) { return dt.toISOString().slice(0, 10); };
    for (var i = 0; i < Math.ceil((lead + len) / 7) * 7; i++) {
      var dt = new Date(Date.UTC(yy, mm, 1 - lead + i)), x = iso(dt), on = x === st.before;
      cells += '<button type="button" class="evf-day' + (dt.getUTCMonth() !== mm ? ' out' : '') + (on ? ' on' : '') + (x === '2027-03-15' ? ' today' : '') + '" data-act="rsm:' + SF + ':before=' + x + '|fo=|mon=" aria-label="' + label(dt) + '"' + (on ? ' aria-pressed="true"' : '') + '>' + dt.getUTCDate() + '</button>';
    }
    var cur = st.before ? new Date(st.before + 'T00:00:00Z') : null;
    var b = '<button type="button" class="inp evf-date sf-date' + (open ? ' focus' : '') + '" data-act="rsm:' + SF + ':fo=' + (open ? '' : 'before') + '|mon=" aria-haspopup="dialog" aria-expanded="' + open + '" aria-label="Uploaded before, ' + (cur ? label(cur) : 'any date') + '"><span class="v">' + (cur ? '<span class="vt">' + label(cur) + '</span>' : '<span class="ph-text">Any date</span>') + '</span>' + I('calendar', 16) + '</button>';
    var pop = open ? '<div class="popover menu open-in evf-pop evf-cal" role="dialog" aria-label="Choose a date"><div class="evf-mh"><span class="evf-mt">' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][mm] + ' ' + yy + '</span>' +
      U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous month', act: 'rs:' + SF + ':mon:' + (mon - 1), size: 'md' }) + U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next month', act: 'rs:' + SF + ':mon:' + (mon + 1), size: 'md' }) + '</div>' +
      '<div class="evf-grid">' + 'SMTWTFS'.split('').map(function (c, j) { return '<span class="evf-wd" aria-hidden="true" title="' + ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][j] + '">' + c + '</span>'; }).join('') + cells + '</div></div>' : '';
    var clear = cur ? U.btn('', { v: 'icon', icon: 'x', aria: 'Clear Uploaded before', size: isD(ctx) ? 'md' : 'lg', act: 'rsm:' + SF + ':before=|fo=' }) : '';
    return '<div class="sf-daterow"><span class="evf-anchor grow">' + b + pop + '</span>' + clear + '</div>';
  }
  var SF_CLEAR = 'rsm:' + SF + ':kind=|status=|before=|q=|fo=|sel=|more=';
  function sfFilterBody(ctx, st) {
    var kindItems = [['Any kind', 'rsm:' + SF + ':kind=|fo=|sel=', !st.kind]].concat(SF_KINDS.map(function (k) { return [k[1], 'rsm:' + SF + ':kind=' + k[0] + '|fo=|sel=', st.kind === k[0]]; }));
    var stItems = [['Any status', 'rsm:' + SF + ':status=|fo=|sel=', !st.status]].concat(['use', 'unused', 'norec'].map(function (s) { return [SF_STATUS[s][1], 'rsm:' + SF + ':status=' + s + '|fo=|sel=', st.status === s]; }));
    var tog = function (k) { return 'rsm:' + SF + ':fo=' + (st.fo === k ? '' : k); };
    return U.field({ label: 'Kind', input: sfSelect('Kind', st.kind ? SF_KIND[st.kind][1] : 'Any kind', st.fo === 'kind', tog('kind'), kindItems) }) +
      U.field({ label: 'Status', input: sfSelect('Status', st.status ? SF_STATUS[st.status][1] : 'Any status', st.fo === 'status', tog('status'), stItems) }) +
      U.field({ label: 'Uploaded before', input: sfDate(ctx, st) });
  }
  function sfCbx(on, label, act) { return '<span class="cb' + (on ? ' on' : '') + '" role="checkbox" aria-checked="' + !!on + '" aria-label="' + esc(label) + '" data-act="' + act + '" tabindex="0">' + (on ? I('check', 16) : '') + '</span>'; }
  // A file that can't be selected: the checkbox is disabled, and its tooltip says why (on hover or focus; a tap shows it on touch).
  function sfLockedCbx(st, f, why) {
    var show = st.tip === f[0];
    return '<span class="sf-tipw"><span class="cb sf-dis" role="checkbox" aria-checked="false" aria-disabled="true" aria-label="Select ' + esc(f[1]) + '" aria-describedby="sf-tip-' + f[0] + '" tabindex="0" data-act="rs:' + SF + ':tip:' + (show ? '' : f[0]) + '"></span>' +
      '<span class="tip sf-tip' + (show ? ' show' : '') + '" role="tooltip" id="sf-tip-' + f[0] + '">' + esc(why) + '</span></span>';
  }
  function sfMenu(ctx, st, f) {
    var open = st.overlay === 'menu' && st.who === f[0], lock = sfLock(f);
    var openIt = f[3] && f[7] === 'use' ? 'go:' + f[3][1] : 'toast:Opens ' + f[1] + ' in a new tab.';
    var items = lock ? [['Open', openIt]] : [['Open', openIt], '-', ['Delete file…', 'rsm:' + SF + ':overlay=del1|who=' + f[0] + '|tip=', true]];
    var b = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + f[1], size: isD(ctx) ? 'sm' : 'lg', act: open ? 'rsm:' + SF + ':overlay=|who=' : 'rsm:' + SF + ':overlay=menu|who=' + f[0] + '|tip=', attrs: { 'aria-expanded': open ? 'true' : 'false' } });
    return anchoredMenu(b, 'More for ' + f[1], items, open);
  }
  // A deleted record keeps what it belonged to as plain text: there's nothing there to open any more.
  function sfBelongs(st, f) { return f[3] && f[7] === 'use' ? (sfGone(st, f) ? esc(f[3][0]) : '<a href="#" data-go="' + f[3][1] + '">' + esc(f[3][0]) + '</a>') : '<span class="muted">Nothing</span>'; }
  function sfStatus(st, f) { return sfGone(st, f) ? '<span class="t-small muted">' + esc(sfDeletedLine(st, f)) + '</span>' : U.lbl(SF_STATUS[f[7]][0], SF_STATUS[f[7]][1]); }
  // What a deletion changes: where the files disappear from, grouped (Confirmation › What changes).
  function sfWhatChanges(ids) {
    var groups = {}, order = [], add = function (g, f) { if (!groups[g]) { groups[g] = { n: 0, places: [] }; order.push(g); } groups[g].n++; var p = f[3] ? f[3][0].split(',')[0] : ''; if (p && groups[g].places.indexOf(p) < 0) groups[g].places.push(p); };
    ids.forEach(function (id) { var f = sfFile(id); if (!f) return; add(f[7] === 'use' ? f[3][2] : f[7], f); });
    var LINE = {
      past: function (x) { return [x.n + ' from ' + sfPl(x.places.length, 'past event', 'past events'), 'calendar-days']; },
      event: function (x) { return [x.n + ' from ' + sfPl(x.places.length, 'event', 'events'), 'calendar-days']; },
      ann: function (x) { return [x.n + ' from ' + sfPl(x.places.length, 'announcement', 'announcements'), 'megaphone']; },
      task: function (x) { return [x.n + ' from ' + sfPl(x.places.length, 'task', 'tasks'), 'list-checks']; },
      store: function (x) { return [x.n + ' from ' + sfPl(x.places.length, 'store item', 'store items'), 'shopping-bag']; },
      unused: function (x) { return [x.n + ' not in use', 'archive']; },
      norec: function (x) { return [x.n + ' with no record in HQ', 'circle-alert']; }
    };
    var join = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
    return U.box({ title: 'What changes', body: order.map(function (g) { var l = LINE[g](groups[g]), p = groups[g].places; return U.fact(l[1], esc(l[0]), p.length && g !== 'unused' && g !== 'norec' ? esc(join(p)) : ''); }).join('') });
  }
  // The confirmation, for one file or several. The danger button reads "Deleting…" while it works, then the toast.
  function sfConfirm(ctx, st) {
    var ids = st.overlay === 'del1' ? [st.who || 'bf'] : sfList(st.sel), n = ids.length, busy = !!st.busy, size = isD(ctx) ? 'md' : 'lg';
    var mbs = ids.reduce(function (s, id) { var f = sfFile(id); return s + (f ? f[4] : 0); }, 0), f1 = sfFile(ids[0]) || sfFile('bf');
    var gone = sfList(st.gone).concat(ids).join(',');
    var done = 'seq:rsm:' + SF + ':busy=true~700~rsm:' + SF + ':busy=|overlay=|who=|sel=|gone=' + gone + '|toast=Deleted ' + (n === 1 ? f1[1] : n + ' files') + '. ' + sfSize(mbs) + ' freed.';
    var title, body, label;
    if (n === 1) {
      title = 'Delete ' + f1[1] + '?'; label = 'Delete file';
      body = '<p>' + (f1[7] === 'use' ? 'It disappears from ' + esc(f1[3][0]) + '.' : f1[7] === 'norec' ? 'HQ has no record of it, so nothing in HQ uses it.' : 'Nothing in HQ uses it anymore.') + ' This can’t be undone.</p>';
    } else {
      title = 'Delete ' + n + ' files?'; label = 'Delete ' + n + ' files';
      body = sfWhatChanges(ids) + '<p style="margin-top:16px">This can’t be undone.</p>';
    }
    var main = U.btn(busy ? 'Deleting…' : label, { v: 'danger', size: size, act: busy ? null : done, loading: busy, loadingText: 'Deleting…' });
    var cancel = U.btn('Cancel', { act: 'rsm:' + SF + ':overlay=|busy=', size: size, disabled: busy, attrs: { 'data-autofocus': '' } });
    return isP(ctx) ? SCR.sheet(ctx, { title: title, body: body, foot: main + cancel, stack: true }) : SCR.dialog(ctx, { title: title, body: body, foot: cancel + main });
  }
  S.storedFiles = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), p = isP(ctx), rowsView = !d, size = d ? 'md' : 'lg';
    sfUse();
    var tot = sfTotals(st);
    // In the demo, the System page's meter and No record row, and the event page's files, follow what was deleted here.
    if (ctx.demo) window.HQ_SF = { set: window.TD ? TD.active() : 'typical', fig: tot.fig, pct: tot.pct, norec: SF_FILES.filter(function (f) { return f[7] === 'norec' && !sfGone(st, f); }).length, freed: sfList(st.gone).map(function (id) { return SF_ON_EVENT[id]; }).filter(Boolean) };
    var head = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Stored files</h1><div class="ph-sub">Everything HQ keeps in Cloudflare R2. Files in use show where; delete them there unless you mean to.</div></div></div>';
    var meter = U.box({ cls: 'sf-meter', body: tot.pct >= 80 && !st.loading ? nearRow({ name: 'Files stored', pct: Math.round(tot.pct), fig: tot.fig, note: Math.round(tot.pct) + '% used', cost: 'Past 10 GB, R2 charges about $0.015 per GB a month.', aria: 'Files stored, ' + tot.fig + ', near the limit' })
      : U.meterRow({ name: 'Files stored', state: 'ok', pct: tot.pct, fig: tot.fig, note: 'No monthly reset', aria: 'Files stored, ' + tot.fig + ', within limit' }, st.loading) });
    if (st.empty) return { sys: true, nav: 'system', back: 'System', width: d ? 'wide' : '', body: head + meter + '<div class="sf-gap"></div>' + U.box({ body: U.empty({ icon: 'archive', title: 'Nothing stored yet.' }) }) };
    // By kind: each row filters the table to that kind (pressing the current kind again shows every kind).
    var kinds = U.box({ title: 'By kind', cls: 'sf-kinds', body: '<div class="sf-kgrid">' + SF_KINDS.map(function (k) {
      var on = st.kind === k[0], t = tot.kinds[k[0]];
      return '<a href="#" class="row row-link sf-kind' + (on ? ' on' : '') + '" data-act="rsm:' + SF + ':kind=' + (on ? '' : k[0]) + '|sel=|more="' + (on ? ' aria-current="true"' : '') + '>' + I(k[2], 16) + '<span class="sf-kn">' + esc(k[1]) + '</span><span class="tnum muted sf-kc">' + t[0].toLocaleString('en-US') + '</span><span class="tnum sf-ks">' + sfSize(Math.max(0, t[1])) + '</span></a>';
    }).join('') + '</div>' });
    // The search row: Search files, then (phones and tablets) Sort, then Filter with its counter.
    var nf = sfFilters(st), fOpen = st.overlay === 'filter', sOpen = st.overlay === 'sort';
    var fBtn = '<button type="button" class="btn' + (d ? '' : ' lg') + (fOpen ? ' is-open' : '') + '" aria-haspopup="dialog" aria-expanded="' + fOpen + '" data-act="rsm:' + SF + ':overlay=' + (fOpen ? '' : 'filter') + '|fo=|mon=|tip=">' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (nf ? U.counter(nf) : '') + '</button>';
    var sortKey = st.sort || 'size', sortDir = st.dir || (sortKey === 'size' ? 'desc' : 'asc');
    var sortItems = SF_SORTS.map(function (s) {
      var on = s[0] === sortKey, next = on ? (sortDir === 'asc' ? 'desc' : 'asc') : s[2];
      return '<a href="#" class="menu-item" role="menuitemradio" aria-checked="' + on + '" data-act="rsm:' + SF + ':sort=' + s[0] + '|dir=' + next + '|overlay="><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span>' + s[1] + '</span>' + (on ? I(sortDir === 'asc' ? 'arrow-up' : 'arrow-down', 16, 'cm-dir') : '') + '</a>';
    }).join('');
    var sBtn = rowsView ? (p ? U.btn('', { v: 'icon', icon: 'arrow-up-down', aria: 'Sort', size: 'lg', cls: 'cm-ib', act: 'rsm:' + SF + ':overlay=' + (sOpen ? '' : 'sort') + '|tip=' }) : U.btn('Sort', { icon: 'arrow-up-down', size: 'lg', act: 'rsm:' + SF + ':overlay=' + (sOpen ? '' : 'sort') + '|tip=' })) : '';
    if (sBtn && sOpen && !p) sBtn = '<span class="menu-anchor r">' + sBtn + '<div class="popover menu open-in sf-sortpop" role="menu" aria-label="Sort files"><div class="menu-h">Sort</div>' + sortItems + '</div></span>';
    var search = '<div class="searchrow sf-search">' + U.input({ icon: 'search', ph: 'Search files', aria: 'Search files', value: st.q || '', live: !!ctx.demo, id: 'sf-q', clear: !!st.q, clearAct: 'rsm:' + SF + ':q=|sel=' }) + sBtn +
      '<span class="menu-anchor r ro-fanchor">' + fBtn + (fOpen && !p ? '<div class="popover menu open-in ro-fpop sf-fpop" role="dialog" aria-label="Filter files">' + sfFilterBody(ctx, st) + '<div class="sf-pop-end"><a href="#" data-act="' + SF_CLEAR + '|overlay=">Clear all</a></div></div>' : '') + '</span></div>';
    var chip = function (k, v, act) { return '<button type="button" class="chip" aria-label="Remove filter: ' + esc(k + ' ' + v) + '" data-act="' + act + '">' + esc(k) + ' <b>' + esc(v) + '</b>' + I('x', 16) + '</button>'; };
    var chips = (st.kind ? chip('Kind', SF_KIND[st.kind][1], 'rsm:' + SF + ':kind=|sel=') : '') + (st.status ? chip('Status', SF_STATUS[st.status][1], 'rsm:' + SF + ':status=|sel=') : '') + (st.before ? chip('Uploaded before', sfDay(st.before), 'rsm:' + SF + ':before=|sel=') : '');
    if (chips) chips = '<div class="chips">' + chips + '<a href="#" data-act="' + SF_CLEAR + '">Clear filters</a></div>';
    // The rows: all that match, sorted; a page of them on desktop (Rows per page: 25, 50 or 100, no All), 50 then Show 50 more on phones and tablets.
    var all = sfRows(st), flagged = !!(nf || st.q);
    var g = window.HQ_PG || {}, per = g.per === 'All' ? 100 : +(g.per || 50);
    var rows = rowsView ? all.slice(0, st.more ? 100 : 50) : all.slice(0, per);
    var sel = sfList(st.sel).filter(function (id) { var f = sfFile(id); return f && !sfGone(st, f) && !sfLock(f); });
    var pick = rows.filter(function (f) { return !sfGone(st, f) && !sfLock(f); }).map(function (f) { return f[0]; });
    var pageSel = pick.length && pick.every(function (id) { return sel.indexOf(id) >= 0; });
    var toggle = function (id) { var on = sel.indexOf(id) >= 0; return 'rsm:' + SF + ':sel=' + (on ? sel.filter(function (x) { return x !== id; }) : sel.concat([id])).join(',') + '|tip='; };
    var allAct = 'rsm:' + SF + ':sel=' + (pageSel ? '' : pick.join(',')) + '|tip=';
    var cbFor = function (f) { if (sfGone(st, f)) return '<span class="sf-cbgap" aria-hidden="true"></span>'; var why = sfLock(f); return why ? sfLockedCbx(st, f, why) : sfCbx(sel.indexOf(f[0]) >= 0, 'Select ' + f[1], toggle(f[0])); };
    var nameH = function (f, icon) { var gone = sfGone(st, f); return '<span class="sf-nm' + (gone ? ' muted' : '') + '">' + (icon ? I(SF_KIND[f[2]][2], 16) : '') + (gone ? '<span>' + esc(f[1]) + '</span>' : '<a href="#" class="strong" data-act="toast:Opens ' + esc(f[1]) + ' in a new tab.">' + esc(f[1]) + '</a>') + '</span>'; };
    var body;
    if (st.loading) body = U.skelRows(5);
    else if (!all.length) body = U.empty({ icon: 'search', title: 'No files match these filters.', btn: U.btn('Clear filters', { size: size, act: SF_CLEAR }) });
    else if (rowsView) {
      body = rows.map(function (f) {
        var gone = sfGone(st, f), on = sel.indexOf(f[0]) >= 0;
        return '<div class="row sf-row' + (on ? ' sf-on' : '') + (gone ? ' sf-del' : '') + '">' + cbFor(f) + '<span class="sf-ic">' + I(SF_KIND[f[2]][2], 16) + '</span>' +
          '<div class="row-main"><div class="row-title">' + nameH(f, false) + '</div><div class="row-meta">' + sfBelongs(st, f) + '</div>' +
          '<div class="row-meta">' + esc(SF_KIND[f[2]][1]) + ' · <span class="tnum">' + sfSize(f[4]) + '</span> · ' + sfDay(f[5]) + ', ' + esc(sfBy(f)) + '</div><div class="labels sf-lbl">' + sfStatus(st, f) + '</div></div>' +
          (gone ? '' : sfMenu(ctx, st, f)) + '</div>';
      }).join('');
    } else {
      var th = function (k, label, right) {
        var s = SF_SORTS.filter(function (x) { return x[0] === k; })[0], on = sortKey === k, next = on ? (sortDir === 'asc' ? 'desc' : 'asc') : s[2];
        return '<th' + (right ? ' class="r"' : '') + ' aria-sort="' + (on ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none') + '"><button class="sort' + (on ? ' on' : '') + '" type="button" data-act="rsm:' + SF + ':sort=' + k + '|dir=' + next + '">' + esc(label) + ' ' + I(on ? (sortDir === 'asc' ? 'arrow-up' : 'arrow-down') : 'arrow-up-down', 16) + '</button></th>';
      };
      body = '<div class="tbl-wrap"><table class="tbl sf-tbl"><thead><tr><th class="cbcol">' + sfCbx(pageSel, 'Select all', allAct) + '</th>' + th('name', 'Name') + th('kind', 'Kind') + th('belongs', 'Belongs to') + th('size', 'Size', true) + th('up', 'Uploaded') + th('status', 'Status') + '<th><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
        rows.map(function (f) {
          var gone = sfGone(st, f), on = sel.indexOf(f[0]) >= 0;
          return '<tr class="' + (on ? 'mb-on' : '') + (gone ? ' sf-del' : '') + '"><td class="cbcol">' + cbFor(f) + '</td><td>' + nameH(f, true) + '</td><td class="nw">' + esc(SF_KIND[f[2]][1]) + '</td><td>' + sfBelongs(st, f) + '</td><td class="r nw tnum">' + sfSize(f[4]) + '</td>' +
            '<td class="nw">' + sfDay(f[5]) + '<div class="t-small muted">' + esc(sfBy(f)) + '</div></td><td>' + sfStatus(st, f) + '</td><td class="r">' + (gone ? '' : sfMenu(ctx, st, f)) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    // The box header: how many files; with rows selected, the bulk bar in its place.
    var count = st.kind && !st.status && !st.before && !st.q ? tot.kinds[st.kind][0] : flagged ? all.filter(function (f) { return !sfGone(st, f); }).length : tot.n;
    var headH;
    if (sel.length) headH = '<div class="bulk-bar sf-bulk">' + (rowsView ? sfCbx(true, 'Clear selection', 'rsm:' + SF + ':sel=|tip=') : '') + '<b>' + sel.length + ' selected</b><span style="flex:1"></span>' + U.btn('Delete ' + sfPl(sel.length, 'file', 'files') + '…', { icon: 'trash-2', size: 'sm', act: 'rsm:' + SF + ':overlay=delN|tip=' }) + '</div>';
    else headH = '<h2 class="t-section">' + sfPl(count, 'file', 'files').replace(/^\d+/, function (x) { return (+x).toLocaleString('en-US'); }) + '</h2><div class="aside">' + U.check(!!st.showDel, 'Show deleted', null, 'rsm:' + SF + ':showDel=' + !st.showDel + '|sel=') + '</div>';
    var menuOpen = st.overlay === 'menu';
    var box = '<section class="box sf-box' + (menuOpen || st.tip ? ' ad-open' : '') + '"><div class="box-h"' + (sel.length ? ' style="padding:0"' : '') + '>' + headH + '</div>' + body + '</section>';
    var pgTotal = flagged || st.kind ? count : tot.n;
    var pager = !all.length || st.loading ? '' : d ? U.pager({ total: pgTotal, noAll: true }) : U.showMore({ shown: Math.min(st.more ? 100 : 50, pgTotal), total: pgTotal, act: 'rs:' + SF + ':more:true' });
    // Overlays: phones get the Filter and Sort sheets and the confirmations. A popover or menu open on the page closes on a click
    // outside it (the listener below), as the officer table's do.
    var overlay = '';
    if (st.overlay === 'filter' && p) overlay = SCR.sheet(ctx, { title: 'Filter files', body: sfFilterBody(ctx, st), cls: 'tall', foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: SF_CLEAR }) + U.btn('Show ' + sfPl(count, 'file', 'files'), { v: 'primary', size: 'lg', cls: 'grow', act: 'rsm:' + SF + ':overlay=|fo=', attrs: { style: 'flex:1' } }) });
    else if (st.overlay === 'sort' && p) overlay = SCR.sheet(ctx, { title: 'Sort files', body: '<div class="more-list">' + sortItems + '</div>' });
    else if (st.overlay === 'del1' || st.overlay === 'delN') overlay = sfConfirm(ctx, st);
    var gap = '<div class="sf-gap"></div>';
    var top = d ? '<div class="sf-top">' + meter + kinds + '</div>' : meter + gap + kinds;
    return { sys: true, nav: 'system', back: 'System', width: d ? 'wide' : '', body: head + top + search + chips + box + pager, overlay: overlay, toast: st.toast };
  };
  function sfFire(from, act) {
    var root = from && from.closest ? from.closest('.app-ui') : null; if (!root) return;
    var b = document.createElement('button'); b.type = 'button'; b.hidden = true; b.setAttribute('data-act', act); root.appendChild(b); b.click(); if (b.parentNode) b.parentNode.removeChild(b);
  }
  // Search files: the table follows what's typed (the demo).
  document.addEventListener('input', function (e) { if (e.target && e.target.id === 'sf-q') sfFire(e.target, 'rsm:' + SF + ':q=' + e.target.value.replace(/[|=]/g, ' ') + '|sel=|more='); });
  // A click outside the open Filter panel, Sort menu, a row's … menu or the month calendar closes it.
  document.addEventListener('click', function (e) {
    var dev = e.target.closest && e.target.closest('#device'); if (!dev || !dev.querySelector('.sf-search')) return;
    if (e.target.closest('[data-act], [data-go], .popover, .sheet, .dialog, input, label')) return;
    if (dev.querySelector('.sf-fpop, .sf-sortpop, .sf-box .ad-amenu, .sf-tip.show')) sfFire(dev.querySelector('.sf-search'), 'rsm:' + SF + ':overlay=|fo=|who=|tip=');
  }, true);
  window.ADMIN_SF = { twelve: SF_TWELVE };

  var NAMES = { 'stored-files': 'storedFiles', 'ch-general': 'chGeneral', 'ch-links': 'chLinks', 'ch-menu': 'chMenu', stages: 'stages', 'ch-terms': 'chTerms', 'ch-term': 'chTerm', 'ch-start': 'chStart', 'ch-types': 'chTypes', 'ch-type': 'chType', 'ch-fields': 'chFields', 'ch-checkin': 'chCheckin', 'ch-money': 'chMoney', 'ch-events': 'chEvents', 'ch-positions': 'chPositions', 'ch-google': 'chGoogle',
    'google-warn': 'googleWarn', 'ss-alerts': 'ssAlerts', 'ss-alert': 'ssAlert', 'ss-alert-off': 'ssAlertOff', 'ss-uploads': 'ssUploads', 'ss-twostep': 'ssTwostep', 'ss-messages': 'ssMessages', 'chapter-group': 'chapterGroup' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();

/* The help page text: a copy of content/help-page.md. */
window.HELP_MD = "<!-- Draft help page text (DESIGN.md › Layout › Help page and tooltips). Written 2026-12-04 for Kingsley to approve before the page is built. Button names match DESIGN.md; if a button is renamed there, change it here too. -->\n\n# Help\n\nHow to do the main things in HQ. If something's missing or broken, report a bug from the menu.\n\nOn this page:\n\n- [Signing in](#signing-in)\n- [Adding HQ to your home screen](#home-screen)\n- [Checking your progress](#progress)\n- [Signing up for events](#signing-up)\n- [Checking in](#checking-in)\n- [Sending attendance](#attendance)\n- [Tasks](#tasks)\n- [Dues and what you owe](#dues)\n- [Notifications](#notifications)\n- [Reporting a bug](#report-a-bug)\n\n## Signing in\n\nSign in with the email your invitation went to and your password. If you've connected Google in **Settings**, you can use **Sign in with Google** instead.\n\nForgot your password? Choose **Forgot password?** on the sign-in page, and HQ emails you a link to set a new one.\n\nIf you use two-step sign-in, HQ asks for a code from your authenticator app after your password. HQ may require it, or you can turn it on yourself in **Settings**, under **Account**, when HQ lets members choose. Lost your phone? Choose **Use a backup code** and enter one of the codes you saved when you set it up. Each code works once.\n\n## Adding HQ to your home screen\n\nHQ works in your phone's browser, and you can add it to your home screen so it opens like an app.\n\n- **iPhone:** open HQ in Safari, tap the Share button, then **Add to Home Screen**. Push notifications on an iPhone work only from the home screen.\n- **Android:** open HQ in Chrome, tap the menu, then **Add to Home screen** or **Install app**.\n\n## Checking your progress\n\nYour home page starts with **My progress**: one row for each requirement you have this term. Each row shows what you've done, what you need, and a label:\n\n- **On pace:** you're where you'd be if you spread this term's required amount evenly from the day requirements start to the term\u2019s last day.\n- **Behind:** you need to catch up. The row says how much.\n- **Met:** you're done for this term.\n\nCredit comes from events once the organiser closes them, or from an officer who adds it. Until an event is closed, it shows as **Waiting for approval** and doesn't count yet.\n\n## Signing up for events\n\nOpen **Events**, choose an event, and tap **Sign up**. To add a note for the organiser, such as when you'll arrive, tap **Add a note**.\n\nIf an event is full, tap **Join waiting list**. When a spot opens, HQ moves you in or asks you first, whichever you chose. If HQ holds a spot for you, accept it before the time it shows, or it goes to the next person.\n\nChanged your mind? Open the event and tap **Cancel sign-up**. After sign-ups lock, ask the organiser.\n\n## Checking in\n\nAt the event, the organiser shows a QR code on their phone. Scan it with your phone's camera and open the link. HQ checks your location once to confirm you're there, and doesn't keep it.\n\nIf scanning doesn't work, choose **Send a photo instead** and take a photo that shows you're there. At online events, type the code from the organiser's screen.\n\n## Sending attendance\n\nIf you went to an event and didn't check in, open the event and send your attendance with a note saying what happened. The organiser approves it or not when they close the event.\n\n## Tasks\n\n**Tasks** are things you need to get done by a date, such as paying dues or turning in a transcript. They don't earn credit.\n\nSome tasks you tick off yourself. Some HQ ticks off when it sees them happen. Some ask you to fill in a form, which an officer approves or sends back with a reason.\n\n## Dues and what you owe\n\n**What I owe** lists your dues and fees, when each is due, and what you've paid. Pay the way your chapter asks, and the Treasurer marks it paid in HQ.\n\n## Notifications\n\nThe bell at the top shows what's new: changes to events you signed up for, credit, tasks, and announcements. Everything comes in the app. Choose which ones also come by email or push in **Settings**, under **Notifications**.\n\n## Reporting a bug\n\nChoose **Report a bug** in the menu, on any page. Describe what you did, what you expected, and what happened instead.\n\nReports are public on GitHub, so leave out names, phone numbers and anything private. HQ adds the page's address, your device and a link to a recording of your visit, but not your name or email. You can send 5 reports a day.\n";
