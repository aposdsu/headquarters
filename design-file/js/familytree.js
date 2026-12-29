/* The family tree (DESIGN.md › Layout › Family tree; Components › Family tree diagram, Family tree rows, Breadcrumb path, Picker button).
   A family holds several lines; a line is a big, their littles, those littles' littles, and so on (decided 2026-12-04).
   Drawn as a tree (feedback 2026-12-06): the Tree view is a diagram you drag and zoom, people as HTML cards and the lines between
   them as one SVG behind them, laid out here with a small tidy-tree layout and no package. The List view is the earlier way of
   browsing, one member's big and littles at a time.
   Kingsley, 2026-12-08: the tree fills the screen and can be expanded over the app; clicking a person opens a details panel over
   the tree's right side; cards stand upright (photo, name, PNM class); a member can have more than one big, each link official
   (solid line) or unofficial (dotted); editing follows two permissions, "Edit the family tree" and "Manage families".
   Every name, family, line, PNM class and count is placeholder data. In the demo, rs:<route>:<key>:<value> buttons change the
   screen's state (demo.js); dragging and the zoom buttons move the diagram without redrawing the page (bottom of this file). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  // Lucide icons the diagram names that icons.js doesn't have (ISC licence, from lucide-icons/lucide icons/*.svg on main).
  window.ICONS['scan'] = window.ICONS['scan'] || '<path d="M3 7V5a2 2 0 0 1 2-2h2" /><path d="M17 3h2a2 2 0 0 1 2 2v2" /><path d="M21 17v2a2 2 0 0 1-2 2h-2" /><path d="M7 21H5a2 2 0 0 1-2-2v-2" />';
  window.ICONS['locate-fixed'] = window.ICONS['locate-fixed'] || '<line x1="2" x2="5" y1="12" y2="12" /><line x1="19" x2="22" y1="12" y2="12" /><line x1="12" x2="12" y1="2" y2="5" /><line x1="12" x2="12" y1="19" y2="22" /><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="3" />';
  window.ICONS['minimize-2'] = window.ICONS['minimize-2'] || '<path d="m14 10 7-7" /><path d="M20 10h-6V4" /><path d="m3 21 7-7" /><path d="M4 14h6v6" />';

  /* ---------- The placeholder tree ---------- */
  // Each little's first big. A member with no big starts a line, named after them.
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
  // More bigs (Kingsley, 2026-12-08): a member can have more than one big, from the same family or another. An official link is a
  // solid line, and the member shows in that big's family tree too; an unofficial one is a dotted line and changes nothing else.
  // Alex Kim: Hannah Park, unofficially. Liam Patel: Hana Sato, officially, so Liam also shows in the Redwood family.
  var BIG2 = { ak: [['hp', 'unofficial']], lp: [['f02', 'official']] };
  // Families by name, each with the first members of its lines. No family holds lines nobody has put in a family yet.
  var FAMS = [['Phoenix', ['bc', 'ns', 'oh']], ['Redwood', ['f01', 'f06']], ['Tidepool', ['f10', 'f14']]];
  var NOFAM = ['f17', 'cw'];
  var M = function (id) { return D.member(id); };
  // A deleted account keeps its place in the tree without its name (Members and access › Delete account).
  var DEL = { 'do': 1 };
  var nm = function (id) { return DEL[id] ? 'Former member' : U.name(M(id)); };
  var fav = function (id, size) { return DEL[id] ? '<span class="av s' + size + ' av-former" aria-hidden="true">' + I('user', 16) + '</span>' : U.av(M(id), size); };
  var lineName = function (root) { return nm(root) + '’s line'; };
  var termN = function (cls) { var p = String(cls).split(' '); return (+p[1]) * 2 + (p[0] === 'Fall' ? 1 : 0); };
  var typeWord = function (mm) { return mm.type === 'Alum' ? 'Alumni' : mm.type; };
  // Drawn under a big: their littles by first big, and the littles who have them as a second, official big.
  var KIDS = {};
  function buildKids() {
    KIDS = {};
    Object.keys(BIG).forEach(function (k) { (KIDS[BIG[k]] = KIDS[BIG[k]] || []).push(k); });
    Object.keys(BIG2).forEach(function (k) { BIG2[k].forEach(function (b) { if (b[1] === 'official') (KIDS[b[0]] = KIDS[b[0]] || []).push(k); }); });
    // Littles sit in PNM class order, oldest first, then by first name.
    Object.keys(KIDS).forEach(function (b) { KIDS[b].sort(function (x, y) { var a = M(x), c = M(y); return termN(a.cls) - termN(c.cls) || a.first.localeCompare(c.first); }); });
  }
  buildKids();
  // The test data sets (js/testdata.js) give their own tree: tree.big, tree.big2, tree.fams, tree.nofam. Each screen and
  // FAMTREE call starts with sync(), which swaps the tree in (or Typical's back) when the set changed.
  var BASE = { big: BIG, big2: BIG2, fams: FAMS, nofam: NOFAM }, synced = 'typical';
  function sync() {
    var T = window.TD, now = T ? T.active() : 'typical';
    if (now === synced) return;
    synced = now;
    BIG = T ? T.get('tree.big', BASE.big) : BASE.big; BIG2 = T ? T.get('tree.big2', BASE.big2) : BASE.big2;
    FAMS = T ? T.get('tree.fams', BASE.fams) : BASE.fams; NOFAM = T ? T.get('tree.nofam', BASE.nofam) : BASE.nofam;
    buildKids();
  }
  var kids = function (id) { return KIDS[id] || []; };
  // Every big and every little, each with its kind of link: [[id, 'official' | 'unofficial']].
  function bigsOf(id) { return (BIG[id] ? [[BIG[id], 'official']] : []).concat(BIG2[id] || []); }
  function littlesOf(id) {
    var out = kids(id).map(function (k) { return [k, 'official']; });
    Object.keys(BIG2).forEach(function (k) { BIG2[k].forEach(function (b) { if (b[0] === id && b[1] === 'unofficial') out.push([k, 'unofficial']); }); });
    return out;
  }
  function rootOf(id) { while (BIG[id]) id = BIG[id]; return id; }
  function chain(id) { var out = []; while (BIG[id]) { id = BIG[id]; out.unshift(id); } return out; } // the line's first member down to the big
  function under(id) { var out = [id]; kids(id).forEach(function (k) { out = out.concat(under(k)); }); return out; }
  function inChapter(id) { return under(id).filter(function (x) { return !GONE[x]; }).length; } // removed people keep their place but aren't counted
  function depth(id) { var d = 0; kids(id).forEach(function (k) { d = Math.max(d, depth(k)); }); return d + 1; }
  function famOfRoot(r) { for (var i = 0; i < FAMS.length; i++) if (FAMS[i][1].indexOf(r) >= 0) return FAMS[i][0]; return 'No family'; }
  function famOf(id) { return famOfRoot(rootOf(id)); }
  function linesOf(fam) { if (fam === 'No family') return NOFAM; for (var i = 0; i < FAMS.length; i++) if (FAMS[i][0] === fam) return FAMS[i][1]; return []; }
  function famMembers(fam) { var out = []; linesOf(fam).forEach(function (r) { under(r).forEach(function (x) { if (out.indexOf(x) < 0) out.push(x); }); }); return out; }
  // The line a member is drawn in within a family: their own, or the line of the official big who brings them into that family.
  function lineIn(id, fam) {
    if (!fam || famOf(id) === fam) return rootOf(id);
    var b = bigsOf(id).filter(function (x) { return x[1] === 'official' && famOf(x[0]) === fam; })[0];
    return b ? rootOf(b[0]) : rootOf(id);
  }
  // The families a member shows in: their own line's, then any an official big brings them into.
  function famsOf(id) { var out = [famOf(id)]; bigsOf(id).forEach(function (b) { var f = famOf(b[0]); if (b[1] === 'official' && out.indexOf(f) < 0) out.push(f); }); return out; }
  var plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : many); };
  function famCounts(fam) {
    var ids = famMembers(fam).filter(function (x) { return !GONE[x]; }), c = { Alum: 0, Active: 0, 'Potential New Member': 0, Associate: 0 };
    ids.forEach(function (id) { c[M(id).type] = (c[M(id).type] || 0) + 1; });
    var parts = [];
    if (c.Alum) parts.push(c.Alum + ' alumni');
    if (c.Active) parts.push(plural(c.Active, 'active', 'actives'));
    if (c['Potential New Member']) parts.push(plural(c['Potential New Member'], 'PNM', 'PNMs'));
    if (c.Associate) parts.push(plural(c.Associate, 'associate', 'associates'));
    return { n: ids.length, lines: linesOf(fam).length, words: parts.join(', ') };
  }
  var ALL_N = function () { var seen = {}; FAMS.map(function (f) { return f[0]; }).concat(['No family']).forEach(function (f) { famMembers(f).forEach(function (x) { if (!GONE[x]) seen[x] = 1; }); }); return Object.keys(seen).length; };
  // What the viewer may do (Groups, positions and permissions): "Edit the family tree" (Edit bigs, Edit littles) and
  // "Manage families" (Manage families, New family). st.member: neither; st.perm 'edit': the first only.
  function permsOf(st) { return st.member ? { edit: false, manage: false } : st.perm === 'edit' ? { edit: true, manage: false } : { edit: true, manage: true }; }

  /* ---------- The Tree view: layout ---------- */
  // Components › Family tree diagram: upright 136px cards, levels 40px apart, brothers and sisters 16px apart, lines 48px apart.
  var CW = 136, GAP = 16, LGAP = 48, VGAP = 40, PAD = 32;
  // 10px padding, the 40px photo, 6px, a name of up to two lines (the You label may take the second), the class line, the border.
  var CH = function (ctx) { return isD(ctx) ? 120 : 128; };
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
    // From the middle of the big's card down 20px, across above each little, then down 20px to the little.
    var bx = me.x + CW / 2, by = y + ch, mid = by + VGAP / 2;
    out.paths.push('M' + bx + ' ' + by + 'V' + mid);
    if (placed.length > 1) out.paths.push('M' + (placed[0].x + CW / 2) + ' ' + mid + 'H' + (placed[placed.length - 1].x + CW / 2));
    placed.forEach(function (p) { out.paths.push('M' + (p.x + CW / 2) + ' ' + mid + 'V' + p.y); });
    return me;
  }
  // fams: [[name, roots]], titled: draw each family's name (All families). Returns cards, paths, dotted links, labels and the canvas size.
  function layout(ctx, fams, titled) {
    var ch = CH(ctx), out = { cards: [], paths: [], dots: [], labels: [], titles: [] }, y = PAD, maxW = 0, maxR = 0;
    fams.forEach(function (f, fi) {
      if (titled) { out.titles.push({ text: f[0] === 'No family' ? 'No family' : f[0] + ' family', x: PAD, y: y }); y += 24 + 16; }
      var x = PAD, h = 0;
      f[1].forEach(function (root, li) {
        if (li) x += LGAP;
        // A line's name (240px, centred over its first member) stays 16px inside the drawing, so fitting never cuts it off.
        if (!li) { var rel = place(root, 0, 0, ch, { cards: [], paths: [] }).x; x = Math.max(x, 16 - rel - CW / 2 + 120); }
        var w = width(root), top = y + 20 + 8;
        var r = place(root, x, top, ch, out);
        out.labels.push({ text: lineName(root), x: r.x + CW / 2, y: y, w: w });
        maxR = Math.max(maxR, r.x + CW / 2 + 120 + 16);
        h = Math.max(h, 20 + 8 + depth(root) * ch + (depth(root) - 1) * VGAP);
        x += w;
      });
      maxW = Math.max(maxW, x);
      y += h + (fi < fams.length - 1 ? 48 : 0);
    });
    out.w = Math.max(maxW + PAD, maxR); out.h = y + PAD;
    out.at = {}; out.cards.forEach(function (c) { out.at[c.id] = c; });
    // Unofficial links, dotted: from the big's card, 24px left of its middle (clear of its own solid line), down into the gap above
    // the member's level, 8px below the solid lines, across, and down to the member's card 24px right of its middle.
    Object.keys(BIG2).forEach(function (id) {
      BIG2[id].forEach(function (b) {
        var big = out.at[b[0]], me = out.at[id];
        if (b[1] !== 'unofficial' || !big || !me) return;
        var x1 = big.x + CW / 2 - 24, y1 = big.y + ch, x2 = me.x + CW / 2 + 24, y2 = me.y;
        if (me.y - big.y === ch + VGAP) out.dots.push('M' + x1 + ' ' + y1 + 'V' + (y1 + VGAP / 2 + 8) + 'H' + x2 + 'V' + y2);
        else out.dots.push('M' + x1 + ' ' + y1 + 'C' + x1 + ' ' + (y1 + 80) + ' ' + x2 + ' ' + (y2 - 80) + ' ' + x2 + ' ' + y2);
      });
    });
    return out;
  }
  // Removed from the chapter, or a deleted account: they keep their place, so nobody's line breaks (Family tree › States).
  var GONE = { oh: 1, cw: 1, jb: 1, 'do': 1 }, GONE_T = 'Not in the chapter';
  function cardHtml(ctx, c, o) {
    var mm = M(c.id), bigs = bigsOf(c.id), ls = littlesOf(c.id);
    var label = nm(c.id) + ', ' + (GONE[c.id] ? 'not in the chapter' : mm.cls + ' PNM class') + ', ' + (bigs.length ? (bigs.length === 1 ? 'big ' : 'bigs ') + bigs.map(function (b) { return nm(b[0]) + (b[1] === 'unofficial' ? ' (unofficial)' : ''); }).join(' and ') : 'no big on record') + ', ' + (ls.length ? plural(ls.length, 'little', 'littles') : 'no littles');
    // Phones: a tap opens the person's sheet. Tablet and desktop: the details panel over the tree's right side.
    var act = o.phone ? 'rsm:family-tree:sel=' + c.id + '|overlay=person' : 'rsm:family-tree:sel=' + c.id + '|hide=';
    return '<button type="button" class="ft-card' + (c.id === o.sel ? ' cur' : '') + (GONE[c.id] ? ' gone' : '') + '" style="left:' + c.x + 'px;top:' + c.y + 'px" data-act="' + act + '" aria-label="' + esc(label) + '"' + (c.id === o.sel ? ' aria-pressed="true"' : '') + '>' +
      fav(c.id, 40) + '<span class="ft-nm"><span class="ft-n">' + esc(nm(c.id)) + '</span>' + (c.id === D.me ? ' ' + U.lbl('accent', 'You') : '') + '</span><span class="ft-cls">' + (GONE[c.id] ? GONE_T : esc(mm.cls)) + '</span></button>';
  }
  // The transform that puts canvas point (ax, ay) at the middle of the view, panned by (px, py), at zoom z (25% to 200%).
  function tf(v) { return 'translate(' + v.px + 'px,' + v.py + 'px) scale(' + v.z + ') translate(' + (-v.ax) + 'px,' + (-v.ay) + 'px)'; }
  var VIEW_PX = { phone: [390, 560], tablet: [672, 760], desktop: [960, 640] }; // roughly how big the view is, for the drawn "fit" state
  // Fitted, but never below 25%: a tree wider or taller than that starts from the person's own line, and the member pans.
  function fitView(ctx, lay, f) { var p = VIEW_PX[ctx.size]; return { ax: f && lay.w * 0.25 > p[0] ? Math.max(p[0] * 2, Math.min(lay.w - p[0] * 2, f.x + CW / 2)) : lay.w / 2, ay: f && lay.h * 0.25 > p[1] ? Math.max(p[1] * 2, Math.min(lay.h - p[1] * 2, f.y)) : lay.h / 2, px: 0, py: 0, z: Math.max(0.25, Math.min(2, Math.min(p[0] / lay.w, p[1] / lay.h))) }; }
  var FAR = 0.6; // below 60% a card is its photo alone, and the names are drawn larger
  // o: { fams, titled, sel, focus (the card to centre on), fit, key, box, panel (the details panel's HTML), shift (the panel is open) }
  function diagram(ctx, o) {
    var lay = layout(ctx, o.fams, o.titled), phone = isP(ctx);
    var f = o.focus && lay.at[o.focus] ? lay.at[o.focus] : lay.cards[0], ch = CH(ctx);
    // With the panel open, the chosen card is centred in the part of the tree the panel leaves.
    var v = o.fit ? fitView(ctx, lay, f) : { ax: f.x + CW / 2, ay: f.y + ch / 2, px: o.shift ? -160 : 0, py: 0, z: o.z || 1 };
    // In the demo the view stays where the member left it while they choose people in the same drawing.
    if (ctx.demo) { var w = window.FT_VIEW; if (w && w.key === o.key) v = w; else window.FT_VIEW = { key: o.key, ax: v.ax, ay: v.ay, px: v.px, py: v.py, z: v.z }; }
    var me = lay.at[D.me];
    var svg = '<svg class="ft-svg" width="' + lay.w + '" height="' + lay.h + '" viewBox="0 0 ' + lay.w + ' ' + lay.h + '" aria-hidden="true"><path d="' + lay.paths.join('') + '" />' + (lay.dots.length ? '<path class="dot" d="' + lay.dots.join('') + '" />' : '') + '</svg>';
    var labels = lay.labels.map(function (l) { return '<div class="ft-lname" style="left:' + (l.x - 120) + 'px;top:' + l.y + 'px;--lw:' + (l.w + LGAP - 8) + 'px">' + esc(l.text) + '</div>'; }).join('') +
      lay.titles.map(function (t) { return '<h2 class="t-section ft-ftitle" style="left:' + t.x + 'px;top:' + t.y + 'px">' + esc(t.text) + '</h2>'; }).join('');
    var cards = lay.cards.map(function (c) { return cardHtml(ctx, c, { sel: o.sel, phone: phone }); }).join('');
    var zs = isD(ctx) ? 'md' : 'lg';
    var zoom = '<div class="ft-zoom" role="group" aria-label="Zoom">' + [['zoom-in', 'Zoom in', 'in'], ['zoom-out', 'Zoom out', 'out'], ['scan', 'Fit the family', 'fit'], ['locate-fixed', 'Find me', 'me']].map(function (b) {
      return U.btn('', { icon: b[0], aria: b[1], size: zs, cls: 'sq', attrs: { 'data-ft': b[2], 'data-act': 'ft:' + b[2], title: b[1] } });
    }).join('') + '</div>';
    return '<div class="ft-dia' + (v.z < FAR ? ' ft-far' : '') + (o.box ? ' box' : '') + (o.panel && o.shift ? ' has-panel' : '') + '" role="group" aria-label="Family tree diagram. Drag to move around." data-ftkey="' + esc(o.key) + '" data-w="' + lay.w + '" data-h="' + lay.h + '"' +
      (me ? ' data-mex="' + (me.x + CW / 2) + '" data-mey="' + (me.y + ch / 2) + '"' : '') + '>' +
      '<div class="ft-cv" style="width:' + lay.w + 'px;height:' + lay.h + 'px;transform:' + tf(v) + '">' + svg + labels + cards + '</div>' + zoom + (o.panel || '') + '</div>';
  }
  function diagramLoading(ctx, box) {
    var ch = CH(ctx), card = function (x, y) { return '<span class="ft-card skel-card" style="left:' + x + 'px;top:' + y + 'px"><span class="av s40 skel-av"></span><span class="skel" style="width:70%"></span><span class="skel" style="width:45%;margin-top:6px"></span></span>'; };
    var w = CW * 2 + GAP, h = ch * 2 + VGAP, mid = ch + VGAP / 2;
    var svg = '<svg class="ft-svg skel-lines" width="' + w + '" height="' + h + '" aria-hidden="true"><path d="M' + (w / 2) + ' ' + ch + 'V' + mid + 'M' + (CW / 2) + ' ' + mid + 'H' + (w - CW / 2) + 'M' + (CW / 2) + ' ' + mid + 'V' + (ch + VGAP) + 'M' + (w - CW / 2) + ' ' + mid + 'V' + (ch + VGAP) + '" /></svg>';
    return '<div class="ft-dia' + (box ? ' box' : '') + '" aria-busy="true"><div class="ft-cv" style="width:' + w + 'px;height:' + h + 'px;transform:translate(' + (-w / 2) + 'px,' + (-h / 2) + 'px)">' + svg + card((w - CW) / 2, 0) + card(0, ch + VGAP) + card(w - CW, ch + VGAP) + '</div></div>';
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
    var meta = (r.rel ? '<span class="ft-rel">' + esc(r.rel) + '</span> · ' : '') + (GONE[r.id] ? esc(String(r.meta).replace(mm.cls, GONE_T)) : esc(r.meta));
    return '<' + tag + ' class="row ft-row' + (r.cur ? ' cur' : ' row-link') + (GONE[r.id] ? ' gone' : '') + '"' + (r.cur ? ' aria-current="true"' : ' href="#" data-act="rs:family-tree:sel:' + r.id + '"') + ' style="padding-left:' + (16 + 28 * (r.lvl || []).length) + 'px">' +
      guides(r.lvl || [], r.kids) + fav(r.id, 32) + '<div class="row-main"><div class="row-title">' + esc(nm(r.id)) + ' <span class="ft-pron">' + (GONE[r.id] ? '' : esc(mm.pronouns)) + '</span></div><div class="row-meta">' + meta + '</div></div>' +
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
    // A second big: a row of its own under the box's rows, so the List view says it too.
    bigsOf(id).slice(1).forEach(function (b) { out += '<div class="row-empty">Also ' + (b[1] === 'unofficial' ? 'unofficially ' : '') + 'a little of ' + esc(nm(b[0])) + ' (' + esc(famOf(b[0]) === 'No family' ? 'No family' : famOf(b[0]) + ' family') + ').</div>'; });
    return out;
  }

  /* ---------- Shared parts ---------- */
  function picker(ctx, value, open, perms) {
    var btn = '<button type="button" class="btn ft-pick' + (isD(ctx) ? '' : ' lg') + '" aria-haspopup="listbox" aria-label="Family: ' + esc(value) + '" data-act="rs:family-tree:overlay:' + (open ? '' : 'picker') + '"><span class="k">Family:</span><span class="v">' + esc(value) + '</span>' + I('chevron-down', 16) + '</button>';
    if (!open || isP(ctx)) return btn;
    return '<span class="menu-anchor">' + btn + '<div class="popover menu open-in ft-menu" role="listbox" aria-label="Choose a family">' + pickerItems(value, perms) + '</div></span>';
  }
  function pickerItems(value, perms) {
    var item = function (name, n, act) { return '<a href="#" class="menu-item" role="option" aria-selected="' + (name === value) + '" data-act="' + act + '"><span class="ft-ck">' + (name === value ? I('check', 16) : '') + '</span><span style="flex:1">' + esc(name) + '</span>' + U.counter(n) + '</a>'; };
    return item('All families', ALL_N(), 'rsm:family-tree:view=all|fam=|sel=|overlay=') + FAMS.map(function (f) { return item(f[0], famCounts(f[0]).n, 'rsm:family-tree:view=family|fam=' + f[0] + '|sel=|overlay='); }).join('') +
      item('No family', famCounts('No family').n, 'rsm:family-tree:view=family|fam=No family|sel=|overlay=') +
      (perms.manage ? '<div class="menu-div"></div><a href="#" class="menu-item" data-go="families">' + I('settings', 16) + '<span>Manage families</span></a>' : '');
  }
  // items: [[text, act]]
  function crumbs(ctx, items, cur) {
    var sep = '<span class="ft-sep" aria-hidden="true">/</span>';
    var shown = items;
    if (isP(ctx) && items.length > 4) shown = [items[0], '…'].concat(items.slice(-2));
    var hidden = items.length - 3;
    return '<nav class="ft-path" aria-label="Where you are in the tree">' + shown.map(function (x) {
      return x === '…' ? '<button type="button" class="ft-more" aria-label="Show ' + hidden + ' more">' + I('ellipsis', 16) + '</button>' : '<a href="#" data-act="' + x[1] + '">' + esc(x[0]) + '</a>';
    }).join(sep) + (items.length ? sep : '') + '<span class="cur" aria-current="page">' + esc(cur) + '</span></nav>';
  }
  function pathTo(id) {
    var fam = famOf(id), items = [[fam, 'rsm:family-tree:view=family|fam=' + fam + '|sel=']];
    chain(id).forEach(function (a) { items.push([nm(a), 'rs:family-tree:sel:' + a]); });
    return items;
  }
  function head(ctx, perms, list) {
    var ph = isP(ctx);
    var act = perms.manage ? (!ph ? U.btn('Manage families', { icon: 'settings', size: 'lg', go: 'families' }) : U.btn('', { v: 'icon', icon: 'settings', aria: 'Manage families', size: 'lg', go: 'families' })) : '';
    // Phones: Tree and List as an icon switch in the title row, so the diagram gets the row a text switch would take.
    var sw = ph ? U.segs([['Tree', 'network'], ['List', 'list']], list ? 1 : 0, { icons: true, act: 'rs:family-tree:mode', aria: 'Show the family tree as' }) : '';
    return '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Family tree</h1></div>' + (sw || act ? '<div class="btn-row ft-hact">' + sw + act + '</div>' : '') + '</div>';
  }
  // The toolbar row: the family picker, the search, then (tablet and desktop) Tree and List, and in the Tree view, Expand at the row's end.
  function toolbar(ctx, value, st, perms, list) {
    var expand = list ? '' : isP(ctx) ? U.btn('', { icon: 'maximize-2', aria: 'Expand', size: 'lg', cls: 'sq ft-expbtn', act: 'rs:family-tree:expand:true', attrs: { title: 'Expand' } })
      : U.btn('Expand', { icon: 'maximize-2', size: isD(ctx) ? 'md' : 'lg', cls: 'ft-expbtn', act: 'rs:family-tree:expand:true' });
    var sw = isP(ctx) ? '' : U.segs([['Tree'], ['List']], list ? 1 : 0, { act: 'rs:family-tree:mode', aria: 'Show the family tree as', style: 'width:200px;flex:none' });
    return '<div class="ft-tool">' + picker(ctx, value, st.overlay === 'picker', perms) + U.input({ icon: 'search', ph: isD(ctx) || list ? 'Find a member' : 'Search', aria: 'Find a member', style: isD(ctx) ? 'max-width:320px' : '' }) + sw +
      (expand ? '<span class="ft-tgap"></span>' + expand : '') + '</div>';
  }
  function familyFacts(fam, root) {
    var c = famCounts(fam);
    var line = U.fact('network', esc(lineName(root)), plural(inChapter(root), 'member', 'members') + ' · started ' + M(root).cls + ' · ' + plural(depth(root), 'generation', 'generations'));
    if (fam === 'No family') return line + '<div class="row-empty">Put this line in a family with Edit bigs and family, or in Manage families.</div>';
    return line + U.fact('users', plural(c.lines, 'line', 'lines') + ' · ' + plural(c.n, 'member', 'members'), c.words) +
      U.fact('list', 'All lines in the ' + esc(fam) + ' family', null, { link: true, act: 'rsm:family-tree:view=family|fam=' + fam + '|sel=|mode=1|expand=' }) +
      U.fact('users', 'Everyone in the ' + esc(fam) + ' family', null, { link: true, act: 'rsm:family-members:fam=' + fam + '|toast=' });
  }
  var famTitle = function (fam) { return fam === 'No family' ? 'No family' : fam + ' family'; };
  function familyBox(fam, root) { return U.box({ title: famTitle(fam), body: familyFacts(fam, root) }); }
  function whoLine(mm) { return typeWord(mm) + ' · ' + mm.cls + ' PNM class'; }
  // Bigs and littles as facts rows: names under the label, an unofficial link marked.
  function linkNames(list) { return list.map(function (x) { return esc(nm(x[0])) + (x[1] === 'unofficial' ? ' <span class="ft-unoff">· Unofficial</span>' : ''); }).join('<br>'); }
  function relFacts(id) {
    var bigs = bigsOf(id), ls = littlesOf(id);
    return U.fact('user', bigs.length > 1 ? plural(bigs.length, 'big', 'bigs') : 'Big', bigs.length ? linkNames(bigs) : 'No big on record') +
      U.fact('users', ls.length ? plural(ls.length, 'little', 'littles') : 'Littles', ls.length ? linkNames(ls) : 'No littles yet');
  }
  // The selected person's card, "View profile" inside it (Kingsley, 2026-12-08).
  function personCard(ctx, id, o) {
    o = o || {};
    var mm = M(id), size = isD(ctx) ? 'md' : 'lg';
    return '<div class="ft-who">' + '<div class="ft-who-top">' + fav(id, 40) + '<div class="row-main"><div class="row-title">' + esc(nm(id)) + ' <span class="ft-pron">' + (GONE[id] ? '' : esc(mm.pronouns)) + '</span>' + (id === D.me ? ' ' + U.lbl('accent', 'You') : '') + '</div>' +
      '<div class="row-meta">' + (GONE[id] ? GONE_T : esc(whoLine(mm))) + '</div></div>' + (o.more || '') + '</div>' +
      (GONE[id] ? '' : U.btn('View profile', { icon: 'user', size: size, full: true, go: 'profile:' + id })) + '</div>';
  }
  function editBtns(ctx, id, perms, v) {
    if (!perms.edit) return '';
    var size = isD(ctx) ? 'md' : 'lg';
    var bigLabel = BIG[id] ? 'Edit bigs' : 'Edit bigs and family', bigOv = BIG[id] ? 'edit' : 'edit-start';
    return '<div class="ft-ebtns' + (v === 'invisible' ? ' col' : '') + '">' + U.btn(bigLabel, { v: v, icon: 'pencil', size: size, act: 'rs:family-tree:overlay:' + bigOv }) + U.btn('Edit littles', { v: v, icon: 'pencil', size: size, act: 'rs:family-tree:overlay:littles' }) + '</div>';
  }
  // The details panel over the tree's right side (tablet and desktop), and the List view's right column.
  // The List view's rows already say the bigs and littles, so its column leaves them out (o.list)
  function details(ctx, id, perms, fam, o) {
    var f = fam && famsOf(id).indexOf(fam) >= 0 ? fam : famOf(id);
    return personCard(ctx, id) + (o && o.list ? '' : '<div class="box ft-rel-box">' + relFacts(id) + '</div>') + editBtns(ctx, id, perms, 'invisible') +
      '<h3 class="ft-fam-h">' + esc(famTitle(f)) + '</h3><div class="box">' + familyFacts(f, lineIn(id, f)) + '</div>';
  }
  function panel(ctx, id, perms, fam) {
    var size = isD(ctx) ? 'md' : 'lg';
    return '<aside class="ft-panel" aria-label="Details for ' + esc(nm(id)) + '"><div class="ft-panel-h"><h2 class="ft-panel-t">Details</h2>' +
      U.btn('Hide details', { icon: 'panel-right-close', size: size, act: 'rs:family-tree:hide:true' }) + '</div><div class="ft-panel-b">' + details(ctx, id, perms, fam) + '</div></aside>';
  }
  function showBtn(ctx) { return '<div class="ft-show">' + U.btn('Show details', { icon: 'panel-right-open', size: isD(ctx) ? 'md' : 'lg', act: 'rs:family-tree:hide:false' }) + '</div>'; }

  /* ================= The page ================= */
  // st.view: member (to start) | family | all | start (a line's first member, in No family). st.sel: the person chosen (their panel
  // opens). st.fam: the family drawn. st.mode: tree (to start) | list ('0' and '1' from the segmented control). st.hide: the panel
  // hidden. st.expand: the tree fills the browser window over the app. st.member: a member's view (no editing); st.perm 'edit':
  // may edit the tree but not manage families. st.overlay: picker | person | person-menu | family | edit | loop | edit-start | littles.
  // st.fit (drawn fitted). st.loading, st.empty, st.error.
  S.familyTree = function (ctx, st) {
    sync();
    st = st || {};
    var view = st.view || 'member', perms = permsOf(st), d = isD(ctx), ph = isP(ctx);
    var list = st.mode === 'list' || st.mode === '1' || (ph && st.view === 'all' && !st.mode); // phones: All families starts as the list, since the drawing can't be read at that size
    var chosen = st.sel && M(st.sel) ? st.sel : null; // someone this data set doesn't have: nobody chosen
    var sel = chosen || (view === 'start' ? 'cw' : D.me); // the List view always has a member; the Tree view centres on them
    var fam = view === 'all' ? null : view === 'family' ? (st.fam || 'Phoenix') : famOf(sel);
    if (view === 'family' && famMembers(fam).indexOf(sel) < 0) { sel = null; chosen = null; } // a family on its own: nobody chosen until a person is
    var value = view === 'all' || st.empty || (!FAMS.length && !NOFAM.length) ? 'All families' : fam;
    var body = head(ctx, perms, list), main = '', side = '', overlay = '';
    var top = toolbar(ctx, value, st, perms, list);
    var wide = !ph; // the List view's detail layout: tablet and desktop
    var page = function (b) { return { nav: 'roster', back: 'Members', width: st.mode === 'list' ? 'list' : '', body: b, overlay: overlay, toast: st.toast }; };

    if (st.empty || (!FAMS.length && !NOFAM.length)) { // a chapter with no bigs on record yet (test data: New chapter)
      main = top + '<div style="margin-top:16px">' + U.box({ body: U.empty({ icon: 'network', title: 'No family tree yet', text: perms.edit ? 'Find a member above and add their big, or add many at once in Membership: show the Bigs column, then Edit table.' : 'Officers haven’t added any bigs yet.' }) }) + '</div>';
      return page(body + main);
    }
    if (st.error) {
      main = top + '<div style="margin-top:16px">' + U.box({ title: list ? 'Big and littles' : null, body: '<div class="row">' + U.flash('danger', 'Couldn’t load the family tree.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) + '</div>' }) + '</div>';
      return page(body + main);
    }
    if (st.loading) {
      if (list) {
        main = '<div class="ft-path"><span class="skel" style="width:220px;height:12px;display:inline-block"></span></div>' +
          U.box({ title: 'Big and littles', body: [0, 1, 2].map(function () { return '<div class="row ft-row"><span class="av s32 skel-av"></span><div class="row-main"><span class="skel" style="width:60%;display:block"></span><span class="skel" style="width:35%;display:block;margin-top:8px"></span></div></div>'; }).join('') });
        return page(body + top + (wide ? '<div class="detail"><div>' + main + '</div><div></div></div>' : main));
      }
      return page(d ? body + top + diagramLoading(ctx, true) : '<div class="ft-page">' + body + top + diagramLoading(ctx, false) + '</div>');
    }

    /* ----- Tree view ----- */
    if (!list) {
      var fams = view === 'all' ? FAMS.map(function (f) { return [f[0], f[1]]; }).concat([['No family', NOFAM]]) : [[fam, linesOf(fam)]];
      var open = chosen && !ph && !st.hide;
      var pnl = chosen && !ph ? (open ? panel(ctx, chosen, perms, fam) : showBtn(ctx)) : '';
      var dOpts = { fams: fams, titled: view === 'all', sel: chosen, focus: sel || (view === 'start' ? 'cw' : null), fit: st.fit || view === 'all' || (view === 'family' && !sel), key: (view === 'all' ? 'all' : fam) + ':' + ctx.size, box: d, panel: pnl, shift: open };
      // Desktop: the page header row, the toolbar, then the tree's box filling the height left. Phones and tablets: edge to edge.
      body = d ? body + top + diagram(ctx, dOpts) : '<div class="ft-page">' + body + top + diagram(ctx, dOpts) + '</div>';
      overlay = overlays(ctx, st, chosen || sel, perms, value, fam);
      // Expand (Kingsley, 2026-12-08): the tree fills the browser window over the app shell (not the browser's full screen).
      // Exit or Esc returns. The family's name and Exit sit in a bar across its top; the panel and zoom buttons work as in the page.
      if (st.expand) {
        var xo = {}; for (var k in dOpts) xo[k] = dOpts[k]; xo.box = false;
        overlay = '<div class="ft-exp" role="dialog" aria-modal="true" aria-label="Family tree, expanded"><div class="ft-exp-bar"><h2 class="t-section">' + esc(view === 'all' ? 'All families' : famTitle(fam)) + '</h2>' +
          (d ? '<span class="t-small muted">Esc to exit</span>' : '') + U.btn('Exit', { icon: 'minimize-2', size: d ? 'md' : 'lg', act: 'rs:family-tree:expand:', attrs: { 'data-autofocus': '' } }) + '</div>' + diagram(ctx, xo) + '</div>' + overlay;
      }
      return page(body);
    }

    /* ----- List view ----- */
    if (view === 'all') {
      main = top + crumbs(ctx, [], 'All families') + allFamiliesBox();
    } else if (view === 'family') {
      var roots = linesOf(fam);
      main = top + crumbs(ctx, [], fam) +
        U.box({ title: 'Lines in ' + (fam === 'No family' ? 'No family' : 'the ' + fam + ' family'), counter: roots.length, body: roots.map(function (r) { return U.row({ lead: U.av(M(r), 40), title: esc(lineName(r)), meta: 'Starts with ' + esc(nm(r)) + ', ' + M(r).cls + ' · ' + plural(inChapter(r), 'member', 'members'), link: true, act: 'rsm:family-tree:view=member|sel=' + r }); }).join('') }) +
        '<p class="t-small muted" style="margin-top:8px">A line is a big, their littles, those littles’ littles, and so on.</p>';
    } else {
      var root = rootOf(sel);
      main = top + crumbs(ctx, pathTo(sel), nm(sel)) + U.box({ title: 'Big and littles', aside: esc(lineName(root)), body: listRows(ctx, sel) });
      if (wide) side = details(ctx, sel, perms, famOf(sel), { list: true });
      else main += '<div style="margin-top:12px">' + personCard(ctx, sel) + '</div>' + editBtns(ctx, sel, perms) +
        '<div style="margin-top:16px">' + familyBox(famOf(sel), rootOf(sel)) + '</div>';
    }
    overlay = overlays(ctx, st, sel, perms, value, fam);
    // Tablet: the toolbar spans the page above the two columns (a 344px main column can't hold the picker, search and switch).
    if (wide && side && !d && main.indexOf(top) === 0) body += top + '<div class="detail" style="margin-top:12px"><div>' + main.slice(top.length) + '</div><div>' + side + '</div></div>';
    else body += wide && side ? '<div class="detail"><div>' + main + '</div><div>' + side + '</div></div>' : main;
    return page(body);
  };
  function allFamiliesBox() {
    return U.box({ title: 'Families', counter: FAMS.length + 1, body: FAMS.map(function (f) { var c = famCounts(f[0]); return U.row({ lead: U.av(null, 40, { icon: 'network' }), title: esc(f[0]) + ' family', meta: plural(c.lines, 'line', 'lines') + ' · ' + plural(c.n, 'member', 'members'), link: true, act: 'rsm:family-tree:view=family|fam=' + f[0] + '|sel=' }); }).join('') +
      (function () { var c = famCounts('No family'); return U.row({ lead: U.av(null, 40, { icon: 'network' }), title: 'No family', meta: plural(c.lines, 'line', 'lines') + ' · ' + plural(c.n, 'member', 'members'), link: true, act: 'rsm:family-tree:view=family|fam=No family|sel=' }); })() });
  }

  // One big or little in Edit bigs and Edit littles: the person as a chosen row, then whether the link is official.
  // Two choices with consequences in a dialog, each described, so a radio group (Kingsley, 2026-12-08: which control to use).
  function linkBlock(who, other, kind, role) {
    var wf = M(who).first, of = M(other).first, fam = famOf(other);
    var meta = famTitle(fam) + ' · ' + lineName(rootOf(other));
    var off = role === 'big' ? 'Solid line. ' + wf + ' shows in ' + of + '’s family tree too.' : 'Solid line. ' + of + ' shows in ' + wf + '’s family tree too.';
    var un = role === 'big' ? 'Dotted line. ' + wf + '’s family doesn’t change.' : 'Dotted line. ' + of + '’s family doesn’t change.';
    return '<div class="ft-link">' + U.chosen({ lead: U.av(M(other), 32), name: nm(other), meta: meta }) +
      '<div class="ft-kind" role="radiogroup" aria-label="How ' + esc(nm(other)) + ' is linked">' + U.radio(kind === 'official', 'Official', off) + U.radio(kind !== 'official', 'Unofficial', un) + '</div></div>';
  }
  function overlays(ctx, st, sel, perms, value, fam) {
    var d = isD(ctx), ov = st.overlay;
    if (ov === 'picker' && isP(ctx)) return SCR.sheet(ctx, { title: 'Choose a family', body: '<div class="ft-sheet-list">' + pickerItems(value, perms) + '</div>' });
    // Phones: tapping a person opens their sheet. Tablet and desktop use the details panel over the tree instead.
    if (ov === 'person' && sel && isP(ctx)) {
      var mm = M(sel);
      var pb = personCard(ctx, sel) + '<div class="box ft-rel-box">' + relFacts(sel) + U.fact('network', esc(famTitle(fam && famsOf(sel).indexOf(fam) >= 0 ? fam : famOf(sel))), null, { link: true, act: 'rs:family-tree:overlay:family' }) + '</div>' + editBtns(ctx, sel, perms);
      return SCR.sheet(ctx, { body: pb, cls: 'ft-psheet', keepSheet: true });
    }
    // Family, from the sheet's … menu (phones).
    if (ov === 'family' && sel && isP(ctx)) { var fm = fam && famsOf(sel).indexOf(fam) >= 0 ? fam : famOf(sel); return SCR.sheet(ctx, { title: famTitle(fm), body: '<div class="box ft-famsheet">' + familyFacts(fm, lineIn(sel, fm)) + '</div>', keepSheet: true }); }
    if (!perms.edit && (ov === 'edit' || ov === 'loop' || ov === 'edit-start' || ov === 'littles')) return ''; // without "Edit the family tree" there's nothing to edit
    var footFor = function () { return d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save', { v: 'primary', act: 'rsx:family-tree:overlay::Saved.' }) : U.btn('Save', { v: 'primary', size: 'lg', full: true, act: 'rsx:family-tree:overlay::Saved.' }) + U.btn('Cancel', { size: 'lg', full: true, act: 'close-overlay' }); };
    if (ov === 'edit' || ov === 'loop') {
      var loop = ov === 'loop', who = loop || !sel || !BIG[sel] ? 'ak' : sel;
      var blocks = bigsOf(who).map(function (b) { return linkBlock(who, b[0], b[1], 'big'); }).join('');
      var addInp = loop ? '<div class="inp error">' + U.av(M('lp'), 24) + '<span class="v"><span class="vt">Liam Patel</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear', size: 'md', cls: 'clear' }) + '</div>' : U.input({ icon: 'search', ph: 'Search members' });
      var fams2 = famsOf(who).map(function (f) { return famTitle(f) + ', with ' + lineName(lineIn(who, f)); }).join('; ');
      var ebody = '<div class="ft-links">' + blocks + '</div>' +
        U.field({ label: 'Add a big', input: addInp, err: loop ? 'Liam Patel can’t be ' + M(who).first + '’s big, because Liam is already below ' + M(who).first + ' in the tree.' : null }) +
        '<div class="field"><div class="f-label"><span>Family</span></div><div class="ft-ro">' + esc(fams2) + '</div><div class="f-hint">A member’s family comes from their official bigs. Remove every big to start a new line.</div></div>';
      return SCR.modal(ctx, { title: nm(who) + '’s bigs', body: ebody, foot: footFor(), stack: true, cls: 'wide' });
    }
    if (ov === 'littles') {
      var w3 = sel || 'ak', ls = littlesOf(w3);
      var lbody = (ls.length ? '<div class="ft-links">' + ls.map(function (x) { return linkBlock(w3, x[0], x[1], 'little'); }).join('') + '</div>' : '<p class="muted" style="margin-bottom:16px">' + esc(M(w3).first) + ' has no littles yet.</p>') +
        U.field({ label: 'Add a little', inp: { icon: 'search', ph: 'Search members' }, hint: 'A little can have more than one big.' });
      return SCR.modal(ctx, { title: nm(w3) + '’s littles', body: lbody, foot: footFor(), stack: true, cls: 'wide' });
    }
    if (ov === 'edit-start') {
      var w2 = sel && !BIG[sel] ? sel : 'cw', fn = M(w2).first, pr = /^she/.test(M(w2).pronouns) ? 'her' : /^he/.test(M(w2).pronouns) ? 'him' : 'them', ps = pr === 'them' ? 'their' : pr === 'him' ? 'his' : 'her';
      var sbody = U.field({ label: 'Add a big', inp: { icon: 'search', ph: 'Search members' }, hint: fn + ' has no big on record, so ' + ps + ' line starts with ' + pr + '.' }) +
        U.field({ label: 'Family', inp: { select: true, value: famOf(w2) }, hint: fn + ' and everyone below ' + pr + ' move with the line.' });
      return SCR.modal(ctx, { title: nm(w2) + '’s bigs and family', body: sbody, foot: footFor(), stack: true });
    }
    return '';
  }

  // Everyone in a family (the family facts' link row): one box per line, its members grouped by PNM class, newest first.
  // Someone an official big brings in from another family is listed under that big's line, saying which family is their own.
  S.familyMembers = function (ctx, st) {
    sync();
    st = st || {};
    var fam = st.fam || (FAMS[0] ? FAMS[0][0] : 'No family'), c = famCounts(fam), d = isD(ctx);
    var boxes = linesOf(fam).map(function (r) {
      var ids = under(r).filter(function (x) { return !GONE[x]; }), by = {}; // only people still in the chapter, so the boxes add up to the line under the title
      ids.forEach(function (id) { (by[M(id).cls] = by[M(id).cls] || []).push(id); });
      var classes = Object.keys(by).sort(function (a, b) { return termN(b) - termN(a); });
      var rows = classes.map(function (cl) {
        return '<div class="ft-clsh">' + esc(cl) + ' PNM class</div>' + by[cl].sort(function (a, b) { return M(a).first.localeCompare(M(b).first); }).map(function (id) {
          var mm = M(id), bigs = bigsOf(id), other = famOf(id) !== fam;
          var offs = bigs.filter(function (b) { return b[1] === 'official'; });
          var meta = typeWord(mm) + ' · ' + (offs.length ? (offs.length > 1 ? 'Bigs: ' : 'Big: ') + offs.map(function (b) { return nm(b[0]); }).join(', ') : 'Starts the line') + (other ? ' · Also in the ' + famOf(id) + ' family' : '');
          return U.row({ lead: U.av(mm, d ? 32 : 40), title: esc(U.name(mm)) + ' <span class="ft-pron">' + (GONE[id] ? '' : esc(mm.pronouns)) + '</span>' + (id === D.me ? ' ' + U.lbl('accent', 'You') : ''), meta: esc(meta), link: true, go: 'profile:' + id });
        }).join('');
      }).join('');
      return U.box({ title: lineName(r), counter: ids.length, body: rows });
    }).join('');
    var body = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Everyone in the ' + esc(fam) + ' family</h1><div class="ph-sub">' + plural(c.n, 'member', 'members') + ' in ' + plural(c.lines, 'line', 'lines') + '</div></div></div>' +
      '<div class="ft-fm">' + boxes + '</div>';
    return { nav: 'roster', back: 'Family tree', body: body, toast: st.toast };
  };

  // Manage families: the list page pattern. Only with "Manage families".
  S.families = function (ctx, st) {
    sync();
    st = st || {};
    var act = !isP(ctx) ? U.btn('New family', { v: 'primary', size: 'lg', go: 'family-form' }) : U.btn('', { v: 'icon', icon: 'plus', aria: 'New family', size: 'lg', go: 'family-form' });
    var nf = famCounts('No family');
    var body = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Families</h1></div>' + act + '</div>' +
      U.box({ body: FAMS.map(function (f) { var c = famCounts(f[0]); return U.row({ title: esc(f[0]), meta: plural(c.lines, 'line', 'lines') + ' · ' + plural(c.n, 'member', 'members'), link: true, go: 'family-form' }); }).join('') +
        U.row({ title: 'No family', meta: plural(nf.lines, 'line', 'lines') + ' · ' + plural(nf.n, 'member', 'members') + '. Lines go here until they’re put in a family.', link: true, act: 'rsm:family-tree:view=family|fam=No family|sel=|mode=1' }) });
    return { nav: 'roster', back: 'Family tree', body: body, toast: st.toast };
  };

  // A family's form: name, the lines in it, and deleting it.
  S.familyForm = function (ctx, st) {
    sync();
    st = st || {};
    // st.fam: which family (the first, to start). With no families yet (test data: New chapter) it's the New family form.
    var fam = st.fam || (FAMS[0] ? FAMS[0][0] : ''), d = isD(ctx), c = famCounts(fam);
    var lines = linesOf(fam).map(function (r) { return U.chosen({ lead: U.av(M(r), 32), name: lineName(r), meta: plural(inChapter(r), 'member', 'members') + ' · starts ' + M(r).cls }); }).join('');
    var body = '<h1 class="t-page" style="margin-bottom:8px">' + (fam ? esc(fam) + ' family' : 'New family') + '</h1>' +
      U.field({ label: 'Name', inp: { value: fam, ph: fam ? '' : 'Family name' } }) +
      U.field({ label: 'Lines', hint: 'Search for the member each line starts with. A line moved here leaves its old family.', inp: { icon: 'search', ph: 'Search members who start a line' } }) +
      (lines ? '<div class="box" style="margin-top:8px">' + lines + '</div><p class="t-small muted" style="margin-top:8px">' + c.n + ' members in ' + c.lines + ' lines</p>' : '') +
      '';
    var del = fam ? '<div style="margin-top:' + (d ? 24 : 32) + 'px">' + U.btn('Delete family…', { v: 'danger-outline', size: d ? 'md' : 'lg', act: 'rs:family-form:overlay:delete' }) + '</div>' : '';
    var foot = d ? '<div class="btn-row" style="margin-top:24px">' + U.btn(fam ? 'Save changes' : 'Create family', { v: 'primary', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', go: 'families' }) + '</div>' : '';
    var overlay = st.overlay === 'delete' ? SCR.modal(ctx, { title: 'Delete the ' + esc(fam) + ' family?', body: '<p>Its ' + c.lines + ' lines move to No family. Nobody’s bigs or littles change.</p>', stack: !d,
      foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Delete family', { v: 'danger', act: 'toast:Deleted the ' + fam + ' family.' }) : U.btn('Delete family', { v: 'danger', size: 'lg', act: 'toast:Deleted the ' + fam + ' family.' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }) }) : '';
    return { nav: 'roster', back: 'Families', width: 'form', body: body + foot + del, actionBar: d ? null : U.btn(fam ? 'Save changes' : 'Create family', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'families' }), overlay: overlay, toast: st.toast };
  };

  // The facts row on a member's profile (DESIGN.md › Family tree › Where it lives).
  window.FAMTREE = {
    profileFact: function (ctx, mm) {
      sync();
      var id = mm.id, big = BIG[id], fam = famOf(id);
      if (!big && !kids(id).length) return ''; // not in the tree yet
      var first = famTitle(fam) + ' · ' + lineName(rootOf(id));
      var bigs = bigsOf(id);
      return U.fact('network', esc(first), bigs.length ? (bigs.length > 1 ? 'Bigs: ' : 'Big: ') + esc(bigs.map(function (b) { return nm(b[0]); }).join(', ')) : 'No big on record', { link: true }).replace('<a class="fact row-link" href="#"', '<a class="fact row-link" href="#" data-act="rsm:family-tree:view=member|sel=' + id + '|mode=|overlay=|hide="');
    },
    big: function (id) { sync(); return BIG[id]; }, kids: function (id) { sync(); return kids(id); },
    // Membership's Bigs and Littles columns (Kingsley, 2026-12-09):
    bigs: function (id) { sync(); return bigsOf(id); }, littles: function (id) { sync(); return littlesOf(id); },
    famOf: function (id) { sync(); return famOf(id); },
    base: function () { return BASE; } // Typical's tree, for the test data sets to build on
  };

  var NAMES = { 'family-tree': 'familyTree', families: 'families', 'family-form': 'familyForm', 'family-members': 'familyMembers' };
  for (var k in NAMES) S[k] = S[NAMES[k]];

  /* ---------- Moving around the diagram in the demo: drag to pan, the zoom buttons, Ctrl or ⌘ + scroll ----------
     Only inside the clickable demo (#device); the canvas pages pan themselves. The view is kept in window.FT_VIEW, so it stays
     put when the page redraws (choosing a person). Zoom runs from 25% to 200%, about the middle of the view. Esc leaves Expand. */
  if (window.FT_WIRED) return; window.FT_WIRED = true;
  var drag = null, dragged = 0; // when the last drag ended: the click that ends a drag on a card doesn't choose it
  var NOT_DRAG = '.ft-zoom, .ft-panel, .ft-show';
  function view(dia) { var v = window.FT_VIEW; if (!v || v.key !== dia.getAttribute('data-ftkey')) return null; return v; }
  function apply(dia) { var v = view(dia), cv = dia.querySelector('.ft-cv'); if (v && cv) { cv.style.transform = tf(v); dia.classList.toggle('ft-far', v.z < FAR); } }
  function scaleOf(dia) { var app = dia.closest('.app-ui.app'); return app ? app.getBoundingClientRect().width / app.offsetWidth : 1; }
  function zoomTo(dia, z) { var v = view(dia); if (!v) return; z = Math.max(0.25, Math.min(2, z)); v.px = v.px * z / v.z; v.py = v.py * z / v.z; v.z = z; apply(dia); }
  function inDemo(el) { return el && el.closest && el.closest('#device'); }
  document.addEventListener('pointerdown', function (e) {
    var dia = e.target.closest && e.target.closest('.ft-dia[data-ftkey]');
    if (!dia || !inDemo(dia) || e.target.closest(NOT_DRAG) || e.button !== 0) return;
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
    else if (k === 'fit') { var W = +dia.getAttribute('data-w'), H = +dia.getAttribute('data-h'), pw = dia.classList.contains('has-panel') ? 320 : 0; v.ax = W / 2; v.ay = H / 2; v.px = -pw / 2; v.py = 0; v.z = Math.max(0.25, Math.min(2, Math.min((dia.clientWidth - pw) / W, dia.clientHeight / H))); if (W * v.z > dia.clientWidth && dia.hasAttribute('data-mex')) v.ax = +dia.getAttribute('data-mex'); if (H * v.z > dia.clientHeight && dia.hasAttribute('data-mey')) { var hh = dia.clientHeight / v.z / 2; v.ay = Math.max(hh, Math.min(H - hh, +dia.getAttribute('data-mey'))); } apply(dia); }
    else if (k === 'me' && dia.hasAttribute('data-mex')) { v.ax = +dia.getAttribute('data-mex'); v.ay = +dia.getAttribute('data-mey'); v.px = dia.classList.contains('has-panel') ? -160 : 0; v.py = 0; v.z = 1; apply(dia); }
  }, true);
  document.addEventListener('wheel', function (e) {
    var dia = e.target.closest && e.target.closest('.ft-dia[data-ftkey]');
    if (!dia || !inDemo(dia) || e.target.closest('.ft-panel')) return;
    var v = view(dia); if (!v) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomTo(dia, v.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    else { v.px -= e.deltaX / scaleOf(dia); v.py -= e.deltaY / scaleOf(dia); apply(dia); } // two fingers on a trackpad pan
  }, { passive: false });
  // Esc leaves Expand (before the demo's own Esc, which closes overlays), unless a sheet or dialog is open over it.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var exp = document.querySelector('#device .ft-exp'); if (!exp) return;
    var app = exp.closest('.app-ui.app'); if (app && app.querySelector('.dialog, .sheet')) return;
    var exit = exp.querySelector('[data-act="rs:family-tree:expand:"]'); if (!exit) return;
    e.preventDefault(); e.stopImmediatePropagation(); exit.click();
  }, true);
})();
