/* Events to close and Approvals, as one plan. The Closing queue goes: closing an event
   moves to the Requirements page as "Events to close", beside the member's tasks, since any member can chair an
   event; everything waiting on someone's approval moves to one Approvals page in the Officer section. Drawn from the
   existing screens (the Requirements page, Close event, a suggested event, a form submission, a blog post) with this
   page's own lists. While a frame draws, the Officer group's first item is Approvals instead of Closing queue; the rest
   of the design file is untouched. Every name, number and date is placeholder data. */
(function () {
  if (!window.CATALOG || !window.SCR) return;
  var U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S, D = window.DATA;
  var WIDTHS = window.CATALOG.WIDTHS;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var M = function (id) { return D.member(id); };

  // The Officer group with Approvals in the Closing queue's place, for one frame. count: the number on Approvals in the menu.
  function withApprovals(count, fn) {
    var nav = SCR.OFFICER_NAV, i = nav.map(function (t) { return t[0]; }).indexOf('closing'), keep = nav[i];
    if (i >= 0) nav[i] = ['approvals', 'Approvals', 'inbox', count || null];
    try { return fn(); } finally { if (i >= 0) nav[i] = keep; }
  }
  // The app's own words in the sample tasks ("Added by the app").
  function words(h) { return h.split('Added by HQ').join('Added by the app'); }

  /* ================= Events to close (on Requirements, under Tasks) ================= */
  var ETC = [
    { id: 'q1', title: 'Spring recruitment table', ended: 'Fri, Mar 5', days: 10, list: 6, sent: 2, credit: ['Leadership 1'], mine: false },
    { id: 'q2', title: 'Leadership retreat planning', ended: 'Mon, Mar 8', days: 7, list: 9, sent: 0, credit: ['Leadership 1'], mine: true },
    { id: 'p1', title: 'Blood drive volunteers', ended: 'Sat, Mar 13', days: 2, list: 9, sent: 1, credit: ['Service 3h', 'Fellowship 1'], mine: true },
    { id: 'q4', title: 'Coffee with alumni', ended: 'Sun, Mar 14', days: 1, list: 12, sent: 3, credit: ['Fellowship 1'], mine: false }
  ];
  function days(n) { return n === 0 ? 'under a day' : n + (n === 1 ? ' day' : ' days'); }
  function credit(list) { return list.map(function (c) { return U.reqLbl(c); }).join(''); }
  function etcRow(ctx, q) {
    return U.row({ title: esc(q.title), meta: 'Ended ' + esc(q.ended) + ' · waiting ' + days(q.days) + ' · ' + q.list + ' on the list' + (q.sent ? ' · ' + q.sent + ' sent attendance' : ''), link: true, go: 'close:' + q.id,
      extra: '<div class="labels row-labels">' + (q.days > 7 ? U.lbl('danger', 'Overdue') : '') + credit(q.credit) + '</div>' });
  }
  // st: any (can close any event: All, then Mine), tab, empty, loading, failed, panel (a row's id)
  function eventsToClose(ctx, st) {
    var rows = st.any ? ETC.slice() : ETC.filter(function (q) { return q.mine; });
    var mineN = ETC.filter(function (q) { return q.mine; }).length, tab = st.tab || 'all'; // opens on All, as the Closing queue did
    if (st.any && tab === 'mine') rows = rows.filter(function (q) { return q.mine; });
    if (st.empty) rows = [];
    var title = '<h2 class="t-section" id="tr-c">Events to close</h2>';
    var head = st.any ? '<div class="tr-h">' + title + '</div><div class="tr-tabs">' + U.tabs([{ t: 'All', n: st.loading || st.failed ? null : st.empty ? 0 : ETC.length, cur: tab === 'all' }, { t: 'Mine', n: st.loading || st.failed ? null : st.empty ? 0 : mineN, cur: tab === 'mine' }]) + '</div>'
      : '<div class="tr-h">' + title + (st.loading || st.failed ? '' : U.counter(rows.length)) + '</div>';
    var body;
    if (st.loading) body = U.box({ label: 'Events to close', body: U.skelRows(3) });
    else if (st.failed) body = U.box({ label: 'Events to close', body: '<div class="row" style="display:block">' + U.flash('danger', 'Couldn’t load events to close.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: isD(ctx) ? 'sm' : 'md' }) + '</div>' }) + '</div>' });
    else if (!rows.length) body = U.box({ label: 'Events to close', body: U.emptyRow('No events waiting to be closed.') });
    else body = U.box({ label: 'Events to close', body: rows.map(function (q) { return etcRow(ctx, q); }).join('') });
    body = SCR.panelRows(ctx, body, 'close', 'etc', st.panel);
    var panel = '';
    if (st.panel && ctx.size !== 'phone') {
      var q = rows.filter(function (x) { return x.id === st.panel; })[0] || rows[0];
      panel = SCR.pagePanel(ctx, 'close:p1', { title: q.title, list: rows.map(function (x) { return x.id; }), key: q.id, at: 'etc', st: {} });
      if (q.id !== 'p1') panel = panel.replace(/<b class="cl-ev">[^<]*<\/b> · [^<]*/, '<b class="cl-ev">' + esc(q.title) + '</b> · ' + esc(q.ended || 'Sat, Mar 13') + ' · Credit: ' + esc(q.credit.join(', ')));
    }
    return { html: '<section aria-labelledby="tr-c" style="margin-top:24px">' + head + body + '</section>', panel: panel };
  }
  // The Requirements page with Events to close under Tasks: in the right column on desktop, last on tablets and phones.
  // The Close tasks leave Tasks › To do: Events to close is where they are on this page.
  S.planTasks = function (ctx, st) {
    st = st || {};
    var r = S.tasks(ctx, {});
    var b = r.body.replace(/<div class="row tk-row">(?:(?!<div class="row tk-row">)[\s\S])*?Close Blood drive volunteers[\s\S]*?<\/a><\/div>/, '');
    b = b.replace(/(<span class="lt">To do<\/span><span class="counter"><span class="lt">)(\d+)/, function (m, a, n) { return a + (Number(n) - 1); });
    var etc = eventsToClose(ctx, st);
    b = b.replace('<section class="tr-col" aria-labelledby="tr-t">', '<div class="tr-col"><section aria-labelledby="tr-t">');
    var end = b.lastIndexOf('</section></div>');
    b = b.slice(0, end) + '</section>' + etc.html + '</div></div>' + b.slice(end + '</section></div>'.length);
    r.body = words(b);
    if (etc.panel) r.overlay = etc.panel;
    if (st.me) r.me = M(st.me);
    return r;
  };

  /* ================= Approvals (Officer) ================= */
  // Kinds in their order on the page: the fewest and most urgent first, so a long list of form answers never pushes them down.
  var KINDS = [
    ['close', 'Closed events', 'No closed events to approve.'],
    ['suggested', 'Suggested events', 'No suggested events to approve.'],
    ['blog', 'Blog posts', 'No blog posts to approve.'],
    ['form', 'Form answers', 'No form answers to approve.']
  ];
  // Rows per kind, oldest first. who: the persona looking (officer: Priya Raman, VP Service; admin: Diego Flores, President).
  var ITEMS = {
    officer: {
      close: [
        { id: 'c1', title: 'Park cleanup at Balboa', meta: 'Closed Sat, Mar 13 by Hannah Park · 14 approved, 1 rejected', credit: ['Service 3h'], by: 'Hannah Park', on: 'Sat, Mar 13', ended: 'Sat, Mar 13' },
        { id: 'c2', title: 'Study night', meta: 'Closed Mon, Mar 15 by Marcus Brown · 9 approved', credit: ['Fellowship 1'], by: 'Marcus Brown', on: 'Mon, Mar 15', ended: 'Sun, Mar 14' }
      ],
      suggested: [
        { id: 's1', title: 'Tree planting with Urban Corps', meta: 'Sat, Apr 10 · 9:00 AM · Suggested by Maya Chen 2 days ago', credit: ['Service 4h'] },
        { id: 's2', title: 'Beach cleanup at Mission Bay', meta: 'Thu, Mar 18 · 2:00 PM · Suggested by Jordan Lee today', credit: ['Service 3h', 'Fellowship 1'] }
      ],
      form: [
        { id: 'f1', who: 'jl', task: 'Spring transcript', sent: 'Thu, Mar 11' },
        { id: 'f2', who: 'zm', task: 'Spring transcript', sent: 'Fri, Mar 12' },
        { id: 'f3', who: 'kt', task: 'Service project reflection', sent: 'Fri, Mar 12' },
        { id: 'f4', who: 'lr', task: 'Spring transcript', sent: 'Sat, Mar 13' },
        { id: 'f5', who: 'nw', task: 'Service project reflection', sent: 'Sun, Mar 14' },
        { id: 'f6', who: 'gl', task: 'Spring transcript', sent: 'Mon, Mar 15' }
      ],
      blog: null // Priya can't publish blog posts, so the kind isn't on her page
    },
    admin: {
      close: [
        { id: 'c1', title: 'Park cleanup at Balboa', meta: 'Closed Sat, Mar 13 by Hannah Park · 14 approved, 1 rejected', credit: ['Service 3h'], by: 'Hannah Park', on: 'Sat, Mar 13', ended: 'Sat, Mar 13' },
        { id: 'c3', title: 'Coffee with alumni', meta: 'Closed Sun, Mar 14 by Priya Raman · 11 approved, 1 excused', credit: ['Fellowship 1'], by: 'Priya Raman', on: 'Sun, Mar 14', ended: 'Sun, Mar 14' },
        { id: 'c2', title: 'Study night', meta: 'Closed Mon, Mar 15 by Marcus Brown · 9 approved', credit: ['Fellowship 1'], by: 'Marcus Brown', on: 'Mon, Mar 15', ended: 'Sun, Mar 14' }
      ],
      suggested: [
        { id: 's1', title: 'Tree planting with Urban Corps', meta: 'Sat, Apr 10 · 9:00 AM · Suggested by Maya Chen 2 days ago', credit: ['Service 4h'] },
        { id: 's2', title: 'Beach cleanup at Mission Bay', meta: 'Thu, Mar 18 · 2:00 PM · Suggested by Jordan Lee today', credit: ['Service 3h', 'Fellowship 1'] }
      ],
      blog: [{ id: 'b7', who: 'zm', title: 'My first service project', meta: 'Zoe Martinez · submitted Sat, Mar 13' }],
      form: [
        { id: 'f7', who: 'rc', task: 'Sign the risk waiver', sent: 'Fri, Mar 12' },
        { id: 'f8', who: 'ed', task: 'Sign the risk waiver', sent: 'Sun, Mar 14' }
      ]
    },
    // Someone who only approves form answers (VP Leadership): one kind, so no tabs.
    forms: { close: null, suggested: null, blog: null, form: [
      { id: 'f1', who: 'jl', task: 'Leadership reflection', sent: 'Thu, Mar 11' },
      { id: 'f2', who: 'kt', task: 'Leadership reflection', sent: 'Sat, Mar 13' },
      { id: 'f3', who: 'ed', task: 'Leadership reflection', sent: 'Mon, Mar 15' }
    ] }
  };
  // Busy: a task with a form for every PNM, three weeks in.
  (function () {
    var b = { close: ITEMS.officer.close, suggested: ITEMS.officer.suggested, blog: null, form: [] }, who = ['jl', 'zm', 'kt', 'lr', 'nw', 'gl', 'rc', 'ed', 'lp', 'sg', 'mb', 'am', 'en', 'hp'];
    var dates = ['Mon, Mar 1', 'Tue, Mar 2', 'Wed, Mar 3', 'Thu, Mar 4', 'Fri, Mar 5', 'Sat, Mar 6', 'Mon, Mar 8', 'Tue, Mar 9', 'Wed, Mar 10', 'Thu, Mar 11', 'Fri, Mar 12', 'Sat, Mar 13', 'Sun, Mar 14', 'Mon, Mar 15'];
    for (var i = 0; i < 23; i++) b.form.push({ id: 'fb' + i, who: who[i % who.length], task: i % 3 === 2 ? 'Service project reflection' : 'Spring transcript', sent: dates[Math.floor(i * dates.length / 23)] });
    ITEMS.busy = b;
  })();
  function kindsFor(set) { return KINDS.filter(function (k) { return set[k[0]]; }); }
  function total(set) { return kindsFor(set).reduce(function (n, k) { return n + set[k[0]].length; }, 0); }
  // Each kind's row, and the page it opens: the page that kind is approved on today.
  function apRow(ctx, kind, x) {
    if (kind === 'close') return U.row({ title: esc(x.title), meta: esc(x.meta), link: true, go: 'close:' + x.id, extra: '<div class="labels row-labels">' + credit(x.credit) + '</div>' });
    if (kind === 'suggested') return U.row({ title: esc(x.title), meta: esc(x.meta), link: true, go: 'ev-approve:' + x.id, extra: '<div class="labels row-labels">' + credit(x.credit) + '</div>' });
    if (kind === 'blog') return U.row({ lead: U.av(M(x.who), 32), title: esc(x.title), meta: esc(x.meta), link: true, go: 'blog-post:' + x.id });
    return U.row({ lead: U.av(M(x.who), 32), title: esc(U.name(M(x.who))), meta: esc(x.task + ' · sent ' + x.sent), link: true, go: 'submission:' + x.id });
  }
  var ROUTE = { close: 'close', suggested: 'ev-approve', blog: 'blog-post', form: 'submission' };
  // st: who (officer | admin | forms | busy), tab (all or a kind), empty (nothing waiting), emptyKind, loading, failed, panel (a row's id), next (the panel after Approve)
  S.approvals = function (ctx, st) {
    st = st || {};
    var set = ITEMS[st.who || 'officer'], kinds = kindsFor(set), tab = st.tab || 'all', one = kinds.length === 1;
    var n = function (k) { return st.empty || st.emptyKind === k ? 0 : set[k].length; };
    var shown = one ? kinds : tab === 'all' ? kinds : kinds.filter(function (k) { return k[0] === tab; });
    var head = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Approvals</h1></div></div>';
    if (!one) {
      var tabs = [{ t: 'All', n: st.loading || st.failed ? null : kinds.reduce(function (a, k) { return a + n(k[0]); }, 0), cur: tab === 'all' }].concat(kinds.map(function (k) { return { t: k[1], n: st.loading || st.failed ? null : n(k[0]), cur: tab === k[0] }; }));
      head += '<div class="bleed">' + U.tabs(tabs) + '</div><div style="height:16px"></div>';
    }
    var body, order = [];
    if (st.loading) body = U.box({ label: 'Approvals', body: U.skelRows(3) });
    else if (st.failed) body = U.box({ label: 'Approvals', body: '<div class="row" style="display:block">' + U.flash('danger', 'Couldn’t load approvals.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: isD(ctx) ? 'sm' : 'md' }) + '</div>' }) + '</div>' });
    else if (st.empty && (tab === 'all' || one)) {
      var what = kinds.map(function (k) { return k[1].toLowerCase(); }), list = what.length > 1 ? what.slice(0, -1).join(', ') + ' and ' + what[what.length - 1] : what[0];
      body = U.box({ label: 'Approvals', body: U.empty({ icon: 'inbox', title: 'Nothing waiting for your approval', text: list.charAt(0).toUpperCase() + list.slice(1) + ' you can approve show here.' }) });
    } else {
      body = shown.map(function (k) {
        var items = n(k[0]) ? set[k[0]] : [];
        items.forEach(function (x) { order.push(x.id); });
        // On All, each kind is its own box, with its name and how many; a kind's tab is one box with no header, since the tab says it.
        var inner = items.length ? items.map(function (x) { return apRow(ctx, k[0], x); }).join('') : U.emptyRow(k[2]);
        // st.sugOff: the chapter turned suggesting off while these waited. They stay, to approve or decline.
        if (st.sugOff && k[0] === 'suggested' && items.length) inner = '<div class="t-small muted cl-edlead">Suggesting is turned off, so no new ones come in. You can still approve or decline these.</div>' + inner;
        if (tab === 'all' && !one && !items.length) return '';
        return tab === 'all' || one ? U.box({ title: k[1], counter: items.length, body: inner }) : U.box({ label: k[1], body: inner });
      }).filter(Boolean).join('<div style="height:24px"></div>');
      Object.keys(ROUTE).forEach(function (k) { body = SCR.panelRows(ctx, body, ROUTE[k], 'approvals', st.panel); });
    }
    var overlay = '', toast = '';
    if (st.panel && ctx.size !== 'phone') {
      var kind = null, item = null;
      kinds.forEach(function (k) { (set[k[0]] || []).forEach(function (x) { if (x.id === st.panel) { kind = k[0]; item = x; } }); });
      if (item) overlay = panelFor(ctx, kind, item, order);
      if (st.next) toast = U.toast(st.next, 'ok');
    }
    return { nav: 'approvals', body: head + body, overlay: overlay || undefined, toast: toast || undefined, me: M(st.who === 'admin' ? 'df' : st.who === 'forms' ? 'am' : 'pr') };
  };
  // The row's own page in the details panel, with that page's Approve in the panel's footer.
  function panelFor(ctx, kind, x, order) {
    var o = { list: order, key: x.id, at: 'approvals' }, h;
    if (kind === 'close') {
      o.title = x.title; o.st = { wait: 'approver' };
      h = SCR.pagePanel(ctx, 'close:p1', o).replace(/<b class="cl-ev">[^<]*<\/b> · [^<]*/, '<b class="cl-ev">' + esc(x.title) + '</b> · ' + esc(x.ended) + ' · Credit: ' + esc(x.credit.join(', ')))
        .replace('<b>Priya Raman</b> closed this event on Sat, Mar 13.', '<b>' + esc(x.by) + '</b> closed this event on ' + esc(x.on) + '.');
      return h;
    }
    if (kind === 'suggested') { o.title = x.title; return SCR.pagePanel(ctx, 'ev-approve:e1', o); }
    if (kind === 'blog') { o.title = x.title; return SCR.pagePanel(ctx, 'blog-post:b7', o); }
    o.title = U.name(M(x.who)); return SCR.pagePanel(ctx, 'submission', o);
  }

  /* ================= Who can suggest events (Kingsley, 2026-12-31: per calendar, with a chapter setting) ================= */
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  function sheetOr(ctx, title, body, go, cancel) {
    return isP(ctx) ? SCR.sheet(ctx, { title: title, body: body, foot: go + cancel, stack: true }) : SCR.dialog(ctx, { title: title, body: body, foot: cancel + go });
  }
  // Settings › Calendars, with the chapter's switch first. st.sug off|on ; st.overlay off (turning it off while suggestions wait)
  S.planCalendars = function (ctx, st) {
    st = st || {};
    var on = st.sug === 'on', R = 'planCalendars';
    var r = S['ch-calendars'](ctx, { toast: st.toast });
    var sw = '<div class="row pnm-row"><div class="row-main"><div class="row-title">Members can suggest events</div><div class="row-meta">Each calendar then chooses who can suggest on it, and its editors approve what’s suggested. Off: only each calendar’s editors add events.</div></div>' +
      '<span class="sw' + (on ? ' on' : '') + '" role="switch" tabindex="0" aria-checked="' + on + '" aria-label="Members can suggest events" data-act="' + (on ? 'rs:' + R + ':overlay:off' : 'rsm:' + R + ':sug=on|toast=Suggesting is on. Choose who can suggest on each calendar.') + '"></span></div>';
    var box = U.box({ title: 'Suggesting events', body: sw }) + '<div class="set-gap"></div>';
    var at = r.body.indexOf('set-lead ad-lead'), end = r.body.indexOf('</p>', at) + 4;
    r.body = r.body.slice(0, end) + box + r.body.slice(end);
    r.me = M('df');
    if (st.overlay === 'off') {
      var waiting = ITEMS.officer.suggested.map(function (x) { return U.row({ title: esc(x.title), meta: 'Service · ' + esc(x.meta) }); }).join('');
      var body = '<p>2 suggested events are still waiting. They stay in Approvals for their calendar’s editors to approve or decline. Nobody can suggest new ones, and each calendar keeps who can suggest on it, for when it’s back on.</p><div style="margin-top:16px">' + U.box({ body: waiting }) + '</div>';
      r.overlay = sheetOr(ctx, 'Turn off suggesting?', body, U.btn('Turn off suggesting', { v: 'primary', size: bsz(ctx), act: 'rsm:' + R + ':sug=off|overlay=|toast=Suggesting is off.' }), U.btn('Cancel', { size: bsz(ctx), act: 'rs:' + R + ':overlay:', attrs: { 'data-autofocus': '' } }));
    }
    return r;
  };
  // Who can suggest on each calendar: [icon, name, line, second line]. Starts with nobody.
  var SUGGESTERS = {
    Service: [['users', 'Active', 'Account type · ' + U.atMembers(U.atCount('act')), 'Includes ' + U.atNames(U.atInclude('act'), 3)], ['users', 'Service committee', 'Group · 8 members']],
    'Potential New Member program': []
  };
  function suggestBox(ctx, R, cal, st) {
    var list = (SUGGESTERS[cal] || []).filter(function (e, i) { return String(i) !== String(st.removed); });
    var rows = list.map(function (e) {
      return U.row({ lead: U.av(null, 32, { icon: e[0] }), title: esc(e[1]), meta: esc(e[2]) + (e[3] ? '<br>' + esc(e[3]) : ''), cls: 'cl-ed',
        right: U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + e[1], size: bsz(ctx), act: 'rsm:' + R + ':removed=0' }) });
    }).join('') || U.emptyRow('Nobody can suggest events on ' + esc(cal) + '. Only its editors add events.');
    var lead = !list.length ? '' : '<div class="t-small muted cl-edlead">They can suggest events on ' + esc(cal) + '. One of its editors approves each one before it goes on the calendar.</div>';
    var add = 'rs:' + R + ':overlay:add';
    return '<div class="cl-edits">' + U.box({ title: 'Who can suggest', counter: list.length, aside: isP(ctx) ? '' : U.btn('Add who can suggest', { size: 'sm', icon: 'plus', act: add }), body: lead + rows +
      (isP(ctx) ? '<div class="row cl-addrow">' + U.btn('Add who can suggest', { size: 'lg', icon: 'plus', full: true, act: add }) + '</div>' : '') }) + '</div>';
  }
  // The picker: account types, groups and positions (never single members or roles).
  function suggestAdd(ctx, R, cal, picked) {
    var close = 'rs:' + R + ':overlay:';
    var groups = [['Account types', [['users', 'Associate', 'Account type · ' + U.atMembers(U.atCount('asc'))]]], ['Groups', [['users', 'Social committee', 'Group · 6 members']]], ['Positions', [['briefcase', 'Service chair', 'Position · Sam Ortiz'], ['briefcase', 'PNM Educator', 'Position · 2 holders']]]];
    var results = picked ? '' : '<div class="box cl-pick">' + groups.map(function (g) {
      return '<div class="cl-pickh t-small muted">' + g[0] + '</div>' + g[1].map(function (x) { return U.row({ lead: U.av(null, 32, { icon: x[0] }), title: esc(x[1]), meta: esc(x[2]), act: 'rs:' + R + ':overlay:add-picked' }); }).join('');
    }).join('') + '</div>';
    var chosen = picked ? '<div class="box" style="margin-top:8px">' + [['users', 'Social committee', 'Group · 6 members'], ['briefcase', 'Service chair', 'Position · Sam Ortiz']].map(function (p) {
      return U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: p[0] }), name: p[1], meta: p[2] });
    }).join('') + '</div>' : '';
    var body = '<div class="field"><div class="f-label"><span>Who can suggest</span></div>' + U.input({ icon: 'search', ph: 'Search account types, groups and positions', state: picked ? '' : 'focus' }) +
      '<div class="f-hint" style="margin-top:8px">Only people who can see ' + esc(cal) + ' can suggest on it. An account type includes the types that build on it.</div>' + results + chosen + '</div>';
    return sheetOr(ctx, 'Add who can suggest', body, U.btn(picked ? 'Add 2' : 'Add', { v: 'primary', size: bsz(ctx), disabled: !picked, act: 'rsm:' + R + ':overlay=|toast=2 added. They can suggest events on ' + cal + '.' }), U.btn('Cancel', { size: bsz(ctx), act: close }));
  }
  // A calendar's page with Who can suggest under Edit access. st.cal Service (a requirement's) | Potential New Member program (the chapter's own) ; st.editor ; st.overlay add|add-picked ; st.removed
  S.planCal = function (ctx, st) {
    st = st || {};
    var cal = st.cal || 'Service', R = 'planCal', req = cal === 'Service';
    var r = req ? S['ch-reqcal'](ctx, { req: cal, editor: st.editor }) : S['ch-calendar'](ctx, { mode: 'edit', id: 'pnm', who: 'all' });
    var box = suggestBox(ctx, R, cal, st), del = r.body.indexOf('<div class="ad-del">');
    if (del >= 0) r.body = r.body.slice(0, del) + box + r.body.slice(del);
    else if (isP(ctx)) r.body += box;
    else r.body = r.body.slice(0, -12) + box + r.body.slice(-12); // before the closing set-main and set-cols
    if (st.overlay === 'add' || st.overlay === 'add-picked') r.overlay = suggestAdd(ctx, R, cal, st.overlay === 'add-picked');
    if (st.removed != null && st.removed !== '') r.toast = U.toast('Removed.', 'ok', 'Undo');
    r.me = M(st.editor ? 'pr' : 'df');
    return r;
  };
  S.planSuggestForm = function (ctx, st) { var r = S.eventForm(ctx, mix({ suggest: true, cals: 'suggest' }, st || {})); r.me = M('jl'); return r; };

  /* ================= Frames ================= */
  // role: member (a chair with no officer position), officer-only (an officer), officer (an admin, who has every permission).
  function frames(fn, o) {
    o = o || {};
    return WIDTHS.filter(function (w) { return !o.only || o.only.indexOf(w[0]) >= 0; }).map(function (w) {
      var vp = o.viewport === true || (o.viewport && o.viewport.indexOf && o.viewport.indexOf(w[0]) >= 0);
      var vh = vp && o.vh && o.vh[w[0]];
      return { name: w[2], size: w[0], w: w[1], viewport: vp, h: vh || undefined, placeholder: true, render: function (theme) {
        var ctx = { size: w[0], theme: theme, viewport: vp, role: o.role || 'officer-only' };
        if (vh) ctx.vh = vh;
        if (o.menu) ctx.menu = o.menu;
        return withApprovals(o.count, function () { return fn(ctx); });
      } };
    });
  }
  function page(id, st) { return function (ctx) { return SCR.render(ctx, id, st); }; }
  // The phone's menu drawer and the tablet's More, open over a page; the desktop sidebar is the page itself.
  function menuOpen(id, st) {
    return function (ctx) {
      var r = S[id](ctx, st);
      if (ctx.size !== 'desktop') r.overlay = SCR.moreSheet(ctx, r);
      return SCR.shell(ctx, SCR.pageWidth(id, r));
    };
  }
  // The menu frames are tall enough to show every group, the Admin group included.
  var TALL = { viewport: true, vh: { phone: 1240, tablet: 1100, desktop: 1340 } };
  function row(name, fn, o) { return { name: name, frames: frames(fn, o) }; }
  function grp(title, ref, rows) { return { title: title, ref: ref, rows: rows }; }

  // What an officer such as the VP of Service sees in the Officer group: the pages their permissions open.
  var VP_SERVICE = { hidden: 'money.ann-manage.files-manage.members.groups' };
  var CHAIR = { role: 'member' }, OFFICER = { role: 'officer-only', menu: VP_SERVICE, count: 10 }, ADMIN = { role: 'officer', count: 8 };
  function mix(a, b) { var o = {}; for (var k in a) o[k] = a[k]; for (var k2 in b) o[k2] = b[k2]; return o; }

  /* ---------- The plan, as a page to read ---------- */
  function table(head, rows) {
    return '<section class="box"><div class="tbl-wrap"><table class="tbl"><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + r.map(function (c, i) { return '<td' + (i === 0 ? ' style="font-weight:600;white-space:nowrap"' : '') + '>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div></section>';
  }
  var FOUND = [
    ['Closed events', 'While “Closing needs a second approval” is on: the organiser (always someone who can create events), or anyone else who can close events. Never whoever closed it.', 'The Closing queue’s “Closed events to approve” box', 'Close event, with Approve and Reopen…'],
    ['Suggested events', 'Editors of the calendar it would go on, and people with Edit all calendars', 'The Closing queue’s “Waiting for approval” box', 'The suggested event, with Approve and Decline…'],
    ['Blog posts (with the blog on)', 'People with Publish blog posts', 'Blog’s “Waiting for approval” tab, which goes', 'The post, with Approve and publish and Send back…'],
    ['Form answers', 'The one approver each task with a form names (they need Approve form answers)', 'Nowhere as a list: the notification, and each task’s Completion', 'The submission, with Approve and Send back…']
  ];
  var NOT_HERE = [
    ['Sent attendance and photo check-ins', 'Decided while closing, one person at a time, on Close event. They’re part of the event to close, so they stay in Events to close.'],
    ['Message reports (with Messages on)', 'Reviewed and closed, not approved. They keep their own Officer page.'],
    ['Permissions', 'The app has no approvals for permissions: grants are direct, and asking happens outside the app.'],
    ['Google’s approval of the app’s accounts', 'A system admin’s job in the system area, not a member’s item.']
  ];
  var WHERE = [
    ['Desktop', 'Below Tasks, in the right column', 'Progress and Tasks already sit side by side, so a third column would leave each about 300px at 1280 and 216px at 1024, too narrow for an event’s line. The right column is shorter than Progress, so Events to close fills the space beside it.'],
    ['Tablet', 'Below Tasks', 'One column: Progress, Tasks, then Events to close.'],
    ['Phone', 'Below Tasks', 'The same order. It’s below the fold on a phone, so Home’s My tasks still lists “Close Blood drive volunteers”, and the notification opens Close event straight away.']
  ];
  var MENUS = [
    ['A chair with no officer position', 'No Officer section. Their events wait in Requirements › Events to close.'],
    ['An officer (VP of Service)', 'Officer: Approvals with how many are waiting, then the pages their permissions open. No Admin section.'],
    ['An admin', 'Officer: every page, Approvals first. Admin: Permissions, Audit log, Setup checklist.']
  ];
  function planDoc() {
    return '<div class="doc"><h1 class="doc-h1">Events to close and Approvals: the plan</h1>' +
      '<p class="doc-lead">The Closing queue goes. Any member can chair an event, so closing one moves to the Requirements page, as “Events to close” under Tasks. Everything waiting on someone’s approval moves to one Approvals page, first in the Officer section, and each kind shows only to people who can approve it. Each part is drawn below at the three widths, with realistic amounts.</p>' +
      '<h2 class="doc-h2">Everything in the app that waits on an approval</h2>' + table(['Kind', 'Who approves', 'Where it waits today', 'Opens, in the panel'], FOUND) +
      '<p class="doc-lead" style="margin-top:24px !important">Things that look like approvals but aren’t on Approvals:</p>' + table(['What', 'Why'], NOT_HERE) +
      '<h2 class="doc-h2">Where Events to close sits</h2>' + table(['Width', 'Where', 'Why'], WHERE) +
      '<p class="doc-lead" style="margin-top:24px !important">The Close task leaves Tasks › To do and Done, since Events to close lists the same event with more about it. Home’s My tasks keeps it. Events to close never asks for an approval: only people who can create events organise one, so every organiser approves closes from Approvals. Chairs can be any member, and close from here.</p>' +
      '<h2 class="doc-h2">The menu</h2>' + table(['Who', 'What their menu has'], MENUS) +
      '<p class="doc-lead" style="margin-top:24px !important">The old Closing queue address goes to Requirements, or to Approvals for someone with nothing to close there.</p></div>';
  }
  function planFrame() {
    return { name: 'The plan', w: 1280, kind: 'doc', render: function (theme) { return '<div class="app-ui t-' + theme + ' sz-desktop spec-root" style="padding:48px">' + planDoc() + '</div>'; } };
  }

  var CH = function (st) { return mix({ me: 'gl' }, st || {}); }; // Grace Liu chairs two events and holds no position
  var plan = { id: 'approvals-plan', title: 'Events to close and Approvals: the plan', icon: 'inbox', groups: [
    grp('The plan', 'What moves where, every kind of approval, and why', [{ name: 'Approval kinds, placement and the menu', frames: [planFrame()] }]),
    grp('1. The menu, for three people', 'The Closing queue item goes; Approvals is first in the Officer section', [
      row('A chair with no officer position: no Officer section', menuOpen('planTasks', CH()), mix(CHAIR, TALL)),
      row('An officer (VP of Service): Approvals, with 10 waiting, and their own pages', menuOpen('approvals', { who: 'officer' }), mix(OFFICER, TALL)),
      row('An admin: every Officer page, then Admin', menuOpen('approvals', { who: 'admin' }), mix(ADMIN, TALL))]),
    grp('2. Requirements › Events to close', 'Under Tasks: the right column on desktop, last on tablets and phones', [
      row('A chair with two events to close (no Close task in To do)', page('planTasks', CH()), CHAIR),
      row('Someone who can close any event: All first, and Mine', page('planTasks', { any: true, me: 'pr' }), OFFICER),
      row('Mine: the events they organise or chair', page('planTasks', { any: true, tab: 'mine', me: 'pr' }), mix(OFFICER, { only: ['desktop', 'phone'] })),
      row('A row opens Close event in the details panel', page('planTasks', CH({ panel: 'p1' })), mix(CHAIR, { only: ['tablet', 'desktop'], viewport: true })),
      row('Nothing waiting, for someone who can close any event', page('planTasks', { any: true, empty: true, me: 'pr' }), mix(OFFICER, { only: ['desktop', 'phone'] })),
      row('Loading', page('planTasks', CH({ loading: true })), mix(CHAIR, { only: ['desktop', 'phone'] })),
      row('Couldn’t load', page('planTasks', CH({ failed: true })), mix(CHAIR, { only: ['desktop', 'phone'] }))]),
    grp('3. Approvals', 'Everything waiting on this person, by kind, oldest first in each', [
      row('An officer: closed events, suggested events and form answers (no blog posts: they can’t publish)', page('approvals', { who: 'officer' }), OFFICER),
      row('An admin: every kind, the blog’s included', page('approvals', { who: 'admin' }), mix(ADMIN, { only: ['desktop', 'phone'] })),
      row('A kind’s tab: 23 form answers three weeks into a busy term', page('approvals', { who: 'busy', tab: 'form' }), mix(OFFICER, { count: 27, only: ['desktop', 'phone'] })),
      row('A closed event in the details panel: Approve in its footer', page('approvals', { who: 'officer', panel: 'c1' }), mix(OFFICER, { only: ['tablet', 'desktop'], viewport: true })),
      row('A suggested event in the panel: Approve and Decline…', page('approvals', { who: 'officer', panel: 's2' }), mix(OFFICER, { only: ['desktop'], viewport: true })),
      row('Form answers in the panel: Approve and Send back…', page('approvals', { who: 'officer', panel: 'f1' }), mix(OFFICER, { only: ['desktop'], viewport: true })),
      row('A blog post in the panel: Approve and publish', page('approvals', { who: 'admin', panel: 'b7' }), mix(ADMIN, { only: ['desktop'], viewport: true })),
      row('Approved: the row goes and the next one opens', page('approvals', { who: 'officer', panel: 'c2', next: 'Approved. Members have their credit.' }), mix(OFFICER, { count: 9, only: ['desktop'], viewport: true })),
      row('One kind only (approves form answers alone): no tabs', page('approvals', { who: 'forms' }), mix(OFFICER, { count: 3, menu: { hidden: 'free-time.money.ann-manage.files-manage.members.groups.group-email' }, only: ['desktop', 'phone'] })),
      row('Nothing waiting: says what shows here', page('approvals', { who: 'officer', empty: true }), mix(OFFICER, { count: 0, only: ['desktop', 'phone'] })),
      row('A kind with nothing waiting, on its tab', page('approvals', { who: 'officer', tab: 'suggested', emptyKind: 'suggested' }), mix(OFFICER, { count: 8, only: ['desktop', 'phone'] })),
      row('Loading', page('approvals', { who: 'officer', loading: true }), mix(OFFICER, { only: ['desktop', 'phone'] })),
      row('Couldn’t load', page('approvals', { who: 'officer', failed: true }), mix(OFFICER, { only: ['desktop', 'phone'] }))]),
    grp('4. Who can suggest events', 'Turned on for the chapter in Settings › Calendars, then chosen on each calendar, next to who sees it and who edits it', [
      row('To start: suggesting is off, for someone with Manage calendars', page('planCalendars', { sug: 'off' }), ADMIN),
      row('Turned on: each calendar now has Who can suggest, starting with nobody', page('planCalendars', { sug: 'on', toast: U.toast('Suggesting is on. Choose who can suggest on each calendar.', 'ok') }), mix(ADMIN, { only: ['desktop', 'phone'] })),
      row('Turning it off while 2 suggestions wait: they stay in Approvals', page('planCalendars', { sug: 'on', overlay: 'off' }), mix(ADMIN, { only: ['desktop', 'phone'], viewport: true })),
      row('A requirement’s calendar: Who can suggest, under Edit access', page('planCal', { cal: 'Service' }), ADMIN),
      row('A chapter calendar nobody can suggest on yet', page('planCal', { cal: 'Potential New Member program' }), mix(ADMIN, { only: ['desktop', 'phone'] })),
      row('Add who can suggest: account types, groups and positions', page('planCal', { cal: 'Service', overlay: 'add' }), mix(ADMIN, { only: ['desktop', 'phone'], viewport: true })),
      row('Two chosen', page('planCal', { cal: 'Service', overlay: 'add-picked' }), mix(ADMIN, { only: ['desktop'], viewport: true })),
      row('Service’s editor (VP of Service) changes it too, without Manage calendars', page('planCal', { cal: 'Service', editor: true }), mix(OFFICER, { only: ['desktop', 'phone'] })),
      row('New event, for a member who can suggest on Service and Socials: only those are offered', page('planSuggestForm', { open: 'cal' }), mix(CHAIR, { only: ['desktop', 'phone'] })),
      row('Suggesting turned off: what was waiting stays in Approvals', page('approvals', { who: 'officer', tab: 'suggested', sugOff: true }), mix(OFFICER, { only: ['desktop', 'phone'] }))])
  ] };

  // After the system admin's plan when it's there, else right after Start here.
  var P = window.CATALOG.PAGES, at = 0;
  for (var i = 0; i < P.length; i++) if (P[i].id === 'sam-plan' || P[i].id === 'start' && !at) at = i + 1;
  P.splice(at, 0, plan);
})();
