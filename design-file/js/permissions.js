/* Groups, positions and permissions, as proposed in PR #168 (DESIGN.md › Layout › Groups, positions and permissions).
   #75 groups and positions, #77 roles and grants, #78 admins, #83 overrides, #84 where permissions come from, #85 proposals,
   #86 next term's holders and position accounts, #92 hand-overs. Every name, address, date and amount is placeholder data.
   In the demo, buttons marked rs:<route>:<key>:<value> change that screen's state (demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  // Lucide icons this file needs that icons.js doesn't carry (ISC licence, copied from lucide icons/*.svg).
  window.ICONS['id-card'] = '<path d="M16 10h2" /><path d="M16 14h2" /><path d="M6.17 15a3 3 0 0 1 5.66 0" /><circle cx="9" cy="11" r="2" /><rect x="2" y="5" width="20" height="14" rx="2" />';
  window.ICONS['user-check'] = '<path d="m16 11 2 2 4-4" /><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />';
  window.ICONS['circle'] = '<circle cx="12" cy="12" r="10" />';
  window.ICONS['clipboard-check'] = '<rect width="8" height="4" x="8" y="2" rx="1" ry="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="m9 14 2 2 4-4" />';

  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var M = function (id) { return D.member(id); };
  var nm = function (id) { return U.name(M(id)); };
  var rs = function (route, key, val) { return 'rs:' + route + ':' + key + ':' + val; };
  function head(ctx, title, sub, action) {
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
  }
  // A list page's primary action: green in the header on desktop; an icon button (icon given) or a full-width default button under the title on phones.
  function listAction(ctx, text, o) {
    o = o || {};
    if (isD(ctx)) return { head: U.btn(text, { v: 'primary', size: 'lg', act: o.act, go: o.go }), under: '' };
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
  function lastAdminFlash() { return U.flash('danger', 'HQ can’t do this. Diego Flores is the only person who can change permissions.', 'Make someone else an admin first.'); }
  function pickerField(label, ph, o) {
    o = o || {};
    return U.field({ label: label, hint: o.hint, input: (o.chosen ? '<div class="inp pm-pick-one">' + o.chosen + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear', size: 'md', cls: 'clear' }) + '</div>' : U.input({ icon: 'search', ph: ph, state: o.err ? 'error' : '' })) + (o.after || ''), err: o.err });
  }
  function chose(lead, name) { return '<span class="pm-chose">' + lead + '<span>' + esc(name) + '</span></span>'; }

  /* ---------------- Data (placeholder) ---------------- */
  var TERM = 'Spring 2027', NEXT = 'Fall 2027';
  var GROUPS = [
    { id: 'exec', name: 'Executive Board', exec: true, pos: [['President', ['df']], ['VP Service', ['pr']], ['VP Fellowship', ['hp']], ['VP Leadership', ['am']], ['Secretary', ['ak']], ['Treasurer', ['mc', 'en'], true], ['Parliamentarian', ['mb']], ['Historian', ['jl']]] },
    { id: 'fellowship', name: 'Fellowship Committee', pos: [['Fellowship Chair', ['sg']], ['Social Lead', ['nw', 'gl']]] },
    { id: 'membership', name: 'Membership Committee', pos: [['Pledge Educator', ['en']], ['Recruitment Chair', ['gl']]] },
    { id: 'service', name: 'Service Committee', pos: [['Service Chair', ['sg']], ['Project Lead', ['nw', 'gl']], ['Publicity', []], ['Campus Liaison', ['ak']]] }
  ];
  function holders(g) { var s = {}; g.pos.forEach(function (p) { p[1].forEach(function (x) { s[x] = 1; }); }); return Object.keys(s).length; }
  var PERMS = [
    ['Members', ['Invite and import members', 'Edit member details', 'Remove members', 'Delete an account', 'Force a password reset', 'Download member details']],
    ['Events', ['Create events', 'Close events', 'Share calendars']],
    ['Requirements and credit', ['Set requirements', 'Add credit by hand']],
    ['Tasks', ['Create tasks', 'Approve form answers']],
    ['Money', ['Manage dues and fees', 'Waive dues', 'Manage the ledger']],
    ['Telling people things', ['Send announcements', 'Email a group', 'Manage shared files']],
    ['Chapter', ['Manage groups and positions', 'Change permissions', 'Manage feature switches', 'See the audit log', 'Change chapter settings', 'Add menu links']]
  ];
  var ROLES = [
    { id: 'executive', name: 'Executive board', n: 14, grants: 1, perms: ['Create events', 'Close events', 'Set requirements', 'Add credit by hand', 'Create tasks', 'Approve form answers', 'Delete an account', 'Download member details', 'Send announcements', 'Email a group', 'Manage shared files', 'Remove members', 'Edit member details', 'Force a password reset'] },
    { id: 'organiser', name: 'Event organiser', n: 2, grants: 3, perms: ['Create events', 'Close events'] },
    { id: 'money', name: 'Treasurer money', n: 4, grants: 1, perms: ['Manage dues and fees', 'Waive dues', 'Manage the ledger'] },
    { id: 'members', name: 'Members', n: 1, grants: 2, perms: ['Send announcements'] }
  ];
  // [role, kind, to, term, approver]
  var GRANTS = [
    ['Executive board', 'Group', 'Executive Board', TERM, null, 'users'],
    ['Event organiser', 'Group', 'Executive Board', TERM, null, 'users'],
    ['Event organiser', 'Position', 'Service Chair', TERM, null, 'briefcase'],
    ['Event organiser', 'Given to', 'Alex Kim', TERM, 'Diego Flores', 'ak'],
    ['Treasurer money', 'Position', 'Treasurer', TERM, null, 'briefcase'],
    ['Members', 'Account type', 'Active', TERM, 'President', 'id-card']
  ];
  function grantTo(g) { return g[1] === 'Given to' ? 'Given to ' + g[2] : g[1] + ': ' + g[2]; }
  function grantLead(g, size) { return g[5].length === 2 ? U.av(g[5], size) : U.av(null, size, { icon: g[5] }); }

  /* ================= Groups and positions (#75) ================= */
  // st.empty, st.noExec, st.loading, st.failed, st.overlay: group-form
  S.pmGroups = function (ctx, st) {
    st = st || {};
    var a = listAction(ctx, 'New group', { icon: 'plus', act: rs('groups', 'overlay', 'group-form') });
    var body = head(ctx, 'Groups and positions', null, a.head) + a.under +
      '<p class="t-small muted pm-term"><b class="strong">' + TERM + '</b> · holders shown for this term</p>';
    if (st.failed) return { nav: 'groups', body: body + U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) };
    if (st.noExec) body += U.flash('attention', 'No group is marked as the executive board, so nobody is an officer yet. <a href="#" data-act="' + rs('group', 'overlay', 'group-form') + '">Choose a group</a>') + '<div style="height:16px"></div>';
    if (st.loading) body += U.box({ body: U.skelRows(3) });
    else if (st.empty) body += U.box({ body: U.empty({ icon: 'network', title: 'No groups yet', text: 'Make a group for each part of the chapter, such as the Executive Board or a committee.', btn: U.btn('New group', { v: 'primary', size: bsz(ctx), act: rs('groups', 'overlay', 'group-form') }) }) });
    else body += U.box({ body: GROUPS.map(function (g) {
      return U.row({ title: esc(g.name) + (g.exec && !st.noExec ? ' ' + U.lbl('', 'Executive board') : ''), meta: g.pos.length + ' positions · ' + holders(g) + ' holders', link: true, act: rs('group', 'id', g.id) });
    }).join('') });
    var overlay = st.overlay === 'group-form' ? groupForm(ctx, {}) : '';
    return { nav: 'groups', body: body, overlay: overlay, toast: st.toast };
  };
  function groupForm(ctx, o) {
    var body = '<div class="form">' + U.field({ label: 'Name', inp: { value: o.name || '', ph: 'Such as Service Committee', state: o.name ? '' : 'focus' } }) +
      '<div class="field">' + U.check(!!o.exec, 'This is the executive board', 'Holders of its positions this term are officers. Only one group can be the executive board.', o.execAct) + '</div></div>';
    return SCR.modal(ctx, { title: o.name ? 'Edit group' : 'New group', body: body, foot: foot(ctx, function (sz) { return U.btn(o.name ? 'Save changes' : 'Create group', { v: 'primary', size: sz, act: o.saveAct || 'toast:Saved.' }); }), stack: true });
  }

  // A group's page. st.id, st.overlay: edit | exec | delete | new-position, st.execOn (form ticked)
  S.pmGroup = function (ctx, st) {
    st = st || {};
    var g = GROUPS.filter(function (x) { return x.id === (st.id || 'exec'); })[0] || GROUPS[0], d = isD(ctx);
    var rows = g.pos.map(function (p) {
      return U.row({ title: esc(p[0]), meta: p[1].length ? esc(p[1].map(nm).join(', ')) : 'No one this term', right: p[2] ? U.lbl('', 'Next term') : '', link: true, act: rs('position', 'id', p[0]) });
    }).join('');
    var posBox = U.box({ title: 'Positions', counter: g.pos.length, body: rows || U.emptyRow('No positions yet.') });
    var facts = U.box({ body: U.fact('briefcase', g.pos.length + ' positions') + U.fact('users', holders(g) + ' holders in ' + TERM) + U.fact('user', 'Created by <b class="strong">Diego Flores</b>, Dec 10') });
    var sub = '<p class="t-small muted" style="margin-top:4px">' + (g.exec ? 'Holders of its positions this term are officers.' : 'Its positions don’t make anyone an officer.') + '</p>';
    var title = '<h1 class="t-page">' + esc(g.name) + '</h1>' + (g.exec ? '<div class="labels" style="margin-top:8px">' + U.lbl('', 'Executive board') + '</div>' : '') + sub;
    var newPos = function (sz, cls) { return U.btn('New position', { v: 'primary', size: sz, cls: cls, full: d, act: rs('group', 'overlay', 'new-position') }); };
    var body;
    if (d) {
      body = '<div class="detail"><div>' + title + '<div style="margin-top:24px">' + posBox + '</div></div><div class="side">' + newPos('lg') + facts +
        '<div>' + U.btn('Edit group', { v: 'invisible', icon: 'pencil', act: rs('group', 'overlay', 'edit') }) + (g.exec ? '' : U.btn('Delete group', { v: 'invisible', icon: 'trash-2', cls: 'danger-text', act: rs('group', 'overlay', 'delete') })) + '</div></div></div>';
    } else {
      body = title + '<div class="btn-row" style="margin-top:16px">' + U.btn('Edit group', { icon: 'pencil', act: rs('group', 'overlay', 'edit') }) + (g.exec ? '' : U.btn('Delete group', { icon: 'trash-2', cls: 'danger-text', act: rs('group', 'overlay', 'delete') })) + '</div>' +
        '<div class="stack" style="margin-top:16px">' + facts + posBox + '</div>';
    }
    var ov = '';
    if (st.overlay === 'new-position') ov = SCR.modal(ctx, { title: 'New position', body: U.field({ label: 'Name', hint: 'Such as Treasurer or Service Chair. HQ never reads anything into the name.', inp: { state: 'focus', ph: '' } }), foot: foot(ctx, function (sz) { return U.btn('Add position', { v: 'primary', size: sz, act: 'rs:position:id:Treasurer' }); }), stack: true });
    if (st.overlay === 'edit') ov = groupForm(ctx, { name: g.name, exec: g.exec || st.execOn, execAct: g.exec ? null : rs('group', 'execOn', !st.execOn), saveAct: g.exec || !st.execOn ? 'close-overlay' : rs('group', 'overlay', 'exec') });
    if (st.overlay === 'exec') ov = confirm(ctx, 'Make ' + g.name + ' the executive board?', 'Officers are whoever holds an executive board position this term.',
      U.box({ body: U.row({ title: '8 people stop being officers', meta: 'Diego Flores, Priya Raman, Hannah Park and 5 more', link: true }) + U.row({ title: '4 people become officers', meta: 'Sofia Garcia, Noah Williams, Grace Liu, Alex Kim', link: true }) }),
      function (sz) { return U.btn('Make it the executive board', { v: 'primary', size: sz, act: 'toast:' + g.name + ' is now the executive board.' }); });
    if (st.overlay === 'delete') ov = g.exec
      ? confirm(ctx, 'Delete ' + g.name + '?', 'This group is the executive board, so it can’t be deleted while it’s marked.', U.flash('info', 'Mark another group as the executive board first.'), function (sz) { return U.btn('Delete group', { v: 'danger', size: sz, disabled: true }); })
      : confirm(ctx, 'Delete ' + g.name + '?', 'Its ' + g.pos.length + ' positions go with it. Their holders lose what those positions give them now. Past terms’ records keep them.', U.box({ body: U.row({ title: g.pos.length + ' positions · ' + holders(g) + ' holders · 2 grants' }) }), function (sz) { return U.btn('Delete group', { v: 'danger', size: sz, act: 'toast:Deleted ' + g.name + '.' }); });
    return { nav: 'groups', back: d ? null : 'Groups and positions', body: body, actionBar: d ? null : newPos('bar', 'grow'), overlay: ov, toast: st.toast };
  };

  /* ================= A position's page (#75, #83, #86, #92) ================= */
  // st.view: admin | holder ; st.next: set | none | noterm ; st.account: set | none ; st.handover: progress | done | none ; st.overlay ; st.transitions: off
  S.pmPosition = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), admin = st.view !== 'holder', next = st.next || 'set', acct = st.account || 'set', ho = st.handover || (next === 'set' ? 'progress' : 'none');
    var name = 'Treasurer';
    var hRow = function (id, meta) { return U.row({ lead: U.av(id, 32), title: esc(nm(id)), meta: meta, right: admin ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + nm(id), size: bsz(ctx), act: rs('position', 'overlay', 'remove-holder') }) : '' }); };
    var now = U.box({ title: TERM + ' holders', counter: 2, aside: '<span class="tnum">Jan 20 to May 22</span>', body: hRow('mc') + hRow('en', next === 'set' ? 'Also holds it in ' + NEXT : null) + (admin ? linkRow('Add holders', 'plus', rs('position', 'overlay', 'picker')) : '') });
    var nextLine = st.transitions === 'off' ? 'They get the position’s permissions on Aug 24. ' + TERM + ' holders keep theirs until May 22.' : 'They get the position’s permissions when the hand-over is done, or on Aug 24.';
    var nextBody;
    if (next === 'noterm') nextBody = '<div class="row-empty">' + NEXT + ' isn’t set up yet.' + (admin ? ' <a href="#" data-go="chapter">Add it in Chapter settings, under Terms</a>' : '') + '</div>';
    else nextBody = '<div class="pm-note t-small muted">' + nextLine + '</div>' + (next === 'set' ? hRow('gl') + hRow('en', 'Also holds it in ' + TERM) : U.emptyRow('No one holds this position in ' + NEXT + '.')) + (admin ? linkRow('Add holders', 'plus', rs('position', 'overlay', 'picker-next')) : '');
    var nextBox = U.box({ title: NEXT + ' holders', counter: next === 'set' ? 2 : null, aside: next === 'noterm' ? '' : 'From Aug 24', body: nextBody });
    var hoBox = '';
    if (ho !== 'none' && st.transitions !== 'off') {
      var done = ho === 'done';
      hoBox = U.box({ head: '<h2 class="t-section">Hand-over to ' + NEXT + '</h2>' + (done ? U.lbl('done', 'Done') : st.fresh ? U.lbl('', 'Not started') : U.lbl('', 'In progress')), body:
        (done ? U.row({ title: 'Done Mar 21', meta: 'Grace Liu has Treasurer’s permissions now. Maya Chen’s have ended.' }) :
          U.row({ title: 'Account steps', meta: '2 of 4 done' }) + U.row({ title: 'Outgoing', meta: 'Waiting for Maya Chen' }) + U.row({ title: 'Incoming', meta: 'Waiting for Grace Liu' })) +
        linkRow('Open the hand-over task', 'list-checks', rs('handover', 'who', admin ? 'admin' : 'incoming')) +
        (admin && !done ? '<div class="pm-pad">' + U.btn('Complete it for them', { icon: 'user-check', size: bsz(ctx), act: rs('handover', 'overlay', 'complete') }) + '</div>' : '') });
    }
    var acctBody = acct === 'set'
      ? U.fact('mail', '<span class="t-mono">treasurer@aposdsu.org</span>', 'Shared by everyone holding Treasurer. Its password and recovery details change at each hand-over.', { second2: admin && !d ? '<div class="pm-acct-change">' + U.btn('Change', { size: 'md', act: rs('position', 'overlay', 'account') }) + '</div>' : null, tail: U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy address', size: bsz(ctx), act: 'toast:Copied.' }) + (admin && d ? U.btn('Change', { size: 'sm', act: rs('position', 'overlay', 'account') }) : '') })
      : '<div class="row-empty">No chapter Google account for this position.</div>' + (admin ? '<div class="pm-pad" style="padding-top:0">' + U.btn('Set an account', { size: bsz(ctx), act: rs('position', 'overlay', 'account-new') }) + '</div>' : '');
    var acctBox = U.box({ title: 'Position account', body: acctBody, cls: 'pm-acct' });
    var ovs = st.overrides === 'none' ? [] : [['Create events', 'Taken away', 'minus', 'Mar 2'], ['Email a group', 'Added', 'plus', 'Feb 18']];
    var permBox = U.box({ title: 'What this position can do', body: '<div class="pick-h">From roles</div>' +
      U.row({ title: 'Executive board', meta: 'Group: Executive Board · ' + TERM, link: true, act: rs('role', 'id', 'executive') }) +
      U.row({ title: 'Event organiser', meta: 'Group: Executive Board · ' + TERM, link: true, act: rs('role', 'id', 'organiser') }) +
      U.row({ title: 'Treasurer money', meta: 'Position: Treasurer · ' + TERM, link: true, act: rs('role', 'id', 'money') }) +
      '<div class="pick-h">Overrides</div>' + (ovs.length ? ovs.map(function (o) {
        return '<div class="row"><div class="row-main"><div class="row-title">' + esc(o[0]) + '</div><div class="row-meta">Set by Diego Flores, ' + o[3] + '</div></div><div class="pm-ov-r">' + U.lbl('', o[1], o[2]) + (admin ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove override: ' + o[0], size: bsz(ctx), act: 'toast:Override removed.' }) : '') + '</div></div>';
      }).join('') : U.emptyRow('No overrides.')) + (admin ? linkRow('Add an override', 'plus', rs('position', 'overlay', 'override')) : '') });
    var sub = '<p class="t-small muted" style="margin-top:4px"><a href="#" data-act="' + rs('group', 'id', 'exec') + '">Executive Board</a> · makes its holders officers</p>';
    var secondary = function (inv) { return admin ? U.btn('Rename', { v: inv ? 'invisible' : null, icon: 'pencil' }) + U.btn('Delete position', { v: inv ? 'invisible' : null, icon: 'trash-2', cls: 'danger-text', act: rs('position', 'overlay', 'delete') }) : ''; };
    var boxes = '<div class="stack" style="margin-top:' + (d ? 24 : 16) + 'px">' + now + nextBox + hoBox + acctBox + permBox + '</div>';
    var facts = U.box({ body: U.fact('users', '2 holders this term') + U.fact('calendar-days', next === 'set' ? '2 holders next term' : 'No one next term yet') + U.fact('user', 'Created by <b class="strong">Diego Flores</b>, Dec 10') });
    var body = d
      ? '<div class="detail"><div><h1 class="t-page">' + name + '</h1>' + sub + boxes + '</div><div class="side">' + facts + (admin ? '<div>' + secondary(true) + '</div>' : '') + '</div></div>'
      : '<h1 class="t-page">' + name + '</h1>' + sub + (admin ? '<div class="btn-row" style="margin-top:16px">' + secondary(false) + '</div>' : '') + boxes;
    return { nav: 'groups', back: d ? null : 'Executive Board', body: body, overlay: positionOverlay(ctx, st), toast: st.toast };
  };
  function positionOverlay(ctx, st) {
    var o = st.overlay;
    if (!o) return '';
    if (o === 'remove-holder') return confirm(ctx, 'Remove Maya Chen from Treasurer?', 'They lose what Treasurer gives them now. Past records keep that they held it in ' + TERM + '.', '', function (sz) { return U.btn('Remove', { v: 'danger', size: sz, act: 'toast:Removed Maya Chen from Treasurer.' }); });
    if (o === 'delete') return confirm(ctx, 'Delete Treasurer?', 'Its holders lose what Treasurer gives them now, and its grants and overrides go. Past terms’ records keep the position.',
      U.box({ body: U.row({ title: '2 holders', meta: 'Maya Chen, Ethan Nguyen' }) + U.row({ title: '2 grants', meta: 'Treasurer money, Event organiser' }) + U.row({ title: '1 override', meta: 'Create events, taken away' }) }),
      function (sz) { return U.btn('Delete position', { v: 'danger', size: sz, act: 'toast:Deleted Treasurer.' }); });
    if (o === 'account' || o === 'account-new' || o === 'account-err') {
      var err = o === 'account-err';
      var body = U.field({ label: 'Chapter Google account', hint: 'An address in the chapter’s Google Workspace (@aposdsu.org).', inp: { value: err ? 'treasurer.apo@gmail.com' : o === 'account' ? 'treasurer@aposdsu.org' : '', ph: 'name@aposdsu.org', state: err ? 'error' : 'focus' }, err: err ? 'Use an @aposdsu.org address. HQ can’t use accounts outside the chapter’s Google Workspace.' : null });
      var f = isD(ctx)
        ? (o === 'account' ? U.btn('Remove account', { v: 'invisible', cls: 'danger-text pm-left' }) : '') + U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save', { v: 'primary', act: err ? 'toast:Saved.' : rs('position', 'overlay', 'account-err') })
        : U.btn('Save', { v: 'primary', size: 'lg', act: err ? 'toast:Saved.' : rs('position', 'overlay', 'account-err') }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }) + (o === 'account' ? U.btn('Remove account', { v: 'invisible', size: 'lg', cls: 'danger-text pm-left' }) : '');
      return SCR.modal(ctx, { title: 'Position account', body: body, foot: f, stack: true });
    }
    if (o === 'override' || o === 'override-chosen' || o === 'override-err' || o === 'override-last') {
      var chosen = o !== 'override' && o !== 'override-err', last = o === 'override-last';
      var b = U.field({ label: 'Permission', inp: { value: chosen ? (last ? 'Change permissions' : 'Create events') : '', ph: 'Choose a permission', select: true, state: o === 'override-err' ? 'error' : '' }, err: o === 'override-err' ? 'Choose a permission.' : null }) +
        '<div class="field"><div class="f-label">What it does</div>' + U.segs([['Add it', 'plus'], ['Take it away', 'minus']], chosen ? 1 : -1, { alwaysIcon: true, aria: 'What it does' }) +
        (o === 'override-err' ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose whether it adds or takes away.</span></div>' : '') + '</div>' +
        (chosen && !last ? '<p class="t-small muted" style="margin-top:8px">Treasurer’s 2 holders won’t be able to create events, even though Executive Board’s role gives it.</p>' : '') +
        (last ? lastAdminFlash() : '');
      return SCR.modal(ctx, { title: 'Add an override', body: '<div class="form">' + b + '</div>', foot: foot(ctx, function (sz) { return U.btn('Add override', { v: 'primary', size: sz, act: o === 'override' ? rs('position', 'overlay', 'override-err') : o === 'override-err' ? rs('position', 'overlay', 'override-chosen') : last ? null : 'toast:Override added.' }); }), stack: true });
    }
    if (o === 'picker' || o === 'picker-next') {
      var rows = ['gl', 'hp', 'sg', 'nw'].map(function (id, i) { return '<div class="pick-row">' + '<span class="cb' + (i === 0 ? ' on' : '') + '" role="checkbox" aria-checked="' + (i === 0) + '">' + (i === 0 ? I('check', 16) : '') + '</span>' + U.av(id, isD(ctx) ? 24 : 32) + '<div class="row-main"><div class="row-title">' + esc(nm(id)) + '</div><div class="row-meta">' + esc(M(id).type + ' · ' + M(id).cls) + '</div></div></div>'; }).join('');
      var pb = U.input({ icon: 'search', value: '', ph: 'Search members', state: 'focus' }) + '<div class="box pm-pick-list"><div class="pick-h">Members</div>' + rows + '</div>';
      var addTo = o === 'picker-next' ? NEXT : TERM;
      return SCR.modal(ctx, { title: 'Add holders for ' + addTo, body: pb, foot: isD(ctx) ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Add 1 holder', { v: 'primary', act: 'toast:Added Grace Liu. The hand-over task is on both terms’ holders’ task lists.' }) : '<span class="t-small muted grow" style="align-self:center">1 chosen</span>' + U.btn('Done', { v: 'primary', size: 'lg', act: 'toast:Added Grace Liu. The hand-over task is on both terms’ holders’ task lists.' }) });
    }
    return '';
  }

  /* ================= Permissions: roles, grants, admins (#77, #78) ================= */
  // st.tab: roles | grants | admins ; st.only (one admin) ; st.overlay: add-admin | remove-admin | grant | remove-grant | lastadmin
  S.pmPermissions = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'roles', d = isD(ctx);
    var actions = { roles: ['New role', rs('role', 'id', 'new')], grants: ['Grant a role', rs('grant-form', 'errors', false)], admins: ['Add an admin', rs('permissions', 'overlay', 'add-admin')] }[tab];
    var a = listAction(ctx, actions[0], { act: actions[1] });
    var look = '<div class="pm-look">' + pickerField('See where someone’s permissions come from', 'Search members') + '</div>';
    var tabs = U.tabs([{ t: 'Roles', n: ROLES.length + 1, cur: tab === 'roles', act: rs('permissions', 'tab', 'roles') }, { t: 'Grants', n: GRANTS.length, cur: tab === 'grants', act: rs('permissions', 'tab', 'grants') }, { t: 'Admins', n: st.only ? 1 : 3, cur: tab === 'admins', act: rs('permissions', 'tab', 'admins') }], 'bleed');
    var content;
    if (tab === 'roles') {
      content = U.box({ body: U.row({ lead: U.av(null, d ? 24 : 32, { icon: 'shield' }), title: 'Admin ' + U.lbl('', 'Built in'), meta: 'Every permission · given by name, no term', link: true, act: rs('role', 'id', 'admin') }) +
        ROLES.map(function (r) { return U.row({ lead: U.av(null, d ? 24 : 32, { icon: 'key-round' }), title: esc(r.name), meta: r.perms.length + (r.perms.length === 1 ? ' permission' : ' permissions') + ' · granted ' + r.grants + (r.grants === 1 ? ' time' : ' times'), link: true, act: rs('role', 'id', r.id) }); }).join('') });
    } else if (tab === 'grants') {
      var term = '<div class="pm-term-sel">' + U.input({ value: st.term || TERM, select: true }) + '</div>';
      if (st.term === NEXT) content = term + U.box({ body: U.emptyRow('No grants in ' + NEXT + '.') });
      else if (d) {
        content = term + U.box({ body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Role</th><th>Given to</th><th>Term</th><th>Approval</th><th><span class="sr-only">Remove</span></th></tr></thead><tbody>' +
          GRANTS.map(function (g) { return '<tr><td class="strong nw">' + esc(g[0]) + '</td><td><span class="who">' + grantLead(g, 24) + '<span>' + esc(g[2]) + ' <span class="t-small muted">' + (g[1] === 'Given to' ? 'Member' : g[1]) + '</span></span></span></td><td class="nw">' + g[3] + '</td><td>' + (g[4] ? '<div>' + U.lbl('', 'Needs approval') + '</div><div class="t-small muted" style="margin-top:4px">' + esc(g[4]) + '</div>' : '') + '</td><td class="r">' + U.btn('', { v: 'icon', icon: 'x', aria: 'Remove grant: ' + g[0] + ' to ' + g[2], size: 'md', act: rs('permissions', 'overlay', 'remove-grant') }) + '</td></tr>'; }).join('') + '</tbody></table></div>' });
      } else {
        content = term + U.box({ body: GRANTS.map(function (g) { return U.row({ lead: grantLead(g, 32), title: esc(g[0]), meta: esc(grantTo(g) + ' · ' + g[3]), extra: g[4] ? '<div class="labels row-labels">' + U.lbl('', 'Needs approval') + '</div>' : '', link: true, act: rs('permissions', 'overlay', 'grant') }); }).join('') });
      }
    } else {
      var admins = st.only ? [['df', 'Dec 10, 2026', 'the system admin']] : [['df', 'Dec 10, 2026', 'the system admin'], ['hp', 'Jan 14, 2027', 'Diego Flores'], ['bc', 'Jan 14, 2027', 'Diego Flores']];
      content = U.box({ title: 'Admins', counter: admins.length, body: '<div class="pm-note t-small muted">Admins can change everyone’s permissions. The role has no term, and hand-overs never change it.</div>' +
        admins.map(function (x) { return U.row({ lead: U.av(x[0], 32), title: esc(nm(x[0])), meta: 'Admin since ' + x[1] + ' · added by ' + x[2], right: st.only ? '' : U.btn('Remove', { size: d ? 'sm' : 'md', act: rs('permissions', 'overlay', x[0] === 'df' ? 'lastadmin' : 'remove-admin') }) }); }).join('') }) +
        (st.only ? '<p class="t-small muted" style="margin-top:8px">Diego Flores is the only admin. Add another admin before removing them.</p>' : '');
    }
    var body = head(ctx, 'Permissions', null, a.head) + a.under + look + tabs + '<div style="margin-top:16px">' + content + '</div>';
    var ov = '';
    if (st.overlay === 'add-admin') ov = SCR.modal(ctx, { title: 'Add an admin', body: pickerField('Person', 'Search everyone with an HQ account', { hint: 'Officers, members and alumni can all be admins.', chosen: st.chosen ? chose(U.av('mb', 24), 'Marcus Brown') : null }) + (st.chosen ? '' : '<div class="box pm-pick-list" style="margin-top:8px"><div class="pick-h">Members</div>' + ['mb', 'nw', 'ns'].map(function (id) { return '<div class="pick-row" data-act="rs:permissions:chosen:true">' + U.av(id, d ? 24 : 32) + '<div class="row-main"><div class="row-title">' + esc(nm(id)) + '</div><div class="row-meta">' + (M(id).type === 'Alum' ? 'Alum' : M(id).type + ' · ' + M(id).cls) + '</div></div></div>'; }).join('') + '</div>'), foot: foot(ctx, function (sz) { return U.btn('Make admin', { v: 'primary', size: sz, act: 'toast:Marcus Brown is now an admin.', disabled: !st.chosen }); }), stack: true });
    if (st.overlay === 'remove-admin') ov = confirm(ctx, 'Remove Hannah Park as an admin?', 'They lose every admin permission now. Anything else they’ve been granted stays. This is recorded in the audit log.', '', function (sz) { return U.btn('Remove admin', { v: 'danger', size: sz, act: 'toast:Hannah Park is no longer an admin.' }); });
    if (st.overlay === 'lastadmin') ov = SCR.modal(ctx, { title: 'Remove Diego Flores from the chapter?', body: '<p>They lose access to HQ now. Their records stay in the chapter’s history.</p><div style="margin-top:16px">' + lastAdminFlash() + '</div>', foot: foot(ctx, function (sz) { return U.btn('Remove from chapter', { v: 'danger', size: sz, disabled: true }); }), stack: true });
    if (st.overlay === 'remove-grant') ov = confirm(ctx, 'Remove this grant?', 'The 9 people it covers lose its permissions on their next action, unless another grant gives them the same ones.', U.box({ body: U.row({ lead: U.av(null, 32, { icon: 'users' }), title: 'Event organiser', meta: 'Group: Executive Board · ' + TERM + ' · covers 9 members' }) }), function (sz) { return U.btn('Remove grant', { v: 'danger', size: sz, act: 'toast:Grant removed.' }); });
    if (st.overlay === 'grant') ov = SCR.modal(ctx, { title: 'Event organiser', body: U.box({ body: U.fact('user', 'Given to <b class="strong">Alex Kim</b>', 'Covers 1 member') + U.fact('calendar-days', TERM, 'Ends with the term') + U.fact('user-check', 'Needs approval from <b class="strong">Diego Flores</b>') }), foot: isD(ctx) ? U.btn('Close', { act: 'close-overlay' }) + U.btn('Remove grant', { v: 'danger', act: rs('permissions', 'overlay', 'remove-grant') }) : U.btn('Remove grant', { v: 'danger', size: 'lg', act: rs('permissions', 'overlay', 'remove-grant') }) + U.btn('Close', { size: 'lg', act: 'close-overlay' }), stack: true });
    return { nav: 'permissions', body: body, overlay: ov, toast: st.toast };
  };

  // A role's page (form page). st.id: organiser | new | admin ; st.errors ; st.overlay: save | delete
  S.pmRole = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), id = st.id || 'organiser';
    if (id === 'admin') {
      return { nav: 'permissions', back: d ? null : 'Permissions', width: 'form', body: '<h1 class="t-page">Admin</h1><div class="labels" style="margin-top:8px">' + U.lbl('', 'Built in') + '</div><p style="margin-top:16px">Admins have every permission. The role is given by name on the Admins tab and has no term.</p><p style="margin-top:8px"><a href="#" data-act="' + rs('permissions', 'tab', 'admins') + '">Go to Admins</a></p>' };
    }
    var r = id === 'new' ? { name: '', perms: [] } : ROLES.filter(function (x) { return x.id === id; })[0] || ROLES[1], fresh = id === 'new';
    var errs = st.errors === true || st.errors === 'true';
    var sections = PERMS.map(function (p) {
      return '<div class="form-section pm-perm-sec"><div class="pm-sec-h"><h2 class="t-section">' + esc(p[0]) + '</h2><a href="#" class="t-small">Choose all</a></div>' +
        p[1].map(function (x) { return U.check(r.perms.indexOf(x) >= 0, x); }).join('') + '</div>';
    }).join('');
    var form = '<div class="form">' + U.field({ label: 'Name', hint: 'Such as Event organiser or Money team.', inp: { value: r.name, state: errs ? 'error' : '' }, err: errs ? 'Give the role a name.' : null }) +
      '<div class="field"><div class="f-label">Permissions</div><div class="f-hint">' + r.perms.length + ' chosen</div>' + (errs ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose at least one permission.</span></div>' : '') + '</div>' + sections + '</div>';
    var granted = fresh ? '' : '<div style="margin-top:32px">' + U.box({ title: 'Granted to', counter: 3, body: GRANTS.filter(function (g) { return g[0] === r.name; }).concat(r.name === 'Event organiser' ? [] : []).map(function (g) { return U.row({ lead: grantLead(g, 32), title: esc(grantTo(g)), meta: g[3] + (g[4] ? ' · needs approval from ' + g[4] : '') }); }).join('') + linkRow('Grant this role', 'plus', rs('grant-form', 'errors', false)) }) + '</div>';
    var green = function (sz, cls) { return U.btn(fresh ? 'Create role' : 'Save changes', { v: 'primary', size: sz, cls: cls, act: fresh ? rs('role', 'errors', true) : rs('role', 'overlay', 'save') }); };
    var del = fresh ? '' : '<div style="margin-top:24px">' + U.btn('Delete role', { v: 'invisible', icon: 'trash-2', cls: 'danger-text', size: bsz(ctx), act: rs('role', 'overlay', 'delete') }) + '</div>';
    var footBtns = d ? '<div class="btn-row" style="margin-top:24px">' + green('md') + U.btn('Cancel', { v: 'invisible' }) + '</div>' : '';
    var body = '<h1 class="t-page set-h1">' + (fresh ? 'New role' : esc(r.name)) + '</h1>' + form + footBtns + granted + del;
    var ov = '';
    if (st.overlay === 'save') ov = confirm(ctx, 'Save changes to ' + r.name + '?', 'It’s granted 3 times, covering 14 people. They get these changes on their next action.', U.box({ body: U.row({ title: 'Adds: Share calendars' }) }), function (sz) { return U.btn('Save changes', { v: 'primary', size: sz, act: 'toast:Saved ' + r.name + '.' }); });
    if (st.overlay === 'delete') ov = confirm(ctx, 'Delete ' + r.name + '?', 'Its 3 grants go with it, and the 14 people they cover lose these permissions on their next action.', '', function (sz) { return U.btn('Delete role', { v: 'danger', size: sz, act: 'toast:Deleted ' + r.name + '.' }); });
    return { nav: 'permissions', back: d ? null : 'Permissions', width: 'form', body: body, actionBar: d ? null : green('bar', 'grow') + U.btn('Cancel', { v: 'invisible', size: 'bar' }), overlay: ov, toast: st.toast };
  };

  // Grant a role (form page). st.approval ; st.errors ; st.dup
  S.pmGrantForm = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), errs = st.errors === true, appr = st.approval === true;
    var form = '<div class="form">' +
      U.field({ label: 'Role', inp: { value: errs ? '' : 'Event organiser', ph: 'Choose a role', select: true, state: errs ? 'error' : '' }, err: errs ? 'Choose a role.' : null }) +
      pickerField('Give it to', 'Search people, groups and positions', { chosen: errs ? null : chose(U.av(null, 24, { icon: 'briefcase' }), 'Service Chair · Service Committee'), err: errs ? 'Choose who gets it.' : null, after: errs ? '' : '<div class="t-small muted pm-covers">Covers 1 member</div>' }) +
      U.field({ label: 'Term', hint: 'The grant ends with the term.', inp: { value: TERM, select: true } }) +
      '<div class="field">' + U.check(appr, 'Needs approval', 'Their actions under this role wait for an approver.', rs('grant-form', 'approval', !appr)) + '</div>' +
      (appr ? pickerField('Approver', 'Search positions and members', { hint: 'Choosing a position means whoever holds it that term.', chosen: errs ? null : chose(U.av(null, 24, { icon: 'briefcase' }), 'President'), err: errs ? 'Choose an approver.' : null }) : '') +
      (st.dup ? U.flash('danger', 'Event organiser is already granted to Service Chair for ' + TERM + '.') : '') + '</div>';
    var green = function (sz, cls) { return U.btn('Grant role', { v: 'primary', size: sz, cls: cls, act: 'toast:Granted Event organiser to Service Chair for ' + TERM + '.' }); };
    var footBtns = d ? '<div class="btn-row" style="margin-top:24px">' + green('md') + U.btn('Cancel', { v: 'invisible' }) + '</div>' : '';
    return { nav: 'permissions', back: d ? null : 'Permissions', width: 'form', body: '<h1 class="t-page set-h1">Grant a role</h1>' + form + footBtns, actionBar: d ? null : green('bar', 'grow') + U.btn('Cancel', { v: 'invisible', size: 'bar' }), toast: st.toast };
  };

  /* ================= Where someone's permissions come from (#84) ================= */
  // st.own ; st.empty ; st.q
  var SRC_ICON = { group: 'users', position: 'briefcase', type: 'id-card', member: 'user', override: 'sliders-horizontal', admin: 'shield' };
  var MINE = [
    ['Members', [['Edit member details', [['group', 'Executive board · Group: Executive Board · ' + TERM]]], ['Delete an account', [['group', 'Executive board · Group: Executive Board · ' + TERM]]]]],
    ['Events', [['Close events', [['group', 'Event organiser · Group: Executive Board · ' + TERM], ['member', 'Event organiser · Given to Alex Kim · ' + TERM + ' · needs approval from Diego Flores']]], ['Share calendars', [['override', 'Override on Secretary · added by Diego Flores, Mar 2']]]]],
    ['Requirements and credit', [['Set requirements', [['group', 'Executive board · Group: Executive Board · ' + TERM]]], ['Add credit by hand', [['group', 'Executive board · Group: Executive Board · ' + TERM]]]]],
    ['Telling people things', [['Send announcements', [['group', 'Executive board · Group: Executive Board · ' + TERM], ['type', 'Members · Account type: Active · ' + TERM + ' · needs approval from President']]], ['Email a group', [['position', 'Secretary email · Position: Secretary · ' + TERM]]], ['Manage shared files', [['member', 'Files helper · Given to Alex Kim · ' + TERM + ' · needs approval from Diego Flores']]]]]
  ];
  S.pmMine = function (ctx, st) {
    st = st || {};
    var own = st.own !== false, who = own ? 'You' : 'Alex';
    var title = own ? 'Your permissions' : 'Alex Kim’s permissions';
    var sub = (own ? 'What you can do' : 'What they can do') + ' in ' + TERM + ', and where each comes from.';
    var summary = U.box({ body: U.fact('briefcase', st.empty ? 'Not an officer' : 'Officer · Secretary, Executive Board') + U.fact('shield', 'Not an admin') + U.fact('id-card', 'Account type · ' + (st.empty ? 'Pledge' : 'Active')) });
    var search = '<div class="searchrow">' + U.input({ icon: 'search', ph: 'Search permissions', value: st.q || '', clear: !!st.q }) + '</div>';
    var content;
    if (st.empty) content = U.box({ body: U.empty({ icon: 'key-round', title: 'Nothing beyond every member', text: (own ? 'You have' : 'Liam has') + ' no permissions beyond what every member can do.' }) });
    else if (st.q) content = U.box({ body: U.empty({ icon: 'search', title: 'No permissions match “' + st.q + '”.', btn: U.btn('Clear search', { size: bsz(ctx), act: rs('my-permissions', 'q', '') }) }) });
    else content = '<div class="stack">' + MINE.map(function (h) {
      return U.box({ title: h[0], body: h[1].map(function (p) {
        var allAppr = p[1].every(function (s) { return /needs approval/.test(s[1]); });
        return '<div class="row"><div class="row-main"><div class="row-title">' + esc(p[0]) + '</div>' + p[1].map(function (s) { return '<div class="pm-src">' + I(SRC_ICON[s[0]], 16) + '<span>' + esc(s[1]) + '</span></div>'; }).join('') + '</div>' + (allAppr ? '<div style="flex:none">' + U.lbl('', 'Needs approval') + '</div>' : '') + '</div>';
      }).join('') });
    }).join('') + U.box({ title: 'Taken away', body: '<div class="row"><div class="row-main"><div class="row-title">Create events</div><div class="pm-src">' + I('sliders-horizontal', 16) + '<span>Override on Secretary · set by Diego Flores, Mar 2</span></div></div></div>' }) + '</div>';
    var body = '<h1 class="t-page">' + (st.empty && !own ? 'Liam Patel’s permissions' : title) + '</h1><p class="t-small muted" style="margin-top:4px">' + sub + '</p><div style="margin-top:16px">' + summary + '</div>' + search + content;
    return { nav: own ? null : 'permissions', back: isD(ctx) ? null : (own ? 'Back' : 'Permissions'), body: '<div class="pm-720">' + body + '</div>' };
  };

  /* ================= Approvals and proposals (#85) ================= */
  var WAITING = [['Create event: Beach cleanup at Mission Bay', 'ak', 'waited 3 days'], ['Waive dues: Liam Patel, $40.00', 'mc', 'waited 26 hours'], ['Send announcement: Spring retreat sign-ups', 'nw', 'waited 5 hours']];
  var MINEP = [['Create event: Beach cleanup at Mission Bay', 'Waiting for approval', 'attention', 'To Diego Flores · 3 days ago'], ['Create event: Pancake breakfast', 'Rejected', 'danger', 'To Diego Flores · Mar 2'], ['Close event: Food bank shift', 'Approved', 'success', 'To Diego Flores · Feb 26']];
  // st.tab: waiting | mine ; st.empty ; st.onlyMine
  S.pmApprovals = function (ctx, st) {
    st = st || {};
    var tab = st.onlyMine ? 'mine' : st.tab || 'waiting';
    var tabs = st.onlyMine ? '' : U.tabs([{ t: 'Waiting for you', n: st.empty ? 0 : 3, cur: tab === 'waiting', act: rs('approvals', 'tab', 'waiting') }, { t: 'Your proposals', n: 2, cur: tab === 'mine', act: rs('approvals', 'tab', 'mine') }], 'bleed');
    var box;
    if (tab === 'waiting') box = st.empty ? U.box({ body: U.empty({ icon: 'inbox', title: 'Nothing waiting for you', text: 'Proposals you approve show here, oldest first.' }) })
      : U.box({ body: WAITING.map(function (w) { return U.row({ title: esc(w[0]), meta: esc(nm(w[1])) + ' · <span class="tnum">' + w[2] + '</span>', link: true, act: rs('proposal', 'view', 'approver') }); }).join('') });
    else box = U.box({ body: MINEP.map(function (p, i) { return U.row({ title: esc(p[0]), meta: p[3], right: ctx.size === 'phone' ? '' : U.lbl(p[2], p[1]), extra: ctx.size === 'phone' ? '<div class="labels row-labels">' + U.lbl(p[2], p[1]) + '</div>' : '', link: true, act: rs('proposal', 'view', i === 0 ? 'proposer' : i === 1 ? 'rejected' : 'approved') }); }).join('') });
    return { nav: 'approvals', approvals: st.empty || st.onlyMine ? 0 : null, body: head(ctx, 'Approvals') + tabs + '<div style="margin-top:16px">' + box + '</div>', toast: st.toast };
  };
  // st.view: approver | proposer | self | approved | rejected | gone | approving ; st.overlay: reject ; st.kind: edit
  S.pmProposal = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), v = st.view || 'approver', edit = st.kind === 'edit';
    var title = edit ? 'Change event: Chapter meeting' : 'Create event: Beach cleanup at Mission Bay';
    var label = v === 'approved' ? U.lbl('success', 'Approved') : v === 'rejected' ? U.lbl('danger', 'Rejected') : U.lbl('attention', 'Waiting for approval');
    var line = v === 'approved' ? '<p class="t-small muted" style="margin-top:8px">' + (st.justNow ? 'Approved by you, just now' : 'Approved by Diego Flores, Mar 15 at 2:10 PM') + ' · <a href="#" data-go="event:e1">Open the event</a></p>' : v === 'rejected' ? '<p class="t-small muted" style="margin-top:8px">Rejected by Diego Flores, Mar 15</p>' : '';
    var flash = v === 'gone' ? '<div style="margin-top:16px">' + U.flash('danger', 'This can’t be approved. The event it changes was deleted on Mar 14.', 'Reject it to clear it from your list.') + '</div>'
      : v === 'self' ? '<div style="margin-top:16px">' + U.flash('info', 'You proposed this, so someone else approves it.') + '</div>' : '';
    var facts = U.box({ body: U.fact('user', 'Proposed by <b class="strong">Alex Kim</b>, Mar 12 at 4:10 PM') + (v === 'approved' || v === 'rejected' ? '' : U.fact('clock', '<span class="tnum">Waited 3 days</span>')) +
      U.fact('user-check', 'Approver <b class="strong">Diego Flores</b>') + U.fact('key-round', 'Because of Event organiser · Given to Alex Kim · ' + TERM + ' · needs approval') });
    var changes;
    if (edit) {
      changes = d || ctx.size === 'tablet'
        ? U.box({ title: 'What changes', body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Field</th><th>Now</th><th>Proposed</th></tr></thead><tbody><tr><td class="strong">Starts</td><td class="nw">Wed, Mar 17, 7:00 PM</td><td class="nw">Wed, Mar 17, 7:30 PM</td></tr><tr><td class="strong">Place</td><td>Student Union, room 220</td><td>Student Union, room 310</td></tr></tbody></table></div>' })
        : U.box({ title: 'What changes', body: [['Starts', 'Wed, Mar 17, 7:00 PM', 'Wed, Mar 17, 7:30 PM'], ['Place', 'Student Union, room 220', 'Student Union, room 310']].map(function (f) { return '<div class="row" style="display:block"><div class="row-title">' + f[0] + '</div><div class="pm-was"><span class="muted">Now</span> ' + esc(f[1]) + '</div><div class="pm-was"><span class="muted">Proposed</span> ' + esc(f[2]) + '</div></div>'; }).join('') });
    } else {
      changes = U.box({ title: 'What changes', body: '<div class="pm-kv">' + [['Title', 'Beach cleanup at Mission Bay'], ['When', 'Sat, Apr 3, 9:00 AM to 12:00 PM'], ['Place', 'De Anza Cove, Mission Bay'], ['Credit', 'Service 3h'], ['Spots', '20'], ['Organiser', 'Alex Kim']].map(function (k) { return '<div class="pm-kv-row"><span class="muted">' + k[0] + '</span><span>' + esc(k[1]) + '</span></div>'; }).join('') + '</div>' });
    }
    var note = v === 'rejected' ? '<div style="margin-top:16px">' + U.box({ title: 'Note from Diego Flores', body: '<p class="pm-pad">We already have a beach cleanup on Apr 10. Could you pick a different weekend?</p>' }) + '</div>' : '';
    var approver = v === 'approver' || v === 'gone' || v === 'approving';
    var btns = function (sz, grow) {
      if (approver) return U.btn('Approve', { v: 'primary', size: sz, cls: grow ? 'grow' : '', full: !grow && d, disabled: v === 'gone', loading: v === 'approving', loadingText: 'Approving…', act: 'rs:proposal:view:approved' }) + U.btn('Reject', { size: sz, full: !grow && d, act: rs('proposal', 'overlay', 'reject') });
      if (v === 'approved' || v === 'rejected') return '';
      return '<span class="t-small muted">Waiting for Diego Flores.</span>';
    };
    var main = '<h1 class="t-page">' + title + '</h1><div class="labels" style="margin-top:8px">' + label + '</div>' + line + flash;
    var body = d
      ? '<div class="detail"><div>' + main + '<div style="margin-top:24px">' + changes + '</div>' + note + '</div><div class="side">' + (btns('lg') ? '<div style="display:flex;flex-direction:column;gap:8px">' + btns('lg') + '</div>' : '') + facts + '</div></div>'
      : main + '<div class="stack" style="margin-top:16px">' + facts + changes + '</div>' + note;
    var ov = st.overlay === 'reject' ? SCR.modal(ctx, { title: 'Reject this proposal?', body: U.field({ label: 'Note for Alex', opt: true, hint: 'Say what to change, if they should try again.', input: '<div class="inp ta focus"><span class="v"><span class="ph-text"></span></span></div>' }), foot: foot(ctx, function (sz) { return U.btn('Reject', { v: 'danger', size: sz, act: 'rs:proposal:view:rejected' }); }), stack: true }) : '';
    var toast = v === 'approved' && st.justNow ? U.toast('Approved. The event was created.') : st.toast;
    return { nav: 'approvals', back: d ? null : 'Approvals', body: body, actionBar: d || !btns('bar', true) ? null : btns('bar', true), overlay: ov, toast: toast };
  };
  // Taking an action that needs approval: the new event form's end. st.sent
  S.pmProposalForm = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    var form = '<div class="form">' + U.field({ label: 'Title', inp: { value: 'Beach cleanup at Mission Bay' } }) + U.field({ label: 'Starts', inp: { value: 'Sat, Apr 3, 9:00 AM', select: true } }) + U.field({ label: 'Place', inp: { value: 'De Anza Cove, Mission Bay' } }) + U.field({ label: 'Credit', inp: { value: 'Service 3h', select: true } }) + '</div>';
    var info = '<div style="margin-top:24px">' + U.flash('info', 'This needs approval from Diego Flores before it happens.') + '</div>';
    var green = function (sz, cls) { return U.btn('Send for approval', { v: 'primary', size: sz, cls: cls, act: 'rs:proposal-form:toast:sent' }); };
    var footBtns = d ? '<div class="btn-row" style="margin-top:16px">' + green('md') + U.btn('Cancel', { v: 'invisible' }) + '</div>' : '';
    var toast = st.toast === 'sent' ? '<div class="toast" role="status">' + I('check', 16, 'ok') + '<span>Sent to Diego Flores for approval.</span><a class="act" href="#" data-act="rs:proposal:view:proposer">View</a></div>' : null;
    return { nav: 'events', back: d ? null : 'Events', width: 'form', body: '<h1 class="t-page set-h1">New event</h1><p class="t-small muted" style="margin:-8px 0 16px">The rest of the event form is unchanged; only its end is shown here.</p>' + form + info + footBtns, actionBar: d ? null : green('bar', 'grow') + U.btn('Cancel', { v: 'invisible', size: 'bar' }), toast: toast };
  };

  /* ================= The hand-over task (#92) ================= */
  // st.who: incoming | outgoing | admin ; st.steps: 0-4 ; st.out: ticked ; st.mine: ticked ; st.done ; st.ended ; st.noAccount ; st.overlay: complete
  S.pmHandover = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), who = st.who || 'incoming', steps = st.steps == null ? 2 : +st.steps, done = st.done === true, ended = st.ended === true, acct = !st.noAccount;
    if (done) steps = 4;
    var STEPS = [['Change the backup phone number', 'In the account’s Google settings, under Security. Use your own number.'], ['Change the backup email', 'Use your own email, not the outgoing holder’s.'], ['Turn on two-step verification on your phone', 'Remove the outgoing holders’ phones.'], ['Change the password', 'Then the outgoing holders can’t sign in.']];
    var stepRows = STEPS.map(function (s, i) {
      var ok = i < steps, canTick = who === 'incoming' && !done && !ended;
      return '<div class="pm-step' + (ok ? ' ok' : '') + '"' + (canTick && !ok ? ' data-act="rs:handover:steps:' + (i + 1) + '"' : '') + '>' + I(ok ? 'circle-check' : 'circle', 20) + '<div class="row-main"><div class="row-title">' + s[0] + '</div><div class="row-meta">' + (ok ? 'Done by Grace Liu, Mar ' + (18 + i) : s[1]) + '</div></div>' +
        (canTick && !ok ? U.btn('Done', { size: 'sm', act: 'rs:handover:steps:' + (i + 1) }) : '') + '</div>';
    }).join('');
    var label = done ? U.lbl('done', 'Done') : ended ? U.lbl('done', 'Closed') : st.soon ? U.lbl('attention', 'Due soon') : U.lbl('', 'In progress');
    var sub = '<p class="t-small muted" style="margin-top:4px">' + TERM + ' to ' + NEXT + ' · due May 22</p>';
    var outTicked = st.out === true || done || (who === 'outgoing' && st.mine === true);
    var inTicked = done || (who === 'incoming' && st.mine === true);
    var tickRow = function (t, ticked, by, waiting) { return '<div class="pm-step' + (ticked ? ' ok' : '') + '">' + I(ticked ? 'circle-check' : 'circle', 20) + '<div class="row-main"><div class="row-title">' + t + '</div><div class="row-meta">' + (ticked ? 'Ticked off by ' + by : 'Waiting for ' + waiting) + '</div></div></div>'; };
    var accountBox = acct ? U.box({ title: 'First, take over the position account', body: '<div class="pm-note t-small muted"><span class="t-mono pm-addr">treasurer@aposdsu.org</span> · for ' + NEXT + '’s holders</div>' + (who === 'incoming' && !done && !ended ? '<div class="pm-pad">' + U.flash('info', 'Do these signed in to treasurer@aposdsu.org.') + '</div>' : '<div style="height:12px"></div>') + stepRows }) : '';
    var tickBox = U.box({ title: 'Hand it over', body: tickRow('Outgoing holders', outTicked, 'Maya Chen, Mar 21', 'Maya Chen') + tickRow('Incoming holders', inTicked, 'Grace Liu, Mar 21', 'Grace Liu') });
    var facts = U.box({ body: U.fact('user', 'Outgoing <b class="strong">Maya Chen</b>') + U.fact('user-check', 'Incoming <b class="strong">Grace Liu</b>') + U.fact('users', 'Ethan Nguyen holds Treasurer in both terms and keeps its permissions.') });
    var flash = done ? U.flash('success', 'Hand-over done. Grace Liu has Treasurer’s permissions now. Maya Chen’s have ended.')
      : ended ? U.flash('info', TERM + ' ended before the hand-over was done. Maya Chen’s permissions ended on May 22; Grace Liu’s start on Aug 24.') : '';
    var blocked = who === 'incoming' && steps < 4 && acct;
    var mine = (who === 'incoming' && inTicked) || (who === 'outgoing' && outTicked);
    var action = function (sz, grow) {
      if (done || ended) return '';
      if (mine) return '<span class="t-small muted">You ticked it off. Waiting for ' + (who === 'incoming' ? 'Maya Chen' : 'Grace Liu') + '.</span>';
      if (who === 'admin') return U.btn('Complete it for them', { icon: 'user-check', size: sz, full: !grow && d, act: rs('handover', 'overlay', 'complete') });
      var b = U.btn('Tick off my part', { v: 'primary', size: sz, cls: grow ? 'grow' : '', full: !grow && d, disabled: blocked, act: who === 'incoming' && st.out === true ? 'rs:handover:done:true' : 'rs:handover:mine:true' });
      return b + (blocked ? '<span class="t-small muted pm-why">Finish the account steps first.</span>' : '');
    };
    var forThem = who !== 'admin' && !done && !ended && st.exec ? U.btn('Complete it for them', { v: 'invisible', icon: 'user-check', act: rs('handover', 'overlay', 'complete') }) : '';
    var main = '<h1 class="t-page">Hand over Treasurer</h1>' + sub + '<div class="labels" style="margin-top:8px">' + label + '</div>' + (flash ? '<div style="margin-top:16px">' + flash + '</div>' : '');
    var body = d
      ? '<div class="detail"><div>' + main + '<div class="stack" style="margin-top:24px">' + accountBox + tickBox + '</div></div><div class="side">' + (action('lg') ? '<div style="display:flex;flex-direction:column;gap:8px">' + action('lg') + '</div>' : '') + facts + (forThem ? '<div>' + forThem + '</div>' : '') + '</div></div>'
      : main + '<div class="stack" style="margin-top:16px">' + facts + accountBox + tickBox + '</div>' + (forThem ? '<div style="margin-top:16px">' + forThem + '</div>' : '');
    var ov = st.overlay === 'complete' ? confirm(ctx, 'Complete the hand-over without Maya Chen?', 'Maya Chen loses Treasurer’s permissions now, and Grace Liu gets them, before ' + NEXT + ' starts. This is recorded in the audit log.',
      steps < 4 && acct ? U.flash('attention', 'The account steps aren’t all done, so the outgoing holders may still be able to sign in to treasurer@aposdsu.org.') : '',
      function (sz) { return U.btn('Complete hand-over', { v: 'primary', size: sz, act: 'rs:handover:done:true' }); }) : '';
    var bar = d || done || ended ? null : action('bar', true);
    return { nav: 'tasks', back: d ? null : 'Tasks', body: body, actionBar: bar, overlay: ov, toast: st.toast };
  };

  var NAMES = { groups: 'pmGroups', group: 'pmGroup', position: 'pmPosition', permissions: 'pmPermissions', role: 'pmRole', 'grant-form': 'pmGrantForm', 'my-permissions': 'pmMine', approvals: 'pmApprovals', proposal: 'pmProposal', 'proposal-form': 'pmProposalForm', handover: 'pmHandover' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
