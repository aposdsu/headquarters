/* Permissions (DESIGN.md › Layout › Groups, positions and permissions): roles and grants, admins, where permissions
   come from, and the hand-over task. Groups and positions is js/groups.js. Every name, address, date and amount is placeholder data.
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
  function head(ctx, title, sub, action, label) { // label: beside the name, on the title line
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + (label ? '<span class="ph-lbl">' + label + '</span>' : '') + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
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

  var NAMES = { permissions: 'pmPermissions', role: 'pmRole', 'grant-form': 'pmGrantForm', 'my-permissions': 'pmMine', handover: 'pmHandover' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
