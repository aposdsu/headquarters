/* Requirements, credit and tasks (DESIGN.md › Layout ›
   Requirements, credit and tasks).
   Every name, number and date is placeholder data. In the demo, buttons marked rs:<route>:<key>:<value> change that
   screen's state, and rst:<route>:<key>:<value>|<toast> does that and shows a toast (demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };

  // Two Lucide icons this area names (ISC licence), from lucide-icons/lucide icons/*.svg on main, 2026-12-04.
  window.ICONS['zap'] = '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />';
  window.ICONS['list-ordered'] = '<path d="M11 5h10" /><path d="M11 12h10" /><path d="M11 19h10" /><path d="M4 4h1v5" /><path d="M4 9h2" /><path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02" />';

  // Leaderboards sit after Tasks in the member's own pages and the More sheet (screens.js MEMBER_NAV; DESIGN.md › The shell).
  // Interviews (a counter) takes the next unused requirement color, Red (DESIGN.md › Requirement and calendar colors).
  D.calColors['Interviews'] = D.calColors['Interviews'] || 'red';
  // Fundraising hours, the requirement created in the flows, starts on the one color nothing else uses, Gray.
  D.calColors['Fundraising hours'] = D.calColors['Fundraising hours'] || 'gray';

  // Test data (js/testdata.js): a set's own value for key, or this file's Typical one.
  function td(key, typical) { return window.TD ? TD.get(key, typical) : typical; }
  function merged(a, b) { var o = {}, k; for (k in a || {}) o[k] = a[k]; for (k in b || {}) o[k] = b[k]; return o; }
  function head(ctx, title, sub, action) {
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
  }
  function headAction(ctx, text, go, act) { return !isP(ctx) ? U.btn(text, { v: 'primary', size: 'lg', icon: 'plus', go: go, act: act }) : U.btn('', { v: 'icon', icon: 'plus', aria: text, size: 'lg', go: go, act: act }); }
  function bar2(ctx, green, other) { return { actionBar: isD(ctx) ? null : green('bar', 'grow') + (other ? other('bar') : ''), foot: isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + green('md') + (other ? other('md') : '') + '</div>' : '' }; }
  function confirmBox(ctx, o) {
    var body = '<p>' + o.text + '</p>' + (o.top ? '<div style="margin:16px 0 -4px">' + o.top + '</div>' : '') + (o.affected ? '<div style="margin-top:16px">' + o.affected + '</div>' : '') + (o.after || '');
    var cancel = function (size) { return U.btn('Cancel', { act: o.cancelAct || 'close-overlay', size: size, attrs: { 'data-autofocus': '' } }); };
    if (!isP(ctx)) return SCR.dialog(ctx, { title: o.title, body: body, foot: cancel('md') + o.go('md') });
    return SCR.sheet(ctx, { title: o.title, body: body, foot: o.go('lg') + cancel('lg'), stack: true });
  }
  function tableBox(o) { return '<div style="position:relative"><div class="tbl-wrap"><table class="tbl' + (o.cls ? ' ' + o.cls : '') + '"><thead><tr>' + o.head + '</tr></thead><tbody>' + o.rows + '</tbody></table></div>' + (o.fade ? '<span class="fade-edge"></span>' : '') + '</div>'; }
  function sortTh(text, on, dir, cls) { return '<th' + (cls ? ' class="' + cls + '"' : '') + '><button class="sort' + (on ? ' on' : '') + '" type="button">' + esc(text) + ' ' + I(on ? (dir || 'arrow-up') : 'arrow-up-down', 16) + '</button></th>'; }
  function who(m, size) { return '<span class="who">' + U.av(m, size || 24) + '<span class="strong">' + esc(U.name(m)) + '</span></span>'; }
  function dash() { return '<span class="muted">–</span>'; }
  function miniBar(pct, bad, w) { return '<span class="rq-mini' + (bad ? ' behind' : '') + '" style="width:' + w + 'px" aria-hidden="true"><i style="width:' + pct + '%"></i></span>'; }
  // Long lists only (How a list loads more, rule B): pagination on tablet and desktop, the count and Show 50 more on phones.
  function pager(ctx, shown, total) { return !isP(ctx) ? U.pager(shown === 50 ? { total: total } : { to: shown, total: total }) : U.showMore({ shown: shown, total: total }); }
  function statusLbl(s) { return { pace: U.lbl('success', 'On pace'), behind: U.lbl('danger', 'Behind'), met: U.lbl('done', 'Met', 'check'), cant: U.lbl('danger', 'Can’t meet') }[s] || ''; }
  // Hours are one duration field (DESIGN.md › Components › Duration field, Kingsley 2026-12-08), never an h box and an m box.
  function amountFields(ctx, value, o) {
    o = o || {};
    return '<div class="rq-amt">' + U.duration({ value: value, w: 120, ph: o.ph, aria: o.aria, err: o.err, emptyNote: o.emptyNote, zeroNote: o.zeroNote }) + '</div>';
  }
  // The duration field reads what's typed as it's typed (the demo's one live field).
  if (!window.__durLive) {
    window.__durLive = true;
    document.addEventListener('input', function (e) {
      var t = e.target; if (!t || !t.classList || !t.classList.contains('dur-in')) return;
      var wrap = t.closest('.dur-wrap'), box = t.parentNode, r = U.readDuration(t.value), msg = wrap.querySelector('.dur-msg');
      box.classList.toggle('error', !!r.bad);
      var n = document.createElement('div');
      if (r.bad) { n.className = 'f-err dur-msg'; n.setAttribute('role', 'alert'); n.innerHTML = I('circle-alert', 16) + '<span>Enter a length of time, like 1:30 or 1h 30m.</span>'; }
      else { n.className = 'dur-read dur-msg'; n.textContent = r.empty ? '' : r.mins === 0 && wrap.getAttribute('data-zero') ? wrap.getAttribute('data-zero') : r.words; }
      msg.replaceWith(n);
    });
  }

  /* ================= Placeholder data ================= */
  var REQS = [
    { k: 'Service', kind: 'Hours', t: 'Potential New Member 10h, Active 15h', td: 'Potential New Member 10h · Active 15h', cap: 'Up to 5h from outside events', capD: 'Up to 5h', behind: 6, owe: 84 },
    { k: 'Fellowship', kind: 'Count', t: 'Potential New Member 4, Active 6', td: 'Potential New Member 4 · Active 6', cap: null, capD: 'No cap', behind: 3, owe: 84 },
    { k: 'Leadership', kind: 'Count', t: 'Active 2', td: 'Active 2', cap: 'Up to 1 from outside events', capD: 'Up to 1', behind: 0, owe: 63 },
    { k: 'Chapter meetings', kind: 'Percentage of events', t: 'Potential New Member 75%, Active 75%', td: 'Potential New Member 75% · Active 75%', blocked: true, behind: 84, owe: 84 },
    { k: 'Interviews', kind: 'Counter only', t: 'Nothing required', td: '–', cap: null, capD: 'No cap', behind: 0, owe: 18 }
  ];
  // Service progress, least done first. [id, done, pct, target, needed by now, status, override]
  var PROG = [
    ['nw', '2h', 13, '15h', '6h 34m', 'behind'], ['kt', '1h 30m', 15, '10h', '4h 23m', 'behind'], ['en', '3h 30m', 23, '15h', '6h 34m', 'behind'],
    ['rc', '2h 45m', 28, '10h', '4h 23m', 'behind'], ['sg', '5h', 33, '15h', '6h 34m', 'behind'], ['gl', '6h', 40, '15h', '6h 34m', 'behind'],
    ['lp', '5h', 50, '10h', '4h 23m', 'pace'], ['jl', '4h 30m', 56, '8h', '3h 30m', 'pace', true], ['ak', '9h 30m', 63, '15h', '6h 34m', 'pace'],
    ['mc', '12h', 80, '15h', '6h 34m', 'pace'], ['pr', '15h', 100, '15h', null, 'met'], ['df', '15h', 100, '15h', null, 'met'], ['hp', '16h 30m', 100, '15h', null, 'met']
  ];
  // Chapter meetings (75% of 12) for the percentage view.
  var PCT = [['kt', '0 of 12', '75% (9)', 'Needs 9, only 8 left', 'cant', 0], ['nw', '2 of 12', '75% (9)', 'Needs 7 of the 8 left', 'behind', 22], ['ak', '2 of 12', '75% (9)', 'Needs 7 of the 8 left', 'behind', 22], ['jl', '3 of 12', '75% (9)', 'Needs 6 of the 8 left', 'behind', 33], ['pr', '4 of 12', '75% (9)', 'Needs 5 of the 8 left', 'behind', 44]]; // more than half of the 8 left is 5 or more, so everyone is Behind
  // The same before any counted meeting is done: 12 planned (75% needs 9 of the 12 left, more than half, so Behind), or none this term (On pace).
  var PCT_START = {
    planned: ['nw', 'kt', 'jl', 'ak', 'pr'].map(function (id) { return [id, '0 of 12', '75% (9)', 'Needs 9 of the 12 left', 'behind', 0]; }),
    none: ['nw', 'kt', 'jl', 'ak', 'pr'].map(function (id) { return [id, 'No events yet', '75%', null, 'pace', 0]; })
  };
  var CREDIT = [
    { id: 'jl', amt: '2h', part: 'Community', from: 'Added by Priya Raman', date: 'Mar 15', note: 'Tutoring at Hoover High, Mar 12', hand: true },
    { id: 'en', amt: '3h', part: 'Community', from: 'Added by Priya Raman', date: 'Mar 14', note: 'Habitat for Humanity build, Mar 13', hand: true, over: '1h counts · over the 5h cap' },
    { id: 'mc', amt: '1h 30m', part: 'Campus', from: 'Added by Priya Raman', date: 'Mar 10', note: 'Shelving at Love Library, Mar 9', hand: true },
    { id: 'ak', amt: '3h', part: 'Community', from: 'Park cleanup at Balboa', date: 'Mar 6' },
    { id: 'gl', amt: '3h', part: 'Community', from: 'Park cleanup at Balboa', date: 'Mar 6' },
    { id: 'sg', amt: '4h', part: 'Community', from: 'Park cleanup at Balboa', date: 'Mar 6' }
  ];

  // Chapter meetings' credit, all from events: who came to the latest one (Reports › Attendance across events).
  var CREDIT_PCT = ['am', 'ak', 'df', 'hp', 'mc', 'nw'].map(function (id) { return { id: id, amt: '1', from: 'Chapter meeting', date: 'Mar 14' }; });

  // Tasks. how: tick | form | auto | app | handover (done on its own page, no checkbox). st: due | overdue | waiting | sentback | done | closed | none
  var TASKS = {
    todo: [
      { id: 't-int', how: 'tick', title: 'Sign up for a spring interview slot', meta: 'Was due Fri, Mar 12 · Closes Fri, May 14', st: 'overdue' },
      { id: 't-emerg', how: 'form', title: 'Emergency contact form', meta: 'Sent back Sun, Mar 14 · Was due Fri, Mar 12', st: 'sentback', go: 'task-form' },
      { id: 't-dues', how: 'auto', title: 'Pay Spring 2027 dues', meta: 'Due Fri, Mar 19 · Ticks off when your dues are paid', st: 'due' },
      { id: 't-att', how: 'app', title: 'Submit attendance for Food drive at Vons', meta: 'Added by HQ · Ticks off when you submit attendance', st: 'none', go: 'event:p4' },
      { id: 't-close', how: 'app', title: 'Close Blood drive volunteers', meta: 'Added by HQ · Ticks off when it’s closed', st: 'none', go: 'close:p1' },
      { id: 't-bylaws', how: 'tick', title: 'Read the chapter bylaws', meta: 'Due Fri, Apr 2', st: 'none' },
      { id: 't-tr', how: 'form', title: 'Spring transcript', meta: 'Due Fri, May 14', st: 'none', go: 'task-form' },
      { id: 't-waiver', how: 'form', title: 'Sign the risk waiver', meta: 'Sent Mon, Mar 8', st: 'waiting', go: 'task-form' }
    ],
    done: [
      { id: 't-att2', how: 'app', title: 'Submit attendance for Chapter meeting', meta: 'Done Sun, Mar 14, when you submitted attendance', st: 'done', go: 'event:e4' },
      { id: 't-contact', how: 'tick', title: 'Update your contact details', meta: 'Done Tue, Feb 2', st: 'done' },
      { id: 't-fall', how: 'form', title: 'Fall transcript', meta: 'Done Mon, Jan 25', st: 'done', go: 'task-form' }
    ],
    closed: [
      { id: 't-refl', how: 'tick', title: 'Fall service reflection', meta: 'Closed Fri, Dec 18', st: 'closed' }
    ],
    managing: [
      { id: 'm-waiver', how: 'form', title: 'Sign the risk waiver', meta: 'Was due Fri, Mar 12 · For Actives, PNMs · 79 of 84 done', st: 'waiting', go: 'task-members' },
      // The term's dues task: HQ adds it, and everyone with Create tasks has it here (DESIGN.md › The dues task).
      { id: 'm-dues', how: 'auto', title: 'Pay Spring 2027 dues', meta: 'Due Fri, Mar 19 · For Actives, PNMs · 77 of 84 done', st: 'none', go: 'task-members-dues' },
      { id: 'm-bylaws', how: 'tick', title: 'Read the chapter bylaws', meta: 'Due Fri, Apr 2 · For Actives, PNMs · 26 of 84 done', st: 'none', go: 'task-members' },
      { id: 'm-int', how: 'tick', title: 'Sign up for a spring interview slot', meta: 'Was due Fri, Mar 12 · For Actives, PNMs · 71 of 84 done', st: 'overdue', go: 'task-members' }
    ]
  };
  var TASKS0 = TASKS; // Typical's lists; a test data set can give its own (S.tasks)
  var TASK_LBL = { due: ['attention', 'Due soon'], overdue: ['danger', 'Overdue'], waiting: ['attention', 'Waiting for approval'], sentback: ['danger', 'Sent back'], done: ['done', 'Done'], closed: ['done', 'Closed'] };

  /* ================= The task row (DESIGN.md › The task row) ================= */
  window.TASKROW = function (t, o) {
    o = o || {};
    var done = t.st === 'done', tickedNow = o.ticked && o.ticked[t.id];
    if (tickedNow) done = true;
    // A checkbox lead is its own control beside the link; an icon lead is inside the link, so the whole row opens the task.
    var lead, box = t.how === 'tick' && !o.managing;
    if (box) lead = '<span class="tk-lead"><button type="button" class="tk-box" role="checkbox" aria-checked="' + done + '" aria-label="' + (done ? 'Mark as not done: ' : 'Mark as done: ') + esc(t.title) + '"' + (t.st === 'closed' ? ' disabled' : '') + ' data-act="tick:' + t.id + '"><span class="cb' + (done ? ' on' : '') + '">' + (done ? I('check', 16) : '') + '</span></button></span>';
    else lead = '<span class="tk-lead tk-ic' + (done ? ' done' : '') + '" aria-hidden="true">' + I(done ? 'circle-check' : t.how === 'form' ? 'file-text' : t.how === 'tick' || t.how === 'handover' ? 'list-checks' : 'zap', 16) + '</span>';
    var st = tickedNow ? 'done' : t.st, l = TASK_LBL[st];
    var meta = tickedNow ? 'Done Mon, Mar 15' : t.meta;
    var go = t.go || 'task:' + t.id;
    return '<div class="row tk-row">' + (box ? lead : '') + '<a href="#" class="tk-link row-link' + (box ? '' : ' tk-in') + '" data-go="' + go + '">' + (box ? '' : lead) + '<div class="row-main"><div class="row-title">' + esc(t.title) + '</div><div class="row-meta">' + esc(meta) + '</div>' + (l ? '<div class="labels row-labels tk-lbl-in">' + U.lbl(l[0], l[1]) + '</div>' : '') + '</div>' +
      (l ? '<div class="tk-lbl-out" style="flex:none;align-self:center">' + U.lbl(l[0], l[1]) + '</div>' : '') + I('chevron-right', 16, 'chev') + '</a></div>';
  };
  function taskRows(list, o) { return list.map(function (t) { return window.TASKROW(t, o); }).join(''); }

  /* ================= Home: My tasks box with task rows ================= */
  var baseHome = S.home;
  S.home = function (ctx, st) {
    st = st || {};
    var r = baseHome(ctx, st);
    if (st.loading || st.empty || st.owesNothing || st.taskFail) return r;
    var todo = (window.TD ? TD.get('tasks.todo', TASKS.todo) : TASKS.todo).filter(function (t) { return !(st.owe === 'none' && t.id === 't-dues') && !(D.me !== 'ak' && /^t-(att|close)$/.test(t.id)); }) /* the two event tasks are Alex's: he was at Food drive and chairs Blood drive */, open = todo.slice(0, 5); // test data sets give their own (js/testdata.js)
    var box = U.box({ title: 'My tasks', counter: todo.length, aside: todo.length ? '<a href="#" data-go="tasks">See all</a>' : '', body: todo.length ? taskRows(open, { ticked: (st.ticked || window.REQ_TICKED || {}) }) : U.emptyRow('No tasks right now.') });
    r.body = r.body.replace(/<section class="box"><div class="box-h"><h2 class="t-section">My tasks<\/h2>[\s\S]*?<\/section>/, box);
    return r;
  };

  /* ================= The requirements list ================= */
  S.reqs = function (ctx, st) {
    st = st || {};
    // st.without: a requirement just deleted, so it's gone from the list
    var all = td('reqs.list', REQS); // a test data set's own requirements (js/testdata.js); none is the empty state
    if (!all.length) st = merged(st, { empty: true });
    var past = st.past, list = all.filter(function (q) { return q.k !== st.without; });
    // Fall 2026 as it ended: who never met each one
    if (past) list = list.map(function (q) { return merged(q, { behind: { Service: 3, Fellowship: 1, Leadership: 2, 'Chapter meetings': 5 }[q.k] || 0 }); });
    // Two tabs (Kingsley, 2026-12-09): Requirements, and Tasks, the tasks this officer set or approves (it was the member page's
    // Managing tab). The primary action follows the tab. st.only: 'tasks' for a chair with only Create tasks (no tabs).
    var mt = st.only === 'tasks' || st.tab === 'tasks' ? 'tasks' : 'reqs', managing = td('tasks.managing', TASKS0.managing);
    var action = mt === 'tasks' ? (past ? '' : headAction(ctx, 'New task', 'task-new')) : !past && !st.empty ? headAction(ctx, 'New requirement', 'req-form') : '';
    var mtabs = st.only ? '' : '<div class="bleed">' + U.tabs([{ t: 'Requirements', n: st.empty ? 0 : list.length, cur: mt === 'reqs', act: 'rs:requirements:tab:reqs' }, { t: 'Tasks', n: managing.length, cur: mt === 'tasks', act: 'rs:requirements:tab:tasks' }]) + '</div>';
    var top = head(ctx, 'Manage requirements', null, action) + mtabs +
      '<div class="rq-term">' + U.field({ label: 'Term', inp: { value: past ? 'Fall 2026' : 'Spring 2027 (current)', select: true } }) + (past ? '<p class="t-small muted" style="margin-top:8px">Past terms can’t be changed.</p>' : '') + '</div>';
    var body;
    if (st.loading) body = isD(ctx) ? U.box({ body: tableBox({ head: '<th>Requirement</th><th>Kind</th><th>Required</th><th>Outside credit</th><th class="r">Behind</th>', rows: '' }) + U.skelRows(5) }) : U.box({ body: U.skelRows(3) });
    else if (st.empty && mt !== 'tasks') body = U.box({ body: U.empty({ icon: 'clipboard-list', title: 'No requirements yet', text: 'Requirements are what members owe each term, like 15 service hours.', btn: U.btn('New requirement', { size: bsz(ctx), icon: 'plus', go: 'req-form' }) }) });
    else if (mt === 'tasks') body = U.box({ body: managing.length ? taskRows(managing, { managing: true }) : '<div class="row-empty">You haven’t set any tasks this term.' + (past ? '' : '<div style="margin-top:8px">' + U.btn('New task', { size: bsz(ctx), icon: 'plus', go: 'task-new' }) + '</div>') + '</div>' });
    else if (isD(ctx)) {
      var rows = list.map(function (q) {
        var out = q.blocked ? U.lbl('', 'Hand entry off') : q.kind === 'Percentage of events' ? dash() : esc(q.capD);
        return '<tr class="link" data-go="req"><td><a href="#" class="rq-open" data-go="req" style="text-decoration:none">' + U.reqLbl(q.k) + '</a></td><td class="nw">' + esc(q.kind) + '</td><td>' + (q.td === '–' ? dash() : esc(q.td)) + '</td><td class="nw">' + out + '</td><td class="r">' + (q.behind ? '<span class="danger-text strong">' + q.behind + '</span>' : '<span class="muted">0</span>') + '</td></tr>';
      }).join('');
      body = U.box({ body: tableBox({ head: '<th>Requirement</th><th>Kind</th><th>Required</th><th>Outside credit</th><th class="r">Behind</th>', rows: rows }) });
    } else {
      body = U.box({ body: list.map(function (q) {
        var second = q.blocked ? 'Hand entry off' : q.cap;
        return U.row({ title: U.reqLbl(q.k), meta: esc(q.kind + ' · ' + q.t) + (second ? '<br>' + esc(second) : ''), link: true, go: 'req', right: q.behind ? U.lbl('danger', q.behind + ' behind') : '' });
      }).join('') });
    }
    return { nav: 'requirements', body: top + body, width: isD(ctx) ? 'wide' : '', toast: st.toast };
  };

  /* ================= The requirement form ================= */
  var KINDS = [['hours', 'Hours and minutes', 'Like 15 service hours.'], ['count', 'A count', 'Like 6 interviews.'], ['pct', 'A percentage of events', 'Like attending 75% of chapter meetings. Only events that give this requirement’s credit count.'], ['none', 'Counter only', 'Nothing is required. Nobody is behind on it.']];
  var TYPES = [['Potential New Member', null], ['Active', null], ['Associate', 'Potential New Member'], ['Half active', 'Active'], ['Alumni', null]];
  function targetCell(ctx, kind, type, o) {
    o = o || {};
    var vals = { hours: { 'Potential New Member': ['10'], Active: [o.changed ? '18h' : '15h'] }, count: { 'Potential New Member': ['4'], Active: ['6'] }, pct: { 'Potential New Member': ['75'], Active: ['75'] } };
    var v = (vals[kind] || {})[type];
    var on = { Associate: 'Potential New Member', 'Half active': 'Active' }[type], same = on ? 'Same as ' + on : ''; // the type it builds on
    var ph = !on ? '' : on === 'Active' ? { hours: o.changed ? '18h' : '15h', count: '6', pct: '75%' }[kind] : { hours: '10h', count: '4', pct: '75%' }[kind];
    var badM = o.errM && type === 'Active'; // o.errM: Active's amount is "15 hrs and a half", which the field can't read
    // o.typed: what's in each field as typed (test data: every format the duration field reads, and "1:75", which it can't)
    // o.zero: this type overrides what it builds on with 0 (DESIGN.md › The requirement form › A 0 typed)
    if (o.zero) {
      if (kind === 'hours') return amountFields(ctx, '0', { aria: 'Required for ' + type, zeroNote: '0 required' });
      return '<span class="dur-wrap rq-narrow">' + U.input({ value: '0', suffix: kind === 'pct' ? '%' : null, style: 'width:72px' }) + '<div class="dur-read">0 required</div></span>';
    }
    if (kind === 'hours' && o.typed && type in o.typed) { var tv = o.typed[type], rb = U.readDuration(tv); return amountFields(ctx, tv, { ph: ph || ' ', aria: 'Required for ' + type, err: rb.bad ? 'Enter a length of time, like 1:30 or 1h 30m.' : null, emptyNote: same }); }
    if (kind === 'hours') return amountFields(ctx, badM ? '15 hrs and a half' : v ? v[0] : '', { ph: ph || ' ', aria: 'Required for ' + type, err: badM ? 'Enter a length of time, like 1:30 or 1h 30m.' : null, emptyNote: same, zeroNote: '0 required' }).replace('class="dur-wrap"', same.length > 16 ? 'class="dur-wrap rq-narrow"' : 'class="dur-wrap"'); // a reading wider than the field ends at the field's right edge
    var cf = U.input({ value: o.err && type === 'Active' ? '6.5' : v ? v[0] : '', ph: v ? '' : ph.replace('%', ''), suffix: kind === 'pct' ? '%' : null, style: 'width:72px', state: o.err && type === 'Active' ? 'error' : '' });
    // A count or percentage that follows the type it builds on says so under its field, as an hours field does; the 72px field's reading ends at its right edge.
    if (o.err && type === 'Active') return '<span class="dur-wrap rq-narrow">' + cf + '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Enter a whole number, like 6.</span></div></span>';
    return on ? '<span class="dur-wrap rq-narrow">' + cf + '<div class="dur-read">' + same + '</div></span>' : cf;
  }
  S.reqForm = function (ctx, st) {
    st = st || {};
    // A test data set's starting state (Edge cases: every error at once on New requirement; every duration format on Edit Service)
    var td0 = td(st.mode === 'edit' ? 'reqForm.edit' : 'reqForm.st', null); if (td0) st = merged(td0, st);
    // st.name: a new requirement's own name (Fundraising hours in the flows), with its own color
    var edit = st.mode === 'edit', R = edit ? 'req-form-edit' : 'req-form', kind = st.kind || 'hours', errs = st.errors, name = edit ? 'Service' : st.name || (st.fresh ? '' : 'Service');
    var preview = (st.name || 'Service') + ' ' + { hours: '3h', count: '2', pct: '1', none: '1' }[kind];
    // An hours form with errors: no name, and 75 minutes for Active (DESIGN.md › The requirement form › Errors)
    var hoursErr = errs && kind === 'hours';
    // st.typed: each account type's field as typed; st.capTyped: the cap as typed. Every field the duration field can't read is a problem.
    var typed = kind === 'hours' ? st.typed || null : null, capV = st.capTyped != null ? st.capTyped : '5h', capBad = kind === 'hours' && U.readDuration(capV).bad;
    var probs = errs ? ['<a href="#f-name">Give the requirement a name.</a>'] : [];
    if (typed) TYPES.forEach(function (t) { if (t[0] in typed && U.readDuration(typed[t[0]]).bad) probs.push('<a href="#">Enter a length of time for ' + esc(t[0]) + ', like 1:30 or 1h 30m.</a>'); });
    else if (errs) probs.push('<a href="#">' + (hoursErr ? 'Enter a length of time for Active, like 1:30 or 1h 30m.' : 'Enter a whole number, like 6.') + '</a>');
    if (capBad) probs.push('<a href="#">Enter a length of time for the cap on outside credit, like 1:30 or 1h 30m.</a>');
    var nameF = U.field({ label: 'Name', inp: { value: errs ? '' : name, state: errs ? 'error' : '' }, err: errs ? 'Give the requirement a name.' : null, id: 'f-name' });
    var color = '<div class="field"><div class="f-label">Color</div><div class="f-hint">Its calendar and credit labels use this color.</div>' + U.swatches(st.name || 'Service', { row8: !isP(ctx), act: 'rs:' + R + ':color', cur: st.color || (st.fresh ? 'red' : null) }) +
      '<div class="rq-prev"><span class="t-small muted">Preview</span>' + (st.fresh || st.color ? '<span class="lbl req c-' + esc(st.color || 'red') + '"><span class="lt">' + esc(st.fresh ? 'Interviews 1' : preview) + '</span></span>' : U.reqLbl(preview)) + '</div></div>';
    // A select with the chosen kind's description under it (Components › Fields › Which control to use, Kingsley 2026-12-08).
    var kindF = U.descSelect({ label: 'Counting method', options: KINDS, cur: kind, open: !!st.kindOpen, act: 'rs:' + R + ':kindOpen:' + !st.kindOpen, pick: 'rsm:' + R + ':kindOpen=false|kind=', w: isP(ctx) ? 0 : 320 });
    var targets = '';
    if (kind !== 'none') {
      targets = '<div class="field"><div class="f-label">Required amount by account type</div><div class="f-hint">Leave one empty to use the account type it builds on. Enter 0 to ask nothing of a type, even when the type it builds on asks for something. A type with nothing required and nothing to build on doesn’t owe this requirement.</div>' +
        U.box({ body: TYPES.map(function (t) { return '<div class="row rq-trow"><div class="row-main"><div class="row-title">' + t[0] + '</div>' + (t[1] ? '<div class="row-meta">Builds on ' + t[1] + (st.zero && t[0] === 'Half active' ? ' · overrides its ' + ({ hours: st.changed ? '18h' : '15h', count: '6', pct: '75%' }[kind]) : '') + '</div>' : t[0] === 'Alumni' ? '<div class="row-meta">Doesn’t owe it</div>' : '') + '</div>' + targetCell(ctx, kind, t[0], { changed: st.changed, err: errs && kind === 'count', errM: hoursErr, typed: typed, zero: st.zero && t[0] === 'Half active' }) + '</div>'; }).join('') }) +
        '<p class="t-small muted" style="margin-top:8px">Required amounts come only from account types and adjustments for one member. Groups and positions don’t add requirements.</p></div>';
    }
    var parts = '<div class="form-section"><h2 class="t-section">Parts <span class="opt-inline">Optional</span></h2><p class="f-hint">Split it into named parts, like Chapter, Campus and Community. Each credit goes to one part.</p>' +
      // Add a part adds an empty part, ready to name; x takes one out (the form saves with Save).
      ['Chapter', 'Campus', 'Community'].concat(Array.apply(null, Array(+st.parts || 0)).map(function (x, i) { return 'Part ' + (4 + i); })).map(function (p, i) { return '<div class="rq-part">' + U.input({ value: i < 3 ? p : '', ph: i < 3 ? '' : 'Part name', cls: 'grow', state: i >= 3 && i === 2 + (+st.parts || 0) ? 'focus' : '' }) + U.btn('', { v: 'icon', icon: 'x', aria: 'Remove part ' + p, size: bsz(ctx) }) + '</div>'; }).join('') + '<div class="fe-addb">' + U.btn('Add a part', { icon: 'plus', size: bsz(ctx), act: 'rs:' + R + ':parts:' + ((+st.parts || 0) + 1) }) + '</div></div>';
    var outside = '<div class="form-section"><h2 class="t-section">Credit from outside chapter events</h2>' + U.check(!!st.blocked, 'Block credit added by hand', 'Credit for it then comes only from events.' + (st.blocked && edit ? ' Credit already added by hand stays, and still counts up to 5h a member.' : ''), 'rs:' + R + ':blocked:' + (!st.blocked)) +
      (!st.blocked && kind !== 'pct' ? '<div style="margin-top:16px">' + U.field({ label: 'Cap on outside credit', opt: true, hint: 'Credit added by hand counts up to this much a term. Leave it empty for no cap.', input: kind === 'hours' ? amountFields(ctx, capV, { aria: 'Cap on outside credit', err: capBad ? 'Enter a length of time, like 1:30 or 1h 30m.' : null }) : U.input({ value: '1', style: 'width:72px' }) }) + '</div>' : '') + '</div>';
    var del = edit ? '<div class="form-section"><h2 class="t-section">Delete requirement</h2><p class="f-hint">Its credit and required amounts are deleted for every term.</p>' + U.btn('Delete requirement…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:' + R + ':overlay:delete' }) + '</div>' : '';
    var flash = probs.length ?U.flash('danger', 'Fix ' + probs.length + (probs.length === 1 ? ' problem' : ' problems') + ' before saving.', probs.join('<br>')) + '<div class="set-gap"></div>' : '';
    // st.kept: the save was refused, and what was typed stays (DESIGN.md › Forms › A refused save keeps what was typed): changed | gone | perm
    var changed = U.flash('danger', 'This has changed since you opened it. If you save, your version replaces theirs.', null, { extra: '<div style="margin-top:8px">' + U.btn('Load the latest', { size: isD(ctx) ? 'sm' : 'md', act: 'rsm:' + R + ':kept=|overlay=|capTyped=5h' }) + '</div>' });
    if (st.kept) flash = (st.kept === 'changed' ? changed : U.flash('danger', st.kept === 'gone' ? 'This requirement isn’t in APO App anymore.' : 'You don’t have permission to do that.')) + '<div class="set-gap"></div>' + flash;
    var green = function (size, cls) { return U.btn(edit ? 'Save changes' : 'Create requirement', { v: 'primary', size: size, cls: cls, act: edit ? 'rs:' + R + ':overlay:targets' : 'go:req' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'requirements' }); };
    var b = bar2(ctx, green, cancel);
    var body = head(ctx, edit ? 'Edit Service' : 'New requirement') + flash + '<div class="form">' + nameF + color +
      '<div class="form-section"><h2 class="t-section">Required amount</h2>' + kindF + targets + '</div>' + parts + outside + (isD(ctx) ? b.foot + del : del) + '</div>';
    var overlay = '';
    if (st.overlay === 'targets') {
      var names = D.members.filter(function (m) { return m.type === 'Active'; }).slice(0, 6);
      var amt = function (type, change, n) { return '<div class="row"><div class="row-main"><div class="row-title">' + type + ' <span class="tnum" style="font-weight:400">' + change + '</span></div></div><span class="t-small muted">' + n + ' members</span></div>'; };
      var whoRows = st.who ? '<div class="rq-names">' + names.map(function (m) { return '<div class="rq-name">' + U.av(m, 24) + '<span>' + esc(U.name(m)) + '</span></div>'; }).join('') + '<div class="rq-name muted t-small">and 56 more</div></div>' : '<div class="row"><a href="#" data-act="rs:' + R + ':who:true">Show the 62 members</a></div>';
      overlay = confirmBox(ctx, { title: 'Save new required amounts?', text: st.zero ? 'This changes what 6 members owe for Service this term. Nobody is notified.' : 'This changes what 62 members owe for Service this term. 9 more will be behind. Nobody is notified.',
        affected: U.box({ body: st.zero ? amt('Half active', '15h → 0, Met', 6) : amt('Active', '15h → 18h', 52) + amt('Types that build on Active', '15h → 18h', 11) + whoRows }),
        after: st.zero ? '' : '<p class="t-small muted" style="margin-top:8px">1 adjusted member keeps their own amount.</p>',
        go: function (size) { return U.btn('Save new amounts', { v: 'primary', size: size, act: 'rst:' + R + ':overlay:|Saved.' }); }, cancelAct: 'rs:' + R + ':overlay:' });
    }
    if (st.overlay === 'cap') overlay = confirmBox(ctx, { title: 'Save the new cap?', text: 'The cap goes from 5h to 2h. That changes what counts for 11 members. 3 more will be behind. Nobody is notified.', top: st.kept === 'changed' ? changed : '',
      go: function (size) { return U.btn('Save new cap', { v: 'primary', size: size, act: 'rst:' + R + ':overlay:|Saved.' }); }, cancelAct: 'rs:' + R + ':overlay:' });
    if (st.overlay === 'capnew') overlay = confirmBox(ctx, { title: 'Save the new cap?', text: 'Credit added by hand will count up to 5h a member. Until now it all counted. That changes what counts for 11 members. 3 more will be behind. Nobody is notified.',
      go: function (size) { return U.btn('Save new cap', { v: 'primary', size: size, act: 'rst:' + R + ':overlay:|Saved.' }); }, cancelAct: 'rs:' + R + ':overlay:' });
    if (st.overlay === 'capnone') overlay = confirmBox(ctx, { title: 'Save without a cap?', text: 'All credit added by hand will count, not only the first 5h. That changes what counts for 11 members. 4 fewer will be behind. Nobody is notified.',
      go: function (size) { return U.btn('Save without a cap', { v: 'primary', size: size, act: 'rst:' + R + ':overlay:|Saved.' }); }, cancelAct: 'rs:' + R + ':overlay:' });
    if (st.overlay === 'delete' || st.overlay === 'deleteblocked') {
      var blocked = st.overlay === 'deleteblocked';
      overlay = confirmBox(ctx, { title: 'Delete Service?', text: 'These change for every term:',
        affected: U.box({ body: ['214 credits for 84 members are deleted', '9 events stop giving Service credit', 'The Service calendar is removed from Google Calendar'].map(function (t) { return '<div class="row">' + esc(t) + '</div>'; }).join('') }),
        after: blocked ? '<div style="margin-top:16px">' + U.flash('danger', '4 upcoming events have Service as their main requirement. Give them another main requirement first.', '<a href="#" data-go="events">See the 4 events</a>') + '</div>' : '',
        go: function (size) { return U.btn('Delete requirement', { v: 'danger', size: size, disabled: blocked, act: 'rst:requirements:toast:|Deleted Service.' }); }, cancelAct: 'rs:' + R + ':overlay:' });
    }
    return { nav: 'requirements', back: 'Manage requirements', width: 'form', body: body, actionBar: b.actionBar, overlay: overlay, toast: st.toast };
  };

  /* ================= One requirement ================= */
  function reqHeader(ctx, st) {
    var pct = st.kind === 'pct', blocked = st.blocked || pct;
    // st.name: a requirement just created (Fundraising hours), with no credit yet
    var name = pct ? 'Chapter meetings' : st.name || 'Service';
    var sub = (pct ? 'Percentage of events · 75% · Spring 2027 · Hand entry off' : 'Hours · Spring 2027 · Up to 5h from outside events') + ' · <a href="#" data-go="leaderboards">Leaderboard</a>';
    var acts = !isP(ctx) ? '<div class="btn-row">' + (st._sum ? SCR.hideSummaryBtn(ctx, !!st.sumHidden, 'rs:req:sumHidden:' + !st.sumHidden) : '') + U.btn('Edit', { icon: 'pencil', size: 'lg', go: 'req-form-edit' }) + (blocked ? '' : U.btn('Add credit', { v: 'primary', icon: 'plus', size: 'lg', act: 'rs:req:overlay:add' })) + '</div>' : '';
    var phoneActs = !isP(ctx) ? '' : '<div class="rq-acts">' + (blocked ? '' : U.btn('Add credit', { icon: 'plus', size: 'lg', act: 'rs:req:overlay:add' })) + U.btn('Edit', { icon: 'pencil', size: 'lg', go: 'req-form-edit' }) + '</div>';
    var tab = st.tab || 'progress';
    var rs = !pct && !st.name ? td('req.stats', null) : null; // a test data set's figures for Service (js/testdata.js)
    var tabs = '<div class="bleed">' + U.tabs([{ t: 'Progress', n: rs ? rs.members.toLocaleString('en-US') : st.empty ? 0 : 84, cur: tab === 'progress', act: 'rs:req:tab:progress' }, { t: 'Credit', n: rs ? rs.credits.toLocaleString('en-US') : pct ? (st.pctStart ? 0 : 256) : st.name || st.empty ? 0 : st.deletedFirst ? 213 : st.addedCap ? 215 : 214, cur: tab === 'credit', act: 'rs:req:tab:credit' }, { t: 'Required amounts', cur: tab === 'targets', act: 'rs:req:tab:targets' }]) + '</div>' + (tab === 'targets' ? '<div style="height:16px"></div>' : ''); // the search row brings its own 16px
    return head(ctx, name, sub, acts) + phoneActs + tabs;
  }
  function progressTab(ctx, st) {
    var pct = st.kind === 'pct', d = isD(ctx), t = ctx.size === 'tablet';
    var search = '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search members' }) + (!isP(ctx) ? U.input({ value: st.filtered ? 'Behind' : 'Everyone', select: true, style: 'flex:none;width:160px', aria: 'Pace' }) + U.input({ value: 'All statuses', select: true, style: 'flex:none;width:160px', aria: 'Status' })
      : '<button type="button" class="btn" data-act="rs:req:filtered:' + (!st.filtered) + '">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (st.filtered ? U.counter(1) : '') + '</button>') + (st.sumHidden && !isP(ctx) ? U.btn('Download CSV', { size: d ? 'md' : 'lg', icon: 'download', act: 'toast:Downloaded service-spring-2027.csv.' }) : '') + '</div>' +
      (st.filtered && isP(ctx) ? '<div class="chips"><button type="button" class="chip" aria-label="Remove filter: Pace, Behind" data-act="rs:req:filtered:false">Pace <b>Behind</b>' + I('x', 16) + '</button><a href="#" data-act="rs:req:filtered:false">Clear filters</a></div>' : '');
    // st.adjusted without 'jl': Jordan isn't adjusted yet, so owes Active's 15h and is behind
    var jlOff = st.adjusted && st.adjusted.indexOf('jl') < 0;
    var rs = !pct && !st.name ? td('req.stats', null) : null; // a test data set's figures and rows (js/testdata.js)
    if (rs && !rs.members) st = merged(st, { empty: true });
    // The counts are in the Totals box; a filter says how much of the table shows.
    var summary = st.filtered ? '<p class="t-small muted rq-sum">6 of 84 members</p>' : '';
    // Tablet, and desktop while the totals show: the account type goes under the name in place of its own column, so the table fits.
    if (d && !st.sumHidden) t = true;
    var headCells = d && !t ? [sortTh('Member', false, null, 'sticky-col'), '<th>Status</th>', sortTh('Progress', true, 'arrow-up'), '<th class="r">Required</th>', '<th class="r">Needed by now</th>', sortTh('Pace', false)]
      : t ? [sortTh('Member', false, null, 'sticky-col'), sortTh('Progress', true, 'arrow-up'), '<th class="r">Required</th>', '<th class="r">Needed by now</th>', sortTh('Pace', false)]
      : [sortTh('Member', false, null, 'sticky-col'), sortTh('Progress', true, 'arrow-up'), sortTh('Pace', false), '<th class="r">Required</th>', '<th class="r">' + (pct ? 'Needed' : 'Needed by now') + '</th>', '<th>Status</th>'];
    if (pct) headCells = headCells.map(function (h) { return h.replace('Needed by now', 'Needed'); });
    if (st.loading) return search + U.box({ body: tableBox({ head: headCells.join(''), rows: '' }) + U.skelRows(5) });
    if (st.empty) return (d ? '' : '<div style="height:16px"></div>') + U.box({ body: U.empty({ icon: 'users', title: 'No one owes Service this term.' }) }); // no totals box above it to bring the gap
    var prog = rs ? td('req.prog', PROG) : PROG;
    if (jlOff) prog = PROG.map(function (r) { return r[0] === 'jl' ? ['jl', '4h 30m', 30, '15h', '6h 34m', 'behind'] : r; }).sort(function (a, b) { return a[2] - b[2]; });
    // A new requirement: everyone who owes it starts at 0h, behind from day one of its term
    if (st.name) prog = PROG.map(function (r) { var pl = D.member(r[0]).type === 'Potential New Member'; return [r[0], '0h', 0, pl ? '10h' : '15h', pl ? '4h 23m' : '6h 34m', 'behind']; });
    // Members of an account type set to 0 owe the requirement at 0, so they're Met from the start (DESIGN.md › One requirement › Progress tab)
    if (st.zero && !pct && !st.name) prog = prog.concat([['dn', '7h', 100, '0h', null, 'met'], ['ep', '7h 30m', 100, '0h', null, 'met'], ['fb', '6h 45m', 100, '0h', null, 'met'], ['gm', '8h', 100, '0h', null, 'met'], ['hq', '7h', 100, '0h', null, 'met'], ['iv', '7h', 100, '0h', null, 'met']]);
    var rows = pct ? PCT_START[st.pctStart] || PCT : (st.filtered ? prog.filter(function (r) { return r[5] === 'behind'; }) : prog);
    var memCell = function (m) { return '<td class="sticky-col' + (d ? ' nw' : '') + '">' + who(m) + (t ? '<div class="t-small muted rq-ty">' + esc(m.type) + '</div>' : '') + '</td>'; };
    var tr = rows.map(function (r) {
      var m = D.member(r[0]), bad, cells;
      if (pct) {
        bad = r[4] === 'behind' || r[4] === 'cant';
        cells = { mem: memCell(m), type: '<td class="nw">' + m.type + '</td>', prog: '<td class="nw"><span class="rq-pc">' + (d && !t ? miniBar(r[5], bad, 96) : '') + '<span>' + r[1] + '</span></span></td>', tgt: '<td class="r">' + r[2] + '</td>', need: '<td class="r' + (bad ? ' danger-text strong' : '') + '">' + (r[3] || dash()) + '</td>', stat: '<td>' + statusLbl(r[4]) + '</td>' };
      } else {
        bad = r[5] === 'behind';
        cells = { mem: memCell(m), type: '<td class="nw">' + m.type + '</td>', prog: '<td class="nw"><span style="display:inline-block;text-align:right"><span class="rq-pc">' + (d ? miniBar(Math.min(r[2], 100), bad, t ? 64 : 96) : '') + '<span>' + r[1] + '</span></span>' + (D.waiting[r[0]] && !st.name && !rs ? '<div class="t-small muted">' + D.waiting[r[0]] + 'h waiting</div>' : '') + '</span></td>',
          tgt: '<td class="r">' + r[3] + (r[6] ? '<div class="t-small muted">Adjusted</div>' : '') + '</td>', need: '<td class="r">' + (r[4] || dash()) + '</td>', stat: '<td>' + statusLbl(r[5]) + '</td>' };
      }
      var order = d && !t ? ['mem', 'type', 'prog', 'tgt', 'need', 'stat'] : t ? ['mem', 'prog', 'tgt', 'need', 'stat'] : ['mem', 'prog', 'stat', 'tgt', 'need', 'type'];
      return '<tr class="link" data-go="req-member">' + order.map(function (k) { return cells[k]; }).join('') + '</tr>';
    }).join('');
    return search + summary + U.box({ body: tableBox({ head: headCells.join(''), rows: tr, fade: isP(ctx), cls: 'rq-prog' }) }); // every member on one page (How a list loads more, rule A)
  }
  function creditRow(ctx, c, o) {
    o = o || {};
    var m = D.member(c.id);
    var from = c.hand ? esc(c.from + ' · ' + c.date) : '<a href="#" data-go="event:' + (c.from === 'Chapter meeting' ? 'e4' : 'p3') + '">' + esc(c.from) + '</a> · ' + esc(c.date);
    var amount = '<div class="rq-amtcol"><div class="tnum strong">' + c.amt + '</div></div>', over = c.over ? '<div class="t-small attention-text">' + esc(c.over) + '</div>' : '';
    var menu = c.hand ? U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for this credit', size: bsz(ctx), act: 'rs:' + (o.route || 'req') + ':overlay:delete' }) : '';
    return '<div class="row rq-crow">' + (o.noWho ? '' : U.av(m, 32)) + '<div class="row-main">' + (o.noWho ? '<div class="row-title">' + (c.hand ? esc(c.note) : esc(c.from)) + '</div><div class="row-meta">' + (c.hand ? esc(c.from + ' · ' + c.date) : esc(c.date)) + ' · ' + esc(c.part) + '</div>'
      : '<div class="row-title">' + esc(U.name(m)) + '</div><div class="row-meta">' + from + (c.part ? ' · ' + esc(c.part) : '') + '</div>' + (c.note ? '<div class="rq-note">' + esc(c.note) + '</div>' : '')) + over + '</div>' + amount + (menu ? '<div class="rq-menu">' + menu + '</div>' : '<div class="rq-menu"></div>') + '</div>';
  }
  function creditTab(ctx, st) {
    var d = isD(ctx);
    var ev = st.kind === 'pct' || st.blocked;
    var off = ev ? '<div style="height:16px"></div>' + U.flash('info', 'Credit for Chapter meetings comes only from events. Hand entry is off in its settings.') : '';
    if (ev && st.pctStart) return off + '<div style="height:16px"></div>' + U.box({ body: U.emptyRow('No credit for Chapter meetings yet this term.') });
    var search = off + '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search members' }) + (ev ? '' : U.input({ value: 'All sources', select: true, style: 'flex:none;width:' + (isP(ctx) ? 140 : 180) + 'px' })) + '</div>';
    if (st.empty) return search + U.box({ body: U.emptyRow('No credit for Service yet this term.') });
    // st.deletedFirst: the first credit (Jordan's 2h) was just deleted
    // st.addedCap: Ethan's 3h over the cap was just added, so it's first (the sample's own copy of it drops out)
    var rs = ev ? null : td('req.stats', null), credit = ev ? CREDIT_PCT : rs ? td('req.credit', CREDIT) : CREDIT; // a test data set's credit (js/testdata.js)
    if (rs && !credit.length) return search + U.box({ body: U.emptyRow('No credit for Service yet this term.') });
    var list = st.deletedFirst ? credit.slice(1) : credit, total = rs ? rs.credits - (st.deletedFirst ? 1 : 0) : st.deletedFirst ? 213 : ev ? 256 : 214;
    if (st.addedCap) { list = [{ id: 'en', amt: '3h', part: 'Community', from: 'Added by Alex Kim', date: 'Mar 15', note: 'Habitat for Humanity build, Mar 13', hand: true, over: '1h counts · over the 5h cap' }].concat(CREDIT.filter(function (c, i) { return i !== 1; })); total = 215; }
    // Desktop while the totals show: the part and the note go under From, so nothing is cut off.
    if (d && !st.sumHidden) {
      var trn = list.map(function (c) {
        return '<tr><td class="nw">' + who(D.member(c.id)) + '</td><td class="r"><span class="strong">' + c.amt + '</span>' + (c.over ? '<div class="t-small attention-text">' + esc(c.over) + '</div>' : '') + '</td><td>' + (c.hand ? esc(c.from) : '<a href="#" data-go="event:' + (c.from === 'Chapter meeting' ? 'e4' : 'p3') + '">' + esc(c.from) + '</a>') + (c.part ? '<div class="t-small muted">' + esc(c.part + (c.note ? ' · ' + c.note : '')) + '</div>' : '') + '</td><td class="nw">' + c.date + '</td><td style="width:48px;padding:0 8px">' + (c.hand ? U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for this credit', size: 'md', act: 'rs:req:overlay:delete' }) : '') + '</td></tr>';
      }).join('');
      return search + U.box({ body: tableBox({ head: '<th>Member</th><th class="r">Amount</th><th>From</th><th>Date</th><th><span class="sr-only">Actions</span></th>', rows: trn }) }) + (total > list.length ? pager(ctx, 50, total) : '');
    }
    if (d) {
      var tr = list.map(function (c) {
        var m = D.member(c.id);
        return '<tr><td class="nw">' + who(m) + '</td><td class="r"><span class="strong">' + c.amt + '</span>' + (c.over ? '<div class="t-small attention-text">' + esc(c.over) + '</div>' : '') + '</td><td>' + (c.part || dash()) + '</td><td class="nw">' + (c.hand ? esc(c.from) : '<a href="#" data-go="event:' + (c.from === 'Chapter meeting' ? 'e4' : 'p3') + '">' + esc(c.from) + '</a>') + '</td><td>' + (c.note ? esc(c.note) : dash()) + '</td><td class="nw">' + c.date + '</td><td style="width:48px;padding:0 8px">' + (c.hand ? U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for this credit', size: 'md', act: 'rs:req:overlay:delete' }) : '') + '</td></tr>';
      }).join('');
      return search + U.box({ body: tableBox({ head: '<th>Member</th><th class="r">Amount</th><th>Part</th><th>From</th><th>Note</th><th>Date</th><th><span class="sr-only">Actions</span></th>', rows: tr }) }) + (total > list.length ? pager(ctx, 50, total) : '');
    }
    return search + U.box({ body: list.map(function (c) { return creditRow(ctx, c); }).join('') }) + (total > list.length ? pager(ctx, 50, total) : '');
  }
  function targetsTab(ctx, st) { // st.raised: Active was just changed from 15h to 18h
    var pct = st.kind === 'pct';
    var by = U.box({ title: 'By account type', aside: '<a href="#" data-go="req-form-edit">Edit amounts</a>', body: [['Potential New Member', pct ? '75%' : '10h'], ['Active', pct ? '75%' : st.raised ? '18h' : '15h'], ['Associate', pct ? '75%, from Potential New Member' : '10h, from Potential New Member'], ['Half active', st.zero ? (pct ? '0%' : '0h') : pct ? '75%, from Active' : (st.raised ? '18h' : '15h') + ', from Active'], ['Alumni', null]].map(function (t) {
      return '<div class="row"><div class="row-main"><div class="row-title">' + t[0] + '</div></div><span class="tnum' + (t[1] ? '' : ' muted') + '">' + (t[1] || 'Doesn’t owe it') + '</span></div>'; }).join('') });
    // st.adjusted: only these member ids are adjusted (['zm'] once Jordan's adjustment is removed)
    var adj = [['jl', '8h', 'Studying abroad until April.', 'Mar 2'], ['zm', '6h', 'Joined three weeks into the term.', 'Feb 9']].filter(function (o) { return !st.adjusted || st.adjusted.indexOf(o[0]) >= 0; });
    var ov = st.noOverrides || !adj.length ? U.emptyRow('Nobody is adjusted. Each member owes their account type’s amount.') : adj.map(function (o) {
      var m = D.member(o[0]);
      return '<a href="#" class="row row-link" data-act="rs:req:overlay:override">' + U.av(m, 32) + '<div class="row-main"><div class="row-title">' + esc(U.name(m)) + '</div><div class="row-meta">' + esc(o[2]) + '</div><div class="row-meta">Set by Priya Raman · ' + o[3] + '</div></div><span class="tnum strong" style="align-self:center">' + o[1] + '</span>' + I('chevron-right', 16, 'chev') + '</a>';
    }).join('');
    // Phones: the header holds only the title, and "Adjust a member" is the box's last row. Desktop: the two boxes side by side.
    var adjBtn = isP(ctx) ? '<div class="rq-adjrow">' + U.btn('Adjust a member', { icon: 'plus', size: 'lg', full: true, act: 'rs:req:overlay:addoverride' }) + '</div>' : '';
    var adjBox = U.box({ title: 'Adjusted for one member', counter: st.noOverrides ? 0 : adj.length, aside: isP(ctx) ? null : U.btn('Adjust a member', { size: 'sm', act: 'rs:req:overlay:addoverride' }), body: ov + adjBtn });
    return '<div class="' + (isD(ctx) ? 'rq-tg' : 'stack') + '">' + (st.zero ? '<div>' + by + '<p class="t-small muted" style="margin-top:8px">A type set to 0 still has this requirement. Its members show as Met.</p></div>' : by) + adjBox + '</div>';
  }
  function addCreditModal(ctx, st, route, fixed) {
    var cap = st.overlay === 'addcap' || (route === 'req-member' && st.overlay === 'addcap');
    var m = D.member(cap ? 'en' : 'jl');
    var memberF = st.refused || st.noteErr ? (st.refused === 'self' ? chosenJordan('ak') : chosenJordan()) : fixed || st.overlay === 'addcap'
      ? '<div class="field"><div class="f-label">Member</div><div class="rq-fixed">' + U.av(m, 24) + '<span class="strong">' + esc(U.name(m)) + '</span></div></div>'
      : U.field({ label: 'Member', input: U.input({ icon: 'search', ph: 'Search members', state: 'focus' }) });
    var body = memberF + '<div class="field"><div class="f-label">Requirement</div>' + U.reqLbl('Service') + '</div>' +
      U.field({ label: 'Part', inp: { value: st.noteErr ? '' : 'Community', ph: 'Choose a part', select: true, state: st.noteErr ? 'error' : '' }, err: st.noteErr ? 'Choose a part.' : null }) +
      U.field({ label: 'Amount', input: amountFields(ctx, cap ? '3h' : '2', { aria: 'Amount' }) }) +
      U.field({ label: 'Note', hint: 'Say what it’s for, like “Tutoring at Hoover High, Mar 12”.', input: '<div class="ta' + (st.noteErr ? ' error' : '') + '">' + (cap ? 'Habitat for Humanity build, Mar 13' : st.noteErr ? '' : 'Tutoring at Hoover High, Mar 12') + '</div>', err: st.noteErr ? 'Add a note.' : null }) +
      (cap ? '<div style="margin-top:16px">' + U.flash('attention', '<b>Only 1h of this counts.</b> Ethan Nguyen has 4h of the 5h cap on outside credit.') + '</div>' : '');
    if (st.picker) {
      var rows = [['ak', 'You can’t add credit for yourself.', true], ['jl', 'Active · Fall 2024'], ['en', 'Active · Spring 2024'], ['lp', 'Potential New Member · Spring 2027']].map(function (x) { var mm = D.member(x[0]); return '<div class="pick-row' + (x[2] ? ' rq-dis' : '') + '" role="option"' + (x[2] ? ' aria-disabled="true"' : '') + '>' + U.av(mm, isD(ctx) ? 24 : 32) + (isD(ctx) ? '<div style="min-width:0"><span class="nm">' + esc(U.name(mm)) + '</span> <span class="t-small muted">' + esc(x[1]) + '</span></div>' : '<div style="min-width:0"><div class="nm">' + esc(U.name(mm)) + '</div><div class="t-small muted">' + esc(x[1]) + '</div></div>') + '</div>'; }).join('');
      body = memberF + '<div class="rq-pickres" role="listbox"><div class="pick-h">Members</div>' + rows + '</div>';
    }
    if (st.refused) body = U.flash('danger', st.refused === 'self' ? 'You can’t add credit for yourself.' : 'Hand entry is off for Service now.') + '<div style="height:16px"></div>' + body;
    var toastTxt = cap ? 'Added 3h for Ethan Nguyen. Only 1h counts, because of the 5h cap.' : 'Added 2h for Jordan Lee.';
    var save = function (size) { return U.btn('Add credit', { v: 'primary', size: size, act: 'rst:' + route + ':overlay:|' + toastTxt }); };
    var cancel = function (size) { return U.btn('Cancel', { size: size, act: 'rs:' + route + ':overlay:' }); };
    var foot = !isD(ctx) ? save('lg') + cancel('lg') : cancel('md') + save('md');
    return SCR.modal(ctx, { title: 'Add credit', body: body, foot: foot, stack: true, cls: 'wide' });
  }
  function chosenJordan(id) { var m = D.member(id || 'jl'); return '<div class="field"><div class="f-label">Member</div><div class="inp pick-one">' + U.av(m, 24) + '<span class="v"><span class="vt">' + esc(U.name(m)) + '</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear ' + U.name(m), size: 'md', cls: 'clear' }) + '</div></div>'; }
  function overrideModal(ctx, st, route, fresh) {
    // Opened from a member who isn't adjusted yet (req-member with noOverride): the amounts start empty and there's nothing to remove.
    // st.filled: Adjust a member with Jordan, 8h and the reason already entered
    var none = route === 'req-member' && !!st.noOverride, blank = !st.filled && (fresh || none);
    var nobody = fresh && !st.filled; // Adjust a member, before anyone is chosen: only the Member field works
    var chosenM = chosenJordan();
    var body = (fresh ? (st.filled ? chosenM : U.field({ label: 'Member', input: U.input({ icon: 'search', ph: 'Search members' }) })) : '') +
      (nobody ? '<div class="ad-dis" aria-disabled="true" style="margin-top:16px">' : '<p class="t-small muted" style="margin-bottom:16px">' + (none || fresh ? 'Required now' : 'Without the adjustment') + ': 15h, from Active.</p>') +
      U.field({ label: 'Required this term', input: amountFields(ctx, blank ? '' : '8h', { aria: 'Required this term', ph: nobody ? ' ' : '15h' }) }) +
      U.field({ label: 'Reason', hint: 'Officers who set requirements see this. ' + (nobody ? 'The member' : 'Jordan') + ' doesn’t.', input: '<div class="ta">' + (blank ? '' : 'Studying abroad until April.') + '</div>' }) + (nobody ? '</div>' : '');
    var save = function (size) { return U.btn('Save adjustment', { v: 'primary', size: size, disabled: nobody, act: 'rst:' + route + ':overlay:|Saved. Jordan Lee owes 8h.' }); };
    var cancel = function (size) { return U.btn('Cancel', { size: size, act: 'rs:' + route + ':overlay:' }); };
    var remove = function (size) { return none || fresh ? '' : U.btn('Remove adjustment', { v: 'danger-outline', size: size, act: 'rst:' + route + ':overlay:|Adjustment removed. Jordan Lee owes 15h again.' }); };
    // Tablet and desktop: Remove adjustment at the footer's left edge, Cancel and Save adjustment right-aligned.
    var t = ctx.size === 'tablet', sz = t ? 'lg' : 'md';
    var title = fresh ? 'Adjust a member' : 'Adjust Jordan Lee’s requirement';
    if (!isP(ctx)) return SCR.dialog(ctx, { title: title, body: body, foot: remove(sz) + '<span class="grow"></span>' + cancel(sz) + save(sz) });
    return SCR.modal(ctx, { title: title, body: body, foot: save('lg') + cancel('lg') + remove('lg'), stack: true });
  }
  function deleteCredit(ctx, route) {
    return confirmBox(ctx, { title: 'Delete this credit?', text: 'Jordan Lee’s Service progress drops by 2h. The audit log keeps a record of it.',
      affected: U.box({ body: creditRow(ctx, CREDIT[0], { route: route }).replace(/<div class="rq-menu">[\s\S]*?<\/div><\/div>$/, '<div class="rq-menu"></div></div>') }),
      go: function (size) { return U.btn('Delete credit', { v: 'danger', size: size, act: 'rst:' + route + ':overlay:|Deleted.' }); }, cancelAct: 'rs:' + route + ':overlay:' });
  }
  S.req = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'progress';
    // Summary column (DESIGN.md › Page patterns › Summary column) on Progress and Credit: where the chapter stands, and Download CSV.
    var sum = tab !== 'targets' && !st.empty; // nobody owes it: nothing to add up
    var s2 = {}; for (var k in st) s2[k] = st[k]; s2._sum = sum;
    var tabBody = tab === 'credit' ? creditTab(ctx, st) : tab === 'targets' ? targetsTab(ctx, st) : progressTab(ctx, st);
    var body = reqHeader(ctx, s2) + (sum ? SCR.summaryCols(ctx, tabBody, reqSummary(ctx, st), !!st.sumHidden) : tabBody);
    var overlay = '';
    if (st.overlay === 'add' || st.overlay === 'addcap') overlay = addCreditModal(ctx, st, 'req');
    if (st.overlay === 'delete') overlay = deleteCredit(ctx, 'req');
    if (st.overlay === 'override') overlay = overrideModal(ctx, st, 'req');
    if (st.overlay === 'addoverride') overlay = overrideModal(ctx, st, 'req', true);
    if (st.permission) body = head(ctx, 'Service') + U.box({ body: U.empty({ icon: 'lock', title: 'You don’t have permission to see this.', text: 'Ask an admin if you think you should.' }) });
    return { nav: 'requirements', back: 'Manage requirements', width: isD(ctx) ? 'wide' : '', body: body, overlay: overlay, toast: st.toast };
  };

  function reqSummary(ctx, st) {
    if (st.loading) return [U.box({ title: 'Spring 2027', body: U.skelRows(4) })];
    var pct = st.kind === 'pct', fresh = !!st.name;
    var row = function (k, v, c) { return '<div class="sum-row"><span class="k">' + k + '</span><span class="' + (c || '') + '">' + v + '</span></div>'; };
    var csv = '<div class="sum-pad">' + U.btn('Download CSV', { icon: 'download', size: isD(ctx) ? 'md' : 'lg', full: true, act: 'toast:Downloaded service-spring-2027.csv.' }) + '</div>';
    var rs = !pct && !fresh ? td('req.stats', null) : null, f = function (n) { return Number(n).toLocaleString('en-US'); };
    if (rs) return [U.box({ title: 'Spring 2027', body: row('Members', f(rs.members)) + row('Behind', f(rs.behind), 'danger-text strong') + row('On pace', f(rs.members - rs.behind - rs.met)) + row('Met', f(rs.met)) + row('Credit this week', rs.week) + csv })];
    // A percentage target before any counted meeting is done (st.pctStart): every member Behind with 12 planned, On pace with none.
    if (pct && st.pctStart) { var pl = st.pctStart === 'planned';
      return [U.box({ title: 'Spring 2027', body: row('Members', '84') + row('Behind', pl ? '84' : '0', pl ? 'danger-text strong' : '') + row('On pace', pl ? '0' : '84') + row('Met', '0') + row('Events so far', pl ? '0 of 12' : 'None yet') + csv })]; }
    var jl0 = st.adjusted && st.adjusted.indexOf('jl') < 0; // Jordan isn't adjusted, so one more is behind
    return [U.box({ title: 'Spring 2027', body: row('Members', '84') + row('Behind', fresh ? '84' : pct ? '84, 1 can’t meet' : jl0 ? '7' : '6', 'danger-text strong') + row('On pace', fresh || pct ? '0' : st.zero ? '69' : jl0 ? '74' : '75') + row('Met', fresh || pct ? '0' : st.zero ? '9' : '3') +
      (pct ? row('Events so far', '4 of 12') : row('Credit this week', fresh ? '0h' : '38h 30m')) + csv })];
  }

  /* ================= One member on one requirement ================= */
  S.reqMember = function (ctx, st) {
    st = st || {};
    var m = D.member('jl'), ov = !st.noOverride;
    var prog = ov ? { name: 'Service', status: 'pace', pct: 56, all: '61h', done: '4h 30m of 8h', need: '3h 30m needed by now', aria: '56%, on pace', signed: 37, waitTxt: '3h' } : { name: 'Service', status: 'behind', pct: 30, all: '61h', done: '4h 30m of 15h', need: 'Needs 2h 4m to be on pace', aria: '30%, behind', signed: 20, waitTxt: '3h' };
    if (st.zero) { m = D.member('dn'); ov = false; prog = merged(D.progressZero.credit, { year: '7h', done: '7h done' }); }
    // Add credit adds to the page's list, so it's on the title line, as on the requirement's own page; phones: under the header, full width.
    var add = U.btn('Add credit', { v: isP(ctx) ? null : 'primary', size: 'lg', icon: 'plus', full: isP(ctx), act: 'rs:req-member:overlay:add' });
    var title = head(ctx, U.name(m), '<a href="#" data-go="req">Service</a> · Spring 2027', isP(ctx) ? '' : add);
    var progBox = U.box({ title: 'Progress', body: U.progRow(prog) });
    var credits = st.zero ? [{ amt: '4h', part: 'Community', from: 'Park cleanup at Balboa', date: 'Mar 6' }, { amt: '3h', part: 'Community', from: 'Food bank sorting shift', date: 'Feb 27' }] : [{ amt: '2h 30m', part: 'Community', from: 'Park cleanup at Balboa', date: 'Mar 6' }, CREDIT[0]];
    var creditBox = U.box({ title: 'Credit', counter: credits.length, body: credits.map(function (c) { return creditRow(ctx, c, { noWho: true, route: 'req-member' }); }).join('') }) + '<p class="t-small muted" style="margin-top:8px">Up to 5h of hand credit counts.' + (st.zero ? '' : ' Jordan has 2h of it.') + '</p>';
    var facts = U.box({ body: ov ? U.fact('target', 'Adjusted to <b class="tnum">8h</b>', 'Set by Priya Raman · Mar 2', { second2: 'Studying abroad until April.' }) : st.zero ? U.fact('target', 'Required <b class="tnum">0h</b>', 'Set for Half active') : U.fact('target', 'Required <b class="tnum">15h</b>', 'From Active') });
    // Phones: a default button at its natural width under the facts. Tablet and desktop: an invisible full-width button in the right column.
    var setOv = U.btn(ov ? 'Change adjustment' : 'Adjust for this member', { v: isP(ctx) ? 'default' : 'invisible', icon: 'pencil', size: bsz(ctx), act: 'rs:req-member:overlay:override', full: !isP(ctx), cls: isP(ctx) ? '' : 'side-act' });
    var overlay = st.overlay === 'add' || st.overlay === 'addcap' ? addCreditModal(ctx, st, 'req-member', true) : st.overlay === 'override' ? overrideModal(ctx, st, 'req-member') : st.overlay === 'delete' ? deleteCredit(ctx, 'req-member') : '';
    if (!isP(ctx)) return { nav: 'requirements', back: 'Service', body: title + '<div class="detail"><div class="stack">' + progBox + '<div>' + creditBox + '</div></div><div class="side">' + facts + setOv + '</div></div>', overlay: overlay, toast: st.toast };
    return { nav: 'requirements', back: 'Service', body: title + '<div class="stack">' + add + facts + setOv + progBox + '<div>' + creditBox + '</div></div>', overlay: overlay, toast: st.toast };
  };
  if (!window.ICONS['target']) window.ICONS['target'] = '<circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" />';

  /* ================= Percentage targets and the so-far view ================= */
  var PCT_ROWS = {
    whole: [
      { name: 'Chapter meetings', status: 'pace', pct: 78, done: '7 of 12 attended', need: 'Needs 2 of the 5 left', aria: '78%, on pace, needs 2 of the 5 left' },
      { name: 'Chapter meetings', status: 'behind', pct: 22, done: '2 of 12 attended', need: 'Needs 7 of the 8 left', aria: '22%, behind, needs 7 of the 8 left' },
      { name: 'Chapter meetings', status: 'cant', pct: 0, done: '0 of 12 attended', need: 'Needs 9, only 8 left', aria: '0%, can’t meet this term' },
      { name: 'Chapter meetings', status: 'met', pct: 100, done: '9 of 12 attended', need: 'Done for this term', aria: '100%, met' },
      { name: 'Chapter meetings', status: 'behind', pct: 33, done: '3 of 11 attended', excused: '1 excused', need: 'Needs 6 of the 7 left', aria: '33%, behind, needs 6 of the 7 left' }
    ],
    sofar: [
      { name: 'Chapter meetings', status: 'pace', pct: 78, done: '7 of 7 so far (100%)', need: '75% required', aria: '78%, on pace, 7 of 7 so far' },
      { name: 'Chapter meetings', status: 'behind', pct: 22, done: '2 of 4 so far (50%)', need: '75% required', aria: '22%, behind, 2 of 4 so far' }
    ],
    // Before any counted event is done (the start of term): the empty track, never "0 of 0". The status follows the Behind rule
    // as on any other day: needing more than half of what's left is Behind, so a 75% target starts Behind and 50% or less On pace.
    empty: [
      { name: 'Chapter meetings', status: 'behind', pct: 0, done: '0 of 12 attended', need: 'Needs 9 of the 12 left', aria: '0%, behind, needs 9 of the 12 left', year: '0 of 12 attended', all: '48 of 70' },
      { name: 'Chapter meetings', status: 'behind', pct: 0, signed: 22, signedTxt: '2', more: '7 more to sign up for', done: '0 of 12 attended', need: 'Needs 9 of the 12 left', aria: '0%, behind, needs 9 of the 12 left', year: '0 of 12 attended', all: '48 of 70' },
      { name: 'Committee meetings', status: 'pace', pct: 0, done: '0 of 12 attended', need: 'Needs 6 of the 12 left', aria: '0%, on pace, needs 6 of the 12 left', year: '0 of 12 attended', all: '20 of 34' },
      { name: 'Chapter meetings', status: 'pace', pct: 0, done: 'No events yet', need: '75% required', aria: '0%, on pace, no events yet', year: 'no events', all: '48 of 70' },
      { name: 'Chapter meetings', status: 'behind', pct: 0, done: 'None so far', need: '75% required', aria: '0%, behind, none so far', year: 'no events', all: '48 of 70' },
      { name: 'Chapter meetings', status: 'met', pct: 100, done: 'No events this term', need: 'Done for this term', aria: '100%, met, no events this term', year: 'no events', all: '48 of 70' }
    ]
  };
  S.reqPct = function (ctx, st) {
    st = st || {};
    var view = st.view === 'sofar' || st.view === 'empty' ? st.view : 'whole';
    var labels = view === 'sofar' ? ['On pace', 'Behind'] : view === 'empty' ? ['A 75% target, 12 meetings planned, none done yet: Behind (needs more than half of what’s left)', 'The same on the member’s own rows, with 2 signed up', 'A 50% target, 12 planned, none done yet: On pace', 'No counted meetings this term yet: On pace', 'The “so far” view, 12 planned, none done yet', 'A term that ended with none: Met'] : ['On pace: needs half of what’s left or less', 'Behind: needs more than half of what’s left', 'Can’t meet it this term', 'Met', 'One meeting excused'];
    var rows = PCT_ROWS[view];
    var sub = { sofar: 'The chapter shows percentage requirements “so far”', empty: 'Before any counted event is done (the start of term)', whole: 'Percentage requirements over the whole term (the default)' }[view];
    var body = head(ctx, 'My progress', sub) +
      '<div class="stack">' + rows.map(function (p, i) { return '<div><p class="t-small muted" style="margin-bottom:8px">' + esc(labels[i]) + '</p>' + U.box({ body: U.progRow(p) }) + '</div>'; }).join('') + '</div>';
    return { nav: 'home', body: body, width: 'form' };
  };
  // Chapter settings › Requirements
  S.reqSettings = function (ctx, st) {
    st = st || {};
    var sofar = st.view === 'sofar';
    var form = '<div class="field"><div class="f-label">Percentage display</div><div class="radios">' + U.radio(!sofar, 'Including events to come', 'Attended 3 of 12, needs 6 of the 8 left.', 'rs:req-settings:view:whole') + U.radio(sofar, 'So far', '3 of 4 so far (75%).', 'rs:req-settings:view:sofar') + '</div></div>';
    // The "You're behind" email (Kingsley, 2026-12-17): days before the term ends; st.daysErr, st.soon (the term ends sooner than that).
    form += '<div style="height:24px"></div>' + U.field({ label: '“You’re behind” email', hint: 'Members behind on a requirement get one email this many days before the term ends.' +
      (st.soon ? '<div class="t-small muted" style="margin-top:4px">Spring 2027 ends in 9 days, so this term’s email goes out tomorrow.</div>' : ''),
      input: '<div style="width:136px">' + U.input({ value: st.daysErr ? '90' : '14', suffix: 'days', state: st.daysErr ? 'error' : '' }) + '</div>', err: st.daysErr ? 'Enter a number of days from 1 to 60.' : null });
    var green = function (size, cls) { return U.btn('Save changes', { v: 'primary', size: size, cls: cls, act: 'toast:Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'chapter' }); };
    var b = bar2(ctx, green, cancel);
    if (!isP(ctx)) {
      var sub = SCR.setSub(ctx, 'requirements');
      return { nav: 'chapter', body: '<h1 class="t-page set-h1">Settings</h1><div class="set-cols">' + sub + '<div class="set-main"><h2 class="t-section set-h2">Requirements</h2><div class="form">' + form + '</div>' + b.foot + '</div></div>', actionBar: b.actionBar, toast: st.toast };
    }
    return { nav: 'chapter', back: 'Settings', width: 'form', body: '<h1 class="t-page set-h1">Requirements</h1><div class="form">' + form + '</div>', actionBar: b.actionBar, toast: st.toast };
  };

  /* ================= The Tasks page ================= */
  S.tasks = function (ctx, st) {
    st = st || {};
    var tab = st.tab === 'managing' ? 'todo' : st.tab || 'todo'; // Managing moved to Manage requirements › Tasks (Kingsley, 2026-12-09)
    // A test data set's own task lists (js/testdata.js: tasks.todo, tasks.done, tasks.closed, tasks.managing), or Typical's.
    var TASKS = { todo: td('tasks.todo', TASKS0.todo), done: td('tasks.done', TASKS0.done), closed: td('tasks.closed', TASKS0.closed), managing: td('tasks.managing', TASKS0.managing) };
    var counts = { todo: TASKS.todo.length, done: TASKS.done.length, closed: TASKS.closed.length, managing: TASKS.managing.length };
    // Requirements (Kingsley, 2026-12-08): the member's requirements, every one with what counts toward it, then their tasks.
    var top = head(ctx, 'Requirements'); // no New task: members can't create tasks (Kingsley, 2026-12-09)
    var tabs = '<div class="tr-tabs">' + U.tabs([['todo', 'To do'], ['done', 'Done'], ['closed', 'Closed']].map(function (t) { return { t: t[1], n: st.loading || st.failed ? null : st.empty ? 0 : counts[t[0]], cur: tab === t[0], act: 'rs:tasks:tab:' + t[0] }; })) + '</div>';
    var empties = { todo: 'No tasks right now.', done: 'Nothing done yet this term.', closed: 'No closed tasks.' };
    var body;
    if (st.loading) body = U.box({ body: U.skelRows(3) });
    else if (st.failed) body = U.box({ body: '<div style="padding:12px 16px">' + U.flash('danger', 'Couldn’t load your tasks.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' }) + '</div>' });
    else if (st.empty || !TASKS[tab].length) body = U.box({ body: U.emptyRow(empties[tab]) });
    else body = U.box({ body: taskRows(TASKS[tab], { ticked: st.ticked || {} }) });
    // Details panel (tablet and desktop): a task's row opens the task in the panel.
    body = SCR.panelRows(ctx, body, 'task', 'tasks', st.panel);
    var list = (TASKS[tab] || []).filter(function (t) { return !t.go; }).map(function (t) { return t.id; });
    var tov = st.panel && ctx.size !== 'phone' ? SCR.pagePanel(ctx, 'task:' + st.panel, { title: ((TASKS[tab] || []).filter(function (t) { return t.id === st.panel; })[0] || {}).title || 'Task', list: list, key: st.panel, at: 'tasks' }) : '';
    var mine = (D.progressBy || {})[D.me] || D.progress;
    // st.zero: the member's account type is set to 0 for Leadership, so it's a Met row in its usual place (DESIGN.md › Progress row › A requirement set to 0)
    if (st.zero) mine = mine.map(function (p) { return p.name === 'Leadership' ? D.progressZero.none : p; });
    // st.enough: behind on Chapter meetings with every one still needed signed up for, so the words open Your sign-ups
    if (st.enough) mine = mine.map(function (p) { return p.name === 'Chapter meetings' ? merged(p, { signed: 78, signedTxt: '7', more: 'Signed up for enough', still: 0 }) : p; });
    var behind = mine.filter(function (p) { return p.status === 'behind' || p.status === 'cant'; }).length;
    var rows = SCR.sortProg(mine, st.psort).map(function (p) { var q = {}; for (var k in p) q[k] = p[k]; q.counts = COUNTS[p.name] || ''; return U.progRow(q); }).join('');
    // Owes nothing (DESIGN.md › Requirements): one muted row, and no summary or menu.
    var reqBox = U.box({ cls: 'tr-req', body: st.loading ? U.skelRows(3) : mine.length ? rows : U.emptyRow('You don’t owe any requirements this term.') });
    var cols = '<div class="tr-cols"><section class="tr-col" aria-labelledby="tr-r"><div class="tr-h"><h2 class="t-section" id="tr-r">Progress</h2>' + (mine.length && !st.loading ? '<div class="aside">' + SCR.progAside(ctx, st, mine.filter(function (p) { return p.status !== 'count'; }).length - behind, behind, 'tasks', true) + '</div>' : '') + '</div>' + reqBox + '</section>' +
      '<section class="tr-col" aria-labelledby="tr-t"><div class="tr-h"><h2 class="t-section" id="tr-t">Tasks</h2></div>' + tabs + body + '</section></div>';
    return { nav: 'tasks', body: top + cols, toast: st.toast, overlay: tov || undefined };
  };
  // What counts toward each requirement, under its progress row on Requirements.
  var COUNTS = {
    'Service': 'Counts: events that give Service credit, and up to 5h an officer adds for service outside the chapter.',
    'Fellowship': 'Counts: events that give Fellowship credit.',
    'Leadership': 'Counts: events that give Leadership credit, and up to 1 an officer adds.',
    'Chapter meetings': 'Counts: chapter meetings you attend. Excused meetings are left out.'
  };

  /* ================= A task ================= */
  S.task = function (ctx, st) {
    st = st || {};
    // The dues task's row (t-dues) opens it as the task HQ ticks off (DESIGN.md › The dues task).
    var kind = st.kind || (st.id === 't-dues' ? 'auto' : 'tick'), done = !!st.done, closed = kind === 'closed', officer = !!st.officer;
    var title = kind === 'auto' ? 'Pay Spring 2027 dues' : closed ? 'Fall service reflection' : 'Read the chapter bylaws';
    var lbl = closed ? U.lbl('done', 'Closed') : done ? U.lbl('done', 'Done') : kind === 'auto' ? U.lbl('attention', 'Due soon') : '';
    var sub = kind === 'auto' ? 'Due Fri, Mar 19' : closed ? 'Was due Fri, Dec 11 · From Priya Raman, VP Service' : 'Due Fri, Apr 2 · From Diego Flores, President';
    var top = head(ctx, title, sub) + (lbl ? '<div class="labels" style="margin:-8px 0 16px">' + lbl + '</div>' : '');
    var instr = kind === 'auto' ? '' // no instructions: the flash says how it's done
      : closed ? '<p class="measure">Write a paragraph about the service project that meant the most to you this term.</p>'
      : '<p class="measure">Read the chapter bylaws before the retreat. They’re in <a href="#" data-go="files">Shared files</a>, under Chapter documents. Bring one question to the retreat.</p>';
    var note = '';
    if (kind === 'auto') note = '<div>' + U.flash('info', done ? 'Your dues are paid, so the app ticked this off.' : 'This ticks itself off once your dues are paid in full.', '<a href="#" data-go="owe">What I owe</a>') + '</div>';
    if (done && kind !== 'auto') note = '<p class="t-small muted" style="margin-top:16px">You marked it done on Wed, Mar 10.</p>';
    if (closed) note = '<p class="t-small muted" style="margin-top:16px">This task closed on Fri, Dec 18, so it can’t be changed.</p>';
    var green = null;
    if (kind === 'tick' && !done) green = function (size, cls) { return U.btn('Mark as done', { v: 'primary', size: size, cls: cls, full: isD(ctx), icon: 'check', act: 'rst:task:done:true|Marked done.' }); };
    if (kind === 'tick' && done) green = function (size, cls) { return U.btn('Mark as not done', { size: size, cls: cls, full: isD(ctx), act: 'rs:task:done:false' }); };
    // The dues task follows the term's dues: Completion alone, and in Edit task's place a line saying so (DESIGN.md › A task).
    var auto = kind === 'auto';
    var offBtns = function (v, full) { return officer ? U.btn('Completion', { v: v, icon: 'users', size: bsz(ctx), go: auto ? 'task-members-dues' : 'task-members', full: full }) + (auto ? '' : U.btn('Edit task', { v: v, icon: 'pencil', size: bsz(ctx), go: 'task-edit', full: full })) : ''; };
    var offLine = officer && auto ? '<p class="t-small muted" style="margin-top:8px">The app keeps this task in step with Spring 2027 dues.<br><a href="#" data-go="money">Dues and fees</a></p>' : '';
    if (isD(ctx)) {
      var side = (green ? green('lg') : '') + offBtns('invisible', true) + offLine;
      return { nav: 'tasks', back: 'Requirements', body: side ? '<div class="detail"><div>' + top + instr + note + '</div><div class="side">' + side + '</div></div>' : '<div>' + top + instr + note + '</div>', toast: st.toast }; // one page width: no 720px column
    }
    // Tablet: an officer's Completion and Edit task go in the right column; the green action stays in the sticky action bar.
    if (ctx.size === 'tablet' && officer) return { nav: 'tasks', back: 'Requirements', body: '<div class="detail"><div>' + top + instr + note + '</div><div class="side"><div class="side-btns">' + offBtns('invisible', true) + '</div>' + offLine + '</div></div>', actionBar: green ? green('bar', 'grow') : null, toast: st.toast };
    return { nav: 'tasks', back: 'Requirements', body: top + (officer ? '<div class="rq-acts" style="margin-bottom:16px">' + offBtns('default') + '</div>' + (offLine ? '<div style="margin:-8px 0 16px">' + offLine + '</div>' : '') : '') + instr + note, actionBar: green ? green('bar', 'grow') : null, toast: st.toast };
  };

  /* ================= The task form (with "A form" from Forms for tasks) ================= */
  S.taskNew = function (ctx, st) {
    st = st || {};
    var how = st.how || 'tick', edit = !!st.edit, R = edit ? 'task-edit' : 'task-new', errs = !!st.errors;
    var flash = errs ? U.flash('danger', 'Fix 3 problems before saving.', '<a href="#">Give the task a title.</a><br><a href="#">Choose a due date.</a><br><a href="#">Choose who it’s for.</a>') + '<div class="set-gap"></div>' : '';
    var chosen = errs ? '' : st.overlay === 'audience' ? '<div class="box chosen-box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'users' }), name: 'Actives', meta: 'Account type · ' + U.atMembers(U.atCount('act')) }) + ['ns', 'do'].map(function (id) { return U.chosen({ lead: U.av(D.member(id), isD(ctx) ? 24 : 32), name: U.name(D.member(id)), meta: 'Member' }); }).join('') + '</div><p class="t-small muted" style="margin-top:8px">Covers 65 members</p>' : '<div class="box chosen-box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'users' }), name: 'Actives', meta: 'Account type · ' + U.atMembers(U.atCount('act')), meta2: 'Included with PNMs' }) + U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'users' }), name: 'PNMs', meta: 'Account type · ' + U.atMembers(U.atCount('pnm')), meta2: 'Includes ' + U.atNames(U.atInclude('pnm'), 3) }) + '</div><p class="t-small muted" style="margin-top:8px">Covers 84 members</p>';
    var form = U.field({ label: 'Title', inp: { value: errs ? '' : 'Read the chapter bylaws', state: errs ? 'error' : '' }, err: errs ? 'Give the task a title.' : null }) +
      U.field({ label: 'Instructions', opt: true, input: '<div class="ta">' + (errs ? '' : 'Read the chapter bylaws before the retreat. They’re in Shared files, under Chapter documents. Bring one question to the retreat.') + '</div>' }) +
      U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true, style: isP(ctx) ? '' : 'width:200px' } }) +
      U.field({ label: 'Due date', input: U.input({ value: errs ? '' : 'Fri, Apr 2, 2027', ph: 'mm/dd/yyyy', state: errs ? 'error' : '', style: isP(ctx) ? '' : 'width:200px' }) + (errs ? '' : '<p class="t-small muted" style="margin-top:8px">It closes Fri, May 14, at the end of Spring 2027.</p>'), err: errs ? 'Choose a due date.' : null }) +
      '<div class="field"><div class="f-label">Audience</div><div class="f-hint">People who join a group or position later get the task too.</div>' + U.input({ icon: 'search', ph: 'Search account types, groups, positions and members', state: errs ? 'error' : '' }) + (errs ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose who it’s for.</span></div>' : '') + chosen + '</div>' +
      U.descSelect({ label: 'Completion method', options: [['tick', 'They tick it off', 'Each member marks it done.'], ['form', 'A form', 'Members fill in a form you build next, and someone approves it.']], cur: how, open: !!st.howOpen, act: 'rs:' + R + ':howOpen:' + !st.howOpen, pick: 'rsm:' + R + ':howOpen=false|how=', w: isP(ctx) ? 0 : 320 }) +
      (how === 'form' ? '<div class="field"><div class="f-label">Approver</div><div class="f-hint">They’re notified of each submission.</div><div class="inp pick-one">' + U.av(D.member('ak'), 24) + '<span class="v"><span class="vt">Alex Kim</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear Alex Kim', size: 'md', cls: 'clear' }) + '</div></div>' : '') +
      '';
    var delT = edit ? '<div class="form-section"><h2 class="t-section">Delete task</h2>' + U.btn('Delete task…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:' + R + ':overlay:delete' }) + '</div>' : ''; // last, under the buttons on desktop
    var label = edit ? 'Save changes' : how === 'form' ? 'Next: build the form' : 'Create task';
    var green = function (size, cls) { return U.btn(label, { v: 'primary', size: size, cls: cls, act: edit ? 'rs:' + R + ':overlay:' + (how === 'form' ? 'toform' : 'audience') : how === 'form' ? 'go:form-editor' : 'rst:requirements:tab:tasks|Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'requirements' }); };
    var b = bar2(ctx, green, cancel);
    var overlay = '';
    if (st.overlay === 'audience') overlay = confirmBox(ctx, { title: 'Save who it’s for?', text: '2 members get this task and 21 lose it.',
      affected: U.box({ body: '<div class="row"><div class="row-main"><div class="row-title">Get it</div><div class="row-meta">Daniel Ortiz, Nina Shah</div></div></div><div class="row"><div class="row-main"><div class="row-title">Lose it</div><div class="row-meta">PNMs: 18 members, Associates: 3 members</div></div></div>' }),
      go: function (size) { return U.btn('Save changes', { v: 'primary', size: size, act: 'rst:' + R + ':overlay:|Saved.' }); }, cancelAct: 'rs:' + R + ':overlay:' });
    if (st.overlay === 'toform') overlay = confirmBox(ctx, { title: 'Make this task a form?', text: '26 members have ticked it off. Their ticks are removed, and they fill in the form instead. Changing it back later doesn’t bring the ticks back.',
      go: function (size) { return U.btn('Make it a form', { v: 'danger', size: size, act: 'go:form-editor' }); }, cancelAct: 'rs:' + R + ':overlay:' });
    if (st.overlay === 'delete') overlay = confirmBox(ctx, { title: 'Delete Read the chapter bylaws?', text: 'It leaves the task lists of 84 members, and the record of who did it goes too.',
      go: function (size) { return U.btn('Delete task', { v: 'danger', size: size, act: 'rst:requirements:tab:tasks|Deleted.' }); }, cancelAct: 'rs:' + R + ':overlay:' });
    return { nav: 'requirements', back: 'Manage requirements', width: 'form', body: head(ctx, edit ? 'Edit Read the chapter bylaws' : 'New task') + flash + '<div class="form">' + form + b.foot + delT + '</div>', actionBar: b.actionBar, overlay: overlay, toast: st.toast };
  };
  S.taskEdit = function (ctx, st) { st = st || {}; var s = {}; for (var k in st) s[k] = st[k]; s.edit = true; return S.taskNew(ctx, s); };

  /* ================= Completion: the officers' task table ================= */
  var TM = [['nw', 'overdue', null], ['kt', 'sentback', null], ['en', 'overdue', null], ['ak', 'waiting', null], ['rc', 'waiting', null], ['lp', 'done', 'Mar 4'], ['jl', 'done', 'Mar 5'], ['mc', 'done', 'Mar 5'], ['pr', 'done', 'Mar 6'], ['hp', 'done', 'Mar 8']];
  var TM_LBL = { done: ['done', 'Done'], waiting: ['attention', 'Waiting for approval'], sentback: ['danger', 'Sent back'], overdue: ['danger', 'Overdue'], notdue: ['', 'Not yet due'] };
  S.taskMembers = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'all', d = isD(ctx);
    var tabSlug = { all: 'all', done: 'done', waiting: 'waiting-for-approval', overdue: 'overdue', notdue: 'not-yet-due' }[tab];
    var file = 'sign-the-risk-waiver-' + tabSlug + '-2027-03-15.csv';
    var dl = function (full) { return U.btn('Download CSV', { icon: 'download', size: 'lg', act: 'toast:Downloaded ' + file + '.', full: full }); };
    var edit = function (full) { return U.btn('Edit task', { icon: 'pencil', size: 'lg', go: 'task-edit', full: full }); };
    var tm = td('taskMembers', null), tc = tm ? tm.counts : null, f = function (n) { return Number(n).toLocaleString('en-US'); }; // a test data set's own (js/testdata.js)
    var top = head(ctx, 'Sign the risk waiver', tm ? 'Was due Fri, Mar 12 · For Actives, PNMs · ' + f(tc.all) + ' members' : 'Was due Fri, Mar 12 · For Actives, PNMs · 84 members', !isP(ctx) ? '<div class="btn-row">' + dl() + edit() + '</div>' : '') + (!isP(ctx) ? '' : '<div class="rq-acts">' + dl() + edit() + '</div>') +
      '<div class="bleed">' + U.tabs((tc ? [['all', 'All', f(tc.all)], ['overdue', 'Overdue', f(tc.overdue)], ['waiting', 'Waiting for approval', f(tc.waiting)], ['done', 'Done', f(tc.done)]] : [['all', 'All', 84], ['overdue', 'Overdue', 3], ['waiting', 'Waiting for approval', st.none ? 0 : 2], ['done', 'Done', st.none ? 81 : 79]]).map(function (t) { return { t: t[1], n: t[2], cur: tab === t[0], act: 'rs:task-members:tab:' + t[0] }; })) + '</div>' +
      '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search members' }) + '</div>';
    var rows = st.none ? [] : (tm ? tm.rows : TM).filter(function (r) { return tab === 'all' || r[1] === tab || (tab === 'overdue' && r[1] === 'sentback'); });
    var head2 = '<th class="sticky-col">Member</th><th>Status</th><th>Done on</th><th>Member status</th>';
    if (st.loading) return { nav: 'requirements', back: 'Manage requirements', body: top + U.box({ body: tableBox({ head: head2, rows: '' }) + U.skelRows(5) }) };
    var empties = { overdue: 'No one is overdue.', done: 'No one has done it yet.', waiting: 'Nothing is waiting for approval.' };
    var box;
    if (!rows.length) box = U.box({ body: U.emptyRow(empties[tab] || 'No one is overdue.') });
    else box = U.box({ body: tableBox({ head: head2, rows: rows.map(function (r) { var m = D.member(r[0]), l = TM_LBL[r[1]]; return '<tr class="link" data-go="submission"><td class="sticky-col nw">' + who(m) + '</td><td>' + U.lbl(l[0], l[1]) + '</td><td class="nw tnum">' + (r[2] || dash()) + '</td><td class="nw">' + m.type + '</td></tr>'; }).join(''), fade: isP(ctx) }) });
    return { nav: 'requirements', back: 'Manage requirements', body: top + box, toast: st.toast }; // every member on one page (How a list loads more, rule A)
  };
  // The dues task's Completion (DESIGN.md › The dues task): reached from its row on Manage requirements › Tasks or its task
  // page. It follows the term's dues, so there's no Edit task; nothing is approved, so no Waiting for approval; rows open nothing.
  var TMD = [['nw', 'notdue', null], ['lp', 'notdue', null], ['pr', 'notdue', null], ['jl', 'notdue', null], ['ak', 'notdue', null], ['mb', 'notdue', null], ['ed', 'notdue', null], ['am', 'done', 'Feb 2'], ['df', 'done', 'Feb 10'], ['mc', 'done', 'Feb 12'], ['gl', 'done', 'Mar 1'], ['hp', 'done', 'Mar 8']];
  S.taskMembersDues = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'all', d = isD(ctx);
    var file = 'pay-spring-2027-dues-' + { all: 'all', notdue: 'not-yet-due', done: 'done' }[tab] + '-2027-03-15.csv';
    var dl = function () { return U.btn('Download CSV', { icon: 'download', size: 'lg', act: 'toast:Downloaded ' + file + '.' }); };
    var top = head(ctx, 'Pay Spring 2027 dues', 'Due Fri, Mar 19 · For Actives, PNMs · 84 members', !isP(ctx) ? '<div class="btn-row">' + dl() + '</div>' : '') + (isP(ctx) ? '<div class="rq-acts">' + dl() + '</div>' : '') +
      '<div class="bleed">' + U.tabs([['all', 'All', 84], ['notdue', 'Not yet due', 7], ['done', 'Done', 77]].map(function (t) { return { t: t[1], n: t[2], cur: tab === t[0], act: 'rs:task-members-dues:tab:' + t[0] }; })) + '</div>' +
      '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search members' }) + '</div>';
    var rows = TMD.filter(function (r) { return tab === 'all' || r[1] === tab; });
    var head2 = '<th class="sticky-col">Member</th><th>Status</th><th>Done on</th><th>Member status</th>';
    var box = U.box({ body: tableBox({ head: head2, rows: rows.map(function (r) { var m = D.member(r[0]), l = TM_LBL[r[1]]; return '<tr><td class="sticky-col nw">' + who(m) + '</td><td>' + U.lbl(l[0], l[1]) + '</td><td class="nw tnum">' + (r[2] || dash()) + '</td><td class="nw">' + m.type + '</td></tr>'; }).join(''), fade: isP(ctx) }) });
    return { nav: 'requirements', back: 'Manage requirements', body: top + box, toast: st.toast };
  };

  /* ================= Leaderboards ================= */
  // Everyone who earns credit is listed (decided 2026-12-04), 50 at a time to start (feedback 2026-12-06: 8 at a time was far too few).
  var LB_REQS = ['Service', 'Fellowship', 'Leadership', 'Chapter meetings', 'Interviews'];
  var termN = function (cls) { var p = String(cls).split(' '); return (+p[1]) * 2 + (p[0] === 'Fall' ? 1 : 0); };
  function lbAll() { return D.members.concat(D.others || [], window.TD && window.TD.active() !== 'typical' ? [] : D.rosterMore || []).filter(function (m) { return m.type !== 'Alum'; }); }
  function lbClasses() { var seen = {}; lbAll().forEach(function (m) { seen[m.cls] = 1; }); return Object.keys(seen).sort(function (a, b) { return termN(b) - termN(a); }); }
  function lbBoard(req) {
    var hours = td('lb.hours', ['Service']).indexOf(req) >= 0, known = {}, seed = req.length * 7919; // a test data set names its hours requirements
    // Everyone's figure is their standing (data.js), as Reports and their profile show it; a test data set's own members get a placeholder from a fixed seed.
    var at = { Service: 0, Fellowship: 1, Leadership: 2, 'Chapter meetings': 3, Interviews: 4 }[req];
    if (at != null) Object.keys(D.standing || {}).forEach(function (id) { known[id] = D.standing[id][at] * (hours ? 60 : 1); });
    var rnd = function () { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    var rows = lbAll().map(function (m) {
      var v = known[m.id];
      if (v == null) { var r = rnd(); v = r < 0.2 ? 0 : hours ? Math.round(r * 36) * 15 : Math.floor(r * (req === 'Fellowship' ? 5 : 4)); }
      return { m: m, v: v };
    });
    rows.sort(function (a, b) { return b.v - a.v || (a.m.first + ' ' + a.m.last).localeCompare(b.m.first + ' ' + b.m.last); });
    return rows;
  }
  function lbMin(t) { var h = /(\d+)h/.exec(t), mi = /(\d+)m/.exec(t); return (h ? +h[1] * 60 : 0) + (mi ? +mi[1] : 0); }
  function lbFig(v, hours) { if (!hours) return String(v); var h = Math.floor(v / 60), m = v % 60; return h && m ? h + 'h ' + m + 'm' : m ? m + 'm' : h + 'h'; }
  // Ties share a rank and the next rank skips: 1, 2, 2, 4.
  function lbRank(rows) { var last = null, rank = 0; return rows.map(function (r, i) { if (r.v !== last) { rank = i + 1; last = r.v; } return { m: r.m, v: r.v, rank: rank }; }); }
  var LB_PER = [25, 50, 100];
  // A sortable header (Components › Table › Sortable headers; Kingsley, 2026-12-08: the leaderboard sorts by its headers):
  // arrow-up-down until sorted, then arrow-up or arrow-down; pressing the sorted header again reverses it.
  // def: [the key the table starts sorted on, its direction]; first: the direction a first press sorts in.
  function lbTh(label, key, st, def, first, right) {
    var on = (st.sort || def[0]) === key, dir = on ? (st.sort ? st.dir || first : def[1]) : null;
    var next = on ? (dir === 'asc' ? 'desc' : 'asc') : first;
    return '<th' + (right ? ' class="r"' : '') + ' aria-sort="' + (on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none') + '"><button class="sort' + (on ? ' on' : '') + '" type="button" data-act="rsm:leaderboards:sort=' + key + '|dir=' + next + '|page=1|more=">' +
      esc(label) + ' ' + I(on ? (dir === 'asc' ? 'arrow-up' : 'arrow-down') : 'arrow-up-down', 16) + '</button></th>';
  }
  function lbSortBy(st, def) { var k = st.sort || def[0]; return { k: k, s: (st.sort ? st.dir || 'desc' : def[1]) === 'asc' ? 1 : -1 }; }
  // Group by PNM class (Kingsley, 2026-12-08: an option in the Filter panel, in place of the Who select's "Compare PNM classes"):
  // one row per PNM class, its members' combined credit and their average, ranked by the average so big and small classes compare
  // fairly. A row shows that class's own list. Tablet and desktop: a table with Rank, PNM class, Members, Average, Total.
  function lbCompare(ctx, req, hours, st, box) {
    var by = {}, board = lbBoard(req), classes = lbClasses();
    board.forEach(function (r) { var c = by[r.m.cls] = by[r.m.cls] || { n: 0, sum: 0 }; c.n++; c.sum += r.v; });
    var list = classes.map(function (c, i) { var x = by[c]; return { cls: c, n: x.n, sum: x.sum, v: x.sum / x.n, idx: i + 1 }; });
    list.sort(function (a, b) { return b.v - a.v || termN(b.cls) - termN(a.cls); });
    var avg = function (v) { return hours ? lbFig(Math.round(v / 5) * 5, true) : (Math.round(v * 10) / 10).toFixed(1); };
    var tot = function (v) { return hours ? lbFig(v, true) : String(v); };
    var pick = function (c) { return 'rsm:leaderboards:overlay=|page=1|more=|group=|sort=|dir=|cls=' + c.cls; };
    var ranked = list.map(function (c, i) { c.rank = i && avg(c.v) === avg(list[i - 1].v) ? list[i - 1].rank : i + 1; return c; }); // ranked on the average as it's shown, so two that read the same share a rank
    var DEF = ['avg', 'desc'], so = lbSortBy(st, DEF);
    var val = { cls: function (c) { return termN(c.cls); }, n: function (c) { return c.n; }, avg: function (c) { return c.v; }, total: function (c) { return c.sum; } }[so.k] || function (c) { return c.v; };
    var sorted = ranked.slice().sort(function (a, b) { return so.s * (val(a) - val(b)) || a.rank - b.rank; });
    if (!isP(ctx)) {
      var tr = sorted.map(function (c) { return '<tr class="link" data-act="' + pick(c) + '"><td class="r rq-rank">' + c.rank + '</td><td><a href="#" class="strong" data-act="' + pick(c) + '">' + esc(c.cls) + ' PNM class</a></td><td class="r tnum">' + c.n + '</td><td class="r tnum">' + avg(c.v) + '</td><td class="r tnum strong">' + tot(c.sum) + '</td></tr>'; }).join('');
      return box(list.length + (list.length === 1 ? ' PNM class' : ' PNM classes'), tableBox({ head: '<th class="r" style="width:64px">Rank</th>' + lbTh('PNM class', 'cls', st, DEF, 'desc') + lbTh('Members', 'n', st, DEF, 'desc', true) + lbTh('Average', 'avg', st, DEF, 'desc', true) + lbTh('Total', 'total', st, DEF, 'desc', true), rows: tr }));
    }
    return box(list.length + (list.length === 1 ? ' PNM class' : ' PNM classes'), ranked.map(function (c) {
      return '<a href="#" class="row row-link rq-lb" data-act="' + pick(c) + '"><span class="rq-rank tnum">' + c.rank + '</span><div class="row-main"><div class="row-title">' + esc(c.cls) + ' PNM class</div><div class="row-meta">' + c.n + (c.n === 1 ? ' member' : ' members') + ' · ' + tot(c.sum) + ' in total</div></div><span class="tnum strong">' + avg(c.v) + '</span>' + I('chevron-right', 16, 'chev') + '</a>';
    }).join(''));
  }
  // The Filter panel (Components › Filter panel): "PNM class", a combobox with search (the list grows every term; Kingsley,
  // 2026-12-08: which control to use), and "Group by PNM class", a checkbox. Tablet and desktop: a 360px popover under the Filter
  // button, applying as it changes, "Clear all" a link at its bottom. Phones: a sheet with "Clear all" and "Show 18 members".
  // A task's board (Kingsley, 2026-12-09: tasks are never tabs; a task is chosen in Filter). Everyone the task is for, ranked by when
  // they did it, earliest first; those who haven't share the last rank. [title, due line, who it's for, how many of the 84 haven't, and who of them]
  var LB_TASKS = [['Sign up for a spring interview slot', 'Was due Fri, Mar 12', 'all', 13, ['ak']], ['Sign the risk waiver', 'Was due Fri, Mar 12', 'all', 5, ['nw', 'kt', 'en', 'ak', 'rc']], ['Read the chapter bylaws', 'Due Fri, Apr 2', 'all', 58, ['ak']]];
  function lbDay(v) { var day = 15 + v; return day <= 28 ? 'Feb ' + day : day <= 59 ? 'Mar ' + (day - 28) : 'Apr ' + (day - 59); } // v: days after Feb 15
  function lbTaskBoard(t) {
    var seed = t[0].length * 104729, rnd = function () { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    var rows = lbAll().filter(function (m) { return t[2] === 'all' || m.type === 'Potential New Member'; }).map(function (m) { var r = rnd(); return { m: m, r: t[4].indexOf(m.id) >= 0 ? -1 : r, v: 1 + Math.floor(r * 27) }; }); // Feb 16 to Mar 14
    // As many not done as the task's own page counts (a test data set: about a fifth), the named ones first. The waiver's dates are its page's.
    var none = window.TD && TD.active() !== 'typical' ? Math.round(rows.length * 0.22) : t[3];
    rows.slice().sort(function (a, b) { return a.r - b.r; }).slice(0, none).forEach(function (x) { x.v = null; });
    if (t[0] === 'Sign the risk waiver') TM.forEach(function (d) { rows.forEach(function (x) { if (x.m.id === d[0] && x.v != null) x.v = d[2] ? +d[2].slice(4) + 13 : null; }); });
    rows.sort(function (a, b) { return (a.v == null) - (b.v == null) || (a.v || 0) - (b.v || 0) || (a.m.first + ' ' + a.m.last).localeCompare(b.m.first + ' ' + b.m.last); });
    var last = null, rank = 0;
    return rows.map(function (r, i) { var k = r.v == null ? 'none' : r.v; if (k !== last) { rank = i + 1; last = k; } return { m: r.m, v: r.v, rank: rank }; });
  }
  function lbFilterBody(ctx, st, cls, group, classes) {
    var listOpen = st.overlay === 'filter-cls', task = st.task || '', taskOpen = st.overlay === 'filter-task';
    // "Task", first: a combobox with search (tasks pile up through the term). Choosing one shows its board in place of the requirement's.
    var tClear = task ? U.btn('', { v: 'icon', icon: 'x', aria: 'Clear task', size: 'md', cls: 'clear', act: 'rsm:leaderboards:task=|sort=|dir=|overlay=filter|page=1|more=' }) : '';
    var tCombo = '<div class="inp rq-combo' + (taskOpen ? ' focus' : '') + '" role="combobox" aria-expanded="' + taskOpen + '" aria-controls="rq-task-list" aria-label="Task" data-act="rs:leaderboards:overlay:' + (taskOpen ? 'filter' : 'filter-task') + '" tabindex="0">' +
      I('search', 16) + '<span class="v">' + (task ? '<span class="vt">' + esc(task) + '</span>' : '<span class="ph-text">No task</span>') + '</span>' + tClear + I('chevron-down', 16) + '</div>';
    var tList = taskOpen ? '<div class="rq-combo-list" id="rq-task-list" role="listbox" aria-label="Task">' + [['No task', '', '']].concat(LB_TASKS).map(function (o) {
      var v = o[2] ? o[0] : '', on = v === task;
      return '<a href="#" class="menu-item sel-opt ds-opt" role="option" aria-selected="' + on + '" data-act="rsm:leaderboards:task=' + v + '|group=|sort=|dir=|overlay=filter|page=1|more="><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t"><span>' + esc(o[0]) + '</span>' + (o[1] ? '<span class="ds-d">' + esc(o[1]) + '</span>' : '') + '</span></a>';
    }).join('') + '</div>' : '';
    var taskField = U.field({ label: 'Task', input: tCombo + tList }) + '<div style="height:16px"></div>';
    var clear = cls ? U.btn('', { v: 'icon', icon: 'x', aria: 'Clear PNM class', size: 'md', cls: 'clear', act: 'rsm:leaderboards:cls=|overlay=filter|page=1|more=' }) : '';
    var combo = '<div class="inp rq-combo' + (listOpen ? ' focus' : '') + (group ? ' disabled' : '') + '" role="combobox" aria-expanded="' + listOpen + '" aria-controls="rq-cls-list" aria-label="PNM class"' + (group ? ' aria-disabled="true"' : ' data-act="rs:leaderboards:overlay:' + (listOpen ? 'filter' : 'filter-cls') + '"') + ' tabindex="0">' +
      I('search', 16) + '<span class="v">' + (cls ? '<span class="vt">' + esc(cls) + '</span>' : '<span class="ph-text">Any PNM class</span>') + '</span>' + clear + I('chevron-down', 16) + '</div>';
    var opts = [['Any PNM class', '']].concat(classes.map(function (c) { return [c, c]; }));
    var listH = listOpen ? '<div class="rq-combo-list" id="rq-cls-list" role="listbox" aria-label="PNM class">' + opts.map(function (o) {
      var on = o[1] === (cls || '');
      return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + on + '" data-act="rsm:leaderboards:cls=' + o[1] + '|overlay=filter|page=1|more="><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(o[0]) + '</span></a>';
    }).join('') + '</div>' : '';
    var grp = task ? '<label class="check-row is-disabled" aria-disabled="true"><span class="cb" role="checkbox" aria-checked="false" aria-disabled="true"></span><span><span>Group by PNM class</span><div class="row-meta">Grouping compares requirement credit, not tasks.</div></span></label>'
      : U.check(group, 'Group by PNM class', 'One row per class, ranked by its members’ average.', 'rsm:leaderboards:group=' + (group ? '' : 'true') + '|cls=|sort=|dir=|page=1|more=|overlay=filter');
    return taskField + U.field({ label: 'PNM class', input: combo + listH, hint: group ? 'Grouped by PNM class shows every class.' : null }) +
      '<div style="margin-top:8px">' + grp + '</div>';
  }
  // st.req ; st.cls (a PNM class shown on its own; 'pledge' = Spring 2027, kept for older frames) ; st.group (grouped by PNM class)
  // st.sort, st.dir (the sorted header) ; st.who (older frames: a class, or 'compare' = grouped)
  // st.task (a task's board, chosen in Filter; Kingsley, 2026-12-09)
  // st.overlay: filter (the Filter panel open) | filter-task (its Task list open) | filter-cls (its PNM class list open) | per (Rows per page open) ; st.per (25 | 50 | 100,
  // or ':n') ; st.page ; st.more (phones: 50 more) ; st.empty ; st.loading
  S.leaderboards = function (ctx, st) {
    st = st || {};
    var req = st.req || 'Service', d = isD(ctx), hours = td('lb.hours', ['Service']).indexOf(req) >= 0;
    // No requirements yet (test data: New chapter; 2026-12-08): no tabs and no Filter; the page holds the empty state, and officers
    // with permission get "Add a requirement" (the requirement form).
    if (st.noReqs || !td('lb.reqs', LB_REQS).length) return { nav: 'leaderboards', body: '<div class="ph c">' + SCR.termTitle(ctx, 'Leaderboards', { next: false }) + '</div>' + U.box({ body: U.empty({ icon: 'list-ordered', title: 'No leaderboards yet', text: 'A leaderboard shows for each requirement once officers add one.', btn: ctx.role !== 'member' ? U.btn('Add a requirement', { size: bsz(ctx), go: 'req-form' }) : '' }) }), toast: st.toast };
    var classes = lbClasses();
    var task = LB_TASKS.filter(function (t) { return t[0] === st.task; })[0] || null;
    var compare = !task && (!!st.group || st.who === 'compare');
    var who = compare ? '' : st.cls === 'pledge' ? 'Spring 2027' : (st.cls || (st.who && String(st.who).charAt(0) !== ':' ? st.who : '') || '');
    var rows = task ? lbTaskBoard(task) : lbBoard(req);
    if (who) rows = rows.filter(function (r) { return r.m.cls === who; });
    if (!task) rows = lbRank(rows);
    // Sorting (tablet and desktop): Credit, most first, to start, which is rank order. The rank always says where the member stands.
    // A task's board: Done on, earliest first.
    var DEF = task ? ['credit', 'asc'] : ['credit', 'desc'], so = lbSortBy(st, DEF);
    if (so.k === 'name') rows = rows.slice().sort(function (a, b) { return so.s * (a.m.first + ' ' + a.m.last).localeCompare(b.m.first + ' ' + b.m.last); });
    else if (so.k === 'cls') rows = rows.slice().sort(function (a, b) { return so.s * (termN(a.m.cls) - termN(b.m.cls)) || a.rank - b.rank; });
    else if (so.k === 'credit' && so.s === (task ? -1 : 1)) rows = rows.slice().reverse();
    var total = rows.length;
    var fOpen = st.overlay === 'filter' || st.overlay === 'filter-cls' || st.overlay === 'filter-task', nOn = (task ? 1 : 0) + (who ? 1 : 0) + (compare ? 1 : 0);
    var fBtn = '<button type="button" class="btn' + (isP(ctx) ? ' lg' : '') + '" aria-haspopup="dialog" aria-expanded="' + fOpen + '" data-act="rs:leaderboards:overlay:' + (fOpen ? '' : 'filter') + '">' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (nOn ? U.counter(nOn) : '') + '</button>';
    var fPop = fOpen && !isP(ctx) ? '<div class="popover menu open-in ro-fpop" role="dialog" aria-label="Filter the leaderboard">' + lbFilterBody(ctx, st, who, compare, classes) + '<div style="margin-top:16px"><a href="#" data-act="rsm:leaderboards:task=|cls=|group=|sort=|dir=|page=1|more=|overlay=filter">Clear all</a></div></div>' : '';
    var chip = function (k, v, act) { return '<button type="button" class="chip" aria-label="Remove filter: ' + esc(k + ' ' + v) + '" data-act="' + act + '">' + esc(k) + ' <b>' + esc(v) + '</b>' + I('x', 16) + '</button>'; };
    var chips = nOn ? '<div class="chips">' + (task ? chip('Task', task[0], 'rsm:leaderboards:task=|sort=|dir=|page=1|more=') : '') + (who ? chip('PNM class', who, 'rsm:leaderboards:cls=|who=|page=1|more=') : '') + (compare ? chip('Grouped by', 'PNM class', 'rsm:leaderboards:group=|who=|sort=|dir=|page=1') : '') +
      '<a href="#" data-act="rsm:leaderboards:task=|cls=|who=|group=|sort=|dir=|page=1|more=">Clear filters</a></div>' : '';
    var top = '<div class="ph c">' + SCR.termTitle(ctx, 'Leaderboards', { next: false }) + '</div>' + // the term in the title, ‹ Spring 2027 › (Kingsley, 2026-12-07)
      '<div class="bleed rq-lbtabs">' + U.tabs(td('lb.reqs', LB_REQS).map(function (r) { return { t: r, cur: !task && r === req, act: 'rsm:leaderboards:req=' + r + '|task=|sort=|dir=|page=1|more=' }; })) + '</div>';
    var mine = rows.filter(function (r) { return r.m.id === D.me; })[0];
    // No Who select (Kingsley, 2026-12-08). The board's header says where the member stands and has the Filter at its right end
    // (never a row with only a Filter in it, Kingsley 2026-12-09); the tab already names the board, so only screen readers hear it.
    var place = mine && !st.empty ? 'You’re ' + ord(mine.rank) + ' of ' + total : total + (total === 1 ? ' member' : ' members');
    var board = function (head, body) {
      return '<section class="box ' + (fOpen ? 'ev-ovf' : '') + '" aria-label="' + esc(task ? task[0] : req) + '"><div class="box-h flt-h">' + (head ? '<h2 class="t-section">' + head + '</h2>' : '<span class="skel" style="display:block;width:120px"></span>') +
        '<div class="aside"><span class="menu-anchor r">' + fBtn + fPop + '</span></div></div>' + (chips ? '<div class="box-chips">' + chips + '</div>' : '') + body + '</section>';
    };
    var perRaw = String(st.per || 50), per = perRaw.charAt(0) === ':' ? LB_PER[+perRaw.slice(1)] : +perRaw;
    var page = +(st.page || 1), from = (page - 1) * per, shown = rows; // a board is as long as the actives: everyone on one page at every width (How a list loads more, rule A)
    var fig = function (r, cls) { return task ? '<span class="' + cls + ' tnum ' + (r.v != null ? 'strong' : 'muted') + '">' + (r.v != null ? lbDay(r.v) : 'Not yet') + '</span>' : '<span class="' + cls + ' tnum ' + (r.v ? 'strong' : 'muted') + '">' + lbFig(r.v, hours) + '</span>'; };
    var figTh = task ? lbTh('Done on', 'credit', st, DEF, 'asc', true) : lbTh('Credit', 'credit', st, DEF, 'desc', true);
    var body;
    if (st.loading) body = board('', U.skelRows(5));
    else if (st.empty) body = board(place, U.emptyRow('No ' + req + ' credit yet this term.'));
    else if (compare) body = lbCompare(ctx, req, hours, st, board);
    else if (!isP(ctx)) {
      // Tablet and desktop: the table, every member (rule A).
      var tr = shown.map(function (r) { var me = r.m.id === D.me; return '<tr' + (me ? ' class="rq-me"' : '') + '><td class="r rq-rank">' + r.rank + '</td><td><span class="who">' + U.av(r.m, 24) + '<span class="strong">' + esc(U.name(r.m)) + '</span>' + (me ? U.lbl('accent', 'You') : '') + '</span></td><td class="nw">' + esc(r.m.cls) + '</td><td class="r">' + fig(r, '') + '</td></tr>'; }).join('');
      body = board(place, tableBox({ head: '<th class="r" style="width:64px">Rank</th>' + lbTh('Member', 'name', st, DEF, 'asc') + lbTh('PNM class', 'cls', st, DEF, 'desc') + figTh, rows: tr }));
    } else {
      body = board(place, shown.map(function (r) { var me = r.m.id === D.me; return '<div class="row rq-lb"><span class="rq-rank tnum">' + r.rank + '</span>' + U.av(r.m, 32) + '<div class="row-main"><div class="row-title">' + esc(U.name(r.m)) + (me ? ' ' + U.lbl('accent', 'You') : '') + '</div><div class="row-meta">' + esc(r.m.cls) + '</div></div>' + fig(r, '') + '</div>'; }).join(''));
    }
    // Phones: the Filter panel is a sheet, its footer "Clear all" beside a green "Show 18 members" with the live count.
    var nShow = compare ? classes.length : total;
    var overlay = fOpen && isP(ctx) ? SCR.sheet(ctx, { title: 'Filter the leaderboard', body: lbFilterBody(ctx, st, who, compare, classes), cls: 'tall',
      foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: 'rsm:leaderboards:task=|cls=|who=|group=|sort=|dir=|page=1|more=|overlay=filter' }) + U.btn('Show ' + nShow + (compare ? ' classes' : nShow === 1 ? ' member' : ' members'), { v: 'primary', size: 'lg', cls: 'grow', act: 'rs:leaderboards:overlay:', attrs: { style: 'flex:1' } }) }) : '';
    return { nav: 'leaderboards', body: top + body, overlay: overlay, toast: st.toast };
  };
  // Adjusted: Jordan Lee's profile, where their Service requirement was lowered to 8h for the term. st.tip shows the info popover.
  S.reqAdjusted = function (ctx, st) {
    st = st || {};
    var r = S.profile(ctx, { id: 'jl', adjTip: st.tip, adjAct: 'rs:req-adjusted:tip:' + !st.tip });
    r.toast = st.toast;
    return r;
  };
  function ord(n) { var s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

  // The leaderboard comparing PNM classes, for the demo's jump list and the frames; its controls work on the Leaderboards route.
  S.lbClasses = function (ctx, st) { st = st || {}; var s = { group: true }; for (var k in st) s[k] = st[k]; return S.leaderboards(ctx, s); };
  var NAMES = { 'lb-classes': 'lbClasses', reqs: 'reqs', requirements: 'reqs', 'req-form': 'reqForm', 'req-form-edit': 'reqFormEdit', req: 'req', 'req-member': 'reqMember', 'req-pct': 'reqPct', 'req-settings': 'reqSettings', 'task-new': 'taskNew', 'task-edit': 'taskEdit', 'task-members': 'taskMembers', 'task-members-dues': 'taskMembersDues', leaderboards: 'leaderboards', task: 'task', 'req-adjusted': 'reqAdjusted' };
  S.reqFormEdit = function (ctx, st) { st = st || {}; var s = {}; for (var k in st) s[k] = st[k]; s.mode = 'edit'; var r = S.reqForm(ctx, s); r.back = 'Service'; return r; };
  for (var k in NAMES) S[k] = S[NAMES[k]];
  // Underline tabs scroll so the current tab is in view (Components › Underline tabs), in the demo and the board frames.
  // Tablet and desktop never scroll a tab row sideways (Kingsley, 2026-12-09: a mouse can't drag it): the tabs that fit show in
  // order, then "More", a menu of the rest (Underline tabs › Too many to fit). The current tab always stays in the row, in its
  // last place. The split is worked out again whenever the row's width changes.
  function tabsIntoView(root) {
    (root || document).querySelectorAll('.tabs').forEach(function (n) {
      if (n.closest('.sz-tablet, .sz-desktop')) { fitTabs(n); watchTabs(n); return; }
      var c = n.querySelector('.tab.cur'); if (!c || n.scrollWidth <= n.clientWidth) return; var right = c.offsetLeft + c.offsetWidth - n.offsetLeft; if (right > n.clientWidth) n.scrollLeft = right - n.clientWidth + 16;
    });
  }
  function closeMore(n) {
    var m = n.__moreMenu; if (m) { m.remove(); n.__moreMenu = null; }
    var b = n.querySelector('.tab-more'); if (b) b.setAttribute('aria-expanded', 'false');
  }
  function fitTabs(n) {
    closeMore(n);
    var old = n.querySelector('.tab-more'); if (old) old.remove();
    var tabs = [].slice.call(n.querySelectorAll('.tab'));
    tabs.forEach(function (t) { t.classList.remove('tm-hid'); });
    n.classList.remove('has-more');
    if (n.scrollWidth <= n.clientWidth + 1) return;
    n.classList.add('has-more'); n.scrollLeft = 0;
    var more = document.createElement('button');
    more.type = 'button'; more.className = 'tab tab-more'; more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false');
    more.innerHTML = '<span class="tab-in"><span class="lt">More</span>' + I('chevron-down', 16) + '</span>';
    n.appendChild(more);
    // Hide from the end, never the current tab, until the row fits: the current tab ends up last in the row.
    for (var i = tabs.length - 1; i >= 0 && n.scrollWidth > n.clientWidth + 1; i--) { if (!tabs[i].classList.contains('cur')) tabs[i].classList.add('tm-hid'); }
    more.addEventListener('click', function (e) { e.stopPropagation(); if (n.__moreMenu) { closeMore(n); return; } openMore(n, more, e.detail === 0); });
    more.addEventListener('keydown', function (e) { if (e.key === 'ArrowDown' && !n.__moreMenu) { e.preventDefault(); openMore(n, more, true); } });
  }
  function openMore(n, more, kb) {
    var host = n.parentElement; if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    var hidden = [].slice.call(n.querySelectorAll('.tab.tm-hid'));
    var m = document.createElement('div');
    m.className = 'popover menu open-in tab-more-menu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'More tabs');
    m.innerHTML = hidden.map(function (t) {
      var act = t.getAttribute('data-act'), go = t.getAttribute('data-go'), c = t.querySelector('.counter');
      return '<a href="#" class="menu-item" role="menuitem"' + (act ? ' data-act="' + esc(act) + '"' : '') + (go ? ' data-go="' + esc(go) + '"' : '') + '><span>' + esc(t.querySelector('.lt').textContent) + '</span>' + (c ? c.outerHTML : '') + '</a>';
    }).join('');
    host.appendChild(m);
    // 4px under "More", left-aligned to it; right-aligned when it would pass the row's edge. The demo's frame is scaled, so offsets are unscaled.
    var hr = host.getBoundingClientRect(), br = more.getBoundingClientRect(), s = hr.width / (host.offsetWidth || 1) || 1;
    var left = (br.left - hr.left) / s, top = (br.bottom - hr.top) / s + 4;
    if (left + m.offsetWidth > host.clientWidth) left = Math.max(0, (br.right - hr.left) / s - m.offsetWidth);
    m.style.left = left + 'px'; m.style.top = top + 'px';
    n.__moreMenu = m; more.setAttribute('aria-expanded', 'true');
    var items = [].slice.call(m.querySelectorAll('.menu-item'));
    if (kb && items[0]) items[0].focus();
    m.addEventListener('keydown', function (e) {
      var i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); var j = e.key === 'ArrowDown' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1); items[j].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMore(n); more.focus(); }
    });
    setTimeout(function () {
      document.addEventListener('click', function off(e) { if (!m.contains(e.target)) closeMore(n); document.removeEventListener('click', off, true); }, true);
    }, 0);
  }
  function watchTabs(n) {
    if (n.__tabsWatch || !window.ResizeObserver) return;
    var w = 0, ro = new ResizeObserver(function () { var nw = n.parentElement ? n.parentElement.clientWidth : 0; if (nw === w) return; w = nw; if (n.isConnected) fitTabs(n); else ro.disconnect(); });
    ro.observe(n.parentElement || n); n.__tabsWatch = ro;
  }
  window.REQ = { TASKS: TASKS, tabsIntoView: tabsIntoView };
})();
