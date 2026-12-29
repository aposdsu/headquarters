/* Groups, positions and permissions (DESIGN.md › Layout › Groups, positions and permissions): groups and positions,
   roles and grants, admins, overrides, where permissions come from, next term's holders and position accounts,
   hand-overs. Every name, address, date and amount is placeholder data.
   In the demo, buttons marked rs:<route>:<key>:<value> change that screen's state (demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  // Lucide icons this file needs that icons.js doesn't carry (ISC licence, copied from lucide icons/*.svg).
  window.ICONS['id-card'] = '<path d="M16 10h2" /><path d="M16 14h2" /><path d="M6.17 15a3 3 0 0 1 5.66 0" /><circle cx="9" cy="11" r="2" /><rect x="2" y="5" width="20" height="14" rx="2" />';
  window.ICONS['user-check'] = '<path d="m16 11 2 2 4-4" /><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />';
  window.ICONS['circle'] = '<circle cx="12" cy="12" r="10" />';

  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var M = function (id) { return D.member(id); };
  var nm = function (id) { return U.name(M(id)); };
  var rs = function (route, key, val) { return 'rs:' + route + ':' + key + ':' + val; };
  function head(ctx, title, sub, action) {
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
  }
  // A list page's primary action: green in the header on tablet and desktop; an icon button (icon given) or a full-width default button under the title on phones.
  function listAction(ctx, text, o) {
    o = o || {};
    if (ctx.size !== 'phone') return { head: U.btn(text, { v: 'primary', size: 'lg', act: o.act, go: o.go }), under: '' };
    if (o.icon) return { head: U.btn('', { v: 'icon', icon: o.icon, aria: text, size: 'lg', act: o.act, go: o.go }), under: '' };
    return { head: '', under: U.btn(text, { full: true, size: 'lg', act: o.act, go: o.go, attrs: { style: 'margin:-4px 0 16px' } }) };
  }
  // Modal footers: desktop and tablet Cancel then the action; phone stacked, action first.
  function foot(ctx, main) {
    var cancel = function (sz) { return U.btn('Cancel', { size: sz, act: 'close-overlay' }); };
    return isD(ctx) ? cancel() + main('md') : main('lg') + cancel('lg');
  }
  function confirm(ctx, title, text, affected, button) {
    var body = '<p>' + text + '</p>' + (affected ? '<div style="margin-top:16px">' + affected + '</div>' : '');
    return SCR.modal(ctx, { title: title, body: body, foot: foot(ctx, button), stack: true });
  }
  function linkRow(text, icon, act) { return '<a href="#" class="row row-link pm-add"' + (act ? ' data-act="' + act + '"' : '') + '>' + I(icon || 'plus', 16) + '<div class="row-main"><div class="row-title">' + esc(text) + '</div></div></a>'; }
  function lastAdminFlash(who) { return U.flash('danger', 'HQ can’t do this. ' + (who || 'Diego Flores') + ' is the only person who can change permissions.', 'Make someone else an admin first.'); }
  function pickerField(label, ph, o) {
    o = o || {};
    return U.field({ label: label, hint: o.hint, input: (o.chosen ? '<div class="inp pm-pick-one">' + o.chosen + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear', size: 'md', cls: 'clear', act: o.clearAct }) + '</div>' : U.input({ icon: 'search', ph: ph, state: o.err ? 'error' : '' })) + (o.after || ''), err: o.err });
  }
  function chose(lead, name) { return '<span class="pm-chose">' + lead + '<span>' + esc(name) + '</span></span>'; }

  /* ---------------- Data (placeholder) ---------------- */
  var TERM = 'Spring 2027', NEXT = 'Fall 2027';
  var GROUPS = [
    { id: 'exec', name: 'Executive Board', exec: true, pos: [['President', ['df']], ['VP Service', ['pr']], ['VP Fellowship', ['hp']], ['VP Leadership', ['am']], ['Secretary', ['ak']], ['Treasurer', ['mc', 'en'], true], ['Parliamentarian', ['mb']], ['Historian', ['jl']]] },
    { id: 'fellowship', name: 'Fellowship Committee', led: 'VP Fellowship', pos: [['Fellowship Chair', ['sg']], ['Social Lead', ['nw', 'gl']]] },
    { id: 'membership', name: 'Membership Committee', led: 'VP Leadership', pos: [['Potential New Member Educator', ['en']], ['Recruitment Chair', ['gl']]] },
    { id: 'leadership', name: 'Leadership Committee', led: 'VP Leadership', pos: [['Leadership Chair', ['am']], ['Workshop Lead', ['hp']], ['Mentorship Lead', []], ['Retreat Lead', ['mb']]] },
    { id: 'finance', name: 'Finance Committee', pos: [['Fundraising Chair', ['jl']], ['Store Manager', ['nw']], ['Sponsorship Lead', []], ['Budget Lead', ['ak']]] },
    { id: 'service', name: 'Service Committee', led: 'VP Service', pos: [['Service Chair', ['sg']], ['Project Lead', ['nw', 'gl']], ['Publicity', []], ['Campus Liaison', ['ak']]] }
  ];
  window.PM_GROUPS = GROUPS; // Search (screens.js) finds groups and positions by name
  // Assign positions on desktop (Kingsley, 2026-12-09): a position's grip drags it to another group's box, which moves it there.
  var pmDrag = null;
  function pmClear() { Array.prototype.forEach.call(document.querySelectorAll('#device .pm-asg-row.cm-dragged, #device .box.cm-drop'), function (n) { n.classList.remove('cm-dragged', 'cm-drop'); }); }
  document.addEventListener('dragstart', function (e) { var h = e.target.closest && e.target.closest('[data-pmdrag]'); if (!h) return; pmDrag = h.getAttribute('data-pmdrag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', pmDrag.split(':').slice(1).join(':')); } catch (x) { /* older browsers */ } var r = h.closest('.pm-asg-row'); if (r) setTimeout(function () { r.classList.add('cm-dragged'); }, 0); });
  document.addEventListener('dragend', function () { pmDrag = null; pmClear(); });
  document.addEventListener('dragover', function (e) {
    if (!pmDrag) return; var t = e.target.closest && e.target.closest('[data-pmdrop]'), ok = t && t.getAttribute('data-pmdrop') !== pmDrag.split(':')[0];
    Array.prototype.forEach.call(document.querySelectorAll('#device .box.cm-drop'), function (n) { if (!t || n.parentNode !== t) n.classList.remove('cm-drop'); });
    if (!ok) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; var b = t.querySelector('.box'); if (b) b.classList.add('cm-drop');
  });
  document.addEventListener('drop', function (e) {
    var t = pmDrag && e.target.closest && e.target.closest('[data-pmdrop]'); if (!t) return;
    var to = t.getAttribute('data-pmdrop'); if (to === pmDrag.split(':')[0]) return; e.preventDefault();
    var from = GROUPS.filter(function (g) { return g.id === pmDrag.split(':')[0]; })[0], dest = GROUPS.filter(function (g) { return g.id === to; })[0];
    // Into or out of the executive board asks first (Moving a position); otherwise it moves at once, with Undo.
    var act = from && dest && !!from.exec !== !!dest.exec ? 'rsm:groups-assign:overlay=move|mvp=' + pmDrag + '|mvto=' + to : 'rsm:groups-assign:moved=' + pmDrag + '>' + to;
    pmDrag = null; pmClear();
    var root = t.closest('.app-ui'), b = document.createElement('button'); b.type = 'button'; b.hidden = true; b.setAttribute('data-act', act);
    if (root) { root.appendChild(b); b.click(); if (b.parentNode) b.parentNode.removeChild(b); }
  });
  // A group just made with New group (st.added on the Groups page).
  var NEW_GROUP = { id: 'alumni', name: 'Alumni Relations Committee', pos: [] };
  function holders(g) { var s = {}; g.pos.forEach(function (p) { p[1].forEach(function (x) { s[x] = 1; }); }); return Object.keys(s).length; }
  var PERMS = [
    ['Members', ['Invite and import members', 'Manage members', 'Edit member details', 'Change a member’s status', 'Remove members', 'Delete an account', 'Force a password reset', 'Download CSVs', 'Edit the family tree', 'Manage families']],
    ['Events', ['Edit all calendars', 'Suggest events (needs approval)', 'Close events', 'Share calendars', 'Manage calendars']], // 2026-12-09: Suggest events (they need approval)
    ['Requirements and tasks', ['Set requirements', 'Add credit by hand', 'Create tasks', 'Approve form answers']], // 2026-12-09: tasks are set on Manage requirements
    ['Money', ['Manage dues and fees', 'Manage the ledger', 'Manage the store']], // 2026-12-17: the store is its own permission
    ['Telling people things', ['Post announcements', 'Publish blog posts', 'Email a group', 'Manage shared files', 'Manage chapter chats']], // 2026-12-08: Post announcements (was Send); Publish blog posts (built in milestone 4)
    ['Chapter', ['View reports', 'Manage groups and positions', 'Change permissions', 'See the audit log', 'Change chapter settings', 'Change term dates', 'Change the menu']]
  ];
  // A short line under a permission whose name alone doesn't say enough (the role form).
  var PERM_HINTS = { 'Edit all calendars': 'Every calendar’s events, and who edits each one, without being listed as an editor. Also approves or declines suggested events.', 'Suggest events (needs approval)': 'Their events wait in the Closing queue until an editor of the calendar approves them.', 'Download CSVs': 'Every Download CSV in HQ, on top of the page’s own permission.', 'Manage the store': 'The store’s items and orders. It doesn’t show anyone’s dues.' };
  var ROLES = [
    { id: 'executive', name: 'Executive board', n: 14, grants: 1, perms: ['View reports', 'Edit all calendars', 'Close events', 'Set requirements', 'Add credit by hand', 'Create tasks', 'Approve form answers', 'Delete an account', 'Download CSVs', 'Post announcements', 'Publish blog posts', 'Email a group', 'Manage shared files', 'Remove members', 'Edit member details', 'Change a member’s status', 'Force a password reset'] },
    { id: 'organiser', name: 'Event organiser', n: 2, grants: 3, perms: ['Edit all calendars', 'Close events'] },
    { id: 'money', name: 'Treasurer money', n: 3, grants: 1, perms: ['Manage dues and fees', 'Manage the ledger', 'Manage the store'] },
    { id: 'chair', name: 'Chair', n: 2, grants: 2, perms: ['Create tasks', 'Post announcements'] } // the starter role the admin grants to each chair position (2026-12-09); no calendar: a calendar's editors add a chair position when it should edit events (2026-12-17)
  ];
  // [role, kind, to, term, (unused), lead]
  var GRANTS = [
    ['Executive board', 'Group', 'Executive Board', TERM, null, 'users'],
    ['Event organiser', 'Group', 'Executive Board', TERM, null, 'users'],
    ['Event organiser', 'Position', 'Service Chair', TERM, null, 'briefcase'],
    ['Event organiser', 'Given to', 'Alex Kim', TERM, null, 'ak'],
    ['Treasurer money', 'Position', 'Treasurer', TERM, null, 'briefcase'],
    ['Chair', 'Position', 'Service Chair', TERM, null, 'briefcase'],
    ['Chair', 'Position', 'Fellowship Chair', TERM, null, 'briefcase']
  ];
  var GRANTS0 = GRANTS;
  // The grant made in "Giving someone a permission" (st.added on the Grants tab).
  var NEW_GRANT = ['Event organiser', 'Position', 'Fellowship Chair', TERM, null, 'briefcase'];
  function grantTo(g) { return g[1] === 'Given to' ? 'Given to ' + g[2] : g[1] + ': ' + g[2]; }
  function grantLead(g, size) { return g[5].length === 2 ? U.av(g[5], size) : U.av(null, size, { icon: g[5] }); }

  /* ================= Groups and positions ================= */
  // The tree (Kingsley, 2026-12-29): the executive board, the groups each of its positions leads, and their positions; then the groups
  // nobody leads. Nothing collapses. Nested lists of links, with guide lines between a row and what it's under.
  function andList(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function holderNames(p, many) { // over three: the first three, then how many more; the position's page lists everyone
    return many ? 'Ethan Nguyen, Grace Liu, Hannah Park and 27 more' : p[1].length > 3 ? p[1].slice(0, 3).map(nm).join(', ') + ' and ' + (p[1].length - 3) + ' more' : p[1].length ? andList(p[1].map(nm)) : 'No one this term';
  }
  function treeRow(level, o) {
    var line = level ? '<span class="gt-ln" style="left:' + (24 * level) + 'px"></span>' : '';
    if (o.empty) return line + '<div class="gt-row none" style="padding-left:' + (40 + 24 * level) + 'px">' + esc(o.empty) + '</div>';
    return line + '<a href="#" class="gt-row row-link" style="--gt-in:' + (16 + 24 * level) + 'px" data-act="' + o.act + '"><span class="gt-main"><span class="gt-nm' + (o.group ? ' g' : '') + '">' + I(o.group ? 'users' : 'briefcase', 16) + '<span>' + esc(o.name) + '</span></span>' +
      (o.sub ? '<span class="gt-sub">' + esc(o.sub) + '</span>' : '') + '</span>' + I('chevron-right', 16, 'chev') + '</a>';
  }
  function treeList(items, label) { return '<ul class="gt"' + (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + items.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'; }
  function treePositions(g, level, st) {
    if (!g.pos.length) return [treeRow(level, { empty: 'No positions yet.' })];
    return g.pos.map(function (p) {
      var many = st.many && p[0] === 'Project Lead'; // st.many: a position with 30 holders
      var led = g.exec ? GROUPS.filter(function (x) { return !st.noLeaders && x.led === p[0]; }) : [];
      return treeRow(level, { name: many ? 'Member' : p[0], sub: holderNames(p, many), act: rs('position', 'id', p[0]) }) + (led.length ? treeList(led.map(function (x) { return treeGroup(x, level + 1, st); }), 'Groups ' + p[0] + ' leads') : '');
    });
  }
  function treeGroup(g, level, st) {
    return treeRow(level, { group: true, name: g.name, sub: g.led && level ? 'Led by ' + g.led : '', act: rs('group', 'id', g.id) }) + treeList(treePositions(g, level + 1, st), 'Positions in ' + g.name);
  }
  function groupTree(st) {
    var all = GROUPS.concat(st.added ? [NEW_GROUP] : []), exec = GROUPS.filter(function (g) { return g.exec; })[0];
    if (st.noExec) return U.box({ title: 'Groups', counter: all.length, body: treeList(all.map(function (g) { return treeGroup(g, 0, { noLeaders: true }); })) });
    var rest = all.filter(function (g) { return !g.exec && (st.noLeaders || !g.led); });
    var headLink = '<a href="#" class="gt-head" data-act="' + rs('group', 'id', exec.id) + '"><h2 class="t-section">' + esc(exec.name) + '</h2>' + U.lbl('', 'Executive board') + I('chevron-right', 16, 'chev') + '</a>';
    return U.box({ head: headLink, cls: 'gt-exec', body: treeList(treePositions(exec, 0, st)) }) + (rest.length ? '<div style="margin-top:24px">' +
      U.box({ title: 'Groups nobody leads', counter: rest.length, body: (st.noLeaders ? '<p class="t-small muted gt-note">To show who leads a group, open it, choose Edit group, then Led by.</p>' : '') + treeList(rest.map(function (g) { return treeGroup(g, 0, st); })) }) + '</div>' : '');
  }
  // st.empty, st.noExec, st.noLeaders (no group has a leader yet), st.many (30 holders), st.loading, st.failed, st.added (a new group at the end), st.overlay: group-form
  S.pmGroups = function (ctx, st) {
    st = st || {};
    var a = listAction(ctx, 'New group', { icon: 'plus', act: rs('groups', 'overlay', 'group-form') });
    // Assign positions (decided 2026-12-06): a default button in the header (phones: full width under it, as the header has no room).
    var assign = U.btn('Assign positions', { icon: 'users', size: 'lg', go: 'groups-assign' });
    // No groups yet: only the empty state's own New group, since there's no position to fill and no holder to show.
    var body = st.empty ? head(ctx, 'Groups and positions') : head(ctx, 'Groups and positions', null, isD(ctx) ? '<div class="btn-row">' + assign + a.head + '</div>' : a.head) + a.under +
      (isD(ctx) ? '' : U.btn('Assign positions', { icon: 'users', size: 'lg', full: true, go: 'groups-assign', attrs: { style: 'margin:-4px 0 16px' } })) +
      '<p class="t-small muted pm-term"><b class="strong">' + TERM + '</b> · holders shown for this term</p>';
    // While any position has nobody this term, admins see the empty-positions flash, with "Fill them".
    // ...as a banner under the page header, with no x (an admin warning stays until the positions are filled).
    var banner = !st.failed && !st.loading && !st.empty && !st.allFilled ? emptyFlash() : '';
    if (st.failed) return { nav: 'groups', body: body + U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) };
    if (st.noExec) body += U.flash('attention', 'No group is marked as the executive board, so nobody is an officer yet. <a href="#" data-act="' + rs('group', 'overlay', 'group-form') + '">Choose a group</a>') + '<div style="height:16px"></div>';
    if (st.loading) body += U.box({ head: '<span></span>', body: [0, 1, 2, 2, 0].map(function (l) { return '<div class="gt-row none" style="padding-left:' + (16 + 24 * l) + 'px"><span class="skel" style="width:160px;height:12px"></span></div>'; }).join('') });
    else if (st.empty) body += U.box({ body: U.empty({ icon: 'network', title: 'No groups yet', text: 'Make a group for each part of the chapter, such as the Executive Board or a committee.', btn: U.btn('New group', { size: bsz(ctx), act: rs('groups', 'overlay', 'group-form') }) }) });
    else body += groupTree(st);
    var overlay = st.overlay === 'group-form' ? groupForm(ctx, { led: 'Nobody', board: st.board }) : '';
    return { nav: 'groups', body: body, overlay: overlay, toast: st.toast, banner: banner };
  };
  function groupForm(ctx, o) {
    var body = '<div class="form">' + U.field({ label: 'Name', inp: { value: o.name || '', ph: 'Such as Service Committee', state: o.name ? '' : 'focus' } }) +
      '<div class="field">' + U.check(!!o.exec, 'This is the executive board', 'Holders of its positions this term are officers. Only one group can be the executive board.', o.execAct) + '</div>' +
      // Led by: a position on the executive board. Not on the board's own form. o.board: 'none' (no executive board yet) or 'empty' (it has no positions).
      (o.exec ? '' : U.field({ label: 'Led by', hint: o.board === 'none' ? 'Mark a group as the executive board first. Then one of its positions can lead this group.' : o.board === 'empty' ? 'Executive Board has no positions yet. Add one on its page, then it can lead this group.' : 'Whoever holds this position counts as part of the group, and gets what the group gets.',
        inp: { value: o.led || 'Nobody', select: true, state: o.board ? 'disabled' : o.ledErr ? 'error' : '' }, err: o.ledErr ? 'That position isn’t on the executive board anymore. Choose another one.' : null })) + '</div>';
    return SCR.modal(ctx, { title: o.name ? 'Edit group' : 'New group', body: body, foot: foot(ctx, function (sz) { return U.btn(o.name ? 'Save changes' : 'Create group', { v: 'primary', size: sz, act: o.saveAct || 'toast:Saved.' }); }), stack: true });
  }

  // A group's page. st.id, st.overlay: edit | exec | delete | new-position, st.execOn (form ticked)
  S.pmGroup = function (ctx, st) {
    st = st || {};
    var g = GROUPS.filter(function (x) { return x.id === (st.id || 'exec'); })[0] || GROUPS[0], d = isD(ctx);
    var rows = g.pos.map(function (p) {
      return U.row({ title: esc(p[0]), meta: esc(p[1].length ? p[1].map(nm).join(', ') : 'No one this term'), right: p[2] ? U.lbl('', 'Next term') : '', link: true, act: rs('position', 'id', p[0]) });
    }).join('');
    var posBox = U.box({ title: 'Positions', counter: g.pos.length, body: rows || U.emptyRow('No positions yet.') });
    var facts = U.box({ body: U.fact('users', holders(g) + ' holders in ' + TERM) + U.fact('user', 'Created by <b class="strong">Diego Flores</b>, Dec 10') });
    // Only while Messages is switched on: the group's own chat (DESIGN.md › Layout › Messages › The chapter's chats).
    if (ctx.msgs) posBox += '<div style="margin-top:16px">' + U.box({ title: 'Chat', body: st.chat === 'none' ? '<div class="row"><div class="row-main"><div class="row-meta">Make a chat for whoever is in this group. It keeps up as people join and leave.</div></div>' + U.btn('Make a chat', { size: d ? 'sm' : 'lg', act: 'toast:Chat created. Its people see it now.' }) + '</div>' : U.row({ title: esc(g.name), meta: holders(g) + ' people · Everyone can write', link: true, act: 'msg:perms' }) }) + '</div>';
    var p = ctx.size === 'phone';
    // Phones have no facts box: the holders and who made it go in a second line under the title (the Positions counter says how many).
    var lead = g.led ? GROUPS[0].pos.filter(function (x) { return x[0] === g.led; })[0] : null; // who leads it
    var sub = (lead ? '<p class="t-small muted" style="margin-top:4px">Led by <a href="#" data-act="' + rs('position', 'id', lead[0]) + '"><b>' + esc(lead[0]) + '</b></a> · ' + (st.leadEmpty ? 'no one this term' : esc(andList(lead[1].map(nm)))) + '</p>' : '') + '<p class="t-small muted" style="margin-top:4px">' + (g.exec ? 'Holders of its positions this term are officers.' : 'Its positions don’t make anyone an officer.') + '</p>' +
      (p ? '<p class="t-small muted">' + holders(g) + ' holders in ' + TERM + ' · Created by Diego Flores, Dec 10</p>' : '');
    var title = '<h1 class="t-page">' + esc(g.name) + '</h1>' + (g.exec ? '<div class="labels" style="margin-top:8px">' + U.lbl('', 'Executive board') + '</div>' : '') + sub;
    var newPos = function (sz, cls) { return U.btn('New position', { v: 'primary', size: sz, cls: cls, full: d, act: rs('group', 'overlay', 'new-position') }); };
    // Where Delete goes: last on the page on phones and tablets, last in the right column on desktop.
    var delG = g.exec ? '' : U.btn('Delete group…', { v: 'danger-outline', size: bsz(ctx), act: rs('group', 'overlay', 'delete') });
    var body;
    if (!p) {
      body = '<div class="detail"><div>' + title + '<div style="margin-top:24px">' + posBox + '</div>' + (!d && delG ? '<div class="pm-del">' + delG + '</div>' : '') + '</div><div class="side">' + (d ? newPos('lg') : '') + facts +
        '<div>' + U.btn('Edit group', { v: 'invisible', icon: 'pencil', size: d ? null : 'lg', act: rs('group', 'overlay', 'edit') }) + '</div>' + (d ? delG : '') + '</div></div>';
    } else {
      body = title + '<div class="btn-row" style="margin-top:16px">' + U.btn('Edit group', { icon: 'pencil', size: 'lg', act: rs('group', 'overlay', 'edit') }) + '</div>' +
        '<div style="margin-top:16px">' + posBox + '</div>' + (delG ? '<div class="pm-del">' + delG + '</div>' : '');
    }
    var ov = '';
    if (st.overlay === 'new-position') ov = SCR.modal(ctx, { title: 'New position', body: U.field({ label: 'Name', hint: 'Such as Treasurer or Service Chair. HQ never reads anything into the name.', inp: { state: 'focus', ph: '' } }), foot: foot(ctx, function (sz) { return U.btn('Add position', { v: 'primary', size: sz, act: 'rs:position:id:Treasurer' }); }), stack: true });
    if (st.overlay === 'edit') ov = groupForm(ctx, { name: g.name, led: st.led || g.led, board: st.board, ledErr: st.ledErr, exec: g.exec || st.execOn, execAct: g.exec ? null : rs('group', 'execOn', !st.execOn), saveAct: st.led ? rs('group', 'overlay', 'lead') : g.exec || !st.execOn ? 'close-overlay' : rs('group', 'overlay', 'exec') });
    // Who starts and stops being part of the group, before a new leader saves. Leading group roles are named under each.
    if (st.overlay === 'lead') ov = confirm(ctx, 'Make VP Fellowship the leader of ' + g.name + '?', 'Whoever leads a group is part of it and gets what it gets, such as its calendar, tasks, announcements, email and roles. This starts now, in ' + TERM + '. Past terms don’t change.',
      U.box({ body: U.row({ title: 'Hannah Park becomes part of ' + g.name, meta: 'Gets Committee money.' }) + U.row({ title: 'Priya Raman stops being part of ' + g.name, meta: 'Loses Committee money.' }) }), function (sz) { return U.btn('Save changes', { v: 'primary', size: sz, act: 'toast:Saved.' }); });
    if (st.overlay === 'lead-clear') ov = confirm(ctx, 'Leave ' + g.name + ' without a leader?', 'Whoever holds VP Service stops getting what the group gets, unless they hold a position in it. This starts now, in ' + TERM + '. Past terms don’t change.',
      U.box({ body: U.row({ title: 'Priya Raman stops being part of ' + g.name, meta: 'Loses Committee money.' }) }), function (sz) { return U.btn('Save changes', { v: 'primary', size: sz, act: 'toast:Saved.' }); });
    if (st.overlay === 'exec') ov = confirm(ctx, 'Make ' + g.name + ' the executive board?', 'Officers are whoever holds an executive board position this term.',
      U.box({ body: U.row({ title: '8 people stop being officers', meta: st.exp === 'stop' ? 'Diego Flores, Priya Raman, Hannah Park, Aisha Mohammed, Maya Chen, Ethan Nguyen, Marcus Brown and Jordan Lee' : 'Diego Flores, Priya Raman, Hannah Park and 5 more', link: true, act: rs('group', 'exp', st.exp === 'stop' ? '' : 'stop') }) + U.row({ title: '3 people become officers', meta: 'Sofia Garcia, Noah Williams and Grace Liu', link: true, act: rs('group', 'exp', st.exp === 'go' ? '' : 'go') }) +
        U.row({ title: '4 groups will have no leader', meta: 'The people leading them stop being part of them, unless they hold a position there.', link: true }) }),
      function (sz) { return U.btn('Make it the executive board', { v: 'primary', size: sz, act: 'toast:' + g.name + ' is now the executive board.' }); });
    if (st.overlay === 'delete') ov = g.exec
      ? confirm(ctx, 'Delete ' + g.name + '?', 'This group is the executive board, so it can’t be deleted while it’s marked.', U.flash('info', 'Mark another group as the executive board first.'), function (sz) { return U.btn('Delete group', { v: 'danger', size: sz, disabled: true }); })
      : confirm(ctx, 'Delete ' + g.name + '?', 'Its ' + g.pos.length + ' positions go with it. Their holders lose what those positions give them now. Past terms’ records keep them.', U.box({ body: U.row({ title: g.pos.length + ' positions · ' + holders(g) + ' holders · 2 grants' }) + (g.led ? U.row({ title: 'Led by ' + g.led, meta: 'Priya Raman stops being part of it, and loses what it gives them now.' }) : '') + (ctx.msgs ? U.row({ title: 'Its chat', meta: 'Its people can read it for 30 more days, then it’s deleted.' }) : '') }), function (sz) { return U.btn('Delete group', { v: 'danger', size: sz, act: 'toast:Deleted ' + g.name + '.' }); });
    return { nav: 'groups', back: 'Groups and positions', body: body, actionBar: d ? null : newPos('bar', 'grow'), overlay: ov, toast: st.toast };
  };

  /* ================= Assign positions (decided 2026-12-06) ================= */
  function emptyPositions() { var out = []; GROUPS.forEach(function (g) { g.pos.forEach(function (p) { if (!p[1].length) out.push(p[0]); }); }); return out; }
  function emptyFlash() {
    var e = emptyPositions(), names = e.length > 3 ? e.slice(0, 2).join(', ') + ' and ' + (e.length - 2) + ' more' : e.slice(0, -1).join(', ') + (e.length > 1 ? ' and ' : '') + e[e.length - 1];
    return U.banner('attention', e.length + (e.length === 1 ? ' position has' : ' positions have') + ' nobody this term: ' + esc(names) + '. <a href="#" data-go="groups-assign">Fill them</a>');
  }
  // /groups/assign, the form page pattern: a term select, then a box per group with a row per position and a member picker.
  // st.term 'next' (Fall 2027: next term's holders start the transition tasks) ; st.open (the position whose picker list is open) ;
  // st.saving ; st.pmenu (a position's "…" open) ; st.drag, st.over (a drag's still frame: the position's key, the group's id)
  // st.overlay: move (st.mvp: the position's key, group:name ; st.mvto: the chosen group) ; st.moved (key>group, a move just made, with Undo)
  // Only HQ members (Kingsley, 2026-12-09): no "Invite someone new"; everyone who isn't an alum first, then the alumni under a heading.
  var ASSIGN_PICK = ['gl', 'sg', 'hp', 'jl', 'lp'], ASSIGN_ALUMNI = ['bc', 'ns'];
  function groupsMoved(moved) {
    if (!moved) return GROUPS;
    var pr = String(moved).split('>'), from = pr[0].split(':')[0], name = pr[0].split(':').slice(1).join(':'), to = pr[1], moving = null;
    var out = GROUPS.map(function (g) { return { id: g.id, name: g.name, exec: g.exec, pos: g.pos.filter(function (p) { if (g.id === from && p[0] === name) { moving = p; return false; } return true; }) }; });
    out.forEach(function (g) { if (g.id === to && moving) g.pos = g.pos.concat([moving]); });
    return out;
  }
  // Moving a position (Kingsley, 2026-12-09): one choice of group; from the current term on; past terms keep the group it was in.
  function moveDialog(ctx, st, route) {
    var key = st.mvp || 'exec:Historian', from = key.split(':')[0], name = key.split(':').slice(1).join(':');
    var g0 = GROUPS.filter(function (g) { return g.id === from; })[0] || GROUPS[0], pos = g0.pos.filter(function (p) { return p[0] === name; })[0] || [name, []];
    var to = st.mvto || '', gt = GROUPS.filter(function (g) { return g.id === to; })[0];
    var rows = GROUPS.map(function (g) {
      var now = g.id === from, on = g.id === to;
      return '<div class="pick-row pm-mvrow' + (now ? ' now' : '') + '" role="radio" aria-checked="' + on + '"' + (now ? ' aria-disabled="true"' : ' tabindex="' + (on ? 0 : -1) + '" data-act="rsm:' + route + ':mvto=' + g.id + '"') + '><span class="rb' + (on ? ' on' : '') + '" aria-hidden="true"></span><span class="nm" style="flex:1">' + esc(g.name) + '</span>' + (now ? '<span class="t-small muted">Here now</span>' : '') + '</div>';
    }).join('');
    // Into or out of the executive board, with someone holding it this term: who becomes or stops being an officer (as Changing the executive board).
    // Roles given to either group change too: what's lost and what's gained goes under each holder's name.
    var execMove = gt && !!gt.exec !== !!g0.exec && pos[1].length;
    var given = function (g) { return GRANTS.filter(function (x) { return x[1] === 'Group' && x[2] === g.name; }).map(function (x) { return x[0]; }).join(' and '); };
    var lost = gt && to !== from ? given(g0) : '', got = gt && to !== from ? given(gt) : '';
    var chg = [lost ? 'Loses ' + lost + '.' : '', got ? 'Gets ' + got + '.' : ''].filter(Boolean).join(' ');
    var aff = !execMove && !chg ? '' : U.box({ body: pos[1].length ? pos[1].map(function (id) { return U.row({ lead: U.av(id, 32), title: esc(nm(id)) + (!execMove ? '' : gt.exec ? ' becomes an officer' : ' stops being an officer'), meta: chg || null }); }).join('') : U.row({ title: 'Next holder', meta: chg }) }) + '<div style="height:16px"></div>';
    var body = aff + '<div class="box pm-mvlist" role="radiogroup" aria-label="Group">' + rows + '</div>' +
      '<p class="t-small muted" style="margin-top:8px">It moves from ' + TERM + ' on. Past terms keep it in ' + esc(g0.name) + ', so their records and who was an officer then don’t change. Its holders, its own roles and overrides, and its history stay with it. Roles given to the group don’t.</p>';
    return SCR.modal(ctx, { title: 'Move ' + name, body: body, foot: foot(ctx, function (sz) { return U.btn('Move position', { v: 'primary', size: sz, disabled: !to, act: 'rsm:' + route + ':overlay=|mvto=|moved=' + key + '>' + to }); }), stack: true });
  }
  function movedToast(st, route) {
    if (!st.moved) return null;
    var pr = String(st.moved).split('>'), g = GROUPS.filter(function (x) { return x.id === pr[1]; })[0];
    return U.toast('Moved ' + pr[0].split(':').slice(1).join(':') + ' to ' + (g ? g.name : 'the group') + '.', 'ok', 'Undo').replace('data-act="undo"', 'data-act="rsm:' + route + ':moved="');
  }
  S.pmAssign = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), next = st.term === 'next', term = next ? NEXT : st.term === 'past' ? 'Fall 2026' : TERM, sz = d ? 24 : 32;
    var termSel = U.selectBtn({ value: term, aria: 'Term', act: rs('groups-assign', 'termOpen', !st.termOpen), open: !!st.termOpen, options: [TERM, NEXT], cur: term, pick: 'rsm:groups-assign:termOpen=false|open=|term=' });
    var termField = '<div class="field pm-asg-term"><div class="f-label"><span>Term</span></div>' + (next ? '<div class="f-hint">Next term’s holders made here start the usual hand-over tasks.</div>' : '') + termSel + '</div>';
    var holderRow = function (id) { var m = M(id); return U.chosen({ lead: U.av(m, sz), name: U.name(m), meta: m.type === 'Active' ? 'Active' : m.type }); };
    var picker = function (g, p) {
      var key = g.id + ':' + p[0], open = st.open === key;
      var who = next ? (p[2] ? ['gl', 'en'] : []) : p[1]; // next term's, as the position's own page has them
      if (st.off && key === 'exec:Treasurer') who = who.filter(function (id) { return id !== 'mc'; }); // st.off: Maya Chen taken off Treasurer, not saved yet
      var chosen = who.map(holderRow).join('');
      var pickRow = function (id) { var m = M(id), meta = m.cls + ' · ' + m.type; return '<div class="pick-row" role="option" data-act="rsm:groups-assign:open=">' + U.av(m, sz) + '<div style="min-width:0">' + (d ? '<span class="nm">' + esc(U.name(m)) + '</span> <span class="t-small muted">' + esc(meta) + '</span>' : '<div class="nm">' + esc(U.name(m)) + '</div><div class="t-small muted">' + esc(meta) + '</div>') + '</div></div>'; };
      var list = open ? '<div class="popover menu open-in pick-pop pm-asg-pop" role="listbox">' + ASSIGN_PICK.map(pickRow).join('') + '<div class="pick-h" role="presentation">Alumni</div>' + ASSIGN_ALUMNI.map(pickRow).join('') + '</div>' : '';
      var input = '<div class="pm-asg-in" data-act="rsm:groups-assign:pmenu=|open=' + (open ? '' : key) + '">' + U.input({ icon: 'search', ph: 'Search members', state: open ? 'focus' : '' }) + list + '</div>';
      // The position's "…": one item, Move to another group… On desktop a grip starts the row, to drag it to another group's box.
      var mOpen = st.pmenu === key;
      var more = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + p[0], size: d ? 'md' : 'lg', act: 'rsm:groups-assign:open=|pmenu=' + (mOpen ? '' : key) });
      if (mOpen && ctx.size !== 'phone') more = '<span class="menu-anchor">' + more + '<div class="popover menu open-in pm-pmenu" role="menu"><a href="#" class="menu-item" role="menuitem" data-act="rsm:groups-assign:pmenu=|overlay=move|mvp=' + key + '|mvto=">' + I('folder-input', 16) + 'Move to another group…</a></div></span>';
      var grip = d ? '<span class="pm-grip" draggable="true" data-pmdrag="' + esc(key) + '" aria-hidden="true" title="Drag to another group">' + I('grip-vertical', 16) + '</span>' : '';
      return '<div class="row pm-asg-row' + (st.drag === key ? ' cm-dragged' : '') + '"><div class="row-title pm-asg-name">' + grip + '<span class="pm-asg-nm">' + esc(p[0]) + '</span>' + more + '</div><div class="pm-asg-pick">' + input + (next && !chosen && p[1].length ? '<div class="f-hint" style="margin:4px 0 0">' + (p[0] === 'Parliamentarian' || p[0] === 'Retreat Lead' ? 'Nobody carries on. It starts empty.' : esc(p[1].map(function (id) { return U.name(M(id)); }).join(' and ')) + (p[1].length > 1 ? ' carry on unless you name someone, who replaces them ' + (p[1].length > 2 ? 'all.' : 'both.') : ' carries on unless you name someone.')) + '</div>' : '') + (chosen ? '<div class="box" style="margin-top:8px">' + chosen + '</div>' : '') + (st.clash && key === 'exec:Treasurer' ? '<p class="t-small pm-heldnow">' + I('circle-alert', 12) + '<span>Grace Liu holds it now.</span></p>' : '') + '</div></div>';
    };
    var boxes = groupsMoved(st.moved).map(function (g) { var chip = st.drag && st.over === g.id ? '<span class="cm-dragchip pm-chip">' + I('grip-vertical', 16) + '<span>' + esc(st.drag.split(':').slice(1).join(':')) + '</span></span>' : ''; // under the pointer, over the group it would land in
      return '<div data-pmdrop="' + g.id + '"' + (chip ? ' style="position:relative"' : '') + '>' + chip + U.box({ title: g.name, body: g.pos.length ? g.pos.map(function (p) { return picker(g, p); }).join('') : U.emptyRow('No positions.'), cls: (g.pos.some(function (p) { return st.open === g.id + ':' + p[0] || st.pmenu === g.id + ':' + p[0]; }) ? 'pm-asg-openbox cm-open' : '') + (st.over === g.id ? ' cm-drop' : '') }) + '</div>'; }).join('<div style="height:' + (d ? 24 : 16) + 'px"></div>');
    var save = function (size, cls) { return U.btn(st.saving ? 'Saving…' : 'Save positions', { v: 'primary', size: size, cls: cls, loading: !!st.saving, loadingText: 'Saving…', act: st.off ? 'rs:groups-assign:overlay:save' : 'rsm:groups-assign:open=|toast=Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'groups', disabled: !!st.saving }); };
    // Someone else changed the same position (DESIGN.md › Assign positions): what was picked stays, and a line under the picker says who holds it now
    var clash = !st.clash ? '' : U.flash('danger', '<b>This changed while you had it open, so nothing was saved.</b>', 'What you chose is still here. Check <a href="#" class="ul">Treasurer</a>, then save again.') + '<div style="height:16px"></div>';
    if (st.givers) clash = U.flash('danger', 'Only someone who can change permissions can do this, because President lets its holders change them.', 'Leave President as it was to save the rest, or ask an admin.') + '<div style="height:16px"></div>';
    var body = head(ctx, 'Assign positions') + clash + '<div class="form">' + termField + '</div><div style="height:24px"></div>' + boxes +
      (d ? '<div class="btn-row" style="margin-top:32px">' + save('md') + cancel('md') + '</div>' : '');
    // Taking someone off this term asks first; so does changing the term with unsaved changes.
    // A past term asks too (st.term 'past'): it changes someone's record, though not what they can do now.
    var pastT = st.term === 'past';
    // st.some: two come off, and only one of them loses anything
    var saveAsk = confirm(ctx, 'Save positions?', st.some ? 'Their profile no longer shows they held it in ' + TERM + '.' : pastT ? 'Their profile no longer shows they held it in Fall 2026. What they can do now doesn’t change.' : 'They lose what the position gives them now, and their profile no longer shows they held it in ' + TERM + '.',
      U.box({ body: U.row({ lead: U.av('mc', 32), title: 'Maya Chen comes off Treasurer', meta: pastT || st.some ? '' : 'Stops being an officer' }) + (st.some ? U.row({ lead: U.av('sg', 32), title: 'Sofia Garcia comes off Service Chair', meta: 'Loses what Service Chair gives them now' }) : '') }), function (sz) { return U.btn('Save positions', { v: 'danger', size: sz, act: 'rsm:groups-assign:overlay=|off=|toast=Saved.' }); });
    var leaveB = function (sz) { return U.btn('Leave', { v: 'danger', size: sz, act: 'rsm:groups-assign:overlay=|off=|term=next' }); }, keepB = function (sz) { return U.btn('Keep editing', { size: sz, act: 'close-overlay' }); };
    var leaveAsk = SCR.modal(ctx, { title: 'Leave without saving?', body: '<p>Your changes won’t be saved.</p>', foot: d ? keepB('md') + leaveB('md') : leaveB('lg') + keepB('lg'), stack: true });
    var pmSheet = ctx.size === 'phone' && st.pmenu ? SCR.sheet(ctx, { title: st.pmenu.split(':').slice(1).join(':'), body: '<a href="#" class="menu-item" data-act="rsm:groups-assign:pmenu=|overlay=move|mvp=' + st.pmenu + '|mvto=">' + I('folder-input', 16) + 'Move to another group…</a>' }) : '';
    // Before someone with no account can change permissions: is the address an officer corrected theirs?
    var pmBtn = function (t, v) { return function (sz) { return U.btn(t, { v: v, size: sz, act: 'close-overlay' }); }; }, right = pmBtn('It’s right, save', 'primary'), goB = pmBtn('Go back');
    var addrAsk = st.overlay !== 'address' ? '' : SCR.modal(ctx, { title: 'Is this Grace Liu’s email?', body: '<p>Grace hasn’t made an account yet. Whoever opens the invitation sent to this address will be able to change permissions, so check it with Grace in person or by phone first.</p><div style="margin-top:16px">' +
      U.box({ body: '<div class="row"><div class="row-main"><div class="row-title">Grace Liu</div><div style="overflow-wrap:anywhere">grace.liu@example.edu</div><div class="row-meta">Changed by Priya Raman</div></div></div>' }) + '</div><p class="t-small muted" style="margin-top:12px">If it’s wrong, go back and change it in <a href="#" data-go="invitations">Membership, under Invitations</a>.</p>', foot: d ? goB('md') + right('md') : right('lg') + goB('lg'), stack: true });
    return { nav: 'groups', back: d ? null : 'Groups and positions', width: 'form', body: body, actionBar: save('bar', 'grow') + cancel('bar'), overlay: addrAsk ? addrAsk : st.overlay === 'move' ? moveDialog(ctx, st, 'groups-assign') : st.overlay === 'save' ? saveAsk : st.overlay === 'leave' ? leaveAsk : pmSheet, toast: movedToast(st, 'groups-assign') || st.toast };
  };

  /* ================= A position's page ================= */
  // st.view: admin | holder ; st.next: set | none | noterm ; st.account: set | none ; st.handover: progress | done | none ; st.overlay ; st.transitions: off
  S.pmPosition = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), admin = st.view !== 'holder', next = st.next || 'set', acct = st.account || 'set', ho = st.handover || (next === 'set' ? 'progress' : 'none');
    var name = 'Treasurer';
    var hRow = function (id, meta) { return U.row({ lead: U.av(id, 32), title: esc(nm(id)), meta: meta, right: admin ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + nm(id), size: bsz(ctx), act: rs('position', 'overlay', 'remove-holder') }) : '' }); };
    var now = U.box({ title: TERM + ' holders', counter: 2, aside: '<span class="tnum">Jan 26 to May 14</span>', body: hRow('mc') + hRow('en', next === 'set' ? 'Also holds it in ' + NEXT : null) + (admin ? linkRow('Add holders', 'plus', rs('position', 'overlay', 'picker')) : '') });
    var nextLine = st.transitions === 'off' ? 'They get the position’s permissions on Aug 24. ' + TERM + ' holders keep theirs until May 14.' : 'They get the position’s permissions when the hand-over is done, or on Aug 24.';
    var nextBody;
    if (next === 'noterm') nextBody = '<div class="row-empty">Next term isn’t set up yet.' + (admin ? ' <a href="#" data-go="ch-terms">Add it in Settings, under Terms</a>' : '') + '</div>';
    else nextBody = '<div class="pm-note t-small muted">' + nextLine + '</div>' + (next === 'set' ? hRow('gl') + hRow('en', 'Also holds it in ' + TERM) : U.emptyRow('Maya Chen and Ethan Nguyen carry on unless you name someone.')) + (admin ? linkRow('Add holders', 'plus', rs('position', 'overlay', 'picker-next')) : '');
    var nextBox = U.box({ title: next === 'noterm' ? 'Next term’s holders' : NEXT + ' holders', counter: next === 'set' ? 2 : null, aside: next === 'noterm' ? '' : 'From Aug 24', body: nextBody });
    var hoBox = '';
    if (ho !== 'none' && st.transitions !== 'off') {
      var done = ho === 'done';
      hoBox = U.box({ head: '<h2 class="t-section">Hand-over to ' + NEXT + '</h2>' + (done ? U.lbl('done', 'Done') : st.fresh ? U.lbl('', 'Not started') : U.lbl('', 'In progress')), body:
        (done ? U.row({ title: 'Done Mar 12', meta: 'Grace Liu has Treasurer’s permissions now. Maya Chen’s have ended.' }) :
          U.row({ title: 'Account steps', meta: '2 of 4 done' }) + U.row({ title: 'Outgoing', meta: 'Waiting for Maya Chen' }) + U.row({ title: 'Incoming', meta: 'Waiting for Grace Liu' })) +
        linkRow('Open the hand-over task', 'list-checks', rs('handover', 'who', admin ? 'admin' : 'incoming')) +
        (admin && !done ? '<div class="pm-pad">' + U.btn('Complete it for them', { icon: 'user-check', size: bsz(ctx), act: rs('handover', 'overlay', 'complete') }) + '</div>' : '') });
    }
    var acctBody = acct === 'set'
      ? U.fact('mail', '<span class="t-mono">treasurer@aposdsu.org</span>', 'Shared by everyone holding Treasurer. Its password and recovery details change at each hand-over.', { second2: admin && !d ? '<div class="pm-acct-change">' + U.btn('Change', { size: 'md', act: rs('position', 'overlay', 'account') }) + '</div>' : null, tail: U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy address', size: bsz(ctx), act: 'toast:Copied.' }) + (admin && d ? U.btn('Change', { size: 'sm', act: rs('position', 'overlay', 'account') }) : '') })
      : '<div class="row-empty">No chapter Google account for this position.</div>' + (admin ? '<div class="pm-pad" style="padding-top:0">' + U.btn('Set an account', { size: bsz(ctx), act: rs('position', 'overlay', 'account-new') }) + '</div>' : '');
    var acctBox = U.box({ title: 'Position account', body: acctBody, cls: 'pm-acct' });
    var ovs = st.overrides === 'none' ? [] : [['Close events', 'Taken away', 'minus', 'Mar 2'], ['Email a group', 'Added', 'plus', 'Feb 18']];
    var permBox = U.box({ title: 'Position permissions', body: '<div class="pick-h">From roles</div>' +
      U.row({ title: 'Executive board', meta: 'Group: Executive Board · ' + TERM, link: admin, act: admin ? rs('role', 'id', 'executive') : null }) +
      U.row({ title: 'Event organiser', meta: 'Group: Executive Board · ' + TERM, link: admin, act: admin ? rs('role', 'id', 'organiser') : null }) +
      U.row({ title: 'Treasurer money', meta: 'Position: Treasurer · ' + TERM, link: admin, act: admin ? rs('role', 'id', 'money') : null }) +
      '<div class="pick-h">Overrides</div>' + (ovs.length ? ovs.map(function (o) {
        return '<div class="row"><div class="row-main"><div class="row-title">' + esc(o[0]) + '</div><div class="row-meta">Set by Diego Flores, ' + o[3] + '</div></div><div class="pm-ov-r">' + U.lbl('', o[1], o[2]) + (admin ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove override: ' + o[0], size: bsz(ctx), act: 'toast:Override removed.' }) : '') + '</div></div>';
      }).join('') : U.emptyRow('No overrides.')) + (admin ? linkRow('Add an override', 'plus', rs('position', 'overlay', 'override')) : '') });
    var mg = st.moved ? GROUPS.filter(function (g) { return g.id === String(st.moved).split('>')[1]; })[0] : null; // just moved: its new group
    var sub = mg && !mg.exec ? '<p class="t-small muted" style="margin-top:4px"><a href="#" data-act="' + rs('group', 'id', mg.id) + '">' + esc(mg.name) + '</a></p>' : '<p class="t-small muted" style="margin-top:4px">' + (admin ? '<a href="#" data-act="' + rs('group', 'id', 'exec') + '">Executive Board</a>' : 'Executive Board') + ' · makes its holders officers</p>';
    var p = ctx.size === 'phone';
    var rename = function (inv) { return U.btn('Rename', { v: inv ? 'invisible' : null, size: d ? null : 'lg', icon: 'pencil', act: rs('position', 'overlay', 'rename') }); };
    // Move to another group (Kingsley, 2026-12-09): Moving a position, below Rename.
    var move = function (inv) { return U.btn('Move to another group', { v: inv ? 'invisible' : null, size: d ? null : 'lg', icon: 'folder-input', act: 'rsm:position:overlay=move|mvp=exec:Treasurer|mvto=' }); };
    // Where Delete goes: last on the page on phones and tablets, last in the right column on desktop.
    var delP = admin ? U.btn('Delete position…', { v: 'danger-outline', size: bsz(ctx), act: rs('position', 'overlay', 'delete') }) : '';
    var boxes = '<div class="stack" style="margin-top:' + (p ? 16 : 24) + 'px">' + now + nextBox + hoBox + acctBox + permBox + '</div>';
    var facts = U.box({ body: U.fact('user', 'Created by <b class="strong">Diego Flores</b>, Dec 10') });
    var body = !p
      ? '<div class="detail"><div><h1 class="t-page">' + name + '</h1>' + sub + boxes + (!d && delP ? '<div class="pm-del">' + delP + '</div>' : '') + '</div><div class="side">' + facts + (admin ? '<div>' + rename(true) + move(true) + '</div>' : '') + (d ? delP : '') + '</div></div>'
      : '<h1 class="t-page">' + name + '</h1>' + sub + '<p class="t-small muted">Created by Diego Flores, Dec 10</p>' + (admin ? '<div class="btn-row" style="margin-top:16px">' + rename(false) + move(false) + '</div>' : '') + boxes + (delP ? '<div class="pm-del">' + delP + '</div>' : '');
    return { nav: admin ? 'groups' : null, back: !admin ? 'Your profile' : mg ? mg.name : 'Executive Board', body: body, overlay: st.overlay === 'move' ? moveDialog(ctx, st, 'position') : positionOverlay(ctx, st), toast: movedToast(st, 'position') || st.toast };
  };
  function positionOverlay(ctx, st) {
    var o = st.overlay;
    if (!o) return '';
    // Rename: the name in a dialog (sheet on phones), as renaming a file. Holders, grants and history keep the position.
    if (o === 'rename') return SCR.modal(ctx, { title: 'Rename position', body: U.field({ label: 'Name', inp: { value: 'Treasurer', state: 'focus' } }) + '<p class="t-small muted" style="margin-top:8px">Its holders, grants and history stay with it.</p>', foot: foot(ctx, function (sz) { return U.btn('Save', { v: 'primary', size: sz, act: 'toast:Renamed.' }); }), stack: true });
    if (o === 'remove-next') return confirm(ctx, 'Remove Grace Liu from Treasurer?', 'They won’t hold Treasurer in Fall 2027. Nothing changes this term.', '', function (sz) { return U.btn('Remove', { v: 'danger', size: sz, act: 'toast:Removed Grace Liu from Treasurer.' }); });
    if (o === 'remove-holder') return confirm(ctx, 'Remove Maya Chen from Treasurer?', 'They lose what Treasurer gives them now, and their profile no longer shows they held it in ' + TERM + '.', '', function (sz) { return U.btn('Remove', { v: 'danger', size: sz, act: 'toast:Removed Maya Chen from Treasurer.' }); });
    if (o === 'delete') return confirm(ctx, 'Delete Treasurer?', 'Its holders lose what Treasurer gives them now, and its grants and overrides go. Past terms’ records keep the position.',
      U.box({ body: U.row({ title: '2 holders', meta: 'Maya Chen, Ethan Nguyen' }) + U.row({ title: '1 grant', meta: 'Treasurer money' }) + U.row({ title: '2 overrides', meta: 'Close events, taken away, and Email a group, added' }) }),
      function (sz) { return U.btn('Delete position', { v: 'danger', size: sz, act: 'toast:Deleted Treasurer.' }); });
    if (o === 'account' || o === 'account-new' || o === 'account-err') {
      var err = o === 'account-err';
      var body = U.field({ label: 'Chapter Google account', hint: 'An address in the chapter’s Google Workspace (@aposdsu.org).', inp: { value: err ? 'treasurer.apo@gmail.com' : o === 'account' ? 'treasurer@aposdsu.org' : '', ph: 'name@aposdsu.org', state: err ? 'error' : 'focus' }, err: err ? 'Use an @aposdsu.org address. HQ can’t use accounts outside the chapter’s Google Workspace.' : null });
      var f = isD(ctx)
        ? (o === 'account' ? U.btn('Remove account', { v: 'invisible', cls: 'danger-text pm-left', act: 'ask:Remove the position account?~The Treasurer stops using treasurer@aposdsu.org in APO App. The Google account itself isn’t touched, and you can add it again.~Remove account~toast:Position account removed.' }) : '') + U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save', { v: 'primary', act: err ? 'toast:Saved.' : rs('position', 'overlay', 'account-err') })
        : U.btn('Save', { v: 'primary', size: 'lg', act: err ? 'toast:Saved.' : rs('position', 'overlay', 'account-err') }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }) + (o === 'account' ? U.btn('Remove account', { v: 'invisible', size: 'lg', cls: 'danger-text pm-left', act: 'ask:Remove the position account?~The Treasurer stops using treasurer@aposdsu.org in APO App. The Google account itself isn’t touched, and you can add it again.~Remove account~toast:Position account removed.' }) : '');
      return SCR.modal(ctx, { title: 'Position account', body: body, foot: f, stack: true });
    }
    if (o === 'override' || o === 'override-chosen' || o === 'override-err' || o === 'override-last') {
      var chosen = o !== 'override' && o !== 'override-err', last = o === 'override-last';
      var b = U.field({ label: 'Permission', inp: { value: chosen ? (last ? 'Change permissions' : 'Close events') : '', ph: 'Choose a permission', select: true, state: o === 'override-err' ? 'error' : '' }, err: o === 'override-err' ? 'Choose a permission.' : null }) +
        '<div class="field"><div class="f-label">Effect</div>' + U.segs([['Add it', 'plus'], ['Take it away', 'minus']], chosen ? 1 : -1, { alwaysIcon: true, aria: 'Effect' }) +
        (o === 'override-err' ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose whether it adds or takes away.</span></div>' : '') + '</div>' +
        (chosen && !last ? '<p class="t-small muted" style="margin-top:8px">Treasurer’s 2 holders won’t be able to close events, even though Executive Board’s role gives it. This stays for whoever holds Treasurer next, until someone removes it.</p>' : '') +
        (last ? '<div style="margin-top:16px">' + lastAdminFlash('Maya Chen') + '</div>' : ''); // the one this position's holders would lose
      return SCR.modal(ctx, { title: 'Add an override', body: '<div class="form">' + b + '</div>', foot: foot(ctx, function (sz) { return U.btn('Add override', { v: 'primary', size: sz, act: o === 'override' ? rs('position', 'overlay', 'override-err') : o === 'override-err' ? rs('position', 'overlay', 'override-chosen') : 'toast:Override added.', disabled: last }); }), stack: true });
    }
    if (o === 'picker' || o === 'picker-next') {
      var rows = ['gl', 'hp', 'sg', 'nw'].map(function (id, i) { return '<div class="pick-row">' + '<span class="cb' + (i === 0 ? ' on' : '') + '" role="checkbox" aria-checked="' + (i === 0) + '">' + (i === 0 ? I('check', 16) : '') + '</span>' + U.av(id, isD(ctx) ? 24 : 32) + '<div class="row-main"><div class="row-title">' + esc(nm(id)) + '</div><div class="row-meta">' + esc(M(id).type + ' · ' + M(id).cls) + '</div></div></div>'; }).join('');
      var pb = U.input({ icon: 'search', value: '', ph: 'Search members', state: 'focus' }) + '<div class="box pm-pick-list"><div class="pick-h">Members</div>' + rows + '</div>';
      var addTo = o === 'picker-next' ? NEXT : TERM;
      // One footer at every width (Picker › Opened from a link row): the count, then a green button naming the result.
      var addAct = 'toast:Added Grace Liu. The hand-over task is on both terms’ holders’ task lists.';
      var pf = ctx.size === 'phone'
        ? '<span class="t-small muted pm-count">1 chosen</span>' + U.btn('Add 1 holder', { v: 'primary', size: 'lg', act: addAct })
        : '<span class="t-small muted pm-count">1 chosen</span>' + U.btn('Cancel', { size: bsz(ctx), act: 'close-overlay' }) + U.btn('Add 1 holder', { v: 'primary', size: bsz(ctx), act: addAct });
      var po = { title: 'Add holders for ' + addTo, body: pb, foot: pf, stack: true, cls: 'pm-pickdlg' };
      return ctx.size === 'phone' ? SCR.sheet(ctx, po) : SCR.dialog(ctx, po);
    }
    return '';
  }

  /* ================= Permissions: roles, grants, admins ================= */
  // st.tab: roles | grants | admins ; st.only (one admin) ; st.added (the new grant listed) ; st.overlay: add-admin | remove-admin | grant | remove-grant | lastadmin
  S.pmPermissions = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'roles', d = isD(ctx), GRANTS = st.added ? GRANTS0.concat([NEW_GRANT]) : GRANTS0;
    var actions = { roles: ['New role', rs('role', 'id', 'new')], grants: ['Grant a role', rs('grant-form', 'errors', false)], admins: ['Add an admin', rs('permissions', 'overlay', 'add-admin')] }[tab];
    var a = listAction(ctx, actions[0], { act: actions[1] });
    var look = '<div class="pm-look">' + pickerField('See where someone’s permissions come from', 'Search members') + '</div>';
    var tabs = U.tabs([{ t: 'Roles', n: ROLES.length + 1, cur: tab === 'roles', act: rs('permissions', 'tab', 'roles') }, { t: 'Grants', n: st.term === NEXT ? 0 : GRANTS.length, cur: tab === 'grants', act: rs('permissions', 'tab', 'grants') }, { t: 'Admins', n: st.only ? 1 : 3, cur: tab === 'admins', act: rs('permissions', 'tab', 'admins') }], 'bleed');
    var content;
    if (tab === 'roles') {
      content = U.box({ body: U.row({ lead: U.av(null, d ? 24 : 32, { icon: 'shield' }), title: 'Admin ' + U.lbl('', 'Built in'), meta: 'Every permission · given by name, no term', link: true, act: rs('role', 'id', 'admin') }) +
        ROLES.map(function (r) { return U.row({ lead: U.av(null, d ? 24 : 32, { icon: 'key-round' }), title: esc(r.name), meta: r.perms.length + (r.perms.length === 1 ? ' permission' : ' permissions') + ' · granted ' + r.grants + (r.grants === 1 ? ' time' : ' times'), link: true, act: rs('role', 'id', r.id) }); }).join('') });
    } else if (tab === 'grants') {
      var term = '<div class="pm-term-sel">' + U.input({ value: st.term || TERM, select: true }) + '</div>';
      if (st.term === NEXT) content = term + U.box({ body: U.emptyRow('No grants in ' + NEXT + ' yet. What’s ticked in What carries over starts with it.') });
      else if (d) {
        // No Term column: the term select above already says it.
        content = term + U.box({ body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Role</th><th>Given to</th><th><span class="sr-only">Remove</span></th></tr></thead><tbody>' +
          GRANTS.map(function (g) { return '<tr><td class="strong nw">' + esc(g[0]) + '</td><td><span class="who">' + grantLead(g, 24) + '<span>' + esc(g[2]) + ' <span class="t-small muted">' + (g[1] === 'Given to' ? 'Member' : g[1]) + '</span></span></span></td><td class="r">' + U.btn('', { v: 'icon', icon: 'x', aria: 'Remove grant: ' + g[0] + ' to ' + g[2], size: 'md', act: rs('permissions', 'overlay', 'remove-grant') }) + '</td></tr>'; }).join('') + '</tbody></table></div>' });
      } else {
        content = term + U.box({ body: GRANTS.map(function (g) { return U.row({ lead: grantLead(g, 32), title: esc(g[0]), meta: esc(grantTo(g) + ' · ' + g[3]), link: true, act: rs('permissions', 'overlay', 'grant') }); }).join('') });
      }
    } else {
      var admins = st.only ? [['df', 'Dec 10, 2026', 'Morgan Ellis, system admin']] : [['df', 'Dec 10, 2026', 'Morgan Ellis, system admin'], ['pr', 'Dec 10, 2026', 'Morgan Ellis, system admin'], ['hp', 'Mar 13, 2027', 'Priya Raman']]; // the same three as the system admin's Admins page
      content = U.box({ title: 'Admins', counter: admins.length, body: '<div class="pm-note t-small muted">Admins can change everyone’s permissions. The role has no term, and hand-overs never change it.</div>' +
        admins.map(function (x) { return U.row({ lead: U.av(x[0], 32), title: esc(nm(x[0])), meta: 'Admin since ' + x[1] + ' · added by ' + x[2], right: st.only ? '' : U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + nm(x[0]), size: bsz(ctx), act: rs('permissions', 'overlay', x[0] === 'df' ? 'lastadmin' : 'remove-admin') }) }); }).join('') }) +
        (st.only ? '<p class="t-small muted" style="margin-top:8px">Diego Flores is the only admin. Add another admin before removing them.</p>' : '');
    }
    var body = head(ctx, 'Permissions', null, a.head) + a.under + look + tabs + '<div style="margin-top:16px">' + content + '</div>';
    var ov = '';
    if (st.overlay === 'add-admin') ov = SCR.modal(ctx, { title: 'Add an admin', body: pickerField('Person', 'Search everyone with an HQ account', { hint: 'Officers, members and alumni can all be admins.', chosen: st.chosen ? chose(U.av('mb', 24), 'Marcus Brown') : null }) + (st.chosen ? '' : '<div class="box pm-pick-list" style="margin-top:8px"><div class="pick-h">Members</div>' + ['mb', 'nw', 'ns'].map(function (id) { return '<div class="pick-row" data-act="rs:permissions:chosen:true">' + U.av(id, d ? 24 : 32) + '<div class="row-main"><div class="row-title">' + esc(nm(id)) + '</div><div class="row-meta">' + (M(id).type === 'Alum' ? 'Alum' : M(id).type + ' · ' + M(id).cls) + '</div></div></div>'; }).join('') + '</div>'), foot: foot(ctx, function (sz) { return U.btn('Make admin', { v: 'primary', size: sz, act: 'toast:Marcus Brown is now an admin.', disabled: !st.chosen }); }), stack: true });
    if (st.overlay === 'remove-admin') ov = confirm(ctx, 'Remove Hannah Park as an admin?', 'They lose every admin permission now. Anything else they’ve been granted stays. This is recorded in the audit log.', '', function (sz) { return U.btn('Remove admin', { v: 'danger', size: sz, act: 'toast:Hannah Park is no longer an admin.' }); });
    if (st.overlay === 'lastadmin') ov = SCR.modal(ctx, { title: 'Remove Diego Flores from the chapter?', body: '<p>They lose access to HQ now. Their records stay in the chapter’s history.</p><div style="margin-top:16px">' + lastAdminFlash() + '</div>', foot: foot(ctx, function (sz) { return U.btn('Remove from chapter', { v: 'danger', size: sz, disabled: true }); }), stack: true });
    if (st.overlay === 'remove-grant') ov = confirm(ctx, 'Remove this grant?', 'The 9 people it covers lose its permissions on their next action, unless another grant gives them the same ones.', U.box({ body: U.row({ lead: U.av(null, 32, { icon: 'users' }), title: 'Event organiser', meta: 'Group: Executive Board · ' + TERM + ' · covers 9 members' }) }), function (sz) { return U.btn('Remove grant', { v: 'danger', size: sz, act: 'toast:Grant removed.' }); });
    if (st.overlay === 'grant') ov = SCR.modal(ctx, { title: 'Event organiser', body: U.box({ body: U.fact('user', 'Given to <b class="strong">Alex Kim</b>', 'Covers 1 member') + U.fact('calendar-days', TERM, 'Ends with the term') }), foot: isD(ctx) ? U.btn('Close', { act: 'close-overlay' }) + U.btn('Remove grant…', { v: 'danger-outline', act: rs('permissions', 'overlay', 'remove-grant') }) : U.btn('Remove grant…', { v: 'danger-outline', size: 'lg', act: rs('permissions', 'overlay', 'remove-grant') }) + U.btn('Close', { size: 'lg', act: 'close-overlay' }), stack: true });
    return { nav: 'permissions', body: body, overlay: ov, toast: st.toast };
  };

  // A role's page (form page). st.id: organiser | new | admin ; st.errors ; st.overlay: save | delete
  S.pmRole = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), id = st.id || 'organiser';
    if (id === 'admin') {
      return { nav: 'permissions', back: 'Permissions', width: 'form', body: '<h1 class="t-page">Admin</h1><div class="labels" style="margin-top:8px">' + U.lbl('', 'Built in') + '</div><p style="margin-top:16px">Admins have every permission. The role is given by name on the Admins tab and has no term.</p><p style="margin-top:8px"><a href="#" data-act="' + rs('permissions', 'tab', 'admins') + '">Go to Admins</a></p>' };
    }
    var r = id === 'new' ? { name: '', perms: [] } : ROLES.filter(function (x) { return x.id === id; })[0] || ROLES[1], fresh = id === 'new';
    var errs = st.errors === true || st.errors === 'true';
    var sections = PERMS.map(function (p, pi) {
      var on = st['all' + pi] === 'true' || st['all' + pi] === true || p[1].every(function (x) { return r.perms.indexOf(x) >= 0; });
      return '<div class="form-section pm-perm-sec"><div class="pm-sec-h"><h2 class="t-section">' + esc(p[0]) + '</h2><a href="#" class="t-small" data-act="' + rs('role', 'all' + pi, on ? '' : 'true') + '">' + (on ? 'Clear all' : 'Choose all') + '</a></div>' +
        '<div class="pm-checks">' + p[1].map(function (x) { return U.check(st['all' + pi] === 'true' || st['all' + pi] === true || r.perms.indexOf(x) >= 0, x, PERM_HINTS[x]); }).join('') + '</div></div>';
    }).join('');
    var form = (errs ? U.flash('danger', 'Fix 2 problems before saving.', '<a href="#">Give the role a name.</a><br><a href="#">Choose at least one permission.</a>') + '<div class="set-gap"></div>' : '') + '<div class="form">' + U.field({ label: 'Name', hint: 'Such as Event organiser or Money team.', inp: { value: r.name, state: errs ? 'error' : '' }, err: errs ? 'Give the role a name.' : null }) +
      '<div class="field"><div class="f-label">Permissions</div><div class="f-hint">' + r.perms.length + ' chosen</div>' + (errs ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose at least one permission.</span></div>' : '') + '</div>' + sections + '</div>';
    var granted = fresh ? '' : '<div style="margin-top:32px">' + U.box({ title: 'Granted to', counter: GRANTS.filter(function (g) { return g[0] === r.name; }).length, body: GRANTS.filter(function (g) { return g[0] === r.name; }).concat(r.name === 'Event organiser' ? [] : []).map(function (g) { return U.row({ lead: grantLead(g, 32), title: esc(grantTo(g)), meta: g[3] }); }).join('') + linkRow('Grant this role', 'plus', rs('grant-form', 'errors', false)) }) + '</div>';
    var green = function (sz, cls) { return U.btn(fresh ? 'Create role' : 'Save changes', { v: 'primary', size: sz, cls: cls, act: fresh ? rs('role', 'errors', true) : rs('role', 'overlay', 'save') }); };
    var del = fresh ? '' : '<div class="pm-del">' + U.btn('Delete role…', { v: 'danger-outline', size: bsz(ctx), act: rs('role', 'overlay', 'delete') }) + '</div>';
    var footBtns = d ? '<div class="btn-row" style="margin-top:24px">' + green('md') + U.btn('Cancel', { v: 'invisible', go: 'permissions' }) + '</div>' : '';
    var body = '<h1 class="t-page set-h1">' + (fresh ? 'New role' : esc(r.name)) + '</h1>' + form + footBtns + granted + del;
    var ov = '';
    if (st.overlay === 'save') ov = confirm(ctx, 'Save changes to ' + r.name + '?', 'It’s granted 3 times this term, covering 10 people. They get these changes on their next action.', U.box({ body: U.row({ title: 'Adds: Share calendars' }) }), function (sz) { return U.btn('Save changes', { v: 'primary', size: sz, act: 'toast:Saved ' + r.name + '.' }); });
    if (st.overlay === 'delete') ov = confirm(ctx, 'Delete ' + r.name + '?', 'Its 3 grants go with it, and the 10 people they cover this term lose these permissions on their next action.', '', function (sz) { return U.btn('Delete role', { v: 'danger', size: sz, act: 'toast:Deleted ' + r.name + '.' }); });
    return { nav: 'permissions', back: 'Permissions', width: 'form', body: body, actionBar: d ? null : green('bar', 'grow') + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'permissions' }), overlay: ov, toast: st.toast };
  };

  // Grant a role (form page). st.errors ; st.dup (Service Chair, which already has it, chosen)
  S.pmGrantForm = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), errs = st.errors === true, to = st.dup ? ['Service Chair', 'Service Committee'] : ['Fellowship Chair', 'Fellowship Committee'];
    var form = (errs ? U.flash('danger', 'Fix 2 problems before saving.', '<a href="#">Choose a role.</a><br><a href="#">Choose who gets it.</a>') + '<div class="set-gap"></div>' : '') + '<div class="form">' +
      U.field({ label: 'Role', input: U.input({ value: errs ? '' : 'Event organiser', ph: 'Choose a role', select: true, state: errs ? 'error' : '' }) + (errs ? '' : '<div class="t-small muted pm-covers">Edit all calendars, Close events</div>'), err: errs ? 'Choose a role.' : null }) +
      pickerField('Give it to', 'Search people, groups and positions', { clearAct: rs('grant-form', 'errors', 'cleared'), chosen: errs || st.errors === 'cleared' ? null : chose(U.av(null, 24, { icon: 'briefcase' }), to[0] + ' · ' + to[1]), err: errs ? 'Choose who gets it.' : null, after: errs || st.errors === 'cleared' ? '' : '<div class="t-small muted pm-covers">Covers 1 member</div>' }) +
      U.field({ label: 'Term', hint: 'The grant ends with the term.', inp: { value: TERM, select: true } }) +
      (st.dup ? '<div style="margin-top:16px">' + U.flash('danger', 'Event organiser is already granted to Service Chair for ' + TERM + '.') + '</div>' : '') + '</div>';
    var green = function (sz, cls) { return U.btn('Grant role', { v: 'primary', size: sz, cls: cls, act: 'toast:Granted Event organiser to ' + to[0] + ' for ' + TERM + '.' }); };
    var footBtns = d ? '<div class="btn-row" style="margin-top:24px">' + green('md') + U.btn('Cancel', { v: 'invisible', go: 'permissions' }) + '</div>' : '';
    return { nav: 'permissions', back: 'Permissions', width: 'form', body: '<h1 class="t-page set-h1">Grant a role</h1>' + form + footBtns, actionBar: d ? null : green('bar', 'grow') + U.btn('Cancel', { v: 'invisible', size: 'bar', go: 'permissions' }), toast: st.toast };
  };

  /* ================= Where someone's permissions come from ================= */
  // st.own ; st.empty ; st.q
  var SRC_ICON = { group: 'users', position: 'briefcase', type: 'id-card', member: 'user', override: 'sliders-horizontal', admin: 'shield' };
  // Worked out from the roles, the grants that reach them and their position's overrides, so the page can't contradict itself: a
  // permission taken away is only under Taken away. grants: [role id, icon, source] ; added: { permission: source } ; taken: [permission].
  var EXEC_G = [['executive', 'group', 'Executive board · Group: Executive Board · ' + TERM], ['organiser', 'group', 'Event organiser · Group: Executive Board · ' + TERM]];
  function permsFrom(grants, added, taken) {
    return PERMS.map(function (h) {
      return [h[0], h[1].filter(function (x) { return taken.indexOf(x) < 0; }).map(function (x) {
        var src = grants.filter(function (g) { return ROLES.filter(function (r) { return r.id === g[0]; })[0].perms.indexOf(x) >= 0; }).map(function (g) { return [g[1], g[2]]; });
        return [x, added[x] ? src.concat([['override', added[x]]]) : src];
      }).filter(function (p) { return p[1].length; })];
    }).filter(function (h) { return h[1].length; });
  }
  var MINE = permsFrom(EXEC_G.concat([['organiser', 'member', 'Event organiser · Given to Alex Kim · ' + TERM]]), { 'Share calendars': 'Override on Secretary · added by Diego Flores, Mar 2' }, ['Close events']);
  // The Treasurer's: the executive board's, and the three Money permissions from the Treasurer position's role (Manage the store is its own, 2026-12-17).
  var TREASURER = permsFrom(EXEC_G.concat([['money', 'position', 'Treasurer money · Position: Treasurer · ' + TERM]]), { 'Email a group': 'Override on Treasurer · added by Diego Flores, Feb 18' }, ['Close events']);
  // st.who: treasurer (an admin looking at Maya Chen, who holds Treasurer)
  S.pmMine = function (ctx, st) {
    st = st || {};
    var tr = st.who === 'treasurer', own = st.own !== false && !tr, who = own ? 'You' : 'Alex';
    var title = own ? 'Your permissions' : tr ? 'Maya Chen’s permissions' : 'Alex Kim’s permissions';
    var sub = (own ? 'What you can do' : 'What they can do') + ' in ' + TERM + ', and where each comes from.';
    var summary = U.box({ body: U.fact('briefcase', st.empty ? 'Not an officer' : 'Officer · ' + (tr ? 'Treasurer' : 'Secretary') + ', Executive Board') + U.fact('shield', 'Not an admin') + U.fact('id-card', 'Account type · ' + (st.empty ? 'Potential New Member' : 'Active')) });
    var search = '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search permissions', value: st.q || '', clear: !!st.q }) + '</div>';
    var content;
    if (st.empty) content = U.box({ body: U.empty({ icon: 'key-round', title: 'Nothing beyond every member', text: (own ? 'You have' : 'Liam has') + ' no permissions beyond what every member can do.' }) });
    else if (st.q) content = U.box({ body: U.empty({ icon: 'search', title: 'No permissions match “' + st.q + '”.', btn: U.btn('Clear search', { size: bsz(ctx), act: rs('my-permissions', 'q', '') }) }) });
    else content = '<div class="stack">' + (tr ? TREASURER : MINE).map(function (h) {
      return U.box({ title: h[0], body: h[1].map(function (p) {
        return '<div class="row"><div class="row-main"><div class="row-title">' + esc(p[0]) + '</div>' + p[1].map(function (s) { return '<div class="pm-src">' + I(SRC_ICON[s[0]], 16) + '<span>' + esc(s[1]) + '</span></div>'; }).join('') + '</div></div>';
      }).join('') });
    }).join('') + U.box({ title: 'Taken away', body: '<div class="row"><div class="row-main"><div class="row-title">Close events</div><div class="pm-src">' + I('sliders-horizontal', 16) + '<span>Executive board and Event organiser give it. Taken away by the override on ' + (tr ? 'Treasurer' : 'Secretary') + ', set by Diego Flores, Mar 2.</span></div></div></div>' }) + '</div>';
    var body = '<h1 class="t-page">' + (st.empty && !own ? 'Liam Patel’s permissions' : title) + '</h1><p class="t-small muted" style="margin-top:4px">' + sub + '</p><div style="margin-top:16px">' + summary + '</div>' + search + content;
    return { nav: own ? null : 'permissions', back: (own ? 'Your profile' : 'Permissions'), body: '<div class="pm-720">' + body + '</div>' };
  };

  /* ================= The hand-over task ================= */
  // st.who: incoming | outgoing | admin ; st.steps: 0-4 ; st.out: ticked ; st.mine: ticked ; st.done ; st.ended ; st.noAccount ; st.overlay: complete ; st.noOut: nobody leaves, so there's no outgoing side ('gone': the last one leaving has gone, and still knows the password ; 'alone': the same, and nobody holds it now)
  S.pmHandover = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), who = st.who || 'incoming', steps = st.steps == null ? 2 : +st.steps, done = st.done === true, ended = st.ended === true, acct = !st.noAccount, alone = st.noOut === 'alone', gone = st.noOut === 'gone' || alone, noOut = st.noOut === true || gone;
    if (done) steps = 4;
    var STEPS = [['Change the backup phone number', 'In the account’s Google settings, under Security. Use your own number.'], ['Change the backup email', 'Use your own email, not the outgoing holder’s.'], ['Turn on 2-Step Verification on your phone', 'Remove the outgoing holders’ phones.'], ['Change the password', 'Then the outgoing holders can’t sign in. Give the new one to Ethan Nguyen, in person.']];
    // Nobody leaves: the account isn't changing hands, so there's nothing to change or remove. Whoever holds it now shares the password.
    if (gone) { STEPS[1][1] = 'Use your own email.'; STEPS[2][1] = 'Remove the phone of anyone who no longer holds Treasurer' + (alone ? '.' : ', and leave Ethan Nguyen’s.'); STEPS[3][1] = 'Then anyone who no longer holds Treasurer can’t sign in.' + (alone ? '' : ' Give the new one to Ethan Nguyen, in person.'); }
    else if (noOut) { STEPS = [['Get the password from Ethan Nguyen', 'Then add your own phone to its 2-Step Verification, and leave the others as they are.']]; steps = Math.min(steps, 1); }
    var stepRows = STEPS.map(function (s, i) {
      var ok = i < steps, canTick = who === 'incoming' && !done && !ended;
      // An incoming holder ticks each step, and can untick it; everyone else reads the same list.
      return '<div class="pm-step' + (ok ? ' ok' : '') + '"' + (canTick ? ' data-act="rs:handover:steps:' + (ok ? i : i + 1) + '"' : '') + '>' + (canTick ? '<span class="cb' + (ok ? ' on' : '') + '" role="checkbox" tabindex="0" aria-checked="' + ok + '" aria-label="' + esc(s[0]) + '">' + (ok ? I('check', 16) : '') + '</span>' : I(ok ? 'circle-check' : 'circle', 20)) +
        '<div class="row-main"><div class="row-title">' + s[0] + '</div><div class="row-meta">' + (ok ? 'Done by Grace Liu, Mar ' + (9 + i) : s[1]) + '</div></div></div>';
    }).join('');
    var label = done ? U.lbl('done', 'Done') : ended ? U.lbl('done', 'Closed') : st.soon ? U.lbl('attention', 'Due soon') : U.lbl('', 'In progress');
    var sub = '<p class="t-small muted" style="margin-top:4px">' + TERM + ' to ' + NEXT + ' · due May 14</p>';
    var outTicked = st.out === true || done || (who === 'outgoing' && st.mine === true);
    var inTicked = done || (who === 'incoming' && st.mine === true);
    var tickRow = function (t, ticked, by, waiting) { return '<div class="pm-step' + (ticked ? ' ok' : '') + '">' + I(ticked ? 'circle-check' : 'circle', 20) + '<div class="row-main"><div class="row-title">' + t + '</div><div class="row-meta">' + (ticked ? 'Ticked off by ' + by : 'Waiting for ' + waiting) + '</div></div></div>'; };
    var accountBox = acct ? U.box({ title: noOut && !gone ? 'Get the position account' : 'First, take over the position account', body: '<div class="pm-note t-small muted"><span class="t-mono pm-addr">treasurer@aposdsu.org</span> · for ' + NEXT + '’s holders</div>' + (who === 'incoming' && !done && !ended && (!noOut || gone) ? '<div class="pm-pad">' + U.flash('info', 'Do these signed in to treasurer@aposdsu.org.', alone ? 'If nobody can give you its password, ask an admin for a new one.' : null) + '</div>' : '<div style="height:12px"></div>') + stepRows }) : '';
    var tickBox = U.box({ title: 'Hand it over', body: (noOut ? '' : tickRow('Outgoing holders', outTicked, 'Maya Chen, Mar 12', 'Maya Chen')) + tickRow('Incoming holders', inTicked, 'Grace Liu, Mar 12', 'Grace Liu') });
    var facts = U.box({ body: (noOut ? '' : U.fact('user', 'Outgoing <b class="strong">Maya Chen</b>')) + U.fact('user-check', 'Incoming <b class="strong">Grace Liu</b>') + (alone ? '' : U.fact('users', 'Ethan Nguyen holds Treasurer in both terms and keeps its permissions.')) });
    var flash = done ? U.flash('success', 'Hand-over done. Grace Liu has Treasurer’s permissions now.' + (noOut ? '' : ' Maya Chen’s have ended.'))
      : ended ? U.flash('info', TERM + ' ended before the hand-over was done. ' + (noOut ? 'Grace Liu’s permissions start on Aug 24.' : 'Maya Chen’s permissions ended on May 14; Grace Liu’s start on Aug 24.')) : '';
    var blocked = who === 'incoming' && steps < STEPS.length && acct;
    var mine = (who === 'incoming' && inTicked) || (who === 'outgoing' && outTicked);
    // What the last tick does, said before it's pressed.
    var does = done || ended || mine || who === 'admin' ? '' : who === 'outgoing' ? (st.inn === true ? 'Your Treasurer permissions end as soon as you tick.' : 'When Grace Liu has ticked too, your Treasurer permissions end.')
      : noOut ? 'You get Treasurer’s permissions as soon as you tick.' : st.out === true ? 'You get Treasurer’s permissions as soon as you tick, and Maya Chen’s end.' : 'When Maya Chen has ticked too, you get Treasurer’s permissions.';
    var doesP = does ? '<p class="t-small muted">' + does + '</p>' : '';
    if (does && !d) tickBox = tickBox.replace(/<\/section>$/, '<div class="pm-pad pm-does">' + doesP + '</div></section>');
    var action = function (sz, grow) {
      if (done || ended) return '';
      if (mine) return '<span class="t-small muted">You ticked it off. Waiting for ' + (who === 'incoming' ? 'Maya Chen' : 'Grace Liu') + '.</span>';
      if (who === 'admin') return U.btn('Complete it for them', { icon: 'user-check', size: sz, full: !grow && d, act: rs('handover', 'overlay', 'complete') });
      var b = U.btn('Tick off my part', { v: 'primary', size: sz, cls: grow ? 'grow' : '', full: !grow && d, disabled: blocked, act: who === 'incoming' && (st.out === true || noOut) ? 'rs:handover:done:true' : 'rs:handover:mine:true' });
      return b + (blocked ? '<span class="t-small muted pm-why">' + (noOut && !gone ? 'Get the position account first.' : 'Finish the account steps first.') + '</span>' : '');
    };
    var forThem = who !== 'admin' && !done && !ended && st.exec ? U.btn('Complete it for them', { v: 'invisible', icon: 'user-check', act: rs('handover', 'overlay', 'complete') }) : '';
    var main = '<h1 class="t-page">Hand over Treasurer</h1>' + sub + '<div class="labels" style="margin-top:8px">' + label + '</div>' + (flash ? '<div style="margin-top:16px">' + flash + '</div>' : '');
    // Tablet and desktop: two columns; tablets keep the action in the sticky action bar.
    var body = ctx.size !== 'phone'
      ? '<div class="detail"><div>' + main + '<div class="stack" style="margin-top:24px">' + accountBox + tickBox + '</div></div><div class="side">' + (d && action('lg') ? '<div style="display:flex;flex-direction:column;gap:8px">' + action('lg') + doesP + '</div>' : '') + facts + (forThem ? '<div>' + forThem + '</div>' : '') + '</div></div>'
      : main + '<div class="stack" style="margin-top:16px">' + facts + accountBox + tickBox + '</div>' + (forThem ? '<div style="margin-top:16px">' + forThem + '</div>' : '');
    var ov = st.overlay === 'complete' ? confirm(ctx, noOut ? 'Complete the hand-over without Grace Liu?' : 'Complete the hand-over without Maya Chen?', noOut ? 'Grace Liu gets Treasurer’s permissions now, before ' + NEXT + ' starts. Nobody loses theirs. This is recorded in the audit log.' : 'Maya Chen loses Treasurer’s permissions now, and Grace Liu gets them, before ' + NEXT + ' starts. This is recorded in the audit log.',
      steps < 4 && acct && (!noOut || gone) ? U.flash('attention', 'The account steps aren’t all done, so ' + (gone ? 'someone who no longer holds Treasurer' : 'the outgoing holders') + ' may still be able to sign in to treasurer@aposdsu.org.') : '',
      function (sz) { return U.btn('Complete hand-over', { v: 'primary', size: sz, act: 'rs:handover:done:true' }); }) : '';
    var bar = d || done || ended ? null : action('bar', true);
    return { nav: 'tasks', back: 'Requirements', body: body, actionBar: bar, overlay: ov, toast: st.toast };
  };

  var NAMES = { 'groups-assign': 'pmAssign', groups: 'pmGroups', group: 'pmGroup', position: 'pmPosition', permissions: 'pmPermissions', role: 'pmRole', 'grant-form': 'pmGrantForm', 'my-permissions': 'pmMine', handover: 'pmHandover' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
