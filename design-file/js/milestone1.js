/* The free-time heat map, the setup checklist and the app icon
   (DESIGN.md › Layout › Free time, Setup checklist; Components › Heat map, Checklist row, Logo mark and app icon).
   Every name, count, date and logo is placeholder data. */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };

  /* ================= Heat map ================= */
  var CONNECTED = 34;
  function freeCount(d, s) { // d: 0 Sun .. 6 Sat; s: half hours from 7:00 AM. Shaped like a student week (placeholder).
    var h = 7 + s / 2, p;
    if (d >= 1 && d <= 5) {
      p = h < 8 ? 0.06 : h < 9 ? 0.2 : h < 12 ? 0.12 : h < 13 ? 0.3 : h < 15 ? 0.14 : h < 17 ? 0.36 : h < 18.5 ? 0.55 : h < 21.5 ? 0.8 : 0.58;
      if (d === 5 && h >= 18) p -= 0.32;
      if ((d === 2 || d === 4) && h >= 9 && h < 12) p += 0.08;
    } else if (d === 6) p = h < 8 ? 0.18 : h < 9 ? 0.45 : h < 13 ? 0.82 : h < 17 ? 0.62 : h < 19 ? 0.5 : 0.28;
    else p = h < 9 ? 0.12 : h < 11 ? 0.36 : h < 17 ? 0.66 : h < 20 ? 0.84 : h < 22 ? 0.7 : 0.44;
    var noise = (((d * 31 + s * 17) % 7) - 3) * 0.022;
    return Math.max(0, Math.min(CONNECTED, Math.round((p + noise) * CONNECTED)));
  }
  // DESIGN.md › Heat map › Steps: nobody, under 25%, 25–49%, 50–74%, 75% or more of those connected.
  var step = function (c) { return c === 0 ? 0 : c / CONNECTED < 0.25 ? 1 : c / CONNECTED < 0.5 ? 2 : c / CONNECTED < 0.75 ? 3 : 4; };
  var DAYS = [['Sun', 'Sunday', 21], ['Mon', 'Monday', 22], ['Tue', 'Tuesday', 23], ['Wed', 'Wednesday', 24], ['Thu', 'Thursday', 25], ['Fri', 'Friday', 26], ['Sat', 'Saturday', 27]];
  var timeOf = function (s) { var h = 7 + Math.floor(s / 2), m = s % 2 ? '30' : '00'; return (h > 12 ? h - 12 : h) + ':' + m + ' ' + (h >= 12 ? 'PM' : 'AM'); };
  var hourLabel = function (s) { if (s % 2) return ''; var h = 7 + s / 2; return (h > 12 ? h - 12 : h) + ' ' + (h >= 12 ? 'PM' : 'AM'); };
  // o.wk: weeks after this one (Mar 14 – 20); the page opens on next week. HQ looks 8 weeks ahead, so the last is 7 weeks on.
  function weekTitle(w) { var a = 14 + 7 * w, b = a + 6, mo = function (n) { return n > 31 ? 'Apr ' + (n - 31) : 'Mar ' + n; }; return a > 31 || b <= 31 ? mo(a) + ' – ' + (b > 31 ? b - 31 : b) : mo(a) + ' – ' + mo(b); }
  function weekRow(o) {
    o = o || {};
    var w = o.wk, nav = w != null, first = nav ? w === 0 : o.thisWeek, last = nav ? w >= 7 : o.lastWeek;
    return '<div class="hm-wk' + (o.canvas ? ' on-canvas' : '') + '">' + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous week', size: 'md', disabled: first, act: nav ? 'rs:free-time:wk:' + (w - 1) : 'toast:Loaded.' }) +
      '<span class="hm-wk-t">' + esc(nav ? weekTitle(w) : o.title || 'Mar 21 – 27') + '</span>' + U.btn('This week', { size: 'sm', disabled: first, act: nav ? 'rs:free-time:wk:0' : 'rs:free-time:wk:0' }) +
      U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next week', size: 'md', disabled: last, act: nav ? 'rs:free-time:wk:' + (w + 1) : 'rs:free-time:wk:1' }) + '</div>';
  }
  function dayHeads(shift) {
    return '<div class="hm-corner"></div>' + DAYS.map(function (d) { return '<div class="hm-day" role="columnheader"><span>' + d[0] + '</span><b>' + (d[2] - (shift || 0)) + '</b></div>'; }).join('');
  }
  function grid(from, to, sel, wk) {
    var out = '<div class="hm-grid" role="table" aria-label="People free each half hour, ' + (wk != null ? weekTitle(wk).replace(' – ', ' to ') : 'Mar 21 to 27') + '">' + dayHeads(wk != null ? 7 * (1 - wk) : 0);
    for (var s = from; s <= to; s++) {
      out += '<div class="hm-t" role="rowheader">' + hourLabel(s) + '</div>';
      for (var d = 0; d < 7; d++) {
        var c = freeCount(d, s);
        out += '<div class="hm-c l' + step(c) + '" role="cell" aria-label="' + DAYS[d][1] + ', March ' + DAYS[d][2] + ', ' + timeOf(s) + ': ' + c + ' of ' + CONNECTED + ' free">' + c + '</div>';
      }
    }
    if (sel) out += '<span class="hm-sel" aria-hidden="true" style="grid-column:' + (sel[0] + 2) + ' / ' + (sel[0] + 3) + ';grid-row:' + (sel[1] - from + 2) + ' / ' + (sel[2] - from + 3) + '"></span>';
    return out + '</div>';
  }
  function legend() {
    return '<div class="hm-legend">Fewer free' + [0, 1, 2, 3, 4].map(function (i) { return '<i class="l' + i + '"></i>'; }).join('') + 'More free<span style="flex:1"></span>Pacific time</div>';
  }
  function mapBox(o) {
    o = o || {};
    return '<section class="box hm-box">' + (o.head || '') + weekRow({ canvas: !!o.head, wk: o.wk }) + '<div class="hm">' + grid(o.from || 0, o.to == null ? 31 : o.to, o.sel, o.wk) + '</div>' + (o.more || '') + legend() + '</section>';
  }
  var AUD = [['PNMs', 'Account type · 84 members', 'Includes ' + U.atNames(U.atInclude('pnm'), 3)]]; // 84 with the types built on PNMs
  function chosenList(list) { return '<div class="box" style="margin-top:8px">' + list.map(function (a) { return U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: a[0], meta: a[1], meta2: a[2] }); }).join('') + '</div>'; }
  var whoField = function (label) { return U.field({ label: label || 'Who', inp: { icon: 'search', ph: 'Search account types, groups and positions' } }); };
  var coverage = function () { return '<p class="hm-cover">' + I('info', 16) + '<span><b>34 of 84</b> have connected Google Calendar. You see how many are free, never who.</span></p>'; };
  var lead = '<div class="ph-sub">How many people are free at each time, from those who connected Google Calendar.</div>';
  // Phones: "Who" is one picker button summing up the choice; it opens the picker sheet (Components › Picker button).
  function whoButton(list) {
    var v = list.length ? list.map(function (a) { return a[0]; }).join(', ') + ' · ' + (/\d+/.exec(list[0][1]) || [0])[0] + ' people' : 'Choose who';
    return '<div class="field"><div class="f-label"><span>Who</span></div><button type="button" class="btn lg ft-pick hm-pick" aria-haspopup="dialog" aria-label="Who: ' + esc(v) + '" data-act="rs:free-time:overlay:who"><span class="v">' + esc(v) + '</span>' + I('chevron-down', 16) + '</button></div>';
  }

  // The Free time page. st.state: map | nobody | nocal | loading | error
  S.freeTime = function (ctx, st) {
    st = st || {};
    var s = st.state || 'map', d = isD(ctx);
    var head = '<div class="ph hm-ph"><div style="flex:1;min-width:0"><h1 class="t-page">Free time</h1>' + lead + '</div></div>';
    var list = s === 'nobody' ? [] : s === 'map' ? AUD : [['Service committee', 'Group · 6 members']];
    var who = isP(ctx) ? whoButton(list) : whoField() + (list.length ? chosenList(list) : '');
    var box;
    if (s === 'nobody') box = '<section class="box hm-box">' + weekRow({ title: 'Mar 14 – 20', thisWeek: true }) + U.emptyRow('Choose who to see when they’re free.') + '</section>';
    else if (s === 'nocal') box = '<section class="box hm-box">' + weekRow({ title: 'Mar 14 – 20', thisWeek: true }) + U.empty({ icon: 'calendar-x', title: 'No calendars connected', text: 'None of these 6 members have connected Google Calendar. The map shows as soon as one does.' }) + '</section>';
    else if (s === 'loading') box = '<section class="box hm-box">' + weekRow({ title: 'Mar 14 – 20', thisWeek: true }) + '<div class="hm"><div class="hm-grid">' + dayHeads(7) + [0, 1, 2, 3, 4, 5].map(function () { return '<div></div>' + '<span class="skel hm-sk"></span>'.repeat(7); }).join('') + '</div></div></section>';
    else if (s === 'error') box = U.flash('danger', 'Couldn’t load free time.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' });
    else box = mapBox({ wk: st.wk == null || st.wk === '' ? 1 : +st.wk });
    var cov = s === 'map' ? coverage() : s === 'loading' ? '<p class="hm-cover"><span class="skel" style="width:240px;display:inline-block"></span></p>' : '';
    var note = s === 'map' ? '<p class="t-small muted" style="margin-top:8px">Shows 7:00 AM to 11:00 PM. The app looks 8 weeks ahead.</p><div style="margin-top:16px">' + U.btn('New event', { icon: 'plus', size: d ? 'md' : 'lg', full: isP(ctx), act: 'ev:new' }) + '</div>' : '';
    // Phones: the coverage line moves under the map, so the map starts in the first view.
    // The picker sheet the phone's Who button opens (Components › Picker): the search at the top, what's chosen under it, Done.
    var whoSheet = st.overlay === 'who' ? SCR.sheet(ctx, { title: null, cls: 'tall', body: U.input({ icon: 'search', ph: 'Search account types, groups and positions', state: 'focus' }) + (list.length ? chosenList(list) : ''), foot: '<span class="muted" style="align-self:center">' + list.length + ' chosen</span><span style="flex:1"></span>' + U.btn('Done', { v: 'primary', size: 'lg', act: 'close-overlay' }) }) : '';
    if (isP(ctx)) return { nav: 'free-time', body: head + who + '<div style="margin-top:16px">' + box + '</div>' + (cov ? cov.replace('class="hm-cover"', 'class="hm-cover under"') : '') + note, overlay: whoSheet };
    if (!d) return { nav: 'free-time', body: head + '<div style="max-width:480px">' + who + '</div>' + cov + '<div style="margin-top:16px">' + box + '</div>' + note };
    var side = U.box({ title: 'About these counts', body: U.fact('users', '<b>34 of 84</b> have connected Google Calendar', 'Counts come only from them.') + U.fact('lock', 'How many are free, never who', 'Names and event details never show here.') + U.fact('calendar', 'Busy times only', 'From the calendars each member chose to show, for the next 8 weeks.') });
    // Desktop: the title in the main column, so the right column's top is level with it.
    return { nav: 'free-time', body: head + '<div class="detail"><div>' + '<div style="max-width:480px">' + who + '</div><div style="margin-top:16px">' + box + '</div>' + note + '</div><div>' + (s === 'map' ? side : '') + '</div></div>' };
  };

  // The create-event form's map is its "Find a time" tab now (Kingsley, 2026-12-08), drawn by events.js (S.eventHeat): the
  // event is Thu, Mar 25, 7:00–9:00 PM.
  var formHeat = S.eventHeat;
  S.eventHeat = function (ctx, st) { var o = { title: 'Food bank shift', ds: 25, de: 25, s: 19, e: 21 }; for (var k in st || {}) o[k] = st[k]; return formHeat(ctx, o); };

  /* ================= Setup checklist ================= */
  var STEPS = [
    ['Chapter details', 'The app’s name, your time zone, color and logo, in Settings.', 'APO App · Pacific time', 'Open Settings'],
    ['Terms', 'Add the current term with its start and end dates.', 'Spring 2027 · current', 'Add a term'],
    ['Account types', 'The kinds of member you have, such as Potential New Member, Active and Alumni.', 'Potential New Member, Active, Alumni', 'Add account types'],
    ['Groups and positions', 'Your executive board, committees and the positions in each.', '6 groups · 24 positions', 'Add groups'],
    ['Executive board and Treasurer', 'Choose which group is your executive board, and which position is the Treasurer.', 'Executive board · Treasurer', 'Choose them', 3],
    ['Roles', 'Look over the starting roles, such as Event organiser, and add your own.', '3 roles', 'Review roles', null, true],
    ['Invite members', 'Invite people one at a time, or import a spreadsheet.', '68 invited', 'Invite members', null, true]
  ];
  // Where each step's row and button go (the steps table's Opens column).
  var STEP_GO = ['ch-general', 'ch-terms', 'ch-types', 'groups', 'setup-exec', 'permissions', 'members'];
  // noCurrent: there's a term, but none is marked current, so the Terms step stays open and says what's left.
  function steps(ctx, done, noCurrent) {
    var next = -1;
    STEPS.forEach(function (s, i) { if (next < 0 && !s[5] && done.indexOf(i) < 0) next = i; });
    var all = done.length === STEPS.length;
    return U.box({ title: 'Steps', aside: all ? 'All done' : '', body: STEPS.map(function (s, i) {
      var isDone = done.indexOf(i) >= 0, waiting = !isDone && s[4] != null && done.indexOf(s[4]) < 0, isNext = i === next && !waiting;
      var inner = I(isDone ? 'circle-check' : 'circle', 20, isDone ? 'su-done' : 'su-todo') + '<div class="row-main"><div class="row-title su-t">' + esc(s[0]) + (s[5] ? U.lbl('', 'Optional') : '') + '</div><div class="row-meta">' + esc(isDone ? s[2] : i === 1 && noCurrent ? 'Open Spring 2027 and make it current.' : s[1]) + '</div>' +
        (waiting ? '<div class="row-meta su-wait">' + I('lock', 16) + 'Add groups and positions first.</div>' : '') + (isNext ? '<div style="margin-top:12px">' + U.btn(i === 1 && noCurrent ? 'Open Spring 2027' : s[3], { v: 'primary', size: isD(ctx) ? 'md' : 'lg', go: i === 1 && noCurrent ? 'ch-term' : STEP_GO[i] }) + '</div>' : '') + '</div>';
      return (isNext || waiting) ? '<div class="row su-row">' + inner + '</div>' : '<a class="row row-link su-row" href="#" data-go="' + STEP_GO[i] + '">' + inner + I('chevron-right', 16, 'chev') + '</a>';
    }).join('') });
  }
  var GRANTS = [['Executive board', 'Group', 'Delete an account, set requirements, create tasks, edit all calendars, manage shared files, download CSVs'], ['Treasurer', 'Position', 'Manage dues and fees (setting dues and fees, recording payments, changing one member’s dues), manage the ledger, manage the store']];
  var grantRows = function () { return GRANTS.map(function (g) { return '<div class="row"><div class="row-main"><div class="row-title">' + esc(g[0]) + ' <span class="t-small muted" style="font-weight:400">' + esc(g[1]) + '</span></div><div class="row-meta">' + esc(g[2]) + '</div></div></div>'; }).join(''); };
  function progress(n) { return '<p class="t-small muted su-prog"><b>' + n + ' of 5</b> required steps done</p><div class="pbar meter" role="progressbar" aria-label="' + n + ' of 5 required steps done"><i style="width:' + n * 20 + '%"></i></div>'; }

  // st.state: progress (3 of 5) | four (4 of 5, "Choose them" next) | ready | done | loading. st.overlay: confirm
  S.setup = function (ctx, st) {
    st = st || {};
    var s = st.state || 'progress', d = isD(ctx), four = s === 'four';
    var noTerm = s === 'noterm'; // the chapter's name and account types are done; a term is there, but it isn't current
    if (four || noTerm) s = 'progress';
    var done = four ? [0, 1, 2, 3] : noTerm ? [0, 2] : s === 'progress' ? [0, 1, 2] : s === 'ready' ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5, 6], n = four ? 4 : noTerm ? 2 : s === 'progress' ? 3 : 5;
    var head = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Set up APO App</h1><div class="ph-sub">Get APO App ready before you invite members. You can come back to any step.</div></div></div>';
    if (s === 'loading') return { nav: 'setup', body: head + '<span class="skel" style="width:60%;margin-bottom:24px"></span>' + U.box({ title: 'Steps', body: U.skelRows(7) }) };
        var finishBtn = U.btn('Finish setup', { v: s === 'ready' ? 'primary' : 'default', size: d ? 'md' : 'lg', full: true, disabled: s === 'progress', act: s === 'ready' ? 'rs:setup:overlay:confirm' : null });
    var finishLine = four ? 'Finish the 1 required step left first.' : noTerm ? 'Finish the 3 required steps left first.' : s === 'progress' ? 'Finish the 2 required steps left first.' : '';
    var main, side = '', bar = null;
    // st.early: setup finished before the current term starts, so nothing it gives works yet.
    var early = st.early ? '<p class="t-small muted" style="margin-top:8px">These start on Jan 26, the first day of Spring 2027. Until then, only admins can do them.</p>' : '';
    if (s === 'done') {
      main = U.flash('success', '<b>Setup is finished.</b>', 'Kingsley Ramos finished it on Thu, Dec 10. Starting permissions were given then.' + (st.early ? ' They start on Jan 26, the first day of Spring 2027. Until then, only admins can do them.' : '')) + (st.gaps ? '<div style="margin-top:16px">' + U.flash('attention', '<div>Nobody is on the executive board in Fall 2027 yet.</div><div>The Treasurer can’t manage dues and fees, manage the ledger or manage the store in Fall 2027.</div>', 'Assign someone in <a href="#" data-act="rsm:groups-assign:term=next">Groups and positions</a>. Give them roles in <a href="#" data-go="permissions">Permissions, under Grants</a>.') + '</div>' : '') + (st.noRoles ? '<div style="margin-top:16px">' + U.flash('attention', 'The executive board and the Treasurer have no roles for Fall 2027, so they can’t do what officers do in it.', 'Give them roles in <a href="#" data-go="permissions">Permissions, under Grants</a>.') + '</div>' : '') + '<div style="margin-top:16px">' + steps(ctx, done) + '</div>' +
        '<p class="t-small muted" style="margin-top:8px">Changing a step later doesn’t change anyone’s permissions, but the Treasurer and President decide who sees every budget. Change permissions in <a href="#" style="text-decoration:underline" data-go="permissions">Permissions</a>.</p>';
    } else {
      main = progress(n) + '<div style="margin-top:16px">' + steps(ctx, done, noTerm) + '</div>';
      if (d) side = U.box({ title: 'Finishing gives', body: grantRows() }) + early + '<div style="margin-top:16px">' + finishBtn + '</div>' + (finishLine ? '<p class="t-small muted" style="margin-top:8px">' + finishLine + ' You can change these permissions later in Permissions.</p>' : '');
      else {
        // Phones and tablets: Finish setup lives in the sticky action bar, disabled with the steps left beside it until they're done.
        var left = four ? '1 required step left' : noTerm ? '3 required steps left' : s === 'progress' ? '2 required steps left' : '';
        bar = (left ? '<span class="note">' + left + '</span>' : '') + U.btn('Finish setup', { v: s === 'ready' ? 'primary' : 'default', size: 'bar', cls: 'grow', disabled: s === 'progress', act: s === 'ready' ? 'rs:setup:overlay:confirm' : null });
        if (ctx.size === 'tablet') side = U.box({ title: 'Finishing gives', body: grantRows() }) + early;
        else main += '<h2 class="t-section" style="margin-top:24px">Finish setup</h2><p class="t-small muted" style="margin:4px 0 0">Finishing gives your executive board and Treasurer their starting permissions.' + (s === 'ready' ? ' Roles and invitations can wait until after.' : '') + '</p>' + early;
      }
    }
    var overlay = st.overlay === 'confirm' ? SCR.modal(ctx, { title: 'Finish setup?', stack: !d, body: '<p>HQ gives these starting permissions. You can change any of them later in Permissions.</p><div class="box" style="margin-top:12px">' + grantRows() + '</div>' + early,
      foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Finish setup', { v: 'primary', act: 'toast:Setup finished.' }) : U.btn('Finish setup', { v: 'primary', size: 'lg', act: 'toast:Setup finished.' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }) }) : '';
    return { nav: 'setup', body: side ? head + '<div class="detail"><div>' + main + '</div><div class="side">' + side + '</div></div>' : head + main, actionBar: bar, overlay: overlay, toast: st.toast };
  };

  // The page "Choose them" opens: three selects, the President optional (DESIGN.md › Setup checklist, the steps table). Pass st.inSetup for the setup-time Admin menu.
  // st.none: no group has a position yet, so the flash stands in for the form (the page opened by its address)
  S.setupExec = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    if (st.none) return { nav: 'setup', back: 'Set up APO App', width: 'form', body: '<h1 class="t-page set-h1">Executive board and Treasurer</h1>' +
      U.flash('attention', 'Add groups and positions first.', null, { extra: '<a href="#" data-go="groups">Groups and positions</a>' }) };
    var form = '<div class="form">' + U.field({ label: 'Executive board', hint: 'Members holding a position in this group are officers.', inp: { value: 'Executive Board', select: true } }) +
      U.field({ label: 'Treasurer', hint: 'Whoever holds it this term is who members pay, and sees every budget.', inp: { value: 'Treasurer', select: true } }) +
      U.field({ label: 'President', opt: true, hint: 'Whoever holds it this term sees every budget and can change who sees each one.', inp: { value: 'Not chosen', select: true } }) + '</div>';
    var green = function (sz, cls) { return U.btn('Save', { v: 'primary', size: sz, cls: cls, act: 'rsm:setup:toast=Saved.' }); };
    var cancel = function (sz) { return U.btn('Cancel', { v: 'invisible', size: sz, go: 'setup' }); };
    return { nav: 'setup', back: 'Set up APO App', width: 'form', body: '<h1 class="t-page set-h1">Executive board and Treasurer</h1>' + form + (d ? '<div class="btn-row" style="margin-top:24px">' + green('md') + cancel('md') + '</div>' : ''),
      actionBar: d ? null : green('bar', 'grow') + cancel('bar'), toast: st.toast };
  };

  // An admin's home page until setup is finished: the setup box comes first.
  // The box: how many of the 5 required steps are done (test data: TD 'setup.done'; 3 to start) and the next one.
  S.setupBox = function () {
    var done = window.TD ? TD.get('setup.done', 3) : 3, req = STEPS.filter(function (s) { return !s[5]; }), next = req[Math.min(done, req.length - 1)];
    var go = { 'Chapter details': 'ch-general', Terms: 'ch-terms', 'Account types': 'ch-types', 'Groups and positions': 'groups', 'Executive board and Treasurer': 'setup' }[next[0]] || 'setup';
    return U.box({ title: 'Set up APO App', aside: done + ' of ' + req.length + ' done', body: '<div class="row" style="display:block"><div class="pbar meter" style="margin:4px 0 0"><i style="width:' + Math.round(done / req.length * 100) + '%"></i></div></div>' +
      U.fact('circle', '<span class="row-title">Next: ' + esc(next[0]) + '</span>', esc(next[1]), { link: true, act: 'go:' + go }) + '<a class="row row-link" href="#" style="color:var(--link)" data-go="setup">See all steps</a>' });
  };
  // Getting a term ready (DESIGN.md › Setup checklist › Getting a term ready): the same place, once setup is finished.
  // st.ready: officers | review | next | now | first | deleted (nothing to carry over)
  S.readyHome = function (ctx, st) {
    var k = (st && st.ready) || 'officers', assign = 'rsm:groups-assign:term=' + (k === 'now' ? '' : 'next');
    var rows = { officers: [['Nobody is on the executive board yet', 'Assign someone in Groups and positions', assign], ['The Treasurer can’t manage dues and fees, manage the ledger or manage the store', 'Give them roles in Permissions, under Grants', 'go:permissions']],
      review: [['Nobody has reviewed what carries over', 'It starts by itself, with last term’s officers', 'go:ch-start']],
      first: [['Nothing carries over to this term', 'No term before it has anything set up, so set this one up', 'rsm:ch-start:before=hand|none=first'], ['Nobody is on the executive board or holds Treasurer yet', 'Assign someone in Groups and positions', assign]],
      deleted: [['Nothing carries over to this term', 'The term before it was deleted, so set this one up', 'rsm:ch-start:before=hand|none=deleted'], ['Nobody is on the executive board or holds Treasurer yet', 'Assign someone in Groups and positions', assign]],
      next: [['There’s no term after Spring 2027', 'Only admins have their permissions until the next one starts', 'rs:ch-term:mode:new']],
      now: [['Apart from admins, nobody on the executive board can manage shared files', 'Give them roles in Permissions, under Grants', 'go:permissions'], ['3 positions not assigned', 'Mentorship Lead, Sponsorship Lead and Publicity', assign]] }[k];
    var box = U.box({ title: k === 'next' ? 'Add the next term' : k === 'now' ? 'Get Spring 2027 ready' : 'Get Fall 2027 ready', aside: k === 'next' ? 'Spring 2027 ends May 14' : k === 'now' ? 'Started Jan 26' : 'Starts Aug 24',
      body: rows.map(function (r) { return U.row({ lead: '<span class="su-need">' + I('circle-alert', 16) + '</span>', title: esc(r[0]), meta: esc(r[1]), link: true, act: r[2] }); }).join('') });
    var r = S.home(ctx, {});
    r.body = r.body.replace(/(<div class="home-term">[\s\S]*?<\/div>)/, '$1<div class="su-home">' + box + '</div>');
    return r;
  };
  S['ready-home'] = S.readyHome;
  S.setupHome = function (ctx) {
    if (D.inSetup) return S.home(ctx, {}); // home already shows the box while setup isn't finished (test data: New chapter)
    var box = S.setupBox(ctx);
    // The member home (header line with Customize, then the blocks), with the setup box first: across both columns on tablet and desktop.
    var r = S.home(ctx, {});
    r.body = r.body.replace(/(<div class="home-term">[\s\S]*?<\/div>)/, '$1<div class="su-home">' + box + '</div>');
    return r;
  };

  /* ================= App icon ================= */
  // The letter mark: the app name's first letter, its height 50% of the icon (56% at 48px and under).
  var LETTER = function () { var n = window.DATA && DATA.chapter && DATA.chapter.app || 'App'; return U.esc((n.trim()[0] || 'A').toUpperCase()); };
  var FONT = '-apple-system, BlinkMacSystemFont, &quot;Segoe UI&quot;, &quot;Noto Sans&quot;, Helvetica, Arial, sans-serif';
  function icon(size, o) {
    o = o || {};
    var k = o.k || 1, bg = o.bg === undefined ? '#003087' : o.bg;
    return '<svg viewBox="0 0 512 512" width="' + size + '" height="' + size + '" aria-hidden="true">' + (bg ? '<rect width="512" height="512" rx="' + (o.r || 0) * 512 + '" fill="' + bg + '"/>' : '') +
      '<text x="256" y="256" text-anchor="middle" dominant-baseline="central" fill="#FFFFFF" font-family="' + FONT + '" font-weight="600" font-size="' + Math.round(k > 1 ? 410 : 365) + '">' + LETTER() + '</text></svg>';
  }
  var fav = function (size) { return '<svg viewBox="0 0 16 16" width="' + size + '" height="' + size + '" shape-rendering="crispEdges" aria-hidden="true"><rect width="16" height="16" rx="3" fill="#003087" shape-rendering="geometricPrecision"/><text x="8" y="8.5" text-anchor="middle" dominant-baseline="central" fill="#FFFFFF" font-family="' + FONT + '" font-weight="700" font-size="15" shape-rendering="geometricPrecision">' + LETTER() + '</text></svg>'; };
  function logo(size, o) { // placeholder uploaded logo: a ring and a building, not any chapter's real logo
    o = o || {};
    var c = o.color || '#FFFFFF', k = o.k || 0.7;
    return '<svg viewBox="0 0 512 512" width="' + size + '" height="' + size + '" aria-hidden="true">' + (o.bg === null ? '' : '<rect width="512" height="512" rx="' + (o.r || 0) * 512 + '" fill="' + (o.bg || '#003087') + '"/>') +
      '<g transform="translate(256 256) scale(' + k + ') translate(-256 -256)" fill="none" stroke="' + c + '"><circle cx="256" cy="256" r="232" stroke-width="28"/><circle cx="256" cy="256" r="196" stroke-width="6"/>' +
      '<g transform="translate(136 128) scale(10)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/></g></g></svg>';
  }
  var cell = function (art, label) { return '<figure class="ai-cell">' + art + '<figcaption class="t-small muted">' + label + '</figcaption></figure>'; };
  function iconsDoc() {
    var k = 1.36, mk = function (s) { return icon(s, { k: k, r: 6 / 28 }); };
    return '<div class="doc"><h1 class="doc-h1">App icon</h1><p class="doc-lead">The installed app’s icons, favicon and opening screen, made from chapter settings (DESIGN.md › Components › Logo mark and app icon). Without an uploaded logo, the letter mark: the app name’s first letter on the chapter color. APO blue <code>#003087</code>, the app name and the ring-and-building logo are placeholders.</p>' +
      '<h2 class="doc-h2">The default: the letter mark on the chapter color</h2><div class="ai-row">' +
      cell('<span class="ai-safe">' + icon(192) + '</span>', 'Maskable 512 (shown at 192). The dashed circle is the safe zone.') + cell('<span class="ai-check">' + icon(192, { r: 0.2 }) + '</span>', '“Any” 512: corners 20%, transparent outside') +
      cell('<span class="ai-mono">' + icon(192, { bg: null }) + '</span>', 'Monochrome: white on transparent') + '</div>' +
      '<h2 class="doc-h2">Every size, at its real size</h2><div class="ai-row ai-sizes">' + cell(icon(180), '180 Apple touch') + cell(mk(48), '48 sign-in') + cell(mk(32), '32 sidebar, favicon') + cell(mk(28), '28 app bar') + cell(fav(16), '16 favicon (the letter at 11px, 700)') + '</div>' +
      '<h2 class="doc-h2">On a home screen and a browser tab</h2><div class="ai-row">' +
      '<div class="ai-home l">' + [0, 1, 2, 3, 4].map(function () { return '<i></i>'; }).join('') + '<span>' + icon(56) + '<b>APO App</b></span>' + [0, 1].map(function () { return '<i></i>'; }).join('') + '</div>' +
      '<div class="ai-home d">' + [0, 1, 2, 3, 4].map(function () { return '<i></i>'; }).join('') + '<span>' + icon(56) + '<b>APO App</b></span>' + [0, 1].map(function () { return '<i></i>'; }).join('') + '</div>' +
      '<div class="ai-tabs"><div class="ai-tab l">' + fav(16) + 'Family tree · APO App</div><div class="ai-tab d">' + fav(16) + 'Family tree · APO App</div></div>' +
      '<div class="ai-splash">' + icon(96, { r: 0.2 }) + '<b>APO App</b><small>Opening screen (Android)</small></div></div>' +
      '<h2 class="doc-h2">With an uploaded logo (placeholder logo)</h2><p class="doc-p">The logo sits on the chapter color, never stretched or recolored: 70% of the square for “any” and Apple, 56% for maskable, 86% at 48px and under. The monochrome icon is the logo’s shape in white; a logo with no transparent background falls back to the letter.</p><div class="ai-row">' +
      cell('<span class="ai-safe dk">' + logo(192, { k: 0.56 }) + '</span>', 'Maskable') + cell('<span class="ai-check">' + logo(192, { r: 0.2 }) + '</span>', '“Any”') + cell('<span class="ai-mono">' + logo(192, { bg: null, k: 0.56, color: '#FFFFFF' }) + '</span>', 'Monochrome') +
      cell(logo(48, { k: 0.86, r: 6 / 28 }), '48') + cell(logo(28, { k: 0.86, r: 6 / 28 }), '28') + '</div></div>';
  }
  window.M1 = { logo: logo, iconsDoc: iconsDoc, monogram: function (px) { return icon(px, { k: 1.36, bg: null }); } };

  var NAMES = { 'free-time': 'freeTime', 'event-heat': 'eventHeat', setup: 'setup', 'setup-home': 'setupHome', 'setup-exec': 'setupExec' };
  for (var n in NAMES) S[n] = S[NAMES[n]];
})();
