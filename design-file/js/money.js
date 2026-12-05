/* Money: What I owe and its home block, the Treasurer's Money page (who owes what, dues and fees, late fees, ledger, budgets),
   a member's account, payments, fees and waivers, as proposed in PR "Design: money" (DESIGN.md › Layout › Money).
   Every name, amount and date is placeholder data. In the demo, buttons marked rs:<route>:<key>:<value> change that screen's state. */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  // Two Lucide icons this area names that the shared set doesn't have yet (ISC licence, lucide main, 2026-12-04).
  window.ICONS['hand-coins'] = '<path d="M11 15h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 17" /><path d="m7 21 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9" /><path d="m2 16 6 6" /><circle cx="16" cy="9" r="2.9" /><circle cx="6" cy="5" r="3" />';
  window.ICONS['book-open'] = '<path d="M12 5v16" /><path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z" />';

  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var M = function (id) { return D.member(id); };
  var nm = function (id) { return U.name(M(id)); };
  var MINUS = '−';
  var DASH = '<span class="muted">–</span>';
  function money(v) { return '$' + Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function head(ctx, title, sub, action) {
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
  }
  function headAction(ctx, text, icon, act) { return ctx.size !== 'phone' ? U.btn(text, { v: 'primary', size: 'lg', act: act }) : U.btn('', { v: 'icon', icon: icon || 'plus', aria: text, size: 'lg', act: act }); }
  function bar2(ctx, green, other) { return { actionBar: isD(ctx) ? null : green('bar', 'grow') + (other ? other('bar') : ''), foot: isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + green('md') + (other ? other('md') : '') + '</div>' : '' }; }
  function moneyInp(v, o) { o = o || {}; return '<div class="inp mn-money' + (o.state ? ' ' + o.state : '') + (o.row ? ' row-w' : '') + '"><span class="pre">$</span><span class="v">' + (v ? '<span class="vt tnum">' + v + '</span>' : '<span class="ph-text">' + (o.ph || '') + '</span>') + '</span></div>'; }
  function moneyField(label, v, o) { o = o || {}; return U.field({ label: label, opt: o.opt, hint: o.hint, right: o.use ? '<a href="#">Use ' + o.use + '</a>' : null, input: moneyInp(v, { state: o.err ? 'error' : o.state }) + (o.warn ? '<div class="mn-warn">' + I('circle-alert', 16) + '<span>' + o.warn + '</span></div>' : ''), err: o.err }); }
  function lockLine(text) { return '<div class="mn-reason">' + I('lock', 14) + '<span class="sr-only">Reason, seen only by money officers: </span><span>' + esc(text) + '</span></div>'; }
  function dlgFoot(ctx, green, cancel) { return isD(ctx) ? U.btn(cancel || 'Cancel', { act: 'close-overlay' }) + green : green + U.btn(cancel || 'Cancel', { size: 'lg', act: 'close-overlay' }); }
  function g(ctx, text, act) { return U.btn(text, { v: 'primary', size: isD(ctx) ? 'md' : 'lg', act: act || 'close-overlay' }); }
  function red(ctx, text, act) { return U.btn(text, { v: 'danger', size: isD(ctx) ? 'md' : 'lg', act: act || 'close-overlay' }); }
  function confirm(ctx, o) {
    var body = '<p>' + o.text + '</p>' + (o.affected ? '<div style="margin-top:16px">' + o.affected + '</div>' : '');
    var btn = o.green ? g(ctx, o.btn, o.act) : red(ctx, o.btn, o.act);
    if (ctx.size !== 'phone') return SCR.dialog(ctx, { title: o.title, body: body, foot: U.btn('Cancel', { act: 'close-overlay' }) + btn });
    return SCR.sheet(ctx, { title: o.title, body: body, foot: btn + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
  }
  var col = function (html) { return '<div class="mn-col">' + html + '</div>'; };

  /* ---------- Amount rows: To pay and History ---------- */
  // item: { t, lbl:['attention','Due soon'], meta, amt, link, go }
  function payRow(it, o) {
    o = o || {};
    var lbl = it.lbl ? U.lbl(it.lbl[0], it.lbl[1]) : '';
    var title = o.narrow ? esc(it.t) : '<span class="mn-tl">' + esc(it.t) + lbl + '</span>';
    var meta = o.narrow && it.lbl ? '<span class="mn-ml">' + lbl + '<span>' + (it.metaShort || it.meta) + '</span></span>' : it.meta;
    return U.row({ title: title, meta: meta, right: '<span class="mn-amt tnum">' + it.amt + '</span>', link: !!(it.link || o.allLinks), go: it.go || o.go, cls: 'mn-row' });
  }
  function totalRow(label, amt) { return '<div class="row mn-total"><div class="row-main">' + esc(label) + '</div><span class="mn-amt tnum">' + amt + '</span></div>'; }
  function histRow(h, treasurer) {
    var right = '<span class="mn-amt tnum' + (h.struck ? ' mn-struck' : h.pending ? ' muted' : '') + '">' + h.amt + '</span>';
    var more = treasurer && h.menu ? U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + h.t + ', ' + h.date, size: 'md', act: h.menuAct }) : '';
    var t = '<span class="mn-tl">' + esc(h.t) + (h.lbl ? U.lbl(h.lbl[0], h.lbl[1]) : '') + '</span>';
    var extra = treasurer && h.reason ? lockLine(h.reason) + (h.note ? '<div class="row-meta">' + esc(h.note) + '</div>' : '') : '';
    return '<div class="row mn-row"><div class="row-main"><div class="row-title">' + t + '</div><div class="row-meta">' + h.date + (h.meta ? ' · ' + h.meta : '') + '</div>' + extra + '</div><div class="mn-end">' + right + more + '</div></div>';
  }

  // The signed-in member's (Alex Kim's) money, by state.
  function aliceItems(state) {
    var items = [
      { t: 'Spring 2027 dues', lbl: ['attention', 'Due soon'], meta: '$85.00 · $45.00 paid · Due Fri, Mar 19', metaShort: 'Fri, Mar 19', amt: '$40.00' },
      { t: 'Spring formal ticket', meta: 'Due Fri, Mar 26', amt: '$40.00' },
      { t: 'Chapter hoodie, M', meta: 'Store order 1042 · Pay on Venmo', metaShort: 'Store order 1042', amt: '$35.00', link: true, go: 'store-order' }
    ];
    if (state === 'overdue') items = [
      { t: 'Fall 2026 dues', lbl: ['danger', 'Overdue'], meta: 'Due Fri, Oct 16, 2026', metaShort: 'Fri, Oct 16, 2026', amt: '$85.00' },
      { t: 'Late fee', meta: 'Fall 2026 dues not paid by Fri, Oct 23, 2026', amt: '$10.00' }
    ].concat(items);
    if (state === 'store') items = [items[2]];
    if (state === 'waived') items = items.slice(1);
    return items;
  }
  var ALEX_TOTAL = { waived: '$75.00', default: '$115.00', overdue: '$210.00', credit: '$100.00', store: '$35.00' };
  var ALEX_HIST = [
    { t: 'Payment', date: 'Tue, Mar 2', meta: 'Recorded by Maya Chen · Venmo', amt: MINUS + '$45.00' },
    { t: 'Spring formal ticket', date: 'Mon, Mar 8', amt: '$40.00' },
    { t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00' }
  ];

  function toPayBox(ctx, items, o) {
    o = o || {};
    var total = items.length > 1 ? totalRow(o.totalLabel || 'Total', o.total) : '';
    return U.box({ title: 'To pay', counter: items.length, body: items.map(function (it) { return payRow(it); }).join('') + total });
  }
  function payLine() { return '<p class="t-small muted mn-howto">Pay dues and fees to the Treasurer, <b class="strong">' + esc(nm('mc')) + '</b>. Payments show here once they’re recorded.</p>'; }

  /* ================= What I owe (member) ================= */
  // st.state: default | overdue | none | credit | loading | failed | store
  S.owe = function (ctx, st) {
    st = st || {};
    var s = st.state || 'default', body;
    var gap = '<div class="mn-gap"></div>';
    if (s === 'loading') body = U.box({ title: 'To pay', body: U.skelRows(3) }) + gap + U.box({ title: 'History', body: U.skelRows(3) });
    else if (s === 'failed') body = U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rs:owe:state:default' }) + '</div>' });
    else if (s === 'none') body = U.box({ title: 'To pay', body: U.empty({ icon: 'wallet', title: 'You don’t owe anything', text: 'Dues, fees and store orders show here when there’s something to pay.' }) }) + gap +
      U.box({ title: 'History', body: [{ t: 'Payment', date: 'Fri, Mar 12', meta: 'Recorded by Maya Chen · Cash', amt: MINUS + '$85.00' }, { t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00' }].map(function (h) { return histRow(h); }).join('') });
    else {
      var items = aliceItems(s);
      var flash = s === 'credit' ? U.flash('info', 'You have $15.00 in credit. It goes toward what you owe next.') + '<div class="mn-gap16"></div>' : '';
      body = flash + toPayBox(ctx, items, { total: ALEX_TOTAL[s] || ALEX_TOTAL.default, totalLabel: s === 'credit' ? 'Total after credit' : 'Total' }) + (s === 'store' ? '' : payLine() + gap +
        U.box({ title: 'History', body: (s === 'waived' ? [{ t: 'Waived', date: 'Wed, Mar 10', meta: 'Part of your Spring 2027 dues', amt: MINUS + '$40.00' }].concat(ALEX_HIST) : ALEX_HIST).map(function (h) { return histRow(h); }).join('') + U.row({ title: '<span class="linkish">Show earlier</span>', link: true }) }));
    }
    return { nav: 'owe', body: col(head(ctx, 'What I owe') + body), toast: st.toast };
  };

  /* ================= The home block (#140) ================= */
  // st.owe: default | many | none | credit | loading | failed
  function homeBlock(ctx, st) {
    st = st || {};
    var s = st.owe || (st.empty ? 'none' : st.loading ? 'loading' : 'default');
    var see = '<a href="#" data-go="owe">See all</a>', body;
    if (s === 'loading') body = U.skelRows(2);
    else if (s === 'failed') body = '<div style="padding:12px 16px">' + U.flash('danger', 'Couldn’t load what you owe.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'md', act: 'toast:Loaded.' }) + '</div>' }) + '</div>';
    else if (s === 'none') body = U.emptyRow('You don’t owe anything.');
    else if (s === 'credit') body = U.emptyRow('You have $15.00 in credit.');
    else {
      var items = aliceItems(s === 'many' ? 'overdue' : 'default'), shown = items.slice(0, 3);
      body = shown.map(function (it) { return payRow(it, { narrow: true, allLinks: true, go: 'owe' }); }).join('') +
        (items.length > 3 ? U.row({ title: '<span class="muted" style="font-weight:400">' + (items.length - 3) + ' more</span>', link: true, go: 'owe' }) : '') +
        totalRow('Total', s === 'many' ? '$210.00' : '$115.00');
    }
    return U.box({ title: 'What I owe', aside: s === 'loading' || s === 'failed' ? '' : see, body: body, cls: 'mn-home' });
  }
  window.MONEY = { homeBlock: homeBlock };

  /* ================= The Money page ================= */
  var OWERS = [
    ['nw', 'Active', 170, 10, 0, 'Fri, Oct 16, 2026', 'danger'], ['lp', 'Pledge', 120, 40, 0, 'Fri, Mar 19', 'attention'], ['pr', 'Active', 85, 0, 40, 'Fri, Mar 19', 'attention'],
    ['jl', 'Active', 85, 10, 28, 'Fri, Mar 19', 'attention'], ['ak', 'Active', 40, 40, 35, 'Fri, Mar 19', 'attention'], ['mb', 'Active', 85, 0, 15, 'Fri, Mar 19', 'attention'],
    ['ed', 'Pledge', 60, 0, 0, 'Fri, Mar 19', 'attention'], ['en', 'Active', 0, 40, 0, 'Fri, Mar 26', '']
  ];
  function tabsFor(ctx, cur, role) {
    var all = [['owes', 'Who owes what', 8], ['dues', 'Dues and fees'], ['ledger', 'Ledger'], ['budgets', 'Budgets']];
    if (role === 'waive') return '';
    return '<div class="bleed">' + U.tabs(all.map(function (t) { return { t: t[1], n: t[2], cur: t[0] === cur, act: 'rs:money:tab:' + t[0] }; })) + '</div><div style="height:16px"></div>';
  }
  var ACTION = { owes: ['Record payment', 'plus', 'rs:money:overlay:pay'], dues: ['Add fee', 'plus', 'rs:money:overlay:fee'], ledger: ['Add entry', 'plus', 'rs:money:overlay:entry'], budgets: ['New budget', 'plus', 'rs:money:overlay:budget'] };

  function searchRow(ctx, ph, chips) {
    var b = isD(ctx) ? '' : ' lg';
    return '<div class="searchrow mn-search">' + U.input({ icon: 'search', ph: ph, cls: 'grow' }) + '<button type="button" class="btn' + b + '" data-act="note:Filter">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (chips ? U.counter(1) : '') + '</button></div>' +
      (chips ? '<div class="chips">' + chips + '<a href="#">Clear filters</a></div>' : '');
  }
  function whoOwes(ctx, st) {
    var d = isD(ctx), sel = st.show || 'owe';
    var rows = st.filtered ? OWERS.filter(function (r) { return r[6] === 'danger'; }) : OWERS;
    var sum = function (i) { return rows.reduce(function (a, r) { return a + r[i]; }, 0); };
    var cell = function (v) { return v ? money(v) : DASH; };
    var tr = rows.map(function (r) {
      var owes = r[2] + r[3] + r[4];
      return '<tr class="link" data-go="money-member"><td class="sticky-col nw"><span class="who">' + U.av(M(r[0]), 24) + '<span class="strong">' + esc(nm(r[0])) + '</span></span></td><td>' + r[1] + '</td><td class="r">' + cell(r[2]) + '</td><td class="r">' + cell(r[3]) + '</td><td class="r">' + cell(r[4]) + '</td><td class="r strong">' + money(owes) + '</td><td class="nw"><span class="mn-due">' + r[5] + (r[6] ? U.lbl(r[6], r[6] === 'danger' ? 'Overdue' : 'Due soon') : '') + '</span></td></tr>';
    }).join('');
    var total = sum(2) + sum(3) + sum(4);
    var showSel = U.input({ value: { owe: 'Owe (' + (st.nobody ? 0 : rows.length) + ')', credit: 'In credit (1)', paid: 'Paid up (61)', all: 'Everyone (70)' }[sel], select: true, cls: 'mn-show', aria: 'Show' });
    var aside = (d && !st.nobody ? U.btn('Copy emails', { size: 'sm', icon: 'copy', act: 'toast:Copied ' + rows.length + ' emails.' }) : '') + '<span class="t-small muted">Show</span>' + showSel;
    var table;
    if (st.loading) table = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sticky-col">Member</th><th>Account type</th><th class="r">Dues</th><th class="r">Fees</th><th class="r">Store</th><th class="r">Owes</th><th>Next due</th></tr></thead></table></div>' + U.skelRows(5);
    else if (st.nobody) table = U.emptyRow('Nobody owes anything.');
    else if (st.nomatch) table = U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: bsz(ctx) }) });
    else table = (d ? '' : '<div class="row mn-copy">' + U.btn('Copy emails', { size: 'lg', icon: 'copy', full: true, act: 'toast:Copied ' + rows.length + ' emails.' }) + '</div>') +
      '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th class="sticky-col"><button class="sort" type="button">Member ' + I('arrow-up-down', 16) + '</button></th><th>Account type</th><th class="r">Dues</th><th class="r">Fees</th><th class="r">Store</th><th class="r"><button class="sort on" type="button">Owes ' + I('arrow-down', 16) + '</button></th><th>Next due</th></tr></thead><tbody>' + tr +
      '<tr class="tot"><td class="sticky-col strong">Total</td><td></td><td class="r strong">' + money(sum(2)) + '</td><td class="r strong">' + money(sum(3)) + '</td><td class="r strong">' + money(sum(4)) + '</td><td class="r strong">' + money(total) + '</td><td></td></tr></tbody></table>' + (d ? '' : '<span class="fade-edge"></span>') + '</div>';
    var title = st.loading ? 'Members who owe' : st.nobody ? 'Nobody owes' : rows.length + ' members owe ' + money(total);
    return searchRow(ctx, 'Search members', st.filtered ? '<button type="button" class="chip" aria-label="Remove filter: Overdue only">Overdue <b>only</b>' + I('x', 16) + '</button>' : '') +
      U.box({ head: '<h2 class="t-section">' + title + '</h2>', aside: st.loading ? '' : aside, body: table }) +
      (!st.loading && !st.nobody && !st.nomatch ? (d ? '<div class="pager">' + U.btn('Previous', { disabled: true }) + '<span class="tnum">1–' + rows.length + ' of ' + rows.length + '</span>' + U.btn('Next', { disabled: true }) + '</div>' : '') : '');
  }

  function duesTab(ctx, st) {
    var term = '<div class="mn-term">' + U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true } }) + '</div>';
    var dues = st.none ? U.box({ title: 'Spring 2027 dues', body: U.empty({ icon: 'banknote', title: 'No dues for Spring 2027 yet', text: 'Set what each account type owes and when it’s due.', btn: U.btn('Set dues', { size: bsz(ctx), act: 'rs:money-dues-form:mode:new' }) }) })
      : U.box({ title: 'Spring 2027 dues', aside: '<span class="t-small muted">Due Fri, Mar 19</span>' + U.btn('Edit', { size: 'sm', act: 'rs:money-dues-form:mode:edit' }), body:
        U.row({ title: 'Actives', meta: '52 members · 38 paid in full', right: '<span class="mn-amt tnum">$85.00</span>' }) + U.row({ title: 'Pledges', meta: '18 members · 9 paid in full', right: '<span class="mn-amt tnum">$120.00</span>' }) + U.row({ title: 'Alumni', meta: '531 members', right: '<span class="muted">No dues</span>' }) });
    var late = U.box({ body: U.row({ title: 'Late fees', meta: st.lateOn ? '$10.00, added 7 days after dues are due' : 'Off', link: true, act: 'rs:money-late-fees:on:' + (st.lateOn ? 'true' : 'false') }) });
    var fees = U.box({ title: 'One-off fees', counter: st.noFees ? 0 : 2, body: st.noFees ? U.emptyRow('No one-off fees this term.') :
      [['Spring formal ticket', '$40.00 each · 23 members · Due Fri, Mar 26'], ['Retreat bus fee', '$10.00 each · 31 members · Due Fri, Apr 2']].map(function (f) { return '<div class="row"><div class="row-main"><div class="row-title">' + f[0] + '</div><div class="row-meta">' + f[1] + '</div></div>' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + f[0], size: bsz(ctx), act: 'rs:money:overlay:editfee' }) + '</div>'; }).join('') });
    return col(term + '<div class="stack">' + dues + late + fees + '</div>');
  }

  var LEDGER = [
    ['Mar 12', 'Spring formal venue deposit', 'Events', '', 0, 600], ['Mar 9', 'Bake sale', 'Fundraising', '', 342.5, 0], ['Mar 6', 'Beach cleanup supplies', 'Supplies', 'Service Committee', 0, 86.4],
    ['Mar 2', 'Dues deposited for February', 'Dues', '', 1275, 0], ['Feb 27', 'Pizza for the chapter meeting', 'Food', 'Fellowship Committee', 0, 118], ['Feb 20', 'National fees', 'National fees', '', 0, 450],
    ['Feb 14', 'Valentine’s grams', 'Fundraising', '', 522.5, 0], ['Feb 6', 'Park permit', 'Events', 'Service Committee', 0, 131.1]
  ];
  function ledgerTable(ctx, rows, o) {
    o = o || {};
    var d = isD(ctx);
    var inS = rows.reduce(function (a, r) { return a + r[4]; }, 0), outS = rows.reduce(function (a, r) { return a + r[5]; }, 0);
    var tr = rows.map(function (r) {
      return '<tr class="link" data-act="rs:money:overlay:editentry"><td class="sticky-col nw">' + r[0] + '</td><td class="strong mn-what">' + esc(r[1]) + '</td><td class="nw">' + r[2] + '</td><td class="nw">' + (r[3] ? esc(r[3]) : DASH) + '</td><td class="r">' + (r[4] ? money(r[4]) : DASH) + '</td><td class="r">' + (r[5] ? money(r[5]) : DASH) + '</td>' + (d ? '<td class="nw">Maya Chen</td>' : '') + '</tr>';
    }).join('');
    return { inS: inS, outS: outS, html: '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th class="sticky-col"><button class="sort on" type="button">Date ' + I('arrow-down', 16) + '</button></th><th>What</th><th>Category</th><th>Budget</th><th class="r"><button class="sort" type="button">In ' + I('arrow-up-down', 16) + '</button></th><th class="r"><button class="sort" type="button">Out ' + I('arrow-up-down', 16) + '</button></th>' + (d ? '<th>Recorded by</th>' : '') + '</tr></thead><tbody>' + tr +
      '<tr class="tot"><td class="sticky-col strong">Total</td><td></td><td></td><td></td><td class="r strong">' + money(inS) + '</td><td class="r strong">' + money(outS) + '</td>' + (d ? '<td></td>' : '') + '</tr></tbody></table>' + (d ? '' : '<span class="fade-edge"></span>') + '</div>' };
  }
  function ledgerTab(ctx, st) {
    var d = isD(ctx), rows = st.filtered ? LEDGER.filter(function (r) { return r[2] === 'Fundraising'; }) : LEDGER;
    var dl = U.btn('Download CSV', { icon: 'download', size: d ? 'md' : 'lg', act: 'toast:Downloaded ledger-2027-01-19-to-2027-05-14.csv.' });
    var tools = d ? '<div class="mn-ltools">' + U.field({ label: 'From', inp: { value: '01/19/2027' } }) + U.field({ label: 'To', inp: { value: '05/14/2027' } }) + U.field({ label: 'Category', inp: { value: st.filtered ? 'Fundraising' : 'All categories', select: true } }) + '<span class="grow"></span>' + dl + '</div>'
      : '<div class="mn-ptools"><button type="button" class="btn lg" data-act="note:Filter">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (st.filtered ? U.counter(1) : '') + '</button>' + dl + '</div>' +
        (st.filtered ? '<div class="chips">' + '<button type="button" class="chip" aria-label="Remove filter: Category Fundraising">Category <b>Fundraising</b>' + I('x', 16) + '</button><a href="#">Clear filters</a></div>' : '');
    var box;
    if (st.loading) box = U.box({ head: '<h2 class="t-section">Entries</h2>', body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>What</th><th>Category</th><th>Budget</th><th class="r">In</th><th class="r">Out</th></tr></thead></table></div>' + U.skelRows(5) });
    else if (st.empty) box = U.box({ body: U.empty({ icon: 'book-open', title: 'Nothing in the ledger yet', text: 'Record money in and out, like fundraising or supplies. Dues payments aren’t added here automatically.' }) });
    else if (st.nomatch) box = U.box({ body: U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: bsz(ctx) }) }) });
    else {
      var t = ledgerTable(ctx, rows), net = t.inS - t.outS;
      box = U.box({ head: '<h2 class="t-section">' + rows.length + ' entries</h2>', aside: '<span class="t-small muted">Net <b class="tnum">' + (net < 0 ? MINUS : '') + money(Math.abs(net)) + '</b></span>', body: t.html }) +
        (d ? '<div class="pager">' + U.btn('Previous', { disabled: true }) + '<span class="tnum">1–' + rows.length + ' of ' + rows.length + '</span>' + U.btn('Next', { disabled: true }) + '</div>' : '');
    }
    return tools + box;
  }

  var BUDGETS = [['Service Committee', 'Group', 217.5, 500], ['Fellowship Committee', 'Group', 335, 300], ['VP Leadership', 'Position', 40, 150], ['Historian', 'Position', 0, 100]];
  function budgetRow(b, o) {
    o = o || {};
    var over = b[2] > b[3], pct = over ? 100 : Math.round(b[2] / b[3] * 100);
    var right = over ? '<span class="need bad">Over by ' + money(b[2] - b[3]) + '</span>' : '<span class="need">' + money(b[3] - b[2]) + ' left</span>';
    var aria = b[0] + ', ' + money(b[2]) + ' of ' + money(b[3]) + ' spent, ' + (over ? 'over budget' : 'within budget');
    var tag = o.link === false ? 'div' : 'a';
    return '<' + tag + ' class="row' + (o.link === false ? '' : ' row-link') + ' mn-budget"' + (o.link === false ? '' : ' href="#" data-go="money-budget"') + '><div class="row-main">' + (o.top === false ? '' : '<div class="prog-top"><span class="row-title">' + esc(b[0]) + ' <span class="t-small muted mn-kind">' + b[1] + '</span></span>' + (over ? U.lbl('danger', 'Over budget') : U.lbl('success', 'Within budget')) + '</div>') +
      '<div class="pbar meter' + (over ? ' out' : '') + '" role="meter" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100" aria-valuetext="' + esc(aria) + '"><i style="width:' + pct + '%"></i></div>' +
      '<div class="prog-bot"><span class="tnum">' + money(b[2]) + ' of ' + money(b[3]) + ' spent</span>' + right + '</div></div>' + (o.link === false ? '' : I('chevron-right', 16, 'chev')) + '</' + tag + '>';
  }
  function budgetsTab(ctx, st) {
    var term = '<div class="mn-term">' + U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true } }) + '</div>';
    var box = st.empty ? U.box({ title: 'Spring 2027 budgets', body: U.empty({ icon: 'wallet', title: 'No budgets for Spring 2027', text: 'Give a group or a position money to spend this term.' }) })
      : U.box({ title: 'Spring 2027 budgets', counter: 4, aside: ctx.size === 'phone' ? '' : '<span class="tnum">$592.50 of $1,050.00 spent</span>', body: BUDGETS.map(function (b) { return budgetRow(b); }).join('') }) + (ctx.size === 'phone' ? '<p class="t-small muted tnum mn-howto">$592.50 of $1,050.00 spent</p>' : '');
    return col(term + box);
  }

  /* ---------- Dialogs ---------- */
  function payDialog(ctx, o) {
    o = o || {};
    var who = o.fixed ? '<div class="field"><div class="f-label">Member</div>' + U.box({ body: '<div class="chosen">' + U.av(M('jl'), 32) + '<div class="row-main"><div class="row-title">Jordan Lee</div><div class="row-meta">Active · owes $123.00</div></div></div>' }) + '</div>'
      : U.field({ label: 'Member', input: '<div class="inp mn-pick">' + U.av(M('jl'), 24) + '<span class="v"><span class="vt">Jordan Lee</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear Jordan Lee', size: 'md', cls: 'clear' }) + '</div>' });
    var body = who + moneyField('Amount', o.over ? '110.00' : '95.00', { use: '$95.00', hint: 'Jordan owes $95.00 in dues and fees. Store orders are marked paid in the store.', warn: o.over ? 'That’s $15.00 more than Jordan owes. The extra stays as credit.' : null }) +
      U.field({ label: 'Date paid', inp: { value: '03/15/2027' } }) + U.field({ label: 'Note', opt: true, hint: 'Jordan sees this too.', inp: { value: o.over ? '' : 'Venmo', ph: 'Venmo, cash or a check number' } });
    return SCR.modal(ctx, { title: o.edit ? 'Edit payment' : 'Record payment', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, o.edit ? 'Save payment' : 'Record payment', 'toast:Recorded ' + (o.over ? '$110.00' : '$95.00') + ' from Jordan Lee.')), stack: true, cls: 'wide' });
  }
  function feeDialog(ctx, o) {
    o = o || {};
    var chosen = o.one ? U.box({ cls: 'mn-chosen', body: U.chosen({ lead: U.av(M('jl'), 32), name: 'Jordan Lee', meta: 'Member' }) })
      : U.box({ cls: 'mn-chosen', body: U.chosen({ lead: U.av(null, 32, { icon: 'users', square: true }), name: 'Actives', meta: 'Account type · 52 members' }) }) + '<p class="t-small muted" style="margin-top:8px">Covers 52 members</p>';
    var body = U.field({ label: 'What it’s for', inp: { value: o.one ? 'Retreat bus fee' : 'Spring formal ticket', ph: 'Spring formal ticket' } }) + moneyField('Amount', o.one ? '10.00' : o.edit ? '45.00' : '40.00') +
      U.field({ label: 'Due date', opt: true, hint: 'Without one, it’s due now.', inp: { value: o.one ? '04/02/2027' : '03/26/2027' } }) +
      (o.edit ? '<p class="t-small muted" style="margin-top:16px">Changes it for the 23 members who have it.</p>' : U.field({ label: 'Members', inp: { icon: 'search', ph: 'Search people, groups and positions' } }) + chosen);
    if (o.edit) return SCR.modal(ctx, { title: 'Edit fee', cls: 'wide', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, 'Save fee', 'rs:money:overlay:changefee')), stack: true });
    return SCR.modal(ctx, { title: 'Add fee', body: '<div class="form mn-dlg">' + body + '</div>', cls: 'wide', foot: dlgFoot(ctx, g(ctx, o.one ? 'Add fee' : 'Add fee for 52 members', 'toast:' + (o.one ? 'Added Retreat bus fee for Jordan Lee.' : 'Added Spring formal ticket for 52 members.'))), stack: true });
  }
  function waiveDialog(ctx, o) {
    o = o || {};
    var part = o.part || o.err;
    var how = '<div class="field"><div class="f-label">How much</div><div class="radios">' + U.radio(!part, 'All of it', '$85.00. This also ticks off Jordan’s dues task.') + U.radio(!!part, 'Part of it') + '</div>' +
      (part ? '<div class="mn-indent">' + moneyField('Amount to waive', o.err ? '120.00' : '40.00', { err: o.err ? 'Enter up to $85.00, what Jordan owes for these dues.' : null }) + '</div>' : '') + '</div>';
    var reason = U.field({ label: 'Reason', hint: I('lock', 14) + ' Only officers who handle money see this. Jordan doesn’t.', input: o.err ? '<div class="ta error"><span class="ph-text">Why these dues are waived</span></div>' : '<div class="ta">Family emergency this term.</div>', err: o.err ? 'Give a reason for the waiver.' : null });
    var flash = o.approval ? '<div style="margin-top:16px">' + U.flash('info', 'This needs approval from Diego Flores before it happens.') + '</div>' : '';
    var body = (o.err ? U.flash('danger', 'Fix 2 problems before saving.', null, { extra: '<ul class="t-small"><li><a href="#">Amount to waive</a></li><li><a href="#">Reason</a></li></ul>' }) + '<div class="mn-gap16"></div>' : '') +
      (o.multi ? U.field({ label: 'Dues', inp: { value: 'Spring 2027 dues, $85.00 owed', select: true } }) : '<p class="mn-lead">Spring 2027 dues · <span class="tnum">$85.00</span> owed</p>') + how + reason + flash;
    var btn = o.approval ? g(ctx, 'Send for approval', 'toast:Sent to Diego Flores for approval.') : g(ctx, part ? 'Waive $40.00' : 'Waive $85.00', 'toast:Waived ' + (part ? '$40.00' : '$85.00') + ' of Jordan Lee’s dues.');
    return SCR.modal(ctx, { title: 'Waive dues for Jordan Lee', cls: 'wide', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, btn), stack: true });
  }
  function entryDialog(ctx, o) {
    o = o || {};
    var out = o.out || o.over || o.edit;
    var segs = U.segs([['Money in'], ['Money out']], o.fresh ? -1 : out ? 1 : 0, { aria: 'Money in or out' });
    var cat = o.newcat ? U.field({ label: 'New category', right: '<a href="#">Choose from the list</a>', inp: { value: 'Merchandise', state: 'focus' } }) : U.field({ label: 'Category', inp: { value: o.fresh ? '' : out ? 'Supplies' : 'Fundraising', ph: 'Choose a category', select: true } });
    var budget = out ? U.field({ label: 'Budget', opt: true, hint: 'Spending against a budget counts toward it.', inp: { value: o.over ? 'Fellowship Committee' : 'Service Committee', select: true },
      input: U.input({ value: o.over ? 'Fellowship Committee' : 'Service Committee', select: true }) + (o.over ? '<div class="mn-warn">' + I('circle-alert', 16) + '<span>This puts Fellowship Committee $35.00 over its $300.00 budget. You can still save it.</span></div>' : '') }) : '';
    var body = '<div class="field"><div class="f-label">Money in or out</div>' + segs + '</div>' + U.field({ label: 'Date', inp: { value: o.edit ? '03/06/2027' : '03/15/2027' } }) + moneyField('Amount', o.fresh ? '' : o.edit ? '86.40' : o.over ? '35.00' : '210.00') + cat +
      U.field({ label: 'What it was for', inp: { value: o.fresh ? '' : o.edit ? 'Beach cleanup supplies' : o.over ? 'Bowling night lanes' : 'Car wash', ph: 'Spring formal venue deposit' } }) + budget +
      (o.edit ? '<div style="margin-top:24px">' + U.btn('Delete entry…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:money:overlay:delentry' }) + '</div>' : '');
    return SCR.modal(ctx, { title: o.edit ? 'Edit entry' : 'Add entry', cls: 'wide', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, o.edit ? 'Save entry' : 'Add entry', 'toast:' + (o.edit ? 'Saved.' : 'Added.'))), stack: true });
  }
  function budgetDialog(ctx, o) {
    o = o || {};
    var forF = U.field({ label: 'For', input: '<div class="inp mn-pick' + (o.dup ? ' error' : '') + '">' + U.av(null, 24, { icon: 'users', square: true }) + '<span class="v"><span class="vt">Service Committee</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear Service Committee', size: 'md', cls: 'clear' }) + '</div>' +
      (o.dup ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Service Committee already has a Spring 2027 budget. <a href="#" data-go="money-budget">Open it</a></span></div>' : '') });
    var body = forF + U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true } }) + moneyField('Amount', '500.00');
    return SCR.modal(ctx, { title: o.edit ? 'Edit budget' : 'New budget', cls: 'wide', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, o.edit ? 'Save budget' : 'Create budget', o.dup ? 'close-overlay' : 'toast:Saved.')), stack: true });
  }

  // st.tab: owes | dues | ledger | budgets ; st.overlay ; st.role: 'waive' ; tab-specific flags
  S.money = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'owes', d = isD(ctx), a = ACTION[tab];
    var action = st.role === 'waive' ? '' : headAction(ctx, a[0], a[1], a[2]);
    var inner = tab === 'owes' ? whoOwes(ctx, st) : tab === 'dues' ? duesTab(ctx, st) : tab === 'ledger' ? ledgerTab(ctx, st) : budgetsTab(ctx, st);
    var ov = '', o = st.overlay;
    if (o === 'pay' || o === 'payover') ov = payDialog(ctx, { over: o === 'payover' });
    if (o === 'fee' || o === 'editfee') ov = feeDialog(ctx, { edit: o === 'editfee' });
    if (o === 'changefee') ov = confirm(ctx, { green: true, title: 'Change Spring formal ticket to $45.00?', text: '23 members will owe $5.00 more.', btn: 'Change fee', act: 'toast:Saved.' });
    if (o === 'removefee') ov = confirm(ctx, { title: 'Remove Spring formal ticket?', text: '23 members won’t owe it. Anyone who already paid keeps it as credit.', btn: 'Remove fee', act: 'toast:Removed.' });
    if (o === 'entry' || o === 'entryout' || o === 'entryover' || o === 'editentry' || o === 'entryfresh' || o === 'newcat') ov = entryDialog(ctx, { out: o === 'entryout', over: o === 'entryover', edit: o === 'editentry', fresh: o === 'entryfresh', newcat: o === 'newcat' });
    if (o === 'delentry') ov = confirm(ctx, { title: 'Delete this entry?', text: '$86.40 out, Supplies, Sat, Mar 6. It comes off the ledger and its budget.', btn: 'Delete entry', act: 'toast:Deleted.' });
    if (o === 'budget' || o === 'budgetdup') ov = budgetDialog(ctx, { dup: o === 'budgetdup' });
    var wide = tab === 'owes' || tab === 'ledger';
    return { nav: 'money', width: d && wide ? 'wide' : '', body: head(ctx, 'Money', null, action) + tabsFor(ctx, tab, st.role) + inner, overlay: ov, toast: st.toast };
  };

  /* ================= A member's account (Treasurer) ================= */
  // st.overlay: pay | fee | waive | waivepart | waiveapproval | waiveerr | removepay | undowaive ; st.waiver: pending | done | rejected ; st.role: 'waive'
  S.moneyMember = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), m = M('jl'), w = st.waiver, onlyWaive = st.role === 'waive';
    var items = [
      { t: 'Spring 2027 dues', lbl: ['attention', 'Due soon'], meta: w === 'done' ? '$85.00 · $85.00 waived' : 'Due Fri, Mar 19', amt: w === 'done' ? '$0.00' : '$85.00' },
      { t: 'Retreat bus fee', meta: 'Due Fri, Apr 2', amt: '$10.00' },
      { t: 'Service polo, L', meta: 'Store order 1041 · Not paid', amt: '$28.00', link: true, go: 'store-orders' }
    ];
    if (w === 'done') items = items.slice(1);
    var total = w === 'done' ? '$38.00' : '$123.00';
    var hist = [];
    if (w === 'pending') hist.push({ t: 'Waiver', lbl: ['attention', 'Waiting for approval'], date: 'Sun, Mar 14', meta: 'Sent to Diego Flores', amt: MINUS + '$85.00', pending: true, reason: 'Family emergency this term.', menu: true });
    if (w === 'done') hist.push({ t: 'Waived', date: 'Mon, Mar 15', meta: 'By Maya Chen · Spring 2027 dues', amt: MINUS + '$85.00', reason: 'Family emergency this term.', menu: true, menuAct: 'rs:money-member:overlay:undowaive' });
    if (w === 'rejected') hist.push({ t: 'Waiver', lbl: ['danger', 'Rejected'], date: 'Sun, Mar 14', meta: 'Rejected by Diego Flores', amt: MINUS + '$85.00', struck: true, reason: 'Family emergency this term.', note: 'Note from Diego Flores: Let’s offer a payment plan first.', menu: false });
    hist = hist.concat([
      { t: 'Payment', date: 'Fri, Mar 5', meta: 'Recorded by Maya Chen · Cash', amt: MINUS + '$30.00', menu: true, menuAct: 'rs:money-member:overlay:removepay' },
      { t: 'Retreat bus fee', date: 'Thu, Mar 4', amt: '$10.00', menu: true, menuAct: 'rs:money-member:overlay:removefee' },
      { t: 'Spring formal ticket', date: 'Mon, Mar 1', amt: '$30.00', menu: true },
      { t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00' }
    ]);
    var main = U.box({ title: 'To pay', counter: items.length, body: items.map(function (it) { return payRow(it); }).join('') + totalRow('Total', total) }) + '<div class="mn-gap"></div>' +
      U.box({ title: 'History', body: hist.map(function (h) { if (onlyWaive && h.t !== 'Waived' && h.t !== 'Waiver') h.menu = false; return histRow(h, true); }).join('') });
    var labels = '<div class="labels mn-labels">' + U.lbl('', 'Active') + '</div>';
    var title = '<h1 class="t-page">' + esc(U.name(m)) + '</h1>' + labels;
    var waiveBtn = function (v, size) { if (w === 'done') return ''; return U.btn('Waive dues…', { v: v, size: size, icon: v === 'invisible' ? 'hand-coins' : null, act: 'rs:money-member:overlay:waive' }); };
    var ov = '', o = st.overlay;
    if (o === 'pay' || o === 'editpay') ov = payDialog(ctx, { fixed: true, edit: o === 'editpay' });
    if (o === 'removefee') ov = confirm(ctx, { title: 'Remove Retreat bus fee?', text: 'Jordan Lee won’t owe it. Anything already paid toward it stays as credit.', btn: 'Remove fee', act: 'toast:Removed.' });
    if (o === 'fee') ov = feeDialog(ctx, { one: true });
    if (o === 'waive' || o === 'waivepart' || o === 'waiveapproval' || o === 'waiveerr' || o === 'waivemulti') ov = waiveDialog(ctx, { part: o === 'waivepart', approval: o === 'waiveapproval', err: o === 'waiveerr', multi: o === 'waivemulti' });
    if (o === 'removepay') ov = confirm(ctx, { title: 'Remove this payment?', text: 'Jordan Lee will owe $30.00 more. The audit log keeps a record.', btn: 'Remove payment', act: 'toast:Removed.' });
    if (o === 'undowaive') ov = confirm(ctx, { title: 'Undo this waiver?', text: 'Jordan Lee will owe $85.00 more for Spring 2027 dues.', btn: 'Undo waiver', act: 'toast:Waiver undone.' });
    if (d) {
      var green = onlyWaive ? U.btn('Waive dues…', { v: 'primary', size: 'lg', full: true, act: 'rs:money-member:overlay:waive' }) : U.btn('Record payment', { v: 'primary', size: 'lg', full: true, act: 'rs:money-member:overlay:pay' });
      var facts = U.box({ body: '<div class="fact-l"><span class="k">Owes</span><span><span class="tnum strong">' + total + '</span><div class="t-small muted tnum">' + (w === 'done' ? '$10.00' : '$95.00') + ' in dues and fees</div></span></div><div class="fact-l"><span class="k">Account type</span><span>Active</span></div><div class="fact-l"><span class="k">Email</span><span class="mn-wrap"><a href="#" title="' + esc(m.email) + '">' + esc(m.email) + '</a></span></div>' });
      var more = onlyWaive ? '' : '<div>' + U.btn('Add fee', { v: 'invisible', icon: 'plus', act: 'rs:money-member:overlay:fee' }) + waiveBtn('invisible') + '</div>';
      var side = '<div class="side">' + green + facts + more + '<a href="#" data-go="profile:jl" class="t-small">View profile</a></div>';
      return { nav: 'money', body: '<div class="detail"><div>' + title + main + '</div>' + side + '</div>', overlay: ov, toast: st.toast };
    }
    var row = onlyWaive ? '' : '<div class="btn-row mn-btns">' + U.btn('Add fee', { size: 'lg', act: 'rs:money-member:overlay:fee' }) + waiveBtn('default', 'lg') + '</div>';
    var bar = onlyWaive ? U.btn('Waive dues…', { v: 'primary', size: 'bar', cls: 'grow', act: 'rs:money-member:overlay:waive' }) : U.btn('Record payment', { v: 'primary', size: 'bar', cls: 'grow', act: 'rs:money-member:overlay:pay' });
    return { nav: 'money', back: 'Money', body: title + row + main, actionBar: bar, overlay: ov, toast: st.toast };
  };

  /* ================= Setting dues ================= */
  // st.mode: edit | new ; st.overlay: confirm ; st.errors
  S.moneyDuesForm = function (ctx, st) {
    st = st || {};
    var isNew = st.mode === 'new', err = st.errors;
    var amounts = [['Actives', '52 members', isNew ? '85.00' : '90.00'], ['Pledges', '18 members', '120.00'], ['Alumni', '531 members', '']];
    var rows = amounts.map(function (a, i) { return '<div class="row mn-amtrow"><div class="row-main"><div class="row-title">' + a[0] + '</div><div class="row-meta">' + a[1] + '</div>' + (err && i === 1 ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Enter dollars and cents, like 85.00.</span></div>' : '') + '</div>' + moneyInp(err && i === 1 ? '12o' : a[2], { row: true, ph: 'No dues', state: err && i === 1 ? 'error' : '' }) + '</div>'; }).join('');
    var form = (err ? U.flash('danger', 'Fix 2 problems before saving.', null, { extra: '<ul class="t-small"><li><a href="#">Due date</a></li><li><a href="#">Pledges</a></li></ul>' }) + '<div class="mn-gap16"></div>' : '') +
      (isNew ? U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true } }) : '') +
      U.field({ label: 'Due date', hint: 'Members get a notification as it comes due.', inp: { value: err ? '' : '03/19/2027', ph: 'mm/dd/yyyy', state: err ? 'error' : '' }, err: err ? 'Enter a due date.' : null }) +
      '<div class="field"><div class="f-label">Amounts</div><div class="f-hint">Leave an amount empty for account types that don’t pay dues.</div>' + U.box({ body: rows }) + '</div>';
    var green = function (size, cls) { return U.btn('Save dues', { v: 'primary', size: size, cls: cls, act: 'rs:money-dues-form:overlay:confirm' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, act: 'rs:money:tab:dues' }); };
    var b = bar2(ctx, green, cancel);
    var ov = '';
    if (st.overlay === 'confirm') ov = isNew
      ? confirm(ctx, { green: true, title: 'Set Spring 2027 dues?', text: 'Members owe these from today, due Fri, Mar 19.', affected: U.box({ body: U.row({ title: '52 actives owe $85.00' }) + U.row({ title: '18 pledges owe $120.00' }) }), btn: 'Set dues', act: 'toast:Saved.' })
      : confirm(ctx, { green: true, title: 'Change Spring 2027 dues?', text: 'Payments already recorded stay.', affected: U.box({ body: U.row({ title: '52 actives owe $90.00, not $85.00' }) }), btn: 'Change dues', act: 'toast:Saved.' });
    return { nav: 'money', back: isD(ctx) ? null : 'Money', width: 'form', body: head(ctx, isNew ? 'Set dues' : 'Spring 2027 dues') + '<div class="form">' + form + '</div>' + b.foot, actionBar: b.actionBar, overlay: ov, toast: st.toast };
  };

  /* ================= Late fees (#127) ================= */
  // st.on ; st.passed ; st.overlay: confirm
  S.moneyLateFees = function (ctx, st) {
    st = st || {};
    var on = !!st.on;
    var form = '<div class="field" style="margin-top:0">' + U.check(on, 'Add a late fee automatically', 'Off to start. Each member gets at most one late fee for each term’s dues.', 'rs:money-late-fees:on:' + (!on)) + '</div>';
    if (on) {
      form += '<div class="mn-indent">' + moneyField('Amount', '10.00') +
        U.field({ label: 'Grace period', hint: 'HQ adds the fee the day after the grace period ends.', input: '<div class="mn-days">' + U.input({ value: '7', style: 'width:72px' }) + '<span>days</span></div>' }) +
        (st.passed ? '<div style="margin-top:16px">' + U.flash('attention', 'Spring 2027 dues’ grace period has ended, so they won’t get late fees. Late fees start with the next dues.') + '</div>'
          : '<p class="t-small muted" style="margin-top:16px">Spring 2027 dues are due Fri, Mar 19. Anyone who still owes them on Sat, Mar 27 gets a $10.00 late fee.</p>') + '</div>';
    }
    var green = function (size, cls) { return U.btn('Save changes', { v: 'primary', size: size, cls: cls, act: on && !st.passed ? 'rs:money-late-fees:overlay:confirm' : 'toast:Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, act: 'rs:money:tab:dues' }); };
    var b = bar2(ctx, green, cancel);
    var ov = st.overlay === 'confirm' ? confirm(ctx, { green: true, title: 'Turn on late fees?', text: 'From Sat, Mar 27, anyone who still owes Spring 2027 dues gets a $10.00 late fee.', affected: U.box({ body: U.row({ title: '14 members owe Spring 2027 dues now' }) }), btn: 'Turn on late fees', act: 'toast:Saved.' }) : '';
    return { nav: 'money', back: isD(ctx) ? null : 'Money', width: 'form', body: head(ctx, 'Late fees', 'For dues only. One-off fees and store orders never get late fees.') + '<div class="form">' + form + '</div>' + b.foot, actionBar: b.actionBar, overlay: ov, toast: st.toast };
  };

  /* ================= A budget (#129) ================= */
  // st.over ; st.overlay: delete | record | edit ; st.empty
  S.moneyBudget = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), b = st.over ? BUDGETS[1] : BUDGETS[0], over = b[2] > b[3];
    var entries = st.over ? [['Mar 11', 'Bowling night lanes', 'Events', 217], ['Feb 27', 'Pizza for the chapter meeting', 'Food', 118]] : [['Mar 6', 'Beach cleanup supplies', 'Supplies', 86.4], ['Feb 6', 'Park permit', 'Events', 131.1]];
    if (st.empty) entries = [];
    var bb = st.empty ? [b[0], b[1], 0, b[3]] : b;
    var table = entries.length ? '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th class="sticky-col">Date</th><th>What</th><th>Category</th><th class="r">Amount</th></tr></thead><tbody>' + entries.map(function (e) { return '<tr class="link" data-act="rs:money-budget:overlay:record"><td class="sticky-col nw">' + e[0] + '</td><td class="strong mn-what">' + esc(e[1]) + '</td><td class="nw">' + e[2] + '</td><td class="r">' + money(e[3]) + '</td></tr>'; }).join('') +
      '<tr class="tot"><td class="sticky-col strong">Total</td><td></td><td></td><td class="r strong">' + money(bb[2]) + '</td></tr></tbody></table>' + (d ? '' : '<span class="fade-edge"></span>') + '</div>' : U.emptyRow('Nothing spent yet.');
    var main = U.box({ body: budgetRow(bb, { link: false, top: false }) }) + '<div class="mn-gap"></div>' + U.box({ title: 'Spending', counter: entries.length, body: table });
    var title = '<h1 class="t-page">' + esc(b[0]) + '</h1><div class="ph-sub">' + b[1] + ' · Spring 2027 budget</div><div class="labels mn-labels">' + (bb[2] > bb[3] ? U.lbl('danger', 'Over budget') : U.lbl('success', 'Within budget')) + '</div>';
    var ov = '';
    if (st.overlay === 'delete') ov = confirm(ctx, { title: 'Delete ' + b[0] + '’s budget?', text: 'Its ' + entries.length + ' entries stay in the ledger, without a budget.', btn: 'Delete budget', act: 'toast:Deleted.' });
    if (st.overlay === 'record') ov = entryDialog(ctx, { out: true, over: false });
    if (st.overlay === 'edit') ov = budgetDialog(ctx, { edit: true });
    var leftK = bb[2] > bb[3] ? 'Over by' : 'Left', leftV = bb[2] > bb[3] ? '<span class="danger-text strong tnum">' + money(bb[2] - bb[3]) + '</span>' : '<span class="tnum">' + money(bb[3] - bb[2]) + '</span>';
    if (d) {
      var facts = U.box({ body: '<div class="fact-l"><span class="k">Budget</span><span class="tnum">' + money(bb[3]) + '</span></div><div class="fact-l"><span class="k">Spent</span><span class="tnum">' + money(bb[2]) + '</span></div><div class="fact-l"><span class="k">' + leftK + '</span>' + leftV + '</div><div class="fact-l"><span class="k">For</span><span><a href="#">' + esc(b[0]) + '</a></span></div>' });
      var side = '<div class="side">' + U.btn('Record spending', { v: 'primary', size: 'lg', full: true, act: 'rs:money-budget:overlay:record' }) + facts + '<div>' + U.btn('Edit budget', { v: 'invisible', icon: 'pencil', act: 'rs:money-budget:overlay:edit' }) + '</div>' + U.btn('Delete budget…', { v: 'danger-outline', size: 'md', act: 'rs:money-budget:overlay:delete' }) + '</div>';
      return { nav: 'money', body: '<div class="detail"><div>' + title + main + '</div>' + side + '</div>', overlay: ov, toast: st.toast };
    }
    return { nav: 'money', back: 'Money', body: title + '<div class="btn-row mn-btns">' + U.btn('Edit budget', { size: 'lg', icon: 'pencil', act: 'rs:money-budget:overlay:edit' }) + '</div>' + main +
      '<div style="margin-top:24px">' + U.btn('Delete budget…', { v: 'danger-outline', size: 'lg', act: 'rs:money-budget:overlay:delete' }) + '</div>', actionBar: U.btn('Record spending', { v: 'primary', size: 'bar', cls: 'grow', act: 'rs:money-budget:overlay:record' }), overlay: ov, toast: st.toast };
  };

  /* ================= The waiver as the approver sees it (Approvals, #85, designed in the permissions PR) ================= */
  // st.state: waiting | approved
  S.moneyProposal = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), ok = st.state === 'approved';
    var title = '<h1 class="t-page">Waive dues: Jordan Lee, $85.00</h1><div class="labels mn-labels">' + (ok ? U.lbl('success', 'Approved') : U.lbl('attention', 'Waiting for approval')) + '</div>' + (ok ? '<p class="t-small muted" style="margin-bottom:16px">Approved by you, just now</p>' : '');
    var facts = U.box({ body: U.fact('user', 'Proposed by <b>Maya Chen</b>, Mar 14 at 6:20 PM') + (ok ? '' : U.fact('clock', 'Waited 1 day')) + U.fact('user', 'Approver <b>Diego Flores</b>') + U.fact('key-round', 'Because of Waive dues', 'Given to Treasurer · Spring 2027 · needs approval') });
    var what = U.box({ title: 'What changes', body: '<div class="fact-l"><span class="k">Member</span><span>Jordan Lee</span></div><div class="fact-l"><span class="k">Dues</span><span>Spring 2027 dues</span></div><div class="fact-l"><span class="k">Owes now</span><span class="tnum">$95.00 in dues and fees</span></div><div class="fact-l"><span class="k">Waive</span><span class="tnum">$85.00, all of these dues</span></div><div class="fact-l"><span class="k">Reason</span><span>' + lockLine('Family emergency this term.') + '</span></div>' });
    if (d) {
      var side = '<div class="side">' + (ok ? '' : U.btn('Approve', { v: 'primary', size: 'lg', full: true, act: 'rs:money-proposal:state:approved' }) + U.btn('Reject', { size: 'lg', full: true })) + facts + '</div>';
      return { nav: 'approvals', body: '<div class="detail"><div>' + title + what + '</div>' + side + '</div>', toast: ok ? U.toast('Approved. Jordan Lee’s dues were waived.') : null };
    }
    return { nav: 'approvals', back: 'Approvals', body: title + facts + '<div class="mn-gap"></div>' + what, actionBar: ok ? '<span class="t-small muted">Approved by you, just now</span>' : U.btn('Approve', { v: 'primary', size: 'bar', cls: 'grow', act: 'rs:money-proposal:state:approved' }) + U.btn('Reject', { size: 'bar' }), toast: ok ? U.toast('Approved. Jordan Lee’s dues were waived.') : null };
  };

  var NAMES = { 'money-member': 'moneyMember', 'money-dues-form': 'moneyDuesForm', 'money-late-fees': 'moneyLateFees', 'money-budget': 'moneyBudget', 'money-proposal': 'moneyProposal' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
