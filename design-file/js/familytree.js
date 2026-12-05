/* The family tree (#74), as proposed in PR #161 (DESIGN.md › Layout › Family tree, Components › Family tree rows).
   A family holds several lines; a line is a big, their littles, those littles' littles, and so on (decided 2026-12-04).
   Every name, family, line, pledge class and count is placeholder data. In the demo, rs:<route>:<key>:<value> buttons
   change the screen's state (demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };

  // Families and the lines in them (placeholder).
  var FAMILIES = [['Phoenix', 3, 38], ['Redwood', 2, 41], ['Tidepool', 2, 29]];
  var NO_FAMILY = [2, 6];
  var PHOENIX_LINES = [['bc', 'Fall 2019', 14], ['ns', 'Spring 2020', 13], ['oh', 'Fall 2020', 11]];
  var lineOf = function (id) { return U.name(D.member(id)) + '’s line'; };

  // Guide lines sit on each ancestor's avatar centre: avatar left = 16 + 28n, so level k's centre is 32 + 28k.
  function guides(lvl, kids) {
    var out = lvl.map(function (t, k) { return t ? '<i class="ft-g ' + t + '" style="left:' + (32 + 28 * k) + 'px"></i>' : ''; }).join('');
    if (kids) out += '<i class="ft-g kids" style="left:' + (32 + 28 * lvl.length) + 'px"></i>';
    return out;
  }
  // r: { id, lvl, kids, rel, meta, cur, you, go }
  function treeRow(r) {
    var mm = D.member(r.id), tag = r.cur ? 'div' : 'a';
    var meta = (r.rel ? '<span class="ft-rel">' + esc(r.rel) + '</span> · ' : '') + esc(r.meta);
    return '<' + tag + ' class="row ft-row' + (r.cur ? ' cur' : ' row-link') + '"' + (r.cur ? ' aria-current="true"' : ' href="#" data-go="' + (r.go || 'family-tree') + '"') + ' style="padding-left:' + (16 + 28 * (r.lvl || []).length) + 'px">' +
      guides(r.lvl || [], r.kids) + U.av(mm, 32) + '<div class="row-main"><div class="row-title">' + esc(U.name(mm)) + ' <span class="ft-pron">' + esc(mm.pronouns) + '</span></div><div class="row-meta">' + meta + '</div></div>' +
      (r.you ? '<div style="flex:none;align-self:center">' + U.lbl('accent', 'You') + '</div>' : '') + (r.cur ? '' : I('chevron-right', 16, 'chev')) + '</' + tag + '>';
  }
  function picker(ctx, value, open, officer) {
    var btn = '<button type="button" class="btn ft-pick' + (isD(ctx) ? '' : ' lg') + '" aria-haspopup="listbox" aria-label="Family: ' + esc(value) + '" data-act="rs:family-tree:overlay:picker"><span class="k">Family:</span><span class="v">' + esc(value) + '</span>' + I('chevron-down', 16) + '</button>';
    if (!open || !isD(ctx)) return btn;
    return '<span class="menu-anchor">' + btn + '<div class="popover menu open-in ft-menu" role="listbox" aria-label="Choose a family">' + pickerItems(value, officer) + '</div></span>';
  }
  function pickerItems(value, officer) {
    var item = function (name, n, go) { return '<a href="#" class="menu-item" role="option" aria-selected="' + (name === value) + '" data-act="' + go + '"><span class="ft-ck">' + (name === value ? I('check', 16) : '') + '</span><span style="flex:1">' + esc(name) + '</span>' + U.counter(n) + '</a>'; };
    return item('All families', 114, 'rs:family-tree:view:all') + FAMILIES.map(function (f) { return item(f[0], f[2], 'rs:family-tree:view:family'); }).join('') + item('No family', NO_FAMILY[1], 'rs:family-tree:view:start') +
      (officer ? '<div class="menu-div"></div><a href="#" class="menu-item" data-go="families">' + I('settings', 16) + '<span>Manage families</span></a>' : '');
  }
  function crumbs(ctx, items, cur) {
    var sep = '<span class="ft-sep" aria-hidden="true">/</span>';
    var shown = items;
    if (!isD(ctx) && items.length > 2) shown = [items[0], '…'].concat(items.slice(-2));
    var hidden = items.length - 3;
    return '<nav class="ft-path" aria-label="Where you are in the tree">' + shown.map(function (x) {
      return x === '…' ? '<button type="button" class="ft-more" aria-label="Show ' + hidden + ' more">' + I('ellipsis', 16) + '</button>' : '<a href="#" data-act="rs:family-tree:view:' + (x === 'Phoenix' ? 'family' : x === 'No family' ? 'start' : 'member') + '">' + esc(x) + '</a>';
    }).join(sep) + (items.length ? sep : '') + '<span class="cur" aria-current="page">' + esc(cur) + '</span></nav>';
  }
  function head(ctx, officer) {
    var act = officer ? (isD(ctx) ? U.btn('Manage families', { icon: 'settings', size: 'md', go: 'families' }) : U.btn('', { v: 'icon', icon: 'settings', aria: 'Manage families', size: 'lg', go: 'families' })) : '';
    return '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Family tree</h1></div>' + act + '</div>';
  }
  function toolbar(ctx, value, st, officer) {
    return '<div class="ft-tool">' + picker(ctx, value, st.overlay === 'picker', officer) + U.input({ icon: 'search', ph: 'Find a member', style: isD(ctx) ? 'max-width:320px' : '' }) + '</div>';
  }
  function familyBox(ctx, view) {
    if (view === 'start') return U.box({ title: 'No family', body: U.fact('network', 'Chloe Wright’s line', '2 members · started Spring 2021') + '<div class="row-empty">Put this line in a family with Edit big and family, or in Manage families.</div>' });
    return U.box({ title: 'Phoenix family', body:
      U.fact('network', 'Ben Carter’s line', '14 members · started Fall 2019 · 4 generations') +
      U.fact('users', '3 lines · 38 members', '29 alumni, 7 actives, 2 pledges') +
      U.fact('list', 'All lines in the Phoenix family', null, { link: true, act: 'rs:family-tree:view:family' }) +
      U.fact('list', 'Everyone in the Phoenix family', null, { link: true }) });
  }

  // st.view: member | family | all | start. st.member: the member's view (no officer controls).
  // st.overlay: picker | edit | loop | edit-start. st.loading, st.empty, st.error.
  S.familyTree = function (ctx, st) {
    st = st || {};
    var view = st.view || 'member', officer = !st.member, d = isD(ctx);
    var value = view === 'all' ? 'All families' : view === 'start' ? 'No family' : 'Phoenix';
    var body = head(ctx, officer), side = '', main = '', overlay = '';

    if (st.empty) {
      main = toolbar(ctx, 'All families', st, officer) + '<div style="margin-top:16px">' + U.box({ body: U.empty({ icon: 'network', title: 'No family tree yet', text: officer ? 'Find a member above, then add their big. Bigs can also be added from a member’s profile.' : 'Officers haven’t added any bigs yet.' }) }) + '</div>';
      return { nav: 'roster', back: d ? null : 'Roster', body: body + main };
    }
    if (st.loading) {
      main = toolbar(ctx, value, st, officer) + '<div class="ft-path"><span class="skel" style="width:220px;height:12px;display:inline-block"></span></div>' +
        U.box({ title: 'Big and littles', body: [0, 1, 2].map(function () { return '<div class="row ft-row"><span class="av s32 skel-av"></span><div class="row-main"><span class="skel" style="width:60%;display:block"></span><span class="skel" style="width:35%;display:block;margin-top:8px"></span></div></div>'; }).join('') });
      return { nav: 'roster', back: d ? null : 'Roster', body: body + (d ? '<div class="detail"><div>' + main + '</div><div></div></div>' : main) };
    }
    if (st.error) {
      main = toolbar(ctx, value, st, officer) + '<div style="margin-top:16px">' + U.box({ title: 'Big and littles', body: '<div class="row">' + U.flash('danger', 'Couldn’t load the family tree.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) + '</div>' }) + '</div>';
      return { nav: 'roster', back: d ? null : 'Roster', body: body + main };
    }

    if (view === 'all') {
      main = toolbar(ctx, value, st, officer) + crumbs(ctx, [], 'All families') +
        U.box({ title: 'Families', counter: 4, body: FAMILIES.map(function (f) { return U.row({ lead: U.av(null, 40, { icon: 'network' }), title: esc(f[0]) + ' family', meta: f[1] + ' lines · ' + f[2] + ' members', link: true, act: 'rs:family-tree:view:family' }); }).join('') +
          U.row({ lead: U.av(null, 40, { icon: 'network' }), title: 'No family', meta: NO_FAMILY[0] + ' lines · ' + NO_FAMILY[1] + ' members', link: true, act: 'rs:family-tree:view:start' }) });
    } else if (view === 'family') {
      main = toolbar(ctx, value, st, officer) + crumbs(ctx, [], 'Phoenix') +
        U.box({ title: 'Lines in the Phoenix family', counter: 3, body: PHOENIX_LINES.map(function (l) { return U.row({ lead: U.av(l[0], 40), title: esc(lineOf(l[0])), meta: 'Starts with ' + esc(U.name(D.member(l[0]))) + ', ' + l[1] + ' · ' + l[2] + ' members', link: true, act: 'rs:family-tree:view:member' }); }).join('') }) +
        '<p class="t-small muted" style="margin-top:8px">A line is a big, their littles, those littles’ littles, and so on.</p>';
    } else if (view === 'start') {
      main = toolbar(ctx, value, st, officer) + crumbs(ctx, ['No family'], 'Chloe Wright') +
        U.box({ title: 'Big and littles', aside: 'Chloe Wright’s line', body: U.emptyRow('No big on record.') +
          treeRow({ id: 'cw', kids: true, meta: 'Spring 2021 · 1 little', cur: true }) +
          treeRow({ id: 'do', lvl: ['elbow'], rel: 'Little', meta: 'Fall 2021' }) });
    } else {
      main = toolbar(ctx, value, st, officer) + crumbs(ctx, ['Phoenix', 'Ben Carter', 'Diego Flores', 'Priya Raman'], 'Alex Kim') +
        U.box({ title: 'Big and littles', aside: 'Ben Carter’s line', body:
          treeRow({ id: 'pr', kids: true, rel: 'Big', meta: 'Spring 2024 · 3 littles' }) +
          treeRow({ id: 'ak', lvl: ['tee'], kids: true, meta: 'Fall 2025 · 2 littles', cur: true, you: true }) +
          treeRow({ id: 'lp', lvl: ['pipe', 'tee'], rel: 'Little', meta: 'Spring 2027' }) +
          treeRow({ id: 'zm', lvl: ['pipe', 'elbow'], rel: 'Little', meta: 'Spring 2027' }) +
          treeRow({ id: 'gl', lvl: ['tee'], rel: 'Same big', meta: 'Fall 2025' }) +
          treeRow({ id: 'am', lvl: ['elbow'], rel: 'Same big', meta: 'Fall 2025 · 1 little' }) });
    }

    var isTree = view === 'member' || view === 'start';
    var who = view === 'start' ? D.member('cw') : D.member('ak');
    var editLabel = view === 'start' ? 'Edit big and family' : 'Edit big';
    var editOv = view === 'start' ? 'edit-start' : 'edit';
    if (isTree) {
      if (d) {
        side = U.box({ head: '<div style="display:flex;gap:12px;align-items:center">' + U.av(who, 32) + '<div><div class="row-title">' + esc(U.name(who)) + ' <span class="ft-pron">' + esc(who.pronouns) + '</span></div><div class="row-meta">' + esc(who.type === 'Alum' ? 'Alumni' : who.type) + ' · ' + esc(who.cls) + '</div></div></div>', body:
          (view === 'start' ? U.fact('user', 'Big', 'No big on record') + U.fact('users', '1 little', 'Daniel Ortiz') : U.fact('user', 'Big', 'Priya Raman') + U.fact('users', '2 littles', 'Liam Patel, Zoe Martinez')) }) +
          '<div class="ft-side-btns">' + U.btn('View profile', { v: 'invisible', icon: 'user', go: 'profile:' + who.id }) + (officer ? U.btn(editLabel, { v: 'invisible', icon: 'pencil', act: 'rs:family-tree:overlay:' + editOv }) : '') + '</div>' +
          '<div style="margin-top:24px">' + familyBox(ctx, view) + '</div>';
      } else {
        main += '<div class="ft-btns">' + U.btn('View profile', { icon: 'user', size: 'lg', go: 'profile:' + who.id }) + (officer ? U.btn(editLabel, { icon: 'pencil', size: 'lg', act: 'rs:family-tree:overlay:' + editOv }) : '') + '</div>' +
          '<div style="margin-top:16px">' + familyBox(ctx, view) + '</div>';
      }
    }

    // Overlays
    if (st.overlay === 'picker' && !d) {
      overlay = SCR.sheet(ctx, { title: 'Choose a family', body: '<div class="ft-sheet-list">' + pickerItems(value, officer) + '</div>' });
    } else if (st.overlay === 'edit' || st.overlay === 'loop') {
      var loop = st.overlay === 'loop', big = loop ? D.member('lp') : D.member('pr');
      var bigInp = '<div class="inp' + (loop ? ' error' : '') + '">' + U.av(big, 24) + '<span class="v"><span class="vt">' + esc(U.name(big)) + '</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear big', size: 'md', cls: 'clear' }) + '</div>';
      var ebody = U.field({ label: 'Big', input: bigInp, err: loop ? 'Liam Patel can’t be Alex’s big, because Liam is already below Alex in the tree.' : null }) +
        '<div class="field"><div class="f-label"><span>Family</span></div><div class="ft-ro">Phoenix family, with Ben Carter’s line</div><div class="f-hint">A member’s family comes from their line. Clear the big to start a new line.</div></div>';
      overlay = SCR.modal(ctx, { title: 'Alex Kim’s big', body: ebody, foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save', { v: 'primary', act: 'toast:Saved.' }) : U.btn('Save', { v: 'primary', size: 'lg', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'lg', act: 'close-overlay' }) });
    } else if (st.overlay === 'edit-start') {
      var sbody = U.field({ label: 'Big', inp: { icon: 'search', ph: 'Search members' }, hint: 'Chloe has no big on record, so her line starts with her.' }) +
        U.field({ label: 'Family', inp: { select: true, value: 'No family' }, hint: 'Chloe and everyone below her move with the line.' });
      overlay = SCR.modal(ctx, { title: 'Chloe Wright’s big and family', body: sbody, foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save', { v: 'primary', act: 'toast:Saved.' }) : U.btn('Save', { v: 'primary', size: 'lg', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'lg', act: 'close-overlay' }) });
    }

    body += d && isTree ? '<div class="detail"><div>' + main + '</div><div>' + side + '</div></div>' : (d ? '<div style="max-width:720px">' + main + '</div>' : main);
    return { nav: 'roster', back: d ? null : 'Roster', body: body, overlay: overlay, toast: st.toast };
  };

  // Manage families: the list page pattern.
  S.families = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    var act = d ? U.btn('New family', { v: 'primary', size: 'lg', go: 'family-form' }) : U.btn('', { v: 'icon', icon: 'plus', aria: 'New family', size: 'lg', go: 'family-form' });
    var body = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Families</h1></div>' + act + '</div>' +
      U.box({ body: FAMILIES.map(function (f) { return U.row({ title: esc(f[0]), meta: f[1] + ' lines · ' + f[2] + ' members', link: true, go: 'family-form' }); }).join('') +
        U.row({ title: 'No family', meta: NO_FAMILY[0] + ' lines · ' + NO_FAMILY[1] + ' members. Lines go here until they’re put in a family.', link: true, act: 'jump:family-tree' }) });
    return { nav: 'roster', back: d ? null : 'Family tree', width: d ? 'form' : '', body: body, toast: st.toast };
  };

  // A family's form: name, the lines in it, and deleting it.
  S.familyForm = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    var lines = PHOENIX_LINES.map(function (l) { return U.chosen({ lead: U.av(l[0], 32), name: lineOf(l[0]), meta: l[2] + ' members · starts ' + l[1] }); }).join('');
    var body = '<h1 class="t-page" style="margin-bottom:8px">Phoenix family</h1>' +
      U.field({ label: 'Name', inp: { value: 'Phoenix' } }) +
      U.field({ label: 'Lines', hint: 'Search for the member each line starts with. A line moved here leaves its old family.', inp: { icon: 'search', ph: 'Search members who start a line' } }) +
      '<div class="box" style="margin-top:8px">' + lines + '</div><p class="t-small muted" style="margin-top:8px">38 members in 3 lines</p>' +
      '<div style="margin-top:32px">' + U.btn('Delete family…', { v: 'danger-outline', size: d ? 'md' : 'lg', act: 'rs:family-form:overlay:delete' }) + '</div>';
    var foot = d ? '<div class="btn-row" style="margin-top:24px">' + U.btn('Save changes', { v: 'primary', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', go: 'families' }) + '</div>' : '';
    var overlay = st.overlay === 'delete' ? SCR.modal(ctx, { title: 'Delete the Phoenix family?', body: '<p>Its 3 lines move to No family. Nobody’s big or littles change.</p>', stack: !d,
      foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Delete family', { v: 'danger', act: 'toast:Deleted the Phoenix family.' }) : U.btn('Delete family', { v: 'danger', size: 'lg', act: 'toast:Deleted the Phoenix family.' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }) }) : '';
    return { nav: 'roster', back: d ? null : 'Families', width: 'form', body: body + foot, actionBar: d ? null : U.btn('Save changes', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'families' }), overlay: overlay, toast: st.toast };
  };

  // The facts row on a member's profile (DESIGN.md › Family tree › Where it lives).
  window.FAMTREE = {
    profileFact: function (ctx, mm) {
      var start = mm.id === 'cw';
      return U.fact('network', start ? 'No family · ' + esc(U.name(mm)) + '’s line' : 'Phoenix family · Ben Carter’s line', start ? 'No big on record' : 'Big: Priya Raman', { link: true }).replace('<a class="fact row-link" href="#"', '<a class="fact row-link" href="#" data-go="family-tree"');
    }
  };

  var NAMES = { 'family-tree': 'familyTree', families: 'families', 'family-form': 'familyForm' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
