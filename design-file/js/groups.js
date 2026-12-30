/* Groups and positions, one page (DESIGN.md › Groups, positions and permissions › Groups and positions): the list on the left, and the details of
   whichever group or position is chosen on the right. Every name, date and address is placeholder data.
   One engine draws it twice: a still frame (S.groups with a state) and the clickable demo.
   Each drawing is an instance kept in INST by id; its buttons carry data-gp="<action>:<args>" and are handled at the end. */
window.GROUPS_PAGE = (function () {
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var ICONS = window.ICONS;
  if (!ICONS['circle-dashed']) ICONS['circle-dashed'] = '<circle cx="12" cy="12" r="9" stroke-dasharray="3.5 3.5"/>';
  if (!ICONS['user-plus']) ICONS['user-plus'] = '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>';
  var I = function (n, s) { s = s || 16; return '<svg class="i" viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[n] || '') + '</svg>'; };

  /* ---------------- Data (placeholder) ---------------- */
  var NAMES = 'Diego Flores,Priya Raman,Hannah Park,Aisha Mohammed,Marcus Brown,Alex Kim,Maya Chen,Ethan Nguyen,Jordan Lee,Sofia Garcia,Noah Williams,Grace Liu,Ryan Cooper,Lena Ortiz,Sam Rivera,Tessa Wong,Omar Haddad,Chloe Bennett,Isaac Tran,Naomi Clark,Leo Santos,Ruby Patel,Miles Carter,Elena Rossi,Kai Nakamura,Zoe Adams,Felix Moreno,Ivy Johnson,Theo Reyes,Dana Whitfield,Amara Okafor,Caleb Stone'.split(',');
  var ALUM = 'Marisol Vega,Victor Lam,Nina Castillo,Derek Holt,Paloma Ruiz,Andre Wilkes,Jasmine Ortega,Peter Yoon,Camille Dubois,Hector Salas,Megan Foster,Raj Malhotra,Bianca Lopez,Trevor Hughes,Linh Pham,Oscar Medina,Kelsey Ward,Daniel Osei,Yuki Tanaka,Monica Avila,Brandon Shaw,Alicia Fuentes'.split(',');
  var NOW = { id: 'now', n: 'Spring 2027', from: '2027-01-26', to: '2027-05-14' }, FALL = { id: 'next', n: 'Fall 2027', from: '2027-08-24', to: '2027-12-10' };
  var DOM = '@aposdsu.org', NO_ACCOUNT = ['Kai Nakamura']; // hasn't made an account yet: not offered for this term or next, and his address is checked before he can change permissions
  function run(from, n, step, skip) { var o = {}; for (var i = 0; i < n; i++) o['t' + (i + (skip || 0))] = [ALUM[(from + Math.floor(i / step)) % ALUM.length]]; return o; }
  function was(list) { var o = {}; list.forEach(function (x) { for (var i = x[0]; i <= x[1]; i++) o['t' + i] = { n: x[2], g: x[3], off: !!x[4] }; }); return o; } // what it was in past terms, when it isn't what it is now
  function data() {
    var uid = 0, pos = function (n, h, x) { var p = { id: 'p' + (++uid), n: n, h: h ? h.split(',') : [], next: [], past: {}, was: {}, ended: [], own: [], ch: [], acct: null }; for (var k in x || {}) p[k] = x[k]; return p; };
    var chair = [['Chair', 'Create tasks, post announcements']];
    var PAST = []; for (var y = 2026; y >= 2012; y--) PAST.push({ n: 'Fall ' + y, from: y + '-08-25', to: y + '-12-11' }, { n: 'Spring ' + y, from: y + '-01-21', to: y + '-05-08' });
    PAST.forEach(function (t, i) { t.id = 't' + i; });
    var pres = run(5, 27, 1.6, 3); pres.t0 = ['Diego Flores']; pres.t1 = pres.t2 = ['Derek Holt'];
    return { uid: 100, PAST: PAST, G: [
      { id: 'exec', n: 'Executive board', exec: 1, chat: 1, pos: [
        pos('President', 'Diego Flores', { acct: 'president', past: pres, own: [['President', 'Change permissions']] }),
        pos('Service Vice President', 'Priya Raman', { acct: 'service', past: { t0: ['Priya Raman'], t2: ['Victor Lam', 'Nina Castillo'], t3: ['Marisol Vega'], t4: ['Marisol Vega'] } }),
        pos('Fellowship Vice President', 'Hannah Park'), pos('Membership Vice President', 'Aisha Mohammed'),
        pos('Public Relations Vice President', 'Marcus Brown', { acct: 'pr', next: ['Ruby Patel'], past: run(8, 12, 1.5), was: was([[3, 11, 'Public Relations Chair', 'Public Relations Committee']]) }),
        pos('Secretary of Records', 'Alex Kim', { past: run(12, 16, 2), was: was([[2, 15, 'Recording Secretary', 'Executive board', 1]]) }),
        pos('Treasurer', 'Maya Chen', { acct: 'treasurer', next: ['Grace Liu'], ho: ['In progress', 'Waiting for Maya Chen'], ended: [['Sam Rivera', 'Jan 26 to Mar 2']], own: [['Treasurer money', 'Record payments, change dues, keep the ledger']], ch: [['Close events', 'Removed'], ['Email a group', 'Added']] }),
        pos('Pledge Trainer', 'Ethan Nguyen'), pos('Sergeant-at-Arms', 'Jordan Lee'), pos('Advisory Committee Chair', '')] },
      { id: 'service', n: 'Service Team', led: 'Service Vice President', chat: 1, pos: [pos('Campus Service Chair', 'Sofia Garcia', { own: chair, past: run(2, 3, 1) }), pos('Community Service Chair', 'Noah Williams,Tessa Wong', { own: chair }), pos('Nation Service Chair', '', { own: chair }), pos('Philanthropy Chair', 'Ryan Cooper', { own: chair })] },
      { id: 'fellow', n: 'Fellowship Team', led: 'Fellowship Vice President', pos: [pos('Family Head', 'Lena Ortiz,Sam Rivera', { own: chair }), pos('Interchapter Chair', 'Omar Haddad', { own: chair, past: run(14, 5, 1) }),
        pos('Leadership Chair', 'Chloe Bennett', { own: chair, past: run(4, 14, 1.4), was: was([[4, 8, 'Leadership Vice President', 'Executive board', 1], [9, 13, 'Leadership Chair', 'Leadership Committee']]) }),
        pos('Retreat Chair', '', { off: 1, past: { t6: ['Paloma Ruiz'] } }), pos('Alumni Relations Chair', '', { off: 1, past: { t9: ['Kelsey Ward'], t10: ['Kelsey Ward', 'Daniel Osei'] } })] },
      { id: 'member', n: 'Membership Team', led: 'Membership Vice President', pos: [pos('Resource Chair', 'Isaac Tran', { own: chair }), pos('Retention Chair', '', { own: chair }), pos('Equity and Inclusion Chair', '', { off: 1, past: { t5: ['Jasmine Ortega'], t6: ['Jasmine Ortega', 'Peter Yoon'] } })] },
      { id: 'pr', n: 'Public Relations Team', led: 'Public Relations Vice President', pos: [pos('Historian', 'Naomi Clark', { own: chair }), pos('Recruitment Chair', 'Leo Santos', { own: chair }), pos('Social Media Chair', '', { own: chair })] },
      { id: 'records', n: 'Records & Administration Team', led: 'Secretary of Records', pos: [pos('Inventory Chair', '', { own: chair }), pos('Technology Chair', 'Miles Carter', { own: chair })] },
      { id: 'finance', n: 'Finance Team', led: 'Treasurer', pos: [pos('Fundraising Chair', 'Elena Rossi', { own: chair })] },
      { id: 'pledge', n: 'Pledge Team', led: 'Pledge Trainer', pos: [pos('Big and Little Chair', '', { own: chair }), pos('Pledge Education Chair', 'Kai Nakamura', { own: chair })] },
      { id: 'test', n: 'Testers', sys: 1, pos: [] },
      { id: 'gone', n: 'Convention Team', gone: 1, pos: [pos('Convention Chair', '', { off: 1, past: { t11: ['Oscar Medina'] } })] }] };
  }

  /* ---------------- One instance (X is the one being drawn or changed) ---------------- */
  var INST = {}, count = 0, X = null;
  // st: at (a position's name or a group's id), open ([group ids]), more (how many past terms), term (a past term open: 't4'), menu, offs ([group ids with disabled shown]),
  // fill ('now' | 'next'), dlg ({ k: kind, ... }), toast, q ({ now: 'an' }), act (which result is highlighted), noNext, noExec, empty, loading, failed, view ('holder'), allFilled, refuse
  function make(st, size) {
    var d = data(), x = { id: 'g' + (++count), size: size, G: d.G, PAST: d.PAST, uid: d.uid, NEXT: st.noNext ? null : FALL, open: {}, offs: {}, sel: null, q: st.q || {}, act: st.act == null ? -1 : st.act, more: st.more || 10, openT: st.term || null, menuT: !!st.menu, filling: st.fill || '', dlg: st.dlg || null, toast: st.toast || null, snap: null, st: st };
    X = x;
    if (st.noExec) x.G.forEach(function (g) { g.exec = 0; g.led = null; });
    if (st.empty) x.G = [];
    if (st.allFilled) all().forEach(function (y) { if (!y.p.h.length) y.p.h = ['Dana Whitfield']; });
    (st.open || ['exec']).forEach(function (i) { x.open[i] = 1; }); (st.offs || []).forEach(function (i) { x.offs[i] = 1; });
    if (st.fill) { var e = empties()[0]; x.sel = e ? e.p.id : null; }
    if (st.at) { var p = everyPos().filter(function (y) { return y.p.n === st.at; })[0]; x.sel = p ? p.p.id : st.at; if (p) x.open[p.g.id] = 1; else x.open[st.at] = 1; if (p && p.p.off) x.offs[p.g.id] = 1; }
    else if (!x.sel && size === 'desktop' && x.G.length) x.sel = x.G[0].pos[0].id;
    INST[x.id] = x; return x;
  }
  var desk = function () { return X.size === 'desktop'; };
  var on = function (p) { return !p.off; };
  function everyPos() { return X.G.reduce(function (a, g) { return a.concat(g.pos.map(function (p) { return { g: g, p: p }; })); }, []); }
  function all() { return everyPos().filter(function (x) { return on(x.p); }); }
  function findP(id) { return everyPos().filter(function (x) { return x.p.id === id; })[0]; }
  function findG(id) { return X.G.filter(function (g) { return g.id === id; })[0]; }
  function board() { return X.G.filter(function (g) { return g.exec; })[0]; }
  function led(n) { return X.G.filter(function (g) { return g.led === n; }); }
  function key() { return X.filling === 'next' ? 'next' : 'now'; } // the list shows this term, except while next term is being assigned
  function empties() { return all().filter(function (x) { return !getL(x.p, key()).length; }); }
  function termOf(k) { return k === 'now' ? NOW : k === 'next' ? X.NEXT : X.PAST.filter(function (t) { return t.id === k; })[0]; }
  function getL(p, k) { return k === 'now' ? p.h : k === 'next' ? p.next : p.past[k] || []; }
  function setL(p, k, v) { if (k === 'now') p.h = v; else if (k === 'next') p.next = v; else p.past[k] = v; }
  function ever(p) { return p.h.length || p.next.length || p.ended.length || X.PAST.some(function (t) { return getL(p, t.id).length; }); }
  function and(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function names(a) { return a.length > 3 ? a.slice(0, 3).join(', ') + ' and ' + (a.length - 3) + ' more' : and(a); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function day(d) { return new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }
  function since(p, n) { var s = ''; for (var i = 0; i < X.PAST.length; i++) { if (getL(p, X.PAST[i].id).indexOf(n) < 0) break; s = X.PAST[i].n; } return s; }

  /* ---------------- Pieces ---------------- */
  function btn(t, a, o) {
    o = o || {};
    return '<button type="button" class="btn ' + (o.v || '') + ' ' + (desk() ? o.sz || 'md' : 'lg') + (o.cls ? ' ' + o.cls : '') + '" data-gp="' + esc(a) + '"' + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + '>' + (o.icon ? I(o.icon) : '') + (t ? '<span class="lt">' + esc(t) + '</span>' : '') + '</button>';
  }
  function link(t, a, aria) { return '<a href="#" data-gp="' + esc(a) + '"' + (aria ? ' aria-label="' + esc(aria) + '"' : '') + '>' + esc(t) + '</a>'; }
  function av(n) { return '<span class="av s32"><span class="lt">' + esc(n.split(' ').map(function (x) { return x[0]; }).join('').slice(0, 2)) + '</span></span>'; }
  function lbl(c, t) { return '<span class="lbl ' + c + '"><span class="lt">' + esc(t) + '</span></span>'; }
  function box(h, b, extra, cls) { return '<section class="box' + (cls ? ' ' + cls : '') + '"><div class="box-h"><h3 class="t-section">' + h + '</h3>' + (extra ? '<div class="aside">' + extra + '</div>' : '') + '</div>' + b + '</section>'; }
  function flash(c, t, more) { return '<div class="flash ' + c + '">' + I('circle-alert') + '<div>' + t + (more ? '<div class="t-small">' + more + '</div>' : '') + '</div></div>'; }
  function row(t, m, right, lead) { return '<div class="row op-h">' + (lead || '') + '<div class="row-main"><div class="row-title">' + t + '</div>' + (m ? '<div class="row-meta">' + m + '</div>' : '') + '</div>' + (right || '') + '</div>'; }

  /* ---------------- The list ---------------- */
  function posRow(p, k) {
    var L = getL(p, k), cur = X.sel === p.id;
    var right = p.off ? '<span class="op-ph muted">' + (lastHeld(p) ? 'Last held ' + esc(lastHeld(p)) : '') + '</span>' : '<span class="op-ph' + (L.length ? '' : ' none') + '">' + (L.length ? esc(names(L)) : 'Not assigned') + '</span>';
    return '<li><button type="button" class="op-p' + (cur ? ' on' : '') + (p.off ? ' off' : '') + '" data-gp="pos:' + esc(p.id) + '"' + (cur ? ' aria-current="true"' : '') + '><span class="op-pn">' + esc(p.n) + '</span>' + right + '</button></li>';
  }
  function lastHeld(p) { var t = X.PAST.filter(function (t) { return getL(p, t.id).length; })[0]; return p.ended.length ? NOW.n : t ? t.n : ''; }
  function offRows(g) {
    var off = g.pos.filter(function (p) { return p.off; }); if (!off.length) return '';
    var o = X.offs[g.id];
    return '<li><button type="button" class="op-p op-dis" data-gp="offs:' + esc(g.id) + '" aria-expanded="' + !!o + '" aria-label="' + plural(off.length, 'disabled position') + ' in ' + esc(g.n) + '">' + I(o ? 'chevron-down' : 'chevron-right') + '<span>' + off.length + ' disabled</span></button></li>' + (o ? off.map(function (p) { return posRow(p, 'now'); }).join('') : '');
  }
  function list() {
    var k = key(), n = all().length, e = empties().length, live = X.G.filter(function (g) { return !g.gone; }), allOpen = live.every(function (g) { return !g.pos.length || X.open[g.id]; });
    var h = '<section class="box op-list"><div class="box-h"><h2 class="t-section">' + esc(termOf(k).n) + '</h2><span class="t-small muted">' + (n - e) + ' of ' + n + ' assigned</span><div class="aside">' +
      (X.filling === 'next' ? btn('Done', 'done', { v: 'invisible', sz: 'sm' }) : (X.NEXT && X.size !== 'phone' ? btn('Assign ' + X.NEXT.n, 'run:next', { v: 'invisible', sz: 'sm' }) : '') + btn(allOpen ? 'Collapse all' : 'Expand all', 'all', { v: 'invisible', sz: 'sm' })) + '</div></div>';
    live.forEach(function (g) {
      var o = !!X.open[g.id], ps = g.pos.filter(on), em = ps.filter(function (p) { return !getL(p, k).length; }).length, l = g.led && ps && all().filter(function (x) { return x.g.exec && x.p.n === g.led; })[0], by = l ? getL(l.p, k) : [];
      var sub = plural(ps.length, 'position') + (l ? ' · Led by ' + esc(by.length ? names(by) : l.p.n) : '');
      h += '<div class="op-g' + (X.sel === g.id ? ' on' : '') + '"><button type="button" class="op-tw" data-gp="tog:' + esc(g.id) + '" aria-expanded="' + o + '" aria-label="' + (o ? 'Collapse ' : 'Expand ') + esc(g.n) + '">' + I(o ? 'chevron-down' : 'chevron-right') + '</button><button type="button" class="op-gb" data-gp="grp:' + esc(g.id) + '"><span class="op-gt">' + esc(g.n) + (g.exec && !/executive\s+board/i.test(g.n) ? ' ' + lbl('', 'Executive board') : '') + '</span><span class="op-gs">' + sub + '</span></button>' + (em ? '<span class="lbl attention"><span class="lt">' + em + ' not assigned</span></span>' : '') + '</div>';
      if (o) h += '<ul class="op-ps">' + ps.map(function (p) { return posRow(p, k); }).join('') + (ps.length ? '' : '<li class="op-no">No positions</li>') + offRows(g) +
        (desk() ? '' : '<li><button type="button" class="op-p op-more" data-gp="det:' + esc(g.id) + '"><span class="op-pn">Group details</span>' + I('chevron-right') + '</button></li>') + '</ul>';
    });
    var gone = X.G.filter(function (g) { return g.gone && g.pos.some(function (p) { return p.off; }); }), gp = gone.reduce(function (a, g) { return a.concat(g.pos.filter(function (p) { return p.off; })); }, []);
    if (gp.length) { var o = X.offs.gone; h += '<ul class="op-ps op-gone"><li><button type="button" class="op-p op-dis" data-gp="offs:gone" aria-expanded="' + !!o + '">' + I(o ? 'chevron-down' : 'chevron-right') + '<span>' + gp.length + ' disabled in deleted groups</span></button></li>' + (o ? gp.map(function (p) { return posRow(p, 'now'); }).join('') : '') + '</ul>'; }
    return h + '</section>';
  }

  /* ---------------- A position ---------------- */
  function field(k) {
    var v = X.q[k] || '', open = X.st.q && X.st.q[k] != null && !X.live;
    return '<div class="op-add"><div class="inp">' + I('user-plus') + '<input id="' + X.id + '-add-' + esc(k) + '" data-gpk="' + esc(k) + '" autocomplete="off" role="combobox" aria-expanded="false" aria-label="Add member, ' + esc(termOf(k).n) + '" placeholder="Add member" value="' + esc(v) + '"></div><div class="op-sug" role="listbox"' + (open ? '' : ' hidden') + '>' + (open ? sugHtml(k) : '') + '</div>' + (k === key() ? hint() : '') + '</div>';
  }
  function nextEmpty(id) { var a = all(), i = a.map(function (x) { return x.p.id; }).indexOf(id); return a.slice(i + 1).concat(a.slice(0, i)).filter(function (x) { return !getL(x.p, key()).length; })[0]; }
  function hint() { var nx = X.filling && nextEmpty(X.sel); return !nx ? '' : '<div class="op-hint t-small muted">' + (desk() ? 'Next: ' + esc(nx.p.n) + ' (Enter)' : link('Next: ' + nx.p.n, 'nx:' + nx.p.id)) + '</div>'; }
  function person(k, p, n) {
    var m = [], ro = X.st.view === 'holder';
    if (k === 'now' && since(p, n)) m.push('Since ' + esc(since(p, n)));
    if (k === 'now' && !ro) all().forEach(function (x) { if (x.p !== p && x.p.h.indexOf(n) >= 0) m.push('Also ' + esc(x.p.n)); });
    return row(esc(n), m.join(' · '), ro ? '' : btn('', 'rm:' + k + ':' + n, { v: 'icon', icon: 'x', aria: 'Remove ' + n + ', ' + termOf(k).n }), av(n));
  }
  function live(k, p) {
    var t = termOf(k), L = getL(p, k), ro = X.st.view === 'holder', x = '';
    if (k === 'next' && !L.length && p.h.length) x = '<p class="op-w t-small muted">If not assigned, ' + esc(names(p.h)) + ' continue' + (p.h.length > 1 ? '' : 's') + '.</p>';
    if (ro && !L.length && !x) x = '<p class="op-w t-small muted">Not assigned</p>';
    var ho = k === 'next' && p.ho && L.length && !X.st.noTransitions ? row('Hand-over', esc(p.ho[1]), lbl(p.ho[0] === 'Done' ? 'done' : '', p.ho[0]) + (ro ? '' : '<button type="button" class="btn ' + (desk() ? 'sm' : 'lg') + '" data-go="handover"><span class="lt">Open</span></button>')) : '';
    var ended = k === 'now' ? p.ended.map(function (e, i) { return row('<span class="muted">' + esc(e[0]) + '</span>', esc(e[1]), ro ? '' : btn('', 'unrec:' + i, { v: 'icon', icon: 'x', aria: 'Delete the record of ' + e[0] }), av(e[0])); }).join('') : '';
    return '<div class="op-term"><div class="op-th"><h4>' + esc(t.n) + '</h4>' + (k === 'now' ? lbl('success', 'Current') : '') + '<span class="aside">' + (k === 'now' ? day(t.from) + ' to ' + day(t.to) : 'From ' + day(t.from)) + '</span></div>' + L.map(function (n) { return person(k, p, n); }).join('') + ended + x + ho + (ro ? '<div class="op-gapb"></div>' : field(k)) + '</div>';
  }
  function wasAt(p, t) { return p.was[t.id] || null; }
  function wasText(w) { return '<b>' + esc(w.n) + '</b> · ' + esc(w.g) + (w.off ? ', officers' : ''); }
  function pastRow(t, p) {
    var L = getL(p, t.id), txt = L.length ? esc(names(L)) : 'No record', w = wasAt(p, t) || { n: p.n, g: (findP(p.id).g).n, off: !!findP(p.id).g.exec };
    if (X.st.view === 'holder') return '<div class="op-past ro"><span class="op-pt">' + esc(t.n) + '</span><span class="op-pp">' + txt + '</span></div>';
    if (X.openT !== t.id) return '<button type="button" class="op-past" data-gp="edT:' + esc(t.id) + '" aria-label="Edit ' + esc(t.n) + ', ' + txt + '"><span class="op-pt">' + esc(t.n) + '</span><span class="op-pp' + (L.length ? '' : ' muted') + '">' + txt + '</span>' + I('pencil', 14) + '</button>';
    return '<div class="op-term op-open"><div class="op-th"><h4>' + esc(t.n) + '</h4><span class="aside">' + day(t.from) + ' to ' + day(t.to) + ', ' + esc(t.to.slice(0, 4)) + '</span></div><div class="op-w t-small muted">' + wasText(w) + ' · ' + link('Edit', 'was:' + t.id, 'Edit the name and group in ' + t.n) + '</div>' + L.map(function (n) { return person(t.id, p, n); }).join('') + field(t.id) + '<div class="op-pf">' + btn('Done', 'edT:', { sz: 'sm' }) + '</div></div>';
  }
  function holders(p) {
    var P = X.PAST, last = -1, rows = [], gap = [], ro = X.st.view === 'holder'; P.forEach(function (t, i) { if (getL(p, t.id).length) last = i; });
    function flush() { if (gap.length === 1) rows.push({ t: gap[0] }); else if (gap.length) rows.push({ gap: gap }); gap = []; }
    P.forEach(function (t, i) { if (t.id === X.openT || (i <= last && getL(p, t.id).length)) { flush(); rows.push({ t: t }); } else if (i <= last) gap.push(t); }); flush();
    var vis = rows.slice(0, X.more), oi = -1; rows.forEach(function (r, i) { if (r.t && r.t.id === X.openT) oi = i; }); if (oi >= vis.length) vis = rows.slice(0, oi + 1);
    // A heading wherever the name or group was different from the terms above it, so a name that comes back is said again.
    var g = findP(p.id).g, cur = JSON.stringify([p.n, g.n, !!g.exec]);
    var lines = vis.map(function (x) {
      if (x.gap) return '<div class="op-gap t-small muted">' + esc(x.gap[x.gap.length - 1].n) + ' to ' + esc(x.gap[0].n) + ' · No record</div>';
      var w = wasAt(p, x.t) || { n: p.n, g: g.n, off: !!g.exec }, s = JSON.stringify([w.n, w.g, !!w.off]), c = s !== cur ? '<div class="op-was t-small muted">' + wasText(w) + '</div>' : ''; cur = s; return c + pastRow(x.t, p);
    }).join('');
    var free = P.filter(function (t) { return !getL(p, t.id).length; });
    return box('Holders', (p.off ? '' : (X.NEXT ? live('next', p) : '') + live('now', p)) + (lines || p.off && p.ended.length ? '<div class="op-hist' + (p.off ? ' first' : '') + '">' + (p.off ? p.ended.map(function (e) { return '<div class="op-past ro"><span class="op-pt">' + NOW.n + '</span><span class="op-pp">' + esc(e[0]) + ' <span class="t-small muted">' + esc(e[1]) + '</span></span></div>'; }).join('') : '') + lines + '</div>' : '') +
      (rows.length > vis.length ? '<div class="op-pl">' + btn('Show more', 'more', { sz: 'sm', aria: 'Show more past terms' }) + '</div>' : '') +
      (ro ? '' : '<div class="op-pl op-ma"><a href="#" data-gp="menuT" aria-haspopup="menu" aria-expanded="' + X.menuT + '">Add past term</a>' + (X.menuT ? '<div class="op-menu" role="menu">' + free.map(function (t) { return '<button type="button" role="menuitem" data-gp="edT:' + esc(t.id) + '">' + esc(t.n) + '</button>'; }).join('') + '<button type="button" role="menuitem" class="sep" data-gp="addT:past">Other term…</button></div>' : '') + '</div>'),
      X.NEXT || p.off || ro ? '' : link('Add next term', 'addT:next'), 'op-hold');
  }
  function perms(p, g) {
    var a = []; if (g.exec) a.push(['Executive board', 'See reports, edit every calendar, close events, post announcements', 'Group']); led(p.n).forEach(function (t) { if (g.exec && t.chat) a.push(['Service calendar', 'Edit the ' + t.n + ' calendar', 'Leads ' + t.n]); }); p.own.forEach(function (o) { a.push([o[0], o[1], 'Position']); }); return a;
  }
  function panePos(x) {
    var g = x.g, p = x.p, ro = X.st.view === 'holder', T = g.exec ? led(p.n) : [], pr = perms(p, g);
    var head = '<div class="op-hd"><div class="op-tl"><h2 class="t-page">' + esc(p.n) + '</h2>' + (p.off ? lbl('', 'Disabled') : '') + '</div><p class="t-small muted">' + esc(g.n) + (g.gone ? ' (deleted)' : '') + (T.length ? ' · Leads ' + T.map(function (t) { return ro ? esc(t.n) : link(t.n, 'grp1:' + t.id); }).join(', ') : '') + '</p></div>';
    var acct = box('Position account', '<div class="row op-ac"><div class="row-main' + (p.acct ? '' : ' muted') + '">' + (p.acct ? '<span class="t-mono">' + esc(p.acct + DOM) + '</span>' : 'Not set') + '</div>' + (p.acct ? btn('', 'mock:Copied.', { v: 'icon', icon: 'copy', aria: 'Copy address' }) : '') + (ro || p.off ? '' : btn(p.acct ? 'Change' : 'Set', 'acct', { sz: 'sm' })) + '</div>');
    if (p.off) return head + '<div class="op-ft top">' + btn('Enable', 'enable', { v: 'primary' }) + '</div>' + holders(p) + (p.acct ? acct : '');
    return head + holders(p) + acct +
      box('Permissions', pr.map(function (c) { return row(esc(c[0]), esc(c[1]), '<span class="t-small muted">' + esc(c[2]) + '</span>'); }).join('') + p.ch.map(function (c, i) { return row(esc(c[0]), '', lbl('default', c[1]) + (ro ? '' : btn('', 'unch:' + i, { v: 'icon', icon: 'x', aria: 'Undo the change to ' + c[0] }))); }).join('') + (pr.length || p.ch.length ? '' : '<div class="row muted">None</div>'), ro ? '' : link('Edit', 'perm', 'Edit permissions')) +
      (ro ? '' : '<div class="op-ft">' + btn('Rename', 'rename', { icon: 'pencil' }) + btn('Move', 'move', { icon: 'folder-input', aria: 'Move to another group' }) + (ever(p) ? btn('Disable', 'disable', { v: 'danger-outline' }) : btn('Delete', 'del', { v: 'danger-outline' })) + '</div>');
  }

  /* ---------------- A group ---------------- */
  function paneGrp(g) {
    var l = g.led && all().filter(function (x) { return x.g.exec && x.p.n === g.led; })[0];
    return '<div class="op-hd"><h2 class="t-page">' + esc(g.n) + '</h2>' + (g.exec ? '<p class="t-small muted">Holders are officers.</p>' : g.sys ? '<p class="t-small muted">Holders can use features in testing.</p>' : '') + '</div>' +
      '<div class="op-ft top">' + btn('New position', 'newpos', { icon: 'plus' }) + btn('Edit', 'edit', { icon: 'pencil', aria: 'Edit group' }) + '</div>' +
      (g.exec || g.sys ? '' : box('Led by', l ? row(link(l.p.n, 'pos:' + l.p.id), esc(l.p.h.length ? names(l.p.h) : 'Not assigned'), btn('Change', 'edit:led', { sz: 'sm' }), l.p.h.length ? av(l.p.h[0]) : '') : '<div class="row op-ac"><div class="row-main muted">Not assigned</div>' + btn('Assign', 'edit:led', { sz: 'sm' }) + '</div>')) +
      (g.sys || X.st.noChat ? '' : box('Chat', g.chat ? row(esc(g.n), '9 people', '<button type="button" class="btn ' + (desk() ? 'sm' : 'lg') + '" data-act="msg:perms"><span class="lt">Open</span></button>') : '<div class="row op-ac"><div class="row-main muted">None</div>' + btn('Create', 'chat', { sz: 'sm' }) + '</div>')) +
      (g.exec || g.sys ? '' : '<div class="op-ft">' + btn('Delete group', 'del', { v: 'danger-outline' }) + '</div>');
  }

  /* ---------------- Dialogs (kind in X.dlg.k) ---------------- */
  function fld(i, l, o) {
    var id = X.id + '-f' + i, c = '';
    if (o.o) c = '<div class="inp"><select id="' + id + '"' + (o.off ? ' disabled' : '') + '>' + o.o.map(function (x) { return '<option' + (x === o.v ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></div>';
    else if (o.c != null) return '<div class="field"><label class="op-ck"><input type="checkbox" id="' + id + '"' + (o.c ? ' checked' : '') + (o.act ? ' data-gp="' + o.act + '"' : '') + '><span>' + esc(l) + (o.h ? '<span class="t-small muted">' + esc(o.h) + '</span>' : '') + '</span></label></div>';
    else c = '<div class="inp' + (o.e ? ' error' : '') + '"><input id="' + id + '" type="' + (o.t || 'text') + '"' + (o.t ? ' required' : '') + ' placeholder="' + esc(o.ph || '') + '" value="' + esc(o.v || '') + '"></div>';
    return '<div class="field"><label class="f-label" for="' + id + '">' + esc(l) + '</label>' + c + (o.e ? '<div class="f-err t-small">' + esc(o.e) + '</div>' : '') + (o.h ? '<div class="t-small muted op-fh">' + o.h + '</div>' : '') + '</div>';
  }
  var gnames = function () { return X.G.filter(function (g) { return !g.gone; }).map(function (g) { return g.n; }); };
  function permText(p, g) { return perms(p, g).map(function (c) { return c[0]; }); }
  function loses(p, g, n) { // what someone loses with this position: said only where it's so
    var other = all().some(function (x) { return x.p !== p && x.g.exec && x.p.h.indexOf(n) >= 0; }), a = permText(p, g);
    return (g.exec && !other ? 'No longer an officer. ' : '') + (a.length ? 'Loses permissions: ' + a.join(', ') + '.' : '');
  }
  function dlgDef() {
    var d = X.dlg, x = findP(X.sel), g = x ? x.g : findG(X.sel), p = x && x.p, r = {}, gb = '';
    function rows(a) { return '<div class="box">' + a.join('') + '</div>'; }
    switch (d.k) {
      case 'rm': r = { t: 'Remove ' + d.n + ' from ' + p.n + '?', b: (d.refused ? '' : '<p>' + esc(loses(p, g, d.n)) + '</p>') + (d.refused ? flash('danger', esc(d.n) + ' is the only person who can change permissions.', 'Assign another admin first.') : fld(0, 'Added in error', { c: false, h: 'No record is kept.' })), ok: 'Remove', red: 1, off: d.refused }; break;
      case 'disable':
        var a = p.h.map(function (n) { return row(esc(n), esc(loses(p, g, n)), '', av(n)); }).concat(p.next.map(function (n) { return row(esc(n), 'Removed from ' + esc(X.NEXT.n) + '.', '', av(n)); }));
        if (g.exec) led(p.n).forEach(function (t) { a.push(row(esc(t.n), 'No longer led by anyone.', '', '<span class="op-ic">' + I('users') + '</span>')); });
        if (p.acct) a.push(row('<span class="t-mono">' + esc(p.acct + DOM) + '</span>', 'Change its password. ' + esc(and(p.h)) + ' can still sign in.', '', '<span class="op-ic">' + I('mail') + '</span>'));
        if (p.n === 'Treasurer') a.push(row('Treasurer in Settings', 'Not set until another position is chosen.', '', '<span class="op-ic">' + I('banknote') + '</span>'));
        r = { t: 'Disable ' + p.n + '?', b: rows(a), ok: 'Disable', red: 1 }; break;
      case 'enable':
        var clash = d.clash, gone = g.gone;
        r = { t: 'Enable ' + p.n, b: (gone ? fld(0, 'Group', { o: gnames(), v: d.g || 'Fellowship Team', h: esc(g.n) + ' was deleted.' }) : '') + (clash ? fld(1, 'Name', { v: d.v || p.n, e: clash + ' already has ' + p.n + '.' }) : ''), ok: 'Enable' }; break;
      case 'rename': r = { t: 'Rename position', b: fld(0, 'Name', { v: d.v || p.n, h: 'Past terms keep the old name.', e: d.err }) + fld(1, 'Also change past terms', { c: false, h: 'For spelling corrections.' }), ok: 'Save' }; break;
      case 'was': var t = termOf(d.t), w = wasAt(p, t) || { n: p.n, g: g.n, off: !!g.exec }, st = stretch(p, t);
        r = { t: t.n, b: fld(0, 'Name', { v: w.n }) + fld(1, 'Group', { v: w.g }) + fld(2, 'Holders were officers', { c: !!w.off }) + (st.length > 1 ? fld(3, 'Apply to', { o: [t.n + ' only', st[st.length - 1].n + ' to ' + st[0].n], v: st[st.length - 1].n + ' to ' + st[0].n }) : ''), ok: 'Save' }; break;
      case 'move': r = { t: 'Move ' + p.n, b: fld(0, 'Group', { o: gnames(), v: d.to || g.n, h: 'Past terms stay in ' + esc(g.n) + '.', e: d.err }) + (d.ask ? rows(moveRows(p, g, X.G.filter(function (y) { return y.n === d.to; })[0])) : ''), ok: 'Move' }; break;
      case 'newpos': r = { t: 'New position', b: fld(0, 'Name', { v: d.v || '', e: d.err, h: d.found ? esc(d.v) + ' is disabled. ' + link('Enable it', 'enOld:' + d.found) : '' }), ok: 'Add' }; break;
      case 'newgrp': case 'edit':
        var nw = d.k === 'newgrp', ex = !nw && g.exec, b = board(), opts = ['Not assigned'].concat(b ? b.pos.filter(on).map(function (q) { return q.n; }) : []);
        r = { t: nw ? 'New group' : 'Edit group', b: fld(0, 'Name', { v: d.v != null ? d.v : nw ? '' : g.n, h: nw ? '' : 'Past terms keep the old name.', e: d.err }) + (nw ? '' : fld(3, 'Also change past terms', { c: !!d.also, h: 'For spelling corrections.' })) + (ex || d.ex || (!nw && g.sys) ? '' : fld(1, 'Led by', { o: opts, v: d.led || (nw ? '' : g.led) || 'Not assigned', off: !b, h: b ? 'Gets the group’s permissions.' : 'Requires an executive board.' })) + (ex || (!nw && g.sys) ? '' : fld(2, 'Executive board', { c: !!d.ex, act: 'exTick', h: 'Holders are officers.' + (b ? ' Replaces ' + b.n + '.' : '') })), ok: nw ? 'Create' : 'Save' }; break;
      case 'lead': r = { t: 'Change who leads ' + g.n + '?', b: rows(d.on.map(function (n) { return row(esc(n), 'Gets the group’s permissions.', '', av(n)); }).concat(d.off.map(function (n) { return row(esc(n), 'Loses the group’s permissions.', '', av(n)); }))), ok: 'Save' }; break;
      case 'exec': var ob = board(), stop = ob ? uniq(ob) : [], go = uniq(g);
        r = { t: 'Make ' + g.n + ' the executive board?', b: rows([row(plural(stop.length, 'member') + ' no longer officers', esc(names(stop))), row(plural(go.length, 'member') + ' become officers', esc(names(go))), row(plural(X.G.filter(function (y) { return y.led; }).length, 'group') + ' no longer led by anyone', '')]), ok: 'Save', red: 1 }; break;
      case 'delg': var held = g.pos.filter(ever), h2 = uniq(g);
        r = { t: 'Delete ' + g.n + '?', b: rows([h2.length ? row(plural(h2.length, 'member') + ' lose these positions', esc(names(h2))) : '', held.length ? row(plural(held.length, 'position') + ' disabled', 'History is kept.') : '', g.pos.length > held.length ? row(plural(g.pos.length - held.length, 'position') + ' deleted', 'No holders on record.') : '', g.led ? row(esc(g.led), 'Loses the group’s permissions.') : '', g.chat ? row('Chat', 'Deleted after 30 days.') : ''].filter(Boolean)), ok: 'Delete', red: 1 }; break;
      case 'del': r = { t: 'Delete ' + p.n + '?', b: '', ok: 'Delete', red: 1 }; break;
      case 'acct': r = X.st.noDomain ? { t: 'Position account', b: '<p>Requires the chapter’s Google Workspace domain. <a href="#" data-go="ch-general">Add it in Settings</a></p>', off: 1 } : { t: 'Position account', b: fld(0, 'Chapter Google account', { v: p.acct ? p.acct + DOM : '', ph: 'name' + DOM, e: d.err ? 'Use an ' + DOM + ' address.' : '' }), ok: 'Save', left: p.acct ? btn('Remove', 'acctRm', { v: 'invisible', cls: 'op-red' }) : '' }; break;
      case 'perm': r = { t: 'Edit permissions', b: fld(0, 'Permission', { o: ['Choose', 'Change permissions', 'Close events', 'Create tasks', 'Email a group', 'Post announcements', 'View reports'], v: d.v || 'Choose', e: d.err ? 'Choose a permission.' : '' }) + fld(1, 'Change', { o: ['Add', 'Remove'], v: d.c || 'Add', h: 'Applies to later holders too.' }) + (d.refused ? flash('danger', esc(d.refused) + ' is the only person who can change permissions.', 'Assign another admin first.') : ''), ok: 'Save' }; break;
      case 'addT': r = { t: d.next ? 'Add next term' : 'Add past term', b: '<p>Adds the term for the whole chapter.</p>' + fld(0, 'Name', { ph: d.next ? 'Fall 2027' : 'Fall 2011' }) + fld(1, 'First day', { t: 'date' }) + fld(2, 'Last day', { t: 'date' }), ok: 'Add' }; break;
      case 'email': r = { t: 'Confirm ' + d.n + '’s email', b: '<p>They have no account yet. Whoever opens this inbox can change permissions. Confirm the address in person or by phone.</p>' + rows([row('<span class="t-mono">kai.nakamura@example.edu</span>', 'Changed by Priya Raman')]), ok: 'Confirm' }; break;
      case 'unrec': r = { t: 'Delete the record of ' + p.ended[d.i][0] + '?', b: '<p>' + esc(p.n) + ', ' + esc(p.ended[d.i][1]) + '.</p>', ok: 'Delete', red: 1 }; break;
    }
    return r;
  }
  function uniq(g) { var s = []; g.pos.forEach(function (p) { p.h.forEach(function (n) { if (s.indexOf(n) < 0) s.push(n); }); }); return s; }
  function moveRows(p, g, to) { return p.h.map(function (n) { return row(esc(n), to.exec ? 'Becomes an officer. Gets permissions: Executive board.' : 'No longer an officer. Loses permissions: ' + and(['Executive board'].concat(led(p.n).filter(function (t) { return t.chat; }).map(function () { return 'Service calendar'; }))) + '.', '', av(n)); }).concat(g.exec ? led(p.n).map(function (t) { return row(esc(t.n), 'No longer led by anyone.', '', '<span class="op-ic">' + I('users') + '</span>'); }) : []); }
  function stretch(p, t) { // the run of terms around t that had the same name and group
    var same = function (a) { return JSON.stringify(wasAt(p, a) || 0) === JSON.stringify(wasAt(p, t) || 0); }, i = X.PAST.indexOf(t), a = i, b = i; while (a > 0 && same(X.PAST[a - 1]) && getL(p, X.PAST[a - 1].id).length) a--; while (b < X.PAST.length - 1 && same(X.PAST[b + 1]) && getL(p, X.PAST[b + 1].id).length) b++; return X.PAST.slice(a, b + 1);
  }
  function dialog() {
    if (!X.dlg) return ''; var r = dlgDef(), ph = X.size === 'phone', c = btn('Cancel', 'x'), ok = r.off ? '' : '<button type="submit" class="btn ' + (desk() ? 'md ' : 'lg ') + (r.red ? 'danger' : 'primary') + '"><span class="lt">' + esc(r.ok) + '</span></button>';
    return '<div class="op-ov" data-gpi="' + X.id + '"><div class="backdrop" data-gp="x"></div><form class="' + (ph ? 'sheet' : 'dialog') + '" role="dialog" aria-modal="true" aria-label="' + esc(r.t) + '">' + (ph ? '<div class="grab" aria-hidden="true"></div>' : '') + '<div class="dlg-h"><h2 class="t-section">' + esc(r.t) + '</h2>' + btn('', 'x', { v: 'icon', icon: 'x', aria: 'Close' }) + '</div>' + (r.b ? '<div class="dlg-b">' + r.b + '</div>' : '') + '<div class="dlg-f' + (ph ? ' stack-btns' : '') + '">' + (ph ? ok + c + (r.left || '') : (r.left ? r.left + '<span style="flex:1"></span>' : '') + c + ok) + '</div></form></div>';
  }
  function toastHtml() { return !X.toast || X.dlg ? '' : '<div class="op-tw2" data-gpi="' + X.id + '"><div class="toast op-toast' + (X.toast.bad ? ' bad' : '') + '" role="status">' + I(X.toast.bad ? 'circle-alert' : 'circle-check') + '<span>' + esc(X.toast.t) + '</span>' + (X.toast.undo ? '<button class="btn invisible sm act" type="button" data-gp="undo"><span class="lt">Undo</span></button>' : '') + '</div></div>'; }

  /* ---------------- The page ---------------- */
  function pane() { var x = X.sel && findP(X.sel), g = !x && X.sel && findG(X.sel); return x ? panePos(x) : g ? paneGrp(g) : ''; }
  function detail() { return X.st.view === 'holder' || (!desk() && !!X.sel && !!pane()); }
  function content() {
    var ph = X.size === 'phone', st = X.st;
    if (st.view === 'holder') return '<div class="op-pane ph-pane">' + pane() + '</div>';
    if (detail()) return '<div class="op-pane ph-pane">' + pane() + '</div>';
    var e = X.G.length ? empties() : [];
    var head = '<div class="ph-wrap"><div class="ph c ' + (ph ? '' : 'row1') + ' ph-line"><h1 class="t-page"' + (ph ? ' style="flex:1"' : '') + '>Groups and positions</h1>' + (ph ? '' : '<span class="ph-gap"></span>') + (!X.G.length || st.loading || st.failed ? '' : ph ? btn('', 'newgrp', { v: 'icon', icon: 'plus', aria: 'New group' }) : btn('New group', 'newgrp', { v: 'primary' })) + '</div></div>';
    if (st.failed) return head + '<div style="margin-top:16px">' + flash('danger', 'Couldn’t load this page.', btn('Try again', 'retry', { sz: 'sm' })) + '</div>';
    if (st.loading) return head + '<div' + (desk() ? ' class="op-cols"' : '') + '><section class="box op-list"><div class="box-h"></div>' + [1, 0, 0, 0, 1].map(function (g) { return '<div class="op-p" style="' + (g ? 'padding-left:16px' : '') + '"><span class="skel" style="width:' + (g ? 180 : 140) + 'px;height:12px"></span></div>'; }).join('') + '</section></div>';
    if (!X.G.length) return head + '<section class="box" style="margin-top:16px"><div class="empty">' + I('network', 24) + '<h3 class="t-section">No groups</h3>' + btn('New group', 'newgrp') + '</div></section>';
    var bn = !board() ? '<div class="banner attention">' + I('circle-alert') + '<div class="bn-t">No executive board. ' + link('Choose a group', 'pickExec') + '</div></div>' : e.length && !X.filling ? '<div class="banner attention">' + I('circle-alert') + '<div class="bn-t">' + plural(e.length, 'position') + ' not assigned. ' + link('Assign', 'run:now', 'Assign the first one') + '</div></div>' : '';
    return head + bn + (desk() ? '<div class="op-cols"><div>' + list() + '</div><aside class="op-pane" aria-label="Details">' + pane() + '</aside></div>' : list());
  }
  function page(st, size) { make(st, size); var h = '<div class="gp" data-gpi="' + X.id + '">' + content() + '</div>'; return { body: h, overlay: dialog() + toastHtml(), detail: detail(), title: st.view === 'holder' ? 'Your profile' : 'Groups and positions' }; }

  /* ---------------- Live: the demo ---------------- */
  function rootOf(id) { return document.querySelector('.gp[data-gpi="' + id + '"]'); }
  function render(o) {
    o = o || {}; var r = rootOf(X.id); if (!r) return; X.live = 1; var ui = r.closest('.app-ui'), sc = r.closest('.main-scroll') || ui, top = sc.scrollTop, pn = r.querySelector('.op-pane'), pt = pn ? pn.scrollTop : 0;
    r.innerHTML = content(); ui.querySelectorAll('.op-ov,.op-tw2').forEach(function (n) { n.remove(); }); ui.insertAdjacentHTML('beforeend', dialog() + toastHtml());
    sc.scrollTop = top; pn = r.querySelector('.op-pane'); if (pn && desk()) pn.scrollTop = o.top ? 0 : pt; if (o.top && !desk()) sc.scrollTop = 0; if (o.scroll != null) sc.scrollTop = o.scroll;
    var bar = ui.querySelector('.appbar'); if (bar && X.bars && X.st.view !== 'holder') bar.innerHTML = detail() ? X.bars.back : X.bars.home;
    var f = o.focus && document.getElementById(X.id + '-add-' + o.focus) || (X.dlg && ui.querySelector('.op-ov input:not([type=checkbox]),.op-ov select,.op-ov .dlg-f button')); if (f) { X.quiet = o.quiet; f.focus(); if (f.select && X.dlg) f.select(); X.quiet = 0; }
    var c = r.querySelector('.op-p.on'); if (c && desk() && o.top) c.scrollIntoView({ block: 'nearest' });
  }
  function barsFor() { // the phone's app bar on the list and on a detail
    if (!window.SCR) return null;
    var f = function (at) { var d = document.createElement('div'); d.innerHTML = window.SCR.render({ size: X.size, theme: 'dark', viewport: true, role: 'officer' }, 'groups', at ? { at: at } : {}); var b = d.querySelector('.appbar'); return b ? b.innerHTML : ''; }, keep = X, r = { home: f(''), back: f('Treasurer') };
    var d = document.createElement('div'); d.innerHTML = r.back; var k = d.querySelector('.back'); if (k) { k.removeAttribute('data-act'); k.removeAttribute('data-go'); k.setAttribute('data-gp', 'back'); r.back = d.innerHTML; } X = keep; return r;
  }
  function say(t, undo, bad) { X.toast = { t: t, undo: undo, bad: bad }; var x = X; clearTimeout(X.tt); X.tt = setTimeout(function () { X = x; X.toast = null; document.querySelectorAll('.op-tw2[data-gpi="' + x.id + '"]').forEach(function (n) { n.remove(); }); }, 8000); }
  function choose(id, o) {
    o = o || {}; var r = rootOf(X.id), sc = r.closest('.main-scroll'), ch = X.sel !== id; if (!desk() && !X.sel && sc) X.keep = sc.scrollTop;
    X.sel = id; X.q = {}; if (ch) { X.openT = null; X.more = 10; X.menuT = false; } var x = findP(id); if (x) { X.open[x.g.id] = 1; if (x.p.off) X.offs[x.g.gone ? 'gone' : x.g.id] = 1; } if (!o.fill) X.filling = X.filling === 'next' ? 'next' : ''; render({ top: ch, focus: o.focus, quiet: 1 });
  }
  function freeze(p, g) { X.PAST.forEach(function (t) { if (getL(p, t.id).length && !p.was[t.id]) p.was[t.id] = { n: p.n, g: g.n, off: !!g.exec }; }); } // past terms keep what it was
  function doRemove(p, k, n, err) { var o = getL(p, k).slice(), oe = p.ended.slice(); setL(p, k, o.filter(function (x) { return x !== n; })); if (k === 'now' && !err) p.ended = p.ended.concat([[n, 'Jan 26 to Mar 4']]); X.dlg = null; say('Removed ' + n + '.', function () { setL(p, k, o); p.ended = oe; }); render(); }
  function doAdd(p, k, n) { setL(p, k, getL(p, k).concat([n])); X.q[k] = ''; X.act = -1; X.dlg = null; say('Added ' + n + '.', function () { setL(p, k, getL(p, k).filter(function (x) { return x !== n; })); }); render({ focus: desk() ? k : null, quiet: 1 }); }
  function disable(p, g) {
    var s = JSON.stringify([p.h, p.next, p.ended, p.own, p.ch]), L = led(p.n); p.h.forEach(function (n) { p.ended.push([n, 'Jan 26 to Mar 4']); });
    p.h = []; p.next = []; p.own = []; p.ch = []; p.off = 1; if (g.exec) L.forEach(function (t) { t.led = null; }); var held = JSON.parse(s)[0].length || JSON.parse(s)[1].length; X.dlg = null; X.offs[g.id] = 1;
    say('Disabled ' + p.n + '.', held ? null : function () { var a = JSON.parse(s); p.h = a[0]; p.next = a[1]; p.ended = a[2]; p.own = a[3]; p.ch = a[4]; p.off = 0; if (g.exec) L.forEach(function (t) { t.led = p.n; }); }); render({ top: 1 });
  }
  function enable(p, g, to, name) {
    to = to || g; var bad = to.pos.some(function (q) { return q !== p && on(q) && q.n === name; }); if (to.gone || bad) { X.dlg = { k: 'enable', clash: bad ? to.n : '', g: to.gone ? '' : to.n, v: name }; render(); return; }
    freeze(p, { n: g.n }); if (to !== g) { g.pos = g.pos.filter(function (q) { return q !== p; }); to.pos.push(p); } else { g.pos = g.pos.filter(function (q) { return q !== p; }).concat([p]); }
    p.n = name; p.off = 0; X.dlg = null; X.open[to.id] = 1; say('Enabled ' + p.n + '.', null); render({ top: 1, focus: 'now', quiet: 1 });
  }
  function sugHtml(k) {
    var x = findP(X.sel), L = getL(x.p, k), v = (X.q[k] || '').trim(), t = v.toLowerCase(), old = k !== 'now' && k !== 'next';
    var hold = function (n) { return all().filter(function (y) { return y.p.h.indexOf(n) >= 0; }).map(function (y) { return y.p.n; }); }, rank = function (n) { return ALUM.indexOf(n) >= 0 ? (old ? 0 : 2) : hold(n).length && !old ? 1 : old ? 1 : 0; };
    var m = NAMES.concat(ALUM).filter(function (n) { return L.indexOf(n) < 0 && (old || NO_ACCOUNT.indexOf(n) < 0) && n.toLowerCase().indexOf(t) >= 0; }).sort(function (a, b) { return rank(a) - rank(b) || a.localeCompare(b); }).slice(0, desk() ? 6 : 5);
    X.act = Math.min(X.act, m.length - 1);
    return m.map(function (n, i) { return '<div class="op-o' + (i === X.act ? ' on' : '') + '" role="option" aria-selected="' + (i === X.act) + '" data-gp="add:' + esc(k) + ':' + esc(n) + '" data-n="' + esc(n) + '">' + av(n) + '<div class="row-main"><div class="row-title">' + esc(n) + '</div><div class="row-meta">' + esc(ALUM.indexOf(n) >= 0 ? 'Alumni' : hold(n).length && !old ? and(hold(n)) : 'Active') + '</div></div></div>'; }).join('') + (m.length ? '' : '<div class="op-note">' + (L.some(function (n) { return n.toLowerCase() === t; }) ? 'Already added' : !old && t && NO_ACCOUNT.some(function (n) { return n.toLowerCase().indexOf(t) >= 0; }) ? esc(NO_ACCOUNT[0]) + ' has no account yet' : 'No match') + '</div>');
  }
  function sug(k) { var i = document.getElementById(X.id + '-add-' + k); if (!i) return; var s = i.closest('.op-add').querySelector('.op-sug'); s.innerHTML = sugHtml(k); s.hidden = false; i.setAttribute('aria-expanded', 'true'); }
  var A = {
    x: function () { X.dlg = null; render(); }, back: function () { X.sel = null; X.filling = ''; render({ scroll: X.keep || 0 }); }, retry: function () { X.st = {}; render(); }, undo: function () { var u = X.toast && X.toast.undo; X.toast = null; if (typeof u === 'function') u(); render(); }, mock: function (t) { say(t); render(); },
    all: function () { var L = X.G.filter(function (g) { return !g.gone && g.pos.length; }), o = L.every(function (g) { return X.open[g.id]; }); X.open = {}; if (!o) L.forEach(function (g) { X.open[g.id] = 1; }); render(); },
    tog: function (i) { X.open[i] = !X.open[i]; render(); }, offs: function (i) { X.offs[i] = !X.offs[i]; render(); },
    grp: function (i) { if (!desk()) return A.tog(i); X.open[i] = !(X.open[i] && X.sel === i); choose(i); }, grp1: function (i) { X.open[i] = 1; choose(i); }, det: function (i) { choose(i); },
    pos: function (i) { var x = findP(i); choose(i, { focus: desk() && !x.p.off && !getL(x.p, key()).length ? key() : null }); },
    run: function (k) { X.filling = k; var e = empties()[0]; if (e) choose(e.p.id, { fill: 1, focus: k }); else render(); }, nx: function (i) { choose(i, { fill: 1, focus: key() }); }, done: function () { X.filling = ''; render(); },
    add: function (k, n) { doAdd(findP(X.sel).p, k, n); }, more: function () { X.more += 10; render(); }, menuT: function () { X.menuT = !X.menuT; render(); },
    edT: function (i) { X.openT = i || null; X.menuT = false; render({ focus: i && desk() ? i : null, quiet: 1 }); var n = i && document.getElementById(X.id + '-add-' + i); if (n) n.closest('.op-term').scrollIntoView({ block: 'center' }); },
    addT: function (k) { X.menuT = false; X.dlg = { k: 'addT', next: k === 'next' }; render(); }, was: function (t) { X.dlg = { k: 'was', t: t }; render(); },
    rm: function (k, n) { var x = findP(X.sel); if (k === 'now' && x.g.exec) { X.dlg = { k: 'rm', n: n, refused: x.p.own.some(function (o) { return /Change permissions/.test(o[1]); }) && x.p.h.length === 1 }; render(); } else doRemove(x.p, k, n); },
    unrec: function (i) { X.dlg = { k: 'unrec', i: +i }; render(); }, unch: function (i) { var p = findP(X.sel).p, o = p.ch.slice(); p.ch = o.filter(function (_, j) { return j !== +i; }); say('Removed the change.', function () { p.ch = o; }); render(); },
    disable: function () { var x = findP(X.sel); if (x.p.h.length || x.p.next.length) { X.dlg = { k: 'disable' }; render(); } else disable(x.p, x.g); }, enable: function () { var x = findP(X.sel); enable(x.p, x.g, x.g, x.p.n); }, enOld: function (i) { X.dlg = null; X.sel = i; A.enable(); },
    exTick: function () { var ui = rootOf(X.id).closest('.app-ui'), v = function (i) { var e = document.getElementById(X.id + '-f' + i); return e && e.value; }; X.dlg.v = v(0); if (v(1)) X.dlg.led = v(1); X.dlg.ex = !X.dlg.ex; render(); },
    pickExec: function () { X.sel = X.G[0].id; X.dlg = { k: 'edit', ex: 1 }; render(); }, chat: function () { findG(X.sel).chat = 1; say('Created the chat.'); render(); }, acctRm: function () { var p = findP(X.sel).p, o = p.acct; p.acct = null; X.dlg = null; say('Removed the account.', function () { p.acct = o; }); render(); },
    del: function () { X.dlg = { k: findP(X.sel) ? 'del' : 'delg' }; render(); }
  };
  ['rename', 'move', 'newpos', 'newgrp', 'edit', 'acct', 'perm'].forEach(function (k) { A[k] = function () { X.dlg = { k: k }; render(); }; });
  function taken(g, name, but) { return g.pos.some(function (q) { return q !== but && on(q) && q.n.toLowerCase() === name.toLowerCase(); }); }
  function snap() { var s = JSON.stringify(X.G); return function () { X.G = JSON.parse(s); }; }
  function submit() {
    var d = X.dlg, x = findP(X.sel), g = x ? x.g : findG(X.sel), p = x && x.p, el = function (i) { return document.getElementById(X.id + '-f' + i); }, v = function (i) { return el(i) ? el(i).value.trim() : ''; }, c = function (i) { return !!el(i) && el(i).checked; }, byN = function (n) { return X.G.filter(function (y) { return !y.gone && y.n === n; })[0]; };
    switch (d.k) {
      case 'rm': return doRemove(p, 'now', d.n, c(0)); case 'disable': return disable(p, g);
      case 'enable': return enable(p, g, g.gone ? byN(v(0) || d.g) : g, v(1) || p.n); case 'email': p.ch.push([d.ch, 'Added']); say('Saved.'); break;
      case 'rename': if (!v(0)) { X.dlg.err = 'Enter a name.'; return render(); } if (taken(g, v(0), p)) { X.dlg = { k: 'rename', v: v(0), err: g.n + ' already has ' + v(0) + '.' }; return render(); } var old = p.n; if (c(1)) X.PAST.forEach(function (t) { if (p.was[t.id] && p.was[t.id].n === old) p.was[t.id].n = v(0); }); else freeze(p, g); X.G.forEach(function (y) { if (y.led === old) y.led = v(0); }); p.n = v(0); say('Renamed.'); break;
      case 'was': var t = termOf(d.t), S = stretch(p, t), w = { n: v(0), g: v(1), off: c(2) }; (el(3) && el(3).selectedIndex === 1 ? S : [t]).forEach(function (y) { p.was[y.id] = w; }); say('Saved.'); break;
      case 'move': var to = byN(v(0)); if (to === g) break; if (taken(to, p.n, p)) { X.dlg = { k: 'move', to: to.n, err: to.n + ' already has ' + p.n + '.' }; return render(); } var mv = snap(); if (!d.ask && (!!to.exec !== !!g.exec) && p.h.length) { X.dlg = { k: 'move', to: to.n, ask: 1 }; return render(); } freeze(p, g); g.pos = g.pos.filter(function (q) { return q !== p; }); to.pos.push(p); if (g.exec) led(p.n).forEach(function (y) { y.led = null; }); X.open[to.id] = 1; say('Moved to ' + to.n + '.', mv); break;
      case 'newpos': if (!v(0) || taken(g, v(0))) { X.dlg = { k: 'newpos', v: v(0), err: v(0) ? g.n + ' already has ' + v(0) + '.' : 'Enter a name.' }; return render(); } var f = g.pos.filter(function (q) { return q.off && q.n.toLowerCase() === v(0).toLowerCase(); })[0]; if (f && !d.found) { X.dlg = { k: 'newpos', v: v(0), found: f.id }; return render(); } var q = { id: 'p' + (++X.uid), n: v(0), h: [], next: [], past: {}, was: {}, ended: [], own: [], ch: [], acct: null }; g.pos.push(q); X.open[g.id] = 1; X.sel = q.id; X.dlg = null; return render({ top: 1, focus: 'now', quiet: 1 });
      case 'newgrp': if (!v(0)) return; var ng = { id: 'n' + (++X.uid), n: v(0), led: v(1) === 'Not assigned' ? null : v(1), pos: [] }; X.G.splice(X.G.length, 0, ng); X.sel = ng.id; X.open[ng.id] = 1; break;
      case 'edit': if (d.ex) { X.dlg = { k: 'exec' }; return render(); } var nl = v(1) === 'Not assigned' ? null : v(1), on1 = g.n; if (!v(0)) { X.dlg.v = ''; X.dlg.err = 'Enter a name.'; return render(); } if (v(0) !== on1) { if (!c(3)) g.pos.forEach(function (y) { freeze(y, g); }); g.pos.forEach(function (y) { for (var t in y.was) if (c(3) && y.was[t].g === on1) y.was[t].g = v(0); }); g.n = v(0); } if (el(1) && nl !== (g.led || null)) { var H = function (n) { var y = n && board() && board().pos.filter(function (z) { return z.n === n; })[0]; return y ? y.h : []; }, M = uniq(g), a = H(nl).filter(function (n) { return M.indexOf(n) < 0; }), b = H(g.led).filter(function (n) { return M.indexOf(n) < 0; }); if (a.length || b.length) { X.dlg = { k: 'lead', on: a, off: b, to: nl }; return render(); } g.led = nl; } say('Saved.'); break;
      case 'lead': g.led = d.to; say('Saved.'); break;
      case 'exec': [g, board()].forEach(function (y) { if (y) y.pos.forEach(function (q) { freeze(q, y); }); }); X.G.forEach(function (y) { y.exec = 0; y.led = null; }); g.exec = 1; X.G.sort(function (a, b) { return (b.exec || 0) - (a.exec || 0); }); say('Saved.'); break;
      case 'delg': g.pos = g.pos.filter(ever); g.pos.forEach(function (y) { y.h.forEach(function (n) { y.ended.push([n, 'Jan 26 to Mar 4']); }); y.h = []; y.next = []; y.off = 1; y.own = []; y.ch = []; }); g.gone = 1; X.sel = desk() ? X.G[0].id : null; say('Deleted ' + g.n + '.'); break;
      case 'del': g.pos = g.pos.filter(function (y) { return y !== p; }); X.G.forEach(function (y) { if (g.exec && y.led === p.n) y.led = null; }); X.sel = desk() ? g.id : null; say('Deleted ' + p.n + '.'); break;
      case 'acct': if (v(0) && v(0).slice(-DOM.length) !== DOM) { X.dlg.err = 1; return render(); } p.acct = v(0) ? v(0).split('@')[0] : null; say('Saved.'); break;
      case 'perm':
        if (v(0) === 'Choose') { X.dlg = { k: 'perm', c: v(1), err: 1 }; return render(); }
        if (v(0) === 'Change permissions' && v(1) === 'Remove' && p.h.length && p.own.some(function (o) { return /Change permissions/.test(o[1]); })) { X.dlg = { k: 'perm', v: v(0), c: v(1), refused: p.h[0] }; return render(); }
        var na = v(0) === 'Change permissions' && v(1) === 'Add' && p.h.filter(function (n) { return NO_ACCOUNT.indexOf(n) >= 0; })[0]; if (na) { X.dlg = { k: 'email', n: na, ch: v(0) }; return render(); }
        p.ch = p.ch.filter(function (o) { return o[0] !== v(0); }).concat([[v(0), v(1) === 'Add' ? 'Added' : 'Removed']]); say('Saved.'); break;
      case 'addT': var nt = { n: v(0), from: v(1), to: v(2) }; if (d.next) { nt.id = 'next'; X.NEXT = nt; } else { nt.id = 'x' + (++X.uid); X.PAST.push(nt); X.PAST.sort(function (a, b) { return b.from.localeCompare(a.from); }); X.openT = nt.id; } say('Added ' + nt.n + '.'); break;
      case 'unrec': p.ended.splice(d.i, 1); say('Deleted the record.'); break;
    }
    X.dlg = null; render();
  }
  function use(el) { var r = el.closest && el.closest('[data-gpi]'); if (!r) { var u = el.closest && el.closest('.app-ui'); r = u && u.querySelector('.gp'); } if (!r || !INST[r.getAttribute('data-gpi')] || r.closest('.frame, .lightbox') ) return false; X = INST[r.getAttribute('data-gpi')]; if (!X.bars && !desk()) X.bars = barsFor(); return true; }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-gp]');
    if (!t) { if (e.target.closest && e.target.closest('.gp') && use(e.target)) { if (!e.target.closest('.op-add')) hideSug(); if (X.menuT && !e.target.closest('.op-ma')) { X.menuT = false; render(); } } return; }
    if (!use(t)) return; if (t.tagName !== 'INPUT') e.preventDefault(); e.stopPropagation(); var a = t.getAttribute('data-gp').split(':'); if (A[a[0]]) A[a[0]](a[0] === 'mock' ? a.slice(1).join(':') : a[1], a.slice(2).join(':'));
  }, true);
  document.addEventListener('submit', function (e) { if (e.target.closest('.op-ov') && use(e.target)) { e.preventDefault(); submit(); } });
  function hideSug() { document.querySelectorAll('.gp .op-sug').forEach(function (s) { if (!s.closest('.frame')) s.hidden = true; }); }
  document.addEventListener('mousedown', function (e) { if (e.target.closest && e.target.closest('.op-o')) e.preventDefault(); });
  document.addEventListener('focusin', function (e) { var k = e.target.dataset && e.target.dataset.gpk; if (k && use(e.target)) { X.act = -1; if (!X.quiet) sug(k); } });
  document.addEventListener('focusout', function (e) { if (e.target.dataset && e.target.dataset.gpk) hideSug(); });
  document.addEventListener('input', function (e) { var k = e.target.dataset && e.target.dataset.gpk; if (k && use(e.target)) { X.q[k] = e.target.value; X.act = X.q[k].trim() ? 0 : -1; if (X.q[k].trim()) sug(k); else hideSug(); } });
  document.addEventListener('keydown', function (e) {
    var k = e.target.dataset && e.target.dataset.gpk;
    if (e.key === 'Escape' && document.querySelector('.op-ov, .op-menu') && use(document.querySelector('.op-ov, .op-menu'))) { X.dlg = null; X.menuT = false; render(); e.stopPropagation(); return; }
    if (!k || !use(e.target)) return; if (e.key === 'Escape') { e.target.blur(); return; }
    var o = e.target.closest('.op-add').querySelectorAll('.op-o'), hid = e.target.closest('.op-add').querySelector('.op-sug').hidden;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hid) { sug(k); o = e.target.closest('.op-add').querySelectorAll('.op-o'); } var n = o.length || 1; X.act = X.act < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (X.act + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; sug(k); }
    if (e.key === 'Enter') { e.preventDefault(); if (X.act >= 0 && o[X.act] && !hid) A.add(k, o[X.act].getAttribute('data-n')); else if (X.filling && k === key() && !(X.q[k] || '').trim()) { var nx = nextEmpty(X.sel); if (nx) A.nx(nx.p.id); } }
  });

  // The design file's screens. The old addresses open here: a group, a position, Assign positions (this term or next).
  if (window.SCR) {
    var S = window.SCR.S, mk = function (ctx, st) { var r = page(merge(st, { noChat: !ctx.msgs && !st.chat }), ctx.size), h = st.view === 'holder'; return { nav: h ? null : 'groups', back: r.detail || h ? r.title : null, body: r.body, overlay: r.overlay }; }, merge = function (a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; };
    var everyName = function (n) { return data().G.some(function (g) { return g.pos.some(function (p) { return p.n === n; }); }); };
    S.groups = function (ctx, st) { return mk(ctx, st || {}); };
    S.group = function (ctx, st) { st = st || {}; return mk(ctx, merge(st, { at: st.at || { service: 'service', fellowship: 'fellow', membership: 'member', finance: 'finance' }[st.id] || (data().G.some(function (g) { return g.id === st.id; }) ? st.id : 'exec') })); };
    S.position = function (ctx, st) { st = st || {}; return mk(ctx, merge(st, { at: st.at || (everyName(st.id) ? st.id : 'Treasurer') })); };
    S['groups-assign'] = function (ctx, st) { st = st || {}; return mk(ctx, merge(st, { fill: st.term === 'next' ? 'next' : 'now' })); };
    window.PM_GROUPS = data().G.filter(function (g) { return !g.gone; }).map(function (g) { return { id: g.id, name: g.n, exec: !!g.exec, pos: g.pos.filter(on).map(function (p) { return [p.n, p.h]; }) }; }); // Search (screens.js) finds groups and positions by name
  }
  return { page: page, inst: INST, use: function (id) { X = INST[id]; return X; }, render: render, FALL: FALL };
})();
