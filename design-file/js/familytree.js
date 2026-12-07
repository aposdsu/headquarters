/* The family tree (DESIGN.md › Layout › Family tree; Components › Family tree diagram, Family tree rows, Breadcrumb path, Picker button).
   A family holds several lines; a line is a big, their littles, those littles' littles, and so on (decided 2026-12-04).
   Drawn as a tree (feedback 2026-12-06): the Tree view is a diagram you drag and zoom, people as HTML cards and the lines between
   them as one SVG behind them, laid out here with a small tidy-tree layout and no package. The List view is the earlier way of
   browsing, one member's big and littles at a time.
   Every name, family, line, PNM class and count is placeholder data. In the demo, rs:<route>:<key>:<value> buttons change the
   screen's state (demo.js); dragging and the zoom buttons move the diagram without redrawing the page (bottom of this file). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  // Two Lucide icons the diagram's zoom buttons name (ISC licence, from lucide-icons/lucide icons/*.svg on main, 2026-12-06).
  window.ICONS['scan'] = window.ICONS['scan'] || '<path d="M3 7V5a2 2 0 0 1 2-2h2" /><path d="M17 3h2a2 2 0 0 1 2 2v2" /><path d="M21 17v2a2 2 0 0 1-2 2h-2" /><path d="M7 21H5a2 2 0 0 1-2-2v-2" />';
  window.ICONS['locate-fixed'] = window.ICONS['locate-fixed'] || '<line x1="2" x2="5" y1="12" y2="12" /><line x1="19" x2="22" y1="12" y2="12" /><line x1="12" x2="12" y1="2" y2="5" /><line x1="12" x2="12" y1="19" y2="22" /><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="3" />';

  /* ---------- The placeholder tree ---------- */
  // Each little's big. A member with no big starts a line, named after them.
  var BIG = {
    // Phoenix: Ben Carter's line (14 members, 5 generations)
    ra: 'bc', df: 'bc', kv: 'ra', en: 'kv', pr: 'df', hp: 'df', ak: 'pr', am: 'pr', gl: 'pr', lp: 'ak', zm: 'ak', kt: 'am', rc: 'hp',
    // Phoenix: Nina Shah's line (13)
    lf: 'ns', op: 'ns', ts: 'ns', jl: 'lf', mc: 'lf', ed: 'mc', lr: 'mc', mb: 'op', nw: 'op', sr: 'mb', sg: 'ts', im: 'sg',
    // Phoenix: Omar Haddad's line (11)
    jb: 'oh', cl: 'oh', mg: 'oh', ar: 'jb', tk: 'ar', vr: 'tk', dw: 'cl', si: 'cl', ny: 'dw', lh: 'dw',
    // Redwood, Tidepool, and No family
    f02: 'f01', f03: 'f02', f04: 'f03', f05: 'f04', f07: 'f06', f08: 'f07', f09: 'f07', f11: 'f10', f12: 'f11', f13: 'f11', f15: 'f14', f16: 'f15',
    'do': 'cw', f18: 'f17', f19: 'f18', f20: 'f19'
  };
  // Families by name, each with the first members of its lines. No family holds lines nobody has put in a family yet.
  var FAMS = [['Phoenix', ['bc', 'ns', 'oh']], ['Redwood', ['f01', 'f06']], ['Tidepool', ['f10', 'f14']]];
  var NOFAM = ['f17', 'cw'];
  var M = function (id) { return D.member(id); };
  var nm = function (id) { return U.name(M(id)); };
  var lineName = function (root) { return nm(root) + '’s line'; };
  var termN = function (cls) { var p = String(cls).split(' '); return (+p[1]) * 2 + (p[0] === 'Fall' ? 1 : 0); };
  var typeWord = function (mm) { return mm.type === 'Alum' ? 'Alumni' : mm.type; };
  var KIDS = {};
  Object.keys(BIG).forEach(function (k) { (KIDS[BIG[k]] = KIDS[BIG[k]] || []).push(k); });
  // Littles sit in PNM class order, oldest first, then by first name.
  Object.keys(KIDS).forEach(function (b) { KIDS[b].sort(function (x, y) { var a = M(x), c = M(y); return termN(a.cls) - termN(c.cls) || a.first.localeCompare(c.first); }); });
  var kids = function (id) { return KIDS[id] || []; };
  function rootOf(id) { while (BIG[id]) id = BIG[id]; return id; }
  function chain(id) { var out = []; while (BIG[id]) { id = BIG[id]; out.unshift(id); } return out; } // the line's first member down to the big
  function under(id) { var out = [id]; kids(id).forEach(function (k) { out = out.concat(under(k)); }); return out; }
  function depth(id) { var d = 0; kids(id).forEach(function (k) { d = Math.max(d, depth(k)); }); return d + 1; }
  function famOf(id) { var r = rootOf(id); for (var i = 0; i < FAMS.length; i++) if (FAMS[i][1].indexOf(r) >= 0) return FAMS[i][0]; return 'No family'; }
  function linesOf(fam) { if (fam === 'No family') return NOFAM; for (var i = 0; i < FAMS.length; i++) if (FAMS[i][0] === fam) return FAMS[i][1]; return []; }
  function famMembers(fam) { var out = []; linesOf(fam).forEach(function (r) { out = out.concat(under(r)); }); return out; }
  var plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : many); };
  function famCounts(fam) {
    var ids = famMembers(fam), c = { Alum: 0, Active: 0, 'Potential New Member': 0, Associate: 0 };
    ids.forEach(function (id) { c[M(id).type] = (c[M(id).type] || 0) + 1; });
    var parts = [];
    if (c.Alum) parts.push(c.Alum + ' alumni');
    if (c.Active) parts.push(plural(c.Active, 'active', 'actives'));
    if (c['Potential New Member']) parts.push(plural(c['Potential New Member'], 'PNM', 'PNMs'));
    if (c.Associate) parts.push(plural(c.Associate, 'associate', 'associates'));
    return { n: ids.length, lines: linesOf(fam).length, words: parts.join(', ') };
  }
  var ALL_N = function () { var n = 0; FAMS.forEach(function (f) { n += famMembers(f[0]).length; }); return n + famMembers('No family').length; };

  /* ---------- The Tree view: layout ---------- */
  // Components › Family tree diagram: 152px cards, levels 32px apart, brothers and sisters 16px apart, lines 48px apart.
  var CW = 152, GAP = 16, LGAP = 48, VGAP = 32, PAD = 32;
  var CH = function (ctx) { return isD(ctx) ? 72 : 80; }; // 8px 10px padding, a name of up to two lines (the You label may take the second), the class line, the 1px border
  function width(id) { var k = kids(id); if (!k.length) return CW; var w = 0; k.forEach(function (x, i) { w += width(x) + (i ? GAP : 0); }); return Math.max(CW, w); }
  // Places a line's cards: each little under its big, a big centred over its littles.
  function place(id, left, top, ch, out) {
    var k = kids(id), w = width(id), y = top;
    if (!k.length) { out.cards.push({ id: id, x: left + (w - CW) / 2, y: y }); return out.cards[out.cards.length - 1]; }
    var kw = 0; k.forEach(function (x, i) { kw += width(x) + (i ? GAP : 0); });
    var cx = left + (w - kw) / 2, placed = [];
    k.forEach(function (x) { placed.push(place(x, cx, top + ch + VGAP, ch, out)); cx += width(x) + GAP; });
    var me = { id: id, x: (placed[0].x + placed[placed.length - 1].x) / 2, y: y };
    out.cards.push(me);
    // From the middle of the big's card down 16px, across above each little, then down 16px to the little.
    var bx = me.x + CW / 2, by = y + ch, mid = by + VGAP / 2;
    out.paths.push('M' + bx + ' ' + by + 'V' + mid);
    if (placed.length > 1) out.paths.push('M' + (placed[0].x + CW / 2) + ' ' + mid + 'H' + (placed[placed.length - 1].x + CW / 2));
    placed.forEach(function (p) { out.paths.push('M' + (p.x + CW / 2) + ' ' + mid + 'V' + p.y); });
    return me;
  }
  // fams: [[name, roots]], titled: draw each family's name (All families). Returns cards, paths, labels and the canvas size.
  function layout(ctx, fams, titled) {
    var ch = CH(ctx), out = { cards: [], paths: [], labels: [], titles: [] }, y = PAD, maxW = 0, maxR = 0;
    fams.forEach(function (f, fi) {
      if (titled) { out.titles.push({ text: f[0] === 'No family' ? 'No family' : f[0] + ' family', x: PAD, y: y }); y += 24 + 16; }
      var x = PAD, h = 0;
      f[1].forEach(function (root, li) {
        if (li) x += LGAP;
        // A line's name (240px, centred over its first member) stays 16px inside the drawing, so fitting never cuts it off.
        if (!li) { var rel = place(root, 0, 0, ch, { cards: [], paths: [] }).x; x = Math.max(x, 16 - rel - CW / 2 + 120); }
        var w = width(root), top = y + 20 + 8;
        var r = place(root, x, top, ch, out);
        out.labels.push({ text: lineName(root), x: r.x + CW / 2, y: y });
        maxR = Math.max(maxR, r.x + CW / 2 + 120 + 16);
        h = Math.max(h, 20 + 8 + depth(root) * ch + (depth(root) - 1) * VGAP);
        x += w;
      });
      maxW = Math.max(maxW, x);
      y += h + (fi < fams.length - 1 ? 48 : 0);
    });
    out.w = Math.max(maxW + PAD, maxR); out.h = y + PAD;
    out.at = {}; out.cards.forEach(function (c) { out.at[c.id] = c; });
    return out;
  }
  function cardHtml(ctx, c, o) {
    var mm = M(c.id), k = kids(c.id), big = BIG[c.id];
    var label = U.name(mm) + ', ' + mm.cls + ' PNM class, ' + (big ? 'big ' + nm(big) : 'no big on record') + ', ' + (k.length ? plural(k.length, 'little', 'littles') : 'no littles');
    var act = o.phone ? 'rsm:family-tree:sel=' + c.id + '|overlay=person' : 'rs:family-tree:sel:' + c.id;
    return '<button type="button" class="ft-card' + (c.id === o.sel ? ' cur' : '') + '" style="left:' + c.x + 'px;top:' + c.y + 'px" data-act="' + act + '" aria-label="' + esc(label) + '"' + (c.id === o.sel ? ' aria-pressed="true"' : '') + '>' +
      U.av(mm, 24) + '<span class="ft-ct"><span class="ft-nm"><span class="ft-n">' + esc(U.name(mm)) + '</span>' + (c.id === D.me ? ' ' + U.lbl('accent', 'You') : '') + '</span><span class="ft-cls">' + esc(mm.cls) + '</span></span></button>';
  }
  // The transform that puts canvas point (ax, ay) at the middle of the view, panned by (px, py), at zoom z (25% to 200%).
  function tf(v) { return 'translate(' + v.px + 'px,' + v.py + 'px) scale(' + v.z + ') translate(' + (-v.ax) + 'px,' + (-v.ay) + 'px)'; }
  var VIEW_PX = { phone: [390, 560], tablet: [696, 760], desktop: [648, 560] }; // roughly how big the view is, for the drawn "fit" state
  function fitView(ctx, lay) { var p = VIEW_PX[ctx.size]; return { ax: lay.w / 2, ay: lay.h / 2, px: 0, py: 0, z: Math.max(0.25, Math.min(2, Math.min(p[0] / lay.w, p[1] / lay.h))) }; }
  // o: { fams, titled, sel, focus (the card to centre on), fit, key, box }
  function diagram(ctx, o) {
    var lay = layout(ctx, o.fams, o.titled), phone = !isD(ctx);
    var f = o.focus && lay.at[o.focus] ? lay.at[o.focus] : lay.cards[0], ch = CH(ctx);
    var v = o.fit ? fitView(ctx, lay) : { ax: f.x + CW / 2, ay: f.y + ch / 2, px: 0, py: 0, z: o.z || 1 };
    // In the demo the view stays where the member left it while they choose people in the same drawing.
    if (ctx.demo) { var w = window.FT_VIEW; if (w && w.key === o.key) v = w; else window.FT_VIEW = { key: o.key, ax: v.ax, ay: v.ay, px: v.px, py: v.py, z: v.z }; }
    var me = lay.at[D.me];
    var svg = '<svg class="ft-svg" width="' + lay.w + '" height="' + lay.h + '" viewBox="0 0 ' + lay.w + ' ' + lay.h + '" aria-hidden="true"><path d="' + lay.paths.join('') + '" /></svg>';
    var labels = lay.labels.map(function (l) { return '<div class="ft-lname" style="left:' + (l.x - 120) + 'px;top:' + l.y + 'px">' + esc(l.text) + '</div>'; }).join('') +
      lay.titles.map(function (t) { return '<h2 class="t-section ft-ftitle" style="left:' + t.x + 'px;top:' + t.y + 'px">' + esc(t.text) + '</h2>'; }).join('');
    var cards = lay.cards.map(function (c) { return cardHtml(ctx, c, { sel: o.sel, phone: phone }); }).join('');
    var zs = isD(ctx) ? 'md' : 'lg';
    var zoom = '<div class="ft-zoom" role="group" aria-label="Zoom">' + [['zoom-in', 'Zoom in', 'in'], ['zoom-out', 'Zoom out', 'out'], ['scan', 'Fit the family', 'fit'], ['locate-fixed', 'Find me', 'me']].map(function (b) {
      return U.btn('', { icon: b[0], aria: b[1], size: zs, cls: 'sq', attrs: { 'data-ft': b[2], title: b[1] } });
    }).join('') + '</div>';
    return '<div class="ft-dia' + (o.box ? ' box' : ' ft-fill') + '" role="group" aria-label="Family tree diagram. Drag to move around." data-ftkey="' + esc(o.key) + '" data-w="' + lay.w + '" data-h="' + lay.h + '"' +
      (me ? ' data-mex="' + (me.x + CW / 2) + '" data-mey="' + (me.y + ch / 2) + '"' : '') + '>' +
      '<div class="ft-cv" style="width:' + lay.w + 'px;height:' + lay.h + 'px;transform:' + tf(v) + '">' + svg + labels + cards + '</div>' + zoom + '</div>';
  }
  function diagramLoading(ctx, box) {
    var ch = CH(ctx), card = function (x, y) { return '<span class="ft-card skel-card" style="left:' + x + 'px;top:' + y + 'px"><span class="av s24 skel-av"></span><span class="ft-ct"><span class="skel" style="width:70%"></span><span class="skel" style="width:45%;margin-top:6px"></span></span></span>'; };
    var w = CW * 2 + GAP, h = ch * 2 + VGAP, mid = ch + VGAP / 2;
    var svg = '<svg class="ft-svg skel-lines" width="' + w + '" height="' + h + '" aria-hidden="true"><path d="M' + (w / 2) + ' ' + ch + 'V' + mid + 'M' + (CW / 2) + ' ' + mid + 'H' + (w - CW / 2) + 'M' + (CW / 2) + ' ' + mid + 'V' + (ch + VGAP) + 'M' + (w - CW / 2) + ' ' + mid + 'V' + (ch + VGAP) + '" /></svg>';
    return '<div class="ft-dia' + (box ? ' box' : ' ft-fill') + '" aria-busy="true"><div class="ft-cv" style="width:' + w + 'px;height:' + h + 'px;transform:translate(' + (-w / 2) + 'px,' + (-h / 2) + 'px)">' + svg + card((w - CW) / 2, 0) + card(0, ch + VGAP) + card(w - CW, ch + VGAP) + '</div></div>';
  }

  /* ---------- The List view: rows ---------- */
  // Guide lines sit on each ancestor's avatar centre: avatar left = 16 + 28n, so level k's centre is 32 + 28k.
  function guides(lvl, kidsLine) {
    var out = lvl.map(function (t, k) { return t ? '<i class="ft-g ' + t + '" style="left:' + (32 + 28 * k) + 'px"></i>' : ''; }).join('');
    if (kidsLine) out += '<i class="ft-g kids" style="left:' + (32 + 28 * lvl.length) + 'px"></i>';
    return out;
  }
  // r: { id, lvl, kids, rel, meta, cur, you }
  function treeRow(r) {
    var mm = M(r.id), tag = r.cur ? 'div' : 'a';
    var meta = (r.rel ? '<span class="ft-rel">' + esc(r.rel) + '</span> · ' : '') + esc(r.meta);
    return '<' + tag + ' class="row ft-row' + (r.cur ? ' cur' : ' row-link') + '"' + (r.cur ? ' aria-current="true"' : ' href="#" data-act="rs:family-tree:sel:' + r.id + '"') + ' style="padding-left:' + (16 + 28 * (r.lvl || []).length) + 'px">' +
      guides(r.lvl || [], r.kids) + U.av(mm, 32) + '<div class="row-main"><div class="row-title">' + esc(U.name(mm)) + ' <span class="ft-pron">' + esc(mm.pronouns) + '</span></div><div class="row-meta">' + meta + '</div></div>' +
      (r.you ? '<div style="flex:none;align-self:center">' + U.lbl('accent', 'You') + '</div>' : '') + (r.cur ? '' : I('chevron-right', 16, 'chev')) + '</' + tag + '>';
  }
  var withKids = function (id) { var n = kids(id).length; return M(id).cls + (n ? ' · ' + plural(n, 'little', 'littles') : ''); };
  // Family tree rows: the big, the big's littles with the member among them, the member's littles (and on desktop their littles).
  function listRows(ctx, id) {
    var big = BIG[id], out = '', d = isD(ctx);
    var mine = function (base) {
      var h = '', ks = kids(id);
      ks.forEach(function (k, j) {
        var lastK = j === ks.length - 1, gks = d ? kids(k) : [];
        h += treeRow({ id: k, lvl: base.concat([lastK ? 'elbow' : 'tee']), kids: gks.length > 0, rel: 'Little', meta: d ? M(k).cls : withKids(k) });
        gks.forEach(function (g, gi) { h += treeRow({ id: g, lvl: base.concat([lastK ? '' : 'pipe', gi === gks.length - 1 ? 'elbow' : 'tee']), rel: 'Little', meta: withKids(g) }); });
      });
      return h;
    };
    if (!big) {
      out = U.emptyRow('No big on record.') + treeRow({ id: id, kids: kids(id).length > 0, meta: withKids(id), cur: true, you: id === D.me });
      out += kids(id).length ? mine([]) : '<div class="row-empty" style="padding-left:' + (16 + 28) + 'px">No littles yet.</div>';
      return out;
    }
    out = treeRow({ id: big, kids: true, rel: 'Big', meta: withKids(big) });
    var sibs = kids(big);
    sibs.forEach(function (s, i) {
      var last = i === sibs.length - 1;
      if (s === id) { out += treeRow({ id: s, lvl: [last ? 'elbow' : 'tee'], kids: kids(id).length > 0, meta: withKids(s), cur: true, you: s === D.me }); out += mine([last ? '' : 'pipe']); }
      else out += treeRow({ id: s, lvl: [last ? 'elbow' : 'tee'], rel: 'Same big', meta: withKids(s) });
    });
    return out;
  }

  /* ---------- Shared parts ---------- */
  function picker(ctx, value, open, officer) {
    var btn = '<button type="button" class="btn ft-pick' + (isD(ctx) ? '' : ' lg') + '" aria-haspopup="listbox" aria-label="Family: ' + esc(value) + '" data-act="rs:family-tree:overlay:picker"><span class="k">Family:</span><span class="v">' + esc(value) + '</span>' + I('chevron-down', 16) + '</button>';
    if (!open || ctx.size === 'phone') return btn;
    return '<span class="menu-anchor">' + btn + '<div class="popover menu open-in ft-menu" role="listbox" aria-label="Choose a family">' + pickerItems(value, officer) + '</div></span>';
  }
  function pickerItems(value, officer) {
    var item = function (name, n, act) { return '<a href="#" class="menu-item" role="option" aria-selected="' + (name === value) + '" data-act="' + act + '"><span class="ft-ck">' + (name === value ? I('check', 16) : '') + '</span><span style="flex:1">' + esc(name) + '</span>' + U.counter(n) + '</a>'; };
    return item('All families', ALL_N(), 'rsm:family-tree:view=all|fam=|overlay=') + FAMS.map(function (f) { return item(f[0], famMembers(f[0]).length, 'rsm:family-tree:view=family|fam=' + f[0] + '|overlay='); }).join('') +
      item('No family', famMembers('No family').length, 'rsm:family-tree:view=family|fam=No family|overlay=') +
      (officer ? '<div class="menu-div"></div><a href="#" class="menu-item" data-go="families">' + I('settings', 16) + '<span>Manage families</span></a>' : '');
  }
  // items: [[text, act]]
  function crumbs(ctx, items, cur) {
    var sep = '<span class="ft-sep" aria-hidden="true">/</span>';
    var shown = items;
    if (ctx.size === 'phone' && items.length > 4) shown = [items[0], '…'].concat(items.slice(-2));
    var hidden = items.length - 3;
    return '<nav class="ft-path" aria-label="Where you are in the tree">' + shown.map(function (x) {
      return x === '…' ? '<button type="button" class="ft-more" aria-label="Show ' + hidden + ' more">' + I('ellipsis', 16) + '</button>' : '<a href="#" data-act="' + x[1] + '">' + esc(x[0]) + '</a>';
    }).join(sep) + (items.length ? sep : '') + '<span class="cur" aria-current="page">' + esc(cur) + '</span></nav>';
  }
  function pathTo(id) {
    var fam = famOf(id), items = [[fam, 'rsm:family-tree:view=family|fam=' + fam]];
    chain(id).forEach(function (a) { items.push([nm(a), 'rs:family-tree:sel:' + a]); });
    return items;
  }
  function head(ctx, officer, list) {
    var ph = ctx.size === 'phone';
    var act = officer ? (!ph ? U.btn('Manage families', { icon: 'settings', size: 'lg', go: 'families' }) : U.btn('', { v: 'icon', icon: 'settings', aria: 'Manage families', size: 'lg', go: 'families' })) : '';
    // Phones: Tree and List as an icon switch in the title row, so the diagram gets the row a text switch would take.
    var sw = ph ? U.segs([['Tree', 'network'], ['List', 'list']], list ? 1 : 0, { icons: true, act: 'rs:family-tree:mode', aria: 'Show the family tree as' }) : '';
    return '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Family tree</h1></div>' + (sw || act ? '<div class="btn-row ft-hact">' + sw + act + '</div>' : '') + '</div>';
  }
  function toolbar(ctx, value, st, officer, list) {
    return '<div class="ft-tool">' + picker(ctx, value, st.overlay === 'picker', officer) + U.input({ icon: 'search', ph: 'Find a member', style: isD(ctx) ? 'max-width:320px' : '' }) +
      (ctx.size === 'tablet' ? U.segs([['Tree'], ['List']], list ? 1 : 0, { act: 'rs:family-tree:mode', aria: 'Show the family tree as', style: 'width:200px;flex:none' }) : '') + '</div>';
  }
  // Tree and List: a segmented control under the toolbar row, full width on phones, 200px on desktop.
  function modeSwitch(ctx, list) {
    if (!isD(ctx)) return ''; // phones: in the title row; tablets: at the end of the toolbar row
    return '<div class="ft-mode">' + U.segs([['Tree'], ['List']], list ? 1 : 0, { act: 'rs:family-tree:mode', aria: 'Show the family tree as', style: isD(ctx) ? 'width:200px' : '' }) + '</div>';
  }
  function familyFacts(id) {
    var fam = famOf(id), root = rootOf(id), c = famCounts(fam);
    var line = U.fact('network', esc(lineName(root)), plural(under(root).length, 'member', 'members') + ' · started ' + M(root).cls + ' · ' + plural(depth(root), 'generation', 'generations'));
    if (fam === 'No family') return line + '<div class="row-empty">Put this line in a family with Edit big and family, or in Manage families.</div>';
    return line + U.fact('users', plural(c.lines, 'line', 'lines') + ' · ' + plural(c.n, 'member', 'members'), c.words) +
      U.fact('list', 'All lines in the ' + esc(fam) + ' family', null, { link: true, act: 'rsm:family-tree:view=family|fam=' + fam + '|mode=1' }) +
      U.fact('list', 'Everyone in the ' + esc(fam) + ' family', null, { link: true });
  }
  function familyBox(id) { var fam = famOf(id); return U.box({ title: fam === 'No family' ? 'No family' : fam + ' family', body: familyFacts(id) }); }
  function whoLine(mm) { return typeWord(mm) + ' · ' + mm.cls; }
  function memberBox(ctx, id, officer) {
    var who = M(id), big = BIG[id], ks = kids(id);
    var editLabel = big ? 'Edit big' : 'Edit big and family', editOv = big ? 'edit' : 'edit-start';
    return U.box({ head: '<div style="display:flex;gap:12px;align-items:center">' + U.av(who, 32) + '<div><div class="row-title">' + esc(U.name(who)) + ' <span class="ft-pron">' + esc(who.pronouns) + '</span></div><div class="row-meta">' + esc(whoLine(who)) + '</div></div></div>',
      body: U.fact('user', 'Big', big ? esc(nm(big)) : 'No big on record') + U.fact('users', ks.length ? plural(ks.length, 'little', 'littles') : 'Littles', ks.length ? esc(ks.map(nm).join(', ')) : 'No littles yet') }) +
      '<div class="ft-side-btns">' + U.btn('View profile', { v: 'invisible', icon: 'user', go: 'profile:' + id }) + (officer ? U.btn(editLabel, { v: 'invisible', icon: 'pencil', act: 'rs:family-tree:overlay:' + editOv }) : '') + '</div>';
  }

  /* ================= The page ================= */
  // st.view: member (to start) | family | all | start (a line's first member, in No family). st.sel: the chosen member. st.fam: the family drawn.
  // st.mode: tree (to start) | list ('0' and '1' from the segmented control). st.member: a member's view (no officer controls).
  // st.overlay: picker | person | person-menu | family | edit | loop | edit-start. st.fit (drawn fitted). st.loading, st.empty, st.error.
  S.familyTree = function (ctx, st) {
    st = st || {};
    var view = st.view || 'member', officer = !st.member, d = isD(ctx);
    var list = st.mode === 'list' || st.mode === '1';
    var sel = st.sel || (view === 'start' ? 'cw' : D.me);
    var fam = view === 'all' ? null : view === 'family' ? (st.fam || 'Phoenix') : famOf(sel);
    if (view === 'family' && famOf(sel) !== fam) sel = null; // a family on its own: nobody chosen until a person is
    var value = view === 'all' ? 'All families' : fam;
    var body = head(ctx, officer, list), main = '', side = '', overlay = '';
    var top = toolbar(ctx, value, st, officer, list) + modeSwitch(ctx, list);
    var wide = ctx.size !== 'phone'; // the List view's detail layout: tablet and desktop
    var page = function (b) { return { nav: 'roster', back: 'Roster', body: b, overlay: overlay, toast: st.toast }; };

    if (st.empty) {
      main = top + '<div style="margin-top:16px">' + U.box({ body: U.empty({ icon: 'network', title: 'No family tree yet', text: officer ? 'Find a member above, then add their big. Bigs can also be added from a member’s profile.' : 'Officers haven’t added any bigs yet.' }) }) + '</div>';
      return page(body + main);
    }
    if (st.error) {
      main = top + '<div style="margin-top:16px">' + U.box({ title: list ? 'Big and littles' : null, body: '<div class="row">' + U.flash('danger', 'Couldn’t load the family tree.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) + '</div>' }) + '</div>';
      return page(body + main);
    }
    if (st.loading) {
      if (list) {
        main = top + '<div class="ft-path"><span class="skel" style="width:220px;height:12px;display:inline-block"></span></div>' +
          U.box({ title: 'Big and littles', body: [0, 1, 2].map(function () { return '<div class="row ft-row"><span class="av s32 skel-av"></span><div class="row-main"><span class="skel" style="width:60%;display:block"></span><span class="skel" style="width:35%;display:block;margin-top:8px"></span></div></div>'; }).join('') });
        return page(body + (wide ? '<div class="detail"><div>' + main + '</div><div></div></div>' : main));
      }
      if (d) return page(body + '<div class="detail"><div>' + top + diagramLoading(ctx, true) + '</div><div></div></div>');
      return page('<div class="ft-page">' + body + top + diagramLoading(ctx, false) + '</div>');
    }

    /* ----- Tree view ----- */
    if (!list) {
      var fams = view === 'all' ? FAMS.map(function (f) { return [f[0], f[1]]; }).concat([['No family', NOFAM]]) : [[fam, linesOf(fam)]];
      var dia = diagram(ctx, { fams: fams, titled: view === 'all', sel: sel, focus: sel || (view === 'start' ? 'cw' : null), fit: st.fit || view === 'all' || (view === 'family' && !sel), key: (view === 'all' ? 'all' : fam) + ':' + ctx.size, box: d });
      if (d) {
        side = sel ? memberBox(ctx, sel, officer) + '<div style="margin-top:24px">' + familyBox(sel) + '</div>'
          : view === 'all' ? allFamiliesBox() : U.box({ title: fam === 'No family' ? 'No family' : fam + ' family', body: familyFacts(linesOf(fam)[0]) });
        body += '<div class="detail ft-detail"><div>' + top + dia + '</div><div>' + side + '</div></div>';
      } else {
        body = '<div class="ft-page">' + body + top + dia + '</div>';
      }
      overlay = overlays(ctx, st, sel, officer, value);
      return page(body);
    }

    /* ----- List view ----- */
    if (view === 'all') {
      main = top + crumbs(ctx, [], 'All families') + allFamiliesBox();
    } else if (view === 'family') {
      var roots = linesOf(fam);
      main = top + crumbs(ctx, [], fam) +
        U.box({ title: 'Lines in ' + (fam === 'No family' ? 'No family' : 'the ' + fam + ' family'), counter: roots.length, body: roots.map(function (r) { return U.row({ lead: U.av(M(r), 40), title: esc(lineName(r)), meta: 'Starts with ' + esc(nm(r)) + ', ' + M(r).cls + ' · ' + plural(under(r).length, 'member', 'members'), link: true, act: 'rsm:family-tree:view=member|sel=' + r }); }).join('') }) +
        '<p class="t-small muted" style="margin-top:8px">A line is a big, their littles, those littles’ littles, and so on.</p>';
    } else {
      var root = rootOf(sel);
      main = top + crumbs(ctx, pathTo(sel), nm(sel)) + U.box({ title: 'Big and littles', aside: esc(lineName(root)), body: listRows(ctx, sel) });
      var editLabel = BIG[sel] ? 'Edit big' : 'Edit big and family', editOv = BIG[sel] ? 'edit' : 'edit-start';
      if (wide) side = memberBox(ctx, sel, officer) + '<div style="margin-top:24px">' + familyBox(sel) + '</div>';
      else main += '<div class="ft-btns">' + U.btn('View profile', { icon: 'user', size: 'lg', go: 'profile:' + sel }) + (officer ? U.btn(editLabel, { icon: 'pencil', size: 'lg', act: 'rs:family-tree:overlay:' + editOv }) : '') + '</div>' +
        '<div style="margin-top:16px">' + familyBox(sel) + '</div>';
    }
    overlay = overlays(ctx, st, sel, officer, value);
    // Tablet: the toolbar spans the page above the two columns (a 368px main column can't hold the picker, search and switch).
    if (wide && side && !d && main.indexOf(top) === 0) body += top + '<div class="detail" style="margin-top:12px"><div>' + main.slice(top.length) + '</div><div>' + side + '</div></div>';
    else body += wide && side ? '<div class="detail"><div>' + main + '</div><div>' + side + '</div></div>' : main;
    return page(body);
  };
  function allFamiliesBox() {
    return U.box({ title: 'Families', counter: FAMS.length + 1, body: FAMS.map(function (f) { var c = famCounts(f[0]); return U.row({ lead: U.av(null, 40, { icon: 'network' }), title: esc(f[0]) + ' family', meta: plural(c.lines, 'line', 'lines') + ' · ' + plural(c.n, 'member', 'members'), link: true, act: 'rsm:family-tree:view=family|fam=' + f[0] }); }).join('') +
      (function () { var c = famCounts('No family'); return U.row({ lead: U.av(null, 40, { icon: 'network' }), title: 'No family', meta: plural(c.lines, 'line', 'lines') + ' · ' + plural(c.n, 'member', 'members'), link: true, act: 'rsm:family-tree:view=family|fam=No family' }); })() });
  }

  function overlays(ctx, st, sel, officer, value) {
    var d = isD(ctx), ov = st.overlay;
    if (ov === 'picker' && ctx.size === 'phone') return SCR.sheet(ctx, { title: 'Choose a family', body: '<div class="ft-sheet-list">' + pickerItems(value, officer) + '</div>' });
    // Phone Tree view: tapping a person opens their sheet.
    if ((ov === 'person' || ov === 'person-menu') && sel && !d) {
      var mm = M(sel), big = BIG[sel], ks = kids(sel);
      var more = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + U.name(mm), size: 'lg', act: 'rs:family-tree:overlay:' + (ov === 'person-menu' ? 'person' : 'person-menu') });
      var menu = ov === 'person-menu' ? '<div class="popover menu open-in ft-pmenu" role="menu"><a href="#" class="menu-item" role="menuitem" data-act="rs:family-tree:overlay:family">' + I('network', 16) + 'Family</a></div>' : '';
      var pb = '<div class="ft-person">' + U.av(mm, 40) + '<div class="row-main"><div class="row-title">' + esc(U.name(mm)) + ' <span class="ft-pron">' + esc(mm.pronouns) + '</span></div><div class="row-meta">' + esc(typeWord(mm) + ' · ' + mm.cls + ' PNM class') + '</div></div>' + more + menu + '</div>' +
        '<div class="ft-pfacts"><div>' + (big ? 'Big: ' + esc(nm(big)) : 'No big on record') + '</div><div>' + (ks.length ? plural(ks.length, 'little', 'littles') + ': ' + esc(ks.map(nm).join(', ')) : 'No littles yet') + '</div></div>' +
        '<div class="ft-btns">' + U.btn('View profile', { icon: 'user', size: 'lg', go: 'profile:' + sel }) + (officer ? U.btn(big ? 'Edit big' : 'Edit big and family', { icon: 'pencil', size: 'lg', act: 'rs:family-tree:overlay:' + (big ? 'edit' : 'edit-start') }) : '') + '</div>';
      // Tablet: the same content as a 480px dialog (SCR.sheet turns into one there), never a sheet across the rail.
      if (ctx.size === 'tablet') return SCR.dialog(ctx, { title: U.name(mm), body: pb.replace('<div class="ft-btns">', '<div class="ft-btns ft-dbtns">'), cls: 'ft-pdlg' });
      return SCR.sheet(ctx, { body: pb, cls: 'ft-psheet', keepSheet: true });
    }
    // Family: a sheet on phones and a dialog on tablets. Desktop has no sheet: the family box is already in the right column.
    if (ov === 'family' && sel && !d) { var fm = famOf(sel); return SCR.sheet(ctx, { title: fm === 'No family' ? 'No family' : fm + ' family', body: '<div class="box ft-famsheet">' + familyFacts(sel) + '</div>', keepSheet: ctx.size === 'phone' }); }
    var footFor = function () { return d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save', { v: 'primary', act: 'rsx:family-tree:overlay::Saved.' }) : U.btn('Save', { v: 'primary', size: 'lg', full: true, act: 'rsx:family-tree:overlay::Saved.' }) + U.btn('Cancel', { size: 'lg', full: true, act: 'close-overlay' }); };
    if (ov === 'edit' || ov === 'loop') {
      var loop = ov === 'loop', who = loop || !sel || !BIG[sel] ? 'ak' : sel, big = loop ? M('lp') : M(BIG[who]);
      var bigInp = '<div class="inp' + (loop ? ' error' : '') + '">' + U.av(big, 24) + '<span class="v"><span class="vt">' + esc(U.name(big)) + '</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear big', size: 'md', cls: 'clear' }) + '</div>';
      var ebody = U.field({ label: 'Big', input: bigInp, err: loop ? 'Liam Patel can’t be Alex’s big, because Liam is already below Alex in the tree.' : null }) +
        '<div class="field"><div class="f-label"><span>Family</span></div><div class="ft-ro">' + esc(famOf(who) === 'No family' ? 'No family, with ' + lineName(rootOf(who)) : famOf(who) + ' family, with ' + lineName(rootOf(who))) + '</div><div class="f-hint">A member’s family comes from their line. Clear the big to start a new line.</div></div>';
      return SCR.modal(ctx, { title: nm(who) + '’s big', body: ebody, foot: footFor(), stack: true });
    }
    if (ov === 'edit-start') {
      var w2 = sel && !BIG[sel] ? sel : 'cw', fn = M(w2).first, pr = /^she/.test(M(w2).pronouns) ? 'her' : /^he/.test(M(w2).pronouns) ? 'him' : 'them', ps = pr === 'them' ? 'their' : pr === 'him' ? 'his' : 'her';
      var sbody = U.field({ label: 'Big', inp: { icon: 'search', ph: 'Search members' }, hint: fn + ' has no big on record, so ' + ps + ' line starts with ' + pr + '.' }) +
        U.field({ label: 'Family', inp: { select: true, value: famOf(w2) }, hint: fn + ' and everyone below ' + pr + ' move with the line.' });
      return SCR.modal(ctx, { title: nm(w2) + '’s big and family', body: sbody, foot: footFor(), stack: true });
    }
    return '';
  }

  // Manage families: the list page pattern.
  S.families = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    var act = ctx.size !== 'phone' ? U.btn('New family', { v: 'primary', size: 'lg', go: 'family-form' }) : U.btn('', { v: 'icon', icon: 'plus', aria: 'New family', size: 'lg', go: 'family-form' });
    var nf = famCounts('No family');
    var body = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Families</h1></div>' + act + '</div>' +
      U.box({ body: FAMS.map(function (f) { var c = famCounts(f[0]); return U.row({ title: esc(f[0]), meta: plural(c.lines, 'line', 'lines') + ' · ' + plural(c.n, 'member', 'members'), link: true, go: 'family-form' }); }).join('') +
        U.row({ title: 'No family', meta: plural(nf.lines, 'line', 'lines') + ' · ' + plural(nf.n, 'member', 'members') + '. Lines go here until they’re put in a family.', link: true, act: 'rsm:family-tree:view=family|fam=No family|mode=1' }) });
    return { nav: 'roster', back: 'Family tree', body: body, toast: st.toast };
  };

  // A family's form: name, the lines in it, and deleting it.
  S.familyForm = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), c = famCounts('Phoenix');
    var lines = linesOf('Phoenix').map(function (r) { return U.chosen({ lead: U.av(M(r), 32), name: lineName(r), meta: plural(under(r).length, 'member', 'members') + ' · starts ' + M(r).cls }); }).join('');
    var body = '<h1 class="t-page" style="margin-bottom:8px">Phoenix family</h1>' +
      U.field({ label: 'Name', inp: { value: 'Phoenix' } }) +
      U.field({ label: 'Lines', hint: 'Search for the member each line starts with. A line moved here leaves its old family.', inp: { icon: 'search', ph: 'Search members who start a line' } }) +
      '<div class="box" style="margin-top:8px">' + lines + '</div><p class="t-small muted" style="margin-top:8px">' + c.n + ' members in ' + c.lines + ' lines</p>' +
      '<div style="margin-top:32px">' + U.btn('Delete family…', { v: 'danger-outline', size: d ? 'md' : 'lg', act: 'rs:family-form:overlay:delete' }) + '</div>';
    var foot = d ? '<div class="btn-row" style="margin-top:24px">' + U.btn('Save changes', { v: 'primary', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', go: 'families' }) + '</div>' : '';
    var overlay = st.overlay === 'delete' ? SCR.modal(ctx, { title: 'Delete the Phoenix family?', body: '<p>Its ' + c.lines + ' lines move to No family. Nobody’s big or littles change.</p>', stack: !d,
      foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Delete family', { v: 'danger', act: 'toast:Deleted the Phoenix family.' }) : U.btn('Delete family', { v: 'danger', size: 'lg', act: 'toast:Deleted the Phoenix family.' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }) }) : '';
    return { nav: 'roster', back: 'Families', width: 'form', body: body + foot, actionBar: d ? null : U.btn('Save changes', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'families' }), overlay: overlay, toast: st.toast };
  };

  // The facts row on a member's profile (DESIGN.md › Family tree › Where it lives).
  window.FAMTREE = {
    profileFact: function (ctx, mm) {
      var id = mm.id, big = BIG[id], fam = famOf(id);
      if (!big && !kids(id).length) return ''; // not in the tree yet
      var first = (fam === 'No family' ? 'No family' : fam + ' family') + ' · ' + lineName(rootOf(id));
      return U.fact('network', esc(first), big ? 'Big: ' + esc(nm(big)) : 'No big on record', { link: true }).replace('<a class="fact row-link" href="#"', '<a class="fact row-link" href="#" data-act="rsm:family-tree:view=member|sel=' + id + '|mode=|overlay="');
    },
    big: function (id) { return BIG[id]; }, kids: kids, famOf: famOf
  };

  var NAMES = { 'family-tree': 'familyTree', families: 'families', 'family-form': 'familyForm' };
  for (var k in NAMES) S[k] = S[NAMES[k]];

  /* ---------- Moving around the diagram in the demo: drag to pan, the zoom buttons, Ctrl or ⌘ + scroll ----------
     Only inside the clickable demo (#device); the canvas pages pan themselves. The view is kept in window.FT_VIEW, so it stays
     put when the page redraws (choosing a person). Zoom runs from 25% to 200%, about the middle of the view. */
  if (window.FT_WIRED) return; window.FT_WIRED = true;
  var drag = null, dragged = 0; // when the last drag ended: the click that ends a drag on a card doesn't choose it
  function view(dia) { var v = window.FT_VIEW; if (!v || v.key !== dia.getAttribute('data-ftkey')) return null; return v; }
  function apply(dia) { var v = view(dia), cv = dia.querySelector('.ft-cv'); if (v && cv) cv.style.transform = tf(v); }
  function scaleOf(dia) { var app = dia.closest('.hq.app'); return app ? app.getBoundingClientRect().width / app.offsetWidth : 1; }
  function zoomTo(dia, z) { var v = view(dia); if (!v) return; z = Math.max(0.25, Math.min(2, z)); v.px = v.px * z / v.z; v.py = v.py * z / v.z; v.z = z; apply(dia); }
  function inDemo(el) { return el && el.closest && el.closest('#device'); }
  document.addEventListener('pointerdown', function (e) {
    var dia = e.target.closest && e.target.closest('.ft-dia[data-ftkey]');
    if (!dia || !inDemo(dia) || e.target.closest('.ft-zoom') || e.button !== 0) return;
    var v = view(dia); if (!v) return;
    drag = { dia: dia, x: e.clientX, y: e.clientY, px: v.px, py: v.py, s: scaleOf(dia), moved: false };
  });
  document.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var dx = (e.clientX - drag.x) / drag.s, dy = (e.clientY - drag.y) / drag.s;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    drag.moved = true; drag.dia.classList.add('dragging');
    var v = view(drag.dia); if (!v) return;
    v.px = drag.px + dx; v.py = drag.py + dy; apply(drag.dia);
  });
  document.addEventListener('pointerup', function () { if (drag) { if (drag.moved) dragged = Date.now(); drag.dia.classList.remove('dragging'); } drag = null; });
  // A drag that ends on a card doesn't choose it.
  document.addEventListener('click', function (e) {
    if (dragged && Date.now() - dragged < 400 && inDemo(e.target) && e.target.closest('.ft-card')) { dragged = 0; e.preventDefault(); e.stopPropagation(); return; }
    dragged = 0;
    var b = e.target.closest && e.target.closest('[data-ft]'); if (!b || !inDemo(b)) return;
    var dia = b.closest('.ft-dia'), v = dia && view(dia); if (!v) return;
    e.preventDefault();
    var k = b.getAttribute('data-ft');
    if (k === 'in') zoomTo(dia, v.z * 1.25);
    else if (k === 'out') zoomTo(dia, v.z / 1.25);
    else if (k === 'fit') { var W = +dia.getAttribute('data-w'), H = +dia.getAttribute('data-h'); v.ax = W / 2; v.ay = H / 2; v.px = v.py = 0; v.z = Math.max(0.25, Math.min(2, Math.min(dia.clientWidth / W, dia.clientHeight / H))); apply(dia); }
    else if (k === 'me' && dia.hasAttribute('data-mex')) { v.ax = +dia.getAttribute('data-mex'); v.ay = +dia.getAttribute('data-mey'); v.px = v.py = 0; v.z = 1; apply(dia); }
  }, true);
  document.addEventListener('wheel', function (e) {
    var dia = e.target.closest && e.target.closest('.ft-dia[data-ftkey]');
    if (!dia || !inDemo(dia)) return;
    var v = view(dia); if (!v) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomTo(dia, v.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    else { v.px -= e.deltaX / scaleOf(dia); v.py -= e.deltaY / scaleOf(dia); apply(dia); } // two fingers on a trackpad pan
  }, { passive: false });
})();
