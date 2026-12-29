/* Members and access (DESIGN.md › Layout › Members and access):
   the Membership page (Members, Invitations and Removed tabs), inviting one person, fixing and resending
   invitations, graduating members, removing, deleting and resetting from a profile, the member timeline, membership
   stages, profile fields, and the member's "Set a new password" page. Every name, email and date is placeholder data.
   In the demo, buttons marked rs:<route>:<key>:<value> change that screen's state (demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  // Three Lucide icons this section names that icons.js doesn't have (ISC licence, copied from lucide main, 2026-12-04).
  window.ICONS['user-minus'] = '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="22" x2="16" y1="11" y2="11" />';
  window.ICONS['graduation-cap'] = '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z" /><path d="M22 10v6" /><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5" />';
  window.ICONS['undo-2'] = '<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />';

  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  // Olivia Wong: someone new, invited in the flows (st.newPerson). Not a member yet, so not in DATA.members.
  var NEW_PERSON = { id: 'ow', first: 'Olivia', last: 'Wong', pronouns: '', type: 'Potential New Member', cls: 'Spring 2027', pos: '', email: 'olivia.wong@example.edu' };
  var M = function (id) { return id === 'ow' ? NEW_PERSON : D.member(id); };
  var nm = function (id) { return U.name(M(id)); };
  var R = 'members';

  /* ---------- Shared pieces ---------- */
  // Dialog footers: phone order (primary first, stacked) and desktop order (Cancel, then primary). Tablets reorder the phone footer (from-sheet).
  function foot(ctx, primary, cancel) {
    cancel = cancel || 'Cancel';
    if (isD(ctx)) return U.btn(cancel, { act: 'close-overlay', size: 'md', attrs: { 'data-autofocus': '' } }) + primary('md');
    return primary('lg') + U.btn(cancel, { act: 'close-overlay', size: 'lg' });
  }
  function modal(ctx, o) { o.stack = true; return SCR.modal(ctx, o); }
  function dangerBtn(text, act, o) { o = o || {}; return function (size) { return U.btn(o.loading ? o.loadingText : text, { v: 'danger', size: size, act: act, disabled: o.disabled, loading: o.loading, loadingText: o.loadingText }); }; }
  function greenBtn(text, act, o) { o = o || {}; return function (size) { return U.btn(text, { v: 'primary', size: size, act: act, disabled: o.disabled }); }; }
  function head(ctx, title, action, sub) {
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
  }
  function menuPop(ctx, items, pos) {
    return '<div class="popover menu open-in mb-menu" style="' + pos + '" role="menu">' + items.map(function (it) {
      if (it === '-') return '<div class="menu-div"></div>';
      if (it.disabled) return '<div class="menu-item mb-dis" role="menuitem" aria-disabled="true">' + I(it.icon, 16) + '<span><span class="mb-dis-t">' + esc(it.t) + '</span><span class="row-meta">' + esc(it.note) + '</span></span></div>';
      return '<a href="#" class="menu-item' + (it.danger ? ' danger' : '') + '" role="menuitem"' + (it.act ? ' data-act="' + it.act + '"' : '') + (it.go ? ' data-go="' + it.go + '"' : '') + '>' + I(it.icon, 16) + (it.note ? '<span>' + esc(it.t) + '<span class="row-meta" style="display:block">' + esc(it.note) + '</span></span>' : esc(it.t)) + '</a>';
    }).join('') + '</div>';
  }
  function cbx(on, label, act) { return '<span class="cb' + (on ? ' on' : '') + '" role="checkbox" aria-checked="' + !!on + '" aria-label="' + esc(label) + '"' + (act ? ' data-act="' + act + '" tabindex="0"' : '') + '>' + (on ? I('check', 16) : '') + '</span>'; }
  function more(ctx, label, act) { return U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + label, size: isD(ctx) ? 'sm' : 'lg', act: act, cls: isD(ctx) ? 'mb-more' : '' }); }

  /* ---------- Placeholder rows ---------- */
  var MEMBERS = [
    ['df', 'Active', 'President', 'Mar 15'], ['jl', 'Active', 'Historian', 'Mar 14'], ['mc', 'Active', 'Treasurer', 'Mar 15'], ['nw', 'Active', '', 'Mar 9'],
    ['en', 'Active', 'Treasurer', 'Mar 10'], ['hp', 'Active', 'VP Fellowship', 'Feb 28'], ['lp', 'Potential New Member', '', 'Not joined yet'], ['zm', 'Potential New Member', '', 'Not joined yet'],
    ['ed', 'Potential New Member', '', 'Mar 12'], ['bc', 'Alumni', '', 'No email'], ['ns', 'Alumni', '', 'Jan 30']
  ];
  var INVITES = [
    { id: 'zm', email: 'zoe.martinez@exmaple.edu', st: 'bounce', when: 'Bounced Mar 13', sent: 'Mar 12', exp: 'Mar 19' },
    { id: 'rc', email: 'ryan.cooper@example.edu', st: 'expired', when: 'Expired Mar 11', sent: 'Mar 4', exp: 'Expired Mar 11' },
    { id: 'bc', email: '', st: 'none', when: 'Imported Mar 8', sent: '—', exp: '—' },
    { id: 'ra', email: '', st: 'none', when: 'Imported Mar 8', sent: '—', exp: '—' },
    { id: 'lp', email: 'liam.patel@example.edu', st: 'waiting', when: 'Sent Mar 12 · expires Mar 19', sent: 'Mar 12', exp: 'Mar 19' },
    { id: 'lr', email: 'lucia.romero@example.edu', st: 'waiting', when: 'Sent Mar 10 · expires Mar 17', sent: 'Mar 10', exp: 'Mar 17' },
    { id: 'kt', email: 'kai.tanaka@example.edu', st: 'accepted', when: 'Accepted Mar 9', sent: 'Mar 8', exp: 'Accepted Mar 9' },
    { id: 'ed', email: 'emma.davis@example.edu', st: 'accepted', when: 'Accepted Mar 9', sent: 'Mar 8', exp: 'Accepted Mar 9' }
  ];
  var INVITES_N = function () { return INVITES === (BASE && BASE.invites) || !BASE ? 25 : INVITES.filter(function (x) { return x.st !== 'accepted'; }).length; }; // Typical's tab counts 25 not accepted
  var INV_LBL = { bounce: ['danger', 'Email bounces'], expired: ['attention', 'Expired'], none: ['', 'No email'], going: ['', 'Going out'], waiting: ['', 'Waiting'], accepted: ['success', 'Accepted'] };
  var SHOW = { open: 'Not accepted (25)', bounce: 'Email bounces (1)', expired: 'Expired (3)', none: 'No email (9)', going: 'Going out (0)', waiting: 'Waiting (12)', accepted: 'Accepted (180)', all: 'All (205)' };
  var SHOW_EMPTY = { bounce: 'No invitations are bouncing.', expired: 'No invitations have expired.', none: 'Everyone has an email.', going: 'No invitations are going out.', waiting: 'No invitations are waiting.', accepted: 'No one has accepted yet.' };
  var REMOVED = [['oh', 'Removed Mar 15 by Diego Flores', 'Mar 15', 'Diego Flores'], ['cw', 'Removed Feb 20 by Maya Chen', 'Feb 20', 'Maya Chen'], ['jb', 'Removed Jan 28 by Diego Flores', 'Jan 28', 'Diego Flores']];

  /* ---------- The test data sets (js/testdata.js) ----------
     Each screen here starts with useSet(): Typical's arrays below, or the active set's (TD.get) in their place.
     Keys: members.table (the officer table's rows), members.total, members.email, members.bounce, members.missing,
     members.invites, members.removed, members.choices (who each member lets see a field), members.values (About values). */
  var BASE = null;
  function useSet() {
    if (!BASE) BASE = { table: OT, total: OT_TOTAL, email: OT_EMAIL, bounce: OT_BOUNCE, missing: OT_MISSING, invites: INVITES, removed: REMOVED, show: SHOW, choices: CHOICES, values: {} };
    var T = window.TD, g = function (k) { return T ? T.get('members.' + k, BASE[k]) : BASE[k]; };
    OT = g('table'); OT_TOTAL = g('total'); OT_EMAIL = g('email'); OT_BOUNCE = g('bounce'); OT_MISSING = g('missing');
    INVITES = g('invites'); REMOVED = g('removed'); CHOICES = g('choices'); VALUES = g('values');
    // A set's invitations: the Show select's counts come from its list.
    if (INVITES === BASE.invites) SHOW = BASE.show;
    else { var n = function (f) { return INVITES.filter(f).length; }; SHOW = { open: 'Not accepted (' + n(function (x) { return x.st !== 'accepted'; }) + ')', all: 'All (' + INVITES.length + ')' }; ['bounce', 'expired', 'none', 'waiting', 'accepted'].forEach(function (k) { SHOW[k] = BASE.show[k].replace(/\(\d+\)$/, '(' + n(function (x) { return x.st === k; }) + ')'); }); }
  }
  var VALUES = {};
  // The officer table's page of rows: Typical draws its sample rows; a set's long list shows Rows per page (50 to start, or All),
  // or on phones 50 and then 100 with Show more.
  function pageOf(ctx, st, rows) {
    if (!window.TD || !TD.has('members.table')) return rows;
    var pg = window.HQ_PG, per = isP(ctx) ? (st.more ? 100 : 50) : pg && pg.per ? pg.per : 50;
    return per === 'All' ? rows : rows.slice(0, per);
  }

  /* ================= The page ================= */
  // st.tab: members | invitations | removed ; st.show ; st.loading ; st.empty ; st.q (the officer table's search)
  // st.canceled (Liam's invitation cancelled) ; st.deleted (a member id whose account was just deleted, first on the Removed tab)
  // st.overlay: invite | invite-member | invite-waiting | fix | add | change | rowmenu | waitmenu | cancelinv | graduate | graduate-none | restore | lastadmin
  //   and for the officer table: filter | cols | editdet | bulkedit | savefilter | leave (see The officer table below)
  S.members = function (ctx, st) {
    st = st || {};
    useSet();
    var tab = st.tab || (st.sent ? 'invitations' : 'members'), d = isD(ctx);
    // Tablet and desktop: default Import and green Invite someone on the title line, 8px apart, both 40px. Phone: the Invite someone
    // icon button, then a "…" whose sheet names the other three (Kingsley, 2026-12-08: no Roster check).
    // Kingsley, 2026-12-09: "PNM visibility" (with Manage families) joins them, first.
    var action = !isP(ctx) ? '<div class="btn-row">' + U.btn('PNM visibility', { icon: 'eye', size: 'lg', act: 'rs:members:overlay:pnm' }) + '<span class="menu-anchor r">' + U.btn('Import', { icon: 'upload', size: 'lg', act: 'rs:members:overlay:' + (st.overlay === 'importmenu' ? '' : 'importmenu'), attrs: { 'aria-expanded': st.overlay === 'importmenu' ? 'true' : 'false' } }) + (st.overlay === 'importmenu' ? importMenu() : '') + '</span>' + U.btn('Invite someone', { v: st.edit && tab === 'members' ? null : 'primary', size: 'lg', act: 'rs:members:overlay:invite' }) + '</div>'
      : '<div class="btn-row" style="gap:8px">' + U.btn('', { icon: 'user-plus', aria: 'Invite someone', size: 'lg', cls: 'sq', act: 'rs:members:overlay:invite' }) + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for Membership', size: 'lg', act: 'rs:members:overlay:importmenu' }) + '</div>';
    var tabs = '<div class="bleed">' + U.tabs([{ t: 'Members', n: OT_TOTAL, cur: tab === 'members', act: 'rs:members:tab:members' }, { t: 'Invitations', n: st.empty && tab === 'invitations' ? 0 : st.canceled ? INVITES_N() - 1 : st.sent && st.newPerson ? INVITES_N() + 1 : INVITES_N(), cur: tab === 'invitations', act: 'rs:members:tab:invitations' }, { t: 'Removed', n: st.empty && tab === 'removed' ? 0 : REMOVED.filter(function (r) { return r[0] !== st.deleted; }).length, cur: tab === 'removed', act: 'rs:members:tab:removed' }]) + '</div>';
    if (st.overlay === 'editdet' && isP(ctx)) return editDetails(ctx, st);
    var out = {};
    var body = tab === 'invitations' ? invitations(ctx, st) : tab === 'removed' ? removed(ctx, st) : membersTab(ctx, st, out);
    var ov = tab === 'members' ? otOverlay(ctx, st) : '';
    return { nav: 'members', width: d ? 'wide' : '', body: head(ctx, 'Membership', action) + tabs + body, actionBar: out.bar || null, overlay: ov || overlays(ctx, st), toast: st.toast ? U.toast(st.toast, st.tinfo ? 'info' : '') : null };
  };
  // Import is a menu (Kingsley, 2026-12-17): new people from a spreadsheet, or updating members from HQ's own list.
  var IMPORT_ITEMS = [['New people from a spreadsheet', 'file-spreadsheet', 'import'], ['Update members from the member list', 'refresh-cw', 'members-update']];
  function importMenu() { return '<div class="popover menu open-in" role="menu" aria-label="Import">' + IMPORT_ITEMS.map(function (x) { return '<a href="#" class="menu-item" role="menuitem" data-go="' + x[2] + '">' + I(x[1], 16) + esc(x[0]) + '</a>'; }).join('') + '</div>'; }
  /* ================= Update members from the member list (DESIGN.md › Update members from the member list) =================
     Kingsley, 2026-12-17: an admin or exec member downloads the member list, fixes emails or other details in a spreadsheet, and
     imports it back. Rows are found by their HQ ID; nothing is saved until the confirmation. Every name and value is placeholder data.
     st: step 1 | 2 | 3 ; file none | chosen | nohq ; tab changes | skipped ; overlay confirm ; same (the same file twice: nothing to change) ;
     noStatus (the importer can't change statuses, so Status is a column left out) */
  // [member id, [[detail, was, now, what it sets off: inv | reinv | flag]]]
  var UP_CHANGES = [
    ['bc', [['Email', '', 'ben.carter@gmail.com', 'inv']]],
    ['jl', [['Email', 'jordan.lee@example.edu', 'jordan.lee@gmail.com', 'flag'], ['Phone', '(619) 555-0146', '(619) 555-0186']]],
    ['lp', [['Email', 'liam.patel@example.edu', 'liam.patel@gmail.com', 'reinv']]],
    ['en', [['Major', 'Undeclared', 'Economics'], ['Hometown', '', 'Chula Vista']]],
    ['nw', [['Phone', '', '(858) 555-0173']]]
  ];
  // [name in the file, label, reason]
  var UP_SKIPPED = [['Sam Ortiz', 'Unknown HQ ID', 'No member has HQ ID 3f9c27d1.'], ['Maya Chen', 'Bad email', '“maya.chen@gmail” isn’t an email address.'], ['Ethan Brooks', 'Bad phone', '“619-555” isn’t a phone number.'], ['Theo King', 'Email in use', 'Grace Liu already uses this address.'], ['Owen Pratt', 'Account deleted', 'This account was deleted, so there’s nothing to update.']];
  var UP_NOTE = { inv: 'Their invitation goes out.', reinv: 'A new invitation goes to this address.' };
  function upNote(c, mm) {
    if (c[3] === 'flag') return '<div class="up-flag">' + U.lbl('attention', 'Signs in with this') + '<div class="row-meta">' + esc(mm.first) + ' signs in with ' + esc(c[1]) + '. The app emails a link to the new address, and the email changes once ' + esc(mm.first) + ' opens it.</div></div>';
    return UP_NOTE[c[3]] ? '<div class="row-meta">' + UP_NOTE[c[3]] + '</div>' : '';
  }
  S['members-update'] = function (ctx, st) {
    st = st || {};
    var step = +st.step || 1, d = isD(ctx), p = isP(ctx), sz = d ? 'md' : 'bar', body = '', next = '', R2 = 'members-update';
    var titles = { 1: 'Choose a file', 2: 'Check changes', 3: 'Done' };
    var nDetails = UP_CHANGES.reduce(function (n, c) { return n + c[1].length; }, 0);
    if (step === 1) {
      var f = st.file || 'none';
      var dl = '<p class="measure">Start from the member list: download it, change what needs fixing, then choose it here.</p><div style="margin:12px 0 24px">' + U.btn('Download member list', { icon: 'download', size: d ? 'md' : 'lg', act: 'toast:Downloaded members-2027-03-15.csv.' }) + '</div>';
      var upload = !p ? '<div class="drop" data-act="rs:' + R2 + ':file:chosen">' + I('upload', 24) + '<div class="lead">Drag a file here or <a href="#">choose a file</a></div></div>'
        : U.btn('Choose file', { icon: 'upload', full: true, size: 'lg', act: 'rs:' + R2 + ':file:chosen' });
      var fileBox = f === 'chosen' ? U.box({ body: U.fileRow({ name: 'members-2027-03-15.csv', meta: 'CSV · 61 KB', icon: 'file-spreadsheet', one: true }) })
        : f === 'nohq' ? U.box({ body: U.fileRow({ name: 'members-fixed.csv', bad: 'This file has no HQ ID column. Download the member list and change that file.' }) }) : '';
      body = dl + '<div class="field"><div class="f-label">Member list</div><div class="f-hint">The app finds each member by the file’s HQ ID column, so leave that column as it is.</div>' + (f === 'chosen' ? '' : upload) + (fileBox ? '<div style="margin-top:8px">' + fileBox + '</div>' : '') + '</div>';
      next = U.btn('Check changes', { v: 'primary', size: sz, cls: d ? '' : 'grow', disabled: f !== 'chosen', act: 'rs:' + R2 + ':step:2' });
    } else if (step === 2) {
      var tab = st.tab || 'changes', same = !!st.same;
      var nC = same ? 0 : UP_CHANGES.length, nS = same ? 0 : UP_SKIPPED.length;
      var intro = '<p class="measure">Nothing is saved until you update, and HQ doesn’t keep the file.</p>' + (same ? '<p style="margin-top:12px" class="tnum"><b>0</b> members change</p><p class="t-small muted" style="margin-top:4px">615 rows match what the app has.</p>'
        : '<p style="margin-top:12px" class="tnum"><b>' + nC + '</b> members change · <span class="danger-text strong">' + nS + ' rows skipped</span></p><p class="t-small muted" style="margin-top:4px">607 rows match what the app has.</p>');
      var tabs = '<div class="bleed">' + U.tabs([{ t: 'Changes', n: nC, cur: tab === 'changes', act: 'rs:' + R2 + ':tab:changes' }, { t: 'Skipped', n: nS, cur: tab === 'skipped', act: 'rs:' + R2 + ':tab:skipped' }]) + '</div><div style="height:16px"></div>';
      var inner;
      if (tab === 'skipped') {
        var left = [['Name, Full first name', 'Names are changed on each member’s profile.'], ['PNM class', 'It comes from when each member joined, so it isn’t changed here.'], ['Position', 'Positions aren’t member details. Change them in Groups and positions.'], ['Family, Bigs, Littles', 'Changed on the family tree.'], ['Last signed in, Two-step sign-in, Email bounces', 'The app keeps these itself.']].concat(st.noStatus ? [['Status', 'Changing a status needs the permission to change a member’s status.']] : [], [['Shoe size', 'Not one of the app’s columns.']]);
        inner = U.box({ body: nS ? '<ul class="im-list" aria-label="Rows skipped">' + UP_SKIPPED.map(function (r) {
          return '<li class="row" style="display:block"><div class="im-top"><span class="row-title">' + esc(r[0]) + '</span>' + U.lbl('danger', r[1]) + '</div><div class="row-meta im-warn">' + esc(r[2]) + '</div></li>';
        }).join('') + '</ul>' : U.emptyRow('Nothing was skipped.') }) + '<div style="height:16px"></div>' +
          U.box({ title: 'Columns left out', counter: left.length, body: left.map(function (c) { return U.row({ title: esc(c[0]), meta: esc(c[1]) }); }).join('') });
      } else if (same) {
        inner = U.box({ body: U.empty({ icon: 'check', title: 'Nothing to change', text: 'Every row matches what the app has.', btn: U.btn('Choose another file', { size: d ? 'md' : 'lg', act: 'rsm:' + R2 + ':step=1|same=|file=none' }) }) });
      } else if (p) {
        // Phones: a row per member, one line per detail with what it was under it.
        inner = U.box({ body: '<ul class="im-list" aria-label="Changes">' + UP_CHANGES.map(function (c) {
          var mm = M(c[0]);
          return '<li class="row" style="display:block"><div class="row-title">' + esc(U.name(mm)) + '</div>' + c[1].map(function (x) {
            return '<div class="up-line"><div class="t-small">' + esc(x[0]) + ': ' + esc(x[2]) + '</div><div class="row-meta">' + (x[1] ? 'Was ' + esc(x[1]) : 'Was none') + '</div>' + upNote(x, mm) + '</div>';
          }).join('') + '</li>';
        }).join('') + '</ul>' });
      } else {
        inner = U.box({ body: '<div class="tbl-wrap"><table class="tbl up-tbl"><thead><tr><th class="sticky-col">Member</th><th>Detail</th><th>Was</th><th>Now</th></tr></thead><tbody>' + UP_CHANGES.map(function (c) {
          var mm = M(c[0]);
          return c[1].map(function (x, i) {
            return '<tr' + (i ? ' class="up-cont"' : '') + '><td class="sticky-col nw">' + (i ? '' : '<span class="who">' + U.av(mm, 24) + '<span class="strong">' + esc(U.name(mm)) + '</span></span>') + '</td><td class="nw">' + esc(x[0]) + '</td><td class="nw muted">' + (x[1] ? esc(x[1]) : 'None') + '</td><td class="up-now"><div class="nw">' + esc(x[2]) + '</div>' + upNote(x, mm) + '</td></tr>';
          }).join('');
        }).join('') + '</tbody></table>' + (d ? '' : '<span class="fade-edge"></span>') + '</div>' });
      }
      body = intro + '</div><div class="im-wide">' + tabs + inner;
      next = same ? '' : U.btn('Update ' + nC + ' members', { v: 'primary', size: sz, cls: d ? '' : 'grow', act: 'rs:' + R2 + ':overlay:confirm' });
    } else {
      body = U.box({ body: U.empty({ icon: 'check', title: UP_CHANGES.length + ' members updated', text: U.goOutLine(st.mail) + ' Jordan Lee’s sign-in email changes once Jordan opens the link.', btn: U.btn('Back to Membership', { size: d ? 'md' : 'lg', go: 'members' }) }) });
    }
    var backBtn = step === 2 ? U.btn('Back', { size: sz, act: 'rsm:' + R2 + ':step=1|tab=' }) : step === 1 ? U.btn('Cancel', { v: 'invisible', size: sz, go: 'members' }) : '';
    var overlay = st.overlay === 'confirm' ? modal(ctx, { title: 'Update ' + UP_CHANGES.length + ' members?', body: '<p>The app changes ' + nDetails + ' details. 2 invitations go out, and 1 member gets a link to confirm a new sign-in email.</p>',
      foot: foot(ctx, greenBtn('Update ' + UP_CHANGES.length + ' members', 'rsm:' + R2 + ':overlay=|step=3')) }) : '';
    var page = U.steps(step, 3) + '<h1 class="t-page" style="margin-bottom:16px">' + titles[step] + '</h1>' + body + (d && step < 3 && (next || backBtn) ? '<div class="btn-row" style="margin-top:24px">' + next + backBtn + '</div>' : '');
    return { nav: 'members', back: 'Membership', width: step === 2 ? '' : 'form', body: '<div class="form" style="max-width:640px">' + page + '</div>', actionBar: !d && step < 3 ? next + backBtn : null, overlay: overlay, toast: st.toast };
  };

  // Missing fields are reported in Reports › Profiles now (Kingsley, 2026-12-09), so the old address opens that tab.
  S.rosterCheck = S['roster-check'] = function (ctx, st) {
    return S.reports ? S.reports(ctx, { tab: 'profiles' }) : S.members(ctx, st || {});
  };

  /* ================= The officer table (DESIGN.md › Members and access › The officer table) =================
     "Members is a directory, not an auditor" (Kingsley, 2026-12-08): officers audit, filter, sort and fix everyone here.
     State (S.rs.members): cols (the shown columns in order, a comma list; empty = the starting columns) ; sort, dir ;
     q (search) ; fStatus, fPos, fCls (the everyday filters, several "/"-joined), fLast ; qBounce, q2fa (the checkboxes) ;
     edit (Edit table pressed) ; picks, ta, taq, tai, tam (Bigs and Littles: picked names, and on phones the open field, what's typed, the
     highlight, a big chip's Official/Unofficial menu) ; cell, copen, typed, oops, w, edge (the grid, below) ; frows (filter rows "column~condition~value;…",
     several values joined with "/") ; fo (the open list in the Filter panel: saved | c0 | o0 | v0 …) ; saved ;
     chg (unsaved cells "id.column,…") ; failed (Grace's email refused) ; sel (selected ids, a comma list, or true) ; selAll ;
     who (the row whose … menu or Edit details is open) ; cpick (a column picked up in Columns) ; bf, bfo, bv, bvo (Edit…) ; more. */
  window.ICONS['columns-3'] = '<rect width="18" height="18" x="3" y="3" rx="2" /><path d="M9 3v18" /><path d="M15 3v18" />'; // Lucide (ISC), 2026-12-08
  // [id, status, position, last signed in, two-step sign-in, owes, service minutes done]
  var OT = [
    ['df', 'Active', 'President', 'Mar 15', 'On', 0, 840], ['jl', 'Active', 'Historian', 'Mar 14', 'On', 55, 570], ['mc', 'Active', 'Treasurer', 'Mar 15', 'On', 0, 900],
    ['nw', 'Active', '', 'Mar 9', 'Off', 85, 240], ['gl', 'Active', '', 'Mar 11', 'Off', 40, 600], ['en', 'Active', 'Treasurer', 'Mar 10', 'On', 40, 210],
    ['hp', 'Active', 'VP Fellowship', 'Feb 28', 'On', 0, 960], ['sg', 'Active', '', 'Mar 2', 'Off', 0, 450], ['lp', 'Potential New Member', '', 'Not joined yet', 'Off', 120, 0],
    ['zm', 'Potential New Member', '', 'Not joined yet', 'Off', 120, 0], ['ed', 'Potential New Member', '', 'Mar 12', 'Off', 60, 180], ['bc', 'Alumni', '', 'No email', 'Off', 0, null], ['ns', 'Alumni', '', 'Jan 30', 'Off', 0, null], ['ra', 'Alumni', '', 'No email', 'Off', 0, null]
  ];
  var OT_TOTAL = 615; // every account type's tab count added up (data.js counts, Officers aside)
  var OT_EMAIL = { nw: 'noah.williams@example.ed', gl: 'grace.liu@example', zm: 'zoe.martinez@exmaple.edu', bc: '', ra: '' };
  var OT_BOUNCE = { nw: 1, gl: 1, zm: 1 };
  var OT_MISSING = { nw: ['phone', 'major'], sg: ['bday'], lp: ['bday', 'major'], bc: ['email'], ra: ['email'] };
  var ORDER = ['Potential New Member', 'Active', 'Alumni']; // the graduation order
  // Chapter settings › Account types' order (the Members directory's tabs): the Status column sorts in it, alumni last (Kingsley, 2026-12-09).
  var TYPES = ['Active', 'Potential New Member', 'Associate', 'Half active', 'Leave of absence', 'Bad standing', 'Alumni'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var termN = function (c) { var p = String(c).split(' '); return +p[1] * 2 + (p[0] === 'Fall' ? 1 : 0); };
  var dayN = function (t) { var m = /^([A-Z][a-z]{2})\w* (\d+)$/.exec(t || ''); return m ? MONTHS.indexOf(m[1]) * 31 + +m[2] : null; };
  var money = function (v) { return '$' + Number(v).toFixed(2); };
  // Columns: t (header), g (group), ed (editable as: select | combo | text), k (kind, for filters and sorting), opts, r (right-aligned)
  var COLS = {
    status: { t: 'Status', g: 'Member', ed: 'select', k: 'choice', opts: TYPES },
    cls: { t: 'PNM class', g: 'Member', ed: 'combo', k: 'choice', opts: ['Spring 2027', 'Fall 2026', 'Spring 2026', 'Fall 2025', 'Spring 2025', 'Fall 2024', 'Spring 2024', 'Fall 2023', 'Spring 2020', 'Fall 2019'] },
    pos: { t: 'Position', g: 'Member', ed: 'combo', k: 'choice', opts: ['President', 'VP Service', 'VP Fellowship', 'VP Leadership', 'Secretary', 'Treasurer', 'Historian', 'Parliamentarian'] },
    pronouns: { t: 'Pronouns', g: 'Member', ed: 'select', k: 'choice', opts: ['he/him', 'she/her', 'they/them'] },
    full: { t: 'Full first name', g: 'Member', ed: 'text', k: 'text' },
    email: { t: 'Email', g: 'Member', ed: 'text', k: 'text' },
    phone: { t: 'Phone', g: 'Member', ed: 'text', k: 'text' },
    bday: { t: 'Birthday', g: 'Member', ed: 'text', k: 'date' },
    grad: { t: 'Graduation class', g: 'Member', ed: 'select', k: 'choice', opts: ['Spring 2027', 'Spring 2028', 'Fall 2028', 'Spring 2029', 'Spring 2030'] },
    natid: { t: 'National ID', g: 'Member', ed: 'text', k: 'text' },
    // From APOonline, by the import only. The last sign-in there isn't a column (Kingsley, 2026-12-29).
    reg: { t: 'Registered', g: 'Member', k: 'date' },
    family: { t: 'Family', g: 'Member', k: 'choice', opts: ['Phoenix', 'Redwood', 'Tidepool', 'No family'] },
    // Bigs and Littles (Kingsley, 2026-12-09): each a name type-ahead while editing (Components › Name type-ahead), a list of names when not.
    bigs: { t: 'Bigs', g: 'Member', ed: 'names', k: 'text' },
    littles: { t: 'Littles', g: 'Member', ed: 'names', k: 'text' },
    major: { t: 'Major', g: 'The chapter’s fields', ed: 'text', k: 'text' },
    hometown: { t: 'Hometown', g: 'The chapter’s fields', ed: 'text', k: 'text' },
    last: { t: 'Last signed in', g: 'Account', k: 'date' },
    tfa: { t: 'Two-step sign-in', g: 'Account', k: 'choice', opts: ['On', 'Off'] },
    bounces: { t: 'Email bounces', g: 'Account', k: 'choice', opts: ['Yes', 'No'] }
  };
  // Columns is one flat list (Kingsley, 2026-12-09: no groups; a field is just a column). No progress, money or missing-fields
  // columns: Reports reports on members.
  var COL_LIST = ['status', 'cls', 'pos', 'pronouns', 'full', 'email', 'phone', 'bday', 'grad', 'natid', 'reg', 'family', 'bigs', 'littles', 'major', 'hometown', 'last', 'tfa', 'bounces'];
  var DEF_COLS = ['status', 'pos', 'cls', 'email', 'phone', 'last'];
  var CONDS = { text: ['contains', 'is', 'is empty', 'isn’t empty'], choice: ['is', 'isn’t'], number: ['more than', 'less than', 'is'], date: ['before', 'after', 'in the last 30 days'], progress: ['is'] };
  var SAVED = [['Actives', '', 'fStatus=Active'], ['No major yet', 'major~is empty~', '']]; // [name, filter rows, everyday filters]
  var otCols = function (st) { return st.cols ? String(st.cols).split(',').filter(function (k) { return COLS[k]; }) : DEF_COLS.slice(); };
  var otSel = function (st) { return st.sel === true || st.sel === 'true' ? ['df', 'jl', 'mc', 'bc'] : st.sel ? String(st.sel).split(',').filter(Boolean) : []; };
  var otChg = function (st) { return st.chg ? String(st.chg).split(',').filter(Boolean) : []; };
  var otRows = function (st) { return st.frows ? String(st.frows).split(';').filter(Boolean).map(function (x) { var p = x.split('~'); return { c: p[0], o: p[1] || '', v: p[2] || '' }; }) : []; };
  var rowsStr = function (rows) { return rows.map(function (r) { return r.c + '~' + r.o + '~' + r.v; }).join(';'); };
  // Bigs and littles from the family tree: [[id, 'official' | 'unofficial']], plus the demo's picks (st.picks "row.col:id/id;…").
  var FT = function () { return window.FAMTREE || {}; };
  function bigsOf(id) { return FT().bigs ? FT().bigs(id) : []; }
  function littlesOf(id) { return FT().littles ? FT().littles(id) : []; }
  function namesOf(st, id, k) {
    var picked = st && st.picks ? String(st.picks).split(';').filter(function (x) { return x.split(':')[0] === id + '.' + k; })[0] : null;
    if (picked != null) return picked.split(':')[1] ? picked.split(':')[1].split('/').map(function (x) { var p = x.split('~'); return [p[0], p[1] || 'official']; }) : [];
    return k === 'bigs' ? bigsOf(id) : littlesOf(id);
  }
  // A row as the officer table reads it (st.graduated: Diego, Jordan and Maya were just graduated).
  function otRow(r0, st) { return st.graduated && ['df', 'jl', 'mc'].indexOf(r0[0]) >= 0 ? [r0[0], 'Alumni'].concat(r0.slice(2)) : r0; }
  function val(r, k) {
    var id = r[0], m = M(id);
    switch (k) {
      case 'status': return r[1];
      case 'cls': return m.cls; case 'pos': return r[2]; case 'pronouns': return m.pronouns; case 'full': return m.fullFirst || m.first;
      case 'email': return OT_EMAIL[id] != null ? OT_EMAIL[id] : m.email;
      case 'phone': return id === 'nw' ? '' : m.phone.replace(/^\(/, '+1 (');
      case 'bday': return OT_MISSING[id] && OT_MISSING[id].indexOf('bday') >= 0 ? '' : m.birthday ? m.birthday.slice(0, 3) + ' ' + m.birthday.split(' ')[1] : '';
      case 'grad': return valueOf('grad', m); case 'natid': return valueOf('natid', m);
      case 'reg': var y = /\d{4}/.exec(m.cls); return y ? (/^Spring/.test(m.cls) ? 'Feb ' : 'Sep ') + (3 + id.charCodeAt(1) % 20) + ', ' + y[0] : '';
      case 'family': return window.FAMTREE && window.FAMTREE.famOf ? window.FAMTREE.famOf(id) : 'No family';
      case 'bigs': case 'littles': return namesOf(null, id, k).map(function (b) { return D.member(b[0]) ? U.name(D.member(b[0])) : ''; }).filter(Boolean).join(', ');
      case 'major': return OT_MISSING[id] && OT_MISSING[id].indexOf('major') >= 0 ? '' : id === 'en' ? 'Undeclared' : valueOf('major', m);
      case 'hometown': return valueOf('hometown', m);
      case 'last': return r[3];
      case 'tfa': return r[4];
      case 'bounces': return OT_BOUNCE[id] ? 'Yes' : 'No';
    }
    return '';
  }
  // What a changed cell holds in the demo (a fixed email, a new phone number…).
  function changedVal(r, k, st) {
    var v = val(r, k), id = r[0], t = typedOf(st, id + '.' + k);
    if (t != null) return t;
    if (k === 'email') return id === 'gl' ? (st.failed === 'fixed' ? 'grace.liu@example.edu' : 'grace.liu@example') : v ? v.replace('exmaple', 'example').replace(/\.ed$/, '.edu') : U.name(M(id)).toLowerCase().replace(' ', '.') + '@example.edu';
    if (k === 'phone') return '+1 (619) 555-0186';
    if (k === 'major') return v || 'Undeclared';
    if (k === 'bday') return v || 'Apr 2';
    if (k === 'status') return ORDER[(ORDER.indexOf(v) + 1) % ORDER.length];
    if (k === 'pos') return v || 'Historian';
    return v;
  }
  // Sorting: each header's first press sorts the way people read it first (names A to Z, dates and classes newest first, numbers
  // largest first, progress most behind first); pressing it again reverses it. Empty cells sort last either way.
  var FIRST = { cls: 'desc', bday: 'asc', last: 'desc' };
  function sortKey(r, k) {
    if (k === 'name') return U.name(M(r[0])).toLowerCase();
    var v = val(r, k);
    if (k === 'status') return TYPES.indexOf(v);
    if (k === 'cls' || k === 'grad') return v ? termN(v) : null;
    if (k === 'last' || k === 'bday') return dayN(v);
    return v === '' || v == null ? null : String(v).toLowerCase();
  }
  function matches(r, f) {
    var v = val(r, f.c), c = COLS[f.c] || {};
    if (c.k === 'choice' || c.k === 'progress') { var vs = f.v ? f.v.split('/') : []; if (!vs.length) return true; var hit = vs.indexOf(String(v)) >= 0; return f.o === 'isn’t' ? !hit : hit; }
    if (c.k === 'text') { var s = String(v || '').toLowerCase(), q = String(f.v || '').toLowerCase(); return f.o === 'is empty' ? !s : f.o === 'isn’t empty' ? !!s : f.o === 'is' ? s === q : s.indexOf(q) >= 0; }
    if (c.k === 'number') { var n = +v || 0, t = parseFloat(String(f.v).replace(/[$,]/g, '')) || 0; return f.o === 'less than' ? n < t : f.o === 'is' ? n === t : n > t; }
    if (c.k === 'date') { var dn = dayN(v); if (dn == null) return false; if (f.o === 'in the last 30 days') return dn >= dayN('Feb 13'); var tn = dayN(f.v); return tn == null ? true : f.o === 'before' ? dn < tn : dn > tn; }
    return true;
  }
  function otFiltered(st) {
    var q = String(st.q || '').toLowerCase().trim(), rows = OT.map(function (r) { return otRow(r, st); });
    if (q) rows = rows.filter(function (r) { var m = M(r[0]); return (U.name(m) + ' ' + val(r, 'email') + ' ' + val(r, 'phone')).toLowerCase().indexOf(q) >= 0; });
    // The everyday filters (Kingsley, 2026-12-09): Status, Position, PNM class (several each, "/"-joined), Last signed in.
    var any = function (key, k) { var vs = st[key] ? String(st[key]).split('/') : []; if (vs.length) rows = rows.filter(function (r) { return vs.indexOf(String(val(r, k))) >= 0; }); };
    any('fStatus', 'status'); any('fPos', 'pos'); any('fCls', 'cls');
    if (st.fLast) rows = rows.filter(function (r) { var never = /^(Never|Not joined yet|No email)$/.test(r[3]), dn = dayN(r[3]); return st.fLast === 'Never' ? never : never ? st.fLast === 'Not in the last 30 days' : st.fLast === 'In the last 7 days' ? dn >= dayN('Mar 8') : st.fLast === 'In the last 30 days' ? dn >= dayN('Feb 13') : dn < dayN('Feb 13'); });
    // Opened from Reports › Profiles: missing one field, or any the chapter asks for; alumni left out until their chip is removed (fMissAll)
    if (st.fMiss) rows = rows.filter(function (r) { var ms = OT_MISSING[r[0]] || [], k = String(st.fMiss).toLowerCase(); return (st.fMissAll || val(r, 'status') !== 'Alumni') && (k === 'any field' ? ms.length > 0 : ms.indexOf(k === 'birthday' ? 'bday' : k) >= 0); });
    if (st.qNoEmail) rows = rows.filter(function (r) { return !val(r, 'email'); });
    if (st.qBounce) rows = rows.filter(function (r) { return OT_BOUNCE[r[0]]; });
    if (st.q2fa) rows = rows.filter(function (r) { return r[4] === 'Off'; });
    otRows(st).forEach(function (f) { rows = rows.filter(function (r) { return matches(r, f); }); });
    if (st.emptyQuick) rows = [];
    var k = st.sort || 'status', dir = st.dir || 'asc', s = dir === 'desc' ? -1 : 1; // Status, then Name, to start: alumni last
    return rows.slice().sort(function (a, b) {
      var x = sortKey(a, k), y = sortKey(b, k);
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; // empty cells last either way
      return s * (x < y ? -1 : x > y ? 1 : 0) || U.name(M(a[0])).localeCompare(U.name(M(b[0])));
    });
  }
  var nOn = function (st) { return (st.fStatus ? 1 : 0) + (st.fPos ? 1 : 0) + (st.fCls ? 1 : 0) + (st.fLast ? 1 : 0) + (st.qNoEmail ? 1 : 0) + (st.qBounce ? 1 : 0) + (st.q2fa ? 1 : 0) + otRows(st).length; };
  var CLEAR = 'rsm:members:fMiss=|fMissAll=|fStatus=|fPos=|fCls=|fLast=|qNoEmail=false|qBounce=false|q2fa=false|frows=|saved=|fo=|emptyQuick=false';

  /* ---------- The grid (Components › Table › Grid, Resizing columns, Editing in the grid; Kingsley, 2026-12-29) ----------
     State: cell (the selected cell "id.column") ; copen (its editor is open: a list, or the text being typed) ; taq (what's typed in
     a list's search) ; typed (values picked or typed, "id.column~encoded value;…", several joined with "/") ; oops (a position added
     by mistake, "id~Position;…") ; w (widths, "column~px;…", empty = the starting ones) ; edge (the header edge whose menu is open).
     The demo has the mouse and touch behaviour, and Shift+Left, Shift+Right and Shift+Enter on a header; DESIGN.md has the other keys. */
  window.ICONS['move-horizontal'] = '<path d="m18 8 4 4-4 4" /><path d="M2 12h20" /><path d="m6 8-4 4 4 4" />'; // Lucide (ISC), 2026-12-29
  var GW = { name: 222, status: 188, pos: 212, cls: 110, pronouns: 110, full: 140, email: 196, phone: 148, bday: 110, grad: 140, natid: 120, reg: 126, family: 140, bigs: 212, littles: 212, major: 160, hometown: 160, last: 126, tfa: 140, bounces: 126 };
  var GROW = { status: 1, name: 2, pos: 3, email: 3 };
  var pairs = function (s) { var o = {}; String(s || '').split(';').forEach(function (x) { var i = x.indexOf('~'); if (i > 0) o[x.slice(0, i)] = x.slice(i + 1); }); return o; };
  var unpairs = function (o) { return Object.keys(o).map(function (k) { return k + '~' + o[k]; }).join(';'); };
  var typedOf = function (st, key) { var t = pairs(st && st.typed)[key]; return t == null ? null : decodeURIComponent(t); };
  // The columns someone picks from, and how: one (a list), many (a search and checkboxes), names, bday.
  var pickKind = function (k) { return { status: 'one', pos: 'many', grad: 'one', bigs: 'names', littles: 'names', bday: 'bday' }[k] || ''; };
  var canType = function (k) { return ['pronouns', 'email', 'phone', 'natid', 'major', 'hometown'].indexOf(k) >= 0; };
  function lockWhy(id, k) {
    if (k === 'email' && id === 'df') return 'Edit in Settings.';
    if (k === 'email' && id === 'mc') return 'Only the member can edit this.';
    return k === 'cls' ? 'Set automatically.' : '';
  }
  function wrongWhy(k, v) {
    if (k === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return 'Enter an email address, like name@example.com.';
    if (k === 'phone' && v && !/^\s*\+(?!1)/.test(v) && String(v).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length !== 10) return 'Use 10 digits, like +1 (619) 555-0134. Outside the US, start with + and the country code.';
    return '';
  }
  // One cell as the grid reads it: its value, what it was, and why it's wrong or locked.
  function gcell(st, r, k, chg) {
    var id = r[0], key = id + '.' + k, was = val(r, k), changed = chg.indexOf(key) >= 0, names = pickKind(k) === 'names';
    var v = names ? namesOf(st, id, k).map(function (b) { return U.name(D.member(b[0])) + (b[1] === 'unofficial' ? ' (unofficial)' : ''); }).join('/') : changed ? changedVal(r, k, st) : was;
    if (names) was = String(was).split(', ').join('/');
    var many = k === 'pos' || names, lock = lockWhy(id, k);
    return { id: id, k: k, key: key, was: was, v: v, list: many ? String(v || '').split('/').filter(Boolean) : v ? [String(v)] : [], changed: changed, bad: changed ? wrongWhy(k, v) : '', lock: lock, can: !lock && !!(pickKind(k) || canType(k)), kind: pickKind(k) };
  }
  // Puts a value in a cell: the data-act pieces. Back to what it was, it's no longer a change.
  function putAct(st, c, v) {
    var t = pairs(st.typed), chg = otChg(st).filter(function (x) { return x !== c.key; });
    if (v === c.was) delete t[c.key]; else { t[c.key] = encodeURIComponent(v); chg.push(c.key); }
    return 'chg=' + chg.join(',') + '|typed=' + unpairs(t);
  }
  function gridTd(ctx, st, r, k, chg) {
    var c = gcell(st, r, k, chg), ed = !!st.edit && !isP(ctx), can = ed && c.can, sel = st.cell === c.key && !isP(ctx), base = 'rsm:members:edge=|taq=|cell=' + c.key + '|copen=';
    var soft = k === 'last' && /^(Never|Not joined yet|No email)$/.test(c.v) || k === 'bounces' && c.v === 'No';
    var red = k === 'email' && OT_BOUNCE[c.id] && !c.changed || k === 'bounces' && c.v === 'Yes', all = c.list.join(', ');
    var h = all ? '<span class="ot-v' + (soft ? ' muted' : red ? ' danger-text' : '') + '"' + (c.list.length > 1 ? ' data-all="' + esc(c.list.join('/')) + '"' : '') + '>' + esc(all) + '</span>' : '<span class="ot-v muted">' + (k === 'email' ? 'No email' : '—') + '</span>';
    var end = ed && c.bad ? I('circle-alert', 16) : ed && k === 'email' && c.lock ? I('lock', 12) : can && c.kind ? I('chevron-down', 16) : '';
    var act = base + (!can ? '' : c.kind ? (sel && st.copen ? '' : '1') : sel ? '1' : '');
    return '<td class="ot-c' + (c.kind ? ' ot-pick' : '') + (end ? ' ot-hasend' : '') + (ed ? can ? ' ot-rw' : ' ot-ro' : '') + (ed && c.changed ? ' ot-chg' : '') + (ed && c.bad ? ' ot-bad' : '') + (sel ? ' ot-on' : '') + '" role="gridcell" data-cell="' + c.key + '"' + (ed && !can ? ' aria-readonly="true"' : '') + (ed && c.bad ? ' aria-invalid="true"' : '') + (can && c.kind ? ' aria-haspopup="' + (c.kind === 'one' ? 'listbox' : 'dialog') + '" aria-expanded="' + !!(sel && st.copen) + '"' : '') + ' data-act="' + (isP(ctx) ? 'rsm:members:overlay=cell|cell=' + c.key : act) + '"><span class="ot-cv">' + h + '</span>' + (end ? '<span class="ot-end">' + end + '</span>' : '') + '</td>';
  }
  var gItem = function (on, text, act, cls, end, lead) { return '<a href="#" class="menu-item ot-gi' + (cls ? ' ' + cls : '') + '" role="option" aria-selected="' + !!on + '" data-act="' + act + '">' + lead + '<span class="ot-gt">' + text + '</span>' + (end || '') + '</a>'; };
  var gBox = function (on) { return '<span class="cb' + (on ? ' on' : '') + '" aria-hidden="true">' + (on ? I('check', 16) : '') + '</span>'; };
  // What floats over the grid for the selected cell: all of its value, its note, or its editor.
  function gridFloat(ctx, st, chg) {
    if (!st.cell || isP(ctx)) return '';
    var p = String(st.cell).split('.'), r0 = OT.filter(function (x) { return x[0] === p[0]; })[0], k = p[1]; if (!r0 || !COLS[k]) return '';
    var c = gcell(st, otRow(r0, st), k, chg), ed = !!st.edit, who = nm(c.id), open = ed && c.can && st.copen, sz = isD(ctx) ? 'sm' : 'md', S0 = 'rsm:members:';
    var wrap = function (cls, h, attrs) { return '<div class="ot-float ' + cls + '" data-at="' + c.key + '"' + (attrs || '') + '>' + h + '</div>'; };
    var pop = function (cls, h, role, label) { return wrap('popover menu ot-glist' + cls, h, ' role="' + role + '" aria-label="' + esc(label + ' for ' + who) + '"'); };
    var foot = function (off) { return '<div class="ot-gfoot"><span class="t-small muted">' + esc(off || '') + '</span>' + U.btn('Done', { size: sz, act: S0 + 'copen=|taq=' }) + '</div>'; };
    var q = String(st.taq || ''), find = function (ph) { return '<div class="inp ot-find focus" id="ot-find" tabindex="0" role="combobox" aria-expanded="true" aria-label="' + ph + '" data-taq="' + esc(q) + '">' + I('search', 16) + '<span class="v">' + (q ? esc(q) + '<span class="ta-caret"></span>' : '<span class="ta-caret"></span><span class="ph-text">' + ph + '</span>') + '</span></div>'; };
    var many = function (ph, body, off) { return pop(' many', find(ph) + '<div class="ot-gscroll" role="listbox" aria-multiselectable="true" aria-label="' + COLS[k].t + '">' + body + '</div>' + foot(off), 'dialog', COLS[k].t); };
    if (open && c.kind === 'one') {
      return pop('', (k === 'status' ? ORDER.concat(TYPES.filter(function (x) { return ORDER.indexOf(x) < 0; })) : ['None'].concat(COLS[k].opts)).map(function (o) {
        var v = o === 'None' ? '' : o, on = String(c.v || '') === v;
        return gItem(on, esc(o), S0 + putAct(st, c, v) + '|copen=', '', c.changed && v === c.was ? '<span class="t-small muted">Previous</span>' : '', '<span class="sel-ck">' + (on ? I('check', 16) : '') + '</span>');
      }).join(''), 'listbox', COLS[k].t);
    }
    if (open && c.kind === 'many') {
      // The positions held come first and stay in place when unticked; a new one goes after them.
      var held = String(c.was || '').split('/').filter(Boolean), now = c.list, oops = pairs(st.oops), all = held.concat(COLS[k].opts.filter(function (o) { return held.indexOf(o) < 0; }));
      var opts = all.filter(function (o) { return !q || o.toLowerCase().indexOf(q.toLowerCase()) >= 0; }), gone = held.filter(function (o) { return now.indexOf(o) < 0; });
      return many('Find a position', opts.map(function (o) {
        var on = now.indexOf(o) >= 0, next = all.filter(function (x) { return x === o ? !on : now.indexOf(x) >= 0; }), row = gItem(on, esc(o), S0 + putAct(st, c, next.join('/')) + '|taq=', '', '', gBox(on));
        if (held.indexOf(o) >= 0 && !on) { var o2 = pairs(st.oops), mark = oops[c.id] === o; if (mark) delete o2[c.id]; else o2[c.id] = o; row += gItem(mark, '<span aria-label="Added to ' + esc(o) + ' by mistake">Added by mistake</span>', S0 + 'oops=' + unpairs(o2), 'sub', '', gBox(mark)); }
        return row;
      }).join('') || '<div class="row-empty">No positions found.</div>', gone.length ? 'Removes ' + (gone.length === 1 ? gone[0] : gone.length + ' positions') : '');
    }
    if (open && c.kind === 'names') {
      var list = namesOf(st, c.id, k), start = k === 'bigs' ? bigsOf(c.id) : littlesOf(c.id), off = start.filter(function (b) { return !list.some(function (x) { return x[0] === b[0]; }); });
      var set = function (next) { var t = String(st.picks || '').split(';').filter(function (x) { return x && x.split(':')[0] !== c.key; }); return S0 + 'picks=' + t.concat([c.key + ':' + next.map(function (b) { return b[0] + (b[1] === 'unofficial' ? '~unofficial' : ''); }).join('/')]).join(';') + '|chg=' + (chg.indexOf(c.key) >= 0 ? chg : chg.concat([c.key])).join(',') + '|taq='; };
      var person = function (b, on) {
        var m = D.member(b[0]), un = b[1] === 'unofficial';
        return gItem(on, esc(U.name(m)), set(on ? list.filter(function (x) { return x[0] !== b[0]; }) : list.concat([b])), '', '', gBox(on) + U.av(m, 24)) +
          (on && k === 'bigs' ? gItem(un, '<span aria-label="' + esc(U.name(m)) + ' is an unofficial big">Unofficial</span>', set(list.map(function (x) { return x[0] === b[0] ? [x[0], un ? 'official' : 'unofficial'] : x; })), 'sub', '', gBox(un)) : '');
      };
      var chosen = list.map(function (b) { return person(b, true); }).join('') + off.map(function (b) { return person(b, false); }).join('');
      return many('Find a member', chosen + (q ? (chosen ? '<div class="menu-div" role="separator"></div>' : '') + (suggestions(st, c.id, k).map(function (x) {
        var m = D.member(x), tp = m.type === 'Potential New Member' ? 'PNM' : m.type;
        return '<a href="#" class="menu-item ta-opt" role="option" aria-selected="false" data-act="' + set(list.concat([[x, 'official']])) + '">' + U.av(m, 24) + '<span class="ta-opt-t"><span>' + esc(U.name(m)) + '</span><span class="t-small muted">' + esc(tp + ' · ' + m.cls) + '</span></span></a>';
      }).join('') || '<div class="row-empty">No members found.</div>') : ''));
    }
    if (open && c.kind === 'bday') {
      var bd = String(c.v || '').split(' '), part = function (label, v) { return '<div class="inp select" role="combobox" aria-label="' + label + '"><span class="v">' + (v ? esc(v) : '<span class="ph-text">' + label + '</span>') + '</span>' + I('chevron-down', 16) + '</div>'; };
      return pop(' ot-bday', '<div class="ob-bday">' + part('Month', bd[0]) + part('Day', bd[1]) + '</div><div class="ot-gfoot">' + U.btn('Clear', { v: 'invisible', size: sz, act: S0 + putAct(st, c, '') + '|copen=' }) + U.btn('Done', { size: sz, act: S0 + 'copen=' }) + '</div>', 'dialog', COLS[k].t);
    }
    var note = function (icon, text, cls) { return '<div class="ot-note' + (cls || '') + '">' + I(icon, 16) + '<span>' + esc(text) + '</span></div>'; };
    if (open) {
      var t0 = pairs(st.typed); delete t0[c.key];
      return wrap('ot-type', '<input id="ot-type" class="ot-in" type="text" value="' + esc(c.v || '') + '" aria-label="' + esc(COLS[k].t + ' for ' + who) + '" autocomplete="off" data-was="' + esc(c.was || '') + '" data-chg="' + chg.filter(function (x) { return x !== c.key; }).join(',') + '" data-typed="' + esc(unpairs(t0)) + '">' + (k === 'phone' ? note('phone', 'Format: +1 (619) 555-0134') : ''));
    }
    var n = ed && c.bad ? note('circle-alert', c.bad, ' bad') : ed && c.changed ? note('undo-2', 'Previous: ' + (String(c.was || '').split('/').join(', ') || (k === 'pos' ? 'Not assigned' : 'Empty'))) : ed && c.lock ? note('lock', c.lock) : k === 'email' && OT_BOUNCE[c.id] ? note('circle-alert', 'Bounced Mar 13') : '';
    return wrap('ot-full' + (ed && c.changed ? ' ot-chg' : ''), '<div class="ot-all">' + c.list.map(function (x) { return '<div>' + esc(x) + '</div>'; }).join('') + '</div>' + n);
  }
  // The menu a click or a tap on a header's edge opens.
  function edgeMenu(ctx, st) {
    if (!st.edge || isP(ctx)) return '';
    var it = function (icon, t, how) { return '<a href="#" class="menu-item" role="menuitem" data-width="' + how + '">' + I(icon, 16) + t + '</a>'; };
    return '<div class="ot-float popover menu ot-edgemenu" role="menu" data-edge-at="' + st.edge + '" aria-label="' + esc((st.edge === 'name' ? 'Name' : COLS[st.edge].t) + ' column width') + '">' + it('plus', 'Wider', '16') + it('minus', 'Narrower', '-16') + it('move-horizontal', 'Fit', 'fit') + '</div>';
  }
  // Phones: a tapped cell in full.
  function cellSheet(ctx, st) {
    var p = String(st.cell).split('.'), r = OT.filter(function (x) { return x[0] === p[0]; })[0], c = gcell(st, otRow(r, st), p[1], otChg(st));
    return SCR.sheet(ctx, { title: COLS[p[1]].t, body: '<p class="t-small muted">' + esc(nm(p[0])) + '</p>' + c.list.map(function (x) { return '<div class="ot-sv">' + esc(x) + '</div>'; }).join(''), foot: U.btn('Copy', { icon: 'copy', size: 'lg', full: true, act: 'rsm:members:overlay=|cell=|toast=Copied.' }) });
  }

  // Bigs and Littles as a field of chips, on phones' Edit details (Components › Name type-ahead); the grid has its own list.
  // Chips, then the caret; st.ta names the open cell ("hp.littles"), st.taq what's typed, st.tai the highlighted row
  // (none to start: Enter picks the first). Littles suggests PNMs first, Bigs actives first. A big chip's menu marks it Unofficial.
  var TA_POOL = ['lp', 'zm', 'rc', 'ed', 'kt', 'lr', 'ak', 'pr', 'jl', 'mc', 'df', 'hp', 'nw', 'am', 'en', 'gl', 'mb', 'sg', 'bc', 'ns', 'oh'];
  function suggestions(st, id, k) {
    var picked = namesOf(st, id, k).map(function (b) { return b[0]; }), q = String(st.taq || '').toLowerCase();
    var first = k === 'littles' ? 'Potential New Member' : 'Active';
    var pool = TA_POOL.filter(function (x) { var m = D.member(x); return m && x !== id && picked.indexOf(x) < 0 && (!q || (m.first + ' ' + m.last).toLowerCase().split(' ').some(function (w) { return w.indexOf(q) === 0; })); });
    return pool.filter(function (x) { return D.member(x).type === first; }).concat(pool.filter(function (x) { return D.member(x).type !== first; }).sort(function (a, b) { return U.name(D.member(a)).localeCompare(U.name(D.member(b))); })).slice(0, 8);
  }
  function namesCell(ctx, st, r, k, chg) {
    var id = r[0], key = id + '.' + k, list = namesOf(st, id, k), changed = chg.indexOf(key) >= 0;
    var nm1 = function (b) { var m = D.member(b[0]); return m ? U.name(m) : ''; };
    if (!(st.edit && !isP(ctx))) {
      var txt = list.map(function (b) { return esc(nm1(b)) + (b[1] === 'unofficial' ? ' <span class="muted">(unofficial)</span>' : ''); }).join(', ');
      var plain = list.map(function (b) { return nm1(b) + (b[1] === 'unofficial' ? ' (unofficial)' : ''); }).join(', ');
      return '<td class="ot-names"' + (plain ? ' title="' + esc(plain) + '"' : '') + '>' + (txt ? '<span class="ot-names-t">' + txt + '</span>' : '<span class="muted">—</span>') + '</td>';
    }
    var open = st.ta === key, q = open ? String(st.taq || '') : '', hi = open && st.tai != null && st.tai !== '' ? +st.tai : -1;
    var pickStr = function (next) { var others = st.picks ? String(st.picks).split(';').filter(function (x) { return x && x.split(':')[0] !== key; }) : []; return others.concat([key + ':' + next.map(function (b) { return b[0] + (b[1] === 'unofficial' ? '~unofficial' : ''); }).join('/')]).join(';'); };
    var withChg = chg.indexOf(key) >= 0 ? chg : chg.concat([key]);
    var chips = list.map(function (b, i) {
      var m = D.member(b[0]); if (!m) return '';
      var rest = list.filter(function (x, j) { return j !== i; });
      var menuOpen = st.tam === key + '.' + b[0];
      var chip = '<span class="ta-chip' + (b[1] === 'unofficial' ? ' unoff' : '') + '">' +
        (k === 'bigs' ? '<button type="button" class="ta-chip-b" aria-haspopup="menu" aria-expanded="' + menuOpen + '" aria-label="' + esc(U.name(m)) + ', ' + b[1] + '. Change or remove" data-act="rsm:members:tam=' + (menuOpen ? '' : key + '.' + b[0]) + '">' + '<span>' + esc(U.name(m)) + '</span>' + (b[1] === 'unofficial' ? '<span class="muted"> (unofficial)</span>' : '') + '</button>' : '<span>' + esc(U.name(m)) + '</span>' + (b[1] === 'unofficial' ? '<span class="muted"> (unofficial)</span>' : '')) +
        '<button type="button" class="ta-x" aria-label="Remove ' + esc(U.name(m)) + '" data-act="rsm:members:picks=' + pickStr(rest) + '|chg=' + withChg.join(',') + '|tam=">' + I('x', 12) + '</button></span>';
      if (menuOpen) {
        var setKind = function (kind) { return 'rsm:members:picks=' + pickStr(list.map(function (x, j) { return j === i ? [x[0], kind] : x; })) + '|chg=' + withChg.join(',') + '|tam='; };
        chip = '<span class="menu-anchor ta-chip-a">' + chip + '<div class="popover menu open-in ta-kind" role="menu" aria-label="' + esc(U.name(m)) + '">' +
          [['official', 'Official'], ['unofficial', 'Unofficial']].map(function (o) { return '<a href="#" class="menu-item" role="menuitemradio" aria-checked="' + (b[1] === o[0]) + '" data-act="' + setKind(o[0]) + '"><span class="sel-ck">' + (b[1] === o[0] ? I('check', 16) : '') + '</span>' + o[1] + '</a>'; }).join('') + '</div></span>';
      }
      return chip;
    }).join('');
    var sug = open && q ? suggestions(st, id, k) : [];
    var listH = open && q ? '<div class="popover menu open-in ta-list" role="listbox" id="ta-' + id + '-' + k + '" aria-label="' + (k === 'bigs' ? 'Bigs' : 'Littles') + '">' + (sug.length ? sug.map(function (x, i) {
      var m = D.member(x), tp = { 'Potential New Member': 'PNM', Alum: 'Alumni' }[m.type] || m.type;
      return '<a href="#" class="menu-item ta-opt' + (i === hi ? ' is-hi' : '') + '" role="option" id="ta-o-' + x + '" aria-selected="' + (i === hi) + '" data-act="rsm:members:picks=' + pickStr(list.concat([[x, 'official']])) + '|chg=' + withChg.join(',') + '|taq=|tai=">' + U.av(m, 24) + '<span class="ta-opt-t"><span>' + esc(U.name(m)) + '</span><span class="t-small muted">' + esc(tp + ' · ' + m.cls) + '</span></span></a>';
    }).join('') : '<div class="row-empty">No members match “' + esc(q) + '”.</div>') + '</div>' : '';
    var field = '<div class="inp ta-field' + (open ? ' focus' : '') + (changed ? ' changed' : '') + '" tabindex="0"' + (open ? ' id="ta-field" data-taq="' + esc(q) + '" data-tai="' + hi + '"' : '') + ' role="combobox" aria-expanded="' + !!(open && q) + '" aria-haspopup="listbox"' + (open && q ? ' aria-controls="ta-' + id + '-' + k + '"' : '') + (hi >= 0 && sug[hi] ? ' aria-activedescendant="ta-o-' + sug[hi] + '"' : '') + ' aria-label="' + (k === 'bigs' ? 'Bigs' : 'Littles') + ' of ' + esc(nm(id)) + '" data-act="rsm:members:ta=' + key + '|taq=' + (k === 'littles' ? 'l' : 'a') + '|tai=">' +
      chips + '<span class="ta-q">' + (q ? esc(q) + '<span class="ta-caret"></span>' : list.length ? (open ? '<span class="ta-caret"></span>' : '') : '<span class="ph-text">Type a name</span>') + '</span></div>';
    var menuHere = st.tam && String(st.tam).indexOf(key + '.') === 0;
    return '<td class="edit ot-e-names' + (open || menuHere ? ' ta-open' : '') + '">' + field + listH + '</td>';
  }
  function sortTh(st, k, label, right) {
    var cur = (st.sort || 'status') === k, dir = st.dir || 'asc', first = FIRST[k] || 'asc', next = cur ? (dir === 'asc' ? 'desc' : 'asc') : first;
    var icon = cur ? (dir === 'asc' ? 'arrow-up' : 'arrow-down') : 'arrow-up-down';
    return '<button class="sort' + (cur ? ' on' : '') + '" type="button" id="ot-h-' + k + '" data-act="rsm:members:cell=|copen=|edge=|sort=' + k + '|dir=' + next + '">' + esc(label) + ' ' + I(icon, 12) + '</button>';
  }
  var ariaSort = function (st, k) { return (st.sort || 'status') === k ? ' aria-sort="' + ((st.dir || 'asc') === 'asc' ? 'ascending' : 'descending') + '"' : ' aria-sort="none"'; };
  function moreBtn(ctx, st, id) {
    var open = st.overlay === 'rowmenu' && (st.who || 'jl') === id;
    return U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + nm(id), size: isD(ctx) ? 'sm' : 'lg', act: open ? 'rsm:members:overlay=|who=' : 'rsm:members:overlay=rowmenu|who=' + id, cls: isD(ctx) ? 'mb-more' : '', attrs: { 'data-ot-more': id, 'aria-expanded': open ? 'true' : 'false' } });
  }

  function membersTab(ctx, st, out) {
    var d = isD(ctx), p = isP(ctx), ed = !p && !!st.edit, w = !p && !ed; // w: the checkbox column (tablet and desktop, hidden while editing)
    var cols = otCols(st), chg = otChg(st), n = nOn(st), q = st.q || '';
    var fOpen = st.overlay === 'filter', cOpen = st.overlay === 'cols';
    // The search row: Search members, then Filter (with its counter) and Columns, default buttons at the field's height.
    var fBtn = '<button type="button" class="btn' + (p ? ' lg' : '') + (fOpen ? ' is-open' : '') + '" aria-haspopup="dialog" aria-expanded="' + fOpen + '" data-act="rsm:members:overlay=' + (fOpen ? '' : 'filter') + '|fo=">' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (n ? U.counter(n) : '') + '</button>';
    var cBtn = p ? U.btn('', { icon: 'columns-3', aria: 'Columns', size: 'lg', cls: 'sq', act: 'rsm:members:overlay=' + (cOpen ? '' : 'cols') + '|cpick=' }) : '<button type="button" class="btn' + (p ? ' lg' : '') + (cOpen ? ' is-open' : '') + '" aria-haspopup="dialog" aria-expanded="' + cOpen + '" data-act="rsm:members:overlay=' + (cOpen ? '' : 'cols') + '|cpick=">' + I('columns-3', 16) + '<span class="lt">Columns</span></button>';
    var search = '<div class="searchrow ot-search">' + U.input({ icon: 'search', ph: 'Search members', aria: 'Search members', value: q, live: !!ctx.demo, id: 'ot-q', clear: !!q, clearAct: 'rs:members:q:' }) +
      '<span class="menu-anchor r ro-fanchor">' + fBtn + (fOpen && !p ? '<div class="popover menu open-in ro-fpop ot-fpop" role="dialog" aria-label="Filter members">' + filterBody(ctx, st) + '<div class="ot-pop-end"><a href="#" data-act="' + CLEAR + '">Clear all</a></div></div>' : '') + '</span>' +
      '<span class="menu-anchor r ro-fanchor">' + cBtn + (cOpen && !p ? '<div class="popover menu open-in ro-fpop ot-cpop" role="dialog" aria-label="Columns">' + colsBody(ctx, st) + '</div>' : '') + '</span></div>' + chipsHtml(st);
    if (st.loading) return search + U.box({ head: '<h2 class="t-section">Members</h2>', body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="cbcol"></th><th>Name</th>' + cols.map(function (k) { return '<th>' + esc(COLS[k].t) + '</th>'; }).join('') + '</tr></thead></table></div>' + U.skelRows(5) });
    var typN = OT !== BASE.table || q || n !== 1 ? null : st.qNoEmail ? 9 : { Active: 52, 'Potential New Member': 18, Alumni: 531 }[st.fStatus];
    var rows = otFiltered(st), nRows = st.emptyQuick ? 0 : typN || rows.length, shownRows = pageOf(ctx, st, rows), sel = st.sel === 'page' ? shownRows.map(function (r) { return r[0]; }) : otSel(st), selAll = !!st.selAll, nSel = selAll ? OT_TOTAL : sel.length;
    var pageIds = shownRows.map(function (r) { return r[0]; }), pageSel = pageIds.length && pageIds.every(function (id) { return sel.indexOf(id) >= 0; });
    var flagged = !!(q || n || st.fMiss), nHid = selAll ? 0 : sel.filter(function (id) { return pageIds.indexOf(id) < 0; }).length; // selected, but not on screen
    var cbx = function (on, label, act) { return '<span class="cb' + (on ? ' on' : '') + '" role="checkbox" aria-checked="' + !!on + '" aria-label="' + esc(label) + '" data-act="' + act + '" tabindex="0">' + (on ? I('check', 16) : '') + '</span>'; };
    var toggle = function (id) { var on = sel.indexOf(id) >= 0, next = on ? sel.filter(function (x) { return x !== id; }) : sel.concat([id]); return 'rsm:members:sel=' + next.join(',') + '|selAll=false'; };
    var allAct = pageSel ? 'rsm:members:sel=|selAll=false' : 'rsm:members:sel=' + pageIds.join(',') + '|selAll=false';
    var body;
    if (!rows.length) {
      var only = !q && n === 1 && (st.qBounce || st.qNoEmail);
      var title = !q && only ? (st.qNoEmail ? 'Everyone has an email.' : 'No emails are bouncing.') : 'No members found.';
      body = U.empty({ icon: only ? 'check' : 'search', title: title, btn: U.btn(q ? 'Clear search' : 'Clear filters', { act: q ? 'rs:members:q:' : CLEAR, size: d ? 'md' : 'lg' }) });
    } else {
      var wide = pairs(st.w), colW = function (k) { return !p && +wide[k] || (p && k === 'name' ? 240 : GW[k]); }, anyGrow = cols.some(function (k) { return GROW[k]; });
      var trs = shownRows.map(function (r, i) {
        var id = r[0], m = M(id), on = selAll || sel.indexOf(id) >= 0;
        // No labels under the name (Kingsley, 2026-12-09): every row is one height; bounces show in the Email and Email bounces columns.
        var nameH = '<span class="mb-nm"><span class="ot-nl"><a href="#" class="strong mb-name" data-go="profile:' + id + '">' + esc(U.name(m)) + '</a>' + (d && m.pronouns ? ' <span class="muted t-small">' + esc(m.pronouns) + '</span>' : '') + '</span></span>';
        var nameCell = '<span class="who">' + (p ? cbx(on, 'Select ' + U.name(m), toggle(id)) : '') + U.av(m, 24) + nameH + (p ? moreBtn(ctx, st, id) : '') + '</span>';
        return '<tr' + (on && !ed ? ' class="mb-on"' : '') + '>' + (p ? '' : ed ? '<td class="cbcol ot-num">' + (i + 1) + '</td>' : '<td class="cbcol">' + cbx(on, 'Select ' + U.name(m), toggle(id)) + '</td>') + '<td class="sticky-col' + (ed ? ' ot-ro' : '') + '" role="rowheader">' + nameCell + '</td>' +
          cols.map(function (k) { return gridTd(ctx, st, r, k, chg); }).join('') + (p ? '' : '<td class="ot-fillc" aria-hidden="true"></td><td class="ot-more">' + moreBtn(ctx, st, id) + '</td>') + '</tr>';
      }).join('');
      var edgeH = function (k) { return p ? '' : '<span class="ot-edge' + (st.edge === k ? ' is-on' : '') + '" data-edge="' + k + '" title="Drag to resize"></span>'; };
      var colH = function (k) { return '<col data-col="' + k + '" data-w="' + colW(k) + '" data-grow="' + (GROW[k] || (anyGrow ? 0 : 1)) + '">'; };
      var side = function (w0, cls) { return '<col' + (cls ? ' class="' + cls + '"' : '') + ' data-w="' + w0 + '" data-grow="0">'; };
      var th = '<colgroup>' + (p ? '' : side(d ? 40 : 44)) + colH('name') + cols.map(colH).join('') + (p ? '' : side(0, 'ot-fill') + side(44)) + '</colgroup><thead><tr>' + (p ? '' : '<th class="cbcol">' + (ed ? '<span class="sr-only">Row</span>' : cbx(pageSel, 'Select all', allAct)) + '</th>') + '<th class="sticky-col"' + ariaSort(st, 'name') + '>' + (!p ? '' : '<span class="who">' + cbx(pageSel, 'Select all', allAct) + '<span>') + sortTh(st, 'name', 'Name') + (!p ? '' : '</span></span>') + edgeH('name') + '</th>' +
        cols.map(function (k) { return '<th' + ariaSort(st, k) + '>' + sortTh(st, k, COLS[k].t) + edgeH(k) + '</th>'; }).join('') + (p ? '' : '<th class="ot-fillc" aria-hidden="true"></th><th class="ot-more"><span class="sr-only">Actions</span></th>') + '</tr></thead>';
      body = '<div class="tbl-wrap" style="position:relative"><table class="tbl ot-tbl ot-grid' + (ed ? ' ot-editing' : '') + '" role="grid" aria-label="Members"' + (ed ? '' : ' aria-readonly="true"') + (st.w ? ' data-resized' : '') + '>' + th + '<tbody>' + trs + '</tbody></table></div><span class="fade-edge"></span>';
    }
    // The box header: the count; with selected rows, the bulk bar (Components › Table › Selected rows); with unsaved edits,
    // "2 unsaved changes" (desktop: with Discard and a green Save changes; tablet: the sticky bar holds them).
    // Saving or discarding returns the table to read only (Kingsley, 2026-12-09: "Edit table" first, so nobody changes data by accident).
    var nChg = chg.length, saveAct = chg.indexOf('gl.email') >= 0 && st.failed !== 'fixed' && !st.failed ? 'rsm:members:chg=gl.email|failed=true' : 'rsm:members:chg=|typed=|oops=|cell=|copen=|failed=|edit=|taq=|toast=Saved.';
    var discardAct = 'rsm:members:chg=|typed=|oops=|cell=|copen=|failed=|picks=|edit=|taq=';
    var headH, aside = '';
    if (nSel && !ed) {
      var copyN = function (what) { return 'toast:Copied ' + nSel + ' ' + what + (nSel === 1 ? '' : 's') + '.'; };
      headH = '<div class="bulk-bar ot-bulk"><b>' + nSel + ' selected</b>' + (nHid ? '<span class="muted">' + nHid + ' not shown</span>' : '') + (pageSel && !selAll ? '<a href="#" data-act="rs:members:selAll:true">Select all ' + OT_TOTAL + '</a>' : '') + '<a href="#" data-act="rsm:members:sel=|selAll=false">Clear</a>' +
        '<span class="ot-bulk-btns">' + U.btn('Edit…', { icon: 'pencil', size: 'sm', act: 'rsm:members:overlay=bulkedit|bfo=|bvo=' }) + U.btn('Graduate…', { icon: 'graduation-cap', size: 'sm', act: 'rs:members:overlay:graduate' }) + U.btn('Email…', { icon: 'mail', size: 'sm', go: 'email-new' }) + '</span></div>';
      // Copy emails and Copy phones are in Reports now (Kingsley, 2026-12-09), not on Membership.
    } else if (nChg && ed) {
      headH = '<h2 class="t-section">' + nChg + (nChg === 1 ? ' unsaved change' : ' unsaved changes') + '</h2>';
      if (d) aside = U.btn('Discard', { size: 'md', act: discardAct }) + U.btn('Save changes', { v: 'primary', size: 'md', act: saveAct });
      else out.bar = U.btn('Save changes', { v: 'primary', size: 'bar', cls: 'grow', act: saveAct }) + U.btn('Discard', { size: 'bar', act: discardAct });
    } else if (ed) {
      headH = '<h2 class="t-section">Editing</h2>';
      aside = U.btn('Done', { size: d ? 'sm' : 'md', act: discardAct });
    } else {
      headH = '<h2 class="t-section">' + (flagged ? nRows + (nRows === 1 ? ' member' : ' members') : OT_TOTAL + ' members') + '</h2>';
      if (!p && rows.length) aside = U.btn('Download CSV', { icon: 'download', size: d ? 'sm' : 'md', act: 'toast:Downloaded members-2027-03-15.csv.' }) + U.btn('Edit table', { icon: 'pencil', size: d ? 'sm' : 'md', act: 'rsm:members:edit=1|sel=|selAll=false|cell=' + (rows[0] ? rows[0][0] : '') + '.status|copen=|edge=' });
    }
    var box = '<section class="box ot-box' + (nSel ? ' ot-sel' : '') + '"><div class="box-h"' + (nSel ? ' style="padding:0"' : '') + '>' + headH + (aside ? '<div class="aside">' + aside + '</div>' : '') + '</div>' + body + '</section>';
    if (rows.length) box = '<div class="ot-hold">' + box + gridFloat(ctx, st, chg) + edgeMenu(ctx, st) + '</div>';
    var flash = st.failed === true || st.failed === 'true' ? (!p ? U.flash('danger', '1 row wasn’t saved.', '<a href="#" data-act="rsm:members:cell=gl.email|copen=">Grace Liu: Enter an email address, like name@example.com.</a>') + '<div style="height:16px"></div>' : '') : '';
    var pager = !rows.length ? '' : !p ? (flagged && nRows <= 25 ? '' : U.pager({ total: flagged ? nRows : OT_TOTAL })) : flagged ? '' : U.showMore({ plain: true, shown: st.more ? Math.max(100, shownRows.length) : Math.min(50, OT_TOTAL), total: OT_TOTAL, act: 'rs:members:more:true' }); // rule B of How a list loads more
    // Members with no email can't sign in (Kingsley, 2026-12-17): a flash while any has none, linking to the No email filter.
    var nNo = OT === BASE.table ? 9 : OT.filter(function (r) { return !val(r, 'email'); }).length, noFlash = '';
    if (nNo && !ed && !st.noFlash && !st.emptyQuick) noFlash = U.flash('info', st.qNoEmail ? 'Adding an email sends their invitation.' : nNo + (nNo === 1 ? ' member has' : ' members have') + ' no email and can’t sign in. <a href="#" aria-label="Show members with no email" data-act="rsm:members:qNoEmail=true">Show</a>') + '<div style="height:16px"></div>';
    return noFlash + search + flash + box + pager;
  }

  function chipsHtml(st) {
    var chip = function (k, v, act, label) { return '<button type="button" class="chip" aria-label="Remove filter: ' + esc(label || ((k ? k + ' ' : '') + v)) + '" data-act="' + act + '">' + (k ? esc(k) + ' ' : '') + '<b>' + esc(v) + '</b>' + I('x', 16) + '</button>'; };
    var rows = otRows(st), out = '';
    [['fStatus', 'Status'], ['fPos', 'Position'], ['fCls', 'PNM class']].forEach(function (x) { if (st[x[0]]) out += chip(x[1], String(st[x[0]]).split('/').join(', '), 'rsm:members:' + x[0] + '=|saved=|emptyQuick=false'); });
    if (st.fMiss) out += chip('Missing', st.fMiss, 'rsm:members:fMiss=|fMissAll=') + (st.fMissAll ? '' : chip('Status isn’t', 'Alumni', 'rsm:members:fMissAll=true')); // opened from Reports › Profiles
    if (st.fLast) out += chip('Last signed in', st.fLast.charAt(0).toLowerCase() + st.fLast.slice(1), 'rsm:members:fLast=|saved=|emptyQuick=false');
    [['qNoEmail', 'No email'], ['qBounce', 'Email bounces'], ['q2fa', 'Two-step sign-in off']].forEach(function (x) { if (st[x[0]]) out += chip('', x[1], 'rsm:members:' + x[0] + '=false|emptyQuick=false'); });
    rows.forEach(function (f, i) {
      var c = COLS[f.c], rest = rowsStr(rows.filter(function (x, j) { return j !== i; })), act = 'rsm:members:frows=' + rest + '|saved=|emptyQuick=false';
      if (!c) return;
      if (c.k === 'choice' || c.k === 'progress') out += chip(c.t + (f.o === 'isn’t' ? ' isn’t' : ''), f.v ? f.v.split('/').join(', ') : 'any', act);
      else if (f.o === 'is empty' || f.o === 'isn’t empty' || f.o === 'in the last 30 days') out += chip(c.t, f.o, act);
      else out += chip(c.t + ' ' + f.o, f.v || '…', act);
    });
    return out ? '<div class="chips">' + out + '<a href="#" data-act="' + CLEAR + '">Clear filters</a></div>' : '';
  }

  // A select drawn as the field (selbtn), its list under it while open. o: { value, aria, open (act toggling it), isOpen, items: [[text, act, on]] , cls }
  function miniSelect(o) {
    var b = '<button type="button" class="inp select selbtn' + (o.isOpen ? ' focus' : '') + (o.cls ? ' ' + o.cls : '') + '" aria-haspopup="listbox" aria-expanded="' + !!o.isOpen + '" aria-label="' + esc(o.aria) + '" data-act="' + o.open + '">' + (o.icon ? I(o.icon, 16) : '') + '<span class="v">' + (o.value ? '<span class="vt">' + esc(o.value) + '</span>' : '<span class="ph-text">' + esc(o.ph || 'Choose') + '</span>') + '</span>' + I('chevron-down', 16) + '</button>';
    var list = o.isOpen ? '<div class="popover menu open-in sel-menu ot-list" role="listbox" aria-label="' + esc(o.aria) + '"' + (o.multi ? ' aria-multiselectable="true"' : '') + '>' + o.items.map(function (it) {
      return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + !!it[2] + '" data-act="' + it[1] + '"><span class="sel-ck">' + (it[2] ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(it[0]) + '</span></a>';
    }).join('') + '</div>' : '';
    return '<span class="sel-anchor' + (o.wrap ? ' ' + o.wrap : '') + '">' + b + list + '</span>';
  }

  // The Filter panel, built from the columns (Members and access › The officer table › Filter).
  function filterBody(ctx, st) {
    var rows = otRows(st), fo = st.fo || '', cols = COL_LIST.filter(function (k) { return ['status', 'pos', 'cls', 'last', 'bounces', 'tfa'].indexOf(k) < 0; });
    var set = function (next, extra) { return 'rsm:members:frows=' + rowsStr(next) + '|fo=|saved=|emptyQuick=false' + (extra || ''); };
    var saved = miniSelect({ aria: 'Saved filters', value: st.saved || '', ph: 'Choose a saved filter', isOpen: fo === 'saved', open: 'rs:members:fo:' + (fo === 'saved' ? '' : 'saved'), items: SAVED.map(function (s) {
      return [s[0], 'rsm:members:frows=' + s[1] + '|fStatus=|fPos=|fCls=|fLast=|qNoEmail=false|qBounce=false|q2fa=false|saved=' + s[0] + '|fo=' + (s[2] ? '|' + s[2] : ''), st.saved === s[0]];
    }) });
    // The everyday filters (Kingsley, 2026-12-09): Status, Position and PNM class (comboboxes choosing several), Last signed in.
    var multi = function (key, label, ph, opts) {
      var vs = st[key] ? String(st[key]).split('/') : [], open = fo === key;
      return U.field({ label: label, input: miniSelect({ aria: label, value: vs.join(', '), ph: ph, multi: true, isOpen: open, open: 'rs:members:fo:' + (open ? '' : key), icon: 'search', items: opts.map(function (o) {
        var on = vs.indexOf(o) >= 0, next = on ? vs.filter(function (x) { return x !== o; }) : vs.concat([o]);
        return [o, 'rsm:members:' + key + '=' + next.join('/') + '|saved=|emptyQuick=false', on];
      }) }) });
    };
    var LAST = ['Any time', 'In the last 7 days', 'In the last 30 days', 'Not in the last 30 days', 'Never'];
    var lastSel = U.field({ label: 'Last signed in', input: miniSelect({ aria: 'Last signed in', value: st.fLast || 'Any time', isOpen: fo === 'fLast', open: 'rs:members:fo:' + (fo === 'fLast' ? '' : 'fLast'), items: LAST.map(function (o) { return [o, 'rsm:members:fLast=' + (o === 'Any time' ? '' : o) + '|fo=|saved=|emptyQuick=false', (st.fLast || 'Any time') === o]; }) }) });
    var everyday = multi('fStatus', 'Status', 'Any status', TYPES) + multi('fPos', 'Position', 'Any position', COLS.pos.opts) + multi('fCls', 'PNM class', 'Any PNM class', COLS.cls.opts) + lastSel;
    var quick = [['qNoEmail', 'No email'], ['qBounce', 'Email bounces'], ['q2fa', 'Two-step sign-in off']].map(function (x) {
      return U.check(!!st[x[0]], x[1], null, 'rsm:members:' + x[0] + '=' + !st[x[0]] + '|saved=|emptyQuick=false');
    }).join('');
    var rowH = rows.map(function (f, i) {
      var c = COLS[f.c] || COLS.status, conds = CONDS[c.k];
      var replace = function (nf) { return rows.map(function (x, j) { return j === i ? nf : x; }); };
      var colSel = miniSelect({ aria: 'Column', value: c.t, isOpen: fo === 'c' + i, open: 'rs:members:fo:' + (fo === 'c' + i ? '' : 'c' + i), cls: 'ot-fc', items: cols.map(function (k) {
        var ck = COLS[k]; return [ck.t, set(replace({ c: k, o: CONDS[ck.k][0], v: ck.opts ? ck.opts[0] : ck.k === 'number' ? '0' : '' })), k === f.c];
      }) });
      var condSel = miniSelect({ aria: 'Condition', value: f.o, isOpen: fo === 'o' + i, open: 'rs:members:fo:' + (fo === 'o' + i ? '' : 'o' + i), cls: 'ot-fo', items: conds.map(function (o) { return [o, set(replace({ c: f.c, o: o, v: f.v })), o === f.o]; }) });
      var value = '';
      if (c.k === 'choice' || c.k === 'progress') {
        var vs = f.v ? f.v.split('/') : [];
        value = miniSelect({ aria: 'Value', value: vs.join(', '), ph: 'Choose', multi: true, isOpen: fo === 'v' + i, open: 'rs:members:fo:' + (fo === 'v' + i ? '' : 'v' + i), cls: 'ot-fv', items: c.opts.map(function (o) {
          var on = vs.indexOf(o) >= 0, next = on ? vs.filter(function (x) { return x !== o; }) : vs.concat([o]);
          return [o, 'rsm:members:frows=' + rowsStr(replace({ c: f.c, o: f.o, v: next.join('/') })) + '|saved=|emptyQuick=false', on]; // a combobox choosing several: it stays open
        }) });
      } else if (!/^(is empty|isn’t empty|in the last 30 days)$/.test(f.o)) {
        value = '<div class="inp ot-fv"><input type="text" value="' + esc(f.v) + '" aria-label="Value" placeholder="' + (c.k === 'date' ? 'Mar 1' : c.k === 'number' ? '0' : 'Type a value') + '"></div>';
      }
      var x = U.btn('', { v: 'icon', icon: 'x', aria: 'Remove filter ' + (i + 1), size: isD(ctx) ? 'md' : 'lg', act: set(rows.filter(function (y, j) { return j !== i; })) });
      return '<div class="ot-frow">' + colSel + x + '<div class="ot-fval">' + condSel + value + '</div></div>';
    }).join('');
    // "Add a filter" adds the next column nobody's filtering on yet, its first condition and value.
    var used = rows.map(function (f) { return f.c; }), nextC = ['major', 'family', 'hometown', 'bday'].filter(function (k) { return used.indexOf(k) < 0; })[0] || 'major', nc = COLS[nextC];
    var add = U.btn('Add a filter', { v: 'invisible', icon: 'plus', size: isD(ctx) ? 'md' : 'lg', act: set(rows.concat([{ c: nextC, o: CONDS[nc.k][0], v: nc.opts ? nc.opts[0] : '' }]).map(function (f) { if (f.c === 'major' && !f.v && f.o === 'contains') f.o = 'is empty'; return f; })) });
    return '<div class="field"><div class="f-label">Saved filters</div>' + saved + '</div>' + '<div class="ot-every">' + everyday + '</div><div class="ot-quick">' + quick + '</div>' +
      '<div class="pick-h ot-ch">More filters</div>' + (rows.length ? '<div class="ot-frows">' + rowH + '</div>' : '') + '<div class="ot-add">' + add + '</div>' +
      '<a href="#" class="ot-save" data-act="rsm:members:overlay=savefilter|fo=">' + I('bookmark', 16) + 'Save this filter</a>';
  }

  // Columns: grouped checkbox rows; each shown column has a drag handle (grip-vertical) to set the order. Space on a handle picks
  // the column up, the arrow keys move it, Space or Escape puts it down (the demo listens below).
  function colsBody(ctx, st) {
    var cols = otCols(st), pick = st.cpick || '';
    // One flat list (Kingsley, 2026-12-09): the shown columns in their order, then the rest.
    var body = [COL_LIST].map(function (all) {
      var shown = all.filter(function (k) { return cols.indexOf(k) >= 0; }).sort(function (a, b) { return cols.indexOf(a) - cols.indexOf(b); }), hidden = all.filter(function (k) { return cols.indexOf(k) < 0; });
      return shown.concat(hidden).map(function (k) {
        var on = cols.indexOf(k) >= 0, next = on ? cols.filter(function (x) { return x !== k; }) : cols.concat([k]);
        var handle = on ? '<button type="button" id="ot-grip-' + k + '" class="btn icon ot-grip' + (pick === k ? ' is-picked' : '') + '" draggable="true" data-col="' + k + '" aria-label="Move ' + esc(COLS[k].t) + (pick === k ? ', picked up. Use the arrow keys, then Space to put it down' : '') + '" aria-pressed="' + (pick === k) + '" data-act="rs:members:cpick:' + (pick === k ? '' : k) + '">' + I('grip-vertical', 16) + '</button>' : '';
        return '<div class="ot-crow' + (on ? ' on' : '') + (pick === k ? ' picked' : '') + '" data-col="' + k + '">' + U.check(on, COLS[k].t, null, 'rsm:members:cols=' + next.join(',') + '|cpick=') + handle + '</div>';
      }).join('');
    }).join('');
    return '<div class="ot-cols" data-cols="' + cols.join(',') + '"' + (pick ? ' data-picked="' + pick + '"' : '') + '>' + body + '</div><div class="ot-pop-end">' + U.btn('Reset', { v: 'invisible', size: isD(ctx) ? 'md' : 'lg', aria: 'Reset to the starting columns', act: 'rsm:members:cols=|cpick=|w=' }) + '</div>';
  }

  // The officer table's overlays: phones get the Filter and Columns sheets; the row's … menu; Edit details (phones); Edit… (bulk);
  // Save this filter; Leave without saving?
  function otOverlay(ctx, st) {
    var ov = st.overlay, p = isP(ctx);
    if (ov === 'filter' && p) {
      // Typical's whole count for one everyday filter, as the table's own header gives it
      var n = (OT !== BASE.table || st.q || st.fMiss || nOn(st) !== 1 ? 0 : st.qNoEmail ? 9 : { Active: 52, 'Potential New Member': 18, Alumni: 531 }[st.fStatus]) || otFiltered(st).length, flagged = nOn(st) || st.fMiss || st.q;
      return SCR.sheet(ctx, { title: 'Filter members', body: filterBody(ctx, st), cls: 'tall', foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: CLEAR }) + U.btn('Show ' + (flagged ? n : OT_TOTAL) + ' members', { v: 'primary', size: 'lg', cls: 'grow', act: 'rsm:members:overlay=|fo=', attrs: { style: 'flex:1' } }) });
    }
    if (ov === 'cell' && p && st.cell) return cellSheet(ctx, st);
    if (ov === 'cols' && p) return SCR.sheet(ctx, { title: 'Columns', body: colsBody(ctx, st), cls: 'tall' });
    if (ov === 'rowmenu') {
      var id = st.who || 'jl', items = rowMenu(ctx, id, true);
      if (p) items.splice(1, 0, { t: 'Edit details', icon: 'pencil', act: 'rsm:members:overlay=editdet|who=' + id });
      return menuPop(ctx, items, menuPos(ctx, 'row')).replace('class="popover menu open-in mb-menu"', 'class="popover menu open-in mb-menu ot-rowpop" data-for="' + id + '"');
    }
    if (ov === 'bulkedit') return bulkEdit(ctx, st);
    if (ov === 'pnm') return pnmDialog(ctx, st);
    if (ov === 'savefilter') return modal(ctx, { title: 'Save this filter', body: U.field({ label: 'Name', input: '<div class="inp is-focus"><input type="text" value="PNMs never signed in" aria-label="Name"></div>' }) + '<p class="f-hint" style="margin-top:8px">Group email and pickers offer saved filters as audiences.</p>', foot: foot(ctx, greenBtn('Save filter', 'rsx:members:overlay,saved:,PNMs never signed in:Saved.')) });
    if (ov === 'leave') {
      var nc = otChg(st).length, leave = function (size) { return U.btn('Leave', { v: 'danger', size: size, act: 'leave-go' }); };
      return modal(ctx, { title: 'Leave without saving?', body: '<p>' + nc + (nc === 1 ? ' change' : ' changes') + ' will be lost.</p>', foot: foot(ctx, leave, 'Keep editing') });
    }
    return '';
  }

  // Edit details (phones; DESIGN.md › The officer table › Phones): one member's editable columns stacked, a page of its own.
  function editDetails(ctx, st) {
    var r = otRow(OT.filter(function (x) { return x[0] === (st.who || 'nw'); })[0] || OT[3], st), mm = M(r[0]);
    // Every editable column, the shown ones in their order first; a bouncing email first of all (Kingsley, 2026-12-09).
    var shownEd = otCols(st).filter(function (k) { return COLS[k].ed; });
    var keys = shownEd.concat(COL_LIST.filter(function (k) { return COLS[k].ed && shownEd.indexOf(k) < 0; }));
    var firstK = keys.filter(function (k) { return k === 'email' && OT_BOUNCE[r[0]]; }), rest = keys.filter(function (k) { return firstK.indexOf(k) < 0; });
    var fields = firstK.concat(rest).map(function (k) {
      var c = COLS[k], hint = k === 'email' && OT_BOUNCE[r[0]] ? 'Bounced Mar 13. <a href="#" data-act="toast:' + esc(worksToast(mm)) + '">Mark email as working</a>' : null;
      if (c.ed === 'text') return U.field({ label: c.t, hint: hint, input: '<div class="inp"><input type="text" value="' + esc(val(r, k)) + '" placeholder="Add" aria-label="' + esc(c.t) + '"></div>' });
      if (c.ed === 'names') { var es = {}; for (var x in st) es[x] = st[x]; es.edit = true; return U.field({ label: c.t, input: namesCell({ size: 'tablet' }, es, r, k, []).replace(/^<td[^>]*>|<\/td>$/g, '') }); }
      var cur = st['ev_' + k] || val(r, k), open = st.eo === k;
      return U.field({ label: c.t, input: miniSelect({ aria: c.t, value: cur, isOpen: open, open: 'rs:members:eo:' + (open ? '' : k), icon: c.ed === 'combo' ? 'search' : null, items: (c.opts || []).map(function (o) { return [o, 'rsm:members:ev_' + k + '=' + o + '|eo=', o === cur]; }) }) });
    }).join('');
    return { nav: 'members', back: 'Membership', width: 'form', body: head(ctx, 'Edit ' + U.name(mm)) + '<div class="form">' + fields + '</div>', actionBar: U.btn('Save changes', { v: 'primary', size: 'bar', cls: 'grow', act: 'rsx:members:overlay::Saved.' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', act: 'rs:members:overlay:' }), toast: null };
  }

  // PNM visibility (Kingsley, 2026-12-09; "Manage families"): two switches, both off to start, each saving as it's flipped.
  // st.pnmFam, st.pnmLines: shown to PNMs.
  function pnmDialog(ctx, st) {
    var row = function (key, name, line, on, toastOn, toastOff) {
      return '<div class="row pnm-row"><div class="row-main"><div class="row-title">' + esc(name) + '</div><div class="row-meta">' + esc(line) + '</div></div>' +
        '<span class="sw' + (on ? ' on' : '') + '" role="switch" tabindex="0" aria-checked="' + on + '" aria-label="' + esc(name) + '" data-act="rsm:members:' + key + '=' + (on ? '' : '1') + '|toast=' + (on ? toastOff : toastOn) + '"></span></div>';
    };
    // st.pnmNone: HQ can't tell which status is for PNMs
    var body = (st.pnmNone ? '<div style="margin-bottom:16px">' + U.flash('attention', 'HQ can’t tell which status is for PNMs, so everyone sees these. In Settings, under Account types, name it Potential New Member or put it first in the graduation order.') + '</div>' : '<p class="muted" style="margin-bottom:16px">PNMs don’t see these until you turn them on. Everyone else always does. PNMs are members whose status is Potential New Member.</p>') +
      U.box({ body: row('pnmFam', 'Families', 'Family names on profiles, in Members and in Search.', !!st.pnmFam, 'PNMs now see families.', 'Families are hidden from PNMs.') +
        row('pnmLines', 'Lines, bigs and littles', 'The family tree, and every big and little on profiles, in Members and in Search.', !!st.pnmLines, 'PNMs now see lines, bigs and littles.', 'Lines, bigs and littles are hidden from PNMs.') });
    var close = function (size) { return U.btn('Close', { size: size, act: 'close-overlay', attrs: { 'data-autofocus': '' } }); };
    return modal(ctx, { title: 'PNM visibility', body: body, foot: isD(ctx) ? close('md') : close('lg') });
  }

  // Edit… (bulk): "Field", a select of the editable columns, then the value control for that field, then what changes.
  var BULK = [['status', 'Status'], ['pos', 'Position'], ['cls', 'PNM class'], ['major', 'Major'], ['hometown', 'Hometown'], ['pronouns', 'Pronouns']];
  var BULK_DEF = { status: 'Alumni', pos: 'Historian', cls: 'Spring 2027', major: 'Undeclared', hometown: 'San Diego', pronouns: 'they/them' };
  function bulkEdit(ctx, st) {
    var ids = st.selAll ? OT.map(function (r) { return r[0]; }) : st.sel === 'page' ? pageOf(ctx, st, otFiltered(st)).map(function (r) { return r[0]; }) : otSel(st), n = st.selAll ? OT_TOTAL : ids.length;
    var f = st.bf || 'major', c = COLS[f], v = st.bv && st.bvFor === f ? st.bv : BULK_DEF[f];
    var fieldSel = miniSelect({ aria: 'Field', value: c.t, isOpen: !!st.bfo, open: 'rsm:members:bfo=' + (st.bfo ? '' : 'true') + '|bvo=', items: BULK.map(function (b) { return [b[1], 'rsm:members:bf=' + b[0] + '|bfo=|bv=|bvFor=', b[0] === f]; }) });
    var control;
    if (c.ed === 'text') control = '<div class="inp is-focus"><input type="text" value="' + esc(v) + '" aria-label="' + esc(c.t) + '"></div>';
    else control = miniSelect({ aria: c.t, value: v, isOpen: !!st.bvo, open: 'rsm:members:bvo=' + (st.bvo ? '' : 'true') + '|bfo=', icon: c.ed === 'combo' ? 'search' : null, items: c.opts.map(function (o) { return [o, 'rsm:members:bv=' + o + '|bvFor=' + f + '|bvo=', o === v]; }) });
    // Who changes, as Graduate members shows it: each person's value now, then the new one; those who already have it in a box after.
    var now = function (id) { var r0 = OT.filter(function (x) { return x[0] === id; })[0]; return r0 ? String(val(otRow(r0, st), f) || '') : ''; };
    var same = ids.filter(function (id) { return now(id) === v; }), change = ids.filter(function (id) { return now(id) !== v; }), nCh = n - same.length, shown = change.slice(0, 10);
    var who = nCh ? U.box({ title: 'Affected members', counter: nCh, body: shown.map(function (id) { return U.row({ lead: U.av(M(id), 32), title: esc(nm(id)), meta: esc((now(id) || 'Empty') + ', then ' + v) }); }).join('') +
      (nCh > shown.length ? '<a href="#" class="row row-link" data-act="toast:Showing all ' + nCh + '."><div class="row-main" style="color:var(--link)">Show more</div></a>' : '') }) : '';
    if (same.length) who += (who ? '<div style="height:16px"></div>' : '') + U.box({ title: same.length === 1 ? '1 person doesn’t change' : same.length + ' people don’t change', body: same.map(function (id) { return U.row({ lead: U.av(M(id), 32), title: esc(nm(id)), meta: 'Already ' + esc(v) }); }).join('') });
    var mem = nCh === 1 ? ' member' : ' members';
    return modal(ctx, { title: 'Edit ' + n + (n === 1 ? ' member' : ' members'), cls: 'wide tall', body: U.field({ label: 'Field', input: fieldSel }) + U.field({ label: c.t, input: control }) + '<div style="margin-top:16px">' + who + '</div>', foot: foot(ctx, greenBtn('Edit ' + nCh + mem, 'rsx:members:overlay,sel,selAll,bf,bv:,,false,,:Updated ' + nCh + mem + '.', { disabled: !nCh })) });
  }

  // Invitations that were due and couldn't go out, one for each reason (DESIGN.md › Invitations tab › Not sent)
  var NOT_SENT = [['gl', 'grace.liu@example.edu', 'Not sent Jan 1. Their email was bouncing.'], ['lp', 'liam.patel@example.edu', 'Not sent Jan 1. They weren’t in the chapter that day.'], ['zm', 'zoe.martinez@example.edu', 'Not sent Jan 1. They had no email that day.'], ['rc', 'ryan.cooper@example.edu', 'Not sent Jan 1. Their link had run out.'], ['lr', 'lucia.romero@example.edu', 'Not sent Jan 1. HQ stopped trying after 30 days.'], ['kt', 'kai.tanaka@example.edu', 'Their email was changed, so the old invitation stopped.']].map(function (x) { return { id: x[0], email: x[1], st: 'notsent', when: x[2], sent: '—', exp: '—' }; });
  INV_LBL.notsent = ['attention', 'Not sent']; SHOW.notsent = 'Not sent (6)'; SHOW_EMPTY.notsent = 'Every invitation went out.';
  function invitations(ctx, st) {
    var d = isD(ctx), show = st.show || 'open';
    if (st.empty || !INVITES.length) return '<div style="height:16px"></div>' + U.box({ body: U.empty({ icon: 'mail', title: 'No invitations yet', text: 'Invite people one at a time, or import a spreadsheet.', btn: U.btn('Invite someone', { size: bsz(ctx), act: 'rs:members:overlay:invite' }) }) });
    // st.newPerson with st.sent: Olivia Wong's new invitation, listed first
    var pool = st.sent && st.newPerson ? [{ id: 'ow', email: NEW_PERSON.email, st: 'waiting', when: 'Sent Mar 15 · expires Mar 22', sent: 'Mar 15', exp: 'Mar 22' }].concat(INVITES)
      : st.sent ? [INVITES[4]].concat(INVITES.filter(function (x, i) { return i !== 4; })) : INVITES;
    if (st.canceled) pool = pool.filter(function (x) { return x.id !== 'lp'; });
    var list = pool.filter(function (x) { return show === 'all' || (show === 'open' ? x.st !== 'accepted' : x.st === show); });
    if (show === 'notsent') list = NOT_SENT;
    // st.going: due and not gone yet (DESIGN.md › Invitations tab › Going out): true | paused (Gmail takes no more) | stopped (HQ can't send) | before (their day hasn't come). st.goOne: one left
    if (st.going) list = [['lp', 'liam.patel@example.edu'], ['lr', 'lucia.romero@example.edu'], ['kt', 'kai.tanaka@example.edu']].map(function (g) { return { id: g[0], email: g[1], st: 'going', when: st.going === 'before' ? 'Goes out Jan 1' : 'Due Jan 1 · goes out by itself', sent: st.going === 'before' ? 'Goes out Jan 1' : 'Due Jan 1', exp: '—' }; }).slice(0, st.goOne ? 1 : 3);
    var one = st.goOne, NO_NEED = 'You don’t need to do anything, or resend ' + (one ? 'it.' : 'any.');
    var goFlash = !st.going || st.going === 'before' ? '' : '<div style="height:16px"></div>' + (st.going === 'stopped' ? U.flash('attention', one ? '1 invitation hasn’t gone out yet.' : '412 invitations haven’t gone out yet.', 'The app can’t send email right now. ' + (one ? 'The invitation goes out by itself once an admin fixes it. You don’t need to resend it.' : 'They go out by themselves once an admin fixes it. You don’t need to resend any.'))
      : U.flash('info', one ? '1 invitation is still going out.' : '412 invitations are still going out.', (st.going === 'paused' ? 'Gmail isn’t taking more email from the app for now. The app sends the ' + (one ? 'invitation' : 'rest') + ' by itself, within a day or so. ' : one ? 'The app sends it by itself. ' : 'The app sends them by itself, a few at a time. ') + NO_NEED));
    if (st.emptyShow) list = [];
    // The visible button is each state's quickest fix; the "…" holds the rest, for every invitation not accepted yet.
    var button = function (x) {
      if (x.st === 'bounce') return U.btn('Fix email', { size: 'sm', act: 'rsm:members:overlay=fix|who=' + x.id });
      if (x.st === 'notsent') return U.btn('Resend', { size: 'sm', act: 'rsx:members:overlay::Invitation sent to ' + x.email + '.' });
      if (x.st === 'expired') return U.btn('Resend', { size: 'sm', act: 'rsx:members:overlay::Sent a new invitation. The old link no longer works.' });
      if (x.st === 'none') return U.btn('Add email', { size: 'sm', act: 'rsm:members:overlay=add|who=' + x.id });
      return '';
    };
    var more2 = function (x, i, all) {
      if (x.st === 'accepted') return '';
      var open = st.overlay === 'waitmenu' && (st.who || 'lp') === x.id, items = [];
      if (x.st === 'waiting' || x.st === 'expired' || x.st === 'notsent') items.push('<a href="#" class="menu-item" role="menuitem" data-act="rsx:members:overlay::' + (x.st === 'notsent' ? 'Invitation sent to ' + x.email + '.' : 'Sent a new invitation. The old link no longer works.') + '">' + I('mail', 16) + 'Resend invitation</a>');
      items.push('<a href="#" class="menu-item" role="menuitem" data-act="rsm:members:overlay=' + (x.st === 'none' ? 'add' : 'change') + '|who=' + x.id + '">' + I('pencil', 16) + (x.st === 'none' ? 'Add email' : 'Change email') + '</a>', '<div class="menu-div" role="separator"></div>',
        '<a href="#" class="menu-item danger" role="menuitem" data-act="rsm:members:overlay=cancelinv|who=' + x.id + '">' + I('trash-2', 16) + 'Cancel invitation…</a>');
      return '<span class="menu-anchor r' + (i > 2 && i > all - 3 ? ' up' : '') + '">' + more(ctx, nm(x.id), 'rsm:members:overlay=' + (open ? '' : 'waitmenu') + '|who=' + x.id) + (open ? '<div class="popover menu open-in" role="menu" aria-label="More for ' + esc(nm(x.id)) + '">' + items.join('') + '</div>' : '') + '</span>';
    };
    var body;
    if (!list.length) body = U.emptyRow(SHOW_EMPTY[show] || SHOW_EMPTY.bounce);
    else if (d) { // the table
      body = '<div class="tbl-wrap' + (st.overlay === 'waitmenu' ? ' rs-menu-open' : '') + '"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Invitation</th><th>Sent</th><th>Expires</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>' + list.map(function (x, i) {
        var l = INV_LBL[x.st];
        var email = x.email ? (x.st === 'bounce' ? esc(x.email) + '<div class="t-small danger-text">' + x.when + '</div>' : esc(x.email) + (x.st === 'notsent' ? '<div class="t-small muted">' + x.when + '</div>' : '')) : '<span class="muted">No email</span>';
        var nameH = x.st === 'accepted' ? '<a href="#" class="strong mb-name" data-go="profile:' + x.id + '">' + esc(nm(x.id)) + '</a>' : '<span class="strong">' + esc(nm(x.id)) + '</span>';
        return '<tr><td class="nw">' + nameH + '</td><td>' + email + '</td><td>' + U.lbl(l[0], l[1]) + '</td><td class="nw tnum">' + (x.st === 'none' ? x.when : x.sent) + '</td><td class="nw">' + (x.st === 'expired' || x.st === 'accepted' ? x.exp.replace(/^(Expired|Accepted) /, '$1 ') : x.exp) + '</td><td class="r"><span class="mb-iacts">' + button(x) + more2(x, i, list.length) + '</span></td></tr>';
      }).join('') + '</tbody></table></div>';
    } else {
      body = list.map(function (x, i) {
        var l = INV_LBL[x.st], a = button(x);
        var lines = '<div class="mb-inv-top"><span class="row-title">' + esc(nm(x.id)) + '</span>' + U.lbl(l[0], l[1]) + more2(x, i, list.length) + '</div>' +
          '<div class="row-meta">' + (x.email ? esc(x.email) : 'No email') + '</div><div class="row-meta' + (x.st === 'bounce' ? ' danger-text' : '') + '">' + x.when + '</div>' +
          (a ? '<div style="margin-top:8px">' + a + '</div>' : '');
        if (x.st === 'accepted') return '<a href="#" class="row row-link" data-go="profile:' + x.id + '"><div class="row-main">' + lines + '</div>' + I('chevron-right', 16, 'chev') + '</a>';
        return '<div class="row"><div class="row-main">' + lines + '</div></div>';
      }).join('');
    }
    var aside = '<span class="t-small muted">Show</span>' + U.input({ value: st.canceled ? SHOW[show].replace('(25)', '(24)').replace('(12)', '(11)').replace('(205)', '(204)') : st.sent && st.newPerson ? SHOW[show].replace('(25)', '(26)').replace('(12)', '(13)').replace('(205)', '(206)') : st.emptyShow ? SHOW[show].replace(/\(\d+\)/, '(0)') : st.going ? 'Going out (' + (st.goOne ? 1 : 412) + ')' : SHOW[show], select: true, cls: 'mb-show', aria: 'Show' });
    return goFlash + '<div style="height:16px"></div>' + U.box({ cls: st.overlay === 'waitmenu' ? 'ev-ovf' : '', head: '<h2 class="t-section">Invitations</h2>', aside: aside, body: body });
  }

  function removed(ctx, st) {
    var d = isD(ctx);
    if (st.empty || !REMOVED.length) return '<div style="height:16px"></div>' + U.box({ head: '<h2 class="t-section">0 removed</h2>', body: U.emptyRow('No one has been removed.') });
    var who = M, any = !!st.who && st.overlay === 'delmenu';
    var more3 = function (id) { // someone removed can still have their account deleted
      var open = any && st.who === id;
      return '<span class="menu-anchor r">' + more(ctx, nm(id), 'rsm:members:overlay=' + (open ? '' : 'delmenu') + '|who=' + id) + (open ? '<div class="popover menu open-in" role="menu" aria-label="More for ' + esc(nm(id)) + '"><a href="#" class="menu-item danger" role="menuitem" data-act="rsx:profile:overlay,id,removed:delete,' + id + ',true:">' + I('trash-2', 16) + 'Delete account…</a></div>' : '') + '</span>';
    };
    // A deleted account isn't listed: there's nothing left to restore or do. st.deleted: whose account was just deleted.
    var list = REMOVED.filter(function (r) { return r[0] !== st.deleted; });
    var body;
    if (d) {
      body = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Removed</th><th>By</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>' + list.map(function (r) {
        var m = who(r[0]);
        return '<tr><td><span class="who">' + U.av(m, 24) + '<span class="strong">' + esc(U.name(m)) + '</span>' + '</span></td><td class="nw">' + r[2] + '</td><td>' + esc(r[3]) + '</td><td class="r">' + '<span class="mb-iacts">' + U.btn('Restore…', { icon: 'undo-2', size: 'sm', act: 'rs:members:overlay:restore' }) + more3(r[0]) + '</span>' + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    } else {
      body = list.map(function (r) {
        var m = who(r[0]);
        return '<div class="row">' + U.av(m, 40) + '<div class="row-main"><div class="row-title">' + esc(U.name(m)) + '</div><div class="row-meta">' + r[1] + '</div>' + '<div style="margin-top:8px">' + U.btn('Restore…', { icon: 'undo-2', size: 'sm', act: 'rs:members:overlay:restore' }) + '</div>' + '</div>' + '<div style="flex:none">' + more3(r[0]) + '</div></div>';
      }).join('');
    }
    return '<div style="height:16px"></div>' + U.box({ cls: any ? 'ev-ovf' : '', head: '<h2 class="t-section">' + list.length + ' removed</h2>', body: body });
  }

  /* ---------- The page's overlays ---------- */
  function emailField(o) {
    var f = U.field({ label: 'Email', hint: o.hint, inp: { value: o.value || '', ph: o.value ? '' : 'name@example.com', state: o.err ? 'error' : o.focus ? 'focus' : '' } });
    // The error holds a link, so it's added inside the field here rather than through U.field's escaped err.
    return o.err ? f.slice(0, -6) + ('<div class="f-err mb-err" role="alert">' + I('circle-alert', 16) + '<span>' + o.err + '</span></div></div>') : f;
  }
  function overlays(ctx, st) {
    var ov = st.overlay, d = isD(ctx);
    if (!ov) return '';
    var whoI = st.who || { fix: 'zm', add: 'bc' }[ov] || 'lp', inv0 = INVITES.filter(function (x) { return x.id === whoI; })[0] || {}; // the invitation a dialog is about
    if (ov === 'importmenu') return isP(ctx) ? SCR.sheet(ctx, { title: 'Membership', body: '<div class="more-list">' + IMPORT_ITEMS.map(function (x) { return '<a href="#" class="menu-item" data-go="' + x[2] + '">' + I(x[1], 16) + '<span>' + esc(x[0]) + '</span></a>'; }).join('') + '<a href="#" class="menu-item" data-act="rs:members:overlay:pnm">' + I('eye', 16) + '<span>PNM visibility</span></a></div>' }) : '';
    if (ov === 'invite' || ov === 'invite-member' || ov === 'invite-waiting') {
      var err = ov === 'invite-member' ? 'This email belongs to Jordan Lee. <a href="#" data-go="profile:jl">View profile</a>' : ov === 'invite-waiting' ? 'This email already has an invitation. Resend it from <a href="#" data-act="rs:members:tab:invitations">the invitation list</a>.' : null;
      // st.newPerson: someone not on the roster yet (Olivia Wong); otherwise Liam Patel, as before
      var np = !err && st.newPerson, inv = np ? NEW_PERSON : M('lp');
      var names = '<div class="mb-names">' + U.field({ label: 'First name', inp: { value: err ? (ov === 'invite-member' ? 'Jordan' : 'Lucia') : inv.first, state: err ? '' : 'focus' } }) + U.field({ label: 'Last name', inp: { value: err ? (ov === 'invite-member' ? 'Lee' : 'Romero') : inv.last } }) + '</div>';
      var body = names + emailField({ value: err ? (ov === 'invite-member' ? 'jordan.lee@example.edu' : 'lucia.romero@example.edu') : inv.email, err: err }) +
        U.field({ label: 'Status', hint: 'For Spring 2027.', inp: { value: 'Potential New Member', select: true } });
      return modal(ctx, { title: 'Invite someone', cls: 'wide', body: body, foot: foot(ctx, greenBtn('Send invitation', err ? 'rs:members:overlay:invite' : 'rsx:members:tab,sent:invitations,true:Invitation sent to ' + U.name(inv) + '.')) });
    }
    if (ov === 'fix' || ov === 'add' || ov === 'change') {
      var t = { fix: 'Fix the email for ', add: 'Add an email for ', change: 'Change the email for ' }[ov] + nm(whoI), v = ov === 'add' ? '' : inv0.email || '';
      return modal(ctx, { title: t, body: emailField({ value: v, focus: true, hint: ov === 'add' ? 'HQ sends their invitation to this address.' : 'HQ sends a new invitation to this address.' }), foot: foot(ctx, greenBtn('Send invitation', 'rsx:members:overlay::Invitation sent to ' + (v ? v.replace('exmaple', 'example') : nm(whoI).toLowerCase().replace(' ', '.') + '@example.edu') + '.')) });
    }
    if (ov === 'rowmenu') return menuPop(ctx, rowMenu(ctx, 'jl', true), menuPos(ctx, 'row'));
    if (ov === 'cancelinv') return modal(ctx, { title: 'Cancel ' + nm(whoI) + '’s invitation?', body: '<p>' + (inv0.st === 'none' ? 'HQ deletes the record made for them, with anything imported.' : 'Their link stops working, and HQ deletes the member record made for them.') + ' You can invite them again later.</p>', foot: foot(ctx, dangerBtn('Cancel invitation', 'rsx:members:overlay,canceled:,true:Invitation cancelled.'), 'Keep invitation') });
    if (/^graduate/.test(ov)) {
      // The selected rows (st.sel), each with its status; st.show 'mixed': 12 PNMs, 3 Actives, an Alumni and an Associate.
      var picked = ov === 'graduate-none' ? ['bc', 'ah'] : st.gradMixed ? ['lp', 'zm', 'rc', 'ed', 'kt', 'lr', 'im', 'vr', 'f05', 'qp0', 'qp1', 'qp2', 'df', 'jl', 'mc', 'bc', 'ah'] : otSel(st).length ? otSel(st) : ['df', 'jl', 'mc', 'bc'];
      var byName = function (a, b) { return nm(a[0]) < nm(b[0]) ? -1 : 1; };
      var list = picked.map(function (id) { var r = OT.filter(function (x) { return x[0] === id; })[0], k = r ? r[1] : M(id).type; return [id, k === 'Alum' ? 'Alumni' : k]; }).sort(byName);
      var next = function (w) { return ORDER[ORDER.indexOf(w[1]) + 1]; };
      var moves = list.filter(function (w) { return ORDER.indexOf(w[1]) >= 0 && next(w); }), stays = list.filter(function (w) { return moves.indexOf(w) < 0; }), n = moves.length;
      var PL = { 'Potential New Member': 'Potential New Members', Active: 'Actives' };
      var boxes = ORDER.map(function (t) {
        var g = moves.filter(function (w) { return w[1] === t; }); if (!g.length) return '';
        return U.box({ title: g.length === 1 ? '1 ' + t + ' becomes ' + next(g[0]) : g.length + ' ' + PL[t] + ' become ' + next(g[0]), body: g.slice(0, st.gradAll ? 99 : 5).map(function (w) { return U.row({ lead: U.av(M(w[0]), 32), title: esc(nm(w[0])) }); }).join('') +
          (g.length > 5 && !st.gradAll ? '<a href="#" class="row row-link" data-act="rs:members:gradAll:1"><div class="row-main" style="color:var(--link)">Show ' + (g.length - 5) + ' more</div></a>' : '') });
      }).filter(Boolean);
      if (stays.length) boxes.push(U.box({ title: stays.length === 1 ? '1 person doesn’t change' : stays.length + ' people don’t change', body: stays.slice(0, 5).map(function (w) {
        return U.row({ lead: U.av(M(w[0]), 32), title: esc(nm(w[0])), meta: w[1] + (ORDER.indexOf(w[1]) < 0 ? ', not in the graduation order' : ', the last status in the order') });
      }).join('') + (stays.length > 5 ? '<a href="#" class="row row-link"><div class="row-main" style="color:var(--link)">Show ' + (stays.length - 5) + ' more</div></a>' : '') }));
      var keep = moves.filter(function (w) { return M(w[0]).pos; }).map(function (w) { return M(w[0]).first; });
      var gbody = (ov === 'graduate-failed' ? U.flash('danger', 'Nobody’s status changed. Try again.') + '<div style="height:16px"></div>' : '') +
        U.field({ label: 'Term', hint: 'Each person moves to the next status in the graduation order for this term. Earlier terms don’t change.', inp: { value: 'Spring 2027', select: true } }) +
        (ov === 'graduate-noorder' ? '<div style="margin-top:16px">' + U.flash('attention', 'HQ doesn’t know which status comes next. Set the graduation order in <a href="#" class="link" data-go="ch-types">Account types</a> first.') + '</div>'
          : boxes.map(function (b) { return '<div style="margin-top:16px">' + b + '</div>'; }).join('') +
            (n ? '<p class="t-small muted" style="margin:16px 0 0">Their requirements and dues for Spring 2027 change to match their new status.' + (keep.length ? ' ' + (keep.length === 1 ? keep[0] : keep.slice(0, -1).join(', ') + ' and ' + keep[keep.length - 1]) + (keep.length === 1 ? ' keeps their position.' : ' keep their positions.') : '') + '</p>' : ''));
      if (ov === 'graduate-noorder') n = 0;
      var none = !n;
      return modal(ctx, { title: 'Graduate ' + list.length + (list.length === 1 ? ' member' : ' members'), cls: 'wide tall', body: gbody, foot: foot(ctx, greenBtn('Graduate ' + n + (n === 1 ? ' member' : ' members'), 'rsx:members:overlay,sel:,:Graduated ' + n + (n === 1 ? ' member.' : ' members.'), { disabled: none })) });
    }
    // Omar's status was deleted while they were away: restore-status asks for one; restore-noperm is for an officer who can't give one
    if (ov === 'restore-status') return modal(ctx, { title: 'Restore Omar Haddad?', body: '<p>They can sign in again. Their old positions, sign-ups, tasks and shared Google calendars don’t come back.</p><div style="margin-top:16px">' + U.field({ label: 'Status', hint: 'Theirs, Honorary, was deleted.', inp: { value: '', ph: 'Choose a status', select: true, state: st.err ? 'error' : '' }, err: st.err ? 'Choose a status.' : null }) + '</div>', foot: foot(ctx, greenBtn('Restore', 'rsm:members:err=true')) });
    if (ov === 'restore-noperm') { var clo = U.btn('Close', { size: isD(ctx) ? 'md' : 'lg', act: 'close-overlay', attrs: { 'data-autofocus': '' } }); return modal(ctx, { title: 'Omar Haddad can’t be restored yet', body: '<p>Their status, Honorary, was deleted, and you can’t give them another. Ask an admin to restore them.</p>', foot: clo }); }
    if (ov === 'restore') return modal(ctx, { title: 'Restore Omar Haddad?', body: '<p>They can sign in again. Their old positions, sign-ups, tasks and shared Google calendars don’t come back.</p>', foot: foot(ctx, greenBtn('Restore', 'rsx:members:overlay::Restored. Omar Haddad can sign in again.')) });
    if (ov === 'lastadmin') return lastAdmin(ctx, 'Diego Flores', 'removed');
    return '';
  }
  // Measured from the rendered frames so each menu sits 4px under its trigger, right edges aligned.
  function menuPos(ctx, kind, show) {
    var w = show === 'waiting'; // with Show: Waiting, Liam's row is first; otherwise it's near the bottom and the menu opens upward
    if (isD(ctx)) return kind === 'wait' ? (w ? 'top:281px;right:49px' : 'top:471px;right:49px') : 'top:366px;right:48px'; // no top bar on desktop (2026-12-06)
    if (ctx.size === 'tablet') return kind === 'wait' ? (w ? 'top:364px;right:33px' : 'top:710px;right:33px') : 'top:428px;right:41px'; // tablet: the desktop's columns, the … at the row's right end
    return kind === 'wait' ? (w ? 'top:356px;right:25px' : 'top:702px;right:25px') : 'top:475px;right:137px';
  }
  // Only while their email bounces: no dialog, since the next bounce brings the mark back (DESIGN.md › The officer table)
  function WORKS(mm) { return { t: 'Mark email as working', icon: 'mail-check', note: 'Bounced Mar 13', act: 'rsx:profile:overlay::' + worksToast(mm) }; }
  function worksToast(mm) { return 'Email marked as working.'; }
  function rowMenu(ctx, id, withProfile, o) {
    o = o || {};
    var items = [];
    if (o.removed) return [{ t: 'Delete account…', icon: 'trash-2', danger: true, act: 'rs:profile:overlay:delete' }]; // someone already removed
    if (withProfile) items.push({ t: 'View profile', icon: 'user', go: 'profile:' + id }, '-');
    var r0 = OT.filter(function (x) { return x[0] === id; })[0], never = OT_EMAIL[id] === '' || (r0 && /^(Never|Not joined yet|No email)$/.test(r0[3])); // no password to reset yet
    items.push(o.google || never ? { t: 'Force password reset…', icon: 'key-round', disabled: !!never, note: never ? 'Hasn’t signed in yet' : undefined, act: never ? undefined : 'rs:profile:overlay:reset-google' } : { t: 'Force password reset…', icon: 'key-round', act: 'rs:profile:overlay:reset' });
    // Two-step sign-in, for a member who has set it up; an admin's is the system admin's to reset.
    if (o.admin) items.push({ t: 'Reset two-step sign-in…', icon: 'shield-off', disabled: true, note: 'Only the system admin can reset theirs' });
    else if (id === 'jl') items.push({ t: 'Reset two-step sign-in…', icon: 'shield-off', act: 'rs:profile:overlay:reset2' });
    if (OT_EMAIL[id] === '') items.push({ t: 'Add email…', icon: 'mail', act: 'rsm:members:overlay=add|who=' }, '-'); // never signed in: the invitation's Add email
    else if (o.admin) items.push({ t: 'Change sign-in email…', icon: 'mail', disabled: true, note: 'Only they can change it, in Settings' }, '-');
    else items.push({ t: 'Change sign-in email…', icon: 'mail', act: 'rs:profile:overlay:' + (o.google ? 'email-google' : 'email') }, o.bounce || OT_BOUNCE[id] ? WORKS(M(id)) : '-', o.bounce || OT_BOUNCE[id] ? '-' : null);
    items = items.filter(Boolean);
    items.push({ t: 'Remove from chapter…', icon: 'user-minus', danger: true, act: 'rs:profile:overlay:remove' }, { t: 'Delete account…', icon: 'trash-2', danger: true, act: 'rs:profile:overlay:delete' });
    return items;
  }
  // Reset two-step sign-in: the same dialog here and on the system admin's Admins page.
  function reset2(ctx, mm, bounce, act, required) {
    return { title: 'Reset ' + U.name(mm) + '’s two-step sign-in?',
      body: '<p>They’re signed out on every device, and their authenticator app and backup codes stop working. ' + (required ? 'They set it up again the next time they sign in.' : 'They sign in without a code until they set it up again.') + '</p><div style="margin-top:16px">' +
        U.flash('attention', 'Check it’s really ' + esc(mm.first) + ' first. Talk to them in person or call: someone who has their password could be the one asking.') + '</div>' +
        (bounce ? '<div style="margin-top:8px">' + U.flash('attention', 'Emails to ' + esc(mm.email) + ' bounce, so HQ can’t tell them. Tell them yourself.') + '</div>' : ''),
      foot: foot(ctx, dangerBtn('Reset two-step sign-in', act + 'Two-step sign-in reset.' + (bounce ? '' : ' ' + U.name(mm) + ' was emailed.'))) };
  }
  function lastAdmin(ctx, who, verb) {
    var body = '<p>They’re the chapter’s only admin, and someone has to be able to change permissions. Make another member an admin in <a href="#" data-go="permissions">Permissions</a> first.</p>';
    var close = function (size) { return U.btn('Close', { size: size, act: 'close-overlay', attrs: { 'data-autofocus': '' } }); };
    return modal(ctx, { title: who + ' can’t be ' + verb, body: body, foot: close(bsz(ctx)) });
  }

  /* ================= A member's profile (officer view, with the timeline) ================= */
  // Each status shows once, in the term it started; a term with nothing in it isn't there.
  var joined = function (day, cls) { return ['user-plus', 'Joined the chapter', day + ' · ' + cls + ' PNM class']; }, pnmFrom = function (day) { return ['users', 'Potential New Member', 'Since ' + day]; };
  var TIMELINE = [
    ['Spring 2027', [['sticky-note', 'Asked to help plan the spring banquet slideshow with the Fellowship chair.', 'Mar 12 · Alex Kim', true, true], ['sticky-note', 'Stepping back from Historian duties until after midterms. Check in again in April.', 'Mar 3 · Priya Raman', true], ['briefcase', 'Historian', 'Executive board']]],
    ['Spring 2026', [['briefcase', 'Fellowship chair', 'Fellowship committee']]],
    ['Spring 2025', [['users', 'Active', 'Since Jan 22, 2025']]],
    ['Fall 2024', [pnmFrom('Sep 14, 2024'), joined('Sep 14, 2024', 'Fall 2024')]]
  ];
  // Everyone else's is made from their record (placeholder): their position now, and each status from the term it started. By id where someone has more.
  var TIMELINES = {
    bc: [['Spring 2023', [['users', 'Alumni', 'Since May 20, 2023']]], ['Fall 2022', [['briefcase', 'President', 'Executive board']]], ['Spring 2020', [['users', 'Active', 'Since Jan 22, 2020']]], ['Fall 2019', [pnmFrom('Sep 9, 2019'), joined('Sep 9, 2019', 'Fall 2019')]]]
  };
  function timelineOf(id) {
    if (id === 'jl') return TIMELINE;
    if (TIMELINES[id]) return TIMELINES[id];
    var m = M(id), p = String(m.cls).split(' '), fall = p[0] === 'Fall', y = +p[1], start = fall ? 'Sep 13, ' + y : 'Jan 26, ' + y, out = [];
    var next = fall ? ['Spring ' + (y + 1), 'Jan 21, ' + (y + 1)] : ['Fall ' + y, 'Aug 24, ' + y];
    if (m.pos) out.push(['Spring 2027', [['briefcase', m.pos, 'Executive board']]]);
    if (m.type === 'Potential New Member' || m.type === 'Associate') { out.push([m.cls, [['users', m.type, 'Since ' + start], joined(start, m.cls)]]); return out; }
    if (m.type !== 'Active') out.push([m.type === 'Alum' ? 'Spring ' + (y + 4) : 'Fall 2026', [['users', m.type === 'Alum' ? 'Alumni' : m.type, 'Since ' + (m.type === 'Alum' ? 'May 20, ' + (y + 4) : 'Aug 24, 2026')]]]);
    return out.concat([[next[0], [['users', 'Active', 'Since ' + next[1]]]], [m.cls, [pnmFrom(start), joined(start, m.cls)]]]);
  }
  function timelineBox(ctx, o) {
    o = o || {};
    var rows = timelineOf(o.id).map(function (t) {
      return '<div class="pick-h mb-term">' + t[0] + '</div>' + t[1].filter(function (e) { return (o.officer || !e[3]) && !(e[4] && o.noteGone); }).map(function (e) {
        var priv = e[3] ? U.lbl('', 'Private') + (e[4] ? U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Delete note', size: 'sm', act: 'rs:profile:overlay:delnote' }) : '') : '';
        // Phones: "Private" and the delete button move onto the note's second line, so the note gets the row's full width.
        if (e[3] && isP(ctx)) return U.fact(e[0], '<span class="mb-note">' + esc(e[1]) + '</span>', '<span class="mb-noteline"><span>' + esc(e[2]) + '</span>' + priv + '</span>');
        return U.fact(e[0], e[3] ? '<span class="mb-note">' + esc(e[1]) + '</span>' : esc(e[1]), e[2], { tail: priv });
      }).join('');
    }).join('');
    if (o.loading) rows = U.skelRows(3);
    return U.box({ title: 'Timeline', aside: o.officer ? U.btn('Add note', { icon: 'plus', size: 'sm', act: 'rs:profile:overlay:note' }) : '', body: rows, cls: 'mb-tl' });
  }
  /* ---------- Profile fields: who sees each one (DESIGN.md › Members and access › Profile fields, decided 2026-12-06) ----------
     see: every | some | officers | private (who can see it) ; who: chapter (the chapter decides) | member (each member chooses) ; edit: both | officers */
  var FIELDS = [
    { key: 'name', name: 'Name', kind: 'Short text', see: 'every', who: 'chapter', edit: 'both', req: true, builtin: true, always: true },
    { key: 'pronouns', name: 'Pronouns', kind: 'Choice from a list', see: 'every', who: 'member', edit: 'both', builtin: true },
    { key: 'phone', name: 'Contact phone', kind: 'Short text', see: 'every', who: 'chapter', edit: 'both', req: true, builtin: true, always: true },
    { key: 'email', name: 'Contact email', kind: 'Short text', see: 'every', who: 'chapter', edit: 'both', req: true, builtin: true, always: true },
    { key: 'birthday', name: 'Birthday (month and day)', kind: 'Date', see: 'every', who: 'member', edit: 'both', builtin: true },
    { key: 'birthyear', name: 'Birth year', kind: 'Short text', see: 'private', who: 'member', edit: 'both', builtin: true },
    { key: 'address', name: 'Home address', kind: 'Paragraph', see: 'private', who: 'member', edit: 'both', builtin: true },
    // Added 2026-12-06: APO's member number, and the term the member graduates in.
    { key: 'natid', name: 'National ID', kind: 'Short text', see: 'officers', who: 'chapter', edit: 'both', builtin: true },
    { key: 'grad', name: 'Graduation class', kind: 'Choice from a list', see: 'every', who: 'member', edit: 'both', builtin: true },
    { key: 'reg', name: 'Registered', kind: 'Date', see: 'officers', who: 'chapter', edit: 'nobody', builtin: true },
    { key: 'major', name: 'Major', kind: 'Short text', see: 'every', who: 'member', edit: 'both', req: true },
    { key: 'cls', name: 'PNM class', kind: 'Choice from a list', see: 'every', who: 'chapter', edit: 'officers' },
    { key: 'hometown', name: 'Hometown', kind: 'Short text', see: 'every', who: 'member', edit: 'both' }
  ];
  var F = {}; FIELDS.forEach(function (f) { F[f.key] = f; });
  var SEE_KEYS = ['every', 'some', 'officers', 'private'];
  var SEE_WORDS = { every: 'Every member', some: 'Only some people…', officers: 'Officers', 'private': 'Private' };
  var SEE_META = { every: 'Every member', some: 'Actives and PNMs', officers: 'Officers', 'private': 'Private' };
  // What each member chose for the fields members decide (placeholder): Alex shows his birthday to officers only, Jordan their hometown.
  var CHOICES = { ak: { birthday: 'officers' }, jl: { hometown: 'officers' } };
  var MAJORS = ['Biology', 'Kinesiology', 'Business administration', 'Psychology', 'Civil engineering', 'Nursing', 'Accounting'];
  var TOWNS = ['San Diego', 'Los Angeles', 'Fresno', 'Escondido', 'Riverside', 'Sacramento'];
  var pickOf = function (list, id) { return list[(id.charCodeAt(0) + id.charCodeAt(1)) % list.length]; };
  function valueOf(key, mm) {
    if (VALUES[mm.id] && VALUES[mm.id][key] != null) return VALUES[mm.id][key]; // a test data set's own values (Edge cases: very long ones)
    if (key === 'major') return { ak: 'Mechanical engineering', jl: 'Computer science' }[mm.id] || pickOf(MAJORS, mm.id);
    if (key === 'hometown') return { ak: 'Chula Vista' }[mm.id] || pickOf(TOWNS, mm.id);
    if (key === 'birthyear') return { ak: '2005', jl: '2004', lp: '2007' }[mm.id] || String(+(/\d{4}/.exec(mm.cls) || [2024])[0] - 19);
    if (key === 'address') return { ak: '5960 Montezuma Rd, San Diego', jl: '4512 College Ave, San Diego' }[mm.id] || '6150 Montezuma Rd, San Diego';
    if (key === 'cls') return mm.cls;
    if (key === 'natid') return { ak: '1048217', jl: '1046932' }[mm.id] || String(1040000 + (mm.id.charCodeAt(0) * 97 + mm.id.charCodeAt(1) * 13) % 9000);
    if (key === 'grad') return { ak: 'Spring 2028', jl: 'Spring 2027' }[mm.id] || (/^(Spring|Fall) (\d{4})$/.test(mm.cls) ? mm.cls.replace(/\d{4}/, function (y) { return String(+y + 3); }) : 'Spring 2028');
    return '';
  }
  function seeOf(key, id) { var f = F[key]; return (f.who === 'member' && CHOICES[id] && CHOICES[id][key]) || f.see; }
  // v: { own, roster, officer }. The member and officers who manage members see every field; anyone else only what its setting allows.
  function canSee(key, id, v) { var s = seeOf(key, id); return v.own || v.roster || s === 'every' || (s === 'officers' && v.officer); }
  // A field others can't all see: on the member's own profile only, a small eye icon after the value, with a tooltip saying
  // who can (Kingsley, 2026-12-08). Nobody else sees a line about it, officers included.
  function seeText(key, mm, v) {
    var s = seeOf(key, mm.id);
    if (s === 'every' || !v.own) return '';
    return s === 'private' ? ONLY_YOU : s === 'officers' ? 'Only officers can see this' : 'Only ' + SEE_META.some + ' can see this';
  }
  var ONLY_YOU = 'Only you and officers who manage members can see this';
  function seeEye(text) { return text ? '<span class="mb-seeic" tabindex="0" role="img" aria-label="' + esc(text) + '" title="' + esc(text) + '">' + I('eye', 12) + '</span>' : ''; }

  // st.id ; st.own ; st.overlay: menu | menu-google | remove | remove-none | delete | reset | reset-bounce | lastadmin | lastadmin-delete | note | delnote | email | email-google | email-err | email-pending
  // st.emailPending ; st.noteGone ; st.typed ; st.removed ; st.deleted ; st.missing ; st.tlLoading
  // Layout (feedback 2026-12-06): a centred header; About first. Desktop: the header centred in a 296px left column, contact facts under Edit profile.
  S.memberProfile = function (ctx, st) {
    st = st || {};
    useSet();
    var id = st.own ? D.me : (st.id || 'jl'), mm = M(id) || M('jl'), own = id === D.me, d = isD(ctx), officer = ctx.role !== 'member';
    var v = { own: own, roster: officer && !own, officer: officer };
    // A plain member on someone else's profile sees neither Progress (member and officers who see progress) nor Stage (manage members).
    var plain = !officer && !own;
    if (st.deleted) return deletedProfile(ctx, st);
    var labels = '<div class="labels mb-labels">' + (st.removed ? U.lbl('', 'Removed') : '') + U.lbl('', mm.type === 'Alum' ? 'Alumni' : mm.type) + (st.removed ? '' : mm.positions ? mm.positions.map(function (x) { return U.lbl('', x[0]); }).join('') : mm.pos ? U.lbl('', mm.pos) : '') + '</div>';
    var canMore = officer && !own, menuOpen = st.overlay === 'menu' || st.overlay === 'menu-bounce' || st.overlay === 'menu-google' || st.overlay === 'menu-admin';
    var msg = ctx.msgs && !own && !st.removed ? U.btn('Message', { icon: 'message-square', act: 'msg:with:' + id, size: d ? 'md' : 'lg', cls: 'grow' }) : ''; // Messages, while its switch is on
    // Removed: no Edit profile, and only "Delete account…" behind the "…".
    var edit = own || officer || msg ? '<div class="mb-edit' + (st.removed ? ' mb-edit-gone' : '') + '">' + (st.removed ? '' : msg + (!own && !officer ? '' : U.btn('Edit profile', { icon: 'pencil', go: own ? 'profile-edit' : 'mprofile-edit', size: d ? 'md' : 'lg', cls: 'grow' }))) + (canMore ? '<span class="sel-anchor mb-anchor">' + U.btn('', { icon: 'ellipsis', aria: 'More for ' + U.name(mm), size: d ? 'md' : 'lg', cls: 'sq', act: 'rs:profile:overlay:' + (menuOpen ? '' : 'menu') }) +
      (menuOpen ? menuPop(ctx, rowMenu(ctx, mm.id, false, { bounce: st.overlay === 'menu-bounce', google: st.overlay === 'menu-google', admin: st.overlay === 'menu-admin', removed: st.removed }), 'right:0;top:calc(100% + 4px)') : '') + '</span>' : '') + '</div>' : '';
    var icoBtn = function (aria) { return U.btn('', { v: 'icon', icon: 'copy', aria: aria, act: 'toast:Copied.', size: d ? 'md' : 'lg' }); };
    // st.asPnm: the profile as a PNM sees it (Membership › PNM visibility, Kingsley 2026-12-09). With lines hidden, no family tree
    // fact (bigs, littles, line); with families hidden too, no family name. Nothing says anything is hidden.
    var pLines = !st.asPnm || !!st.pnmLines, pFam = !st.asPnm || !!st.pnmFam, FTm = window.FAMTREE;
    var famFact = !FTm ? '' : pLines ? FTm.profileFact(ctx, mm) : pFam && FTm.famOf(mm.id) !== 'No family' ? U.fact('network', esc(FTm.famOf(mm.id)) + ' family') : '';
    var bday = mm.birthday && canSee('birthday', id, v) ? U.fact('calendar', esc(mm.birthday) + seeEye(seeText('birthday', mm, v)), 'Birthday') : '';
    var contact = U.fact('phone', '<a href="#">' + esc(mm.phone) + '</a>', null, { tail: icoBtn('Copy phone number') }) +
      (mm.email ? U.fact('mail', '<a href="#">' + esc(mm.email).replace('@', '<wbr>@') + '</a>', officer && st.emailPending ? 'Changing to jordan.lee@gmail.com, waiting for ' + esc(mm.first) + ' to confirm' : null, { tail: icoBtn('Copy email') }) : '') +
      bday + famFact;
    // mm.positions (test data): [[position, its group]] for a member who holds several.
    var positions = st.removed || !(mm.positions || mm.pos) ? '' : U.box({ title: 'Positions', counter: mm.positions ? mm.positions.length : null, body: mm.positions ? mm.positions.map(function (x) { return U.row({ title: esc(x[0]), meta: esc(x[1]) + ' · Spring 2027' }); }).join('') : U.row({ title: esc(mm.pos), meta: 'Executive board · Spring 2027' }) });
    // No Stage row (Kingsley, 2026-12-08): the account type is the label under the name.
    var fl = function (k, val, line) { return '<div class="fact-l"><span class="k">' + k + '</span><span class="mb-fv"><span>' + (seeEye(line) && val.indexOf('<') < 0 ? val.replace(/(\S+)$/, '<span style="white-space:nowrap">$1' + seeEye(line) + '</span>') : val + seeEye(line)) + '</span></span></div>'; }; // the eye never wraps onto a line of its own
    // About: the chapter's own fields, then the private built-ins, each only for those it shows to.
    var aboutRows = (mm.fullFirst && mm.fullFirst !== mm.first && (own || officer) ? fl('Full first name', esc(mm.fullFirst), own ? ONLY_YOU : '') : '');
    [['major', 'Major'], ['cls', 'PNM class'], ['hometown', 'Hometown'], ['birthyear', 'Birth year'], ['address', 'Home address'], ['natid', 'National ID'], ['grad', 'Graduation class']].forEach(function (p) {
      if (!canSee(p[0], id, v)) return;
      var val = p[0] === 'major' && st.missing && own ? '<span class="muted">Not filled in</span>' : esc(valueOf(p[0], mm));
      aboutRows += fl(p[1], val, seeText(p[0], mm, v));
    });
    var about = U.box({ title: 'About', body: aboutRows });
    // What a member owes follows their account type: alumni owe nothing, so their profile has no Progress box.
    // Your own profile matches your home page; members whose figures show elsewhere have their own; other Actives the sample.
    var owed = (D.progressBy || {})[id] ? D.progressBy[id] : own ? D.progress : mm.type === 'Alum' ? [] : D.progressActive || D.progressOther.slice(0, 3);
    // An officer also sees the hours that are waiting to be counted. Other members don't.
    var wait = officer && !own && (D.waiting || {})[id];
    if (wait) owed = owed.map(function (p) { return p.name !== 'Service' || p.status === 'met' ? p : Object.assign({}, p, { signed: Math.round(wait / parseFloat(p.done.split(' of ')[1]) * 100), waitTxt: wait + 'h' }); });
    var prog = owed.length && !plain && !st.removed ? U.box({ title: 'Progress', body: owed.map(function (p) { return U.progRow(!p.adjusted ? p : Object.assign({}, p, { adjTip: st.adjTip, adjAct: st.adjAct || 'rs:profile:adjTip:' + !st.adjTip })); }).join('') }) : '';
    var tl = timelineBox(ctx, { officer: officer, loading: st.tlLoading, noteGone: st.noteGone, type: mm.type, id: mm.id });
    var flash = st.removed ? U.flash('info', 'Removed from the chapter Mar 15 by Diego Flores.', null, { extra: '<div style="margin-top:8px">' + U.btn('Restore…', { icon: 'undo-2', size: 'sm', act: 'rs:profile:overlay:restore' }) + '</div>' })
      : st.missing ? U.flash('attention', 'Add your major. Your chapter asks every member for it. <a href="#" data-go="profile-edit">Edit profile</a>') : '';
    var header = '<div class="mb-phead">' + U.av(mm, d ? 128 : 96) + '<h1 class="t-page mb-pname">' + esc(U.name(mm)) + '</h1>' + (mm.pronouns && canSee('pronouns', id, v) ? '<div class="t-small muted">' + esc(mm.pronouns) + '</div>' : '') + labels + '</div>';
    var body;
    if (!isP(ctx)) {
      body = '<div class="detail left mb-detail"><div class="mb-side">' + header + (edit ? '<div class="mb-editwrap">' + edit + '</div>' : '') + '<div class="contact-l mb-contact">' + contact + '</div></div>' +
        '<div class="stack">' + flash + about + positions + prog + tl + '</div></div>';
    } else {
      body = header + (edit ? '<div class="mb-editwrap">' + edit + '</div>' : '') + '<div class="stack" style="margin-top:16px">' + flash + about + U.box({ title: 'Contact', body: contact }) + positions + prog + tl + '</div>';
    }
    return { nav: own ? 'none' : officer ? 'members' : 'roster', back: own ? null : officer ? 'Membership' : 'Members', body: body, overlay: profileOverlay(ctx, st, mm), toast: st.toast ? U.toast(st.toast) : null };
  };
  // Your own profile and anyone's from the roster draw the same page (screens.js's first version is replaced here).
  S.profile = function (ctx, st) {
    st = st || {};
    var s = {}; for (var k in st) s[k] = st[k];
    if (!s.id || s.id === D.me) s.own = true;
    var r = S.memberProfile(ctx, s);
    if (typeof s.toast === 'string' && /^<div/.test(s.toast)) r.toast = s.toast;
    return r;
  };
  function deletedProfile(ctx, st) {
    // An old link to the profile: no name. st.id: whose (default an account deleted Mar 2; anyone else's was deleted today, Mar 15).
    var when = !st.id || st.id === 'do' ? 'Mar 2' : 'Mar 15', s = isD(ctx) ? 128 : 96;
    var inner = '<div class="mb-deleted"><span class="av s' + s + ' av-former" aria-hidden="true">' + I('user', isD(ctx) ? 56 : 40) + '</span><div style="min-width:0"><h1 class="' + (isD(ctx) ? 'mb-pname' : 't-page') + '" style="margin-top:0">Former member</h1>' +
      '<p class="muted" style="margin-top:8px">This account was deleted ' + when + '.</p></div></div>';
    return { nav: 'members', back: 'Membership', width: 'form', body: inner };
  }

  function whatChanges(rows) { return U.box({ title: 'Changes', body: rows }); }
  function profileOverlay(ctx, st, mm) {
    var ov = st.overlay, name = U.name(mm), d = isD(ctx);
    if (!ov) return '';
    if (ov === 'menu' || ov === 'menu-google' || ov === 'menu-admin') return ''; // drawn under its button (S.memberProfile)
    if (ov === 'remove' || ov === 'remove-none' || ov === 'remove-nomoney' || ov === 'remove-cal') {
      var rows = ov === 'remove-none' ? U.emptyRow('No positions, upcoming sign-ups or open tasks.') :
        U.fact('briefcase', 'Leaves 1 position', 'Historian, Spring 2027') + U.fact('map-pin', 'Comes off 3 upcoming sign-ups', 'Beach cleanup at Mission Bay, Thu, Mar 18, and 2 more') + U.fact('list-checks', '2 open tasks no longer apply', 'Spring transcript, Read the chapter bylaws') + (ov === 'remove-nomoney' ? '' : U.fact('wallet', 'Still owes $123.00', 'Leaves Balances. It comes back if they’re restored.') + (ov !== 'remove-cal' ? '' : U.fact('calendar-x', 'Loses the Google calendars shared with them', 'If they’re restored, someone has to share them again.') + U.fact('calendar', 'An email of theirs keeps its Google calendars', 'It’s also where replies to HQ’s emails go. If that should change, change it in Settings, under General, before you remove them.')));
      return modal(ctx, { title: 'Remove ' + name + ' from the chapter?', body: '<p>They’re signed out and can’t sign in. Their history and their place in the family tree stay, and you can restore them later.</p><div style="margin-top:16px">' + whatChanges(rows) + '</div>' + (ov === 'remove-nomoney' ? '<p class="t-small muted" style="margin-top:8px">You can’t see what they owe. Check with the Treasurer first.</p>' : ''),
        foot: foot(ctx, dangerBtn('Remove from chapter', 'rsx:profile:removed:true:Removed. Jordan Lee can’t sign in.')) });
    }
    if (ov === 'delete') {
      var drows = (st.removed ? '' : U.fact('user-minus', 'Removed from the chapter', 'Leaves 1 position, comes off 3 sign-ups, owes $123.00')) + U.fact('trash-2', 'Personal details deleted', 'Contact details, address, birthday, photo, profile fields and Google connection') + U.fact('archive', 'Name kept', 'On past sign-up lists, credit, payments, positions and the record of changes') + U.fact('user', 'Former member everywhere else', 'The family tree, their profile and reports they shared') +
        (st.blog ? U.fact('newspaper', 'Blog posts and comments stay', 'Shown as Former member. 2 drafts are deleted.') : ''); // st.blog: they posted or commented
      var typed = !!st.typed;
      var confirmF = '<div class="field" style="margin-top:16px"><div class="f-label"><span>Type <b>' + esc(name) + '</b> to confirm</span></div><div data-act="rs:profile:typed:true">' + U.input({ value: typed ? name : '', state: 'focus' }) + '</div></div>';
      return modal(ctx, { title: 'Delete ' + name + '’s account?', body: '<p>This can’t be undone. The app deletes their personal details and keeps their name only in the chapter’s own records.</p><div style="margin-top:16px">' + whatChanges(drows) + '</div>' + confirmF,
        foot: foot(ctx, dangerBtn('Delete account', 'rsx:members:tab:removed:Account deleted.', { disabled: !typed })) });
    }
    // st.mail, on any of the resets: 'stopped' (HQ can't send email) | 'paused' (Gmail takes no more for now). The reset still works.
    var ANYWAY = ' If someone else may be using the account, reset it anyway: it signs them out at once.';
    var noMail = st.mail === 'stopped' ? '<div style="margin-top:16px">' + U.flash('attention', 'The app can’t send email right now.', mm.first + ' can’t sign in until it’s working again. If no link comes then, Forgot password sends one.' + ANYWAY) + '</div>'
      : st.mail === 'paused' ? '<div style="margin-top:16px">' + U.flash('attention', 'Gmail isn’t taking more email from the app for now.', 'The link may not get through, and ' + mm.first + ' can’t sign in until one does. If none comes, Forgot password sends another.' + ANYWAY) + '</div>' : '';
    var after = st.mail === 'stopped' ? name + ' can’t sign in until the app can send email again.' : st.mail === 'paused' ? 'The app will try to send ' + name + ' a link.' : name + ' was emailed a link.';
    // They sign in with Google only: a reset disconnects it and emails a link to set a password.
    if (ov === 'reset-google') return modal(ctx, { title: 'Reset how ' + name + ' signs in?', body: '<p>They’re signed out on every device and Google sign-in is disconnected. HQ emails them a link to set a password. They can connect Google again afterwards, in Settings.</p>' + noMail,
      foot: foot(ctx, dangerBtn('Reset sign-in', 'rsx:profile:overlay::Sign-in reset. ' + after)) });
    if (ov === 'reset' || ov === 'reset-bounce' || ov === 'reset-both') {
      var bounce = ov === 'reset-bounce' ? '<div style="margin-top:16px">' + U.flash('attention', 'Emails to ' + esc(mm.email) + ' bounce, so the link may not arrive. Fix their email first. <a href="#" data-act="rs:profile:overlay:email-bounce">Fix email</a>') + '</div>' : '';
      return modal(ctx, { title: 'Reset ' + name + '’s password?', body: '<p>They’re signed out on every device, and HQ emails them a link to set a new one. Their current password stops working.' + (ov === 'reset-both' ? ' Google sign-in is disconnected too. They can connect it again afterwards, in Settings.' : '') + '</p>' + bounce + noMail,
        foot: foot(ctx, dangerBtn('Reset password', 'rsx:profile:overlay::Password reset. ' + after)) });
    }
    // Someone who can change permissions: only they can change their email, so there's no "Fix email".
    if (ov === 'reset-bounce-admin') return modal(ctx, { title: 'Reset ' + name + '’s password?', body: '<p>They’re signed out on every device, and HQ emails them a link to set a new one. Their current password stops working.</p><div style="margin-top:16px">' + U.flash('attention', 'Emails to ' + esc(mm.email) + ' bounce, so the link may not arrive, and ' + mm.first + ' can’t sign in without it.', 'Only ' + mm.first + ' can change the email, in Settings, so ask them to do that first. If someone else may be using the account, reset it anyway: it signs them out at once.') + '</div>',
      foot: foot(ctx, dangerBtn('Reset password', 'rsx:profile:overlay::Password reset. ' + name + ' was emailed a link.')) });
    if (ov === 'reset2-held') return modal(ctx, { title: 'Reset ' + name + '’s two-step sign-in?', body: U.flash('danger', mm.first + '’s two-step sign-in can’t be reset until Tue, Mar 16 at 4:12 PM, a day after an officer changed ' + mm.first + '’s sign-in email.', 'The wait stops someone pretending to be ' + mm.first + ' from changing both at once.'), foot: foot(ctx, function (s) { return U.btn('Reset two-step sign-in', { v: 'danger', size: s, disabled: true }); }) });
    if (/^reset2/.test(ov)) return modal(ctx, reset2(ctx, mm, ov === 'reset2-bounce', 'rsx:profile:overlay::', ov === 'reset2-bounce'));
    if (ov === 'lastadmin') return lastAdmin(ctx, name, 'removed');
    if (ov === 'lastadmin-delete') return lastAdmin(ctx, name, 'deleted');
    if (ov === 'restore') return modal(ctx, { title: 'Restore ' + name + '?', body: '<p>They can sign in again. Their old positions, sign-ups, tasks and shared Google calendars don’t come back.</p>', foot: foot(ctx, greenBtn('Restore', 'rsx:profile:removed:false:Restored. Jordan Lee can sign in again.')) });
    if (/^email/.test(ov)) {
      var fn = mm.first, links = function (a, b) { return '<div class="mb-links">' + a + b + '</div>'; };
      var eb = '<p>' + fn + ' signs in with this address, and members see it as ' + fn + '’s contact email. It changes once ' + fn + ' opens the link we send to the new address.</p>';
      if (ov === 'email-google') eb += '<div style="margin-top:16px">' + U.flash('attention', fn + ' signs in with Google. When ' + fn + ' opens the link, HQ disconnects Google sign-in first, because a connected Google account must use the HQ email.', fn + ' can connect a Google account with the new address afterwards.') + '</div>';
      if (ov === 'email-bounce') eb += '<div style="margin-top:16px">' + U.flash('attention', 'This address bounced Mar 13.', '', { extra: '<div style="margin-top:8px">' + U.btn('Mark email as working', { size: 'sm', act: 'rsx:profile:overlay::' + worksToast(mm) }) + '</div>' }) + '</div>';
      if (ov === 'email-apart') eb += '<div style="margin-top:16px">' + U.flash('attention', fn + ' signs in with ' + esc(mm.email) + ', but ' + fn + '’s profile shows jlee@gmail.com.', 'To keep the sign-in email, use it on the profile too. It needs no link.', { extra: '<div style="margin-top:8px">' + U.btn('Use the sign-in email', { size: 'sm', act: 'rsx:profile:overlay::Saved.' }) + '</div>' }) + '</div>';
      if (ov === 'email-pending') eb += '<div style="margin-top:16px">' + U.flash('info', 'Waiting for ' + fn + ' to confirm jordan.lee@gmail.com.', 'We sent the link Mar 15.', { extra: links('<a href="#" data-act="rsx:profile:overlay::Link sent.">Send it again</a>', '<a href="#" data-act="rsx:profile:overlay,emailPending:,false:Change cancelled.">Cancel the change</a>') }) + '</div>';
      var ev = ov === 'email-err' ? 'maya.chen@example.edu' : ov === 'email-pending' || ov === 'email-apart' ? '' : 'jordan.lee@gmail.com';
      eb += '<div style="margin-top:16px">' + U.field({ label: 'New email', hint: ov === 'email-pending' ? 'To use a different address, enter it here. The first link stops working.' : 'Now ' + esc(mm.email) + '.', inp: { value: ev, ph: ev ? '' : 'name@example.com', state: ov === 'email-err' || ov === 'email-held' ? 'error' : 'focus' }, err: ov === 'email-err' ? 'Another HQ account uses that address.' : ov === 'email-held' ? fn + '’s email can’t change until Tue, Mar 16 at 4:12 PM, a day after ' + fn + '’s two-step sign-in was reset. The wait stops someone pretending to be ' + fn + ' from changing both at once.' : null }) + '</div>';
      return modal(ctx, { title: 'Change ' + name + '’s sign-in email', body: eb, foot: foot(ctx, greenBtn('Send link', 'rsx:profile:overlay,emailPending:,true:Link sent to jordan.lee@gmail.com.', { disabled: ov === 'email-pending' })) });
    }
    if (ov === 'delnote') return modal(ctx, { title: 'Delete this note?', body: '<p>It comes off ' + mm.first + '’s timeline for everyone. The audit log keeps a record that you deleted it.</p>', foot: foot(ctx, dangerBtn('Delete note', 'rsx:profile:overlay,noteGone:,true:Note deleted.')) });
    if (ov === 'note') {
      var nb = U.field({ label: 'Date', inp: { value: 'Mar 15, 2027' } }) + U.field({ label: 'Note', hint: 'Only officers who manage members see notes.', input: '<div class="ta is-focus">Asked about moving to the Fundraising committee next term.</div>' });
      return modal(ctx, { title: 'Add a note to ' + mm.first + '’s timeline', body: nb, foot: foot(ctx, greenBtn('Add note', 'rsx:profile:overlay::Note added.')) });
    }
    return '';
  }

  /* ---------- Edit profile: every profile field is on it (feedback 2026-12-06) ----------
     Built-ins under Name and Contact, the chapter's own under Chapter details. A field each member chooses for has the 32px "eye" select under it;
     a field the chapter decides has the line "Every member sees this. Set by the chapter."
     st.own (the member's own; otherwise an officer editing Jordan Lee) ; st.missing (a required field left empty) ; st.eye (that field's menu open)
     st['see-<field>'] (':n', a choice made in the demo) */
  var EYE = ['Every member', 'Officers', 'Officers who manage members'];
  S.memberProfileEdit = function (ctx, st) {
    st = st || {};
    useSet();
    var own = !!st.own, mm = own ? M(D.me) : M('jl'), d = isD(ctx), route = own ? 'profile-edit' : 'mprofile-edit';
    var full = own ? (mm.fullFirst || mm.first) : mm.first;
    var under = function (key) {
      var f = F[key];
      if (f.who === 'chapter') return '<div class="mb-chap">' + I('eye', 12) + '<span>' + (f.see === 'officers' ? 'Officers see this' : 'Every member sees this') + '. Set by the chapter.</span></div>';
      var words = EYE, wkey = { every: words[0], officers: words[1], 'private': words[2] };
      var picked = st['see-' + key], cur = picked != null && picked !== '' ? words[+String(picked).replace(':', '')] : wkey[seeOf(key, mm.id)] || 'Every member';
      var open = st.eye === key, label = (own ? 'Who can see your ' : 'Who can see ' + mm.first + '’s ') + f.name.replace(/ \(.*\)$/, '').toLowerCase();
      var b = '<button type="button" class="btn md mb-eye" aria-label="' + esc(label) + '" aria-haspopup="menu" aria-expanded="' + open + '" data-act="rs:' + route + ':eye:' + (open ? '' : key) + '">' + I('eye', 16) + '<span class="lt">' + esc(cur) + '</span>' + I('chevron-down', 16) + '</button>';
      var menu = open ? '<div class="popover menu open-in sel-menu mb-eyemenu" role="menu" aria-label="' + esc(label) + '">' + U.selectItems({ options: words, cur: cur, pick: 'rsm:' + route + ':eye=|see-' + key + '=' }) + '</div>' : '';
      return '<div class="mb-eyerow"><span class="sel-anchor">' + b + menu + '</span></div>';
    };
    // Tablet and desktop: the "who can see it" picker sits to the right of its field, 8px from it (Kingsley, 2026-12-08, as
    // APOonline does); phones keep it 8px under the field. A field the chapter decides keeps its line under the field.
    var withUnder = function (fieldHtml, key) {
      if (!isP(ctx) && F[key].who !== 'chapter') { var eye = under(key), did = false; var h = fieldHtml.replace(/<div class="inp[^"]*"[^>]*>[\s\S]*?<\/div>/, function (m) { did = true; return '<div class="mb-frow">' + m + eye + '</div>'; }); if (did) return h; }
      return fieldHtml.slice(0, -6) + under(key) + '</div>';
    }; // inside the field, 8px under it
    var photo = '<div style="display:flex;gap:16px;align-items:center">' + U.av(mm, 96) + '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start">' + U.btn(own && !window.HQ_ME_PHOTO ? 'Add photo' : 'Change photo', { size: bsz(ctx), act: own ? 'crop' : 'rs:mprofile-edit:overlay:crop' }) +
      // Removing confirms first, then the initials show and Remove photo goes (Profile photo).
      (st.noPhoto || (own && !window.HQ_ME_PHOTO) ? '' : U.btn('Remove photo', { v: 'danger-outline', size: bsz(ctx), act: own ? 'ask:Remove your photo?~Your initials show in its place.~Remove photo~photo-clear' : 'ask:Remove ' + esc(U.name(mm)) + '’s photo?~Their initials show in its place.~Remove photo~rsm:mprofile-edit:noPhoto=true|toast=Photo removed.' })) + '</div></div>';
    var onlyLine = '<div class="mb-chap">' + I('eye', 12) + '<span>Only ' + (own ? 'you' : esc(mm.first)) + ' and officers who manage members see this.</span></div>';
    var emailHint = own ? 'You also sign in with this. Change it in Settings, under Account.' : mm.first + ' also signs in with this. <a href="#" data-act="rsx:profile:overlay,id:email,jl:">Change sign-in email</a>';
    var form = '<div class="field"><div class="f-label">Profile photo<span class="opt">Optional</span></div>' + photo + '</div>' +
      '<div class="form-section"><h2 class="t-section">Name</h2>' + U.field({ id: st.errs ? 'pe-first' : null, label: 'First name', inp: { value: st.errs ? '' : full, state: st.errs ? 'error' : '' }, err: st.errs ? 'Enter a first name.' : null }).slice(0, -6) + onlyLine + '</div>' + U.field({ label: 'Middle name', opt: true, inp: {} }).slice(0, -6) + onlyLine + '</div>' + U.field({ id: st.errs ? 'pe-last' : null, label: 'Last name', inp: { value: st.errs ? '' : mm.last, state: st.errs ? 'error' : '' }, err: st.errs ? 'Enter a last name.' : null }) +
        withUnder(U.field({ label: 'Preferred first name', opt: true, hint: 'Shown everywhere in APO App.', inp: { value: mm.first } }), 'name') +
        withUnder(U.field({ label: 'Pronouns', opt: true, inp: { value: mm.pronouns ? mm.pronouns.charAt(0).toUpperCase() + mm.pronouns.slice(1) : '', ph: 'Choose your pronouns', select: true } }), 'pronouns') + '</div>' +
      '<div class="form-section"><h2 class="t-section">Contact</h2>' + withUnder(U.field({ id: st.errs ? 'pe-phone' : null, label: 'Phone', inp: { value: st.errs ? '619 555 013' : mm.phone, state: st.errs ? 'error' : '' }, err: st.errs ? 'Enter a phone number with 10 digits, like 619 555 0134.' : null }), 'phone') +
        withUnder(U.field({ label: 'Email', hint: emailHint, inp: { value: mm.email, state: 'disabled' } }), 'email') +
        withUnder(U.field({ label: 'Birthday', hint: 'Month and day.', inp: { value: mm.birthday || '' } }), 'birthday') +
        withUnder(U.field({ label: 'Birth year', opt: true, inp: { value: valueOf('birthyear', mm) } }), 'birthyear') +
        withUnder(U.field({ label: 'Home address', opt: true, inp: { value: valueOf('address', mm) } }), 'address') + '</div>' +
      // National ID and Graduation class (built in, 2026-12-06) open Chapter details, before the chapter's own fields.
      '<div class="form-section"><h2 class="t-section">Chapter details</h2>' +
        withUnder(U.field({ label: 'National ID', opt: true, hint: (own ? 'Your' : esc(mm.first) + '’s') + ' APO member number.', inp: { value: valueOf('natid', mm) } }), 'natid') +
        withUnder(U.field({ label: 'Graduation class', opt: true, inp: { value: valueOf('grad', mm), select: true } }), 'grad') +
        withUnder(U.field({ id: st.errs ? 'pe-major' : null, label: 'Major', inp: { value: st.missing || st.errs ? '' : valueOf('major', mm), state: st.missing || st.errs ? 'error' : '' }, err: st.missing || st.errs ? 'Enter your major.' : null }), 'major') +
        withUnder(own ? U.field({ label: 'PNM class', hint: 'Only officers can change this.', inp: { value: mm.cls, state: 'disabled', select: true } }) : U.field({ label: 'PNM class', inp: { value: mm.cls, select: true } }), 'cls') +
        withUnder(U.field({ label: 'Hometown', opt: true, inp: { value: valueOf('hometown', mm) } }), 'hometown') + '</div>';
    // st.errs: Save pressed with every field it checks wrong at once (Forms: a danger flash listing each, and each message under its field).
    var errFlash = st.errs ? U.flash('danger', 'Fix 4 problems before saving.', '<a href="#pe-first" class="ul">Enter a first name.</a><br><a href="#pe-last" class="ul">Enter a last name.</a><br><a href="#pe-phone" class="ul">Enter a phone number with 10 digits, like 619 555 0134.</a><br><a href="#pe-major" class="ul">Enter your major.</a>') + '<div style="height:16px"></div>' : '';
    form = errFlash + form;
    var sb = saveBar(ctx, 'Save changes', 'toast:Saved.', own ? 'profile:' + D.me : 'profile:jl');
    var title = own ? 'Edit profile' : 'Edit ' + U.name(mm) + '’s profile';
    return { nav: own ? 'none' : 'members', back: 'Profile', width: 'form', body: (st.eye ? '<div data-pagescroll="' + { phone: 720, tablet: 550, desktop: 620 }[ctx.size] + '"></div>' : '') + head(ctx, title) + '<p class="t-small muted" style="margin-bottom:16px">Officers who manage members can see everything here.</p>' + '<div class="form">' + form + '</div>' + sb.deskFoot, actionBar: sb.bar, overlay: st.overlayHtml || (st.overlay === 'crop' && cropFrom ? cropFrom(ctx, { overlay: 'crop' }).overlay : ''), toast: st.toast ? U.toast(st.toast) : null };
  };
  // The member's own Edit profile is the same form (screens.js's first version is replaced here); its photo crop stays.
  var cropFrom = S.profileEdit;
  S.profileEdit = function (ctx, st) {
    st = st || {};
    var s = { own: true }; for (var k in st) s[k] = st[k];
    if (st.overlay === 'crop' && cropFrom) s.overlayHtml = cropFrom(ctx, { overlay: 'crop' }).overlay;
    return S.memberProfileEdit(ctx, s);
  };

  /* ================= Chapter settings: Profile fields, and Membership stages for Account types ================= */
  // The sub-navigation is admin.js's Chapter settings groups (window.CH_GROUPS, read at render time because admin.js loads later).
  var OWN_GO = { 'Profile fields': 'profile-fields' };
  function chapterFrame(ctx, group, title, inner, o) {
    o = o || {};
    if (!isP(ctx)) {
      var sub = SCR.setSub(ctx, group);
      return { nav: 'chapter', body: '<h1 class="t-page set-h1">Settings</h1><div class="set-cols">' + sub + '<div class="set-main"><h2 class="t-section set-h2">' + esc(title) + '</h2>' + inner + (isD(ctx) ? o.deskFoot || '' : '') + '</div></div>', actionBar: isD(ctx) ? null : o.bar, overlay: o.overlay, toast: o.toast };
    }
    return { nav: 'chapter', back: o.back || 'Settings', width: 'form', body: '<h1 class="t-page set-h1">' + esc(title) + '</h1>' + inner, actionBar: o.bar, overlay: o.overlay, toast: o.toast };
  }
  function saveBar(ctx, text, act, cancelGo) {
    var g = function (size, cls) { return U.btn(text, { v: 'primary', size: size, cls: cls, act: act }); };
    var c = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: cancelGo }); };
    return { bar: isD(ctx) ? null : g('bar', 'grow') + c('bar'), deskFoot: isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + g('md') + c('md') + '</div>' : '' };
  }

  // Membership stages: the form section at the bottom of Chapter settings › Account types (admin.js draws the group around it).
  // st.stageAdded (Associate added as a stage) ; st.stageMenu (Add a stage open)
  function stagesSection(ctx, st) {
    st = st || {};
    var order = ['Potential New Member', 'Active', 'Alumni'].concat(st.stageAdded ? ['Associate'] : []);
    var sz = isD(ctx) ? 'md' : 'lg';
    var rows = order.map(function (t, i) {
      return '<div class="row mb-stage"><span class="muted tnum mb-n">' + (i + 1) + '.</span><span class="row-title" style="flex:1">' + t + '</span>' +
        U.btn('', { v: 'icon', icon: 'arrow-up', aria: 'Move ' + t + ' up', size: sz, disabled: i === 0 }) + U.btn('', { v: 'icon', icon: 'arrow-down', aria: 'Move ' + t + ' down', size: sz, disabled: i === order.length - 1 }) + U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + t + ' from the graduation order', size: sz }) + '</div>';
    }).join('');
    var addBtn = st.stageAdded ? '' : '<div class="menu-anchor up" style="position:relative;display:inline-block;margin-top:8px">' + U.btn('Add an account type', { icon: 'plus', size: sz, act: 'rs:ch-types:stageMenu:' + (st.stageMenu ? 'false' : 'true') }) +
      (st.stageMenu ? '<div class="popover menu open-in" role="menu">' + ['Associate', 'Half active', 'Leave of absence', 'Bad standing'].map(function (t) { return '<a href="#" class="menu-item" role="menuitem" data-act="rsm:ch-types:stageAdded=true|stageMenu=false">' + t + '</a>'; }).join('') + '</div>' : '') + '</div>';
    // Graduation order (was "Membership stages"; Kingsley, 2026-12-08): the order "Graduate members" moves people along.
    return '<div class="form-section"><h2 class="t-section">Graduation order</h2><p class="f-hint" style="margin-top:8px">The order Graduate members moves people along, like Potential New Member to Active to Alumni.</p>' +
      '<div class="mb-stage-box" style="margin-top:12px">' + U.box({ title: 'Graduation order', counter: order.length, body: rows }) + '</div>' + addBtn + '<div style="margin-top:24px">' + U.btn('Save changes', { v: 'primary', size: sz, act: 'toast:Saved.' }) + '</div></div>';
  }
  window.MB = { stagesSection: stagesSection, saveBar: saveBar, reset2: function (ctx, mm, act) { return modal(ctx, reset2(ctx, mm, false, act)); } };

  // The list row's line: the kind, who sees it, who decides that, and who edits it.
  function fieldMeta(f) { return f.kind + ' · ' + SEE_META[f.see] + ' · ' + (f.who === 'chapter' ? 'The chapter decides' : 'Each member chooses') + ' · ' + (f.edit === 'nobody' ? 'Only the APOonline import fills it' : f.edit === 'officers' ? 'Only officers edit it' : 'The member and officers edit it'); }
  // st.overlay: fieldmenu | delete ; st.loading ; st.added (a new field, T-shirt size, last) ; st.deleted (Major gone)
  S.profileFields = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    var list = FIELDS.filter(function (f) { return f.key !== 'cls' && !(st.deleted && f.key === 'major'); }); // PNM class is when someone joined, not a field to add or delete
    if (st.added) list = list.concat([{ key: 'shirt', name: 'T-shirt size', kind: 'Choice from a list', see: 'every', who: 'member', edit: 'both' }]);
    var fieldMenu = menuPop(ctx, [{ t: 'Move up', icon: 'arrow-up', act: 'rsx:profile-fields:overlay::Moved.' }, { t: 'Move down', icon: 'arrow-down', act: 'rsx:profile-fields:overlay::Moved.' }, '-', { t: 'Delete field…', icon: 'trash-2', danger: true, act: 'rs:profile-fields:overlay:delete' }], 'right:0;top:calc(100% + 4px)');
    var rows = list.map(function (f) {
      var right = f.req ? U.lbl('', 'Required') : '';
      var go = 'rsm:profile-field:id=' + (F[f.key] ? f.key : 'major') + '|see=|seeOpen=|who=|err=|choice=';
      if (f.builtin) return U.row({ title: esc(f.name), meta: fieldMeta(f), right: right, link: true, act: go });
      return '<div class="row row-link" data-act="' + go + '"><div class="row-main"><div class="row-title">' + esc(f.name) + '</div><div class="row-meta">' + fieldMeta(f) + '</div></div>' + (right ? '<div style="flex:none;align-self:center">' + right + '</div>' : '') +
        (f.key === 'major' && st.overlay === 'fieldmenu' ? '<span class="sel-anchor ad-anchor">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + f.name, size: d ? 'md' : 'lg', act: 'rs:profile-fields:overlay:' }) + fieldMenu + '</span>'
          : U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + f.name, size: d ? 'md' : 'lg', act: f.key === 'major' ? 'rs:profile-fields:overlay:fieldmenu' : null })) + '</div>';
    }).join('');
    var add = U.btn('Add field', { icon: 'plus', size: 'sm', act: 'rsm:profile-field:id=new|see=|seeOpen=|who=|err=|choice=' });
    var box = st.loading ? U.box({ title: 'Profile fields', body: U.skelRows(3) }) : U.box({ title: 'Profile fields', counter: list.length, aside: d ? add : '', body: rows, cls: st.overlay === 'fieldmenu' ? 'ad-open' : '' });
    var under = d ? '' : '<div style="margin-top:12px">' + U.btn('Add field', { icon: 'plus', size: 'lg', full: true, act: 'rsm:profile-field:id=new|see=|seeOpen=|who=|err=|choice=' }) + '</div>';
    var lead = '<p class="t-small muted" style="margin-bottom:16px">Profiles show these in this order. Built-in fields come first.</p>';
    var ov = '';
    if (st.overlay === 'delete') ov = modal(ctx, { title: 'Delete the Major field?', body: '<p>It comes off every profile, and the answers 48 members gave are deleted.</p>', foot: foot(ctx, dangerBtn('Delete field', 'rsx:profile-fields:overlay,deleted:,true:Field deleted.')) });
    return chapterFrame(ctx, 'Profile fields', 'Profile fields', lead + box + under, { overlay: ov, toast: st.toast ? U.toast(st.toast) : null });
  };
  // A field's form. st.id: a field (major, name, phone, birthyear …; 'birth' is Birth year) | new ; st.choice (kind = Choice from a list) ; st.err
  // st.see (every | some | officers | private, or ':n' from the select) ; st.seeOpen (the "Visibility" list open) ; st.who (chapter | member)
  S.profileField = function (ctx, st) {
    st = st || {};
    var key = st.id === 'birth' ? 'birthyear' : st.id || 'major', isNew = key === 'new', f = F[key] || { key: 'new', name: '', kind: 'Short text', see: 'every', who: 'member', edit: 'both' };
    var builtin = !!f.builtin, always = !!f.always, nameLocked = key === 'name';
    var title = isNew ? 'New field' : f.name;
    var kind = st.choice ? 'Choice from a list' : f.kind;
    var nameF = U.field({ label: 'Name', hint: builtin ? 'Built into HQ, so it can’t be renamed or deleted.' : null, inp: { value: isNew ? '' : f.name, state: builtin ? 'disabled' : st.err ? 'error' : isNew ? 'focus' : '' }, err: st.err ? 'Give the field a name.' : null });
    var kindF = U.field({ label: 'Kind', inp: { value: kind, select: true, state: builtin ? 'disabled' : '' } });
    var opts = st.choice ? '<div class="field"><div class="f-label">Options</div>' + ['Biology', 'Business administration', 'Computer science', 'Nursing'].map(function (o) { return '<div class="fe-opt">' + U.input({ value: o, cls: 'grow' }) + U.btn('', { v: 'icon', icon: 'x', aria: 'Remove option ' + o, size: bsz(ctx) }) + '</div>'; }).join('') + '<a href="#" class="fe-add">Add option</a></div>' : '';
    // Visibility: a select (decided 2026-12-06). "Only some people…" shows the picker under it.
    var seeRaw = st.see != null && st.see !== '' ? String(st.see) : f.see, see = seeRaw.charAt(0) === ':' ? SEE_KEYS[+seeRaw.slice(1)] : seeRaw;
    var seeSel = U.selectBtn({ value: SEE_WORDS[see], aria: 'Visibility', act: nameLocked ? null : 'rs:profile-field:seeOpen:' + !st.seeOpen, open: !!st.seeOpen, options: SEE_KEYS.map(function (k) { return SEE_WORDS[k]; }), cur: SEE_WORDS[see], pick: 'rsm:profile-field:seeOpen=false|see=', disabled: nameLocked });
    var picker = see === 'some' ? '<div class="mb-some">' + U.input({ icon: 'search', ph: 'Search account types, groups and positions' }) +
      '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'users' }), name: 'PNMs', meta: 'Account type · ' + U.atMembers(U.atCount('pnm')) + ' · includes ' + U.atNames(U.atInclude('pnm'), 3) }) + U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'users' }), name: 'Actives', meta: 'Account type · ' + U.atMembers(U.atCount('act')), meta2: 'Included with PNMs' }) + '</div></div>' : '';
    var seeF = '<div class="field"><div class="f-label">Visibility</div><div class="f-hint">' + (nameLocked ? 'Every member always sees names.' : 'Officers who manage members always see every field, whatever’s chosen.') + '</div>' + seeSel + picker + '</div>';
    var who = st.who || f.who;
    var whoF = '<div class="field"><div class="f-label">Edit rights</div><div class="radios' + (nameLocked ? ' mb-locked' : '') + '">' +
      U.radio(who === 'chapter', 'The chapter', 'Everyone’s answer shows to the people chosen above. Use this for what everyone needs to reach a member, like phone and email.', nameLocked ? null : 'rs:profile-field:who:chapter') +
      U.radio(who === 'member', 'Each member', 'What’s chosen above is where everyone starts. Each member can change who sees their own answer on Edit profile.', nameLocked ? null : 'rs:profile-field:who:member') + '</div></div>';
    var editF = '<div class="field"><div class="f-label">Edit access</div><div class="radios">' + U.radio(f.edit !== 'officers', 'The member and officers') + U.radio(f.edit === 'officers', 'Only officers', 'Officers who manage members.') + '</div></div>';
    var req = always ? '<div class="field"><label class="check-row"><span class="cb on locked" role="checkbox" aria-checked="true" aria-disabled="true">' + I('check', 16) + '</span><span><span>Ask for it during onboarding</span><div class="row-meta">HQ always asks for this.</div></span></label></div>' : '<div class="field">' + U.check(!!f.req, 'Ask for it during onboarding', 'New members fill it in during onboarding. Officers see who’s missing it in Reports.') + '</div>';
    var del = !builtin && !isNew ? '<div style="margin-top:24px">' + U.btn('Delete field…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:profile-fields:overlay:delete' }) + '</div>' : '';
    var sb = saveBar(ctx, isNew ? 'Add field' : 'Save field', isNew && !st.err ? 'rs:profile-field:err:true' : 'rsx:profile-fields:overlay::Saved.', 'profile-fields');
    var form = '<div class="form">' + nameF + kindF + opts + seeF + whoF + editF + req + del + '</div>';
    // Desktop: Delete field… sits at the very bottom, under Save field and Cancel (DESIGN.md › Members and access › Profile fields).
    if (isD(ctx)) return chapterFrame(ctx, 'Profile fields', title, '<div class="form">' + nameF + kindF + opts + seeF + whoF + editF + req + '</div>', { deskFoot: sb.deskFoot + del });
    return chapterFrame(ctx, 'Profile fields', title, form, { bar: sb.bar, back: 'Profile fields' });
  };

  /* ================= The member's side of a forced reset ================= */
  // st.sent (waiting to send again)
  S.resetPage = function (ctx, st) {
    st = st || {};
    var inner = U.mark(48) + '<h1>Set a new password</h1><p class="mb-auth-line">An officer reset your password. We emailed a link to j•••••@example.edu to set a new one.</p>' +
      '<div class="ci-act">' + U.btn(st.sent ? 'Send it again in 0:45' : 'Send the link again', { full: true, size: 'lg', disabled: !!st.sent, act: 'rs:reset-page:sent:true' }) + '</div><div class="auth-foot"><a href="#" data-go="signin">Back to sign in</a></div>';
    return { bare: true, body: '<div class="auth">' + inner + '</div>', toast: st.sent ? U.toast('Link sent.') : null };
  };

  /* ---------- Change sign-in email: the two emails, and where the link lands ----------
     st.which: new | new-google | old */
  S.emailChangeMail = function (ctx, st) {
    st = st || {};
    var w = st.which || 'new', old = w === 'old';
    var kv = function (k, v) { return '<div class="cm-kv"><div class="k t-small muted">' + k + '</div><div>' + v + '</div></div>'; };
    var bodyP = old ? '<p>Hi Jordan,</p><p>Alex Kim asked to change the email you sign in to APO HQ with to jo•••••••@gmail.com.</p><p>Until the new address is confirmed, you still sign in with this one. If you didn’t expect this, talk to an officer.</p>'
      : '<p>Hi Jordan,</p><p>Alex Kim asked to change your APO HQ sign-in email to this address. Confirm it to start using it.</p>' + (w === 'new-google' ? '<p>Confirming disconnects Google sign-in, because a connected Google account must use your HQ email. You can connect a Google account that uses this address afterwards.</p>' : '') +
        '<p>' + U.btn('Confirm email', { v: 'primary', size: 'lg', go: 'email-changed' }) + '</p>';
    var foot = old ? 'HQ sends this to your old address so a change you didn’t ask for doesn’t go unnoticed.' : 'This link works until Mon, Mar 22. Until you open it, you sign in with jordan.lee@example.edu. If you weren’t expecting this email, you can ignore it.';
    var mail = '<section class="box cm-mail">' + kv('From', 'APO HQ &lt;notifications@app.aposdsu.org&gt;') + kv('To', 'Jordan Lee &lt;' + (old ? 'jordan.lee@example.edu' : 'jordan.lee@gmail.com') + '&gt;') +
      kv('Subject', old ? 'Your APO HQ sign-in email is changing' : 'Confirm your new email for APO HQ') + '<div class="cm-mail-b">' + bodyP + '<div class="cm-mail-f">' + foot + '</div></div></section>';
    return { bare: true, body: '<div class="mb-mailpage"><p class="t-small muted">' + (old ? 'To the old address, sent at once' : 'To the new address') + '</p>' + mail + '</div>' };
  };
  // st.which: done | done-google | setpw | expired
  S.emailChanged = function (ctx, st) {
    st = st || {};
    var w = st.which || 'done', inner = U.mark(48);
    if (w === 'setpw') inner += '<h1>Set a password</h1><p class="mb-auth-line">You sign in with jordan.lee@gmail.com now. Google sign-in was disconnected, so set a password to sign in with.</p>' +
      '<div class="mb-auth-form">' + U.field({ label: 'New password', hint: 'At least 8 characters.', inp: { value: '', state: 'focus' } }) + U.field({ label: 'Confirm new password', inp: {} }) + '</div><div class="ci-act">' + U.btn('Set password', { v: 'primary', full: true, size: 'lg', go: 'home' }) + '</div>';
    else if (w === 'expired') inner += '<h1>This link has expired</h1><p class="mb-auth-line">You still sign in with jordan.lee@example.edu. To try again, ask an officer to send a new link.</p><div class="auth-foot"><a href="#" data-go="signin">Back to sign in</a></div>';
    else inner += '<h1>Email changed</h1><p class="mb-auth-line">You sign in with jordan.lee@gmail.com now' + (w === 'done-google' ? ', and Google sign-in is disconnected. To use Google again, connect an account that uses this address in Settings, under Account.' : '.') + '</p><div class="ci-act">' + U.btn('Continue to HQ', { v: 'primary', full: true, size: 'lg', go: 'home' }) + '</div>';
    return { bare: true, body: '<div class="auth">' + inner + '</div>' };
  };

  // Typical's arrays, for the test data sets to build on (window.MB_BASE(), js/testdata.js).
  if (!BASE) BASE = { table: OT, total: OT_TOTAL, email: OT_EMAIL, bounce: OT_BOUNCE, missing: OT_MISSING, invites: INVITES, removed: REMOVED, show: SHOW, choices: CHOICES, values: {} };
  window.MB_BASE = function () { return BASE; };

  var NAMES = { 'email-change-mail': 'emailChangeMail', 'email-changed': 'emailChanged', members: 'members', mprofile: 'memberProfile', 'mprofile-edit': 'memberProfileEdit', 'profile-fields': 'profileFields', 'profile-field': 'profileField', 'reset-page': 'resetPage' };
  for (var k in NAMES) S[k] = S[NAMES[k]];

  /* ---------- The officer table in the clickable demo: the row menu's place, dragging columns, live search ---------- */
  // Sends a demo action from outside a click (a drop, an arrow key, typing): a hidden button inside the screen, clicked.
  function fire(from, act) {
    var root = from && from.closest ? from.closest('.app-ui') : null; if (!root) return;
    var b = document.createElement('button'); b.type = 'button'; b.hidden = true; b.setAttribute('data-act', act); root.appendChild(b); b.click(); if (b.parentNode) b.parentNode.removeChild(b);
  }
  // A row's … menu opens under its button, 4px below, right edges aligned (upward when the row is near the bottom).
  function placeRowMenus() {
    document.querySelectorAll('.ot-rowpop:not([data-placed])').forEach(function (pop) {
      var app = pop.closest('.app-ui'), btn = app && app.querySelector('[data-ot-more="' + pop.getAttribute('data-for') + '"]');
      if (!btn) return;
      var a = app.getBoundingClientRect(), b = btn.getBoundingClientRect(), s = (a.width / (app.offsetWidth || a.width)) || 1;
      var top = (b.bottom - a.top) / s + 4, h = pop.offsetHeight;
      if (top + h > app.offsetHeight - 8) top = Math.max(8, (b.top - a.top) / s - 4 - h);
      pop.style.top = top + 'px'; pop.style.right = Math.max(8, (a.right - b.right) / s) + 'px'; pop.setAttribute('data-placed', '');
    });
  }
  if (window.MutationObserver) new MutationObserver(placeRowMenus).observe(document.documentElement, { childList: true, subtree: true });
  // Columns: drag a shown column's handle onto another shown column to move it there.
  var dragCol = null;
  var unmark = function () { document.querySelectorAll('.ot-crow.drop-above, .ot-crow.drop-below').forEach(function (n) { n.classList.remove('drop-above', 'drop-below'); }); };
  var moved = function (wrap, k, to, after) {
    var cols = wrap.getAttribute('data-cols').split(','); cols.splice(cols.indexOf(k), 1);
    cols.splice(cols.indexOf(to) + (after ? 1 : 0), 0, k); return cols.join(',');
  };
  document.addEventListener('dragstart', function (e) {
    var g = e.target.closest && e.target.closest('.ot-grip'); if (!g) return;
    dragCol = g.getAttribute('data-col');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragCol); } catch (x) { /* older browsers */ }
  });
  document.addEventListener('dragover', function (e) {
    if (!dragCol) return;
    var r = e.target.closest && e.target.closest('.ot-crow.on'); unmark();
    if (!r || r.getAttribute('data-col') === dragCol) return;
    e.preventDefault();
    var b = r.getBoundingClientRect(); r.classList.add(e.clientY < b.top + b.height / 2 ? 'drop-above' : 'drop-below');
  });
  document.addEventListener('drop', function (e) {
    if (!dragCol) return;
    var r = e.target.closest && e.target.closest('.ot-crow.on'), k = dragCol; dragCol = null;
    if (!r || r.getAttribute('data-col') === k) { unmark(); return; }
    e.preventDefault();
    var after = r.classList.contains('drop-below'); unmark();
    fire(r, 'rsm:members:cols=' + moved(r.closest('.ot-cols'), k, r.getAttribute('data-col'), after) + '|cpick=');
  });
  document.addEventListener('dragend', function () { dragCol = null; unmark(); });
  // With a column picked up (Space on its handle), the arrow keys move it one place among the shown columns.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    var wrap = e.target.closest && e.target.closest('.ot-cols[data-picked]'); if (!wrap) return;
    e.preventDefault();
    var k = wrap.getAttribute('data-picked'), cols = wrap.getAttribute('data-cols').split(','), i = cols.indexOf(k), j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (i < 0 || j < 0 || j >= cols.length) return;
    cols.splice(i, 1); cols.splice(j, 0, k);
    fire(wrap, 'rsm:members:cols=' + cols.join(','));
  });
  // A click outside an open Filter or Columns popover (here, on Members and on Money) or a row's … menu closes it (Components › Filter panel).
  document.addEventListener('click', function (e) {
    var dev = e.target.closest && e.target.closest('#device'); if (!dev) return;
    if (e.target.closest('[data-act], [data-go], .ro-fanchor, .popover, .sheet, .dialog, input, label')) return;
    var open = dev.querySelector('.ro-fanchor > .btn[aria-expanded="true"], [data-ot-more][aria-expanded="true"]');
    if (open) open.click();
  }, true);
  // The name type-ahead in the demo (Components › Name type-ahead): typing narrows the suggestions, Down and Up move the highlight,
  // Enter picks the highlighted name (or the first), Backspace in an empty field removes the last chip, Escape closes the list.
  document.addEventListener('keydown', function (e) {
    var f = e.target.closest && e.target.closest('.ta-field[data-taq]'); if (!f || e.ctrlKey || e.metaKey || e.altKey) return;
    var q = f.getAttribute('data-taq') || '', hi = +f.getAttribute('data-tai'), td = f.parentNode, opts = td.querySelectorAll('.ta-opt');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!opts.length) return; var j = e.key === 'ArrowDown' ? Math.min(opts.length - 1, hi + 1) : Math.max(-1, hi - 1); fire(f, 'rsm:members:tai=' + (j < 0 ? '' : j)); }
    else if (e.key === 'Enter') { e.preventDefault(); var o = opts[hi >= 0 ? hi : 0]; if (o) o.click(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fire(f, 'rsm:members:taq=|tai='); }
    else if (e.key === 'Backspace') { e.preventDefault(); if (q) fire(f, 'rsm:members:taq=' + q.slice(0, -1) + '|tai='); else { var x = f.querySelectorAll('.ta-x'); if (x.length) x[x.length - 1].click(); } }
    else if (e.key.length === 1 && /[\w '-]/.test(e.key)) { e.preventDefault(); fire(f, 'rsm:members:taq=' + q + e.key + '|tai='); }
  });
  /* ---------- The grid in the demo: sizing, the floating pieces, resizing, typing ---------- */
  var gScale = function (app) { return (app.getBoundingClientRect().width / (app.offsetWidth || 1)) || 1; };
  function sizeGrid(t) {
    var wrap = t.parentNode, cols = [].slice.call(t.querySelectorAll('col')), room = wrap.clientWidth; if (!room) return;
    var ws = cols.map(function (c) { return +c.getAttribute('data-w'); }), sum = ws.reduce(function (a, b) { return a + b; }, 0), left = room - sum, fixed = t.hasAttribute('data-resized');
    if (left > 0 && !fixed) {
      var g = cols.map(function (c) { return +c.getAttribute('data-grow'); }), tot = g.reduce(function (a, b) { return a + b; }, 0) || 1, last = g.lastIndexOf(Math.max.apply(null, g)), used = 0;
      ws = ws.map(function (w, i) { var a = Math.floor(left * g[i] / tot); used += a; return w + a; }); ws[last] += left - used;
    }
    cols.forEach(function (c, i) { c.style.width = (c.classList.contains('ot-fill') ? fixed ? Math.max(0, left) : 0 : ws[i]) + 'px'; });
    t.style.width = Math.max(sum, room) + 'px';
    var hold = t.closest('.ot-hold'); if (hold) hold.classList.toggle('ot-over', sum > room);
    // Several values that don't fit: the first, then "+2".
    t.querySelectorAll('.ot-v[data-all]').forEach(function (v) {
      var all = v.getAttribute('data-all').split('/'); if (v.nextSibling) v.nextSibling.remove(); v.textContent = all.join(', ');
      if (v.scrollWidth > v.clientWidth) { v.textContent = all[0]; v.setAttribute('aria-label', all.join(', ')); v.insertAdjacentHTML('afterend', '<span class="ot-plus" aria-hidden="true">+' + (all.length - 1) + '</span>'); }
    });
  }
  function placeFloats(hold) {
    var app = hold.closest('.app-ui'), s = gScale(app), h = hold.getBoundingClientRect();
    hold.querySelectorAll('.ot-float').forEach(function (f) {
      var at = f.getAttribute('data-at'), t = hold.querySelector(at ? '[data-cell="' + at + '"]' : '[data-edge="' + f.getAttribute('data-edge-at') + '"]'); if (!t) { f.hidden = true; return; }
      var b = t.getBoundingClientRect(), x = (b.left - h.left) / s, y = (b.top - h.top) / s, w = b.width / s, bh = b.height / s;
      if (f.classList.contains('ot-full') || f.classList.contains('ot-type')) {
        var v = t.querySelector('.ot-v'), all = f.querySelector('.ot-all'), cut = v.scrollWidth > v.clientWidth || t.querySelector('.ot-plus'), box = all || f.querySelector('.ot-in');
        if (all) all.style.display = cut ? '' : 'none';
        box.style.minWidth = w + 'px'; box.style.minHeight = bh + 'px'; box.style.maxWidth = Math.max(w, 360) + 'px';
        if (!all) { box.style.height = bh + 'px'; box.style.width = Math.min(Math.max(w, box.scrollWidth + 4), Math.max(w, 360)) + 'px'; }
        f.style.top = y + (all && !cut ? bh : 0) + 'px';
      } else {
        if (at) f.style.minWidth = Math.max(w, f.classList.contains('many') ? 320 : f.classList.contains('ot-bday') ? 280 : 220) + 'px';
        f.style.top = y + bh + 2 + 'px';
      }
      f.style.left = Math.max(0, Math.min(x, hold.offsetWidth - f.offsetWidth)) + 'px';
    });
  }
  function setGrid(t) {
    if (!t.parentNode || !t.parentNode.clientWidth) return; t.setAttribute('data-sized', ''); sizeGrid(t);
    var hold = t.closest('.ot-hold'); if (!hold) return;
    // The selected cell scrolls in from behind Name or the "…" column.
    var on = t.querySelector('.ot-on, .ot-edge.is-on'), w = t.parentNode;
    if (on) { var sc = gScale(t.closest('.app-ui')), r = on.getBoundingClientRect(), a = w.getBoundingClientRect(), nm = t.querySelector('td.sticky-col'), lo = nm.offsetLeft + nm.offsetWidth, x0 = (r.left - a.left) / sc, over = (r.right - a.left) / sc - (w.clientWidth - 45); if (over > 0) w.scrollLeft += Math.min(over, Math.max(0, x0 - lo)); }
    t.parentNode.addEventListener('scroll', function () { placeFloats(hold); }); placeFloats(hold);
    var inp = t.closest('#device') && hold.querySelector('#ot-type, #ot-find'); if (inp && document.activeElement !== inp) { inp.focus({ preventScroll: true }); if (inp.select) inp.select(); }
  }
  // The demo's grid is set at once, before it's drawn; the overview's many frames as they come near the screen.
  var nearby = window.IntersectionObserver && new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { nearby.unobserve(e.target); setGrid(e.target); } }); }, { rootMargin: '600px' });
  function gridSetup() {
    document.querySelectorAll('.ot-grid:not([data-seen])').forEach(function (t) { t.setAttribute('data-seen', ''); if (nearby && !t.closest('#device')) nearby.observe(t); else setGrid(t); });
  }
  if (window.MutationObserver) new MutationObserver(gridSetup).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('resize', function () { document.querySelectorAll('.ot-grid[data-sized]').forEach(function (t) { sizeGrid(t); if (t.closest('.ot-hold')) placeFloats(t.closest('.ot-hold')); }); });
  // Every column's width as it is now: from the first resize, all of them keep it.
  function widthsNow(t) { var o = {}; t.querySelectorAll('col[data-col]').forEach(function (c) { o[c.getAttribute('data-col')] = Math.round(parseFloat(c.style.width)); }); return o; }
  function capWidth(t, k, w) { return Math.round(Math.max(t.closest('.sz-tablet') ? 120 : 80, Math.min(k === 'name' ? Math.min(640, t.parentNode.clientWidth / 2) : 640, w))); }
  function setWidth(t, k, w, more) { var o = widthsNow(t); o[k] = capWidth(t, k, w); fire(t, 'rsm:members:w=' + Object.keys(o).map(function (x) { return x + '~' + o[x]; }).join(';') + (more || '')); }
  function fitWidth(t, k) {
    var i = [].indexOf.call(t.querySelectorAll('col'), t.querySelector('col[data-col="' + k + '"]')), w = 0, r = document.createRange(), s = gScale(t.closest('.app-ui'));
    t.querySelectorAll('tr').forEach(function (tr) {
      var c = tr.children[i], head = c.tagName === 'TH', v = c.querySelector(head ? '.sort' : '.ot-v, .mb-name'); if (!v) return;
      var old = v.textContent, all = v.getAttribute('data-all'); if (all) v.textContent = all.split('/').join(', ');
      r.selectNodeContents(v); w = Math.max(w, r.getBoundingClientRect().width / s + 27 + (!head && /ot-pick|ot-hasend/.test(c.className) ? 20 : 0) + (k === 'name' && !head ? 32 : 0)); if (all) v.textContent = old;
    });
    return w;
  }
  // Dragging an edge. The press, the drag and the click that ends it never reach the header's sort button.
  var drag = null, lastEdge = { k: '', t: 0 }, swallow = false;
  document.addEventListener('pointerdown', function (e) {
    var g = e.target.closest && e.target.closest('.ot-edge'); if (!g || !g.closest('.ot-hold')) return;
    e.preventDefault(); var t = g.closest('.ot-grid'), k = g.getAttribute('data-edge');
    drag = { g: g, t: t, k: k, x: e.clientX, w: widthsNow(t)[k], s: gScale(t.closest('.app-ui')), moved: false }; swallow = true; g.classList.add('is-on');
  });
  document.addEventListener('pointermove', function (e) {
    if (!drag) return; var dx = (e.clientX - drag.x) / drag.s; if (Math.abs(dx) < 3 && !drag.moved) return;
    var o = widthsNow(drag.t); drag.moved = true; o[drag.k] = drag.now = capWidth(drag.t, drag.k, drag.w + dx);
    drag.t.setAttribute('data-resized', ''); drag.t.querySelectorAll('col[data-col]').forEach(function (c) { c.setAttribute('data-w', o[c.getAttribute('data-col')]); }); sizeGrid(drag.t); placeFloats(drag.t.closest('.ot-hold'));
  });
  // Escape, or a touch the browser takes over, puts the width back.
  function dropDrag() { if (!drag) return; var d = drag; drag = null; setTimeout(function () { swallow = false; }, 300); setWidth(d.t, d.k, d.w, '|edge='); }
  document.addEventListener('pointercancel', dropDrag);
  document.addEventListener('keydown', function (e) { if (drag && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dropDrag(); } }, true);
  document.addEventListener('pointerup', function () {
    if (!drag) return; var d = drag; drag = null; d.g.classList.remove('is-on');
    var twice = !d.moved && lastEdge.k === d.k && Date.now() - lastEdge.t < 400; lastEdge = { k: d.moved ? '' : d.k, t: Date.now() };
    setTimeout(function () { swallow = false; d.t = document.querySelector('#device .ot-grid') || d.t; /* the first click of two draws the screen again */ if (d.moved) setWidth(d.t, d.k, d.now, '|edge='); else if (twice) setWidth(d.t, d.k, fitWidth(d.t, d.k), '|edge='); else fire(d.t, 'rsm:members:cell=|copen=|edge=' + d.k); }, 0);
  });
  document.addEventListener('click', function (e) {
    if (!e.target.closest || e.target.hidden) return; // hidden: fire()'s own button
    if (swallow || e.target.closest('.ot-edge')) { e.preventDefault(); e.stopPropagation(); return; }
    // Phones: a value that fits has nothing more to show.
    var pc = e.target.closest('.sz-phone .ot-c'), pv = pc && pc.querySelector('.ot-v'); if (pv && pv.scrollWidth <= pv.clientWidth && !pc.querySelector('.ot-plus')) { e.stopPropagation(); return; }
    var m = e.target.closest('[data-width]');
    if (m) { e.preventDefault(); e.stopPropagation(); var t = m.closest('.ot-hold').querySelector('.ot-grid'), k = m.closest('[data-edge-at]').getAttribute('data-edge-at'), how = m.getAttribute('data-width'); if (how === 'fit') setWidth(t, k, fitWidth(t, k), '|edge='); else setWidth(t, k, widthsNow(t)[k] + +how); return; }
    var dev = document.getElementById('device'), live = dev && dev.contains(e.target) && dev.querySelector('.ot-hold .ot-float');
    if (live && !e.target.closest('.ot-float, [data-act], [data-go]')) fire(live, 'rsm:members:cell=|copen=|edge=|taq=');
  }, true);
  // A header with focus: Shift+Left and Shift+Right change its width, Shift+Enter fits it.
  document.addEventListener('keydown', function (e) {
    var b = e.shiftKey && e.target.closest && e.target.closest('.ot-hold .sort'), by = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (!b || !by && e.key !== 'Enter') return;
    e.preventDefault(); var t = b.closest('.ot-grid'), k = b.id.replace('ot-h-', ''); setWidth(t, k, by ? widthsNow(t)[k] + by : fitWidth(t, k));
  });
  // Typing in a cell: Enter, Tab or leaving keeps it, Escape doesn't. A phone number takes its form.
  function keepTyped(i) {
    if (i.done) return; i.done = true;
    var key = i.closest('.ot-float').getAttribute('data-at'), v = i.value.trim(), chg = i.getAttribute('data-chg'), typed = i.getAttribute('data-typed'), d = v.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    if (/\.phone$/.test(key) && d.length === 10 && !/^\+(?!1)/.test(v)) v = '+1 (' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6);
    if (v !== i.getAttribute('data-was')) { chg += (chg ? ',' : '') + key; typed += (typed ? ';' : '') + key + '~' + encodeURIComponent(v); }
    fire(i, 'rsm:members:chg=' + chg + '|typed=' + typed + '|copen=');
  }
  document.addEventListener('keydown', function (e) {
    var i = e.target;
    if (i.id === 'ot-type') {
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); keepTyped(i); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); i.done = true; fire(i, 'rsm:members:copen='); }
    } else if (i.id === 'ot-find' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var q = i.getAttribute('data-taq') || '', next = [].filter.call(i.closest('.ot-float').querySelectorAll('[role=option]:not(.sub)'), function (o) { return o.getAttribute('aria-selected') === 'false'; });
      if (e.key === 'Enter') { e.preventDefault(); if (!q) fire(i, 'rsm:members:copen='); else if (next.length) (next.filter(function (o) { return o.classList.contains('ta-opt'); })[0] || next[0]).click(); } // after typing, Enter only ever adds
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fire(i, 'rsm:members:copen=|taq='); }
      else if (e.key === 'Backspace') { e.preventDefault(); fire(i, 'rsm:members:taq=' + q.slice(0, -1)); }
      else if (e.key.length === 1 && /[\w '-]/.test(e.key)) { e.preventDefault(); fire(i, 'rsm:members:taq=' + q + e.key); }
    }
  }, true);
  document.addEventListener('focusout', function (e) { var i = e.target; if (i.id === 'ot-type') setTimeout(function () { if (document.contains(i)) keepTyped(i); }, 0); });
  // Search members: the table follows what's typed.
  document.addEventListener('input', function (e) { if (e.target && e.target.id === 'ot-q') fire(e.target, 'rs:members:q:' + e.target.value); });
})();
