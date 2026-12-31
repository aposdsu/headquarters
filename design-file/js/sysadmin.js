/* The system admin's area: System, Stored files, Admins, System admins, Feature switches, Settings, Help, and the
   system admin's own sign-in, setup and name pages. Drawn with the design file's own helpers (U.*, SCR.*), reusing the
   System, Stored files, Settings and Help screens in admin.js where they stand. Every name, number and date is placeholder data.
   Addresses: #demo/sys:<page>. In the demo the state lives in S.rs.sam; frames pass theirs in (SCR.S.sam(ctx, { page, ... })). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var APP = function () { var r = CUR || (Sref && Sref.rs.sam); return r && r.appSaved || (fresh() ? 'Chapter App' : D.chapter.app); }; // a new copy has the app's default name
  var fresh = function () { return CUR && CUR.fresh != null ? !!CUR.fresh : !!(window.TD && TD.active() === 'new'); }; // Test data › New chapter: a new copy of the app

  /* ---------- State: the demo's in S.rs.sam (so close-overlay and Escape work as everywhere else); a frame's is its own ---------- */
  var Sref = null, CUR = null;
  function R() { if (CUR) return CUR; Sref.rs.sam = Sref.rs.sam || {}; var r = Sref.rs.sam; return fill(r); }
  function fill(r) { if (!r.saved) r.saved = {}; if (!r.chg) r.chg = ''; if (!r.sel) r.sel = {}; if (!r.ppl) r.ppl = {}; if (!r.hist) r.hist = {}; return r; }
  // A reused screen's own state: the demo's S.rs[key], or what a frame passed in rs.
  function rsOf(k) { return CUR ? (CUR.rs && CUR.rs[k]) || {} : Sref.rs[k] || {}; }
  function chg() { var r = R(); return r.chg && typeof r.chg === 'object' ? r.chg : {}; }
  function nChg() { return Object.keys(chg()).length; }

  /* ---------- People (placeholders) ---------- */
  var ME = { id: 'me', first: 'Morgan', last: 'Ellis', email: 'morgan.ellis@example.org' };
  var SYSADMINS = [
    { id: 'me', first: 'Morgan', last: 'Ellis', email: 'morgan.ellis@example.org', meta: 'System admin since Aug 24, 2026 · The first system admin' },
    { id: 'so', first: 'Sam', last: 'Okafor', email: 'sam.okafor@example.org', meta: 'System admin since Sep 2, 2026 · Added by Morgan Ellis' },
    { id: 'rt', first: 'Rachel', last: 'Tan', email: 'rachel.tan@example.org', meta: 'System admin since Nov 18, 2026 · Added by Sam Okafor' },
    { id: 'jr', email: 'jamie.ross@example.org', waiting: true, meta: 'Added Dec 22 by Morgan Ellis · Their setup link works until Dec 29' }
  ];
  var ADMINS = [['pr', 'Admin since Dec 10, 2026 · Added by Morgan Ellis, system admin'], ['df', 'Admin since Dec 10, 2026 · Added by Morgan Ellis, system admin'], ['hp', 'Admin since Mar 13 · Added by Priya Raman']];
  var who = function (id) { return D.member(id); };
  // The letter on the chapter color: white, or #1F2328 when that reads better (the higher contrast of the two).
  function ink(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '')); if (!m) return '#fff';
    var L = [0, 2, 4].map(function (i) { var c = parseInt(m[1].substr(i, 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
    var l = 0.2126 * L[0] + 0.7152 * L[1] + 0.0722 * L[2], dark = 0.0164; // #1F2328's luminance
    return 1.05 / (l + 0.05) >= (l + 0.05) / (dark + 0.05) ? '#fff' : '#1F2328';
  }
  var nm = function (x) { return x.first ? x.first + ' ' + x.last : x.email; };

  /* ---------- The app's own mark: the chapter's logo, or a plain letter mark from the app's name (never "HQ") ---------- */
  function letter() { return esc((APP().trim()[0] || 'A').toUpperCase()); }
  function mark(size, o) {
    o = o || {};
    var logo = o.logo || R().logo || (fresh() ? 'letter' : 'uploaded');
    if (logo === 'uploaded') return '<span class="sam-logo" style="--s:' + size + 'px" aria-hidden="true">' + window.M1.logo(size, { k: 0.86, r: 6 / 28 }) + '</span>';
    return '<span class="mark sam-letter' + (size !== 28 ? ' s' + size : '') + '" style="--s:' + size + 'px;font-size:' + Math.round(size * 0.56) + 'px' + (o.color ? ';background:' + esc(o.color) + ';color:' + ink(o.color) : '') + '" aria-hidden="true">' + letter() + '</span>';
  }

  /* ---------- Words: "HQ" never shows; the existing screens' wording is reworded as they're reused ---------- */
  function scrub(h) {
    return String(h)
      .replace(/APO HQ/g, esc(APP()))
      .replace(/>HQ’s /g, '>The app’s ').replace(/>HQ /g, '>The app ')
      .replace(/([.!?:] )HQ’s /g, '$1The app’s ').replace(/([.!?:] )HQ /g, '$1The app ')
      .replace(/\bHQ’s\b/g, 'the app’s').replace(/\bHQ\b/g, 'the app')
      .replace(/the app can’t read Cloudflare’s numbers yet/g, 'The app can’t read Cloudflare’s numbers yet');
  }

  /* ---------- The menu: seven pages; Help and the account button at the foot ---------- */
  var NAV = [['sam:system', 'System', 'gauge'], ['sam:services', 'Services', 'server'], ['sam:switches', 'Feature switches', 'toggle-right'], ['sam:admins', 'Admins', 'shield'], ['sam:sysadmins', 'System admins', 'key-round'], ['sam:log', 'Logs', 'scroll-text'], ['sam:settings', 'Settings', 'settings']];
  // A phone's bar holds five: what helps when something is wrong, then Settings. The menu button has all seven.
  var TABS = NAV.filter(function (t) { return t[0] !== 'sam:admins' && t[0] !== 'sam:sysadmins'; });
  // The account menu: their name, email and "System admin", then Your account and Sign out.
  function acct(ctx) {
    var items = '<div class="menu-who"><div class="row-title">' + esc(nm(ME)) + '</div><div class="row-meta">' + esc(ME.email) + '</div><div class="row-meta">System admin</div></div><div class="menu-div"></div>' +
      '<a href="#" class="menu-item" role="menuitem" data-go="sam:set.account">' + I('user', 16) + 'Your account</a><div class="menu-div"></div><a href="#" class="menu-item" role="menuitem" data-go="sam:signin">' + I('log-out', 16) + 'Sign out</a>';
    var pos = isD(ctx) ? (ctx.navMini ? 'left:8px' : 'left:16px') + ';bottom:60px' : 'top:60px;right:12px';
    return '<div class="backdrop clear" data-act="close-overlay"></div><div class="popover menu acct-menu open-in' + (isD(ctx) ? ' up' : '') + '" style="' + pos + '" role="menu" aria-label="Account">' + items + '</div>';
  }
  var GO = { 'stored-files': 'sam:files', files: 'sam:files', 'ss-alerts': 'sam:set.alerts', 'ss-uploads': 'sam:set.uploads', 'ss-twostep': 'sam:set.tsrules', 'ss-messages': 'sam:set.messages', sysset: 'sam:settings', system: 'sam:system', admins: 'sam:admins', switches: 'sam:switches', help: 'sam:help', signin: 'sam:signin' };
  // A screen reused from admin.js: its links and its own state changes stay inside this area.
  function reuse(p) {
    var fix = function (h) {
      return scrub(String(h || '').replace(/data-go="([a-z-]+)"/g, function (m, g) { return GO[g] ? 'data-go="' + GO[g] + '"' : m; })
        .replace(/data-act="(rs|rsm):([a-z-]+):/g, 'data-act="sa:$1:$2:'));
    };
    ['body', 'overlay', 'actionBar', 'toast', 'banner'].forEach(function (k) { if (p[k]) p[k] = fix(p[k]); });
    return p;
  }
  function wrap(ctx, p, cur) {
    var r = R();
    p.sys = true; p.sysNav = NAV.filter(function (t) { return !(r.noAdmins && t[0] === 'sam:admins'); }).map(function (t) { // noAdmins: a frame without the Admins page
      if (t[0] !== 'sam:services') return t;
      return [t[0], t[1], t[2], 0, { open: r.svcNav != null ? r.svcNav : cur === t[0], act: 'sa:svcnav', cur: p.sysSub || '', items: Object.keys(SVCS).map(function (k) { return ['sam:svc.' + k, SVCS[k][0], LIVE[SVCS[k][0]].ic]; }) }];
    }); p.sysTabs = TABS; p.nav = cur; p.sysMe = ME; p.sysHome = 'sam:system'; p.sysHelp = 'sam:help';
    p.mark = function (size, o) { var keep = CUR; CUR = r; try { return mark(size, o); } finally { CUR = keep; } }; // the shell draws it after this returns
    p.sysFoot = [['sam:help', 'Help', 'circle-help'], ['sam:set.account', 'Your account', 'user'], ['sam:signin', 'Sign out', 'log-out']];
    p.acct = acct(ctx); if (!CUR && Sref && Sref.overlay === 'account') ctx.acctOpen = true; p.shellCls = ''; p.appName = APP();
    if (r.toast) { p.toast = typeof r.toast === 'object' ? U.toast(r.toast.text, r.toast.v === 'danger' ? 'error' : r.toast.v) : U.toast(r.toast); r.toast = null; }
    return p;
  }

  /* ---------- Small parts ---------- */
  function confirmIt(ctx, o) {
    var body = (o.top || '') + (o.text ? '<p>' + o.text + '</p>' : '') + (o.extra || '');
    var main = U.btn(o.go, { v: o.green ? 'primary' : 'danger', size: bsz(ctx), act: o.act || 'close-overlay', disabled: o.disabled });
    if (!isP(ctx)) return SCR.dialog(ctx, { title: o.title, body: body, foot: U.btn(o.cancel || 'Cancel', { act: 'close-overlay', size: bsz(ctx), attrs: { 'data-autofocus': '' } }) + main, cls: o.cls });
    return SCR.sheet(ctx, { title: o.title, body: body, foot: main + U.btn(o.cancel || 'Cancel', { act: 'close-overlay', size: 'lg' }), stack: true, cls: o.cls });
  }
  function menuAt(btn, label, items, open) {
    return '<span class="sel-anchor ad-anchor">' + btn + (open ? '<div class="popover menu open-in ad-amenu" role="menu" aria-label="' + esc(label) + '">' + items.map(function (it) {
      if (it === '-') return '<div class="menu-div"></div>';
      return '<a href="#" class="menu-item' + (it[2] ? ' danger' : '') + '" role="menuitem" data-act="' + it[1] + '"><span>' + esc(it[0]) + '</span></a>';
    }).join('') + '</div>' : '') + '</span>';
  }
  function head(ctx, title, sub, action) {
    var btn = !action ? '' : !isP(ctx) ? U.btn(action[0], { v: 'primary', size: 'lg', act: action[1] }) : U.btn('', { v: 'icon', icon: 'plus', aria: action[0], size: 'lg', act: action[1] });
    return '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + btn + '</div>';
  }
  var gap = '<div style="height:24px"></div>';

  /* ================= System ================= */
  function system(ctx, r) {
    var st = {}, keep = D.meters[0].items, p;
    var own = rsOf('system'); for (var k0 in own) st[k0] = own[k0]; st.newCopy = fresh(); if (r.firstDay) { st.clean = true; st.firstDay = true; } // nothing stored yet, so no file lacks a record
    // A new copy has used almost nothing: a few compute hours, no email or jobs today, storage near empty, no backup yet.
    if (fresh()) D.meters[0].items = [{ name: 'Database hours', state: 'ok', pct: 2, fig: '1.6 of 100 hours', note: 'Resets Apr 1', aria: 'Database hours, 1.6 of 100 used, within limit' }, { name: 'Data transfer', state: 'ok', pct: 0, fig: '0.02 of 5 GB', note: 'Resets Apr 1', aria: 'Data transfer, 0.02 of 5 GB used, within limit' }];
    // The numbers are read once, when the page opens: no timer, so it never wakes the database by itself.
    st.readAt = r.readAt; st.reading = r.reading;
    if (fresh()) st.start = getStarted(ctx); else st.recent = (isD(ctx) ? '<div class="stack">' : '') + errorsBox() + recentBox(ctx) + (isD(ctx) ? '</div>' : '');
    try { p = reuse(SCR.S.system(ctx, st)); } finally { D.meters[0].items = keep; }
    if (r.noAdmins && r.overlay === 'first') p.overlay = peopleOverlay(ctx, r); // without an Admins page, the first admin is invited from System
    return wrap(ctx, p, 'sam:system');
  }
  // The latest changes to the app itself: when something breaks, what changed last is the first thing to rule out.
  function recentBox(ctx) {
    var rows = R().logRows ? R().logRows.filter(function (a) { return !a[8] || a[8].k === 'changes'; }) : LOG;
    return U.box({ title: 'Recent changes', body: rows.slice(0, isD(ctx) ? 5 : 3).map(function (a) {
      var by = a[0].indexOf('sys:') === 0 ? a[0].slice(4) : a[0] === 'dev' ? 'A developer' : U.name(who(a[0]));
      return U.row({ title: esc(by + ' ' + a[1].replace('{r}', a[2]).replace(/\.$/, '')), meta: a[4], link: !!a[7] && !a[6], go: a[7] });
    }).join('') + '<div class="row"><a href="#" data-act="rsm:audit:tab=changes|q=|overlay=" data-go="sam:log">See all</a></div>' });
  }
  // Errors nobody has marked as fixed: someone says "it's broken", and this says whether the app saw it too.
  function errorsBox() {
    var l = OTHER.filter(function (a) { return a[8].k === 'errors' && a[8].s === 'Open'; });
    return U.box({ title: 'Open errors', counter: l.length, body: l.slice(0, 3).map(function (a) { return U.row({ title: esc(a[8].p[1]), meta: esc(a[2]) + ' · ' + a[8].n + (a[8].n === 1 ? ' time' : ' times') + ', last ' + a[4], link: true, act: 'sa:errs' }); }).join('') + '<div class="row"><a href="#" data-act="sa:errs">See all errors</a></div>' });
  }
  // A new copy of the app: what to do first, in order. Each row goes to the page that does it.
  function getStarted(ctx) {
    var r = R(), done = r.started || {};
    var steps = [
      ['name', 'Give the app its name and logo', 'Members see it in the menu, on the sign-in page and in emails.', 'sam:set.name', 'image'],
      ['switches', 'Turn features on', 'All 49 are off in a new copy, so members see nothing yet. Start with Invitations and Roles and grants, so the first admin can join.', 'sam:switches', 'toggle-right'],
      // Until both are on for everyone, an invitation couldn't be sent or accepted, so the invite step sends the system admin to Feature switches.
      r.featuresOn ? ['admin', 'Invite the first admin', 'An admin sets up the chapter: its terms, members and permissions.', r.noAdmins ? '' : 'sam:admins', 'shield', r.noAdmins ? 'sa:ov:first' : ''] : ['admin', 'Invite the first admin', 'Turn on Invitations and Roles and grants first. Until then, an invitation can’t be accepted.', 'sam:switches', 'shield'],
      ['sysadmin', 'Add a second system admin', 'So someone else can sign in if you can’t.', 'sam:sysadmins', 'key-round']
    ];
    return '<div style="margin:16px 0 24px">' + U.box({ title: 'Get started', aside: '<span class="t-small muted">' + Object.keys(done).length + ' of 4 done</span>', body: steps.map(function (s, i) {
      return U.row({ lead: '<span class="set-ic">' + I(done[s[0]] ? 'circle-check' : s[4], 16) + '</span>', title: (i + 1) + '. ' + esc(s[1]), meta: esc(s[2]), link: true, go: s[3] || null, act: s[5] || null });
    }).join('') }) + '</div>';
  }
  function files(ctx, r) {
    var p = reuse(SCR.S.storedFiles(ctx, rsOf('stored-files')));
    p.back = 'System';
    p.body = p.body.replace('Everything the app keeps in Cloudflare R2. Files in use show where; delete them there unless you mean to.', 'Files in Cloudflare R2. Delete a file in use from the place shown.');
    return wrap(ctx, p, 'sam:system');
  }

  /* ================= Admins and System admins: one layout, one way to add ================= */
  function adminsBody(ctx, r) {
    var d = isD(ctx), list = fresh() ? [] : r.one ? ADMINS.slice(0, 1) : ADMINS;
    var sub = 'Admins run the chapter: they can change every member’s permissions, with or without a position, until the role is removed. People who look after the app itself are on <a href="#" data-go="sam:sysadmins">System admins</a>.';
    // While Invitations or Roles and grants isn't on for everyone, nothing offers to add an admin; the flash says which is missing.
    var OFF = { inv: ['Admins need Invitations turned on.', 'Until it’s on for everyone, an invitation can’t be sent or accepted, so no admin can be added.'], roles: ['Admins need Roles and grants turned on.', 'Until it’s on for everyone, the admin role can’t be given or removed.'], both: ['Admins need Invitations and Roles and grants turned on.', 'Until both are on for everyone, nobody can be invited or made an admin.'] }[r.off];
    var noRole = r.off === 'roles' || r.off === 'both';
    var h = head(ctx, 'Admins', sub, OFF ? null : ['Add an admin', 'sa:ov:add']);
    if (OFF) h += U.flash('info', OFF[0], OFF[1], { extra: '<div style="margin-top:8px">' + U.btn('Open feature switches', { size: bsz(ctx), go: 'sam:switches' }) + '</div>' }) + '<div style="height:16px"></div>';
    var rows = list.map(function (a) {
      var m = who(a[0]), open = r.overlay === 'amenu' && r.who === a[0];
      return '<div class="row ad-row">' + U.av(m, d ? 32 : 40) + '<div class="row-main"><div class="row-title">' + esc(U.name(m)) + '</div><div class="row-meta">' + esc(a[1]) + '</div></div>' +
        menuAt(U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + U.name(m), size: d ? 'md' : 'lg', act: open ? 'sa:ov:' : 'sa:ov:amenu:' + a[0] }), 'More for ' + U.name(m), [['Force password reset…', 'sa:ov:force:' + a[0]]].concat(a[0] === 'hp' ? [] : [['Reset two-step sign-in…', 'sa:ov:reset2:' + a[0]]], noRole ? [] : ['-', ['Remove admin role…', 'sa:ov:aremove:' + a[0], true]]), open) + '</div>';
    }).join('');
    var box1 = list.length ? U.box({ head: '<h2 class="t-section">Admins</h2>' + U.counter(list.length), cls: 'ad-relbox' + (r.overlay === 'amenu' ? ' ad-open' : ''), body: rows })
      : U.box({ title: 'Admins', body: U.empty({ icon: 'shield', title: 'No admins yet', text: 'Invite the first admin by email to set up the chapter.', btn: OFF ? '' : U.btn('Invite the first admin', { v: 'primary', size: bsz(ctx), act: 'sa:ov:first' }) }) });
    if (fresh()) return h.replace(U.btn('Add an admin', { v: 'primary', size: 'lg', act: 'sa:ov:add' }), '') + box1;
    var others = U.box({ title: 'Permission managers', counter: 2, body: '<div class="row"><p class="t-small muted">They aren’t admins, but their position lets them change permissions. Admins can’t reset two-step sign-in for them, so you do it here.</p></div>' +
      [['am', 'President'], ['mb', 'Treasurer']].map(function (x) { var id = x[0]; var b = U.btn('Reset two-step sign-in…', { size: isP(ctx) ? 'md' : 'sm', act: 'sa:ov:reset2:' + id }); return U.row({ lead: U.av(who(id), d ? 32 : 40), title: esc(U.name(who(id))), meta: 'Their role comes from being ' + x[1], extra: isP(ctx) ? '<div style="margin-top:8px">' + b + '</div>' : '', right: isP(ctx) ? '' : b }); }).join('') });
    return h + box1 + gap + others;
  }
  function sysadminsBody(ctx, r) {
    var d = isD(ctx), list = fresh() ? SYSADMINS.slice(0, 1) : SYSADMINS;
    // r.ranOut: the setup link of the one not set up yet has run out; a new one comes from its menu.
    if (r.ranOut) list = list.map(function (a) { return a.waiting ? Object.assign({}, a, { meta: 'Added Dec 22 by Morgan Ellis · Their setup link ran out on Dec 29' }) : a; });
    var sub = 'System admins look after the app itself: its limits, features and settings. They sign in separately and aren’t members of the chapter. People who run the chapter are on <a href="#" data-go="sam:admins">Admins</a>. Keep at least two, so one can let the other back in.';
    var h = head(ctx, 'System admins', sub, ['Add a system admin', 'sa:ov:sadd']);
    var rows = list.map(function (a) {
      var you = a.id === 'me', open = r.overlay === 'smenu' && r.who === a.id;
      var labels = (you ? U.lbl('', 'You') : '') + (a.waiting ? U.lbl('attention', 'Not set up yet') : '');
      var items = a.waiting ? [['Make a new setup link…', 'sa:ov:slink:' + a.id], '-', ['Remove system admin…', 'sa:ov:sremove:' + a.id, true]] : [['Reset password and two-step sign-in…', 'sa:ov:sreset:' + a.id], '-', ['Remove system admin…', 'sa:ov:sremove:' + a.id, true]];
      var lead = a.first ? U.av(a, d ? 32 : 40) : U.av(null, d ? 32 : 40, { icon: 'mail' });
      return '<div class="row ad-row">' + lead + '<div class="row-main"><div class="row-title sam-rt"><span>' + esc(nm(a)) + '</span>' + labels + '</div>' + (a.first ? '<div class="row-meta">' + esc(a.email) + '</div>' : '') + '<div class="row-meta">' + esc(a.meta) + '</div></div>' +
        // Your own row has no menu: your own password and two-step sign-in are in Your account, opened from your name.
        (you ? '' : menuAt(U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + nm(a), size: d ? 'md' : 'lg', act: open ? 'sa:ov:' : 'sa:ov:smenu:' + a.id }), 'More for ' + nm(a), items, open)) + '</div>';
    }).join('');
    var box = U.box({ head: '<h2 class="t-section">System admins</h2>' + U.counter(list.length), cls: 'ad-relbox' + (r.overlay === 'smenu' ? ' ad-open' : ''), body: rows +
      (list.length === 1 ? '<div class="row"><p class="t-small ad-attn" style="margin:0">You’re the only system admin. If you lose your phone and backup codes, nobody can let you back in. Add another.</p></div>' : '') });
    return h + box;
  }
  function peopleOverlay(ctx, r) {
    var o = r.overlay, w = r.who, d = isD(ctx);
    var cancel = U.btn('Cancel', { act: 'close-overlay', size: bsz(ctx) });
    var modal = function (title, body, green) { return isP(ctx) ? SCR.sheet(ctx, { title: title, body: body, foot: green + cancel, stack: true }) : SCR.dialog(ctx, { title: title, body: body, foot: cancel + green }); };
    if (o === 'amenu' || o === 'smenu') return '<div class="backdrop clear" data-act="close-overlay"></div>';
    if (o === 'add') {
      var body = U.field({ label: 'Member', hint: 'Only members can be admins.', input: '<div class="inp"><span class="v" style="gap:8px">' + U.av(who('jl'), 24) + '<span>Jordan Lee</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear', size: 'md' }) + '</div>' }) +
        '<p class="t-small muted" style="margin-top:12px">Admins can change every permission in the chapter until you or another admin remove the role.</p><p style="margin-top:12px"><a href="#" data-act="sa:ov:invite">Invite a new member</a></p>';
      return modal('Add an admin', body, U.btn('Add admin', { v: 'primary', size: bsz(ctx), act: 'sa:done:Jordan Lee is an admin.' }));
    }
    if (o === 'first' || o === 'invite') {
      var fe = r.err === 'empty', fd = r.err === 'dup', fm = r.err === 'member', fn = r.err === 'noacct';
      var memberErr = fm ? (o === 'invite' ? 'Alex Kim already has an account with this email. Go back and choose them.' : 'Alex Kim already has an account with this email. Choose them with “Add an admin” instead.') : fn ? 'Alex Kim is already a member with this email, but hasn’t set up an account yet. You can choose them once they have.' : null;
      var fb = U.field({ label: 'First name', inp: { value: fe ? '' : fm || fn ? 'Alex' : 'Priya', state: fe ? 'error' : '' }, err: fe ? 'Enter their first name.' : null }) + U.field({ label: 'Last name', inp: { value: fe ? '' : fm || fn ? 'Kim' : 'Raman', state: fe ? 'error' : '' }, err: fe ? 'Enter their last name.' : null }) +
        U.field({ label: 'Email', inp: { value: fe ? 'priya.raman@' : fm || fn ? 'alex.kim@example.edu' : 'priya.raman@example.edu', type: 'email', state: fe || fd || fm || fn ? 'error' : '' }, err: fe ? 'Enter an email address, like name@example.com.' : fd ? 'There’s already an invitation for that email. It’s on its way to them.' : memberErr }) +
        '<p class="t-small muted" style="margin-top:12px">They get an email to join the chapter. ' + (o === 'first' ? 'Once they’ve set up their account, they’re its first admin and can invite everyone else.' : 'Once they’ve set up their account, they’re a member and an admin.') + '</p>';
      return modal(o === 'first' ? 'Invite the first admin' : 'Invite an admin', fb, U.btn('Send invitation', { v: 'primary', size: bsz(ctx), act: 'sa:done:Invitation sent to priya.raman@example.edu.' }));
    }
    if (o === 'force' || o === 'aremove' || o === 'reset2') {
      var m = who(w), n = U.name(m);
      // The chapter always keeps someone who can change permissions: the only admin's role can't be removed.
      if (o === 'aremove' && r.one) { var close = U.btn('Close', { v: 'primary', size: bsz(ctx), act: 'close-overlay', attrs: { 'data-autofocus': '' } }), lb = '<p>The chapter needs someone who can change permissions. Add another admin first.</p>';
        return isP(ctx) ? SCR.sheet(ctx, { title: n + ' is the only admin', body: lb, foot: close, stack: true }) : SCR.dialog(ctx, { title: n + ' is the only admin', body: lb, foot: close }); }
      if (o === 'force') return confirmIt(ctx, { title: 'Force a password reset for ' + n + '?', text: 'They’re signed out everywhere now and emailed a link to choose a new one. They can’t sign in until they do. Use this when someone else may know their password.', go: 'Force password reset', act: 'sa:done:' + n + ' was signed out and emailed a link.' });
      if (o === 'reset2') return confirmIt(ctx, { title: 'Reset ' + n + '’s two-step sign-in?', text: 'Their authenticator app and backup codes stop working. Until they set it up again, their password alone signs them in, unless Settings requires two-step sign-in for them. Do this only once you’re sure it’s them asking.', go: 'Reset two-step sign-in', act: 'sa:done:Two-step sign-in reset for ' + n + '.' });
      return confirmIt(ctx, { title: 'Remove ' + n + '’s admin role?', text: 'They can no longer change permissions as an admin. They stay a member and keep their positions’ permissions.', go: 'Remove admin role', act: 'sa:done:' + n + ' is no longer an admin.' });
    }
    if (o === 'sadd') {
      var sb = U.field({ label: 'Email', inp: { value: r.err === 'bad' ? 'jamie.ross@' : r.err === 'dup' ? 'sam.okafor@example.org' : 'jamie.ross@example.org', type: 'email', live: true, aria: 'Email', state: r.err ? 'error' : '' }, err: r.err === 'bad' ? 'Enter an email address, like name@example.com.' : r.err === 'dup' ? 'That’s already a system admin.' : null }) +
        '<p class="t-small muted" style="margin-top:12px">They can turn features on and off, change every setting, and add or remove admins and system admins, you included. You get a setup link to send them yourself. Every system admin gets an email about it.</p>';
      return modal('Add a system admin', sb, U.btn('Add system admin', { v: 'primary', size: bsz(ctx), act: 'sa:ov:slinknew' }));
    }
    if (o === 'slinknew' || o === 'slinkdone') {
      var a0 = SYSADMINS.filter(function (x) { return x.id === (w || 'jr'); })[0] || SYSADMINS[3];
      var link = 'https://app.aposdsu.org/system/set-up/6Hq2…placeholder';
      var lb = '<p>Send this link to ' + esc(a0.email) + '. They choose their name and password with it, then set up two-step sign-in.</p>' +
        '<div class="codebox" style="margin-top:12px"><span class="t-mono">' + esc(link) + '</span>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy setup link', act: 'toast:Copied.', size: 'lg' }) + '</div>' +
        '<p class="t-small muted" style="margin-top:12px">It works once, until Jan 1 at 9:41 AM. This is the only time it’s shown: if it’s lost, make a new one from their row.</p>';
      var done = U.btn('Done', { v: 'primary', size: bsz(ctx), act: 'sa:done:' + (o === 'slinknew' ? 'Added. They show as Not set up yet until they use the link.' : 'Done.') });
      return isP(ctx) ? SCR.sheet(ctx, { title: 'Setup link', body: lb, foot: done, stack: true }) : SCR.dialog(ctx, { title: 'Setup link', body: lb, foot: done });
    }
    if (o === 'myemail') {
      var me = { bad: ['morgan.ellis@', 'Enter an email address, like name@example.com.'], same: [ME.email, 'That’s already your email.'], dup: ['sam.okafor@example.org', 'Another system admin uses that email.'] }[r.err];
      return modal('Change email', U.field({ label: 'New email', inp: { value: me ? me[0] : '', type: 'email', live: true, aria: 'New email', state: me ? 'error' : '' }, err: me ? me[1] : null }) +
        '<p class="t-small muted" style="margin-top:12px">You sign in with this address. It changes once you open the link we send to the new one, and your old address gets a notice.</p>', U.btn('Send link', { v: 'primary', size: bsz(ctx), act: 'sa:mailsent' }));
    }
    if (o === 'sudo') {
      var bk = r.sudoBackup, err = r.sudoErr;
      var field = bk ? U.field({ label: 'Backup code', hint: 'One of the codes you saved when you set up two-step sign-in. Each works once.', inp: { live: true, id: 'sam-sudo', mono: true, aria: 'Backup code', autocomplete: 'one-time-code', state: err ? 'error' : 'focus', value: err && err !== 'empty' ? '4f7k-29qx' : '' }, err: err === 'empty' ? 'Enter a backup code.' : err === 'used' ? 'That backup code was already used. Each works once.' : err ? 'That backup code didn’t work. Check it, or use your authenticator app.' : null })
        : U.field({ label: '6-digit code', hint: 'From your authenticator app.', inp: { live: true, id: 'sam-sudo', mono: true, aria: '6-digit code from your authenticator app', autocomplete: 'one-time-code', inputmode: 'numeric', state: err ? 'error' : 'focus', value: err === 'empty' ? '' : err === 'short' ? '482 9' : err ? '482 913' : '' }, err: err === 'empty' ? 'Enter the 6-digit code.' : err === 'short' ? 'Enter all 6 digits.' : err ? 'That code didn’t work. Try the newest code in your app.' : null });
      var body = '<p>System admins can change anything in the app, so this needs a code from your authenticator app first.</p><div style="margin-top:16px">' + field + '</div>' +
        '<p style="margin-top:8px"><a href="#" data-act="sa:sudobk">' + (bk ? 'Use your authenticator app instead' : 'Use a backup code instead') + '</a></p>' +
        '<p class="t-small muted" style="margin-top:12px">You won’t be asked again for 15 minutes.' + (err === true ? ' After 10 wrong codes in a row, every code is refused for 15 minutes, as at sign-in.' : '') + '</p>';
      var ok = U.btn('Confirm', { v: 'primary', size: bsz(ctx), act: 'sa:sudo' });
      return isP(ctx) ? SCR.sheet(ctx, { title: 'Confirm your identity', body: body, foot: ok + cancel, stack: true }) : SCR.dialog(ctx, { title: 'Confirm your identity', body: body, foot: cancel + ok });
    }
    if (o === 'sreset' || o === 'sremove' || o === 'slink') {
      var a = SYSADMINS.filter(function (x) { return x.id === w; })[0]; var n2 = nm(a);
      if (o === 'slink') return confirmIt(ctx, { title: 'Make a new setup link for ' + n2 + '?', text: 'The link you sent before stops working.', go: 'Make new link', green: true, act: 'sa:ov:slinkdone:' + a.id });
      if (o === 'sreset') return confirmIt(ctx, { title: 'Reset ' + n2 + '’s password and two-step sign-in?', text: 'Both stop working and they’re signed out everywhere now. You get a setup link to send them, and they can’t sign in until they use it. Do this only once you’re sure it’s them asking. Every system admin gets an email about it.', go: 'Reset sign-in', act: 'sa:ov:slinkdone:' + a.id });
      return confirmIt(ctx, { title: 'Remove ' + n2 + ' as a system admin?', text: 'They’re signed out everywhere now and can’t sign in again. What they changed stays, with their name in the logs. Every system admin gets an email about it.', go: 'Remove system admin', act: 'sa:done:' + n2 + ' was removed.' });
    }
    return '';
  }
  function admins(ctx, r) { return wrap(ctx, { body: adminsBody(ctx, r), overlay: peopleOverlay(ctx, r) }, 'sam:admins'); }
  function sysadmins(ctx, r) { return wrap(ctx, { body: sysadminsBody(ctx, r), overlay: peopleOverlay(ctx, r) }, 'sam:sysadmins'); }

  /* ================= Feature switches ================= */
  // Every switch: [name, label, what it covers, area]. Words reworded where the code's say "HQ".
  var AREAS = [['sign', 'Sign-in and accounts'], ['mem', 'Members and roles'], ['term', 'Terms and requirements'], ['ev', 'Events and calendars'], ['money', 'Money and the store'], ['news', 'News, messages and files'], ['rep', 'Reports'], ['run', 'Running the app']];
  var SW = [
    ['two-step-sign-in', 'Two-step sign-in', 'A code from the member’s phone after their password', 'sign'],
    ['google-sign-in', 'Google sign-in', 'Signing in with Google, and connecting a Google account in Settings', 'sign'],
    ['force-password-reset', 'Force password reset', 'Signing a member out and making them choose a new password', 'sign'],
    ['invitations', 'Invitations', 'Inviting by email, importing a spreadsheet, and accepting an invitation', 'sign'],
    ['roster', 'Members', 'The Members page, profiles, and the chapter’s profile fields', 'mem'],
    ['member-filters', 'Member filters', 'Saving filters on the officer table to use again, and filtering the Members page', 'mem'],
    ['member-timeline', 'Member timeline', 'The timeline on a member’s profile, and officers’ private notes', 'mem'],
    ['family-tree', 'Family tree', 'The family tree, families, and bigs and littles on profiles', 'mem'],
    ['apoonline-import', 'APOonline import', 'Adding members from an APOonline export, without adding anyone twice', 'mem'],
    ['remove-members', 'Removing members', 'Removing a member from the chapter, and bringing them back', 'mem'],
    ['groups-and-positions', 'Groups and positions', 'Groups, their positions, and who holds each one each term', 'mem'],
    ['roles-and-grants', 'Roles and grants', 'Deciding what each officer can see and change', 'mem'],
    ['transitions', 'Transitions', 'Handing a position to its next holder, with its permissions', 'mem'],
    ['start-a-term', 'Start a new term', 'Starting the next term on its first day, with what you choose to carry over', 'term'],
    ['requirements', 'Requirements', 'Manage requirements: what members owe each term', 'term'],
    ['tasks', 'Tasks', 'Tasks officers set for members, ticked off on Requirements and followed on Manage requirements', 'term'],
    ['form-builder', 'Form builder', 'Tasks done by a form: building its questions, members filling it in, and sending answers', 'term'],
    ['events', 'Events', 'Creating and editing chapter events, each event’s page, and volunteering to chair', 'ev'],
    ['check-in', 'Check-in', 'Checking in to events with the organiser’s changing QR code, checking people in by hand, and the chapter’s check-in settings', 'ev'],
    ['waiting-list', 'Waiting lists', 'Waiting for a spot in a full event', 'ev'],
    ['guests', 'Guests', 'Adding guests to an event by email or by name, and changing their answers', 'ev'],
    ['carpools', 'Carpools', 'Offering to drive to an event and taking a seat in a member’s car', 'ev'],
    ['linked-events', 'Linked events', 'Events in parts, with credit only for attending all of them', 'ev'],
    ['minutes', 'Meeting minutes', 'The Minutes box on an event’s page, and linking a Google Doc to it', 'ev'],
    ['month-calendar', 'Calendar views', 'Day, Week and Month on the Events page, Filter, the summary boxes and calendar colors', 'ev'],
    ['calendar-reading', 'Calendar reading', 'Connecting a Google Calendar, your own events on the calendar, and Free time', 'ev'],
    ['calendar-adding', 'Adding events to Google Calendar', 'Putting events members sign up for on their own Google Calendar', 'ev'],
    ['calendar-sharing', 'Calendar sharing', 'Sharing calendars by email, subscribing to them, and an event’s Share button', 'ev'],
    ['subscribed-calendars', 'Subscribed calendars', 'Adding calendars other chapters share, and their events on Events', 'ev'],
    ['google-calendars', 'Google calendars', 'A public Google calendar for each requirement and chapter calendar, kept in step with the app’s events', 'ev'],
    ['dues', 'Dues', 'What I owe, and the Money page’s dues, fees and recorded payments', 'money'],
    ['ledger', 'Ledger', 'The Money page’s ledger: money in and out, and its CSV', 'money'],
    ['store', 'Store', 'The chapter store: items, ordering, cancelling, and marking orders paid and picked up', 'money'],
    ['announcements', 'Announcements', 'Announcements, Manage announcements, and announcements on home and in Search', 'news'],
    ['blog', 'Blog', 'The Blog, writing and approving posts, author pages, Settings › Blog, and blog posts in Search', 'news'],
    ['notifications', 'Notifications', 'The bell, the Notifications page, and the notifications the app sends', 'news'],
    ['push-notifications', 'Push notifications', 'Notifications on a phone or computer, even while the app is closed', 'news'],
    ['messages', 'Private messages', 'Messages between members, and Message reports', 'news'],
    ['group-email', 'Group email', 'Writing one email to chosen members, and the emails sent', 'news'],
    ['shared-files', 'Shared files', 'The Shared files and Manage shared files pages, and adding a file by link', 'news'],
    ['home-page', 'Home page', 'Customize home: members move and hide the blocks on their home page', 'news'],
    ['reports', 'Reports', 'Reports, starting with the Member details report and its CSV', 'rep'],
    ['report-builder', 'Report builder', 'Building, saving, sharing and downloading your own reports', 'rep'],
    ['leaderboards', 'Leaderboards', 'The Leaderboards page: each requirement’s members ranked by credit', 'rep'],
    ['chapter-setup', 'Chapter setup', 'The setup checklist, and the chapter’s name, time zone, logo, color and menu', 'run'],
    ['audit-log', 'Audit log', 'The Audit log page: every change, who made it and when', 'run'],
    ['bug-reports', 'Bug reports', 'Report a bug in the menu, which posts a public GitHub issue', 'run'],
    ['backup-overdue-email', 'Backup overdue email', 'The email to the system admin and the advisor when a backup is late', 'run']
  ];
  var BY = {}; SW.forEach(function (s) { BY[s[0]] = s; });
  var START = { 'calendar-reading': 'off', 'calendar-adding': 'off', messages: 'off', 'start-a-term': 'off', 'report-builder': 'off', blog: 'some', 'subscribed-calendars': 'some', store: 'some' };
  var SOME = { blog: [['g', 'Testers', '6 people'], ['m', 'df', 'Admin']], 'subscribed-calendars': [['g', 'Testers', '6 people']], store: [['g', 'Testers', '6 people']] };
  var SOME_N = { blog: '7 people', 'subscribed-calendars': '6 people', store: '6 people' };
  // Not ready: it can't work yet, whatever the switch says. Turning it on is refused, with the reason.
  var NOT_READY = { 'calendar-adding': 'Google hasn’t approved the calendar permission yet. You can turn it on once it has.' };
  var WORD = { off: 'Off', some: 'Some people', all: 'Everyone' };
  var HIST0 = {
    blog: ['Sam Okafor, system admin, turned it on for Testers and Diego Flores · Mar 14, 4:10 PM'],
    messages: ['A developer turned it off · Mar 7, 9:02 AM', 'Morgan Ellis, system admin, turned it on for everyone · Nov 30, 1:15 PM'],
    roster: (function () { var a = []; for (var i = 0; i < 14; i++) a.push((i % 2 ? 'Sam Okafor' : 'Morgan Ellis') + ', system admin, ' + (i % 2 ? 'turned it off' : 'turned it on for everyone') + ' · ' + ['Mar 2', 'Feb 28', 'Feb 20', 'Feb 14', 'Feb 9', 'Feb 1', 'Jan 26', 'Jan 19', 'Jan 12', 'Jan 5', 'Dec 30', 'Dec 22', 'Dec 15', 'Dec 8'][i] + ', 10:0' + (i % 9) + ' AM'); return a; })(),
    'start-a-term': [],
    'calendar-adding': []
  };
  function savedOf(n) { var r = R(); if (r.saved[n]) return r.saved[n]; if (fresh()) return 'off'; return START[n] || 'all'; }
  // The people chosen for a feature. r.ppl: features given the same people together.
  var TESTERS = [['g', 'Testers', '6 people']];
  function someOf(n) { return R().ppl[n] ? TESTERS : SOME[n] || TESTERS; }
  function someN(n) { return R().ppl[n] ? '6 people' : SOME_N[n] || '6 people'; }
  function dropPpl(r) { Object.keys(chg()).forEach(function (k) { delete r.ppl[k]; }); }
  function nowOf(n) { var c = chg(); return c[n] || savedOf(n); }
  function histOf(n) { var r = R(); var base = fresh() ? [] : HIST0[n] || []; return (r.hist[n] || []).concat(base); }
  function who2(n) { var s = nowOf(n); return s === 'some' ? (R().nobody === n ? 'Nobody chosen' : someN(n)) : ''; }
  function stateLbl(n) {
    var s = nowOf(n);
    return s === 'all' ? '<span class="t-small muted">Everyone</span>' : s === 'some' ? U.lbl('accent', who2(n) || 'Some people') : U.lbl('', 'Off');
  }
  // For a screen reader only: on screen a changed row has a bar down its left edge, and the save bar counts them.
  function changedSr(n) { var c = chg(); return c[n] ? '<span class="sr-only">, not saved, was ' + WORD[savedOf(n)] + '</span>' : ''; }
  function counts() { var c = { all: 0, off: 0, on: 0, some: 0 }; SW.forEach(function (s) { var v = nowOf(s[0]); c.all++; if (v === 'off') c.off++; else if (v === 'some') c.some++; else c.on++; }); return c; }
  function shown(r) {
    var q = (r.q || '').trim().toLowerCase(), f = r.f || 'all';
    return SW.filter(function (s) {
      var v = nowOf(s[0]);
      if (f === 'off' && v !== 'off') return false; if (f === 'on' && v !== 'all') return false; if (f === 'some' && v !== 'some') return false;
      return !q || (s[1] + ' ' + s[2]).toLowerCase().indexOf(q) >= 0;
    });
  }
  function cb(on, label, act, mixed) { return '<span class="cb' + (on ? ' on' : '') + (mixed ? ' mixed' : '') + '" role="checkbox" tabindex="0" aria-checked="' + (mixed ? 'mixed' : on ? 'true' : 'false') + '" aria-label="' + esc(label) + '" data-act="' + act + '">' + (mixed ? I('minus', 16) : on ? I('check', 16) : '') + '</span>'; }
  function switches(ctx, r) {
    var d = isD(ctx), c = counts(), list = shown(r), sel = Object.keys(r.sel).filter(function (k) { return r.sel[k]; });
    var h = head(ctx, 'Feature switches', 'Turn features on for some people or everyone. Changes apply when you save.');
    if (r.loadFailed) { var pf = { body: h + U.flash('danger', 'The app couldn’t load the feature switches. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'toast:Loading…' }) + '</div>' }), width: 'full' }; wrap(ctx, pf, 'sam:switches'); return pf; }
    if (r.loading) {
      // The toolbar (disabled), two areas of skeleton rows, and the totals as skeleton bars.
      var sk = isP(ctx) ? 3 : 5, area = function () { return U.box({ head: '<span class="skel" style="width:160px;height:16px"></span>', body: U.skelRows(sk) }); };
      var tl = '<div class="sam-fsbar"><div class="sam-q">' + U.input({ icon: 'search', ph: 'Search features', aria: 'Search features', state: 'disabled' }) + '</div></div>';
      var tb = U.box({ head: '<span class="skel" style="width:120px;height:16px"></span>', body: U.skelRows(4) });
      var pl = { body: h + '<div class="sam-sum" aria-busy="true">' + SCR.summaryCols(ctx, tl + '<div class="sam-areas">' + area() + '<div style="height:16px"></div>' + area() + '</div>', d ? [tb] : [], !d, 'Chosen feature') + '</div>', width: 'full' };
      wrap(ctx, pl, 'sam:switches'); return pl;
    }
    if (fresh()) h += U.flash('attention', 'Every feature is off in a new copy of the app.', 'Members see an almost empty app until you turn features on. Start with Invitations and Roles and grants, so the first admin can join, then Members, Events and Requirements.') + '<div style="height:16px"></div>';
    var FL = [['all', 'All', c.all], ['off', 'Off', c.off], ['some', 'Some people', c.some], ['on', 'Everyone', c.on]], fcur = FL.filter(function (x) { return x[0] === (r.f || 'all'); })[0];
    var showSel = U.selectBtn({ value: 'Show: ' + fcur[1] + ' (' + fcur[2] + ')', aria: 'Show', open: r.fmenu, act: 'sa:fmenu', options: FL.map(function (x) { return x[1] + ' (' + x[2] + ')'; }), cur: fcur[1] + ' (' + fcur[2] + ')', pick: 'sa:fpick', wrapStyle: 'display:block' });
    var tools = '<div class="sam-fsbar"><div class="sam-q">' + U.input({ icon: 'search', ph: 'Search features', live: true, id: 'sam-q', value: r.q || '', aria: 'Search features', clear: !!r.q, clearAct: 'sa:q:' }) + '</div>' + (isP(ctx) ? '<div class="sam-show">' + showSel + '</div></div>' : '') +
      (isP(ctx) ? '' : U.tabs([{ t: 'All', n: c.all, cur: (r.f || 'all') === 'all', act: 'sa:f:all' }, { t: 'Off', n: c.off, cur: r.f === 'off', act: 'sa:f:off' }, { t: 'Some people', n: c.some, cur: r.f === 'some', act: 'sa:f:some' }, { t: 'Everyone', n: c.on, cur: r.f === 'on', act: 'sa:f:on' }], 'sam-ftabs') + '</div>');
    var bulk = sel.length ? '<div class="bulk-bar sam-bulk" role="region" aria-label="Selected features">' + cb(true, 'Clear selection', 'sa:clear') + '<b>' + sel.length + ' selected</b>' +
      (sel.length > list.filter(function (s) { return r.sel[s[0]]; }).length ? '<span class="muted t-small">' + (sel.length - list.filter(function (s) { return r.sel[s[0]]; }).length) + ' not shown</span>' : '') + '<span style="flex:1"></span>' +
      (d ? '' : U.btn('Change visibility', { size: 'sm', act: 'sa:ov:many' })) + U.btn('Clear', { v: 'invisible', size: 'sm', act: 'sa:clear' }) + '</div>' : '';
    var groups = AREAS.map(function (a) {
      var items = list.filter(function (s) { return s[3] === a[0]; }); if (!items.length) return '';
      var allSel = items.every(function (s) { return r.sel[s[0]]; }), some = !allSel && items.some(function (s) { return r.sel[s[0]]; });
      var onN = items.filter(function (s) { return nowOf(s[0]) !== 'off'; }).length;
      var rows = items.map(function (s) { return swRow(ctx, r, s); }).join('');
      return U.box({ head: cb(allSel, 'Select every feature in ' + a[1], 'sa:selarea:' + a[0], some) + '<h2 class="t-section">' + esc(a[1]) + '</h2>', aside: '<span class="t-small muted">' + onN + ' of ' + items.length + ' on</span>', cls: 'sam-area', body: rows });
    }).join('<div style="height:16px"></div>');
    if (!list.length) groups = U.box({ body: U.empty({ icon: 'search', title: 'No features match', text: 'Try another word, or show All.' }) });
    var n = nChg(), bar = n ? saveBar(ctx, n) : '';
    var main = tools + (bulk ? '<div class="sam-sticky">' + bulk + '</div>' : '') + '<div class="sam-areas">' + groups + '</div>';
    // Desktop: beside the list, whatever is being changed: the ticked features, or the chosen one. Tablets and phones: its own page.
    var boxes = d ? (sel.length > 1 ? manyBoxes(ctx, r, sel) : featureBoxes(ctx, r, sel[0] || chosen(r))) : [];
    var p = { body: h + '<div class="sam-sum">' + SCR.summaryCols(ctx, main, boxes, !d, 'Chosen feature') + '</div>', width: 'full', actionBar: n ? bar : null, deskBar: true, overlay: swOverlay(ctx, r) };
    wrap(ctx, p, 'sam:switches'); if (n) p.shellCls += ' sam-hasbar';
    return p;
  }
  function chosen(r) { return r.panel && BY[r.panel] ? r.panel : null; }
  // Nothing chosen yet: the column says what the three choices mean, the one thing a new system admin has to know here.
  function chooseBox() {
    return [U.box({ title: 'Choose a feature', body: '<div class="row"><p class="t-small muted">Pick one from the list to change who has it and see its history. Tick several to change them together.</p></div>' +
      U.row({ title: 'Off', meta: 'Its pages say “Page not found”. Nothing in it is deleted.' }) + U.row({ title: 'Some people', meta: 'Only the people and groups you choose, to try it first.' }) + U.row({ title: 'Everyone', meta: 'Every member whose permissions allow it.' }) })];
  }
  function featureBoxes(ctx, r, n) {
    if (!n) return chooseBox();
    var pt = detail(ctx, r, n, { parts: true });
    return [U.box({ head: '<h2 class="t-section">' + esc(BY[n][1]) + '</h2>', cls: 'sam-fbox', body: '<div class="sum-pad">' + '<p class="t-small muted">' + pt.covers + '</p>' + pt.who + pt.ready + '</div>' }), U.box({ title: 'History', body: pt.hist }) + pt.more];
  }
  function swRow(ctx, r, s) {
    var n = s[0], d = isD(ctx), on = !!r.sel[n], v = nowOf(n), nr = NOT_READY[n];
    var meta = esc(s[2]) + (nr ? '<div class="sam-nr">' + I('clock', 16) + '<span>Not ready: ' + esc(nr) + '</span></div>' : '');
    var status = '<div class="sam-st">' + stateLbl(n) + '</div>';
    // While anything is ticked, pressing a row ticks or unticks it, so only the ticked features are being changed.
    var picking = Object.keys(r.sel).some(function (k) { return r.sel[k]; });
    var open = picking ? 'sa:sel:' + n : d ? 'sa:panel:' + n : 'go:sam:sw.' + n; // desktop: the summary column; tablets and phones: its own page
    return '<div class="row sam-row' + (on ? ' sel' : '') + (d && !picking && chosen(r) === n ? ' dp-on' : '') + (chg()[n] ? ' sam-chg' : '') + '">' + cb(on, 'Select ' + s[1], 'sa:sel:' + n) +
      '<a href="#" class="row-main sam-open" data-act="' + open + '"><div class="row-title">' + esc(s[1]) + '</div><div class="row-meta">' + meta + '</div>' + (d ? '' : status) + changedSr(n) + '</a>' +
      (d ? status : '') + (d && !picking ? I('chevron-right', 16, 'chev') : '') + '</div>';
  }
  function saveBar(ctx, n) {
    var d = isD(ctx);
    return '<span class="sam-barn" role="status"><b>' + n + (isP(ctx) ? '' : n === 1 ? ' change' : ' changes') + ' not saved</b></span><span class="grow"></span>' +
      U.btn('Cancel', { v: 'invisible', size: d ? 'md' : 'bar', act: 'sa:ov:discard' }) + U.btn(n === 1 ? 'Save change' : 'Save ' + n + ' changes', { v: 'primary', size: d ? 'md' : 'bar', act: 'sa:ov:save' });
  }
  // Visibility, the one control for one feature or several: the same three choices, words and people chooser.
  function visField(ctx, names) {
    var many = names.length > 1, able = names.filter(function (n) { return !NOT_READY[n]; }), held = names.filter(function (n) { return NOT_READY[n]; });
    var vals = (able.length ? able : names).map(nowOf), v = vals.every(function (x) { return x === vals[0]; }) ? vals[0] : '', act = function (x) { return many ? 'sa:setsel:' + x : 'sa:set:' + names[0] + ':' + x; };
    var it = many ? 'them' : 'it', its = many ? 'Their' : 'Its', stuck = !able.length && v === 'off';
    var opts = [['off', 'Off', 'Nobody has ' + it + '. ' + its + ' pages say “Page not found”. Nothing in ' + it + ' is deleted.'], ['some', 'Some people', 'Only the people and groups you choose, to try ' + it + ' first.'], ['all', 'Everyone', 'Every member whose permissions allow ' + it + '.']];
    var key = function (n) { return someOf(n).map(function (x) { return x[1]; }).join(); }, same = able.every(function (n) { return key(n) === key(able[0]); });
    var add = { icon: 'search', ph: 'Add a person or group' }, none = !many && R().nobody === names[0], n0 = able[0] || names[0], ppl = '';
    if (v === 'some') ppl = '<div class="sam-ppl">' + (none ? U.field({ label: 'People and groups', input: U.input({ icon: 'search', ph: 'Add a person or group', state: 'error', aria: 'Add a person or group' }), err: 'Choose at least one person, group, position or account type.' })
      : many && !same ? '<p class="t-small muted" style="margin-bottom:8px">Each has its own people now.</p>' + U.btn('Use the same people', { size: 'sm', act: 'sa:setsel:some' })
      : U.input(add) + someOf(n0).map(function (x) {
        return x[0] === 'g' ? U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: x[1], meta: 'Group · ' + x[2], act: 'toast:Removed. Save changes to keep it.' }) : U.chosen({ lead: U.av(who(x[1]), 32), name: U.name(who(x[1])), meta: x[2], act: 'toast:Removed. Save changes to keep it.' });
      }).join('') + '<p class="t-small muted" style="margin-top:8px">' + esc(someN(n0)) + ' see ' + it + '. <a href="#" data-act="sa:ov:seewho:' + n0 + '">See who</a></p>') + '</div>';
    var radios = opts.map(function (o) { return stuck && o[0] !== 'off' ? '<label class="check-row locked"><span class="rb" role="radio" aria-checked="false" aria-disabled="true"></span><span><span>' + o[1] + '</span><div class="row-meta">' + o[2] + '</div></span></label>' : U.radio(v === o[0], o[1], o[2], act(o[0])) + (o[0] === 'some' ? ppl : ''); }).join('');
    var mixed = many && !v ? '<div class="f-hint">Now: ' + ['all', 'some', 'off'].map(function (x) { var k = vals.filter(function (y) { return y === x; }).length; return k ? k + ' ' + WORD[x] : ''; }).filter(Boolean).join(', ') + '. Picking one sets all of them.</div>' : '';
    var wait = held.length ? '<p class="t-small muted" style="margin-top:8px">' + (many ? esc(held.map(function (n) { return BY[n][1]; }).join(', ')) + ' isn’t ready, so it stays Off. ' : 'Not ready: ') + esc(NOT_READY[held[0]]) + '</p>' : '';
    return '<div class="field" style="margin-top:8px"><div class="f-label">Visibility</div>' + mixed + '<div role="radiogroup" aria-label="Visibility of ' + (many ? names.length + ' features' : esc(BY[names[0]][1])) + '">' + radios + '</div>' + wait + '</div>';
  }
  // Several ticked: the column changes them together, so nothing else is open beside the list.
  function manyBoxes(ctx, r, names) {
    return [U.box({ title: names.length + ' features', cls: 'sam-fbox', body: '<div class="sum-pad"><p class="t-small muted">' + names.map(function (n) { return esc(BY[n][1]); }).join(', ') + '</p>' + visField(ctx, names) + '</div>' })];
  }
  // The details: who sees it, choosing some people, and its history. In the summary column on desktop; on tablets and phones its own page.
  function detail(ctx, r, n, o) {
    var s = BY[n], v = nowOf(n), nr = NOT_READY[n], d = isD(ctx);
    var hist = histOf(n), HN = r.histAll === n ? 13 : 3; // the last three, then ten more at a time
    var whoF = visField(ctx, [n]);
    var hrow = function (t) { var i = t.lastIndexOf(' · '); return U.row({ title: esc(i > 0 ? t.slice(0, i) : t), meta: i > 0 ? esc(t.slice(i + 3)) : '' }); };
    var histRows = hist.length ? hist.slice(0, HN).map(hrow).join('') : U.emptyRow('Not changed yet.');
    var more = hist.length > HN ? U.showMore({ shown: HN, total: hist.length, step: 10, act: 'sa:morehist' }) : '';
    // Two features have settings of their own: the switch says who has it, the settings say how it works.
    var SETS = { 'two-step-sign-in': ['Two-step sign-in settings', 'sam:set.tsrules'], messages: ['Messages settings', 'sam:set.messages'] }[n];
    var ready = SETS && !(n === 'messages' && savedOf(n) === 'off') ? '<p class="t-small" style="margin-top:12px"><a href="#" data-go="' + SETS[1] + '">' + SETS[0] + '</a></p>' : '';
    if (o && o.parts) return { covers: esc(s[2]), who: whoF, hist: histRows, more: more, ready: ready };
    var hb = U.box({ title: 'History', body: histRows }) + more;
    return '<h2 class="t-section">' + esc(s[1]) + '</h2><p class="t-small muted" style="margin:4px 0 16px">' + esc(s[2]) + '</p>' +
      whoF + ready +
      '<div style="height:16px"></div>' + hb + (d ? '' : '');
  }
  function swPage(ctx, r, n) {
    var nn = nChg();
    var p = { back: 'Feature switches', width: 'form', body: detail(ctx, r, n).replace('<h2 class="t-section">', '<h1 class="t-page" style="margin-bottom:0">').replace(/<\/h2><p class="t-small muted" style="margin:4px 0 16px">/, '</h1><p class="t-small muted" style="margin:4px 0 16px">'), actionBar: nn ? saveBar(ctx, nn) : null, deskBar: true, overlay: swOverlay(ctx, r) };
    return wrap(ctx, p, 'sam:switches');
  }
  function swOverlay(ctx, r) {
    var o = r.overlay, c = chg(), keys = Object.keys(c);
    if (o === 'many') {
      var ns = Object.keys(r.sel).filter(function (k) { return r.sel[k]; }), mb = '<p class="t-small muted">' + ns.map(function (n) { return esc(BY[n][1]); }).join(', ') + '</p>' + visField(ctx, ns), t = ns.length === 1 ? BY[ns[0]][1] : ns.length + ' features', done = U.btn('Done', { act: 'close-overlay', size: isP(ctx) ? 'lg' : bsz(ctx) });
      return isP(ctx) ? SCR.sheet(ctx, { title: t, body: mb, foot: done, stack: true }) : SCR.dialog(ctx, { title: t, body: mb, foot: done });
    }
    if (o === 'seewho') {
      // Everyone the chosen people and groups reach, each person once, A to Z.
      var ids = ['df', 'en', 'gl', 'hp', 'jl', 'mc', 'sg'].slice(0, parseInt(someN(r.who), 10)), list = ids.map(function (id) { return who(id); }).filter(Boolean).sort(function (x, y) { return U.name(x).localeCompare(U.name(y)); });
      var body = '<p class="t-small muted" style="margin:0 0 8px">' + list.length + ' people</p>' + list.map(function (m) { return U.row({ lead: U.av(m, 32), title: esc(U.name(m)) }); }).join('');
      var close = U.btn('Close', { act: 'close-overlay', size: isP(ctx) ? 'lg' : bsz(ctx) });
      return isP(ctx) ? SCR.sheet(ctx, { title: 'Visibility', body: body, foot: close, stack: true }) : SCR.dialog(ctx, { title: 'Visibility', body: body, foot: close });
    }
    if (o === 'leave') {
      var n = keys.length;
      return confirmIt(ctx, { title: 'Discard your changes?', text: (n === 1 ? '1 change' : n + ' changes') + ' to feature switches will be lost.', go: 'Discard', act: 'sa:leave', cancel: 'Keep editing' });
    }
    if (o === 'discard') return confirmIt(ctx, { title: 'Discard your changes?', text: (keys.length === 1 ? '1 change' : keys.length + ' changes') + ' to feature switches will be lost.', go: 'Discard', act: 'sa:discard', cancel: 'Keep editing' });
    if (o === 'save') {
      var nb = keys.filter(function (k) { return r.nobody === k && c[k] === 'some'; });
      var nr = keys.filter(function (k) { return NOT_READY[k] && c[k] !== 'off'; }), ok = keys.filter(function (k) { return nr.indexOf(k) < 0 && nb.indexOf(k) < 0; });
      var line = function (k) { return '<li><b>' + esc(BY[k][1]) + '</b>: ' + WORD[savedOf(k)] + (savedOf(k) === 'some' && c[k] === 'some' ? ' (' + esc(SOME_N[k] || '6 people') + ')' : '') + ' to ' + WORD[c[k]] + (c[k] === 'some' ? ' (' + esc(someN(k)) + ')' : '') + '</li>'; };
      var body = '<p>' + (ok.length === 1 ? 'This changes who sees 1 feature, within a minute:' : 'This changes who sees ' + ok.length + ' features, within a minute:') + '</p><ul class="sam-list">' + ok.map(line).join('') + '</ul>';
      if (ok.some(function (k) { return c[k] === 'off'; })) body += '<p class="t-small muted" style="margin-top:8px">Features turned off disappear for members within a minute. Nothing in them is deleted.' + (ok.indexOf('two-step-sign-in') >= 0 && c['two-step-sign-in'] === 'off' ? ' Members sign in with only their password or Google within a minute. What they set up is kept.' : '') + '</p>';
      if (nb.length) body = U.flash('danger', BY[nb[0]][1] + ' can’t be saved yet: choose at least one person for it, or pick Off or Everyone.') + '<ul class="sam-list" style="margin-top:12px"><li><b>' + esc(BY[nb[0]][1]) + '</b>: ' + WORD[savedOf(nb[0])] + ' to Some people</li></ul><div style="height:8px"></div>' + body;
      if (nr.length) body += '<div style="margin-top:12px">' + U.flash('attention', nr.map(function (k) { return BY[k][1]; }).join(', ') + ' stays off.', NOT_READY[nr[0]]) + '</div>';
      // Start a new term turned on for everyone: the terms there are, decided here once (Feature switches › Start a new term).
      if (ok.indexOf('start-a-term') >= 0 && c['start-a-term'] === 'all') { var tick = r.termQ !== 'no';
        body += '<div class="sam-q2"><div class="f-label">Start a new term: your terms</div><p class="t-small muted" style="margin-bottom:8px">What you choose here is final for the terms there are. Each term added from now on is carried over.</p>' +
          U.check(tick, 'Carry over into Fall 2027', tick ? 'Officers, roles, requirements and statuses from Spring 2027, on Aug 24.' : 'It starts on Aug 24 with only what’s been set up by hand.', 'sa:termq:' + (tick ? 'no' : 'yes')) +
          '<div class="check-row locked"><span class="set-ic">' + I('minus', 16) + '</span><span><span>Spring 2027</span><div class="row-meta">Left as it is: it’s under way</div></span></div></div>'; }
      if (!ok.length) return confirmIt(ctx, { title: 'Nothing can be saved yet', text: '', extra: body, go: 'Close', green: true, act: 'close-overlay' });
      return confirmIt(ctx, { title: ok.length === 1 ? 'Save this change?' : 'Save these ' + ok.length + ' changes?', extra: body, go: nb.length ? 'Save the other ' + ok.length : ok.length === 1 ? 'Save change' : 'Save ' + ok.length + ' changes', green: true, act: 'sa:save', cls: 'sam-wide' });
    }
    if (o === 'failed' && r.failedHow) { var nn = keys.length, txt = r.failedHow === 'noanswer' ? (nn === 1 ? 'The app didn’t answer, so your change wasn’t saved. Check your connection and try again.' : 'The app didn’t answer, so none of the ' + nn + ' changes were saved. Check your connection and try again.') : (nn === 1 ? 'The app couldn’t save your change. It’s still here to save again.' : 'The app couldn’t save them, so none of the ' + nn + ' changes were. They’re all still here to save again.');
      return confirmIt(ctx, { title: 'Nothing was saved', text: txt, go: 'Try again', green: true, act: 'sa:ov:save', cancel: 'Close' }); }
    if (o === 'failed') { var nf = keys.length; return confirmIt(ctx, { title: 'Nothing was saved', text: 'Private messages couldn’t be saved, so ' + (nf === 1 ? 'its change wasn’t either' : 'none of the ' + nf + ' changes were') + '. ' + (nf === 1 ? 'It’s' : 'They’re all') + ' still here to save again.', go: 'Try again', green: true, act: 'sa:ov:save', cancel: 'Close' }); }
    return '';
  }

  /* ================= Audit log: the chapter's own page and parts (admin.js), with the system admin area's changes only ================= */
  var LOG = [
    ['sys:Morgan Ellis', 'changed the largest document from 25 MB to 10 MB.', 'Uploads', 'Setting', 'Mar 15, 9:12 AM', 0, 0, 'sam:set.uploads'],
    ['dev', 'updated {r} to a new version.', 'the app', 'App version', 'Mar 14, 4:58 PM', 0, 0, ''],
    ['sys:Sam Okafor', 'turned on {r} for Testers and Diego Flores.', 'Blog', 'Feature switch', 'Mar 14, 4:10 PM', 0, 0, 'sam:sw.blog'],
    ['sys:Sam Okafor', 'gave {r} the admin role.', 'Hannah Park', 'Admin', 'Mar 13, 4:22 PM', 0, 0, 'sam:admins'],
    ['sys:Morgan Ellis', 'added Priya Raman to the alerts.', 'Alerts', 'Setting', 'Mar 13, 10:03 AM', 0, 0, 'sam:set.alerts'],
    ['pr', 'changed the app’s name from Rho Rho App to APO App.', 'Name and logo', 'Setting', 'Mar 12, 2:05 PM', 0, 0, 'sam:set.name'],
    ['sys:Sam Okafor', 'changed two-step sign-in for admins from Optional to Off.', 'Two-step sign-in', 'Setting', 'Mar 11, 11:30 AM', 0, 0, 'sam:set.tsrules'],
    ['sys:Morgan Ellis', 'reset the password and two-step sign-in of {r}.', 'Rachel Tan', 'System admin', 'Mar 10, 3:47 PM', 0, 0, 'sam:sysadmins'],
    ['sys:Morgan Ellis', 'deleted {r} from stored files (4.2 MB).', 'beach-flyer-old.png', 'File', 'Mar 9, 1:22 PM', 0, true, 'sam:files'],
    ['sys:Rachel Tan', 'changed their password.', 'Rachel Tan', 'System admin', 'Mar 8, 6:15 PM', 0, 0, 'sam:sysadmins'],
    ['dev', 'turned off {r}.', 'Private messages', 'Feature switch', 'Mar 7, 9:02 AM', 0, 0, 'sam:sw.messages']
  ];
  // Everything else that happens in the app: [person, '', record, type, time, 0, 0, '', { k: kind, s: status, p: [action, detail], n, first, id, facts }].
  var OTHER = [
    ['', '', 'Event page', '', 'Mar 15, 8:51 AM', 0, 0, '', { k: 'errors', s: 'Open', p: ['', 'The sign-up list didn’t load'], n: 12, first: 'Mar 14, 5:02 PM', id: 'er_0231', facts: [['App version', 'Mar 14, 4:58 PM'], ['Page', '/events/[id]']] }],
    ['', '', 'Shared files', '', 'Mar 14, 9:18 PM', 0, 0, '', { k: 'errors', s: 'Open', p: ['', 'Google Drive took too long to answer'], n: 3, first: 'Mar 14, 9:11 PM', id: 'er_0230', facts: [['App version', 'Mar 14, 4:58 PM'], ['Page', '/files']] }],
    ['', '', 'Member progress', '', 'Mar 9, 2:40 PM', 0, 0, '', { k: 'errors', s: 'Fixed', p: ['', 'The report ran out of time'], n: 7, first: 'Mar 8, 7:25 PM', id: 'er_0228', facts: [['Marked as fixed', 'Sam Okafor, Mar 10, 9:05 AM'], ['Page', '/reports/member-progress']] }],
    ['app', '', 'Backup', '', 'Mar 15, 3:04 AM', 0, 0, '', { k: 'jobs', s: 'Done', p: ['Ran', '182 MB saved'], n: 1, id: 'jb_7731', facts: [['Took', '4 minutes']] }],
    ['app', '', 'Event reminders', '', 'Mar 15, 8:00 AM', 0, 0, '', { k: 'jobs', s: 'Done', p: ['Ran', '2 events, 38 members'], n: 1, id: 'jb_7734', facts: [['Took', '6 seconds']] }],
    ['app', '', 'Calendar update', '', 'Mar 14, 6:05 PM', 0, 0, '', { k: 'jobs', s: 'Failed', p: ['Ran', 'Google Calendar refused it'], n: 5, id: 'jb_7722', facts: [['Event', 'Park cleanup at Balboa'], ['Next try', 'None: it stopped after 5']] }],
    ['app', '', 'Event reminder', '', 'Mar 15, 8:00 AM', 0, 0, '', { k: 'emails', s: 'Sent', p: ['Sent', ''], n: 38, id: 'em_4410' }],
    ['pr', '', 'Group email', '', 'Mar 14, 7:30 PM', 0, 0, '', { k: 'emails', s: 'Sent', p: ['Sent', ''], n: 74, id: 'em_4409' }],
    ['app', '', 'Invitation', '', 'Mar 13, 1:16 PM', 0, 0, '', { k: 'emails', s: 'Failed', p: ['Sent', 'The address doesn’t exist'], n: 1, id: 'em_4401' }],
    ['sys:Morgan Ellis', '', '', '', 'Mar 15, 9:05 AM', 0, 0, '', { k: 'signins', s: 'Succeeded', p: ['Signed in', 'Chrome on a Mac'], id: 'si_0146' }],
    ['sys:Sam Okafor', '', '', '', 'Mar 14, 4:07 PM', 0, 0, '', { k: 'signins', s: 'Succeeded', p: ['Signed in', 'Safari on an iPhone'], id: 'si_0145' }],
    ['sys:Sam Okafor', '', '', '', 'Mar 14, 4:06 PM', 0, 0, '', { k: 'signins', s: 'Failed', p: ['Wrong code', 'Safari on an iPhone'], id: 'si_0144' }],
    ['sys:Rachel Tan', '', '', '', 'Mar 10, 3:31 PM', 0, 0, '', { k: 'signins', s: 'Locked out', p: ['Wrong password', 'Edge on Windows'], id: 'si_0139', facts: [['Lasted', '10 minutes']] }]
  ];
  var ABOUT = {
    all: 'Everything the app records: changes, errors, sign-ins, emails and jobs.',
    changes: 'Every change to the app and the chapter, with who made it. Kept for good.',
    errors: 'What went wrong in the app. The same error is one line, counted. Kept for 90 days after it was last seen.',
    signins: 'System admins’ sign-ins, and the tries that failed. Kept for 12 months.',
    emails: 'Emails the app sent, or couldn’t. Never the addresses or what they said. Kept for 90 days.',
    jobs: 'Work the app does by itself: reminders, calendar updates and backups. Kept for 90 days.'
  };
  function log(ctx, r) {
    var st = {}, own = rsOf('audit'); for (var k in own) st[k] = own[k];
    st.sys = true; st.log = true; st.about = ABOUT; st.rows = LOG.concat(OTHER); if (fresh()) st.empty = true;
    if (r.logRows) { st.rows = r.logRows; st.own = true; st.about = r.logAbout || ABOUT; st.tabs = r.logTabs; } // a frame's own log: only what it gives
    return wrap(ctx, reuse(SCR.S.audit(ctx, st)), 'sam:log');
  }

  /* ================= Settings ================= */
  var SETG = [['app', '', [['name', 'Name and logo', 'image', 'sam:set.name'], ['alerts', 'Alerts', 'bell', 'sam:set.alerts'], ['uploads', 'Uploads', 'upload', 'sam:set.uploads'], ['tsrules', 'Two-step sign-in', 'key-round', 'sam:set.tsrules'], ['messages', 'Messages', 'message-square', 'sam:set.messages']]]];
  var SUM = { name: function () { return esc(APP()) + ((R().logo || (fresh() ? 'letter' : 'uploaded')) === 'uploaded' ? ' · your logo' : ' · the letter mark'); }, alerts: 'System admins and 2 more', uploads: 'Documents up to 10 MB · Chapter files', tsrules: 'Only system admins', messages: 'No group size limit, 5 GB of storage' };
  // Messages has settings only while the feature is on for someone; until then there's nothing for them to change.
  function setItems(g) { return g[2].filter(function (it) { return it[0] !== 'messages' || savedOf('messages') !== 'off'; }); }
  function sub(cur) {
    return '<nav class="set-sub" aria-label="Settings">' + SETG.map(function (g) {
      return setItems(g).map(function (it) { return '<a href="#" class="nav-item' + (it[0] === cur ? ' cur' : '') + '" data-go="' + it[3] + '"' + (it[0] === cur ? ' aria-current="page"' : '') + '>' + I(it[2], 16) + '<span>' + it[1] + '</span></a>'; }).join('');
    }).join('') + '</nav>';
  }
  function frame(ctx, key, title, body, o) {
    o = o || {};
    var lead = o.lead ? '<p class="set-lead ad-lead">' + o.lead + '</p>' : '';
    // Your account and the pages under it are their own, reached from the account button: they're about you, not the app.
    if (key === 'account') return { back: o.back, width: 'form', body: '<h1 class="t-page">' + esc(title) + '</h1>' + lead + body + (isD(ctx) ? o.deskFoot || '' : ''), actionBar: isD(ctx) ? null : o.bar, overlay: o.overlay };
    if (!isP(ctx)) return { body: '<h1 class="t-page set-h1">Settings</h1><div class="set-cols">' + sub(key) + '<div class="set-main"><h2 class="t-section set-h2">' + esc(title) + '</h2>' + lead + body + (isD(ctx) ? o.deskFoot || '' : '') + '</div></div>', actionBar: isD(ctx) ? null : o.bar, overlay: o.overlay };
    return { back: o.back || 'Settings', width: 'form', body: '<h1 class="t-page set-h1">' + esc(title) + '</h1>' + lead + body, actionBar: o.bar, overlay: o.overlay };
  }
  function saveBtns(ctx, label, act, cancelGo) {
    var green = function (size, cls) { return U.btn(label, { v: 'primary', size: size, cls: cls, act: act }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: cancelGo || 'sam:settings' }); };
    return { bar: green('bar', 'grow') + cancel('bar'), deskFoot: '<div class="btn-row" style="margin-top:24px">' + green('md') + cancel('md') + '</div>' };
  }
  function settingsHome(ctx, r) {
    if (!isP(ctx)) return nameLogo(ctx, r);
    var body = '<h1 class="t-page set-h1">Settings</h1>' + SETG.map(function (g) {
      return U.box({ body: setItems(g).map(function (it) { var s = SUM[it[0]]; return U.row({ lead: '<span class="set-ic">' + I(it[2], 16) + '</span>', title: it[1], meta: typeof s === 'function' ? s() : s, link: true, go: it[3] }); }).join('') });
    }).join('');
    return wrap(ctx, { width: 'form', body: body }, 'sam:settings');
  }
  function account(ctx, r) {
    var d = isD(ctx);
    var nameBox = U.box({ title: 'Your name', body: '<div style="padding:16px"><p class="t-small muted" style="margin-bottom:12px">Shows in the menu, on the System admins page, and next to what you change in the audit log and feature switch history.</p><div class="sam-2col">' +
      U.field({ label: 'First name', inp: { value: 'Morgan', live: true, aria: 'First name' } }) + U.field({ label: 'Last name', inp: { value: 'Ellis', live: true, aria: 'Last name' } }) + '</div><div style="margin-top:12px">' + U.btn('Save name', { size: bsz(ctx), act: 'sa:done:Saved. Your name shows everywhere at once.' }) + '</div></div>' });
    var b = function (t, go) { return U.btn(t, { size: d ? 'sm' : 'md', go: go }); }, b2 = function (t, act) { return U.btn(t, { size: d ? 'sm' : 'md', act: act }); };
    var row = function (icon, title, meta, btn) { return U.row({ lead: '<span class="set-ic">' + I(icon, 16) + '</span>', title: title, meta: meta, extra: isP(ctx) ? '<div style="margin-top:8px">' + btn + '</div>' : '', right: isP(ctx) ? '' : btn }); };
    var sign = U.box({ title: 'Sign-in', body:
      row('mail', 'Email', esc(ME.email) + (r.mailSent ? '. Changes to morgan.ellis@example.com once you open the link we sent there.' : ''), b2('Change email', 'sa:ov:myemail')) +
      row('lock', 'Password', 'Changed Aug 24, 2026', b('Change password', 'sam:set.password')) +
      row('key-round', 'Two-step sign-in', 'On, with an authenticator app', b('Set up again', 'sam:set.tf')) +
      row('list', 'Backup codes', '8 of 10 left', b('Get new codes', 'sam:set.codes')) });
    var p = frame(ctx, 'account', 'Your account', nameBox + gap + sign); p.overlay = peopleOverlay(ctx, r);
    return wrap(ctx, p, 'none');
  }
  function password(ctx, r) {
    var e = r.err, two = e === 'two';
    var f = '<div class="form ad-form">' + (two ? U.flash('danger', 'Fix 2 problems before saving.') : e === 'tries' ? U.flash('danger', 'Too many tries. Try again in a few minutes.') : '') +
      U.field({ label: 'Current password', inp: { live: true, type: 'password', autocomplete: 'current-password', aria: 'Current password', state: e === 'current' ? 'error' : '' }, err: e === 'current' ? 'That’s not your current password.' : null }) +
      U.field({ label: 'New password', hint: 'At least 8 characters.', inp: { live: true, type: 'password', autocomplete: 'new-password', aria: 'New password', state: two ? 'error' : '' }, err: two ? 'Use at least 8 characters.' : null }) +
      U.field({ label: 'Confirm new password', inp: { live: true, type: 'password', autocomplete: 'new-password', aria: 'Confirm new password', state: two ? 'error' : '' }, err: two ? 'The new passwords don’t match.' : null }) +
      '<p class="t-small muted">Changing it signs you out on your other devices. Two-step sign-in stays as it is.</p></div>';
    var s = saveBtns(ctx, 'Change password', 'sa:back:Password changed. You were signed out on your other devices.', 'sam:set.account');
    return wrap(ctx, frame(ctx, 'account', 'Change password', f, { back: 'Your account', bar: s.bar, deskFoot: s.deskFoot }), 'none');
  }
  function twostepAgain(ctx, r) {
    var inner;
    if (!r.tfPw) {
      inner = '<p style="margin-bottom:16px">To set up two-step sign-in again, enter your password first. Your old authenticator app and backup codes keep working until you finish.</p>' + U.field({ label: 'Password', inp: { live: true, type: 'password', aria: 'Password', autocomplete: 'current-password', state: r.err === 'pw' ? 'error' : '' }, err: r.err === 'pw' ? 'That’s not your password.' : null });
      var c = saveBtns(ctx, 'Continue', 'sa:tfpw', 'sam:set.account');
      return wrap(ctx, frame(ctx, 'account', 'Set up two-step sign-in again', U.box({ cls: 'set-pad', body: inner }), { back: 'Your account', bar: c.bar, deskFoot: c.deskFoot }), 'none');
    }
    inner = scrub(SCR.S.tfStep1(ctx, { route: 'sam' })) + '<div class="set-div"></div><p style="margin-bottom:16px"><b>2.</b> Enter the 6-digit code the app shows.</p>' + U.field({ label: 'Code', inp: { mono: true, value: r.err === 'code' ? '305 117' : '', state: r.err === 'code' ? 'error' : '' }, err: r.err === 'code' ? 'That code didn’t work. Check the time on your phone is set automatically, then try the newest code.' : null });
    var v = saveBtns(ctx, 'Verify', 'go:sam:set.codes', 'sam:set.account');
    return wrap(ctx, frame(ctx, 'account', 'Set up two-step sign-in again', U.box({ cls: 'set-pad', body: inner }), { back: 'Your account', bar: v.bar, deskFoot: v.deskFoot }), 'none');
  }
  function codes(ctx, r) {
    var cs = '<div class="box"><div class="codes t-mono">' + D.backupCodes.map(function (c) { return '<span>' + c + '</span>'; }).join('') + '</div></div>';
    var inner = (r.tfPw ? '' : '<p style="margin-bottom:16px">' + 'Making new codes needs your password and a code from your authenticator app.' + '</p>' + '<div class="sam-2col">' + U.field({ label: 'Password', inp: { live: true, type: 'password', aria: 'Password', state: r.err === 'pw' ? 'error' : '' }, err: r.err === 'pw' ? 'That’s not your password.' : null }) + U.field({ label: 'Code from your app', inp: { mono: true, value: r.err === 'code' ? '305 117' : '', state: r.err === 'code' ? 'error' : '' }, err: r.err === 'code' ? 'That code didn’t work. Try the newest code in your app.' : null }) + '</div><div style="margin:12px 0 16px">' + U.btn('Make new codes', { size: bsz(ctx), act: 'sa:tfpw' }) + '</div>');
    if (r.tfPw) inner = '<p style="margin-bottom:16px">Each code signs you in once if you lose your phone. Your old codes have stopped working. Keep these somewhere safe, like a password manager.</p>' + cs +
      '<div style="display:flex;gap:8px;margin-top:8px">' + U.btn('Copy', { icon: 'copy', act: 'toast:Copied.' }) + U.btn('Download', { icon: 'download', act: 'toast:Saved backup-codes.txt.' }) + '</div><div style="margin-top:8px">' + U.check(!!r.ticked, 'I’ve saved my new backup codes', null, 'sa:tick') + '</div>';
    var done = function (size, cls) { return U.btn('Done', { v: 'primary', size: size, cls: cls, disabled: !r.ticked, act: 'sa:codesdone' }); };
    return wrap(ctx, frame(ctx, 'account', r.tfPw ? 'Save your new backup codes' : 'New backup codes', U.box({ cls: 'set-pad', body: inner }), { back: 'Your account', bar: r.tfPw ? done('bar', 'grow') : null, deskFoot: r.tfPw ? '<div class="btn-row" style="margin-top:24px">' + done('md') + '</div>' : '' }), 'none');
  }
  // Name and logo: one saved value, the same as the chapter's Settings › General.
  function nameLogo(ctx, r) {
    var d = isD(ctx), logo = r.logo || (fresh() ? 'letter' : 'uploaded'), color = r.color || '#003087', name = r.appName != null ? r.appName : APP();
    var err = !name.trim() ? 'Enter the app’s name.' : name.length > 24 ? 'Keep the name to 24 characters or fewer, so it fits the menu.' : null;
    var nameF = U.field({ label: 'App name', hint: 'Shown in the menu, sign-in page, emails and browser tab.', input: U.input({ value: name, live: true, id: 'sam-name', aria: 'App name', state: err ? 'error' : r.nameDirty ? 'changed' : '' }), err: err });
    var prev = logo === 'uploaded' ? '<span class="logo-prev ad-logo">' + window.M1.logo(48, { k: 0.86, r: 6 / 28, bg: esc(color) }) + '</span>' : '<span class="logo-prev">' + mark(48, { logo: 'letter', color: color }) + '</span>';
    var logoF = '<div class="field"><div class="f-label">Logo</div><div class="f-hint">A square PNG with a transparent background, at least 512 × 512 pixels. Without one, the app shows the first letter of its name on the color below.</div>' +
      '<div style="display:flex;gap:16px;align-items:center">' + prev + '<div><div class="btn-row">' + U.btn('Upload logo', { icon: 'upload', size: bsz(ctx), act: 'sa:logo:uploaded' }) + (logo === 'uploaded' ? U.btn('Remove logo', { v: 'danger-outline', size: bsz(ctx), act: 'sa:logo:letter' }) : '') + '</div><div class="t-small muted" style="margin-top:8px">' + (logo === 'uploaded' ? 'apo-logo.png · 1024 × 1024' : 'No logo: the letter ' + letter() + ' from the app’s name') + '</div></div></div></div>';
    var colorF = '<div class="field"><div class="f-label">Color</div><div class="f-hint">Behind the logo or letter, on the app icon and on the installed app’s opening screen.</div><div style="display:flex;gap:8px;align-items:center"><label class="swatch ad-swatch" style="background:' + esc(color) + '"><input type="color" class="sr-only" value="' + esc(color) + '" aria-label="Choose a color" data-chcolor></label>' + U.input({ value: r.err === 'color' ? '#00308' : color, style: 'width:136px', state: r.err === 'color' ? 'error' : '' }) + '</div>' + (r.err === 'color' ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Enter a color like #003087.</span></div>' : '') + '</div>';
    var mk = function (size) { return logo === 'uploaded' ? window.M1.logo(size, { k: 0.86, r: 6 / 28, bg: esc(color) }) : mark(size, { logo: 'letter', color: color }); };
    var pv = function (theme, label) {
      return '<div class="sam-pv app-ui t-' + theme + '"><div class="t-small muted sam-pvl">' + label + '</div><div class="sam-pvmenu">' + mk(28) + '<span class="appname">' + esc(name || 'App') + '</span></div>' +
        '<div class="sam-pvrow"><div class="sam-icon" style="background:' + esc(color) + '">' + (logo === 'uploaded' ? window.M1.logo(56, { k: 0.86, r: 0, bg: esc(color) }) : '<span style="color:' + ink(color) + ';font-size:34px;font-weight:600">' + letter() + '</span>') + '</div><div class="t-small"><div>App icon</div><div class="muted">' + esc((name || 'App').slice(0, 12)) + '</div></div><div class="sam-tab"><span class="sam-fav">' + mk(16) + '</span><span class="t-small">' + esc(name || 'App') + '</span></div></div></div>';
    };
    var preview = '<div class="field"><div class="f-label">Preview</div><div class="sam-pvs">' + pv('light', 'Light') + pv('dark', 'Dark') + '</div></div>';
    var when = U.box({ title: 'Update timing', body: U.row({ lead: '<span class="set-ic">' + I('panel-left', 16) + '</span>', title: 'Menu, sign-in page and browser tab', meta: 'At once, the next time a page opens.' }) + U.row({ lead: '<span class="set-ic">' + I('mail', 16) + '</span>', title: 'Emails', meta: 'From the next email sent.' }) + U.row({ lead: '<span class="set-ic">' + I('smartphone', 16) + '</span>', title: 'Installed app’s icon', meta: 'When the phone next checks, usually within a day. Some phones only after the app is added again.' }) });
    var also = '<p class="t-small muted" style="margin-top:16px">Admins can change these too, in the chapter’s Settings › General. It’s the same name and logo.</p>';
    var s = saveBtns(ctx, 'Save changes', 'sa:savename', 'sam:settings');
    var ov = r.overlay === 'leave' ? confirmIt(ctx, { title: 'Leave without saving?', text: 'Your changes won’t be saved.', go: 'Discard', act: 'sa:leave', cancel: 'Keep editing' }) : '';
    return wrap(ctx, frame(ctx, 'name', 'Name and logo', '<div class="form ad-form">' + nameF + logoF + colorF + preview + '</div>' + gap + when + also, { bar: s.bar, deskFoot: s.deskFoot, overlay: ov }), 'sam:settings');
  }
  // The current Alerts, Uploads, Two-step sign-in and Messages pages, in this Settings frame.
  function reused(ctx, key, fn, rsKey, more) {
    var st = {}, own = rsOf(rsKey), k; for (k in own) st[k] = own[k]; for (k in more || {}) st[k] = more[k];
    var p = reuse(SCR.S[fn](ctx, st));
    p.body = p.body.replace(/<nav class="set-sub"[\s\S]*?<\/nav>/, sub(key));
    if (isP(ctx) && p.back) p.back = p.back === 'Alerts' ? 'Alerts' : 'Settings';
    return wrap(ctx, p, 'sam:settings');
  }

  /* ================= Help, signing in, setting up ================= */
  /* Services: everything the app runs on. A system admin comes here to fix something, to check whether the fault is the service's own, or to hand the app over. */
  var REPO = 'https://github.com/aposdsu/headquarters', DOC = REPO + '/blob/main/';
  // [name, what it does for the app, what stops when it's down, dashboard, status page, our guide, account, others with access]
  var SVC = 'services@app.aposdsu.org';
  var SERVICES = [
    ['Running the app', [
      ['Vercel', 'Runs the app and holds its keys and settings.', 'the app doesn’t open. Nothing is lost.', 'https://vercel.com/dashboard', 'https://www.vercel-status.com', 'docs/services/vercel.md', 'morgan.ellis@example.com'],
      ['Neon', 'The database: members, events, money, every record.', 'nobody can use the app.', 'https://console.neon.tech', 'https://neonstatus.com', 'docs/services/neon.md', SVC],
      ['Upstash QStash', 'Starts background jobs, such as reminders, on time.', 'reminders and other timed work run late.', 'https://console.upstash.com/qstash', 'https://status.upstash.com', 'docs/services/qstash.md', SVC]]],
    ['Domain, files and messages', [
      ['aposdsu.org', 'The domain: the app’s web address, and the chapter’s email addresses. Registered at Cloudflare and paid until May 24, 2029.', 'nobody can reach the app, and email to the chapter stops.', 'https://dash.cloudflare.com/?to=/:account/domains', 'https://www.cloudflarestatus.com', 'docs/accounts.md', 'morgan.ellis@example.com'],
      ['Cloudflare', 'Keeps photos, uploads and backups, and carries private messages.', 'photos and files don’t load, and private messages stop.', 'https://dash.cloudflare.com', 'https://www.cloudflarestatus.com', 'docs/services/r2.md', SVC, 'morgan.ellis@example.com']]],
    ['Google', [
      ['Google Workspace', 'Holds the accounts the app uses for email, calendars and shared files.', 'emails and calendar changes wait, and shared files can’t be uploaded.', 'https://admin.google.com', 'https://www.google.com/appsstatus/dashboard/', 'docs/services/gmail.md', 'morgan.ellis@aposdsu.org'],
      ['Google Cloud', 'Lets the app use Gmail, Calendar, Drive and Google sign-in.', 'the same, and nobody can sign in with Google. Passwords still work.', 'https://console.cloud.google.com', 'https://status.cloud.google.com', 'docs/services/google-sign-in.md', SVC, 'morgan.ellis@aposdsu.org'],
      ['Google Search Console', 'Proves to Google that the chapter owns the app’s web address.', 'nothing stops.', 'https://search.google.com/search-console', '', 'docs/setup-accounts.md#8-google-search-console-proof-the-chapter-owns-its-domain', SVC]]],
    ['Code and errors', [
      ['GitHub', 'Keeps the app’s code, runs the nightly backup and receives bug reports.', 'updates, backups and bug reports stop. The app keeps running.', REPO, 'https://www.githubstatus.com', 'docs/services/github-actions.md', SVC],
      ['PostHog', 'Records errors and how members use the app.', 'members notice nothing, but new errors aren’t recorded.', 'https://us.posthog.com', 'https://www.posthogstatus.com', 'docs/services/posthog.md', SVC, 'morgan.ellis@example.com']]]
  ];
  function out(t, href, aria) { return '<a href="' + href + '" target="_blank" rel="noopener" aria-label="' + esc(aria || t) + ', opens in a new tab">' + t + '</a>'; }
  /* Each service's live side, read from its own API when the page opens and on Refresh: [key, status, the figure that matters most, latest activity, its time].
     n: numbers [name, figure, percent of a limit or null, note]. a: activity [status, what, time, detail]. chart: days of use. */
  var LIVE = {
    'Vercel': { k: 'vercel', ic: 'brand-vercel', s: 'Working', fig: '', last: 'New version live', at: 'Mar 14, 4:58 PM', n: [['Live version', 'Mar 14, 4:58 PM', null, 'Commit f499f54']], at2: 'Deployments', a: [['Done', 'New version live', 'Mar 14, 4:58 PM', 'f499f54'], ['Done', 'New version live', 'Mar 11, 2:10 PM', '171ea61'], ['Failed', 'New version didn’t build', 'Mar 11, 1:52 PM', '3afab98'], ['Done', 'New version live', 'Mar 9, 10:20 AM', '9e03fd4']], src: 'GitHub’s record of each deployment. Vercel’s own dashboard has the day’s count and the last hour of logs' },
    'Neon': { k: 'neon', ic: 'brand-neon', s: 'Working', fig: '71.3 of 100 hours', bad: true, last: 'Database woke', at: 'Mar 15, 9:40 AM', n: [['Database hours', '71.3 of 100', 71, 'Runs out Mar 24 at this pace.', true], ['Data transfer', '1.2 of 5 GB', 24, 'Resets Apr 1'], ['Storage', '0.31 of 1 GB', 31, '']], at2: 'Operations', a: [['Done', 'Database woke', 'Mar 15, 9:40 AM', '0.4 seconds'], ['Done', 'Database slept', 'Mar 15, 9:21 AM', ''], ['Done', 'Database woke', 'Mar 15, 9:05 AM', '0.5 seconds']], src: 'Neon’s API' },
    'Upstash QStash': { k: 'qstash', ic: 'brand-upstash', s: 'Working', fig: '46 of 1,000 messages today', last: 'Delivered', at: 'Mar 15, 9:30 AM', n: [['Messages today', '46 of 1,000', 5, 'Starts again at midnight UTC'], ['Undelivered', '1', null, 'Kept for 3 days']], at2: 'Deliveries', a: [['Done', 'Deliver waiting work', 'Mar 15, 9:30 AM', '1 try'], ['Failed', 'Deliver waiting work', 'Mar 14, 6:05 PM', '3 tries'], ['Done', 'Daily check', 'Mar 14, 6:00 AM', '1 try']], src: 'Upstash’s API, which keeps 3 days' },
    'aposdsu.org': { k: 'domain', ic: 'globe', s: 'Working', fig: 'Paid until May 24, 2029', last: '', at: '', n: [['Paid until', 'May 24, 2029', null, ''], ['Automatic renewal', 'On', null, '']], at2: '', a: [], src: 'Cloudflare’s API' },
    'Cloudflare': { k: 'cloudflare', ic: 'brand-cloudflare', s: 'Problem', fig: '0.6 of 10 GB stored', last: 'Token created', at: 'Mar 12, 1:15 PM', n: [['Files stored', '0.6 of 10 GB', 6, 'Backups aren’t counted'], ['Message requests today', '2,310 of 100,000', 2, ''], ['Rows written today', '1,904 of 100,000', 2, ''], ['Message errors today', '0', null, '']], at2: 'Account changes', a: [['Done', 'Token created', 'Mar 12, 1:15 PM', 'services@app.aposdsu.org'], ['Done', 'Bucket settings changed', 'Mar 2, 11:08 AM', 'services@app.aposdsu.org']], src: 'Cloudflare’s API' },
    'Google Workspace': { k: 'workspace', ic: 'brand-google', s: 'Working', fig: '120 of 2,000 emails today', last: 'Email sent', at: 'Mar 15, 9:38 AM', n: [['Emails today', '120 of 2,000', 6, 'Counted since midnight'], ['Sending account', 'Working', null, 'notifications@app.aposdsu.org'], ['Calendar account', 'Working', null, 'calendar@app.aposdsu.org'], ['Files account', 'Working', null, 'files@app.aposdsu.org']], at2: '', a: [], src: 'The app’s own records, and a check of each account' },
    'Google Cloud': { k: 'gcloud', ic: 'brand-googlecloud', s: 'Working', fig: '', last: '', at: '', n: [], at2: '', a: [], src: 'Google’s status page' },
    'Google Search Console': { k: 'console', ic: 'brand-googlesearchconsole', s: '', fig: '', last: '', at: '', n: [], at2: '', a: [], src: '' },
    'GitHub': { k: 'github', ic: 'brand-github', s: 'Working', fig: '2 open bug reports', last: 'Backup finished', at: 'Mar 15, 3:04 AM', n: [['Last backup', '6 hours ago', null, '182 MB'], ['Open bug reports', '2', null, '']], at2: 'Runs', a: [['Done', 'Nightly backup', 'Mar 15, 3:04 AM', '4 minutes'], ['Done', 'Nightly backup', 'Mar 14, 3:04 AM', '4 minutes'], ['Failed', 'Tests', 'Mar 13, 8:47 PM', '11 minutes']], src: 'GitHub’s API' },
    'PostHog': { k: 'posthog', ic: 'brand-posthog', s: 'Working', fig: '41 people yesterday', last: 'Error recorded', at: 'Mar 15, 8:51 AM', n: [['People yesterday', '41', null, 'Of 212 members'], ['People this week', '96', null, ''], ['Errors this month', '23 of 100,000', 1, '']], chart: [['Mar 2', 22], ['Mar 3', 31], ['Mar 4', 28], ['Mar 5', 35], ['Mar 6', 19], ['Mar 7', 14], ['Mar 8', 26], ['Mar 9', 38], ['Mar 10', 33], ['Mar 11', 30], ['Mar 12', 44], ['Mar 13', 27], ['Mar 14', 41]], at2: 'Most opened pages, last 7 days', a: [['', 'Events', '', '412 visits'], ['', 'Home', '', '388 visits'], ['', 'My progress', '', '141 visits'], ['', 'Members', '', '96 visits']], src: 'PostHog’s API. Counts only: it never says who' }
  };
  var SVCS = {}; SERVICES.forEach(function (g) { g[1].forEach(function (x) { SVCS[LIVE[x[0]].k] = x; }); });
  function svcSt(s) { return s === 'Working' || s === 'Done' ? '<span class="muted">' + s + '</span>' : s ? U.lbl(/^(Failed|Didn’t answer)$/.test(s) ? 'danger' : 'attention', s) : ''; }
  function svcLinks(x) { return out('Dashboard', x[3], x[0] + ' dashboard') + (x[4] ? out('Status page', x[4], x[0] + ' status page') : '') + out('Guide', DOC + x[5], x[0] + ' guide'); }
  function svcAcct(x) { return (x[6] ? '<b>' + x[6] + '</b>' : '<span class="ad-attn">Not recorded</span>') + ' · <a href="#" data-act="sa:ov:svcacct:' + x[0] + '" aria-label="Edit the account for ' + x[0] + '">Edit</a>' + (x[7] ? '<div class="muted">Also has access: ' + x[7] + '</div>' : ''); }
  function svcHead(ctx, title, sub, r) {
    var b = isP(ctx) ? U.btn('', { v: 'icon', icon: 'rotate-ccw', aria: 'Refresh', size: 'lg', loading: r.reading, act: 'sa:refresh' }) : U.btn('Refresh', { size: 'lg', icon: 'rotate-ccw', loading: r.reading, loadingText: 'Refreshing…', act: 'sa:refresh' });
    return '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1><div class="ph-sub">' + sub + '</div></div>' + b + '</div>';
  }
  function services(ctx) {
    var r = R(), h = svcHead(ctx, 'Services', 'Everything the app runs on, ' + (r.reading ? 'checking now' : 'checked at ' + (r.readAt || '9:41 AM')) + '. The passwords are in the chapter’s password manager, never here.', r), all = [].concat.apply([], SERVICES.map(function (g) { return g[1]; }));
    var ov = r.overlay === 'svcacct' ? accountDlg(ctx, r.who) : '';
    if (!isD(ctx)) return wrap(ctx, { overlay: ov, body: h + SERVICES.map(function (g) { return U.box({ title: g[0], body: g[1].map(function (x) { var l = LIVE[x[0]]; return U.row({ title: x[0], meta: (l.fig ? '<span' + (l.bad ? ' class="ad-bad"' : '') + '>' + l.fig + '</span><br>' : '') + x[1], right: l.s === 'Working' ? '' : svcSt(l.s), link: true, go: 'sam:svc.' + l.k }); }).join('') }); }).join(gap) }, 'sam:services');
    return wrap(ctx, { width: 'wide', overlay: ov, body: h + U.box({ body: '<div class="tbl-wrap"><table class="tbl au-tbl sam-svct"><thead><tr><th style="width:204px">Service</th><th style="width:92px">Status</th><th style="width:226px">Usage</th><th style="width:130px">Latest activity</th><th style="width:146px">Time</th><th>Account</th></tr></thead><tbody>' + all.map(function (x) {
      var l = LIVE[x[0]], go = 'go:sam:svc.' + l.k;
      return '<tr class="link" data-act="' + go + '"><td><a href="#" class="au-open" data-act="' + go + '">' + I(l.ic, 16) + '<b>' + x[0] + '</b></a></td><td>' + svcSt(l.s) + '</td><td' + (l.bad ? ' class="ad-bad"' : '') + '>' + l.fig + '</td><td>' + l.last + '</td><td class="tnum">' + l.at + '</td><td title="' + (x[6] || '') + '">' + (x[6] || '<span class="ad-attn">Not recorded</span>') + '</td></tr>';
    }).join('') + '</tbody></table></div>' }) }, 'sam:services');
  }
  // One service: how it's doing, what it did lately, and what someone needs when it breaks.
  function service(ctx, key) {
    var r = R(), x = SVCS[key]; if (!x) return services(ctx);
    var l = LIVE[x[0]], fact = function (k, v) { return '<div class="sum-row"><span class="k">' + k + '</span><span class="au-fv">' + v + '</span></div>'; };
    var nums = l.n.length ? U.box({ title: 'Usage', body: l.n.map(function (m) {
      return '<div class="row" style="display:block"><div class="prog-top"><span class="row-title">' + m[0] + '</span><span class="tnum' + (m[4] ? ' ad-bad' : '') + '">' + m[1] + '</span></div>' + (m[2] != null ? '<div class="pbar meter" role="meter" aria-valuenow="' + m[2] + '" aria-valuemin="0" aria-valuemax="100" aria-label="' + m[0] + '" aria-valuetext="' + m[1] + '"><i style="width:' + Math.max(m[2], 1) + '%' + (m[4] ? ';background:var(--danger-emphasis,#cf222e)' : '') + '"></i></div>' : '') + (m[3] ? '<div class="row-meta">' + m[3] + '</div>' : '') + '</div>'; }).join('') }) : '';
    var max = l.chart ? Math.max.apply(null, l.chart.map(function (c) { return c[1]; })) : 0;
    var chart = l.chart ? U.box({ title: 'People a day', aside: 'Last 13 days', body: '<div class="sam-bars" role="img" aria-label="People a day, from 14 to 44, 41 yesterday">' + l.chart.map(function (c) { return '<span title="' + c[0] + ': ' + c[1] + ' people"><em>' + c[1] + '</em><i style="height:' + Math.round(c[1] / max * 96) + 'px"></i></span>'; }).join('') + '</div><div class="sam-barx t-small muted"><span>' + l.chart[0][0] + '</span><span>' + l.chart[l.chart.length - 1][0] + '</span></div>' }) + gap : '';
    var act = l.a.length ? U.box({ title: l.at2, body: l.a.map(function (a) { return U.row({ title: a[1], meta: [a[2], a[3]].filter(Boolean).join(' · '), right: a[0] === 'Done' ? '' : svcSt(a[0]) }); }).join('') }) : '';
    var none = !nums && !act ? U.box({ body: U.emptyRow(l.s ? 'This service has no numbers the app can read. Its dashboard has more.' : 'Nothing to watch here. It only proves who owns the domain.') }) : '';
    var left = chart + nums + (nums && act ? gap : '') + act + none;
    var side = U.box({ title: 'Details', body: (l.s ? fact('Status', svcSt(l.s)) : '') + '<div class="row" style="display:block"><div class="row-meta">If it’s down</div><div class="t-small">' + x[2].charAt(0).toUpperCase() + x[2].slice(1) + '</div></div><div class="row" style="display:block"><div class="row-meta">Account</div><div class="t-small sam-acct">' + svcAcct(x) + '</div></div>' + (l.src ? '<div class="row" style="display:block"><div class="row-meta">Source</div><div class="t-small">' + l.src + '.</div></div>' : '') + '<div class="row"><div class="sam-svcl t-small" style="margin-top:0">' + svcLinks(x) + '</div></div>' });
    var warn = l.s === 'Problem' ? U.flash('attention', x[0] + ' reports a problem.', 'It may not affect the app. ' + out('Read it on their status page', x[4], x[0] + ' status page')) + '<div style="height:16px"></div>' : '';
    return wrap(ctx, { sysSub: 'sam:svc.' + key, back: 'Services', backGo: 'sam:services', overlay: r.overlay === 'svcacct' ? accountDlg(ctx, r.who) : '', body: svcHead(ctx, x[0], x[1] + (r.reading ? ' Checking now.' : ' Checked at ' + (r.readAt || '9:41 AM') + '.'), r) + warn + (isD(ctx) ? '<div class="ad-syscols"><div>' + left + '</div>' + side + '</div>' : left + gap + side) }, 'sam:services');
  }
  // Who can open a service changes at every handover, so it's edited here rather than in the code.
  function accountDlg(ctx, name) {
    var x = null; SERVICES.forEach(function (g) { g[1].forEach(function (y) { if (y[0] === name) x = y; }); }); if (!x) return '';
    var body = U.field({ label: 'Account', hint: 'The email that signs in to it. Never its password.', inp: { value: x[6], ph: 'name@example.com' } }) + U.field({ label: 'Others with access', opt: true, hint: 'So someone can still get in if the main account can’t.', inp: { value: x[7] || '', ph: 'name@example.com' } });
    var go = U.btn('Save', { v: 'primary', size: bsz(ctx), act: 'sa:done:Saved.' }), no = U.btn('Cancel', { act: 'close-overlay', size: bsz(ctx) }), t = 'Account for ' + name;
    return isP(ctx) ? SCR.sheet(ctx, { title: t, body: body, foot: go + no, stack: true }) : SCR.dialog(ctx, { title: t, body: body, foot: no + go });
  }
  // Help for this area only: a system admin keeps the app running, lets the right people in and hands it over. A member's help answers none of that.
  var DOCS = [
    ['When something breaks', [
      ['Put the previous version back', 'When an update broke the app.', 'docs/runbooks/go-back-a-version.md'],
      ['Restore a backup', 'When data was lost or damaged.', 'README.md#restoring-a-backup'],
      ['Recover the system admin login', 'When no system admin can sign in.', 'README.md#recovering-the-system-admin-login'],
      ['Replace a leaked key', 'When a password or key may have been seen.', 'docs/environment-variables.md#if-a-key-leaks'],
      ['Fix the messages service', 'Put it online, take it back, or change its password.', 'docs/runbooks/messages-service.md'],
      ['Restore one chat', 'Put a damaged chat back as it was in the last 30 days.', 'docs/runbooks/restore-a-chat.md']]],
    ['Accounts and handover', [
      ['Accounts and handover', 'Who owns each service, and the steps for handing the app over.', 'docs/accounts.md'],
      ['Keys and settings', 'Every key the app needs, where it’s set and how to replace it.', 'docs/environment-variables.md'],
      ['Costs and limits', 'What each service costs, and what happens at its limit.', 'docs/services.md'],
      ['Set up a new chapter', 'Every account and key a new copy needs, in order.', 'docs/setup-accounts.md']]],
    ['How the app works', [
      ['Product brief', 'What the app does, for whom, and why.', 'docs/brief.md'],
      ['Design rules', 'How every page looks, reads and behaves.', 'DESIGN.md'],
      ['Data model', 'What the app stores, and how it fits together.', 'docs/data-model.md'],
      ['Decision records', 'Why the app is built the way it is.', 'docs/adr'],
      ['Testing and environments', 'How changes are checked before members get them.', 'docs/testing-and-environments.md'],
      ['Developer guide', 'Running the app on a computer, and its commands.', 'README.md'],
      ['Roadmap', 'What’s built, and what comes next.', 'docs/roadmap.md']]]
  ];
  function help(ctx) {
    var go = function (t, to) { return '<a href="#" data-go="sam:' + to + '">' + t + '</a>'; };
    var H = [
      ['Something is broken', 'Open ' + go('System', 'system') + '. Problems are at the top, with who they affect and where to fix them. If it shows none, check Open errors and Recent changes there, then the status links on ' + go('Services', 'services') + '.'],
      ['One feature isn’t working', 'Turn it off in ' + go('Feature switches', 'switches') + ' until it’s fixed. Members stop seeing it within a minute, and nothing in it is deleted.'],
      ['An admin can’t sign in', 'On ' + go('Admins', 'admins') + ', open the menu on their row. Reset two-step sign-in if they lost their phone, or force a password reset if someone else may know their password. Make sure it’s really them asking.'],
      ['A system admin can’t sign in', 'On ' + go('System admins', 'sysadmins') + ', reset their sign-in and send them the setup link.'],
      ['Something changed and you don’t know why', go('Logs', 'log') + ' has every change, with who made it and when, beside the errors, emails and jobs from the same time.'],
      ['Handing the app over', 'Add the new person on ' + go('System admins', 'sysadmins') + '. Once they’ve signed in, follow ' + out('Accounts and handover', DOC + 'docs/accounts.md') + ', then remove whoever is leaving.']];
    var jobs = U.box({ title: 'Common jobs', body: H.map(function (x) { return '<div class="row"><div class="row-main"><h3 class="row-title">' + x[0] + '</h3><p class="t-small" style="margin-top:4px">' + x[1] + '</p></div></div>'; }).join('') });
    var docs = DOCS.map(function (g) {
      return U.box({ title: g[0], body: g[1].map(function (d) { return '<a class="row row-link" target="_blank" rel="noopener" href="' + (d[2] === 'docs/adr' ? REPO + '/tree/main/' : DOC) + d[2] + '"><div class="row-main"><div class="row-title">' + d[0] + '<span class="sr-only">, opens in a new tab</span></div><div class="row-meta">' + d[1] + '</div></div>' + I('external-link', 16, 'chev') + '</a>'; }).join('') });
    }).join(gap);
    return wrap(ctx, { width: 'form', body: head(ctx, 'Help', 'For system admins: keeping the app running, letting the right people in, and handing it over. Members have <a href="#" data-go="help">their own help page</a>.') + jobs +
      '<h2 class="t-section" style="margin:32px 0 4px">Documentation</h2><p class="t-small muted" style="margin-bottom:12px">Kept with the app’s code on GitHub. Each opens in a new tab.</p>' + docs }, 'sam:help');
  }
  function auth(ctx, inner) { return { bare: true, body: '<div class="auth">' + inner + '<div class="auth-foot muted-links"><a href="#" data-act="toast:About">About</a> · <a href="#" data-act="toast:Privacy notice">Privacy notice</a></div></div>' }; }
  function signin(ctx, r) {
    if (r.forgot) return auth(ctx, mark(48) + '<h1>Reset your password</h1><div class="sub">For system admins of ' + esc(APP()) + '.</div>' + (r.forgot === 'sent' ? '<div class="panel">' + U.flash('success', 'If that’s a system admin’s email, a link is on its way. It works for 1 hour.') + '<p class="t-small muted" style="margin-top:12px">The link sets a new password only. You still enter a code from your authenticator app to sign in. No email? Ask another system admin to reset you from System admins.</p><div style="margin-top:16px">' + U.btn('Back to sign in', { full: true, size: 'lg', act: 'sa:forgot:' }) + '</div></div>' :
      '<div class="panel">' + U.field({ label: 'Email', inp: { live: true, type: 'email', aria: 'Email', value: ME.email } }) + U.btn('Email me a link', { v: 'primary', full: true, size: 'lg', act: 'sa:forgot:sent' }) + '</div><div class="auth-foot" style="margin-top:16px"><a href="#" data-act="sa:forgot:">Back to sign in</a></div>'));
    return auth(ctx, mark(48) + '<h1>Sign in to ' + esc(APP()) + '</h1><div class="sub">For system admins. Members and officers use the <a href="#" data-go="signin">main sign-in page</a>.</div>' + (r.wrong ? U.flash('danger', 'Incorrect email or password.') : '') +
      '<div class="panel">' + U.field({ label: 'Email', inp: { live: true, type: 'email', aria: 'Email', autocomplete: 'username', value: r.wrong ? ME.email : '' } }) +
      U.field({ label: 'Password', right: '<a href="#" data-act="sa:forgot:ask">Forgot password?</a>', inp: { live: true, type: 'password', aria: 'Password', autocomplete: 'current-password' } }) +
      U.btn('Sign in', { v: 'primary', full: true, size: 'lg', act: r.wrong ? 'go:sam:system' : 'sa:wrong' }) + '</div>');
  }
  // A setup link (a new system admin, or one who was reset): their name, then a password. Two-step sign-in comes next.
  function setup(ctx, r) {
    if (r.expired) return auth(ctx, mark(48) + '<h1>This link has expired</h1><div class="sub">Setup links work once, for 7 days.</div><div class="panel"><p>Ask the system admin who sent it to make a new one from your row on System admins.</p></div>');
    return auth(ctx, mark(48) + '<h1>Set up your account</h1><div class="sub">You’re a system admin of ' + esc(APP()) + ', as jamie.ross@example.org. Next you’ll set up two-step sign-in.</div><div class="panel">' +
      '<div class="sam-2col">' + U.field({ label: 'First name', inp: { live: true, aria: 'First name', autocomplete: 'given-name' } }) + U.field({ label: 'Last name', inp: { live: true, aria: 'Last name', autocomplete: 'family-name' } }) + '</div>' +
      '<p class="t-small muted" style="margin:4px 0 16px">Other system admins see your name, and so does the audit log next to what you change.</p>' +
      U.field({ label: 'New password', hint: 'At least 8 characters.', inp: { live: true, type: 'password', aria: 'New password', autocomplete: 'new-password' } }) + U.field({ label: 'Confirm new password', inp: { live: true, type: 'password', aria: 'Confirm new password', autocomplete: 'new-password' } }) +
      U.btn('Set up account', { v: 'primary', full: true, size: 'lg', act: 'toast:Saved. Next comes two-step sign-in, as it works now.' }) + '</div>');
  }
  // A system admin added before names were asked: once, at their next sign-in.
  function askName(ctx) {
    return auth(ctx, mark(48) + '<h1>Your name</h1><div class="sub">System admins now show by name, so others know who changed what. You’ll only be asked once.</div><div class="panel">' +
      U.field({ label: 'First name', inp: { live: true, aria: 'First name', autocomplete: 'given-name' } }) + U.field({ label: 'Last name', inp: { live: true, aria: 'Last name', autocomplete: 'family-name' } }) +
      U.btn('Continue', { v: 'primary', full: true, size: 'lg', act: 'go:sam:system' }) + '</div>');
  }

  /* ================= Dispatch ================= */
  SCR.S.sam = function (ctx, st) {
    st = st || {};
    if (st.demo) return page(ctx, R(), st.page);
    // A frame: its own state, never the demo's.
    var keep = CUR; CUR = fill(JSON.parse(JSON.stringify(st))); // st.toast is its text, shown as the page's toast
    try { return page(ctx, CUR, st.page); } finally { CUR = keep; }
  };
  function page(ctx, r, pg) {
    pg = pg || 'system';
    if (pg.indexOf('svc.') === 0) return service(ctx, pg.slice(4));
    if (pg.indexOf('sw.') === 0) return BY[pg.slice(3)] ? swPage(ctx, r, pg.slice(3)) : switches(ctx, r);
    switch (pg) {
      case 'system': return system(ctx, r);
      case 'files': return files(ctx, r);
      case 'admins': return admins(ctx, r);
      case 'sysadmins': return sysadmins(ctx, r);
      case 'switches': return switches(ctx, r);
      case 'log': return log(ctx, r);
      case 'settings': return settingsHome(ctx, r);
      case 'set.account': return account(ctx, r);
      case 'set.password': return password(ctx, r);
      case 'set.tf': return twostepAgain(ctx, r);
      case 'set.codes': return codes(ctx, r);
      case 'set.name': return nameLogo(ctx, r);
      case 'set.alerts': return reused(ctx, 'alerts', 'ssAlerts', 'ss-alerts', { noMsgs: savedOf('messages') === 'off' }); // Messages' alert goes with its feature
      case 'set.uploads': return reused(ctx, 'uploads', 'ssUploads', 'ss-uploads');
      case 'set.tsrules': return reused(ctx, 'tsrules', 'ssTwostep', 'ss-twostep');
      case 'set.messages': return reused(ctx, 'messages', 'ssMessages', 'ss-messages');
      case 'services': return services(ctx);
      case 'help': return help(ctx);
      case 'signin': return signin(ctx, r);
      case 'setup': return setup(ctx, r);
      case 'askname': return askName(ctx);
    }
    return system(ctx, r);
  }

  /* ---------- Acts: sa:<cmd>:<arg> ---------- */
  function act(S, v, h) {
    Sref = S; var r = R(), p = v.split(':'), k = p[0], a = p.slice(1).join(':');
    switch (k) {
      case 'errs': S.rs.audit = { tab: 'errors' }; r.overlay = null; h.go('sam:log'); return true;
      case 'ov': { var q = a.split(':'); r.overlay = q[0] || null; if (q[1]) r.who = q[1];
        // Adding a system admin, or changing another's sign-in, asks for a code first, once per 15 minutes.
        if (/^(sadd|sreset|sremove|slink|myemail)$/.test(r.overlay) && !r.sudoOk) { r.sudoNext = r.overlay; r.overlay = 'sudo'; r.sudoErr = false; r.sudoBackup = false; }
        h.render(); return true; }
      case 'sudo': if (r.wrongNext) { r.wrongNext = false; r.sudoErr = true; h.render(); return true; } r.sudoOk = true; r.overlay = r.sudoNext || null; r.sudoErr = false; h.render(); return true;
      case 'mailsent': r.mailSent = true; r.overlay = null; h.render(); h.toast('Link sent to morgan.ellis@example.com.'); return true;
      case 'sudobk': r.sudoBackup = !r.sudoBackup; r.sudoErr = false; h.render(); return true;
      case 'wrong2': r.wrongNext = true; h.toast('The next code you confirm is wrong, to show it.'); h.render(); return true;
      case 'done': r.overlay = null; h.toast(a); h.render(); return true;
      case 'back': r.overlay = null; h.go('sam:set.account', { force: true }); h.toast(a); return true;
      case 'svcnav': { var at = S.params && S.params.id || ''; r.svcNav = !(r.svcNav != null ? r.svcNav : at === 'services' || at.indexOf('svc.') === 0); h.render(); return true; }
      case 'refresh': r.reading = true; h.render(); setTimeout(function () { r.reading = false; r.readAt = '9:52 AM'; h.render(); }, 900); return true;
      case 'f': r.f = a; h.render(); return true;
      case 'fmenu': r.fmenu = !r.fmenu; h.render(); return true;
      case 'fpick': r.f = ['all', 'off', 'some', 'on'][+a] || 'all'; r.fmenu = false; h.render(); return true;
      case 'q': r.q = a; h.render(); return true;
      case 'sel': r.sel[a] = !r.sel[a]; h.render(); return true;
      case 'selarea': { var items = shown(r).filter(function (s) { return s[3] === a; }), all = items.every(function (s) { return r.sel[s[0]]; }); items.forEach(function (s) { r.sel[s[0]] = !all; }); h.render(); return true; }
      case 'clear': r.sel = {}; h.render(); return true;
      // Several at once: the ticks stay, so the control goes on showing what they have now. One that isn't ready stays Off.
      case 'setsel': { var c = chg(); Object.keys(r.sel).forEach(function (x) { if (!r.sel[x] || (a !== 'off' && NOT_READY[x])) return; var other = a === 'some' && someOf(x) !== TESTERS && SOME[x] && SOME[x].length > 1; if (a === 'some') r.ppl[x] = true; else delete r.ppl[x]; if (savedOf(x) === a && !other) delete c[x]; else c[x] = a; }); r.chg = c; h.render(); return true; }
      case 'set': { var sp2 = a.split(':'), c3 = chg(); if (savedOf(sp2[0]) === sp2[1]) delete c3[sp2[0]]; else c3[sp2[0]] = sp2[1]; r.chg = c3; h.render(); return true; }
      case 'morehist': r.histAll = chosen(r) || r.histAll; if (S.params.id && S.params.id.indexOf('sw.') === 0) r.histAll = S.params.id.slice(3); h.render(); return true;
      case 'panel': r.panel = a || null; S.overlay = null; h.render(); return true;
      case 'discard': dropPpl(r); r.chg = ''; r.overlay = null; h.toast('Changes discarded.'); h.render(); return true;
      case 'termq': r.termQ = a; h.render(); return true;
      case 'save': {
        var c4 = chg(), keys = Object.keys(c4).filter(function (x) { return !(NOT_READY[x] && c4[x] !== 'off') && !(r.nobody === x && c4[x] === 'some'); });
        // The changes save together or not at all: one that fails leaves every change as it was, still to save.
        if (r.failNext && keys.indexOf('messages') >= 0) { r.failNext = false; r.overlay = 'failed'; h.render(); return true; }
        keys.forEach(function (x) { r.saved[x] = c4[x]; (r.hist[x] = r.hist[x] || []).unshift('Morgan Ellis, system admin, ' + (c4[x] === 'off' ? 'turned it off' : c4[x] === 'all' ? 'turned it on for everyone' : 'turned it on for some people') + (x === 'start-a-term' && c4[x] === 'all' ? (r.termQ !== 'no' ? ', carrying over Fall 2027 and leaving Spring 2027 as it is' : ', carrying over no terms') : '') + ' · Today, 9:44 AM'); delete c4[x]; });
        r.chg = Object.keys(c4).length ? c4 : ''; r.overlay = null; h.toast(keys.length === 1 ? 'Saved. It changes for members within a minute.' : 'Saved ' + keys.length + ' changes. They reach members within a minute.'); h.render(); return true;
      }
      case 'leave': { var t = S.pending; S.pending = null; dropPpl(r); r.chg = ''; r.nameDirty = false; r.appName = null; r.overlay = null; h.go(t || 'sam:system', { force: true }); return true; }
      case 'logo': r.logo = a; r.nameDirty = true; h.render(); return true;
      case 'savename': if (r.appName != null && r.appName.trim()) r.appSaved = r.appName.trim(); r.appName = null; r.nameDirty = false; (r.started = r.started || {}).name = true; h.toast('Saved. The menu and browser tab show it now.'); h.render(); return true;
      case 'tfpw': r.tfPw = true; h.render(); return true;
      case 'tick': r.ticked = !r.ticked; h.render(); return true;
      case 'codesdone': r.tfPw = false; r.ticked = false; h.go('sam:set.account', { force: true }); h.toast('Done. Your old backup codes no longer work.'); return true;
      case 'forgot': r.forgot = a || null; h.render(); return true;
      case 'wrong': r.wrong = true; h.render(); return true;
      case 'fail': r.failNext = true; h.toast('The next save of Private messages fails, to show it.'); h.render(); return true;
      // A reused screen's own state, kept where it is: rs:<route>:<key>:<value> and rsm:<route>:<k=v|k=v>
      case 'rs': { var rp = a.split(':'); if (/^(__proto__|constructor|prototype)$/.test(rp[0] + '') || /^(__proto__|constructor|prototype)$/.test(rp[1] + '')) return true; S.rs[rp[0]] = S.rs[rp[0]] || {}; var rv = rp.slice(2).join(':'); S.rs[rp[0]][rp[1]] = rv === 'true' ? true : rv === 'false' ? false : rv; h.render(); return true; }
      case 'rsm': { var mi = a.indexOf(':'), mr = a.slice(0, mi), mt = null; if (/^(__proto__|constructor|prototype)$/.test(mr)) return true; S.rs[mr] = S.rs[mr] || {}; a.slice(mi + 1).split('|').forEach(function (pair) { var e = pair.indexOf('='), mk = pair.slice(0, e), mv = pair.slice(e + 1); if (/^(__proto__|constructor|prototype)$/.test(mk)) return; if (mk === 'toast') mt = mv; else S.rs[mr][mk] = mv === 'true' ? true : mv === 'false' ? false : mv; }); if (mt) h.toast(mt); h.render(); return true; }
    }
    return false;
  }
  function isPhone(S) { return S.size === 'phone'; }
  // Leaving Feature switches (or Name and logo) with changes asks first. Moving between the list and a switch's own page doesn't.
  function guard(S, target) {
    Sref = S; if (S.route !== 'sam' || !S.rs.sam) return false;
    var r = R(), here = S.params && S.params.id || '';
    var onSw = here === 'switches' || here.indexOf('sw.') === 0;
    if (onSw && nChg() && !/^sam:(switches|sw\.)/.test(target) && target !== 'back-ok') { S.pending = target; r.overlay = 'leave'; return true; }
    if ((here === 'set.name' || here === 'settings') && r.nameDirty && !/^sam:set(\.name|tings)$/.test(target)) { S.pending = target; r.overlay = 'leave'; return true; }
    r.overlay = null; if (!/^sam:switches/.test(target)) r.panel = null; // a page's dialog or menu closes when you go elsewhere
    return false;
  }
  function input(S, el) {
    Sref = S; if (S.route !== 'sam') return false; var r = R();
    if (el.id === 'sam-q') { r.q = el.value; setTimeout(function () { var x = document.getElementById('sam-q'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 0); return true; }
    if (el.id === 'sam-name') { r.appName = el.value; r.nameDirty = el.value !== APP(); setTimeout(function () { var x = document.getElementById('sam-name'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 0); return true; }
    return false;
  }
  // A page with a service's numbers reads them again each time it's opened. The last numbers stay until the new ones arrive.
  var seen = null;
  function visit(S, id) {
    var live = !id || id === 'system' || id === 'services' || id.indexOf('svc.') === 0, r = R();
    if (seen === id) return; seen = id; if (!live) return;
    r.reading = true;
    setTimeout(function () { r.reading = false; r.readAt = r.visited ? '9:52 AM' : '9:41 AM'; r.visited = true; if (S.route === 'sam' && window.DEMO) DEMO.refresh(); }, 700);
  }
  function state(S, id) { Sref = S; visit(S, id || 'system'); return { page: id || 'system', demo: true }; }

  /* ---------- The demo's left panel, on the system admin's pages: the pages the menu doesn't reach, and two failures to try ---------- */
  function panelHtml(S) {
    if (S.route !== 'sam') return '';
    var j = function (label, to) { return '<a href="#" class="nav-item" data-act="jump:sys:' + to + '">' + I('arrow-right', 16) + '<span>' + label + '</span></a>'; };
    return '<div class="gh" style="padding-top:8px">System admin</div>' + j('Set up from a link', 'setup') + j('Asked for their name once', 'askname') +
      '<a href="#" class="nav-item" data-act="sa:fail">' + I('circle-alert', 16) + '<span>Make the next save fail</span></a>' +
      '<a href="#" class="nav-item" data-act="sa:wrong2">' + I('circle-alert', 16) + '<span>Make the next code wrong</span></a>';
  }

  // The area's own small parts: the letter mark, the changed row's bar and the sticky bars.
  var css = document.createElement('style');
  css.textContent = [
    '.app-ui .sam-letter{display:inline-flex;align-items:center;justify-content:center;width:var(--s);height:var(--s);color:#fff;font-weight:600;line-height:1;background:var(--chapter,#003087);border-radius:calc(var(--s)*0.21)}',
    '.app-ui .sam-logo{display:inline-flex;flex:none;width:var(--s);height:var(--s)}.app-ui .sam-logo svg,.app-ui .sam-logo>*{width:100%;height:100%}',
    '.app-ui .ad-clear{display:flex;gap:8px;align-items:flex-start}.app-ui .ad-clear>svg{color:var(--success-fg);margin-top:2px;flex:none}.app-ui .ad-look li+li{margin-top:12px}.app-ui .ad-broken{margin-bottom:24px}',
    '.app-ui .sam-svct .au-open{display:flex;align-items:center;gap:8px}.app-ui .sam-svct .au-open .i{flex:none;color:var(--fg-muted)}',
    '.app-ui .sam-bars{display:flex;align-items:flex-end;gap:8px;padding:16px 16px 0}.app-ui .sam-bars span{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:4px}.app-ui .sam-bars i{width:100%;max-width:32px;background:var(--accent-emphasis,#0969da);border-radius:4px 4px 0 0}.app-ui .sam-bars em{font-style:normal;font-size:12px;color:var(--fg-muted)}.app-ui .sam-barx{display:flex;justify-content:space-between;padding:4px 16px 16px}',
    '.app-ui .sam-acct{margin-top:4px;overflow-wrap:anywhere}',
    '.app-ui .sam-svcl{display:flex;flex-wrap:wrap;gap:4px 16px;margin-top:8px}.app-ui.sz-phone .sam-svcl a,.app-ui.sz-tablet .sam-svcl a{display:inline-flex;align-items:center;min-height:44px}.app-ui.sz-phone .sam-svcl,.app-ui.sz-tablet .sam-svcl{margin-top:0}',
    '.app-ui .sam-rt{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}',
    '.app-ui .sam-fsbar{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px 16px;margin:0 0 16px}.app-ui .sam-q{flex:1 1 280px;max-width:420px}.app-ui .sam-ftabs{flex:1 1 auto}',
    '.app-ui.sz-phone .sam-q{flex-basis:100%;max-width:none}.app-ui .sam-show{flex-basis:100%}.app-ui .sam-show .sel-anchor{position:relative}.app-ui .sam-show .selbtn{width:100%}.app-ui .sam-show .sel-menu{left:0;right:0}',
    '.app-ui .sam-sticky{position:sticky;top:0;z-index:5;margin:0 0 16px;border:1px solid var(--border-default);border-radius:6px;overflow:hidden}.app-ui .sam-sticky .bulk-bar{border-bottom:0;flex-wrap:wrap}',
    '.app-ui .sam-area .box-h{gap:12px}.app-ui .sam-row{align-items:flex-start;gap:12px}.app-ui .sam-row>.cb{margin-top:2px;flex:none;cursor:pointer}.app-ui .box-h>.cb{flex:none;cursor:pointer}',
    '.app-ui .cb.mixed{background:var(--accent-emphasis,#0969da);border-color:transparent;color:#fff}',
    '.app-ui .sam-open{flex:1;min-width:0;color:inherit;text-decoration:none}.app-ui .sam-link:hover{text-decoration:underline}.app-ui .sam-link{color:inherit;text-decoration:none;display:block}',
    // The whole row opens the feature; the checkbox keeps its own, larger, target on top.
    '.app-ui .sam-row{position:relative}.app-ui .sam-open::after{content:"";position:absolute;inset:0}.app-ui .sam-row>.cb{z-index:1;position:relative}.app-ui .sam-row>.cb::before{content:"";position:absolute;inset:-12px}.app-ui .sam-row:hover{background:var(--control-hover)}',
    '.app-ui .sam-row.sam-chg{box-shadow:inset 3px 0 0 var(--attention-fg)}',
    '.app-ui .sam-row.sel{background:var(--accent-muted)}.app-ui .sam-row.sel .lbl{background:var(--canvas)}.app-ui .sam-st{display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex:none;min-width:120px}.app-ui.sz-phone .sam-st,.app-ui.sz-tablet .sam-st{flex-direction:row;align-items:center;margin-top:8px;min-width:0}',
    '.app-ui .sam-row .chev{margin-top:2px;color:var(--fg-muted);flex:none}',
    '.app-ui .sam-nr{display:flex;gap:4px;align-items:flex-start;margin-top:4px;color:var(--fg-muted)}.app-ui .sam-nr svg{flex:none;margin-top:2px;color:var(--attention-fg)}',
    '.app-ui .sam-barn{display:inline-flex;align-items:center;gap:8px;white-space:nowrap}.app-ui .actionbar .grow{flex:1}',
    '.app-ui .sam-ppl{margin:8px 0 0 28px;display:flex;flex-direction:column;gap:8px}',
    '.app-ui .sam-list{margin:8px 0 0 20px;display:flex;flex-direction:column;gap:4px}.app-ui .sam-q2{margin-top:16px;padding-top:16px;border-top:1px solid var(--border-default)}',
    '.app-ui.sz-desktop .sam-sum .sum-side{position:sticky;top:0;max-height:calc(100cqh - 32px);overflow-y:auto;scrollbar-width:thin}.app-ui .sam-sum .sum-side>*{flex:none}.vw-device .main:has(.sam-sum){container-type:size}.app-ui .sam-fbox .field{margin-top:12px}.app-ui .sam-fbox .sam-ppl{margin-left:0}',
    '.app-ui .dialog.sam-wide{width:560px}.app-ui.sz-desktop.sam-hasbar .toast-slot{bottom:77px!important}',
    '.app-ui .sam-2col{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}.app-ui .sam-2col .field{margin-top:0}.app-ui.sz-phone .sam-2col,.app-ui .auth .sam-2col{grid-template-columns:1fr}.app-ui.sz-phone .sam-2col .field+.field,.app-ui .auth .sam-2col .field+.field{margin-top:16px}',
    '.app-ui .sam-pvs{display:grid;grid-template-columns:1fr 1fr;gap:12px}.app-ui.sz-phone .sam-pvs{grid-template-columns:1fr}',
    '.app-ui .sam-pv{border:1px solid var(--border-default);border-radius:6px;padding:12px;background:var(--canvas);color:var(--fg-default)}.app-ui .sam-pvl{margin-bottom:8px}',
    '.app-ui .sam-pvmenu{display:flex;align-items:center;gap:8px;padding:8px;border-radius:6px;background:var(--canvas-subtle);font-weight:600}',
    '.app-ui .sam-pvrow{display:flex;align-items:center;gap:12px;margin-top:12px;flex-wrap:wrap}.app-ui .sam-icon{width:64px;height:64px;border-radius:14px;display:flex;align-items:center;justify-content:center;overflow:hidden;flex:none;box-shadow:inset 0 0 0 1px rgba(127,127,127,.25)}',
    '.app-ui .sam-tab{display:flex;align-items:center;gap:6px;padding:4px 10px;border:1px solid var(--border-default);border-radius:8px 8px 0 0;margin-left:auto;max-width:150px;overflow:hidden;white-space:nowrap}.app-ui .sam-fav{display:inline-flex;width:16px;height:16px}.app-ui .sam-fav>*{width:16px;height:16px}'
  ].join('\n');
  document.head.appendChild(css);

  var PAGES = ['signin', 'setup', 'askname', 'system', 'files', 'admins', 'sysadmins', 'switches', 'log', 'settings', 'set.account', 'set.password', 'set.tf', 'set.codes', 'set.name', 'set.alerts', 'set.uploads', 'set.tsrules', 'set.messages', 'services', 'help'].concat(SW.map(function (s) { return 'sw.' + s[0]; }), Object.keys(SVCS).map(function (k) { return 'svc.' + k; }));
    // The demo's older addresses for these pages (sys:fswitch:blog, sys:sysset, sys:ss-alerts) open the page that replaced them.
  var OLD = { 'stored-files': 'files', sysset: 'settings', 'ss-alerts': 'set.alerts', 'ss-alert': 'set.alerts', 'ss-alert-off': 'set.alerts', 'ss-uploads': 'set.uploads', 'ss-twostep': 'set.tsrules', 'ss-messages': 'set.messages' };
  function pageOf(r, id) { if (r === 'fswitch') return BY[id] ? 'sw.' + id : 'switches'; if (OLD[r]) return OLD[r]; return PAGES.indexOf(r) >= 0 ? r : null; }
  window.SAM = { targets: function () { return PAGES.map(function (p) { return 'sys:' + p; }).concat(Object.keys(OLD).map(function (k) { return 'sys:' + k; }), SW.map(function (s) { return 'sys:fswitch:' + s[0]; })); }, page: pageOf, act: act, guard: guard, input: input, state: state, panel: panelHtml };
})();
