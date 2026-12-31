/* Money: What I owe and its home block, the Treasurer's Money page (balances, dues and fees, late fees, ledger, budgets),
   a member's account, payments, fees and changed dues (DESIGN.md › Layout › Money).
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
  // Money › Who sees what: the tab's action is the green header button on tablet and desktop; on phones a full-width default
  // button under the title that names it (the list page pattern for a text action), never a bare plus.
  function headAction(ctx, text, icon, act) { return ctx.size !== 'phone' ? U.btn(text, { v: 'primary', size: 'lg', act: act }) : ''; }
  function underAction(ctx, text, act) { return ctx.size === 'phone' ? U.btn(text, { size: 'lg', full: true, act: act, cls: 'mn-under' }) : ''; }
  function bar2(ctx, green, other) { return { actionBar: isD(ctx) ? null : green('bar', 'grow') + (other ? other('bar') : ''), foot: isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + green('md') + (other ? other('md') : '') + '</div>' : '' }; }
  function moneyInp(v, o) { o = o || {}; return '<div class="inp mn-money' + (o.state ? ' ' + o.state : '') + (o.row ? ' row-w' : '') + '">' + (!v && o.ph ? '' : '<span class="pre">$</span>') + '<span class="v">' + (v ? '<span class="vt tnum">' + v + '</span>' : '<span class="ph-text">' + (o.ph || '') + '</span>') + '</span></div>'; }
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
  // A dialog that refuses, with one default Close button (Never more than owed).
  function refuse(ctx, title, text) {
    var close = U.btn('Close', { act: 'close-overlay', size: isD(ctx) ? 'md' : 'lg', attrs: { 'data-autofocus': '' } });
    return ctx.size !== 'phone' ? SCR.dialog(ctx, { title: title, body: '<p>' + text + '</p>', foot: close }) : SCR.sheet(ctx, { title: title, body: '<p>' + text + '</p>', foot: close, stack: true });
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
  // A row's "…" and its menu. key: the menu's name in st.menu; items: [text, icon, act, danger], '-' for a divider.
  function moreMenu(ctx, scr, st, key, label, items) {
    var open = String(st.menu) === key;
    return '<span class="menu-anchor r">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + label, size: bsz(ctx), act: 'rs:' + scr + ':menu:' + (open ? '' : key), attrs: { 'aria-haspopup': 'menu', 'aria-expanded': String(open) } }) + (open ? '<div class="popover menu open-in" role="menu" aria-label="More for ' + esc(label) + '">' + items.map(function (it) {
      return it === '-' ? '<div class="menu-div" role="separator"></div>' : '<a href="#" class="menu-item' + (it[3] ? ' danger' : '') + '" role="menuitem" data-act="rsm:' + scr + ':menu=|overlay=' + it[2] + '">' + I(it[1], 16) + esc(it[0]) + '</a>';
    }).join('') + '</div>' : '') + '</span>';
  }
  // h.of: the charge a payment or change is under, which a screen reader hears with it (it's indented under that charge on screen).
  function histRow(h, treasurer, sub) {
    var right = '<span class="mn-amt tnum' + (h.struck ? ' mn-struck' : h.pending ? ' muted' : '') + '">' + h.amt + '</span>';
    var more = treasurer && h.menu ? treasurer(h.menu, h.t + (h.of ? ' toward ' + h.of : '') + ', ' + h.date) : ''; // treasurer: draws that row's "…"
    var t = '<span class="mn-tl">' + esc(h.t) + (h.of ? '<span class="sr-only"> toward ' + esc(h.of) + '</span>' : '') + (h.lbl ? U.lbl(h.lbl[0], h.lbl[1]) : '') + '</span>';
    var extra = treasurer && h.reason ? lockLine(h.reason) + (h.note ? '<div class="row-meta">' + esc(h.note) + '</div>' : '') : '';
    return '<div class="row mn-row' + (sub ? ' mn-sub' : '') + '"><div class="row-main"><div class="row-title">' + t + '</div><div class="row-meta">' + h.date + (h.meta ? ' · ' + h.meta : '') + '</div>' + extra + '</div><div class="mn-end">' + right + more + '</div></div>';
  }
  // History: each charge, newest first, and under it, oldest first and indented, its changes and the payments toward it
  // (DESIGN.md › What I owe › History box: each payment is for one charge).
  function histRows(list, treasurer) {
    return list.map(function (c) {
      return histRow(c, treasurer) + (c.subs || []).map(function (h) { var x = {}; for (var k in h) x[k] = h[k]; x.of = x.of || c.t; return histRow(x, treasurer, true); }).join('');
    }).join('');
  }
  var PAID = ['success', 'Paid'];
  function pay(date, meta, amt, more) { var p = { t: 'Payment', date: date, meta: meta, amt: MINUS + amt }; for (var k in more || {}) p[k] = more[k]; return p; }

  // The signed-in member's (Alex Kim's) money, by state.
  function aliceItems(state) {
    var items = [
      { t: 'Spring 2027 dues', lbl: ['attention', 'Due soon'], meta: '$85.00 · $45.00 paid · Due Fri, Mar 19', metaShort: 'Fri, Mar 19', amt: '$40.00' },
      { t: 'Spring formal ticket', meta: 'Due Fri, Mar 26', amt: '$40.00' },
      { t: 'Chapter hoodie, M', meta: 'Store order 1042 · Pay on Venmo', metaShort: 'Store order 1042', amt: '$35.00', link: true, go: 'store-order' }
    ];
    if (state === 'overdue') items = [
      { t: 'Fall 2026 dues', lbl: ['danger', 'Overdue'], meta: 'Due Fri, Oct 16, 2026', metaShort: 'Fri, Oct 16, 2026', amt: '$85.00' },
      { t: 'Late fee', lbl: ['danger', 'Overdue'], meta: 'Fall 2026 dues not paid by Fri, Oct 23, 2026', metaShort: 'Fall 2026 dues', amt: '$10.00' }
    ].concat(items);
    if (state === 'undated') items = [{ t: 'Chapter photo', lbl: ['attention', 'Due soon'], meta: 'Due now', amt: '$15.00' }].concat(items); // added today, with no due date
    if (state === 'store') items = [items[2]];
    if (state === 'changed') items = items.slice(1);
    return items;
  }
  var ALEX_TOTAL = { changed: '$75.00', default: '$115.00', overdue: '$210.00', undated: '$130.00', store: '$35.00' };
  var FALL = { t: 'Fall 2026 dues', date: 'Mon, Aug 31, 2026', meta: 'Actives', amt: '$85.00' };
  var FALL_PAID = { t: 'Fall 2026 dues', date: 'Mon, Aug 31, 2026', meta: 'Actives', amt: '$85.00', lbl: PAID, subs: [pay('Fri, Sep 18, 2026', 'Recorded by Maya Chen · Cash', '$85.00')] };
  // This term's charges and last term's, newest first.
  var TICKET = { t: 'Spring formal ticket', date: 'Mon, Mar 8', amt: '$40.00' };
  var SPRING = { t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00', subs: [pay('Tue, Mar 2', 'Recorded by Maya Chen · Venmo', '$45.00')] };
  var ALEX_HIST = [TICKET, SPRING, FALL_PAID];
  var ALEX_HIST_OVERDUE = [TICKET, SPRING, { t: 'Late fee', date: 'Sat, Oct 24, 2026', meta: 'For Fall 2026 dues', amt: '$10.00' }, FALL];
  var ALEX_HIST_UNDATED = [{ t: 'Chapter photo', date: 'Mon, Mar 15', amt: '$15.00' }].concat(ALEX_HIST);
  // Changed to $45.00, so the $45.00 paid covers them: the dues read Paid.
  var ALEX_HIST_CHANGED = [TICKET, { t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00', lbl: PAID,
    subs: [pay('Tue, Mar 2', 'Recorded by Maya Chen · Venmo', '$45.00'), { t: 'Dues changed', date: 'Wed, Mar 10', meta: '$85.00 to $45.00', amt: MINUS + '$40.00' }] }, FALL_PAID];
  var HISTS = { changed: ALEX_HIST_CHANGED, overdue: ALEX_HIST_OVERDUE, undated: ALEX_HIST_UNDATED };
  // What "Show earlier" adds under the history: the terms before last (placeholder).
  var EARLIER = [
    { t: 'Spring 2026 dues', date: 'Mon, Jan 26, 2026', meta: 'Actives', amt: '$85.00', lbl: PAID, subs: [pay('Fri, Feb 13, 2026', 'Recorded by Maya Chen · Cash', '$85.00')] }
  ];

  function toPayBox(ctx, items, o) {
    // The total still owed in the header's aside at every width, so "how much?" is answered before any row, and never twice.
    return U.box({ title: 'To pay', counter: items.length, aside: '<span class="tnum strong mn-aside-amt">' + o.total + '</span>', body: items.map(function (it) { return payRow(it); }).join('') });
  }
  // Desktop's right column on What I owe (DESIGN.md › What I owe › Payment details).
  // late: a late fee is owed, so it says a late fee is paid on its own.
  function howToPay(total, late, store) {
    return U.box({ title: 'Payment details', body: '<div class="fact-l"><span class="k">Dues and fees</span><span class="tnum strong">' + total + '</span></div><div class="fact-l"><span class="k">Pay to</span><span>' + esc(nm('mc')) + '</span></div>' +
      '<div class="fact-l"><span class="k">Venmo</span><span class="mn-code"><span class="t-mono">@apo-sdsu</span>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy Venmo account', size: 'sm', act: 'toast:Copied.' }) + '</span></div>' +
      '<p class="t-small muted mn-howto-in">Say what each payment is for. ' + (late ? 'A late fee is paid on its own: paying the dues doesn’t cover it. ' : '') + 'Payments show here once they’re recorded.' + (store ? ' Pay for a store order from its own page.' : '') + '</p>' });
  }

  /* ================= What I owe (member) ================= */
  // st.state: default | overdue | changed | none | loading | failed | store
  // A test data set's own value (js/testdata.js), or Typical's.
  function td(key, typical) { return window.TD ? TD.get(key, typical) : typical; }
  S.owe = function (ctx, st) {
    st = st || {};
    // A test data set's own items, total and history (owe.items, owe.total, owe.hist); none owed is the empty state.
    var tdItems = !st.state ? td('owe.items', null) : null, tdHist = tdItems ? td('owe.hist', null) : null;
    var s = st.state || (tdItems && !tdItems.length ? 'none' : 'default'), body;
    var gap = '<div class="mn-gap"></div>';
    if (s === 'loading') body = U.box({ title: 'To pay', body: U.skelRows(3) }) + gap + U.box({ title: 'History', body: U.skelRows(3) });
    else if (s === 'failed') body = U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rs:owe:state:default' }) + '</div>' });
    // Nothing owed: the empty state, History still under it ("Nothing yet this term or last." when it's empty).
    else if (s === 'none') body = U.box({ title: 'To pay', body: U.empty({ icon: 'wallet', title: 'Nothing to pay' }) }) +
      gap + U.box({ title: 'History', body: tdHist && !tdHist.length ? U.emptyRow('Nothing yet this term or last.') : histRows(tdHist || [{ t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00', lbl: PAID, subs: [pay('Fri, Mar 12', 'Recorded by Maya Chen · Cash', '$85.00')] }, FALL_PAID]) });
    else {
      var items = tdItems || aliceItems(s), tot = tdItems ? td('owe.total') : ALEX_TOTAL[s] || ALEX_TOTAL.default;
      var hist = U.box({ title: 'History', body: histRows((tdHist || (HISTS[s] || ALEX_HIST)).concat(st.earlier ? EARLIER : [])) + (st.earlier ? '' : '<div class="row mn-earlier">' + U.btn('Show earlier', { v: 'invisible', size: bsz(ctx), full: true, act: 'rs:owe:earlier:true' }) + '</div>') });
      // Summary column (DESIGN.md › Page patterns › Summary column): Payment details beside the list (above it on phones).
      var isStore = function (it) { return /^Store order/.test(it.meta || ''); }, owedOnly = items.filter(function (it) { return !isStore(it); }),
        // Dues and fees only: a store order is paid from its own page. Each row says when it's due.
        dfTot = '$' + owedOnly.reduce(function (n, it) { return n + (+String(it.amt).replace(/[^\d.]/g, '') || 0); }, 0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return { nav: 'owe', body: head(ctx, 'What I owe') + SCR.summaryCols(ctx, toPayBox(ctx, items, { total: tot }) + (s === 'store' ? '' : gap + hist), s === 'store' ? [] : [howToPay(dfTot, items.some(function (it) { return it.t === 'Late fee'; }), items.some(isStore))], false, 'Payment details'), toast: st.toast };
    }
    return { nav: 'owe', body: head(ctx, 'What I owe') + col(body), toast: st.toast };
  };

  /* ================= The home block ================= */
  // st.owe: default | many | none | loading | failed
  function homeBlock(ctx, st) {
    st = st || {};
    var tdItems = window.TD && !st.owe ? TD.get('owe.items', null) : null; // a test data set's own (js/testdata.js)
    var s = st.owe || (st.empty || st.owesNothing || (tdItems && !tdItems.length) ? 'none' : st.loading ? 'loading' : 'default');
    var see = '<a href="#" data-go="owe">See all</a>', body;
    if (s === 'loading') body = U.skelRows(2);
    else if (s === 'failed') body = '<div style="padding:12px 16px">' + U.flash('danger', 'Couldn’t load what you owe.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'md', act: 'toast:Loaded.' }) + '</div>' }) + '</div>';
    else if (s === 'none') body = U.emptyRow('Nothing to pay.');
    else {
      var items = tdItems || aliceItems(s === 'many' ? 'overdue' : 'default'), shown = items.slice(0, 3);
      body = shown.map(function (it) { return payRow(it, { narrow: true, allLinks: true, go: 'owe' }); }).join('') +
        (items.length > 3 ? U.row({ title: '<span class="muted" style="font-weight:400">' + (items.length - 3) + ' more</span>', link: true, go: 'owe' }) : '') +
        totalRow('Total', tdItems ? TD.get('owe.total') : s === 'many' ? '$210.00' : '$115.00');
    }
    return U.box({ title: 'What I owe', aside: s === 'loading' || s === 'failed' ? '' : see, body: body, cls: 'mn-home' });
  }
  // owers: Balances's rows; termOwed: what one member still owes of this term's dues and fees (an earlier term's debt left out).
  window.MONEY = { homeBlock: homeBlock, owers: function () { return td('money.owers', OWERS); }, termOwed: function (id) { return termOwed(td('money.owers', OWERS).filter(function (r) { return r[0] === id; })[0]); } };
  function earlierOwed(r) { return r && /2026/.test(r[5]) ? 95 : 0; } // Fall 2026 dues and their late fee
  function termOwed(r) { return r ? r[2] + r[3] - earlierOwed(r) : 0; }

  /* ================= The Money page ================= */
  var OWERS = [
    ['nw', 'Active', 170, 10, 0, 'Fri, Oct 16, 2026', 'danger'], ['lp', 'Potential New Member', 120, 40, 0, 'Fri, Mar 19', 'attention'], ['pr', 'Active', 85, 0, 40, 'Fri, Mar 19', 'attention'],
    ['jl', 'Active', 55, 40, 28, 'Fri, Mar 19', 'attention'], ['ak', 'Active', 40, 40, 35, 'Fri, Mar 19', 'attention'], ['mb', 'Active', 85, 0, 15, 'Fri, Mar 19', 'attention'],
    ['ed', 'Potential New Member', 60, 0, 0, 'Fri, Mar 19', 'attention'], ['en', 'Active', 0, 40, 0, 'Fri, Mar 26', '']
  ];
  function tabsFor(ctx, cur, role, nobody, past) {
    var all = [['owes', 'Balances', nobody ? 0 : past ? 1 : td('money.owers', OWERS).length], ['dues', 'Dues and fees'], ['ledger', 'Ledger'], ['budgets', 'Budgets']];
    if (role === 'viewer') return '';
    return '<div class="bleed">' + U.tabs(all.map(function (t) { return { t: t[1], n: t[2], cur: t[0] === cur, act: 'rs:money:tab:' + t[0] }; })) + '</div>' + (ctx.size === 'phone' ? '<div style="height:16px"></div>' : '');
  }
  var ACTION = { owes: ['Record payment', 'plus', 'rs:money:overlay:pay'], dues: ['Add fee', 'plus', 'rs:money:overlay:fee'], ledger: ['Add entry', 'plus', 'rs:money:overlay:entry'], budgets: ['New budget', 'plus', 'rs:money:overlay:budget'] };

  // o: { n (filters on), open (the panel), pop (the popover, tablet and desktop), after (what follows Filter in the row) }
  function searchRow(ctx, ph, chips, o) {
    o = o || {};
    var b = isD(ctx) ? '' : ' lg';
    var fb = '<button type="button" class="btn' + b + (o.open ? ' is-open' : '') + '" aria-haspopup="dialog" aria-expanded="' + !!o.open + '" data-act="rsm:money:overlay=' + (o.open ? '' : 'filter') + '|fsel=">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (o.n ? U.counter(o.n) : '') + '</button>';
    return '<div class="searchrow mn-search">' + U.input({ icon: 'search', ph: ph, cls: 'grow' }) + '<span class="menu-anchor r ro-fanchor">' + fb + (o.pop || '') + '</span>' + (o.after || '') + '</div>' +
      (chips ? '<div class="chips">' + chips + '<a href="#" data-act="' + MN_CLEAR + '">Clear filters</a></div>' : '');
  }
  /* Balances's Filter (DESIGN.md › Money › Balances; Components › Filter panel): "Status" (a select) and "Overdue only"
     (a checkbox). Tablet and desktop: a 360px popover 4px under the Filter button, right-aligned to it, applying as it changes, with
     "Clear all" a link at its bottom. Phones: a sheet with "Clear all" and a green "Show 5 members". st.overlay 'filter' opens it;
     st.fsel opens the Status list; st.fStatus (a status) and st.overdue (or st.filtered, older frames) are the filters. */
  var MN_STATUSES = ['Active', 'Potential New Member', 'Associate', 'Alumni'];
  var MN_CLEAR = 'rsm:money:fStatus=|overdue=false|filtered=false|fsel=';
  function owesFilters(st) { return { status: st.fStatus || '', overdue: !!(st.overdue || (st.filtered && st.overdue == null)) }; }
  function owesRows(f) { return td('money.owers', OWERS).filter(function (r) { return (!f.status || r[1] === f.status) && (!f.overdue || r[6] === 'danger'); }); }
  function owesFilterBody(ctx, st, f) {
    var open = !!st.fsel, cur = f.status || 'Any status';
    var items = open ? '<div class="popover menu open-in sel-menu" role="listbox" aria-label="Status">' + ['Any status'].concat(MN_STATUSES).map(function (t) {
      var on = t === cur;
      return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + on + '" data-act="rsm:money:fStatus=' + (t === 'Any status' ? '' : t) + '|fsel="><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(t) + '</span></a>';
    }).join('') + '</div>' : '';
    var sel = '<span class="sel-anchor"><button type="button" class="inp select selbtn' + (open ? ' focus' : '') + '" aria-haspopup="listbox" aria-expanded="' + open + '" aria-label="Status" data-act="rs:money:fsel:' + !open + '"><span class="v"><span class="vt">' + esc(cur) + '</span></span>' + I('chevron-down', 16) + '</button>' + items + '</span>';
    return U.field({ label: 'Status', input: sel }) + '<div style="margin-top:8px">' + U.check(f.overdue, 'Overdue only', null, 'rsm:money:overdue=' + !f.overdue + '|filtered=false|fsel=') + '</div>';
  }
  function owesFilterPanel(ctx, st, f, n) {
    if (ctx.size !== 'phone') return '<div class="popover menu open-in ro-fpop" role="dialog" aria-label="Filter members">' + owesFilterBody(ctx, st, f) + '<div style="margin-top:16px"><a href="#" data-act="' + MN_CLEAR + '">Clear all</a></div></div>';
    return SCR.sheet(ctx, { title: 'Filter members', body: owesFilterBody(ctx, st, f), foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: MN_CLEAR }) + U.btn('Show ' + n + (n === 1 ? ' member' : ' members'), { v: 'primary', size: 'lg', cls: 'grow', act: 'rsm:money:overlay=|fsel=', attrs: { style: 'flex:1' } }), cls: 'tall' });
  }
  function whoOwes(ctx, st) {
    var d = isD(ctx), sel = st.show || 'owe';
    var f = owesFilters(st), nOn = (f.status ? 1 : 0) + (f.overdue ? 1 : 0);
    var rows = owesRows(f), mc = td('money.counts', null); // a test data set's own (js/testdata.js)
    // An earlier term (st.past: Fall 2026) shows only what's still owed from that term.
    if (st.past) rows = [['nw', 'Active', 85, 10, 0, 'Fri, Oct 16, 2026', 'danger']];
    // st.recorded: Jordan's $55.00 toward his dues was just recorded, so the ticket and the store order are what's left.
    if (st.recorded) rows = rows.map(function (r) { return r[0] === 'jl' ? ['jl', r[1], 0, r[3], r[4], 'Fri, Mar 26', ''] : r; }).sort(function (a, b) { return b[2] + b[3] + b[4] - a[2] - a[3] - a[4]; });
    var nomatch = nOn > 0 && !rows.length;
    if (!nOn && !rows.length) st.nobody = true;
    // Every member who owes, on one page at every width (DESIGN.md › Balances › Rows; How a list loads more, rule A)
    var shownRows = rows;
    // Paid up and Everyone: people who were charged this term and owe nothing now (a sample of them).
    var PAID_ROWS = [['am', 'Active'], ['df', 'Active'], ['hp', 'Active'], ['mc', 'Active'], ['sg', 'Active'], ['zm', 'Potential New Member']].map(function (p) { return [p[0], p[1], 0, 0, 0, '', '']; });
    if (sel === 'paid') shownRows = PAID_ROWS; else if (sel === 'all') shownRows = shownRows.concat(PAID_ROWS);
    var sum = function (i) { return rows.reduce(function (a, r) { return a + r[i]; }, 0); };
    var cell = function (v) { return v ? money(v) : DASH; };
    // DESIGN.md › Balances: a table on tablets and desktop (the narrower arrangement on tablets), rows on phones.
    var narrow = ctx.size === 'tablet';
    // What each amount is for, oldest due first, store orders last.
    var whatFor = function (r) {
      var list = [];
      if (r[0] === 'nw' && r[2]) list.push(['Fall 2026 dues', 85], ['Late fee for Fall 2026 dues', r[3]]);
      if (r[2] - (r[0] === 'nw' ? 85 : 0) > 0) list.push(['Spring 2027 dues', r[2] - (r[0] === 'nw' ? 85 : 0)]);
      if (r[3] && r[0] !== 'nw') list.push(['Spring formal ticket', r[3]]);
      if (r[4]) list.push(['Store order: Chapter hoodie, M', r[4]]);
      return list.map(function (x) { return list.length > 1 ? esc(x[0]) + '&nbsp;·&nbsp;' + money(x[1]) : esc(x[0]); });
    };
    var forList = function (items) { return items.length ? '<ul class="mn-for">' + items.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : ''; };
    var dueLine = function (r) {
      if (!r[5]) return '';
      return '<div class="t-small">' + (r[6] ? '<span class="mn-due">' + U.lbl(r[6], r[6] === 'danger' ? 'Overdue' : 'Due soon') + r[5] + '</span>' : '<span class="muted">Due ' + r[5] + '</span>') + '</div>';
    };
    var tr = shownRows.map(function (r) {
      var owes = r[2] + r[3] + r[4];
      var who = '<span class="who">' + U.av(M(r[0]), 24) + '<span class="strong">' + esc(nm(r[0])) + '</span></span>';
      var open = '<tr class="link' + (st.hitRow === r[0] ? ' fl-hit' : '') + '" data-go="money-member">';
      var what = '<td>' + (forList(whatFor(r)) || DASH) + '</td>';
      if (narrow) return open + '<td>' + who + dueLine(r) + '<div class="t-small muted">' + r[1] + '</div></td><td class="r strong">' + cell(owes) + '</td>' + what + '</tr>';
      return open + '<td>' + who + '</td><td class="r strong">' + cell(owes) + '</td><td class="nw"><span class="mn-due">' + (r[5] || DASH) + (r[6] ? U.lbl(r[6], r[6] === 'danger' ? 'Overdue' : 'Due soon') : '') + '</span></td>' + what + '<td>' + r[1] + '</td></tr>';
    }).join('');
    var total = sum(2) + sum(3) + sum(4);
    var phoneRows = shownRows.map(function (r) {
      var owes = r[2] + r[3] + r[4], items = whatFor(r);
      var shown = items.length > 2 ? items.slice(0, 2).concat('and ' + (items.length - 2) + ' more') : items;
      return '<a href="#" class="mn-owes" data-go="money-member">' + U.av(M(r[0]), 40) + '<div class="mn-main"><div class="strong">' + esc(nm(r[0])) + '</div><div class="t-small muted">' + forList(shown) + '</div>' + dueLine(r) + '</div><span class="amt">' + cell(owes) + '</span></a>';
    }).join('') + (sel === 'paid' ? '' : '<div class="mn-owes tot"><span>Total</span><span class="tnum">' + cell(total) + '</span></div>');
    // The tab says how many owe, so the closed select has no count (its list has one beside each choice).
    var showSel = U.input({ value: { owe: 'Owe', paid: 'Paid up', all: 'Everyone' }[sel], select: true, cls: 'mn-show', aria: 'Show' });
    var nShown = sel === 'owe' ? rows.length : sel === 'paid' ? (mc ? mc.paid : 76) : mc ? mc.all : 84, btnS = isD(ctx) ? 'md' : 'lg';
    // While the totals are hidden, Download CSV is here: the table it exports is still on the page.
    var after = st.loading || st.failed ? '' : showSel + '<span class="btn-row mn-acts">' + (rows.length && !st.nobody ? U.btn('Copy emails', { size: btnS, icon: 'copy', act: 'toast:Copied ' + nShown + ' emails.' }) : '') + (ctx.size !== 'phone' && st.sumHidden ? U.btn('Download CSV', { size: btnS, icon: 'download', act: 'toast:Downloaded who-owes-spring-2027.csv.' }) : '') + '</span>';
    var sortBtn = function (label, on) { return '<button class="sort' + (on ? ' on' : '') + '" type="button">' + label + ' ' + I(on ? 'arrow-down' : 'arrow-up-down', 16) + '</button>'; };
    var heads = narrow ? '<th><span style="margin-right:12px">' + sortBtn('Member') + '</span>' + sortBtn('Next due') + '</th><th class="r">' + sortBtn('Balance due', true) + '</th><th>Description</th>'
      : '<th>' + sortBtn('Member') + '</th><th class="r">' + sortBtn('Balance due', true) + '</th><th>' + sortBtn('Next due') + '</th><th>Description</th><th>' + sortBtn('Status') + '</th>';
    var table;
    if (st.failed) table = U.flash('danger', 'Couldn’t load balances.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rs:money:failed:' }) + '</div>' });
    else if (st.loading) table = ctx.size === 'phone' ? U.skelRows(5) : '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + heads + '</tr></thead></table></div>' + U.skelRows(5);
    else if (st.nobody) table = U.emptyRow('No balances due.');
    else if (nomatch) table = U.empty({ icon: 'search', title: 'No results.', btn: U.btn('Clear filters', { size: bsz(ctx), act: MN_CLEAR }) });
    else if (ctx.size === 'phone') table = phoneRows;
    else table = '<div class="tbl-wrap"><table class="tbl mn-owetbl"><thead><tr>' + heads + '</tr></thead><tbody>' + tr +
      (sel === 'paid' ? '' : '<tr class="tot"><td class="strong">Total</td><td class="r strong">' + cell(total) + '</td><td></td>' + (narrow ? '' : '<td></td><td></td>') + '</tr>') + '</tbody></table></div>';
    // The tab, the Total row and the summary say how many owe and how much. The box says how many it lists only once that isn't the tab's number.
    var count = !st.loading && !st.failed && !nomatch && (nOn || sel !== 'owe') ? nShown + (nShown === 1 ? ' member' : ' members') : '';
    var chip = function (k, v, act) { return '<button type="button" class="chip" aria-label="Remove filter: ' + esc((k ? k + ' ' : '') + v) + '" data-act="' + act + '">' + (k ? esc(k) + ' ' : '') + '<b>' + esc(v) + '</b>' + I('x', 16) + '</button>'; };
    var chips = (f.status ? chip('Status', f.status, 'rsm:money:fStatus=') : '') + (f.overdue ? chip('', 'Overdue only', 'rsm:money:overdue=false|filtered=false') : '');
    var fOpen = st.overlay === 'filter';
    return searchRow(ctx, 'Search members', chips, { n: nOn, open: fOpen, after: after, pop: fOpen && ctx.size !== 'phone' ? owesFilterPanel(ctx, st, f, rows.length) : '' }) +
      U.box({ title: count, label: 'Balances', body: table }) +
      ''; // every member who owes, on one page at every width (Page patterns › How a list loads more, rule A)
  }

  // What each account type owes: its own amount, or the one of the type it builds on (DESIGN.md › Setting dues › Amounts).
  var DUES_OWN = { now: { act: '85.00', pnm: '120.00', asc: '0.00' }, 'new': { act: '85.00', pnm: '120.00', asc: '0.00' }, edit: { act: '90.00', pnm: '120.00', asc: '0.00', leave: '0.00' }, empty: { act: '85.00', pnm: '120.00', asc: '0.00', bad: '50.00' } };
  var DUES_GROUP = { act: 'actives', pnm: 'PNMs', asc: 'associates', half: 'half actives', leave: 'on leave of absence', bad: 'in bad standing', alu: 'alumni' };
  // none: the types drawn with no members, for the change that affects nobody
  function duesOf(own, none) {
    var out = {};
    return U.ATYPES.map(function (t) {
      var up = U.atAbove(t[0]), amt = own[t[0]] || '', from = '';
      for (var i = 0; amt === '' && i < up.length; i++) { amt = own[up[i]] || ''; from = up[i]; }
      var d = { id: t[0], name: t[1], plural: t[2], members: none && none[t[0]] ? 0 : t[3], own: own[t[0]] || '', amt: amt, from: amt === '' ? '' : from, parent: up[0] || '' };
      out[t[0]] = d;
      return d;
    });
  }
  // How many of each type have paid in full: 77 of the 84, and nobody once dues are just set, except a type that owes $0.00.
  var PAID_FULL = { act: 47, pnm: 16, asc: 3, half: 6, leave: 3, bad: 2 };
  function duesBoxRow(d, st) {
    var paid = U.atMembers(d.members) + (d.amt === '' ? '' : ' · ' + (Number(d.amt) === 0 || !st.fresh ? PAID_FULL[d.id] : 0) + ' paid in full' + (d.id === 'act' && !st.fresh ? ' · 2 with changed dues' : ''));
    var right = d.amt === '' ? '<span class="muted">No dues</span>' : '<div class="mn-damt"><span class="mn-amt tnum">$' + d.amt + '</span>' + (d.from ? '<div class="t-small muted">from ' + U.esc(U.atype(d.from)[2]) + '</div>' : '') + '</div>';
    return U.row({ title: U.esc(d.plural), meta: paid, right: right });
  }
  function duesTab(ctx, st) {
    if (st.loading) return '<div class="stack">' + ['Spring 2027 dues', 'Late fees', 'One-off fees'].map(function (t) { return U.box({ title: t, body: U.skelRows(t === 'Late fees' ? 1 : 3) }); }).join('') + '</div>';
    var term = ''; // the term is in the page title (DESIGN.md › Page patterns › The period in the title)
    var dues = st.none ? U.box({ title: 'Spring 2027 dues', body: U.empty({ icon: 'banknote', title: 'No dues for Spring 2027 yet', text: 'Set what each account type owes and when it’s due.', btn: U.btn('Set dues', { size: bsz(ctx), act: 'rs:money-dues-form:mode:new' }) }) })
      : U.box({ title: 'Spring 2027 dues', aside: '<span class="t-small muted">Due Fri, Mar 19</span>' + U.btn('Edit', { size: 'sm', act: 'rs:money-dues-form:mode:edit' }), body: duesOf(DUES_OWN.now).map(function (d) { return duesBoxRow(d, st); }).join('') });
    var late = U.box({ body: U.row({ title: 'Late fees', meta: st.lateOn ? '$10.00 for dues still owed 7 days after they’re due' : 'Off', link: true, act: 'rs:money-late-fees:on:' + (st.lateOn ? 'true' : 'false') }) });
    // st.noTicket: before the Spring formal ticket is added (DESIGN.md › Add fee); st.photo: with a fee nobody has paid yet, which can
    // be removed; st.fresh: dues just set, nobody has paid yet. st.menu: the fee whose "…" is open.
    var feeList = [['Chapter photo', '$15.00 each · 12 members · Due Fri, Apr 9', 'removefee'], ['Spring formal ticket', '$40.00 each · 23 members · 19 paid in full · Due Fri, Mar 26', 'removefeepaid'], ['Retreat bus fee', '$10.00 each · 31 members · 31 paid in full · Due Fri, Apr 2', 'removefeepaid']].filter(function (x) { return x[0] === 'Chapter photo' ? st.photo : !(x[0] === 'Spring formal ticket' && st.noTicket); });
    var fees = U.box({ title: 'One-off fees', cls: st.menu ? 'ev-ovf' : '', counter: st.noFees ? 0 : feeList.length, body: st.noFees ? U.emptyRow('No one-off fees this term.') :
      feeList.map(function (f, i) { return '<div class="row"><div class="row-main"><div class="row-title">' + f[0] + '</div><div class="row-meta">' + f[1] + '</div></div>' + moreMenu(ctx, 'money', st, 'fee' + i, f[0], [['Edit fee', 'pencil', 'editfee'], '-', ['Remove fee…', 'trash-2', f[2], true]]) + '</div>'; }).join('') });
    return col(term + '<div class="stack">' + dues + late + fees + '</div>');
  }

  var LEDGER = [
    ['Mar 12', 'Spring formal venue deposit', 'Events', '', 0, 600], ['Mar 11', 'Bowling night lanes', 'Events', 'Fellowship Committee', 0, 217], ['Mar 9', 'Bake sale', 'Fundraising', '', 342.5, 0], ['Mar 6', 'Beach cleanup supplies', 'Supplies', 'Service Committee', 0, 86.4], ['Mar 4', 'Workshop handouts', 'Supplies', 'VP Leadership', 0, 40],
    ['Mar 2', 'Dues deposited for February', 'Dues', '', 1275, 0], ['Feb 27', 'Pizza for the chapter meeting', 'Food', 'Fellowship Committee', 0, 118], ['Feb 20', 'National fees', 'National fees', '', 0, 450],
    ['Feb 14', 'Valentine’s grams', 'Fundraising', '', 522.5, 0], ['Feb 6', 'Park permit', 'Events', 'Service Committee', 0, 131.1]
  ];
  function ledgerTable(ctx, rows, o) {
    o = o || {};
    var d = isD(ctx);
    var inS = rows.reduce(function (a, r) { return a + r[4]; }, 0), outS = rows.reduce(function (a, r) { return a + r[5]; }, 0);
    if (o.sums) { inS = o.sums[0]; outS = o.sums[1]; }
    // Phones and tablets: one signed Amount column (DESIGN.md › Ledger › Columns). Phones: two columns, the date, category and budget under Description.
    if (!d) {
      var signed = function (v) { return (v < 0 ? MINUS : '') + money(Math.abs(v)); };
      if (ctx.size === 'phone') return { inS: inS, outS: outS, html: '<div class="tbl-wrap"><table class="tbl mn-two"><thead><tr><th><span style="margin-right:12px">Description</span><button class="sort on" type="button">Date ' + I('arrow-down', 16) + '</button></th><th class="r"><button class="sort" type="button">Amount ' + I('arrow-up-down', 16) + '</button></th></tr></thead><tbody>' + rows.map(function (r) {
        return '<tr class="link" data-act="rs:money:overlay:editentry"><td><div class="mn-note strong">' + esc(r[1]) + '</div><div class="t-small muted">' + [r[0], o.cat ? '' : r[2], r[3] ? esc(r[3]) : ''].filter(Boolean).join(' · ') + '</div></td><td class="r nw tnum">' + signed(r[4] - r[5]) + '</td></tr>';
      }).join('') + '<tr class="tot"><td class="strong">Total</td><td class="r strong nw tnum">' + signed(inS - outS) + '</td></tr></tbody></table></div>' };
      var trP = rows.map(function (r) {
        return '<tr class="link' + (o.panel != null && +o.panel === LEDGER.indexOf(r) ? ' dp-on' : '') + '" data-act="' + (ctx.size === 'phone' ? 'rs:money:overlay:editentry' : 'panel:money:' + LEDGER.indexOf(r)) + '"><td class="sticky-col nw">' + r[0] + '</td><td class="strong"><div class="mn-note mn-txt">' + esc(r[1]) + '</div></td><td class="r nw tnum">' + signed(r[4] - r[5]) + '</td><td class="nw">' + r[2] + '</td><td class="nw">' + (r[3] ? esc(r[3]) : DASH) + '</td></tr>';
      }).join('');
      return { inS: inS, outS: outS, html: '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th class="sticky-col"><button class="sort on" type="button">Date ' + I('arrow-down', 16) + '</button></th><th>Description</th><th class="r"><button class="sort" type="button">Amount ' + I('arrow-up-down', 16) + '</button></th><th>Category</th><th>Budget</th></tr></thead><tbody>' + trP +
        '<tr class="tot"><td class="sticky-col strong">Total</td><td></td><td class="r strong tnum">' + signed(inS - outS) + '</td><td></td><td></td></tr></tbody></table><span class="fade-edge"></span></div>' };
    }
    var tr = rows.map(function (r) {
      return '<tr class="link' + (o.panel != null && +o.panel === LEDGER.indexOf(r) ? ' dp-on' : '') + '" data-act="' + (ctx.size === 'phone' ? 'rs:money:overlay:editentry' : 'panel:money:' + LEDGER.indexOf(r)) + '"><td class="sticky-col nw">' + r[0] + '</td><td class="strong mn-what">' + esc(r[1]) + '</td><td class="nw">' + r[2] + '</td><td class="nw">' + (r[3] ? esc(r[3]) : DASH) + '</td><td class="r">' + (r[4] ? money(r[4]) : DASH) + '</td><td class="r">' + (r[5] ? money(r[5]) : DASH) + '</td>' + (d ? '<td class="nw">Maya Chen</td>' : '') + '</tr>';
    }).join('');
    return { inS: inS, outS: outS, html: '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th class="sticky-col"><button class="sort on" type="button">Date ' + I('arrow-down', 16) + '</button></th><th>Description</th><th>Category</th><th>Budget</th><th class="r"><button class="sort" type="button">In ' + I('arrow-up-down', 16) + '</button></th><th class="r"><button class="sort" type="button">Out ' + I('arrow-up-down', 16) + '</button></th>' + (d ? '<th>Recorded by</th>' : '') + '</tr></thead><tbody>' + tr +
      '<tr class="tot"><td class="sticky-col strong">Total</td><td></td><td></td><td></td><td class="r strong">' + money(inS) + '</td><td class="r strong">' + money(outS) + '</td>' + (d ? '<td></td>' : '') + '</tr></tbody></table>' + (d ? '' : '<span class="fade-edge"></span>') + '</div>' };
  }
  function ledgerTab(ctx, st) {
    // st.dates: From and To changed to Feb 1 and Feb 28, so the title drops its term. st.filtered: a category chosen (st.cat, or
    // Fundraising). st.long: more entries than one page holds.
    var cat = st.cat || 'Fundraising', d = isD(ctx), rows = LEDGER.filter(function (r) { return (!st.filtered || r[2] === cat) && (!st.dates || r[0].indexOf('Feb') === 0); });
    var from = st.dates ? 'Mon, Feb 1' : 'Tue, Jan 26', to = st.dates ? 'Sun, Feb 28' : 'Fri, May 14', clear = 'rsm:money:filtered=false|dates=false|cat=', nomatch = (st.filtered || st.dates) && !rows.length;
    var dlAct = 'toast:Downloaded ledger-' + (st.dates ? '2027-02-01-to-2027-02-28' : '2027-01-26-to-2027-05-14') + '.csv.';
    // Tablet and desktop: the inline filter row; phones: Filter filling the row and Download CSV as an icon button.
    var dl = st.empty || nomatch ? '' : ctx.size === 'phone' ? U.btn('', { v: 'icon', icon: 'download', aria: 'Download CSV', size: 'lg', cls: 'mn-dl', act: dlAct }) : U.btn('Download CSV', { icon: 'download', size: d ? 'md' : 'lg', act: dlAct });
    var tools = ctx.size !== 'phone' ? '<div class="mn-ltools">' + U.field({ label: 'From', inp: { value: from } }) + U.field({ label: 'To', inp: { value: to } }) + U.field({ label: 'Category', inp: { value: st.filtered ? cat : 'All categories', select: true } }) + (d && (st.dates || st.filtered) ? '<a href="#" class="mn-lclear" data-act="' + clear + '">Clear filters</a>' : '') + '<span class="grow"></span>' + dl + '</div>' + (!d && (st.dates || st.filtered) ? '<div class="chips"><a href="#" data-act="' + clear + '">Clear filters</a></div>' : '')
      : '<div class="mn-ptools"><button type="button" class="btn lg" data-act="rs:money:overlay:lfilter">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (st.filtered || st.dates ? U.counter((st.filtered ? 1 : 0) + (st.dates ? 1 : 0)) : '') + '</button>' + dl + '</div>' +
        (st.filtered || st.dates ? '<div class="chips">' + (st.dates ? '<button type="button" class="chip" aria-label="Remove filter: Dates Feb 1 – Feb 28" data-act="rs:money:dates:false">Dates <b>Feb 1 – Feb 28</b>' + I('x', 16) + '</button>' : '') + (st.filtered ? '<button type="button" class="chip" aria-label="Remove filter: Category ' + cat + '" data-act="rs:money:filtered:false">Category <b>' + cat + '</b>' + I('x', 16) + '</button>' : '') + '<a href="#" data-act="' + clear + '">Clear filters</a></div>' : '');
    var box;
    if (st.loading) box = U.box({ head: '<h2 class="t-section">Entries</h2>', body: '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + (d ? '<th>Date</th><th>Description</th><th>Category</th><th>Budget</th><th class="r">In</th><th class="r">Out</th>' : '<th>Date</th><th>Description</th><th class="r">Amount</th><th>Category</th><th>Budget</th>') + '</tr></thead></table></div>' + U.skelRows(5) });
    else if (st.empty) box = U.box({ body: U.empty({ icon: 'book-open', title: 'No entries', text: 'Record money in and out, like fundraising or supplies. Dues payments aren’t added here automatically.' }) });
    else if (nomatch) box = U.box({ body: U.empty({ icon: 'search', title: 'No results.', btn: U.btn('Clear filters', { size: bsz(ctx), act: clear }) }) });
    else {
      var t = ledgerTable(ctx, rows, { panel: st.panel, cat: st.filtered, sums: st.long ? [6480, 5275.5] : null }), net = t.inS - t.outS, all = st.long ? 138 : rows.length;
      box = U.box({ head: '<h2 class="t-section">' + all + ' entries</h2>', aside: '<span class="t-small muted">Net <b class="tnum">' + (net < 0 ? MINUS : '') + money(Math.abs(net)) + '</b></span>', body: t.html }) +
        (all <= 50 ? '' : ctx.size === 'phone' ? U.showMore({ shown: 50, total: all }) : U.pager({ total: all, noAll: true }));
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
    var term = ''; // the term is in the page title
    // Phones: the total moves to a small line between the Term select and the box, read before the list (DESIGN.md › Budgets).
    var p = ctx.size === 'phone';
    var line = function (t) { return p ? '<p class="t-small muted tnum mn-btotal">' + t + '</p>' : ''; };
    if (st.role === 'viewer') return col(term + line('$217.50 of $500.00 spent') + U.box({ title: 'Spring 2027 budgets', counter: 1, aside: p ? '' : '<span class="tnum">$217.50 of $500.00 spent</span>', body: budgetRow(BUDGETS[0]) }));
    var box = st.empty ? U.box({ title: 'Spring 2027 budgets', body: U.empty({ icon: 'wallet', title: 'No budgets for Spring 2027', text: 'Give a group or a position money to spend this term.' }) })
      : line('$592.50 of $1,050.00 spent') + U.box({ title: 'Spring 2027 budgets', counter: 4, aside: p ? '' : '<span class="tnum">$592.50 of $1,050.00 spent</span>', body: BUDGETS.map(function (b) { return budgetRow(b); }).join('') });
    return col(term + box);
  }

  /* ---------- Dialogs ---------- */
  // Record payment (DESIGN.md › Money › Record payment): each payment is for one charge, chosen under "Purpose".
  // Jordan Lee's charges with something left, in To pay's order: [key, name, what's left and when it's due, left, the hint].
  var JL_CHARGES = [['dues', 'Spring 2027 dues', '$55.00 left of $85.00 · Due Fri, Mar 19', '$55.00'], ['ticket', 'Spring formal ticket', '$40.00 left · Due Fri, Mar 26', '$40.00']];
  // A select with each charge's line under its name (Which control to use), nothing chosen to start, so a payment never lands on a charge by default.
  function chargeSelect(ctx, o) {
    var cur = JL_CHARGES.filter(function (c) { return c[0] === o.cur; })[0];
    var items = JL_CHARGES.map(function (c) {
      var on = !!cur && c[0] === cur[0];
      return '<a href="#" class="menu-item sel-opt ds-opt" role="option" aria-selected="' + on + '" data-act="rs:' + o.scr + ':overlay:pay' + c[0] + '"><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t"><span>' + esc(c[1]) + '</span><span class="ds-d">' + esc(c[2]) + '</span></span></a>';
    }).join('');
    var val = o.disabled ? '<span class="ph-text">Choose a member first</span>' : cur ? '<span class="vt">' + esc(cur[1]) + '</span>' : '<span class="ph-text">Choose what it’s for</span>';
    var btn = '<button type="button" class="inp select selbtn' + (o.open ? ' focus' : '') + (o.err ? ' error' : '') + (o.disabled ? ' disabled' : '') + '" aria-haspopup="listbox" aria-expanded="' + !!o.open + '" aria-label="Purpose' + (cur ? ', ' + esc(cur[1]) : '') + '"' + (o.disabled ? ' disabled' : ' data-act="rs:' + o.scr + ':overlay:' + (o.open ? 'pay' : 'payopen') + '"') + '><span class="v">' + val + '</span>' + I('chevron-down', 16) + '</button>';
    var anchor = '<span class="sel-anchor ds-anchor"' + (ctx.size === 'phone' ? '' : ' style="max-width:320px"') + '>' + btn + (o.open ? '<div class="popover menu open-in sel-menu ds-menu" role="listbox" aria-label="Purpose">' + items + '</div>' : '') + '</span>';
    return '<div class="field"><div class="f-label"><span>Purpose</span></div>' + anchor + (cur ? '<div class="ds-help">' + esc(cur[2]) + '</div>' : '') +
      (o.err ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose what this payment is for.</span></div>' : '') + '</div>';
  }
  function lineField(label, html, under) { return '<div class="field"><div class="f-label"><span>' + label + '</span></div><p class="mn-charge">' + html + '</p>' + (under ? '<p class="t-small muted mn-under">' + under + '</p>' : '') + '</div>'; }
  // o.fixed: from the member's account (Jordan Lee) ; o.who: jl (two charges) | mb (one charge) | hp (paid up: nothing to pay) | none (no member yet)
  // o.charge: the chosen charge's key ; o.open: its list open ; o.err: Record payment with none chosen ; o.over: more than is left ; o.edit
  function payDialog(ctx, o) {
    o = o || {};
    var scr = o.fixed ? 'money-member' : 'money', who = o.edit || o.fixed ? 'jl' : (o.who || 'jl'), m = who === 'none' ? null : M(who), d = isD(ctx);
    var member = o.fixed || o.edit ? '<div class="field"><div class="f-label">Member</div>' + U.box({ body: '<div class="chosen">' + U.av(M('jl'), 32) + '<div class="row-main"><div class="row-title">Jordan Lee</div><div class="row-meta">Active · owes $123.00</div></div></div>' }) + '</div>'
      : !m ? U.field({ label: 'Member', inp: { icon: 'search', ph: 'Search members', state: 'focus' } })
      : U.field({ label: 'Member', input: '<div class="inp mn-pick">' + U.av(m, 24) + '<span class="v"><span class="vt">' + esc(U.name(m)) + '</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear ' + U.name(m), size: 'md', cls: 'clear' }) + '</div>' });
    var date = U.field({ label: 'Date paid', inp: { value: o.edit ? 'Fri, Mar 5' : 'Mon, Mar 15', cls: 'mn-date' } });
    var note = function (first, v) { return U.field({ label: 'Note', opt: true, hint: first + ' sees this too.', inp: { value: v, ph: 'Venmo, cash or a check number' } }); };
    var body, green, act = 'close-overlay', title = o.edit ? 'Edit payment' : 'Record payment';
    if (who === 'hp') {
      // Nothing left on any dues or fee: one line in place of the other fields, and Record payment disabled.
      body = member + '<p class="t-small muted mn-none">Hannah Park has no dues or fees to pay.</p>';
      green = U.btn('Record payment', { v: 'primary', size: d ? 'md' : 'lg', disabled: true });
      return SCR.modal(ctx, { title: title, body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, green), stack: true, cls: 'wide' });
    }
    if (o.edit) {
      // A payment keeps its charge; its own old amount doesn't count against what's left.
      body = member + lineField('Purpose', 'Spring 2027 dues', 'To change the charge, remove the payment and record it again.') +
        moneyField('Amount', '30.00', { use: '$85.00' }) + date + note('Jordan', 'Cash');
      act = 'toast:Saved.';
    } else if (who === 'mb') {
      // One charge with something left: already chosen, shown as a line. Marcus's store order isn't a charge.
      body = member + lineField('Purpose', 'Spring 2027 dues · <span class="tnum">$85.00</span> left · Due Fri, Mar 19') +
        moneyField('Amount', '85.00', { use: '$85.00', hint: 'Store orders are marked paid in the store.' }) + date + note('Marcus', 'Venmo');
      act = 'toast:Recorded $85.00 toward Spring 2027 dues from Marcus Brown. Their dues task is done.';
    } else {
      var c = JL_CHARGES.filter(function (x) { return x[0] === (o.over ? 'dues' : o.charge); })[0];
      var amount = !c || who === 'none' ? moneyField('Amount', '') : moneyField('Amount', o.over ? '95.00' : c[3].slice(1), { use: c[3], hint: 'Store orders are marked paid in the store.', err: o.over ? 'Only ' + c[3] + ' is left on ' + c[1] + '. Enter ' + c[3] + ' or less.' : null });
      body = member + chargeSelect(ctx, { scr: scr, cur: c && c[0], open: o.open, err: o.err, disabled: who === 'none' }) + amount + date + note(who === 'none' ? 'The member' : 'Jordan', c ? 'Venmo' : '');
      act = !c ? (who === 'none' ? 'close-overlay' : 'rs:' + scr + ':overlay:payerr') : o.over ? 'close-overlay'
        : o.fixed && c[0] === 'dues' ? 'rsm:money-member:overlay=|paid=true'
        : 'toast:Recorded ' + c[3] + ' toward ' + c[1] + ' from Jordan Lee.' + (c[0] === 'dues' ? ' Their dues task is done.' : '');
    }
    return SCR.modal(ctx, { title: title, body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, o.edit ? 'Save payment' : 'Record payment', act)), stack: true, cls: 'wide' });
  }
  // o.one: from Jordan Lee's account ; o.edit ; o.amt ; o.paidErr: below what's been paid ; o.err: Add fee with nothing filled in
  function errFlash(names) { return U.flash('danger', 'Fix ' + names.length + ' problems before saving.', null, { extra: '<ul class="t-small">' + names.map(function (n) { return '<li><a href="#">' + n + '</a></li>'; }).join('') + '</ul>' }) + '<div class="mn-gap16"></div>'; }
  function feeDialog(ctx, o) {
    o = o || {};
    var chosen = o.one ? U.box({ cls: 'mn-chosen', body: U.chosen({ lead: U.av(M('jl'), 32), name: 'Jordan Lee', meta: 'Member' }) })
      : U.box({ cls: 'mn-chosen', body: U.chosen({ lead: U.av(null, 32, { icon: 'users', square: true }), name: 'Spring formal guests', meta: 'Group · 23 members' }) }) + '<p class="t-small muted" style="margin-top:8px">Covers 23 members</p>';
    var ticket = !o.one || o.edit;
    var body = (o.err ? errFlash(['Description', 'Amount', 'Members']) : '') + U.field({ label: 'Description', inp: { value: o.err ? '' : ticket ? 'Spring formal ticket' : 'Retreat bus fee', ph: 'Spring formal ticket', state: o.err ? 'error' : '' }, err: o.err ? 'Say what it’s for.' : null }) +
      moneyField('Amount', o.err ? '' : o.amt || (!ticket ? '10.00' : o.edit && !o.one ? '45.00' : '40.00'), { err: o.err ? 'Enter an amount, like 85.00.' : o.paidErr ? '19 members have paid up to $40.00 toward Spring formal ticket. Enter $40.00 or more, or change those payments first.' : null }) +
      U.field({ label: 'Due date', opt: true, hint: 'Without one, it’s due today.', inp: { value: o.err ? '' : ticket ? 'Fri, Mar 26' : 'Fri, Apr 2', ph: 'Date', cls: 'mn-date' } }) +
      (o.edit ? '<p class="t-small muted" style="margin-top:16px">Changes it for ' + (o.one ? 'Jordan Lee only' : 'the 23 members who have it') + '.</p>' : U.field({ label: 'Members', inp: { icon: 'search', ph: 'Search people, groups and positions', state: o.err ? 'error' : '' }, err: o.err ? 'Choose at least one member.' : null }) + (o.err ? '' : chosen));
    if (o.edit) return SCR.modal(ctx, { title: 'Edit fee', cls: 'wide', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, 'Save fee', o.one ? 'toast:Saved.' : o.amt === '20.00' && !o.paidErr ? 'rs:money:overlay:editfeepaid' : o.paidErr ? 'close-overlay' : 'rs:money:overlay:changefee')), stack: true });
    return SCR.modal(ctx, { title: 'Add fee', body: '<div class="form mn-dlg">' + body + '</div>', cls: 'wide', foot: dlgFoot(ctx, g(ctx, o.one || o.err ? 'Add fee' : 'Add fee for 23 members', o.err ? 'close-overlay' : 'toast:' + (o.one ? 'Added Retreat bus fee for Jordan Lee.' : 'Added Spring formal ticket for 23 members.'))), stack: true });
  }
  function duesDialog(ctx, o) {
    o = o || {};
    var which = o.multi ? U.field({ label: 'Dues', inp: { value: 'Spring 2027 dues, Actives pay $85.00', select: true } }) : '<p class="mn-lead">Spring 2027 dues · Actives pay <span class="tnum">$85.00</span></p>';
    var amt = moneyField('New amount', o.err ? '20.00' : o.zero ? '30.00' : '45.00', { hint: 'What Jordan owes for these dues from now on. Enter 0.00 for none.', err: o.err ? 'Jordan has paid $30.00 toward these dues. Enter $30.00 or more.' : null }) +
      (o.zero ? '<p class="t-small muted" style="margin-top:4px">This also ticks off Jordan’s dues task.</p>' : '');
    var note = U.field({ label: 'Note', hint: I('lock', 14) + ' Only officers who handle money see this. Jordan doesn’t.', input: o.err ? '<div class="ta error"><span class="ph-text">Why, such as the request form it came from</span></div>' : '<div class="ta">Hardship request form, Mar 12.</div>', err: o.err ? 'Add a note saying why.' : null });
    var body = (o.err ? U.flash('danger', 'Fix 2 problems before saving.', null, { extra: '<ul class="t-small"><li><a href="#">New amount</a></li><li><a href="#">Note</a></li></ul>' }) + '<div class="mn-gap16"></div>' : '') + which + amt + note;
    return SCR.modal(ctx, { title: 'Change Jordan Lee’s dues', cls: 'wide', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, 'Change dues', 'toast:Changed Jordan Lee’s Spring 2027 dues to ' + (o.zero ? '$30.00' : '$45.00') + '.')), stack: true });
  }
  function entryDialog(ctx, o) {
    o = o || {};
    // o.spend: Record spending from a budget's page: Money out and that budget chosen, the rest empty. o.err: Add entry with nothing filled in.
    var out = o.out || o.over || o.edit || o.spend, blank = o.fresh || o.spend || o.err, act = o.spend ? 'Record spending' : o.edit ? 'Save entry' : 'Add entry';
    var segs = U.segs([['Money in'], ['Money out']], out ? 1 : blank ? -1 : 0, { aria: 'Money in or out', style: ctx.size === 'phone' ? '' : 'max-width:320px' });
    var cat = o.newcat ? U.field({ label: 'New category', right: '<a href="#" data-act="rs:money:overlay:entry">Choose from the list</a>', inp: { value: 'Merchandise', state: 'focus' } }) : U.field({ label: 'Category', inp: { value: blank ? '' : out ? 'Supplies' : 'Fundraising', ph: 'Choose a category', select: true, state: o.err ? 'error' : '' }, err: o.err ? 'Choose a category.' : null });
    var bud = o.over ? 'VP Leadership' : 'Service Committee';
    var budget = out ? U.field({ label: 'Budget', opt: true, hint: 'Spending against a budget counts toward it.',
      input: U.input({ value: bud, select: true }) + (o.over ? '<div class="mn-warn">' + I('circle-alert', 16) + '<span>This puts VP Leadership $35.00 over its $150.00 budget. You can still save it.</span></div>' : '') }) : '';
    var body = (o.err ? errFlash(['Money in or out', 'Amount', 'Category', 'Description']) : '') + '<div class="field"><div class="f-label">Money in or out</div>' + segs + (o.err ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose money in or money out.</span></div>' : '') + '</div>' + U.field({ label: 'Date', inp: { value: o.edit ? 'Sat, Mar 6' : 'Mon, Mar 15', cls: 'mn-date' } }) +
      moneyField('Amount', blank ? '' : o.edit ? '86.40' : o.over ? '145.00' : out ? '24.50' : '210.00', { err: o.err ? 'Enter an amount, like 85.00.' : null }) + cat +
      U.field({ label: 'Description', inp: { value: blank ? '' : o.edit ? 'Beach cleanup supplies' : o.over ? 'Workshop speaker' : out ? 'Trash bags and gloves' : 'Car wash', ph: 'Spring formal venue deposit', state: o.err ? 'error' : '' }, err: o.err ? 'Say what it was for.' : null }) + budget +
      (o.edit ? '<div style="margin-top:24px">' + U.btn('Delete entry…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:money:overlay:delentry' }) + '</div>' : '');
    return SCR.modal(ctx, { title: o.edit ? 'Edit entry' : act, cls: 'wide', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, act, o.err ? 'close-overlay' : 'toast:' + (o.edit ? 'Saved.' : 'Added.'))), stack: true });
  }
  function visSection(o) {
    var chosen = o.people ? U.box({ cls: 'mn-chosen', body: U.chosen({ lead: U.av(M('hp'), 32), name: 'Hannah Park', meta: 'Member' }) + U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: 'Beach cleanup crew', meta: 'Group · 6 members' }) }) : '';
    return '<div class="' + (o.visOnly ? '' : 'form-section ') + 'mn-vis">' + (o.visOnly ? '' : '<h3 class="t-section">Visibility</h3>') + '<p class="t-small muted">The Treasurer and the President always see every budget.</p><div class="mn-checks">' +
      U.check(true, 'The committee’s chair') + U.check(!!o.people, 'The executive board') + '</div>' +
      U.field({ label: 'People and groups', opt: true, inp: { icon: 'search', ph: 'Search people and groups' } }) + chosen + '</div>';
  }
  function budgetDialog(ctx, o) {
    o = o || {};
    var forF = U.field({ label: 'For', input: '<div class="inp mn-pick' + (o.dup ? ' error' : '') + '">' + U.av(null, 24, { icon: 'users', square: true }) + '<span class="v"><span class="vt">Service Committee</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear Service Committee', size: 'md', cls: 'clear' }) + '</div>' +
      (o.dup ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Service Committee already has a Spring 2027 budget. <a href="#" data-go="money-budget">Open it</a></span></div>' : '') });
    var vis = visSection(o);
    if (o.visOnly) return SCR.modal(ctx, { title: 'Visibility', cls: 'wide', body: '<div class="form mn-dlg">' + vis + '</div>', foot: dlgFoot(ctx, g(ctx, 'Save', 'toast:Saved.')), stack: true });
    var body = forF + U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true } }) + moneyField('Amount', '500.00') + vis;
    return SCR.modal(ctx, { title: o.edit ? 'Edit budget' : 'New budget', cls: 'wide', body: '<div class="form mn-dlg">' + body + '</div>', foot: dlgFoot(ctx, g(ctx, o.edit ? 'Save budget' : 'Create budget', o.dup ? 'close-overlay' : 'toast:Saved.')), stack: true });
  }

  // st.tab: owes | dues | ledger | budgets ; st.overlay ; st.role: 'viewer' (sees some budgets only) ; tab-specific flags
  S.money = function (ctx, st) {
    st = st || {};
    // A new chapter (test data): no dues, fees, ledger entries or budgets yet; each tab shows its empty state.
    if (td('money.none', false)) { var s0 = {}; for (var k0 in st) s0[k0] = st[k0]; s0.none = s0.noFees = s0.empty = true; st = s0; }
    var tab = st.role === 'viewer' ? 'budgets' : (st.tab || 'owes'), d = isD(ctx), a = ACTION[tab];
    if (st.role === 'viewer') tab = 'budgets';
    var action = st.role === 'viewer' ? '' : headAction(ctx, a[0], a[1], a[2]);
    var inner = tab === 'owes' ? whoOwes(ctx, st) : tab === 'dues' ? duesTab(ctx, st) : tab === 'ledger' ? ledgerTab(ctx, st) : budgetsTab(ctx, st);
    var ov = '', o = st.overlay;
    if (o === 'filter' && tab === 'owes' && ctx.size === 'phone') { var mf = owesFilters(st); ov = owesFilterPanel(ctx, st, mf, owesRows(mf).length); } // tablet and desktop: under the Filter button
    // The ledger's Filter on phones (Filter panel): the From, To and Category fields the wider screens show inline, in a sheet.
    if (o === 'lfilter' && tab === 'ledger') ov = SCR.sheet(ctx, { title: 'Filter', body: '<div class="form">' + U.field({ label: 'From', inp: { value: st.dates ? 'Mon, Feb 1' : 'Tue, Jan 26' } }) + U.field({ label: 'To', inp: { value: st.dates ? 'Sun, Feb 28' : 'Fri, May 14' } }) + U.field({ label: 'Category', inp: { value: 'Fundraising', select: true } }) + '</div>',
      foot: '<div class="ev-ffoot">' + U.btn('Clear all', { v: 'invisible', size: 'lg', act: 'rsm:money:filtered=false|overlay=' }) + U.btn('Show 2 entries', { v: 'primary', size: 'lg', act: 'rsm:money:filtered=true|overlay=' }) + '</div>' });
    // Record payment from the page header: Jordan Lee has two charges, Marcus Brown one, Hannah Park (paid up) nothing to pay; paynomember before anyone's chosen.
    var PAYS = { pay: {}, payopen: { open: true }, payerr: { err: true }, paydues: { charge: 'dues' }, payticket: { charge: 'ticket' }, payover: { over: true }, payone: { who: 'mb' }, paynothing: { who: 'hp' }, paynomember: { who: 'none' } };
    if (PAYS[o]) ov = payDialog(ctx, PAYS[o]);
    if (o === 'fee' || o === 'editfee') ov = feeDialog(ctx, { edit: o === 'editfee', amt: st.feeAmt });
    if (o === 'feeerr') ov = feeDialog(ctx, { err: true });
    if (o === 'changefee') ov = confirm(ctx, { green: true, title: 'Change Spring formal ticket to $45.00?', text: '23 members will owe $5.00 more, 19 of them after paying in full.', btn: 'Change fee', act: 'toast:Saved.' });
    if (o === 'removefee') ov = confirm(ctx, { title: 'Remove Chapter photo?', text: '12 members won’t owe it.', btn: 'Remove fee', act: 'toast:Removed.' });
    // Never more than owed: a fee someone has paid toward can't be lowered below that or removed.
    // Refusals from payments: under the amount when it's typed; a refusing dialog in place of the confirmation when it's removed.
    if (o === 'editfeepaid') ov = feeDialog(ctx, { edit: true, amt: '20.00', paidErr: true });
    if (o === 'removefeepaid') ov = refuse(ctx, 'Spring formal ticket can’t be removed', '19 members have paid $760.00 toward it. Remove those payments first.');
    if (o === 'entry' || o === 'entryout' || o === 'entryover' || o === 'editentry' || o === 'entryfresh' || o === 'newcat' || o === 'entryerr') ov = entryDialog(ctx, { out: o === 'entryout', over: o === 'entryover', edit: o === 'editentry', fresh: o === 'entryfresh', newcat: o === 'newcat', err: o === 'entryerr' });
    if (o === 'delentry') ov = confirm(ctx, { title: 'Delete this entry?', text: '$86.40 out, Supplies, Sat, Mar 6. It comes off the ledger and its budget.', btn: 'Delete entry', act: 'toast:Deleted.' });
    if (o === 'budget' || o === 'budgetdup') ov = budgetDialog(ctx, { dup: o === 'budgetdup' });
    var wide = tab === 'owes' || tab === 'ledger';
    var under = st.role === 'viewer' ? '' : underAction(ctx, a[0], a[2]);
    // Summary column (DESIGN.md › Page patterns › Summary column) on Balances and Dues and fees; "Hide totals" is remembered.
    var sumTab = (tab === 'owes' || tab === 'dues') && st.role !== 'viewer' && !st.failed, hid = !!st.sumHidden;
    if (sumTab) inner = SCR.summaryCols(ctx, inner, tab === 'owes' ? owesSummary(ctx, st) : duesSummary(ctx, st), hid, null, tab === 'owes');
    // Rows on the ledger open the details panel on tablet and desktop (st.panel: the entry's index).
    if (tab === 'ledger' && st.panel != null && ctx.size !== 'phone') ov = ledgerPanel(ctx, +st.panel);
    var acts = (sumTab ? SCR.hideSummaryBtn(ctx, hid, 'rs:money:sumHidden:' + !hid) : '') + action;
    var hd = '<div class="ph c">' + (tab === 'ledger' && st.dates ? '<h1 class="t-page">Money</h1>' : SCR.termTitle(ctx, 'Money', st.past ? { term: 'Fall 2026', prev: 'Spring 2026', next: 'Spring 2027' } : { next: false })) + (acts ? '<div class="btn-row ph-acts">' + acts + '</div>' : '') + '</div>';
    return { nav: 'money', width: wide ? 'full' : '', body: hd + under + tabsFor(ctx, tab, st.role, st.nobody, st.past) + inner, overlay: ov, toast: st.toast };
  };

  // Summary boxes. Balances: the term's totals, the next due date, and Download CSV.
  function sumBox(title, rows, extra) {
    return U.box({ title: title, body: rows.map(function (r) { return '<div class="sum-row"><span class="k">' + r[0] + '</span><span class="' + (r[2] || '') + '">' + r[1] + '</span></div>'; }).join('') + (extra || '') });
  }
  function owesSummary(ctx, st) {
    var csv = '<div class="sum-pad">' + U.btn('Download CSV', { icon: 'download', size: isD(ctx) ? 'md' : 'lg', full: true, act: 'toast:Downloaded who-owes-spring-2027.csv.' }) + '</div>';
    var ms = td('money.sum', null); // a test data set's own figures (js/testdata.js)
    if (ms) return [sumBox('Spring 2027', [['Billed', ms.billed], ['Paid', ms.paid], ['Still owed', ms.owed]].concat(ms.earlier ? [['Earlier terms', ms.earlier]] : [], ms.store ? [['Store orders', ms.store]] : [], ms.total ? [['Owed in all', ms.total, 'strong']] : []), csv)].concat(ms.due.length ? [sumBox('Due dates', ms.due)] : []).concat(ms.overdueN === '0' ? [] : [sumBox('Overdue', [['Members', ms.overdueN], ['Owed', ms.overdue, 'strong']])]);
    if (st.loading || st.failed) return st.failed ? [] : [U.box({ title: 'Spring 2027', body: U.skelRows(2) }), U.box({ title: 'Due dates', body: U.skelRows(2) })];
    if (st.past) return [sumBox('Fall 2026', [['Billed', '$7,120.00'], ['Paid', '$7,025.00'], ['Still owed', '$95.00', 'strong']], csv.replace('spring-2027', 'fall-2026')), sumBox('Due dates', [['Dues', 'Fri, Oct 16, 2026']]), sumBox('Overdue', [['Members', '1'], ['Owed', '$95.00', 'strong']])];
    // The term's own dues and fees, then what else the table counts, so "Owed in all" is the table's total.
    return [sumBox('Spring 2027', [['Billed', '$8,665.00'], ['Paid', st.nobody ? '$8,665.00' : st.recorded ? '$8,030.00' : '$7,975.00'], ['Still owed', st.nobody ? '$0.00' : st.recorded ? '$635.00' : '$690.00']].concat(st.nobody ? [] : [['Earlier terms', '$95.00'], ['Store orders', '$118.00'], ['Owed in all', st.recorded ? '$848.00' : '$903.00', 'strong']]), csv),
      sumBox('Due dates', [['Dues', 'Fri, Mar 19'], ['Spring formal ticket', 'Fri, Mar 26'], ['Retreat bus fee', 'Fri, Apr 2']])].concat(st.nobody ? [] : [sumBox('Overdue', [['Members', '1'], ['Owed', '$95.00', 'strong']])]);
  }
  function duesSummary(ctx, st) {
    if (st.loading) return [U.box({ title: 'Spring 2027', body: U.skelRows(2) }), U.box({ title: 'Due dates', body: U.skelRows(2) })];
    var due = (st.none ? [] : [['Dues', 'Fri, Mar 19']]).concat(st.noFees ? [] : (st.noTicket ? [] : [['Spring formal ticket', 'Fri, Mar 26']]).concat([['Retreat bus fee', 'Fri, Apr 2']], st.photo ? [['Chapter photo', 'Fri, Apr 9']] : []));
    return [sumBox('Spring 2027', [['Dues billed', st.none ? '$0.00' : '$7,435.00'], ['Fees billed', st.noFees ? '$0.00' : st.noTicket ? '$310.00' : st.photo ? '$1,410.00' : '$1,230.00'], ['Paid in full', st.none ? '–' : td('money.paidFull', st.fresh ? '3 of 84' : '77 of 84'), 'strong']])].concat(due.length ? [sumBox('Due dates', due)] : []);
  }
  // The details panel for a ledger entry (tablet and desktop): its facts, then Edit and Delete.
  function ledgerPanel(ctx, i) {
    var e = LEDGER[i] || LEDGER[0], sz = isD(ctx) ? 'md' : 'lg';
    var facts = [['Date', e[0] + ', 2027'], ['Category', e[2]], ['Budget', e[3] || '<span class="muted">None</span>'], [e[4] ? 'In' : 'Out', '<span class="tnum strong">' + money(e[4] || e[5]) + '</span>'], ['Recorded by', esc(nm('mc'))]];
    var body = '<h2 class="t-page" style="margin-bottom:16px">' + esc(e[1]) + '</h2>' + U.box({ body: facts.map(function (f) { return '<div class="sum-row"><span class="k">' + f[0] + '</span><span>' + f[1] + '</span></div>'; }).join('') }) +
      '';
    return SCR.detailsPanel(ctx, { title: e[1], body: body, pos: (i + 1) + ' of ' + LEDGER.length, first: i === 0, last: i === LEDGER.length - 1,
      prevAct: 'panel:money:' + Math.max(0, i - 1), nextAct: 'panel:money:' + Math.min(LEDGER.length - 1, i + 1),
      foot: U.btn('Edit', { size: sz, act: 'rs:money:overlay:editentry' }) + U.btn('Delete…', { v: 'danger-outline', size: sz, act: 'rs:money:overlay:delentry' }) });
  }

  /* ================= A member's account (Treasurer) ================= */
  // st.overlay: pay | payopen | payerr | paydues | payticket | payover | editpay | fee | change | changezero | changeerr | changemulti | removepay | removepaydone | removefee | putback ; st.changed
  // A member's account and a budget have the page header row above both columns: the green button adds to the page's list, so it's
  // on the title line, as on Money (DESIGN.md › Page patterns › Page header › Where the green button goes).
  function pageHead(name, sub, action) {
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(name) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
  }
  // st.paid: $55.00 recorded toward the dues, so they're paid (toast as DESIGN.md › Record payment › After unless st.toast is given)
  // st.clear: nothing left on any dues or fee, only a store order: no Record payment
  // st.overdue: Noah Williams, who still owes last term's dues and their late fee ; st.menu: pay | paydone | fee | change (the row whose "…" is open) ; st.loading ; st.failed
  S.moneyMember = function (ctx, st) {
    st = st || {};
    var late = !!st.overdue, d = isD(ctx), m = M(late ? 'nw' : 'jl'), w = st.changed ? 'done' : null, clear = !!st.clear, over = !!st.overpaid, paid = !!st.paid || clear || over;
    var toast = st.paid && !('toast' in st) ? U.toast('Recorded $55.00 toward Spring 2027 dues from Jordan Lee. Their dues task is done.', 'ok', 'Undo') : st.toast;
    // The $30.00 cash payment on Mar 5 was recorded toward the dues, so the dues read part paid.
    var items = [
      { t: 'Spring 2027 dues', lbl: ['attention', 'Due soon'], meta: '$85.00 · $30.00 paid · Due Fri, Mar 19', amt: '$55.00' },
      { t: 'Spring formal ticket', meta: 'Due Fri, Mar 26', amt: '$40.00' },
      { t: 'Service polo, L', meta: 'Store order 1041 · Not paid', amt: '$28.00', link: true, go: 'store-orders' }
    ];
    if (w === 'done') items[0] = { t: 'Spring 2027 dues', lbl: ['attention', 'Due soon'], meta: '$45.00 · $30.00 paid · Due Fri, Mar 19', amt: '$15.00' };
    if (paid) items = items.slice(clear ? 2 : 1);
    if (late) items = [
      { t: 'Fall 2026 dues', lbl: ['danger', 'Overdue'], meta: 'Due Fri, Oct 16, 2026', amt: '$85.00' }, { t: 'Late fee', lbl: ['danger', 'Overdue'], meta: 'Fall 2026 dues not paid by Fri, Oct 23, 2026', amt: '$10.00' },
      { t: 'Spring 2027 dues', lbl: ['attention', 'Due soon'], meta: 'Due Fri, Mar 19', amt: '$85.00' }];
    var total = late ? '$180.00' : clear ? '$28.00' : paid ? '$68.00' : w === 'done' ? '$83.00' : '$123.00';
    // History: each charge with its payments and changes under it, oldest first, each with its "…".
    var duesSubs = [pay('Fri, Mar 5', 'Recorded by Maya Chen · Cash', '$30.00', { menu: 'pay' })];
    if (w === 'done') duesSubs.push({ t: 'Dues changed', date: 'Mon, Mar 15', meta: 'By Maya Chen · $85.00 to $45.00', amt: MINUS + '$40.00', reason: 'Hardship request form, Mar 12.', menu: 'change' });
    if (paid) duesSubs.push(pay('Mon, Mar 15', 'Recorded by Maya Chen · Venmo', over ? '$90.00' : '$55.00', { menu: 'paydone' })); // over: paid $120.00 as a PNM, before their status changed to Active
    var hist = [
      { t: 'Spring formal ticket', date: 'Mon, Mar 1', amt: '$40.00', lbl: clear ? PAID : null, menu: 'fee', subs: clear ? [pay('Mon, Mar 15', 'Recorded by Maya Chen · Venmo', '$40.00', { menu: 'pay2' })] : [] },
      { t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00', lbl: paid ? PAID : null, subs: duesSubs }
    ];
    if (late) hist = [{ t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00' }, { t: 'Late fee', date: 'Sat, Oct 24, 2026', meta: 'For Fall 2026 dues', amt: '$10.00', menu: 'fee' }, FALL];
    // Each "…": the edit first, then a divider, then what removes something.
    var MENUS = { pay: [['Edit payment', 'pencil', 'editpay'], '-', ['Remove payment…', 'trash-2', 'removepay', true]], fee: [['Edit fee', 'pencil', 'editfee'], '-', ['Remove fee…', 'trash-2', 'removefee', true]],
      change: [['Change dues again…', 'pencil', 'change'], ['Reset to $85.00…', 'undo-2', 'putback']] };
    MENUS.pay2 = MENUS.pay; MENUS.paydone = [MENUS.pay[0], '-', ['Remove payment…', 'trash-2', 'removepaydone', true]];
    var rowMenu = function (key, label) { return moreMenu(ctx, 'money-member', st, key, label, MENUS[key]); };
    var main = U.box({ title: 'To pay', counter: items.length, aside: '<span class="tnum strong mn-aside-amt">' + total + '</span>', body: items.map(function (it) { return payRow(it); }).join('') }) + '<div class="mn-gap"></div>' +
      U.box({ title: 'History', cls: st.menu ? 'ev-ovf' : '', body: histRows(hist, rowMenu) });
    if (st.loading) main = U.box({ title: 'To pay', body: U.skelRows(3) }) + '<div class="mn-gap"></div>' + U.box({ title: 'History', body: U.skelRows(3) });
    var labels = '<div class="labels mn-labels">' + U.lbl('', 'Active') + (late ? U.lbl('danger', 'Overdue') : '') + '</div>';
    if (st.failed) return { nav: 'money', back: 'Money', body: U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rs:money-member:failed:' }) + '</div>' }) };
    // Paid more than they owe, after a change to their account type lowered the dues (DESIGN.md › A member's account).
    var rec = clear ? '' : U.btn('Record payment', { v: ctx.size === 'phone' ? null : 'primary', size: 'lg', full: ctx.size === 'phone', act: 'rs:money-member:overlay:pay' });
    var header = pageHead(U.name(m), null, ctx.size === 'phone' ? '' : rec);
    var title = labels + (over ? '<div style="margin-bottom:16px">' + U.flash('attention', 'Jordan Lee has paid $35.00 more toward Spring 2027 dues than they owe. Give it back outside HQ, then change their payments to match.') + '</div>' : '');
    var duesBtn = function (v, size) { return paid ? '' : U.btn('Change dues…', { v: v, size: size, icon: v === 'invisible' ? 'pencil' : null, act: 'rs:money-member:overlay:change' }); };
    var ov = '', o = st.overlay;
    var PAYS = { pay: {}, payopen: { open: true }, payerr: { err: true }, paydues: { charge: 'dues' }, payticket: { charge: 'ticket' }, payover: { over: true }, editpay: { edit: true } };
    if (PAYS[o]) { var po = { fixed: true }; for (var pk in PAYS[o]) po[pk] = PAYS[o][pk]; ov = payDialog(ctx, po); }
    if (o === 'removefee') ov = confirm(ctx, { title: 'Remove Spring formal ticket?', text: 'Jordan Lee won’t owe it.', btn: 'Remove fee', act: 'toast:Removed.' });
    if (o === 'fee') ov = feeDialog(ctx, { one: true });
    if (o === 'editfee') ov = feeDialog(ctx, { one: true, edit: true });
    if (o === 'change' || o === 'changezero' || o === 'changeerr' || o === 'changemulti') ov = duesDialog(ctx, { zero: o === 'changezero', err: o === 'changeerr', multi: o === 'changemulti' });
    if (o === 'removepay') ov = confirm(ctx, { title: 'Remove this payment?', text: 'Jordan Lee will owe $30.00 more on Spring 2027 dues. The audit log keeps a record.', btn: 'Remove payment', act: 'toast:Removed.' });
    if (o === 'removepaydone') ov = confirm(ctx, { title: 'Remove this payment?', text: 'Jordan Lee will owe $55.00 more on Spring 2027 dues, and their dues task opens again. The audit log keeps a record.', btn: 'Remove payment', act: 'toast:Removed.' });
    if (o === 'putback') ov = confirm(ctx, { title: 'Reset Jordan Lee’s dues to $85.00?', green: true, text: 'Jordan Lee will owe $40.00 more for Spring 2027 dues.', btn: 'Reset dues', act: 'toast:Saved.' });
    // To pay's total includes store orders, which Record payment can't take, so what's owed in dues and fees shows only when the two differ.
    var df = items.filter(function (it) { return !/^Store order/.test(it.meta); }), dfRow = df.length && df.length < items.length ? '<div class="fact-l"><span class="k">Dues and fees</span><span class="tnum strong">' + money(df.reduce(function (n, it) { return n + +it.amt.slice(1); }, 0)) + '</span></div>' : '';
    var facts = U.box({ cls: 'mn-acct' + (dfRow ? ' mn-df' : ''), body: dfRow + '<div class="fact-l"><span class="k">Email</span><span class="mn-wrap"><a href="#" data-act="toast:Opens your email app.">' + esc(m.email).replace('@', '<wbr>@') + '</a></span></div>' });
    // Tablet and desktop: the detail page's two columns, under the header row.
    if (ctx.size !== 'phone') {
      var more = '<div>' + U.btn('Add fee', { v: 'invisible', icon: 'plus', size: d ? null : 'lg', act: 'rs:money-member:overlay:fee' }) + duesBtn('invisible', d ? null : 'lg') + '</div>';
      var side = '<div class="side">' + facts + more + '<a href="#" data-go="profile:' + m.id + '" class="t-small">View profile</a></div>';
      return { nav: 'money', back: 'Money', body: header + '<div class="detail"><div>' + title + main + '</div>' + side + '</div>', overlay: ov, toast: toast };
    }
    var row = '<div class="btn-row mn-btns">' + U.btn('Add fee', { size: 'lg', act: 'rs:money-member:overlay:fee' }) + duesBtn('default', 'lg') + '</div>';
    var viewP = '<p class="mn-viewp"><a href="#" data-go="profile:' + m.id + '">View profile</a></p>';
    return { nav: 'money', back: 'Money', body: header + (rec ? '<div style="margin-bottom:16px">' + rec + '</div>' : '') + title + '<div class="mn-pfacts">' + facts + '</div>' + row + viewP + main, overlay: ov, toast: toast };
  };

  /* ================= Setting dues ================= */
  // st.mode: edit | new | empty (only a type with no members changes) ; st.overlay: confirm ; st.errors ; st.toast
  S.moneyDuesForm = function (ctx, st) {
    st = st || {};
    var isNew = st.mode === 'new', err = st.errors;
    var none = st.mode === 'empty' ? { bad: 1 } : null;
    var list = duesOf(DUES_OWN[isNew ? 'new' : st.mode === 'empty' ? 'empty' : 'edit'], none);
    var byId = {};
    list.forEach(function (d) { byId[d.id] = d; });
    var rows = list.map(function (d) {
      var bad = err && d.id === 'pnm', up = byId[d.parent];
      var meta = U.atMembers(d.members) + (up ? ' · Builds on ' + U.esc(up.name) : '') + (up && d.own !== '' && up.amt !== '' && Number(d.own) !== Number(up.amt) ? ' · overrides its $' + up.amt : '');
      var ph = d.amt !== '' ? '$' + d.amt : 'No dues';
      var read = d.own !== '' ? (Number(d.own) === 0 ? 'Dues of $0' : '') : up ? 'Same as ' + U.esc(byId[d.from || d.parent].name) : '';
      return '<div class="row mn-amtrow"><div class="row-main"><div class="row-title">' + U.esc(d.plural) + '</div><div class="row-meta">' + meta + '</div>' + (bad ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Enter dollars and cents, like 85.00.</span></div>' : '') + '</div>' +
        '<div class="mn-amtcell">' + moneyInp(bad ? '12o' : d.own, { row: true, ph: ph, state: bad ? 'error' : '' }) + (read && !bad ? '<div class="mn-read t-small muted">' + read + '</div>' : '') + '</div></div>';
    }).join('');
    // The confirmation lists what changes, each type under its own name, leaving out types with no dues or no members (DESIGN.md › Setting dues › Saving confirms)
    var was = duesOf(DUES_OWN.now, none);
    var lines = list.filter(function (d) { return d.amt !== '' && d.members > 0 && (isNew || d.amt !== was.filter(function (w) { return w.id === d.id; })[0].amt); }).map(function (d) {
      var w = was.filter(function (x) { return x.id === d.id; })[0];
      return U.row({ title: (d.id === 'act' && !isNew ? 50 : d.members) + ' ' + DUES_GROUP[d.id] + ' owe $' + d.amt + (!isNew ? ', not $' + w.amt : '') + (d.from ? ', as ' + U.esc(U.atype(d.from)[2]) : '') + (Number(d.amt) === 0 && isNew ? ', so they’re paid in full' : '') });
    }).join('');
    // Raising an amount reopens it for whoever had finished paying (members with changed dues keep their own amount, so 50 of the 52 actives).
    if (lines && !isNew && Number(byId.act.amt) > 85) lines += U.row({ title: '53 of them had paid in full. They’ll owe the difference, and their dues task opens again.' });
    var form = (err ? errFlash(['Due date', 'PNMs']) : '') +
      (isNew ? U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true } }) : '') +
      U.field({ label: 'Due date', hint: 'Members get a notification as it comes due.', inp: { value: err ? '' : 'Fri, Mar 19', ph: 'Date', state: err ? 'error' : '', cls: 'mn-date' }, err: err ? 'Enter a due date.' : null }) +
      '<div class="field"><div class="f-label">Amounts</div><div class="f-hint">Leave empty to use the amount of the type it builds on. Enter 0.00 for no dues.</div>' + U.box({ body: rows }) + '</div>';
    var green = function (size, cls) { return U.btn('Save dues', { v: 'primary', size: size, cls: cls, act: lines ? 'rs:money-dues-form:overlay:confirm' : 'toast:Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, act: 'rs:money:tab:dues' }); };
    var b = bar2(ctx, green, cancel);
    var ov = '';
    if (st.overlay === 'confirm' && lines) ov = isNew
      ? confirm(ctx, { green: true, title: 'Set Spring 2027 dues?', text: 'Members owe these from today, due Fri, Mar 19.', affected: U.box({ body: lines }), btn: 'Set dues', act: 'toast:Saved.' })
      : confirm(ctx, { green: true, title: 'Change Spring 2027 dues?', text: 'Payments already recorded stay. Members whose dues were changed keep their own amount.', affected: U.box({ body: lines }), btn: 'Change dues', act: 'toast:Saved.' });
    return { nav: 'money', back: 'Money', width: 'form', body: head(ctx, isNew ? 'Set dues' : 'Spring 2027 dues') + '<div class="form">' + form + '</div>' + b.foot, actionBar: b.actionBar, overlay: ov, toast: st.toast };
  };

  /* ================= Late fees ================= */
  // st.on ; st.passed ; st.overlay: confirm
  S.moneyLateFees = function (ctx, st) {
    st = st || {};
    var on = !!st.on;
    var form = '<div class="field" style="margin-top:0">' + U.check(on, 'Add a late fee automatically', 'At most one per member for each term’s dues.', 'rs:money-late-fees:on:' + (!on)) + '</div>';
    // st.hitCheck: a flow rings the checkbox (a label, not a button or link).
    if (st.hitCheck) form = form.replace('class="check-row"', 'class="check-row fl-hit"');
    if (on) {
      form += '<div class="mn-indent">' + moneyField('Amount', '10.00') +
        U.field({ label: 'Grace period', hint: 'HQ adds the fee the day after the grace period ends.', input: '<div class="mn-days">' + U.input({ value: '7', style: 'width:72px' }) + '<span>days</span></div>' }) +
        (st.passed ? '<div style="margin-top:16px">' + U.flash('attention', 'Spring 2027 dues’ grace period has ended, so they won’t get late fees. Late fees start with the next dues.') + '</div>'
          : '<p class="t-small muted" style="margin-top:16px">Spring 2027 dues are due Fri, Mar 19. Anyone who still owes them on Sat, Mar 27 gets a $10.00 late fee.</p>') + '</div>';
    }
    var green = function (size, cls) { return U.btn('Save changes', { v: 'primary', size: size, cls: cls, act: on && !st.passed ? 'rs:money-late-fees:overlay:confirm' : 'toast:Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, act: 'rs:money:tab:dues' }); };
    var b = bar2(ctx, green, cancel);
    var ov = st.overlay === 'confirm' ? confirm(ctx, { green: true, title: 'Turn on late fees?', text: 'From Sat, Mar 27, anyone who still owes Spring 2027 dues gets a $10.00 late fee.', affected: U.box({ body: U.row({ title: '7 members owe Spring 2027 dues now' }) }), btn: 'Turn on late fees', act: 'toast:Saved.' }) : '';
    return { nav: 'money', back: 'Money', width: 'form', body: head(ctx, 'Late fees', 'For dues only. One-off fees and store orders never get late fees. A late fee is paid on its own: paying the dues doesn’t cover it.') + '<div class="form">' + form + '</div>' + b.foot, actionBar: b.actionBar, overlay: ov, toast: st.toast };
  };

  /* ================= A budget ================= */
  // st.over ; st.overlay: delete | record | edit ; st.empty
  S.moneyBudget = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), b = st.over ? BUDGETS[1] : BUDGETS[0], over = b[2] > b[3], viewer = st.role === 'viewer';
    var entries = st.over ? [['Mar 11', 'Bowling night lanes', 'Events', 217], ['Feb 27', 'Pizza for the chapter meeting', 'Food', 118]] : [['Mar 6', 'Beach cleanup supplies', 'Supplies', 86.4], ['Feb 6', 'Park permit', 'Events', 131.1]];
    if (st.empty) entries = [];
    var bb = st.empty ? [b[0], b[1], 0, b[3]] : b;
    var p = ctx.size === 'phone';
    // Phones and tablets (whose main column is phone-narrow): two columns that fit (What, with the date and category under it, and Amount); desktop four.
    var n3 = !d;
    var table = entries.length ? '<div class="tbl-wrap" style="position:relative"><table class="tbl' + (n3 ? ' mn-two' : '') + '"><thead><tr>' + (n3 ? '' : '<th>Date</th>') + '<th>Description</th>' + (n3 ? '' : '<th>Category</th>') + '<th class="r">Amount</th></tr></thead><tbody>' + entries.map(function (e) { return '' + (viewer ? '<tr>' : '<tr class="link" data-act="rs:money-budget:overlay:editentry">') + (n3 ? '' : '<td class="nw">' + e[0] + '</td>') + '<td' + (n3 ? '' : ' class="mn-what"') + '><div class="strong' + (n3 && !viewer ? ' mn-note' : '') + '">' + esc(e[1]) + '</div>' + (n3 ? '<div class="t-small muted">' + e[0] + ' · ' + e[2] + '</div>' : '') + '</td>' + (n3 ? '' : '<td class="nw">' + e[2] + '</td>') + '<td class="r nw tnum">' + money(e[3]) + '</td></tr>'; }).join('') +
      '<tr class="tot"><td class="strong">Total</td>' + (n3 ? '' : '<td></td><td></td>') + '<td class="r strong tnum">' + money(bb[2]) + '</td></tr></tbody></table></div>' : U.emptyRow('Nothing spent yet.');
    var main = U.box({ body: budgetRow(bb, { link: false, top: false }) }) + '<div class="mn-gap"></div>' + U.box({ title: 'Spending', counter: entries.length, body: table });
    var rec = viewer ? '' : U.btn('Record spending', { v: p ? null : 'primary', size: 'lg', act: 'rs:money-budget:overlay:record' });
    var whose = '<a href="#" data-act="' + (b[1] === 'Group' ? 'rs:group:id:' + (b[0] === 'Service Committee' ? 'service' : 'fellowship') : 'go:position') + '" aria-label="' + b[1] + ', ' + esc(b[0]) + '">' + b[1] + '</a>'; // the title has its name
    var header = pageHead(b[0], whose + ' · Spring 2027 budget' + (!p ? '' : '<div>Seen by the chair, the executive board and 2 more' + (viewer ? '' : ' · <a href="#" data-act="rs:money-budget:overlay:vis">Change</a>') + '</div>'), p ? '' : rec);
    var title = '<div class="labels mn-labels">' + (bb[2] > bb[3] ? U.lbl('danger', 'Over budget') : U.lbl('success', 'Within budget')) + '</div>';
    var ov = '';
    if (st.overlay === 'delete') ov = confirm(ctx, { title: 'Delete ' + b[0] + '’s budget?', text: 'Its ' + entries.length + ' entries stay in the ledger, without a budget.', btn: 'Delete budget', act: 'toast:Deleted.' });
    if (st.overlay === 'record') ov = entryDialog(ctx, { spend: true });
    if (st.overlay === 'editentry') ov = entryDialog(ctx, { edit: true });
    if (st.overlay === 'edit') ov = budgetDialog(ctx, { edit: true, people: true });
    if (st.overlay === 'vis') ov = budgetDialog(ctx, { visOnly: true, people: true });
    if (!p) {
      var facts = U.box({ body: '<div class="fact-l"><span class="k">Visibility</span><span>Chair, executive board and 2 more' + (viewer ? '' : '<div><a href="#" data-act="rs:money-budget:overlay:vis">Change</a></div>') + '</span></div>' });
      if (viewer) return { nav: 'money', back: 'Money', body: header + '<div class="detail"><div>' + title + main + '</div><div class="side">' + facts + '</div></div>' };
      // Desktop: Delete last in the right column. Tablet: last on the page.
      var delB = U.btn('Delete budget…', { v: 'danger-outline', size: d ? 'md' : 'lg', act: 'rs:money-budget:overlay:delete' });
      var side = '<div class="side">' + facts + '<div>' + U.btn('Edit budget', { v: 'invisible', icon: 'pencil', size: d ? null : 'lg', act: 'rs:money-budget:overlay:edit' }) + '</div>' + (d ? delB : '') + '</div>';
      return { nav: 'money', back: 'Money', body: header + '<div class="detail"><div>' + title + main + (d ? '' : '<div class="mn-del">' + delB + '</div>') + '</div>' + side + '</div>', overlay: ov, toast: st.toast };
    }
    if (viewer) return { nav: 'money', back: 'Money', body: header + title + main };
    return { nav: 'money', back: 'Money', body: header + '<div class="btn-row mn-btns">' + rec + U.btn('Edit budget', { size: 'lg', icon: 'pencil', act: 'rs:money-budget:overlay:edit' }) + '</div>' + title + main +
      '<div style="margin-top:24px">' + U.btn('Delete budget…', { v: 'danger-outline', size: 'lg', act: 'rs:money-budget:overlay:delete' }) + '</div>', overlay: ov, toast: st.toast };
  };

  var NAMES = { 'money-member': 'moneyMember', 'money-dues-form': 'moneyDuesForm', 'money-late-fees': 'moneyLateFees', 'money-budget': 'moneyBudget' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
