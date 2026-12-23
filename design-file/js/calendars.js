/* Settings › Chapter › Calendars (DESIGN.md › Chapter settings › Calendars; Kingsley, 2026-12-09): the requirements' calendars,
   the chapter's own calendars with who can see each one, and subscribed calendars from outside HQ. Every name, number and
   address is placeholder data. In the demo, buttons marked rs:<route>:<key>:<value> or rsm:<route>:k=v|k=v change that
   screen's state (demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var ICONS = window.ICONS;
  // Lucide (ISC licence), copied 2026-12-09.
  ICONS['refresh-cw'] = '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" />';

  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var CALA = 'calendar@app.aposdsu.org';

  // The group, before Google connection (where DESIGN.md puts a group added later), and its summary line on phones.
  if (window.CH_GROUPS && !window.CH_GROUPS.some(function (g) { return g[0] === 'calendars'; })) {
    var at = -1; window.CH_GROUPS.forEach(function (g, i) { if (at < 0 && (g[0] === 'events' || g[0] === 'google')) at = i; }); // Events (admin.js) follows Calendars
    window.CH_GROUPS.splice(at < 0 ? window.CH_GROUPS.length : at, 0, ['calendars', 'Calendars', 'calendar-days', 'ch-calendars']);
  }
  if (window.CH_SUM) window.CH_SUM.calendars = '7 calendars · 1 subscribed';

  /* ---------- Placeholder calendars ---------- */
  var REQS = [['Service', 14], ['Fellowship', 6], ['Leadership', 2], ['Chapter meetings', 5]];
  // id, name, who can see it (the row's words), restricted, upcoming events
  var CHAP = [['socials', 'Socials', 'Everyone in the chapter', false, 6], ['pnm', 'Potential New Member program', 'Everyone in the chapter', false, 2], ['exec', 'Exec board', 'Executive board', true, 3]];
  var SUB = { name: 'Gamma Omicron', google: 'Gamma Omicron Chapter Calendar', id: 'c_5f2a9e1b7d4c8a30@group.calendar.google.com' };
  // The one the add flow finds: shared with HQ's account, not public. All eight colors are taken, so it starts on Blue, the first.
  var NEWSUB = { name: 'Section 12', google: 'APO Section 12 Calendar', added: true };
  D.calColors['Section 12'] = D.calColors['Section 12'] || 'blue';

  /* ---------- The Chapter settings frame (as blog.js's Blog group) ---------- */
  // o: { back, bar, deskFoot, overlay, toast, lead, flash }
  function frame(ctx, title, body, o) {
    o = o || {};
    var lead = o.lead ? '<p class="set-lead ad-lead">' + o.lead + '</p>' : '';
    var fl = o.flash ? o.flash + '<div class="set-gap"></div>' : '';
    if (isP(ctx)) return { nav: 'chapter', back: o.back || 'Settings', width: 'form', body: '<h1 class="t-page set-h1">' + esc(title) + '</h1>' + lead + fl + body, actionBar: o.bar, overlay: o.overlay, toast: o.toast };
    return { nav: 'chapter', body: '<h1 class="t-page set-h1">Settings</h1><div class="set-cols">' + SCR.setSub(ctx, 'calendars', o.editor ? window.CH_GROUPS.filter(function (g) { return g[0] === 'calendars'; }) : window.CH_GROUPS) + '<div class="set-main"><h2 class="t-section set-h2">' + esc(title) + '</h2>' + lead + fl + body + (isD(ctx) ? o.deskFoot || '' : '') + '</div></div>',
      actionBar: isD(ctx) ? null : o.bar, overlay: o.overlay, toast: o.toast };
  }
  function buttons(ctx, label, busy, act, saving) {
    var green = function (size, cls) { return U.btn(label, { v: 'primary', size: size, cls: cls, act: act, loading: saving, loadingText: busy }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'ch-calendars' }); };
    return { bar: green('bar', 'grow') + cancel('bar'), deskFoot: '<div class="btn-row" style="margin-top:24px">' + green('md') + cancel('md') + '</div>' };
  }
  // The confirmation pattern: a 480px dialog on tablet and desktop, a sheet with stacked buttons on phones.
  // What kept a calendar for everyone from opening in Google (st.why).
  var WHY_SHUT = {
    events: 'HQ couldn’t check all its events in Google, so it stays private there.',
    google: 'Google didn’t open it when HQ asked, so it stays private there.',
    unmade: 'HQ hasn’t made this calendar in Google yet, so nobody sees it there.',
    unknown: 'HQ hasn’t opened it in Google yet, so it stays private there.'
  };
  function confirmIt(ctx, o) {
    var body = (o.top || '') + '<p>' + o.text + '</p>' + (o.extra || '');
    var main = U.btn(o.go, { v: o.green ? 'primary' : 'danger', size: bsz(ctx), act: o.act, disabled: o.disabled });
    var cancel = U.btn('Cancel', { size: bsz(ctx), act: o.cancel, attrs: { 'data-autofocus': '' } });
    return isP(ctx) ? SCR.sheet(ctx, { title: o.title, body: body, foot: main + cancel, stack: true }) : SCR.dialog(ctx, { title: o.title, body: body, foot: cancel + main });
  }
  function addBtn(ctx, text, go) { return isP(ctx) ? '' : U.btn(text, { size: 'sm', icon: 'plus', go: go }); }
  function addBelow(ctx, text, go) { return isP(ctx) ? '<div style="margin-top:12px">' + U.btn(text, { size: 'lg', icon: 'plus', full: true, go: go }) + '</div>' : ''; }
  var lockIc = '<span class="cl-lockm">' + I('lock', 16) + '</span>';
  // HQ's calendar account as a code to copy (Components › Codes).
  function codeRow(ctx) { return '<div class="row cl-code"><div class="row-main"><div class="row-meta mono">' + CALA + '</div></div>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy HQ’s calendar address', size: bsz(ctx), act: 'toast:Copied.' }) + '</div>'; }

  /* ---------- Who can see it: announcements' four-option select, with a calendar's words ---------- */
  // The account types and what builds on what are U.ATYPES (ui.js); the checkboxes are the announcement form's (screens.js › typeChecks).
  // st.who all|exec|types|other ; st.whoOpen ; st.types (ticked keys, comma-separated) ; st.ex committee|pnm (what Something else… picked) ; st.err who
  function whoField(ctx, R, st) {
    var who = st.who || 'all', after = '';
    if (who === 'types') {
      var ticked = st.types != null ? String(st.types).split(',').filter(Boolean) : ['act'];
      after = window.TYPE_CHECKS.checks(R, ticked) + window.TYPE_CHECKS.cover(ticked);
    }
    if (who === 'other') {
      var picked = st.ex === 'pnm' ? [['users', 'PNMs', 'Account type · ' + U.atMembers(U.atCount('pnm')), 'Includes ' + U.atNames(U.atInclude('pnm'), 3)], ['briefcase', 'PNM Educator', 'Position · 2 holders']]
        : st.err === 'who' ? [] : [['users', 'Fundraising committee', 'Group · 6 members'], ['briefcase', 'President', 'Position · 1 holder']];
      after = '<div class="ann-other">' + U.input({ icon: 'search', ph: 'Search account types, groups, positions and members', state: st.err === 'who' ? 'error' : '' }) +
        (picked.length ? '<div class="box" style="margin-top:8px">' + picked.map(function (p) { return U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: p[0] }), name: p[1], meta: p[2], meta2: p[3] }); }).join('') + '</div>' +
          '<div class="t-small muted ann-cover">' + (st.ex === 'pnm' ? 'Covers ' + (U.atCovers(['pnm']) + 1) + ' members. To leave a type out, choose groups or members instead.' : 'Covers 7 members') + '</div>' : '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose who can see it.</span></div>') + '</div>';
    }
    after += '<p class="t-small muted cl-always">People with Manage calendars always see every calendar.</p>' +
      (st.opening === 'soon' ? '<p class="t-small muted cl-always">Google is opening it to people outside the chapter. That usually takes a few minutes.</p>' : '') +
      (who === 'all' ? '' : '<p class="t-small muted cl-always">Only these people see it in HQ, and it’s private in Google.</p>');
    return U.descSelect({ label: 'Who can see it', id: R + '-who', options: [['all', 'Everyone in the chapter', 'Every member can see it and its events. Covers all 615 members.'], ['exec', 'Executive board', 'This term’s executive board. Covers 11 members.'], ['types', 'Some account types', 'Choose which account types. Types that build on them are included.'], ['other', 'Something else…', 'Any mix of groups, positions, account types and single members.']],
      cur: who, open: !!st.whoOpen, act: 'rs:' + R + ':whoOpen:' + !st.whoOpen, pick: 'rsm:' + R + ':whoOpen=false|err=|who=', w: isD(ctx) ? 320 : 0, after: after });
  }
  function colorField(ctx, R, name, cur, hint) {
    return '<div class="field"><div class="f-label"><span>Color</span></div>' + U.swatches(name, { row8: !isP(ctx), cur: cur, act: 'rs:' + R + ':color' }) + '<p class="f-hint" style="margin-top:8px">' + hint + '</p></div>';
  }

  /* ---------- Who can edit (DESIGN.md › Chapter settings › Calendars › Who can edit; Kingsley, 2026-12-17) ---------- */
  // Each calendar's editors: [kind, name or member id, who it reaches this term, made it]. Kinds: pos, grp, role, mem.
  var EDITORS = {
    exec: [['pos', 'President', 'Position · Diego Flores'], ['pos', 'Secretary', 'Position · Alex Kim'], ['grp', 'Executive Board', 'Group · 9 members'], ['mem', 'df', 'Member', true]],
    socials: [['pos', 'VP Fellowship', 'Position · Hannah Park'], ['grp', 'Social committee', 'Group · 6 members'], ['mem', 'hp', 'Member', true]],
    // A calendar from before edit access was per calendar starts with the roles that could create events.
    pnm: [['pos', 'PNM Educator', 'Position · Nobody this term'], ['role', 'Event organiser', 'Role · Event organiser · 2 people']],
    Service: [['pos', 'VP Service', 'Position · Priya Raman'], ['mem', 'pr', 'Member', true]],
    Fellowship: [['pos', 'VP Fellowship', 'Position · Hannah Park']], Leadership: [['pos', 'VP Leadership', 'Position · Aisha Mohammed']], 'Chapter meetings': [['pos', 'Secretary', 'Position · Alex Kim']]
  };
  var KIND_IC = { pos: 'briefcase', grp: 'users', role: 'key-round' };
  function colorName(cal) { var c = U.colorOf(cal) || 'gray'; return c.charAt(0).toUpperCase() + c.slice(1); }
  // st.editors none ; st.removed (an index: that row is gone, with Undo) ; st.overlay add|add-picked|removeme ; R the route the acts go to
  function editBox(ctx, R, key, calName, st) {
    var list = st.editors === 'none' ? [] : (EDITORS[key] || []).filter(function (e, i) { return String(i) !== String(st.removed); });
    var rows = list.map(function (e) {
      var mem = e[0] === 'mem', name = mem ? U.name(D.member(e[1])) : e[1];
      var idx = (EDITORS[key] || []).indexOf(e);
      // Removing your own access asks first: in the demo, the Secretary position is the only row that reaches Alex Kim (D.me).
      var mine = e[1] === 'Secretary' && st.editor;
      return U.row({ lead: mem ? U.av(e[1], 32) : U.av(null, 32, { icon: KIND_IC[e[0]] }), title: esc(name) + (e[3] ? ' ' + U.lbl('', 'Made it') : ''), meta: esc(e[2]),
        right: U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + name, size: bsz(ctx), act: mine ? 'rs:' + R + ':overlay:removeme' : 'rsm:' + R + ':removed=' + idx + '|toast=' }), cls: 'cl-ed' });
    }).join('') || U.emptyRow('Nobody is listed. Only people with Edit all calendars can edit its events.');
    var all = '<div class="row cl-ed cl-all">' + U.av(null, 32, { icon: 'shield' }) + '<div class="row-main"><div class="row-title">Everyone with Edit all calendars</div><div class="row-meta">They edit every calendar without being listed. The executive board, to start.</div></div></div>';
    var lead = '<div class="t-small muted cl-edlead">Editors can create, change, cancel and delete every event on ' + esc(calName) + ', and share edit access with others.</div>';
    var addAct = 'rs:' + R + ':overlay:add';
    return '<div class="cl-edits">' + U.box({ title: 'Who can edit', counter: list.length, aside: isP(ctx) ? '' : U.btn('Add editors', { size: 'sm', icon: 'plus', act: addAct }), body: lead + rows + all +
      (isP(ctx) ? '<div class="row cl-addrow">' + U.btn('Add editors', { size: 'lg', icon: 'plus', full: true, act: addAct }) + '</div>' : '') }) + '</div>';
  }
  // The Add editors dialog (the picker, choosing several: Positions, Groups, Roles, Members) and the remove-yourself confirmation.
  function editOverlay(ctx, R, calName, st) {
    var close = 'rs:' + R + ':overlay:';
    if (st.overlay === 'removeme') return confirmIt(ctx, { title: 'Stop editing ' + calName + '?', go: 'Remove me', act: 'rsm:ch-calendars:toast=You can’t edit ' + calName + ' anymore.', cancel: close,
      text: 'You can’t change its events or who edits it anymore, unless someone adds you back.' });
    if (st.overlay !== 'add' && st.overlay !== 'add-picked') return '';
    var picked = st.overlay === 'add-picked';
    var results = picked ? '' : '<div class="box cl-pick">' + [['Positions', [['briefcase', 'VP Service', 'Position · Priya Raman'], ['briefcase', 'Treasurer', 'Position · Maya Chen']]], ['Groups', [['users', 'Social committee', 'Group · 6 members']]], ['Roles', [['key-round', 'Chair', 'Role · 6 people']]], ['Members', [[null, 'mb', 'Member']]]].map(function (g) {
      return '<div class="cl-pickh t-small muted">' + g[0] + '</div>' + g[1].map(function (r) {
        return U.row({ lead: r[0] ? U.av(null, 32, { icon: r[0] }) : U.av(r[1], 32), title: esc(r[0] ? r[1] : U.name(D.member(r[1]))), meta: esc(r[2]), link: false, act: 'rs:' + R + ':overlay:add-picked' });
      }).join('');
    }).join('') + '</div>';
    var chosenList = picked ? '<div class="box" style="margin-top:8px">' + [['briefcase', 'VP Service', 'Position · Priya Raman'], ['briefcase', 'Treasurer', 'Position · Maya Chen']].map(function (p) {
      return U.chosen({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: p[0] }), name: p[1], meta: p[2] });
    }).join('') + '</div>' : '';
    var body = '<div class="field"><div class="f-label"><span>Editors</span></div>' + U.input({ icon: 'search', ph: 'Search positions, groups, roles and members', state: picked ? '' : 'focus' }) +
      '<div class="f-hint" style="margin-top:8px">Mostly positions, so edit access follows whoever holds the job each term.</div>' + results + chosenList + '</div>';
    var go = U.btn(picked ? 'Add 2 editors' : 'Add editors', { v: 'primary', size: bsz(ctx), disabled: !picked, act: 'rsm:' + R + ':overlay=|toast=2 editors added.' });
    var cancel = U.btn('Cancel', { size: bsz(ctx), act: close });
    return isP(ctx) ? SCR.sheet(ctx, { title: 'Add editors', body: body, foot: go + cancel, stack: true }) : SCR.dialog(ctx, { title: 'Add editors', body: body, foot: cancel + go });
  }
  function removedToast(st) { return st.removed != null && st.removed !== '' && !st.toast ? U.toast('Removed.', 'ok', 'Undo', st.keys) : st.toast; }

  /* ================= The Calendars group ================= */
  // st.loading ; st.empty (no chapter or subscribed calendars) ; st.cant (HQ can't read the subscribed calendar) ; st.noSub (the
  // subscribed-calendars switch is off) ; st.gone (a calendar deleted: exec | sub) ; st.added (a new chapter calendar or subscribed one: chap | sub) ;
  // st.notread (HQ hasn't read the subscribed calendar yet) ; st.never (with st.cant: HQ never could)
  S['ch-calendars'] = function (ctx, st) {
    st = st || {};
    var dot = function (n) { return '<span class="cl-dot">' + U.calDot(n, true) + '</span>'; };
    var reqRows = st.loading ? U.skelRows(2) : REQS.map(function (r) { return U.row({ lead: dot(r[0]), title: esc(r[0]), meta: 'Everyone in the chapter · ' + r[1] + ' upcoming events', link: true, act: 'rsm:ch-reqcal:req=' + r[0] + '|overlay=|removed=|toast=' }); }).join('');
    var chap = st.empty ? [] : CHAP.filter(function (c) { return c[0] !== st.gone; });
    if (st.added === 'chap') chap = chap.concat([['fund', 'Fundraising committee', 'Fundraising committee, President', true, 0]]);
    var chapRows = st.loading ? U.skelRows(2) : chap.length ? chap.map(function (c) {
      var opening = st.opening && c[0] === 'exec';
      return U.row({ lead: dot(c[1]), title: esc(c[1]), right: opening ? U.lbl('attention', 'Not open yet') : '', meta: opening ? 'Everyone in the chapter · ' + c[4] + ' upcoming events' : (c[3] ? lockIc : '') + esc(c[2]) + ' · ' + (c[4] ? c[4] + ' upcoming events' : 'No upcoming events'), link: true, act: 'rsm:ch-calendar:mode=edit|id=' + c[0] + '|overlay=|err=|who=' + (c[3] ? 'exec' : 'all') });
    }).join('') : U.emptyRow('No other calendars yet. Make one for meetings, the exec board or a committee.');
    var subs = st.empty || st.gone === 'sub' ? [] : [SUB].concat(st.added === 'sub' ? [NEWSUB] : []);
    var subRows = st.loading ? U.skelRows(2) : subs.length ? subs.map(function (s, i) {
      var cant = st.cant && i === 0;
      var never = cant && st.never, notread = st.notread && i === 0;
      var meta = esc(s.google) + ' in Google · Everyone in the chapter · ' + (never ? 'Never read' : cant ? 'Last read Mon, Mar 15' : notread ? 'Not read yet' : s.added ? 'Updated just now' : 'Updated 10 minutes ago');
      return U.row({ lead: dot(s.name), title: esc(s.name), meta: meta, right: cant ? U.lbl('attention', 'Can’t read') : '', link: true, act: 'rsm:ch-subcal:cant=' + !!cant + '|never=' + !!never + '|notread=' + !!notread + '|err=|overlay=' });
    }).join('') : U.emptyRow('No subscribed calendars. Add one another chapter shares with you.');
    // An editor without Manage calendars sees only the calendars they can edit (Alex Kim, the Secretary: Exec board and Chapter meetings).
    if (st.editor) {
      var mine = U.box({ title: 'Calendars you can edit', counter: 2, body: U.row({ lead: dot('Chapter meetings'), title: 'Chapter meetings', meta: 'Requirement calendar · 5 upcoming events', link: true, act: 'rsm:ch-reqcal:req=Chapter meetings|editor=true|overlay=|removed=' }) +
        U.row({ lead: dot('Exec board'), title: 'Exec board', meta: lockIc + 'Executive board · 3 upcoming events', link: true, act: 'rsm:ch-calendar:mode=edit|id=exec|editor=true|overlay=|removed=' }) });
      return frame(ctx, 'Calendars', mine, { editor: true, lead: 'You can share these with others. People with Manage calendars change their names and who can see them.', toast: st.toast });
    }
    var body = U.box({ title: 'Requirement calendars', counter: REQS.length, body: reqRows }) + '<p class="t-small muted cl-under">Their name and color come from the requirement.</p>' +
      '<div class="set-gap"></div>' + U.box({ title: 'Chapter calendars', counter: chap.length, aside: addBtn(ctx, 'New calendar', 'ch-calendar'), body: chapRows }) + addBelow(ctx, 'New calendar', 'ch-calendar') +
      (st.noSub ? '' : '<div class="set-gap"></div>' + U.box({ title: 'Subscribed calendars', counter: subs.length, aside: addBtn(ctx, 'Add subscribed calendar', 'ch-subscribe'), body: subRows }) + addBelow(ctx, 'Add subscribed calendar', 'ch-subscribe'));
    return frame(ctx, 'Calendars', body, { lead: 'Requirement calendars come with each requirement. Make other calendars here, and add calendars other chapters share with you.', toast: st.toast });
  };

  /* ================= A chapter calendar: new, or editing ================= */
  // st.mode new|edit ; st.id socials|exec ; st.who ; st.color ; st.err name|dup|long|who ; st.overlay lose|lose-open|delete|delete-none|delete-pick ; st.saving
  S['ch-calendar'] = function (ctx, st) {
    st = st || {};
    var R = 'ch-calendar', edit = st.mode === 'edit', c = CHAP.concat([['fund', 'Fundraising committee', 'Fundraising committee, President', true, 0]]).filter(function (x) { return x[0] === (st.id || 'exec'); })[0] || CHAP[2];
    var name = edit ? c[1] : st.err === 'dup' ? 'Exec board' : st.err === 'long' ? 'Fundraising committee and the President’s advisory group' : st.filled && st.err !== 'name' ? 'Fundraising committee' : '';
    var nameErr = { name: 'Enter the calendar’s name.', dup: 'There’s already a calendar called Exec board.', long: 'Keep the name to 40 characters or fewer.' }[st.err];
    var who = st.who || (edit ? (c[3] ? 'exec' : 'all') : st.filled ? 'other' : 'all');
    var form = U.field({ label: 'Name', inp: { value: name, ph: 'Fundraising committee', state: nameErr ? 'error' : '' }, err: nameErr || null }) +
      colorField(ctx, R, edit ? c[1] : 'Fundraising committee', st.color || (edit ? U.colorOf(c[1]) : 'blue'), 'Its events and its dot on the calendar use this color.') +
      whoField(ctx, R, { who: who, whoOpen: st.whoOpen, types: st.types, ex: st.ex, err: st.err, opening: st.opening });
    var saveAct = edit ? (st.who && st.who !== (c[3] ? 'exec' : 'all') ? 'rs:' + R + ':overlay:lose' : 'toast:Saved.') : name ? 'rsm:ch-calendars:added=chap|toast=Calendar created. Organisers can put events on it now.' : 'rs:' + R + ':err:name';
    var b = buttons(ctx, edit ? 'Save changes' : 'Create calendar', edit ? 'Saving…' : 'Creating…', saveAct, !!st.saving);
    var del = edit ? '<div class="ad-del">' + U.btn('Delete calendar…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:' + R + ':overlay:' + (c[4] ? 'delete' : 'delete-none') }) + '</div>' : '';
    var overlay = '', close = 'rs:' + R + ':overlay:';
    if (st.overlay === 'lose' || st.overlay === 'lose-open') {
      var toAll = who === 'all';
      var lost = ['Diego Flores', 'Hannah Park', 'Marcus Webb', 'Priya Raman', 'Sam Ortiz', 'Tara Nguyen'];
      // st.again: the answer changed while the question was open
      if (st.again) lost.push('Zoe Martinez');
      var affected = toAll ? '' : '<div style="margin-top:16px">' + U.box({ body: lost.map(function (n, i) { return U.row({ title: esc(n), meta: i < 2 ? 'Signed up for Exec board meeting · Thu, Mar 18' : 'Active' }); }).join('') }) + '</div>';
      overlay = confirmIt(ctx, { title: 'Change who can see ' + c[1] + '?', green: true, go: 'Save changes', act: 'rsm:ch-calendars:toast=Saved.', cancel: close,
        top: st.again ? U.flash('danger', 'This changed while you had it open, so nothing was saved.', 'What’s below is the latest. Save again if it still looks right.') + '<div style="height:16px"></div>' : '',
        text: toAll ? 'Everyone in the chapter will see it and its events. People outside the chapter can then see its events on Google too, past ones included: each one’s title, time, place and description. That includes 3 events only some people can see in HQ.'
          : lost.length + ' members can’t see it anymore, and its events leave their calendar. 2 of them are signed up for upcoming events on it: they keep their spot and still see those events.' + (c[3] ? '' : ' It becomes private in Google, so its public link and its events’ public links stop working.'),
        extra: affected });
    }
    if (st.overlay === 'delete' || st.overlay === 'delete-pick') {
      var evs = [['Exec board meeting', 'Thu, Mar 18'], ['Exec board meeting', 'Thu, Mar 25'], ['Officer transition planning', 'Sat, Mar 27']];
      var picked = st.overlay === 'delete-pick', missed = st.err === 'move'; // missed: Delete calendar pressed with nothing chosen
      var sel = '<div class="field" style="margin-top:16px"><div class="f-label"><span>Move its events to</span></div>' + U.input({ value: picked ? 'Chapter meetings' : '', ph: 'Choose a calendar', select: true, state: missed ? 'error' : '' }) +
        (!missed ? '' : '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose where its events go.</span></div>') + '</div>' +
        '<p class="t-small muted" style="margin-top:8px">The same people can see each event in HQ, and people outside the chapter still can’t see any of them.</p>';
      overlay = confirmIt(ctx, { title: 'Delete ' + c[1] + '?', go: 'Delete calendar', act: picked ? 'rsm:ch-calendars:gone=exec|toast=Calendar deleted. Its events moved to Chapter meetings.' : missed ? 'rsm:' + R + ':err=|overlay=delete-pick' : 'rs:' + R + ':err:move', cancel: close,
        text: 'Its ' + c[4] + ' events move to another calendar. Nothing is deleted, and nobody is notified.',
        extra: '<div style="margin-top:16px">' + U.box({ body: evs.map(function (e) { return U.row({ title: esc(e[0]), meta: e[1] }); }).join('') }) + '</div>' + sel });
    }
    if (st.overlay === 'delete-none') overlay = confirmIt(ctx, { title: 'Delete ' + c[1] + '?', go: 'Delete calendar', act: 'rsm:ch-calendars:gone=' + c[0] + '|toast=Calendar deleted.', cancel: close, text: 'It has no events.' });
    var title = edit ? c[1] : 'New calendar';
    var eds = edit ? editBox(ctx, R, c[0], c[1], st) : '';
    overlay = overlay || (edit ? editOverlay(ctx, R, c[1], st) : '');
    if (edit && st.editor) {
      // An editor without Manage calendars: the calendar's settings as facts, and only Who can edit to change.
      var facts = U.box({ body: U.row({ title: 'Name', meta: esc(c[1]) }) + U.row({ title: 'Color', meta: '<span class="cl-dot">' + U.calDot(c[1], true) + '</span> ' + colorName(c[1]) }) + U.row({ title: 'Who can see it', meta: (c[3] ? lockIc : '') + esc(c[2]) }) }) +
        '<p class="t-small muted cl-always">People with Manage calendars change these.</p>';
      return frame(ctx, title, facts + '<div class="cl-gap"></div>' + editBox(ctx, R, c[0], c[1], st), { editor: true, back: 'Calendars', overlay: editOverlay(ctx, R, c[1], st), toast: removedToast(st) });
    }
    return frame(ctx, title, '<div class="form ad-form">' + form + '</div>' + (isD(ctx) ? '' : eds + del), { back: 'Calendars', flash: st.opening !== 'late' ? null : U.flash('attention', 'People outside the chapter can’t see ' + esc(c[1]) + ' yet.', (WHY_SHUT[st.why] || WHY_SHUT.events) + ' Everyone in the chapter sees it in HQ already. HQ tries again at least once a day.'), bar: b.bar, deskFoot: b.deskFoot + (isD(ctx) ? eds + del : ''), overlay: overlay, toast: removedToast(st) });
  };

  /* ================= A requirement's calendar (its page holds who can edit it) ================= */
  // st.req (the requirement's name) ; st.editor ; and editBox's states
  S['ch-reqcal'] = function (ctx, st) {
    st = st || {};
    var R = 'ch-reqcal', req = st.req || 'Service';
    var facts = U.box({ body: U.row({ title: 'Requirement', meta: esc(req), link: true, go: 'requirements' }) + U.row({ title: 'Color', meta: '<span class="cl-dot">' + U.calDot(req, true) + '</span> ' + colorName(req) }) + U.row({ title: 'Who can see it', meta: 'Everyone in the chapter' }) }) +
      '<p class="t-small muted cl-always">Its name and color are set on the requirement, in Manage requirements.</p>';
    return frame(ctx, req, facts + '<div class="cl-gap"></div>' + editBox(ctx, R, req, req, st), { editor: !!st.editor, back: 'Calendars', overlay: editOverlay(ctx, R, req, st), toast: removedToast(st) });
  };

  /* ================= Adding a subscribed calendar ================= */
  // st.step start|finding|found ; st.err bad|dup|cant|google|name ; st.who ; st.whoOpen ; st.color ; st.adding
  S['ch-subscribe'] = function (ctx, st) {
    st = st || {};
    var R = 'ch-subscribe', step = st.step || 'start', found = step === 'found';
    var typed = step === 'start' && !st.err ? '' : st.err === 'bad' ? 'https://www.gammaomicron.org/calendar' : st.err === 'dup' ? SUB.id : 'c_8b14d0f2a6e9@group.calendar.google.com';
    var fieldErr = { bad: 'That isn’t a Google calendar ID or link. An ID looks like name@group.calendar.google.com.', dup: 'Gamma Omicron is already in HQ.' }[st.err];
    var body;
    if (!found) {
      var share = U.box({ title: 'It has to be shared with HQ', body: '<p class="t-small cl-sharep">Ask its owner to make it public, or to share it with HQ’s calendar account with See all event details:</p>' + codeRow(ctx) });
      var flash = st.err === 'cant' ? U.flash('attention', 'HQ can’t see this calendar yet. Ask its owner to share it with ' + CALA + ', or to make it public, then try again.')
        : st.err === 'google' ? U.flash('danger', 'Couldn’t reach Google. Try again.') : '';
      body = '<div class="form ad-form">' + U.field({ label: 'Calendar ID or link', hint: 'The calendar’s owner finds its ID or public link in Google Calendar, in the calendar’s settings, under Integrate calendar. An iCal address or embed code works too.',
        inp: { value: typed, ph: 'name@group.calendar.google.com', state: fieldErr ? 'error' : step === 'start' && !st.err ? 'focus' : '', mono: !!typed }, err: fieldErr || null }) +
        (st.err === 'dup' ? '<p class="t-small" style="margin-top:4px"><a href="#" data-act="rsm:ch-subcal:cant=false|overlay=">Open it</a></p>' : '') +
        (flash ? flash : '') + share +
        '<div>' + U.btn(step === 'finding' ? 'Finding…' : 'Find calendar', { size: bsz(ctx), full: isP(ctx), loading: step === 'finding', loadingText: 'Finding…', act: 'rs:' + R + ':step:found' }) + '</div></div>';
      return frame(ctx, 'Add subscribed calendar', body, { back: 'Calendars', toast: st.toast });
    }
    var nameErr = st.err === 'name' ? 'Enter the calendar’s name.' : null;
    var foundBox = U.box({ body: U.row({ lead: U.av(null, isD(ctx) ? 24 : 32, { icon: 'calendar' }), title: esc(NEWSUB.google), meta: 'Shared with HQ · 21 events in the next 6 months', right: U.btn('Change', { v: 'invisible', size: 'sm', act: 'rsm:' + R + ':step=start|err=' }) }) });
    var form = foundBox +
      U.field({ label: 'Name in HQ', hint: 'Only changes the name in HQ. In Google it stays ' + esc(NEWSUB.google) + '.', inp: { value: nameErr ? '' : NEWSUB.name, state: nameErr ? 'error' : '' }, err: nameErr }) +
      colorField(ctx, R, NEWSUB.name, st.color || 'blue', 'Its events and its dot on the calendar use this color.') +
      whoField(ctx, R, { who: st.who, whoOpen: st.whoOpen, types: st.types, ex: st.ex });
    var b = buttons(ctx, 'Add calendar', 'Adding…', 'rsm:ch-calendars:added=sub|toast=Calendar added. Its events are on Events now.', !!st.adding);
    return frame(ctx, 'Add subscribed calendar', '<div class="form ad-form">' + form + '</div>', { back: 'Calendars', bar: b.bar, deskFoot: b.deskFoot, toast: st.toast });
  };

  /* ================= A subscribed calendar's page ================= */
  // st.cant (HQ can't read it) ; st.never (with st.cant: HQ never could) ; st.notread (added, not read yet) ; st.updating ;
  // st.err update (Update now failed) | still (Try again, and HQ still can't read it) ; st.overlay remove | remove-failed ; st.who ; st.color
  S['ch-subcal'] = function (ctx, st) {
    st = st || {};
    var R = 'ch-subcal', cant = !!st.cant, never = cant && !!st.never;
    // Update now waits a few seconds: read by then, "Updated."; still reading (as the first read after adding often is), the other toast.
    var upd = U.btn(st.updating ? 'Updating…' : 'Update now', { size: 'sm', icon: 'refresh-cw', loading: !!st.updating, loadingText: 'Updating…', act: st.notread ? 'toast:Update started. Check back in a minute.' : 'toast:Updated.' });
    var updated = cant ? '<span class="cl-bad">' + (never ? 'Never read' : 'Last read Mon, Mar 15') + '</span>' : st.notread ? 'Not read yet' : '10 minutes ago';
    var facts = U.box({ body:
      U.row({ title: 'In Google', meta: esc(SUB.google) }) +
      '<div class="row"><div class="row-main"><div class="row-title">Calendar ID</div><div class="row-meta mono cl-id">' + SUB.id + '</div></div>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy calendar ID', size: bsz(ctx), act: 'toast:Copied.' }) + '</div>' +
      U.row({ title: 'Shared', meta: 'Public' }) +
      U.row({ title: 'Updated', meta: updated, right: cant ? '' : upd }) });
    var flash = cant ? U.flash('attention', never ? 'HQ can’t read this calendar. Its owner may have stopped sharing it with HQ or made it private. Its events show on Events once HQ can read it.'
      : 'HQ can’t read this calendar anymore. Its owner may have stopped sharing it with HQ or made it private. Members still see the events HQ read on Mon, Mar 15.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm', act: 'rs:' + R + ':err:still' }) + '</div>' }) : null;
    var errToast = { update: 'Couldn’t update ' + SUB.name + '. Try again.', still: 'Still can’t read it. Ask its owner to share it with ' + CALA + '.' }[st.err];
    var form = facts +
      U.field({ label: 'Name in HQ', hint: 'Only changes the name in HQ. In Google it stays ' + esc(SUB.google) + '.', inp: { value: SUB.name } }) +
      colorField(ctx, R, SUB.name, st.color || 'gray', 'Its events and its dot on the calendar use this color.') +
      whoField(ctx, R, { who: st.who, whoOpen: st.whoOpen, types: st.types, ex: st.ex });
    var b = buttons(ctx, 'Save changes', 'Saving…', 'rsm:ch-calendars:toast=Saved.', false);
    var del = '<div class="ad-del">' + U.btn('Remove calendar…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:' + R + ':overlay:remove' }) + '</div>';
    // Removing failed: the dialog stays open with a danger flash at the top of its body, never a toast behind it.
    var overlay = st.overlay === 'remove' || st.overlay === 'remove-failed' ? confirmIt(ctx, { title: 'Remove ' + SUB.name + ' from HQ?', go: 'Remove calendar', act: 'rsm:ch-calendars:gone=sub|toast=Calendar removed.', cancel: 'rs:' + R + ':overlay:', text: 'Its events leave everyone’s calendar in HQ. Nothing changes in Google.',
      top: st.overlay === 'remove-failed' ? U.flash('danger', 'Couldn’t remove ' + SUB.name + '. Try again.') + '<div style="height:16px"></div>' : '' }) : '';
    var noEdit = '<p class="t-small muted cl-noedit">Its events come from Google, so nobody edits them in HQ.</p>';
    return frame(ctx, SUB.name, '<div class="form ad-form">' + form + '</div>' + (isD(ctx) ? '' : noEdit + del), { back: 'Calendars', flash: flash, bar: b.bar, deskFoot: b.deskFoot + (isD(ctx) ? noEdit + del : ''), overlay: overlay, toast: errToast ? U.toast(errToast, 'error') : st.toast });
  };

  window.CALS = { SUB: SUB };
})();
