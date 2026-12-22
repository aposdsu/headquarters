/* Check-in, forms for tasks, the chapter store and reports (DESIGN.md › Layout).
   Every name, number, date, price and photo is placeholder data. In the demo, buttons marked rs:<route>:<key>:<value>
   change that screen's state (demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var EVENT = 'Beach cleanup at Mission Bay', ONLINE = 'Chapter meeting (online)';
  function head(ctx, title, sub, action) {
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
  }
  // The page header's primary action: a large green button on tablet and desktop, an icon button (or nothing) on phones.
  var isP = function (ctx) { return ctx.size === 'phone'; };
  function headAction(ctx, text, icon, go) { return ctx.size !== 'phone' ? U.btn(text, { v: 'primary', size: 'lg', icon: icon || 'plus', go: go }) : U.btn('', { v: 'icon', icon: icon || 'plus', aria: text, size: 'lg', go: go }); }
  function bar2(ctx, green, other) { return { actionBar: isD(ctx) ? null : green('bar', 'grow') + (other ? other('bar') : ''), foot: isD(ctx) ? '<div class="btn-row" style="margin-top:24px">' + green('md') + (other ? other('md') : '') + '</div>' : '' }; }
  function people(n) { return D.members.filter(function (x) { return x.type === 'Active'; }).slice(0, n); }
  function bigQR(px) { return U.qr().replace('class="qr"', 'class="qr ci-qr" style="width:' + px + 'px;height:' + px + 'px"'); }
  function photo(label, cls) { return '<div class="rs-photo' + (cls ? ' ' + cls : '') + '" role="img" aria-label="' + esc(label) + ' (placeholder photo)">' + I('image', 24) + '<span class="t-small">Placeholder photo</span></div>'; }

  /* ================= Check-in ================= */
  // The organiser's screen. st.mode: live | online | closed | full ; st.overlay: manual (check someone in by hand)
  S.checkinScreen = function (ctx, st) {
    st = st || {};
    // The typed code shows only when the event offers it (Kingsley, 2026-12-17: the organiser chooses on the event form). st.typed
    // false: an online event without it; st.typed true: an in-person event that offers it.
    var mode = st.mode || 'live', online = mode === 'online', typed = st.typed != null ? st.typed === true || st.typed === 'true' : online, qs = ctx.size === 'phone' ? 288 : 320;
    // Full screen: the code as large as the screen allows, min(100vw - 64px, 100vh - 160px), 120px less with the typed code, and never under 240px (the frame's own width and height here).
    if (mode === 'full') { var W = { phone: 390, tablet: 768, desktop: 1280 }[ctx.size], Hh = SCR.VH[ctx.size]; qs = Math.max(240, Math.min(W - 64, Hh - 160 - (typed ? 120 : 0))); }
    var code = '<section class="box ci-code">' + bigQR(qs) + '<div class="ci-timer" style="width:' + qs + 'px" role="progressbar" aria-label="Time until the code changes" aria-valuenow="12" aria-valuemin="0" aria-valuemax="20"><i style="width:60%"></i></div><div class="t-small muted tnum">New code in 12s</div>' +
      (typed ? '<div class="ci-typed t-mono" aria-label="Code K 7 Q 2 X M">K7Q2XM</div><p class="t-small muted ci-help">Share this screen in the call, or read the code out. Members type it at app.aposdsu.org/check-in.</p>' : '') + '</section>';
    if (mode === 'full') return { bare: true, body: '<div class="ci-full">' + U.btn('Close', { size: 'md', cls: 'ci-close', act: 'rs:checkin-screen:mode:live' }) + code + '</div>' };
    var times = ['1:58 PM', '1:55 PM', '1:51 PM', '1:47 PM', '1:44 PM', '1:40 PM'];
    var rows = people(6).map(function (m, i) {
      if (i === 1 && !online) return U.row({ lead: U.av(m, 32), title: esc(U.name(m)), meta: 'Sent a photo · reviewed when the event closes', right: '<span class="t-small muted tnum">' + times[i] + '</span>' });
      if (i === 0 && mode === 'closed') return U.row({ lead: U.av(m, 32), title: esc(U.name(m)), meta: 'By hand', right: '<span class="t-small muted tnum">3:41 PM</span>' });
      return U.row({ lead: U.av(m, 32), title: esc(U.name(m)), right: '<span class="t-small muted tnum">' + times[i] + '</span>' });
    }).join('');
    var byHand = U.btn('Check someone in', { icon: 'user-plus', size: bsz(ctx), act: 'rs:checkin-screen:overlay:manual' });
    var codeBox = mode === 'closed' ? U.box({ body: U.empty({ icon: 'qr-code', title: 'Check-in has closed', text: 'It closed at 3:30 PM. You can still check people in by hand.', btn: '<div style="margin-top:16px">' + byHand + '</div>' }) }) : code;
    var noCall = online && !typed && mode !== 'closed' ? U.flash('attention', 'Nobody can scan this over a call. Turn on the typed code in Edit event, or check people in by hand.', null, { extra: '<div style="margin-top:8px">' + U.btn('Edit event', { size: 'sm', act: 'ev:edit' }) + '</div>' }) + '<div style="height:16px"></div>' : '';
    var codeCol = noCall + codeBox + (mode === 'closed' ? '' : '<div class="btn-row" style="margin-top:12px">' + U.btn('Full screen', { icon: 'maximize', size: bsz(ctx), act: 'rs:checkin-screen:mode:full' }) + byHand + '</div>');
    var listBox = U.box({ title: 'Checked in', counter: 6, aside: '14 of 20 signed up', body: rows });
    // Desktop: two columns under the header, the code box at its own width and the checked-in list filling the rest.
    var body = head(ctx, online ? ONLINE : EVENT, (mode === 'closed' ? 'Check-in closed at 3:30 PM' : 'Check-in closes at 3:30 PM')) +
      (isD(ctx) ? '<div class="ci-cols"><div>' + codeCol + '</div>' + listBox + '</div>' : codeCol + '<div style="margin-top:24px">' + listBox + '</div>');
    var overlay = '';
    if (st.overlay === 'manual') {
      var waiting = D.members.filter(function (x) { return x.type === 'Active' || x.type === 'Potential New Member'; }).slice(6, 14);
      var list = '<div class="f-label" style="margin-top:16px">Signed up, not checked in (' + waiting.length + ')</div>' + waiting.map(function (m, i) { return U.check(i < 2, U.name(m)); }).join('');
      var dlgBody = U.field({ label: 'Find a member', inp: { value: '', ph: 'Name', icon: 'search' } }) + list;
      overlay = SCR.modal(ctx, { title: 'Check someone in', body: dlgBody, foot: isD(ctx) ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Check in 2', { v: 'primary', act: 'toast:Checked in 2 people.' }) : U.btn('Check in 2', { v: 'primary', size: 'lg', act: 'toast:Checked in 2 people.' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
    }
    return { nav: 'events', back: 'Event', width: isD(ctx) ? '' : 'form', body: body, overlay: overlay, toast: st.toast };
  };

  // The member's sheet from the event page's Check in. st.online
  // st.online (its only location is a call link) ; st.typed (the event offers the typed code: at an online event unless false)
  function ciSheet(ctx, st) {
    var typed = st.typed != null ? st.typed === true || st.typed === 'true' : !!st.online, field = U.field({ label: 'Code', inp: { mono: true, ph: '6 letters and numbers', state: st.online ? 'focus' : '' } });
    var checkBtn = function (full) { return U.btn('Check in', { v: 'primary', size: isD(ctx) && !full ? 'md' : 'lg', full: full, act: 'toast:Checked in.' }); };
    var close = function (v) { return U.btn(v, { size: isD(ctx) ? 'md' : 'lg', act: 'close-overlay' }); };
    var body, foot = null;
    if (st.online && !typed) {
      body = '<p>The organiser checks people in by hand at this event.</p>'; foot = close('Close');
    } else if (st.online) {
      body = '<p>Type the code from the organiser’s screen.</p><div style="margin-top:16px">' + field + '</div>';
      foot = isD(ctx) ? close('Cancel') + checkBtn() : checkBtn() + close('Cancel');
    } else {
      body = '<p>Scan the code on the organiser’s phone with your ' + (isD(ctx) ? 'phone’s ' : '') + 'camera.</p>' +
        (typed ? '<div class="set-div"></div><p class="t-item ci-typedh">Can’t scan it, or on the call?</p><p class="t-small muted" style="margin-bottom:8px">Type the code from the organiser’s screen.</p>' + field + '<div style="margin-top:12px">' + checkBtn(true) + '</div>' : '') +
        '<div class="set-div"></div><p class="t-item ci-typedh">' + (typed ? 'No code to scan or type?' : 'Can’t scan it?') + '</p>' + U.btn('Send a photo instead', { icon: 'camera', full: true, size: 'lg', go: 'checkin-photo' });
    }
    return SCR.modal(ctx, { title: 'Check in', body: body, foot: foot, stack: true });
  }
  window.CHECKIN = { sheet: ciSheet };

  // The check-in page (the link in the code), in the sign-in layout.
  // st.state: ask | checking | ok | already | walkin | far | noloc | old | notsigned | closed | code | codebad | photo | photochosen | photosent
  // The typed-code page (/check-in, no event until the code is typed): typed | typedchecking | typedshort | typedbad | typednone | typedok
  function result(icon, tone, title, line, action) {
    return '<div class="ci-res">' + '<span class="ci-ic ' + tone + '">' + I(icon, 48) + '</span><h1>' + esc(title) + '</h1><p class="ci-line">' + line + '</p>' + (action ? '<div class="ci-act">' + action + '</div>' : '') + '</div>';
  }
  S.checkinPage = function (ctx, st) {
    st = st || {};
    var s = st.state || 'ask', back = U.btn('Back to the event', { full: true, size: 'lg', go: 'event:e1' }), photoBtn = U.btn('Send a photo instead', { v: 'primary', full: true, size: 'lg', go: 'checkin-photo' });
    var inner;
    switch (s) {
      case 'ask': case 'checking':
        inner = U.mark(48) + '<h1>Check in to ' + EVENT + '</h1><p class="ci-line">HQ checks that you’re at the event. It uses your location once and doesn’t keep it.</p><div class="ci-act">' + U.btn('Share my location', { v: 'primary', full: true, size: 'lg', act: 'rs:checkin-page:state:ok', loading: s === 'checking', loadingText: 'Checking…' }) + '</div>'; break;
      case 'ok': inner = result('circle-check', 'ok', 'You’re checked in', EVENT + ', 1:58 PM', back); break;
      case 'already': inner = result('circle-check', 'ok', 'You’re already checked in', 'You checked in at 1:58 PM.', back); break;
      case 'walkin': inner = result('circle-check', 'ok', 'You’re checked in', 'You weren’t signed up, so HQ added you to the list.', back); break;
      case 'far': inner = result('map-pin', 'warn', 'You seem to be too far away', 'HQ placed you 1.5 miles from De Anza Cove. If you’re there, send a photo instead.', photoBtn); break;
      case 'noloc': inner = result('map-pin', 'warn', 'HQ couldn’t get your location', 'Allow location for this site in your browser’s settings and scan again, or send a photo instead.', photoBtn); break;
      case 'old': inner = result('clock', 'warn', 'This code has expired', 'Scan the code on the organiser’s phone again. It changes every 20 seconds.'); break;
      case 'noanswer': inner = result('wifi-off', 'warn', 'Couldn’t check you in', 'Check your connection and try again. If it keeps failing, ask the organiser to check you in.', U.btn('Try again', { v: 'primary', full: true, size: 'lg', act: 'rs:checkin-page:state:checking' })); break;
      case 'failed': inner = result('circle-alert', 'bad', 'Couldn’t check you in', 'Try again. If it keeps failing, ask the organiser to check you in.', U.btn('Try again', { v: 'primary', full: true, size: 'lg', act: 'rs:checkin-page:state:checking' })); break;
      case 'early': inner = result('clock', 'muted', 'Check-in hasn’t opened', 'It opens at 1:30 PM. Scan the code again then.', back); break;
      case 'notsigned': inner = result('circle-alert', 'bad', 'You’re not signed up for this event', 'Ask the organiser to add you to the list.', back); break;
      case 'closed': inner = result('clock', 'muted', 'Check-in has closed', 'It closed at 3:30 PM. Ask the organiser to check you in.', back); break;
      case 'code': case 'codebad':
        inner = U.mark(48) + '<h1>Check in to ' + ONLINE + '</h1><p class="ci-line">Type the code from the organiser’s screen.</p><div class="ci-act">' +
          U.field({ label: 'Code', inp: { mono: true, value: s === 'codebad' ? 'K7Q2XA' : '', ph: '6 letters and numbers', state: s === 'codebad' ? 'error' : '' }, err: s === 'codebad' ? 'That code has expired. Type the one on the organiser’s screen now.' : null }) +
          '<div style="margin-top:16px">' + U.btn('Check in', { v: 'primary', full: true, size: 'lg', act: 'rs:checkin-page:state:ok' }) + '</div></div>'; break;
      case 'typed': case 'typedchecking': case 'typedshort': case 'typedbad': case 'typednone': {
        var terr = { typedshort: 'Type all 6 characters of the code.', typedbad: 'That code has expired. Type the one on the organiser’s screen now.', typednone: 'No event has check-in open right now. Check the time on the event page, or ask the organiser.' }[s];
        var tval = { typed: '', typedchecking: 'K7Q2XA', typedshort: 'K7Q', typedbad: 'K7Q2XA', typednone: 'K7Q2XA' }[s];
        inner = U.mark(48) + '<h1>Check in</h1><p class="ci-line">Type the code from the organiser’s screen.</p><div class="ci-act">' +
          U.field({ label: 'Code', inp: { mono: true, value: tval, ph: '6 letters and numbers', state: terr ? 'error' : '' }, err: terr || null }) +
          '<div style="margin-top:16px">' + U.btn('Check in', { v: 'primary', full: true, size: 'lg', act: 'rs:checkin-page:state:typedok', loading: s === 'typedchecking', loadingText: 'Checking…' }) + '</div></div>'; break;
      }
      case 'typedok': inner = result('circle-check', 'ok', 'You’re checked in', ONLINE + ', 7:04 PM', back); break;
      case 'photo': case 'photochosen':
        inner = U.mark(48) + '<h1>Check in with a photo</h1><p class="ci-line">Take a photo that shows you’re there, like the place or the group. The organiser reviews it, and it’s deleted when the event closes.</p><div class="ci-act">' +
          (s === 'photo' ? U.btn(isD(ctx) ? 'Choose a photo' : 'Take a photo', { icon: 'camera', full: true, size: 'lg', act: 'rs:checkin-photo:state:photochosen' })
            : U.box({ body: U.fileRow({ name: 'IMG_2041.jpg', meta: 'JPG · 74 KB', icon: 'image', one: true }) }) + '<div style="margin-top:16px">' + U.btn('Send photo', { v: 'primary', full: true, size: 'lg', act: 'rs:checkin-photo:state:photosent' }) + '</div>') + '</div>'; break;
      case 'photosent': inner = result('circle-check', 'ok', 'Photo sent', 'The organiser reviews it when they close the event.', back); break;
    }
    return { bare: true, body: '<div class="auth ci-page">' + inner + '</div>' };
  };
  S.checkinPhoto = function (ctx, st) { st = st || {}; return S.checkinPage(ctx, { state: st.state || 'photo' }); };

  // Chapter settings with the Check-in and Money groups.
  // The sub-navigation is admin.js's Chapter settings groups (window.CH_GROUPS, read at render time because admin.js loads later).
  S.chapterGroup = function (ctx, st) {
    st = st || {};
    var g = st.group || 'Check-in', form;
    if (g === 'Money') {
      form = U.field({ label: 'Venmo account', hint: 'Members pay store orders here. Start with @.', inp: { value: '@apo-sdsu' } });
    } else {
      form = '<div class="field"><div class="f-label">Ways to check in</div>' + U.check(true, 'Scan a QR code (checks location)') + U.check(true, 'Send a photo') + U.check(true, 'Type the code (each event chooses)', 'Off: the event form doesn’t offer it.') + '</div>' +
        U.field({ label: 'How near counts', hint: 'Phones indoors can be up to 1,000 feet off.', inp: { value: 'About 800 feet', select: true } }) +
        '<div style="margin-top:16px">' + U.switchRow('Let people check in without signing up', false) + '</div>';
    }
    var green = function (size, cls) { return U.btn('Save changes', { v: 'primary', size: size, cls: cls, act: 'toast:Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size }); };
    var b = bar2(ctx, green, cancel);
    if (ctx.size !== 'phone') {
      var sub = SCR.setSub(ctx, g);
      return { nav: 'chapter', body: '<h1 class="t-page set-h1">Settings</h1><div class="set-cols">' + sub + '<div class="set-main"><h2 class="t-section set-h2">' + esc(g) + '</h2><div class="form">' + form + '</div>' + b.foot + '</div></div>', actionBar: b.actionBar, toast: st.toast };
    }
    return { nav: 'chapter', back: 'Settings', width: 'form', body: '<h1 class="t-page set-h1">' + esc(g) + '</h1><div class="form">' + form + '</div>', actionBar: b.actionBar, toast: st.toast };
  };

  /* ================= Forms for tasks ================= */
  var QS = [
    { t: 'Which term is this transcript for?', type: 'Multiple choice', req: true, opts: ['Fall 2026', 'Spring 2027'] },
    { t: 'Your student ID', type: 'Short answer', req: true },
    { t: 'Transcript', type: 'File upload', req: true },
    { t: 'Anything the exec board should know?', type: 'Paragraph', req: false }
  ];
  // Other tasks' forms, by the task's title (st.title). Placeholder questions.
  var FORM_QS = {
    'Read the chapter bylaws': [
      { t: 'Have you read the chapter bylaws?', type: 'Checkboxes', req: true, opts: ['I’ve read the bylaws'] },
      { t: 'Anything you’d like explained?', type: 'Paragraph', req: false }
    ]
  };
  function closedQ(n, q, section, key, act) { return U.box({ body: U.row({ title: n + '. ' + esc(q.t || 'Untitled question'), meta: q.type, right: q.req ? U.lbl('', 'Required') : '', link: true, act: act || (key != null ? 'rsm:form-editor:open=' + key + '|qmenu=' : null) }) }); }
  function openQ(ctx, n, q, o) {
    o = o || {};
    var opt = function (text, go) {
      return '<div class="fe-opt"><span class="' + (q.type === 'Checkboxes' ? 'cb' : 'rb') + ' fe-glyph" aria-hidden="true"></span>' + U.input({ value: text, cls: 'grow' }) +
        (go ? U.input({ value: go, select: true, cls: 'fe-go' }) : '') + U.btn('', { v: 'icon', icon: 'x', aria: 'Remove option ' + text, size: bsz(ctx) }) + '</div>';
    };
    var opts = q.opts ? q.opts.concat(o.more ? Array.apply(null, Array(o.more)).map(function (x, i) { return 'Option ' + (q.opts.length + i + 1); }) : []) : null;
    var body = U.field({ label: 'Question', inp: { value: o.noTitle ? '' : q.t, ph: q.t ? '' : 'Question', state: o.noTitle ? 'error' : q.t ? '' : 'focus' }, err: o.noTitle ? 'Give question ' + n + ' a title.' : null }) +
      U.field({ label: 'Help text', opt: true, inp: { value: q.type === 'File upload' ? 'A PDF or a clear photo of the whole page.' : '' } }) +
      U.field({ label: 'Type', inp: { value: q.type, select: true } });
    if (opts) body += '<div class="field"><div class="f-label">Options</div>' + opts.map(function (x, i) { return opt(x, o.branch ? (i === 0 ? 'Next section' : 'Section 3: Spring paperwork') : null); }).join('') + '<div class="fe-addb">' + U.btn('Add option', { icon: 'plus', size: bsz(ctx), act: o.key != null ? 'rs:form-editor:more' + o.key + ':' + ((o.more || 0) + 1) : null }) + '</div></div>';
    if (q.type === 'File upload') body += '<p class="t-small muted" style="margin-top:12px">Members can upload one image or PDF up to 10 MB. Only they and officers who approve forms can see it.</p>';
    body += '<div class="set-div"></div>' + U.switchRow('Required', q.req) + (q.opts && o.sections ? U.switchRow('Go to a section based on the answer', !!o.branch) : '');
    // Move up and Move down move the open question; More has Duplicate and Delete (Forms for tasks › An open question).
    var k = o.key, mv = function (dir) { return o[dir] || null; }, mopen = o.menu;
    var moreB = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for question ' + n, size: 'md', act: k != null || o.sections ? 'rs:form-editor:qmenu:' + (mopen ? '' : 'open') : null, attrs: { 'aria-haspopup': 'menu', 'aria-expanded': String(!!mopen) } });
    var qmenu = mopen ? '<div class="popover menu open-in" role="menu"><a href="#" class="menu-item" role="menuitem" data-act="' + o.dup + '">' + I('copy', 16) + 'Duplicate</a><div class="menu-div"></div><a href="#" class="menu-item danger" role="menuitem" data-act="' + o.del + '">' + I('trash-2', 16) + 'Delete</a></div>' : '';
    var tools = U.btn('', { v: 'icon', icon: 'arrow-up', aria: 'Move up', size: 'md', disabled: o.first, act: mv('up') }) + U.btn('', { v: 'icon', icon: 'arrow-down', aria: 'Move down', size: 'md', disabled: o.last, act: mv('down') }) + '<span class="menu-anchor r">' + moreB + qmenu + '</span>';
    return U.box({ cls: mopen ? 'fe-menu-open' : '', head: '<h2 class="t-section">Question ' + n + '</h2>', aside: tools, body: '<div class="set-pad">' + body + '</div>' });
  }
  // A section's More: Delete section, which keeps its questions in the section before (so section 1 has nothing before it to keep them).
  function sectionBox(n, of, title, after, err, o) {
    o = o || {};
    var more = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for section ' + n, size: 'md', act: 'rs:form-editor:smenu:' + (o.menu ? '' : o.id), attrs: { 'aria-haspopup': 'menu', 'aria-expanded': String(!!o.menu) } });
    var menu = o.menu ? '<div class="popover menu open-in" role="menu">' + (n === 1 ? '<div class="menu-item mb-dis" role="menuitem" aria-disabled="true">' + I('trash-2', 16) + '<span><span class="mb-dis-t">Delete section</span><span class="row-meta">The form starts here</span></span></div>' : '<a href="#" class="menu-item danger" role="menuitem" data-act="rsm:form-editor:smenu=|sdel=' + o.id + '">' + I('trash-2', 16) + 'Delete section</a>') + '</div>' : '';
    return U.box({ cls: 'fe-sec' + (o.menu ? ' fe-menu-open' : ''), head: '<h2 class="t-section">Section ' + n + ' of ' + of + '</h2>', aside: '<span class="menu-anchor r">' + more + menu + '</span>',
      body: '<div class="set-pad">' + U.field({ label: 'Section title', inp: { value: title } }) + U.field({ label: 'Description', opt: true, inp: {} }) + U.field({ label: 'After this section', inp: { value: after, select: true, state: err ? 'error' : '' }, err: err ? 'Choose a later section or Submit form.' : null }) + '</div>' });
  }
  // st.mode: default | file | sections | errors | answered ; st.title: the task's title (default Spring transcript)
  S.formEditor = function (ctx, st) {
    st = st || {};
    var m = st.mode || 'default', boxes, qs = FORM_QS[st.title] || QS;
    if (m === 'sections' || m === 'loop') {
      // The demo's edits: sopen (the open question, 1 to 3), qmenu, sdup (a copy after the open one), sqdel (it's deleted), smenu and sdel (a section's menu, a deleted section).
      var sq = [QS[0], { t: 'Your fall advisor’s name', type: 'Short answer', req: true }, QS[2]], so = +st.sopen || 1;
      var secs = [['1', 'Term and ID', 'Go to the next section', false], ['2', 'Fall paperwork', 'Submit form', false], ['3', 'Spring paperwork', m === 'loop' ? 'Go to section 1: Term and ID' : 'Submit form', m === 'loop']].filter(function (x) { return x[0] !== String(st.sdel); });
      var qBox = function (i) {
        var n = i + 1;
        if (n !== so) return [closedQ(n, sq[i], null, null, 'rsm:form-editor:sopen=' + n + '|qmenu=|sdup=|sqdel=')];
        if (st.sqdel) return [];
        var open = openQ(ctx, n, sq[i], { sections: true, branch: i === 0, menu: st.qmenu === 'open', first: n === 1, last: n === 3, dup: 'rsm:form-editor:qmenu=|sdup=true', del: 'rsm:form-editor:qmenu=|sqdel=true' });
        return st.sdup ? [open, closedQ(n, sq[i], null, null, 'rsm:form-editor:sdup=|qmenu=')] : [open];
      };
      boxes = [];
      ['1', '2', '3'].forEach(function (id, i) {
        var at = -1; secs.forEach(function (x, j) { if (x[0] === id) at = j; });
        if (at >= 0) { var sc = secs[at]; boxes.push(sectionBox(at + 1, secs.length, sc[1], sc[2], sc[3], { id: id, menu: st.smenu === id })); }
        boxes = boxes.concat(qBox(i));
      });
    } else {
      // The demo's edits (S.rs['form-editor']): order (question keys, '.'-separated), open (the open key), added questions (addq),
      // duplicates (dups), deleted questions (dels), options added (more<key>). A key is the question's place in qs, n<i> for a new one.
      var keys = qs.map(function (q, i) { return String(i); }).concat(Array.apply(null, Array(+st.addq || 0)).map(function (x, i) { return 'n' + i; }));
      var dups = String(st.dups || '').split('.').filter(Boolean), dels = String(st.dels || '').split('.').filter(Boolean);
      dups.forEach(function (dk, i) { var at = keys.indexOf(dk); if (at >= 0) keys.splice(at + 1, 0, 'd' + i + '-' + dk); });
      keys = keys.filter(function (kk) { return dels.indexOf(kk) < 0; });
      if (st.order) { var ord = String(st.order).split('.').filter(function (kk) { return keys.indexOf(kk) >= 0; }); keys = ord.concat(keys.filter(function (kk) { return ord.indexOf(kk) < 0; })); }
      var qOf = function (kk) { var b = /^d\d+-(.+)$/.exec(kk); if (b) return qOf(b[1]); return kk.charAt(0) === 'n' ? { t: '', type: 'Short answer', req: false } : qs[+kk]; };
      var def = m === 'file' ? '2' : m === 'errors' ? '1' : '0', openK = st.open != null && st.open !== '' ? String(st.open) : def;
      var moved = function (i, step) { var c = keys.slice(); c.splice(i + step, 0, c.splice(i, 1)[0]); return c.join('.'); };
      boxes = keys.map(function (kk, i) {
        return kk === openK ? openQ(ctx, i + 1, qOf(kk), { noTitle: m === 'errors' && kk === '1', key: kk, first: i === 0, last: i === keys.length - 1, menu: st.qmenu === 'open', more: +st['more' + kk] || 0,
          up: i > 0 ? 'rsm:form-editor:qmenu=|order=' + moved(i, -1) : null, down: i < keys.length - 1 ? 'rsm:form-editor:qmenu=|order=' + moved(i, 1) : null,
          dup: 'rsm:form-editor:qmenu=|dups=' + dups.concat([kk]).join('.') + '|open=d' + dups.length + '-' + kk, del: 'rsm:form-editor:qmenu=|open=' + (keys[i + 1] || keys[i - 1] || '') + '|dels=' + dels.concat([kk]).join('.') }) : closedQ(i + 1, qOf(kk), null, kk);
      });
    }
    var flash = m === 'loop' ? U.flash('danger', 'Section 3 can’t go back to section 1. Choose a later section or Submit form.')
      : m === 'answered' ? U.flash('attention', '12 members have sent answers.', 'Removing a question, or changing its type, removes their answers to it, files included.') : '';
    var del = qs.some(function (q) { return q.type === 'File upload'; }) ? '<div class="form-section"><h2 class="t-section">When uploaded files are deleted</h2><div class="radios">' + U.radio(true, 'After they’re approved', 'The record of who sent what, and when, stays.') + U.radio(false, 'When the task closes') + '</div></div>' : '';
    var green = function (size, cls) { return U.btn('Save form', { v: 'primary', size: size, cls: cls, act: m === 'answered' ? 'rs:form-editor:overlay:save' : 'toast:Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'task-form' }); };
    var b = bar2(ctx, green, cancel);
    var body = head(ctx, 'Form for ' + (st.title || 'Spring transcript'), 'Members fill this in from the task. <a href="#" data-act="rs:form-editor:overlay:preview">Preview</a>' + (isD(ctx) ? ' · <a href="#" data-go="task-form">Back to the task</a>' : '')) + (flash ? flash + '<div class="set-gap"></div>' : '') +
      '<div class="stack fe-stack">' + boxes.join('') + '</div><div class="btn-row" style="margin-top:16px">' + U.btn('Add question', { icon: 'plus', size: bsz(ctx), act: 'rsm:form-editor:addq=' + ((+st.addq || 0) + 1) + '|open=n' + (+st.addq || 0) + '|qmenu=' }) + U.btn('Add section', { icon: 'plus', size: bsz(ctx), act: 'rsm:form-editor:mode=sections|qmenu=' }) + '</div>' + del + b.foot;
    var ov = /^preview/.test(st.overlay || '') ? fePreview(ctx, qs, m === 'sections', st.overlay) : '';
    // Removing a question, or changing its type, deletes answers members already sent, so saving names each one first.
    if (st.overlay === 'save') {
      var go = function (sz) { return U.btn('Save and remove answers', { v: 'danger', size: sz, act: 'rst:form-editor:overlay:|Saved.' }); }, no = function (sz) { return U.btn('Cancel', { size: sz, act: 'close-overlay' }); };
      ov = SCR.modal(ctx, { title: 'Save this form?', stack: true, foot: isD(ctx) ? no('md') + go('md') : go('lg') + no('lg'),
        body: '<p>Answers members sent to these questions are removed, approved ones included. This can’t be undone.</p><div style="margin-top:16px">' + U.box({ body: U.row({ title: 'Your student ID', meta: 'Removed · 12 answers' }) + U.row({ title: 'Transcript', meta: 'Type changed · 12 answers and 12 files' }) }) + '</div><p class="t-small muted" style="margin-top:8px">Nobody is asked to answer again.</p>' });
    }
    return { nav: 'tasks', back: 'Task', width: 'form', body: body, actionBar: b.actionBar, overlay: ov, toast: st.toast };
  };
  // Preview (DESIGN.md › Forms for tasks › The preview): the member's form, which takes answers but saves and sends nothing, in a
  // sheet on phones and a 640px dialog on tablet and desktop. at: 'preview' (section 1, or the whole form), 'preview2',
  // 'preview3', and 'preview-end' after "Send answers".
  function fePreview(ctx, qs, sections, at) {
    var sec = at === 'preview2' ? 2 : at === 'preview3' ? 3 : 1, titles = { 1: 'Term and ID', 2: 'Transcript', 3: 'Anything else' };
    var q1 = !sections ? qs : sec === 1 ? [QS[0], { t: 'Your student ID', type: 'Short answer', req: true }] : sec === 2 ? [{ t: 'Transcript', type: 'File upload', req: true }] : [{ t: 'Anything the exec board should know?', type: 'Paragraph' }];
    var to = function (o) { return 'rs:form-editor:overlay:' + o; };
    var fieldOf = function (q) {
      var hint = q.type === 'File upload' ? 'A PDF or a clear photo of the whole page.' : null;
      if (q.type === 'Multiple choice' || q.type === 'Checkboxes') return '<div class="field"><div class="f-label"><span>' + esc(q.t) + '</span>' + (q.req ? '' : '<span class="opt">Optional</span>') + '</div><div class="radios">' + (q.opts || []).map(function (o) { return q.type === 'Checkboxes' ? U.check(false, o) : U.radio(false, o); }).join('') + '</div></div>';
      if (q.type === 'Paragraph') return U.field({ label: q.t, opt: !q.req, input: '<div class="ta"></div>' });
      if (q.type === 'File upload') return U.field({ label: q.t, opt: !q.req, hint: hint, input: isP(ctx) ? '<div class="btn-row fa-up">' + U.btn('Take a photo', { icon: 'camera', size: 'lg', disabled: true }) + U.btn('Choose file', { icon: 'upload', size: 'lg', disabled: true }) + '</div>' : '<div class="drop" style="opacity:.5" aria-disabled="true">' + I('upload', 24) + '<div class="lead">Drag a file here or choose a file</div><div class="t-small">An image or a PDF up to 10 MB.</div></div>' }) + '<p class="t-small muted" style="margin:8px 0 16px">Uploading is off in the preview.</p>';
      return U.field({ label: q.t, opt: !q.req, inp: { ph: '' } });
    };
    var size = isD(ctx) ? 'md' : 'lg', close = U.btn('Close', { size: size, act: 'close-overlay' }), body, foot;
    var pair = function (first, last) { return isP(ctx) ? last + first : first + last; };
    if (at === 'preview-end') {
      body = '<p tabindex="-1" data-autofocus>That’s the end of the form. Nothing was sent.</p>';
      foot = pair(U.btn('Start again', { size: size, act: to('preview') }), close);
    } else {
      body = '<p class="t-small muted" style="margin-bottom:16px">This is what members see. Nothing you enter here is saved or sent.</p>' + (sections ? U.steps(sec, 3).replace('Step ' + sec + ' of 3', 'Section ' + sec + ' of 3') : '') +
        '<h2 class="t-section" style="margin-bottom:16px">' + (sections ? titles[sec] : 'Spring transcript') + '</h2><div class="form">' + q1.map(fieldOf).join('') + '</div>';
      var last = !sections || sec === 3;
      var green = U.btn(last ? 'Send answers' : 'Next: ' + titles[sec + 1], { v: 'primary', size: size, act: to(last ? 'preview-end' : 'preview' + (sec + 1)) });
      foot = pair(sec > 1 ? U.btn('Back', { size: size, act: to(sec === 2 ? 'preview' : 'preview2') }) : close, green);
    }
    return isP(ctx) ? SCR.sheet(ctx, { title: 'Preview', body: body, foot: foot, stack: true, cls: 'tall' }) : SCR.dialog(ctx, { title: 'Preview', body: body, foot: foot, cls: 'wide tall' });
  }

  // The member fills it in. st.section 1-3, st.errors
  S.formAnswer = function (ctx, st) {
    st = st || {};
    var sec = +st.section || 1, titles = { 1: 'Term and ID', 2: 'Transcript', 3: 'Anything else' }, body;
    if (sec === 1) {
      body = '<div class="field" id="q1"><div class="f-label">Which term is this transcript for?</div>' + '<div class="radios">' + U.radio(false, 'Fall 2026') + U.radio(!!st.kept, 'Spring 2027') + '</div>' + (st.errors ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Answer this question.</span></div>' : '') + '</div>' +
        U.field({ label: 'Your student ID', inp: { value: st.errors ? '' : '825 123 456', state: st.errors ? 'error' : '' }, err: st.errors ? 'Answer this question.' : null });
    } else if (sec === 2) {
      // Phones: Take a photo (opens the camera) and Choose file, sharing the width. Tablet and desktop: the drop area.
      var up = !isP(ctx) ? '<div class="drop">' + I('upload', 24) + '<div class="lead">Drag a file here or <a href="#" data-act="rs:form-answer:file:true">choose a file</a></div><div class="t-small">An image or a PDF up to 10 MB.</div></div>' : '<div class="btn-row fa-up">' + U.btn('Take a photo', { icon: 'camera', size: 'lg', act: 'rs:form-answer:file:true' }) + U.btn('Choose file', { icon: 'upload', size: 'lg', act: 'rs:form-answer:file:true' }) + '</div>';
      body = '<div class="field"><div class="f-label">Transcript</div><div class="f-hint">A PDF or a clear photo of the whole page. Only you and officers who approve forms can see it, and it’s deleted once it’s approved.</div>' + (st.file ? U.box({ body: U.fileRow({ name: 'transcript-spring-2027.pdf', meta: 'PDF · 412 KB', icon: 'file-text', one: true }) }) : up) + '</div>';
    } else {
      body = U.field({ label: 'Anything the exec board should know?', opt: true, input: '<div class="ta"></div>' });
    }
    var next = sec < 3 ? 'Next: ' + titles[sec + 1] : 'Send answers';
    var green = function (size, cls) { return U.btn(next, { v: 'primary', size: size, cls: cls, act: sec < 3 ? 'rs:form-answer:section:' + (sec + 1) : 'toast:Sent.' }); };
    var back = sec > 1 ? function (size) { return U.btn('Back', { size: size, act: 'rs:form-answer:section:' + (sec - 1) }); } : function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'task-form' }); };
    var b = bar2(ctx, green, back);
    var flash = st.errors ? U.flash('danger', sec < 3 ? 'Answer 2 questions to go on.' : 'Answer 2 questions before sending.', null, { extra: '<ul class="t-small"><li><a href="#">Which term is this transcript for?</a></li><li><a href="#">Your student ID</a></li></ul>' }) + '<div class="set-gap"></div>' : '';
    var page = U.steps(sec, 3).replace('Step ' + sec + ' of 3', 'Section ' + sec + ' of 3') + '<h1 class="t-page" style="margin-bottom:' + (st.kept ? 4 : 16) + 'px">' + titles[sec] + '</h1>' + (st.kept ? '<p class="t-small muted" style="margin-bottom:16px">Your answers from Sat, Mar 13 are still here.</p>' : '') + flash + body + b.foot;
    return { nav: 'tasks', back: 'Spring transcript', width: 'form', body: '<div class="form">' + page + '</div>', actionBar: b.actionBar };
  };

  // The task page with a form. st.state: todo | sent | sentback | approved | closed
  // Answers: one row each, the question in small muted type, the answer under it.
  function ans(q, a) { return '<div class="row fa-row"><div class="row-meta">' + esc(q) + '</div><div>' + a + '</div></div>'; }
  function answers(fileDeleted, title, file, aside) {
    return U.box({ title: title === false ? null : title || 'Your answers', aside: aside, body: ans('Which term is this transcript for?', 'Spring 2027') + ans('Your student ID', '<span class="tnum">825 123 456</span>') +
      ans('Transcript', file || (fileDeleted ? '<span class="muted">transcript-spring-2027.pdf</span><div class="t-small muted">Deleted Mar 12, after approval</div>' : '<a href="#" data-act="toast:Opens in a new tab.">transcript-spring-2027.pdf</a>')) + ans('Anything the exec board should know?', '<span class="muted">No answer</span>') });
  }
  S.taskForm = function (ctx, st) {
    st = st || {};
    var s = st.state || 'todo';
    var lbl = { todo: '', sent: U.lbl('attention', 'Waiting for approval'), sentback: U.lbl('danger', 'Sent back'), approved: U.lbl('success', 'Approved'), closed: U.lbl('done', 'Closed') }[s];
    var top = head(ctx, 'Spring transcript', 'Due Fri, May 14 · From Priya Raman, VP Service') + '<div class="labels" style="margin:-8px 0 16px">' + lbl + '</div>';
    var instr = '<p class="measure">Upload your spring transcript once grades are out, and tell us which term it’s for.</p>';
    // The detail page pattern, as A task: desktop puts the action in the 296px right column; phones and tablets keep one column
    // with the green button in the sticky action bar.
    var green = s === 'todo' ? 'Fill in the form' : s === 'sentback' ? 'Edit answers' : null;
    var body, act = '';
    if (s === 'todo') body = instr;
    else if (s === 'sent') { body = instr + '<div style="margin-top:16px">' + answers() + '</div>'; act = U.btn('Edit answers', { size: 'lg', full: isD(ctx), go: 'form-answer' }); }
    else if (s === 'sentback') body = U.flash('danger', '<b>Sent back by Priya Raman:</b> The transcript is from last term.') + '<div style="margin-top:16px">' + answers() + '</div>';
    // st.late: approved while the member was changing them, so the changes were never sent.
    else if (s === 'approved') body = (st.late ? U.flash('info', 'Your changes weren’t sent.', 'Your answers were approved first. If they’re wrong, ask an officer to reopen them.') + '<div style="margin-top:16px">' : '<div>') + answers(true) + '</div>';
    // The task closed while the member was still typing: nothing was sent, and what they typed is all here to read or copy.
    else if (st.unsent) body = U.flash('attention', 'This task closed before your answers were sent.', 'Ask an officer if you can still send them.') + '<div style="margin-top:16px">' +
      answers(false, 'What you typed', '<span class="muted">transcript-spring-2027.pdf</span><div class="t-small muted">Not sent</div>', U.btn('Copy', { icon: 'copy', size: 'sm', act: 'toast:Copied.' })) + '</div><p class="t-small muted" style="margin-top:8px">Only you can see this, on this device, until you sign out.</p>';
    else body = answers() + '<p class="t-small muted" style="margin-top:8px">This task closed on Fri, May 14, so the answers can’t change.</p>';
    // st.officer: someone who manages the task also has Who's done, Edit task and Edit form.
    var offB = function (v, full) { return !st.officer ? '' : [['Who’s done', 'users', 'task-members'], ['Edit task', 'pencil', 'task-edit'], ['Edit form', 'file-text', 'form-editor']].map(function (x) { return U.btn(x[0], { v: v, icon: x[1], size: bsz(ctx), go: x[2], full: full }); }).join(''); };
    if (st.officer && ctx.size === 'tablet') return { nav: 'tasks', back: 'Requirements', body: '<div class="detail"><div>' + top + body + '</div><div class="side"><div class="side-btns">' + offB('invisible', true) + '</div></div></div>', actionBar: green ? U.btn(green, { v: 'primary', size: 'bar', cls: 'grow', go: 'form-answer' }) : null, toast: st.toast };
    if (st.officer && isP(ctx)) top += '<div class="btn-row" style="margin-bottom:16px">' + offB() + '</div>';
    if (isD(ctx)) {
      var side = (green ? U.btn(green, { v: 'primary', size: 'lg', full: true, go: 'form-answer' }) : act) + offB('invisible', true);
      return { nav: 'tasks', back: 'Requirements', body: side ? '<div class="detail"><div>' + top + body + '</div><div class="side">' + side + '</div></div>' : top + body, toast: st.toast };
    }
    return { nav: 'tasks', back: 'Requirements', width: 'form', body: top + body + (act ? '<div style="margin-top:16px">' + act + '</div>' : ''), actionBar: green ? U.btn(green, { v: 'primary', size: 'bar', cls: 'grow', go: 'form-answer' }) : null, toast: st.toast };
  };

  // Approving a submission. st.overlay: sendback ; st.toast
  S.submission = function (ctx, st) {
    st = st || {};
    if (st.waiver) return waiverSubmission(ctx, st);
    var m = D.member('jl') || people(2)[1];
    var fileH = '<div class="fa-file"><span class="thumb">' + I('file-text', 16) + '</span><div class="row-main"><div class="fn"><a href="#" data-act="toast:Opens in a new tab.">transcript-spring-2027.pdf</a></div><div class="row-meta">PDF · 412 KB</div></div></div>';
    var ansBox = answers(false, false, fileH);
    var title = '<h1 class="t-page">' + esc(U.name(m)) + '</h1><div class="t-small muted" style="margin:4px 0 16px"><a href="#" data-go="task-form">Spring transcript</a> · Sent Thu, Mar 11, 9:14 PM</div>';
    var overlay = st.overlay === 'sendback' ? SCR.modal(ctx, { title: 'Send back to ' + U.name(m) + '?', body: U.field({ label: 'What needs to change?', input: '<div class="ta">The transcript is from last term.</div>' }),
      foot: isD(ctx) ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Send back', { v: 'primary', act: 'toast:Sent back.' }) : U.btn('Send back', { v: 'primary', size: 'lg', act: 'toast:Sent back.' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true }) : '';
    if (isD(ctx)) {
      var side = '<div class="side"><div style="display:flex;flex-direction:column;gap:8px">' + U.btn('Approve', { v: 'primary', size: 'lg', full: true, act: 'toast:Approved. ' + U.name(m) + '’s files were deleted.' }) + U.btn('Send back…', { size: 'lg', full: true, act: 'rs:submission:overlay:sendback' }) + '</div></div>';
      return { nav: 'tasks', back: 'Spring transcript', body: '<div class="detail"><div>' + title + ansBox + '</div>' + side + '</div>', overlay: overlay, toast: st.toast };
    }
    // Tablet: the detail page's two columns: Send back as the right column's secondary action, Approve in the sticky action bar.
    if (ctx.size === 'tablet') return { nav: 'tasks', back: 'Spring transcript', body: '<div class="detail"><div>' + title + ansBox + '</div><div class="side">' + U.btn('Send back…', { v: 'invisible', icon: 'undo-2', size: 'lg', full: true, act: 'rs:submission:overlay:sendback' }) + '</div></div>', actionBar: U.btn('Approve', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Approved.' }), overlay: overlay, toast: st.toast };
    return { nav: 'tasks', back: 'Spring transcript', body: title + ansBox, actionBar: U.btn('Approve', { v: 'primary', size: 'bar', cls: 'grow', act: 'toast:Approved.' }) + U.btn('Send back…', { size: 'bar', act: 'rs:submission:overlay:sendback' }), overlay: overlay, toast: st.toast };
  };
  // st.waiver: Ryan Cooper's "Sign the risk waiver" submission, opened from that task's Who's done. st.approved: after Approve, only Reopen….
  function waiverSubmission(ctx, st) {
    var m = D.member('rc'), ok = !!st.approved;
    var file = ok ? '<span class="muted">risk-waiver-ryan-cooper.pdf</span><div class="t-small muted">Deleted Mar 15, after approval</div>'
      : '<div class="fa-file"><span class="thumb">' + I('file-text', 16) + '</span><div class="row-main"><div class="fn"><a href="#" data-act="toast:Opens in a new tab.">risk-waiver-ryan-cooper.pdf</a></div><div class="row-meta">PDF · 238 KB</div></div></div>';
    var ansBox = U.box({ body: ans('Your full name', 'Ryan Cooper') + ans('Emergency contact', 'Laura Cooper, <span class="tnum">(619) 555-0142</span>') + ans('The signed waiver', file) + ans('Anything the exec board should know?', '<span class="muted">No answer</span>') });
    var title = '<h1 class="t-page">' + esc(U.name(m)) + '</h1><div class="t-small muted" style="margin:4px 0 ' + (ok ? 8 : 16) + 'px"><a href="#" data-go="task-members">Sign the risk waiver</a> · Sent Sun, Mar 14, 8:02 PM</div>' +
      (ok ? '<div class="labels" style="margin-bottom:16px">' + U.lbl('success', 'Approved') + '<span class="t-small muted">by you, Mon, Mar 15</span></div>' : '');
    var toastTxt = 'Approved. ' + U.name(m) + '’s files were deleted.';
    var overlay = st.overlay === 'sendback' ? SCR.modal(ctx, { title: 'Send back to ' + U.name(m) + '?', body: U.field({ label: 'What needs to change?', input: '<div class="ta">The waiver isn’t signed.</div>' }),
      foot: isD(ctx) ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Send back', { v: 'primary', act: 'toast:Sent back.' }) : U.btn('Send back', { v: 'primary', size: 'lg', act: 'toast:Sent back.' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true }) : '';
    // Reopen: approved answers go back to waiting for approval, until the term ends. The member is told.
    var reopen = function (full) { return U.btn('Reopen…', { icon: 'rotate-ccw', size: 'lg', full: full, act: 'rs:submission:overlay:reopen' }); };
    if (st.overlay === 'reopen') {
      var yes = function (sz) { return U.btn('Reopen', { v: 'primary', size: sz, act: 'rsm:submission:overlay=|approved=|toast=Reopened.' }); }, no = function (sz) { return U.btn('Cancel', { size: sz, act: 'close-overlay' }); };
      overlay = SCR.modal(ctx, { title: 'Reopen ' + U.name(m) + '’s answers?', stack: true, foot: isD(ctx) ? no('md') + yes('md') : yes('lg') + no('lg'),
        body: '<p>They go back to waiting for approval, and the task is no longer done. ' + esc(U.name(m)) + ' is told.</p><p style="margin-top:12px">The file they sent was deleted when it was approved, and it doesn’t come back. If you need it again, send the answers back after you reopen them.</p>' });
    }
    if (ok) return { nav: 'tasks', back: 'Sign the risk waiver', body: isP(ctx) ? title + ansBox + '<div style="margin-top:16px">' + reopen() + '</div>' : '<div class="detail"><div>' + title + ansBox + '</div><div class="side">' + reopen(true) + '</div></div>', overlay: overlay, toast: st.toast };
    if (isD(ctx)) {
      var side = '<div class="side"><div style="display:flex;flex-direction:column;gap:8px">' + U.btn('Approve', { v: 'primary', size: 'lg', full: true, act: 'rst:submission:approved:true|' + toastTxt }) + U.btn('Send back…', { size: 'lg', full: true, act: 'rs:submission:overlay:sendback' }) + '</div></div>';
      return { nav: 'tasks', back: 'Sign the risk waiver', body: '<div class="detail"><div>' + title + ansBox + '</div>' + side + '</div>', overlay: overlay, toast: st.toast };
    }
    if (ctx.size === 'tablet') return { nav: 'tasks', back: 'Sign the risk waiver', body: '<div class="detail"><div>' + title + ansBox + '</div><div class="side">' + U.btn('Send back…', { v: 'invisible', icon: 'undo-2', size: 'lg', full: true, act: 'rs:submission:overlay:sendback' }) + '</div></div>', actionBar: U.btn('Approve', { v: 'primary', size: 'bar', cls: 'grow', act: 'rst:submission:approved:true|' + toastTxt }), overlay: overlay, toast: st.toast };
    return { nav: 'tasks', back: 'Sign the risk waiver', body: title + ansBox, actionBar: U.btn('Approve', { v: 'primary', size: 'bar', cls: 'grow', act: 'rst:submission:approved:true|' + toastTxt }) + U.btn('Send back…', { size: 'bar', act: 'rs:submission:overlay:sendback' }), overlay: overlay, toast: st.toast };
  }

  /* ================= The chapter store ================= */
  var ITEMS = [
    { id: 'hoodie', n: 'Chapter hoodie', p: '$35.00 – $40.00', photo: true }, { id: 'polo', n: 'Service polo', p: '$28.00', photo: true }, { id: 'stickers', n: 'Sticker pack', p: '$5.00', photo: true },
    { id: 'bottle', n: 'Water bottle', p: '$15.00', photo: true }, { id: 'tote', n: 'Tote bag', p: '$12.00', photo: false }, { id: 'pin', n: 'Letter pin', p: '$8.00', photo: true, hidden: true }
  ];
  function tile(it, treasurer) {
    return '<a href="#" class="tile rs-tile" data-go="store-item">' + '<div class="tile-prev sq">' + (it.photo ? photo(it.n) : I('shopping-bag', 32)) + '</div><div class="tile-foot"><div style="flex:1;min-width:0"><div class="nm">' + esc(it.n) + '</div><div class="t-small muted tnum">' + it.p + '</div></div>' + (treasurer && it.hidden ? U.lbl('', 'Hidden') : '') + '</div></a>';
  }
  // st.role: member | treasurer ; st.empty ; st.noOrders
  S.store = function (ctx, st) {
    st = st || {};
    var t = st.role === 'treasurer';
    var tabs = t ? '<div class="bleed">' + U.tabs([{ t: 'Items', n: 6, cur: true, act: 'rs:store:tab:items' }, { t: 'Orders', n: 4, act: 'go:store-orders' }]) + '</div><div style="height:16px"></div>' : '';
    var orders = t || st.noOrders || st.empty ? '' : U.box({ title: 'Your orders', body: U.row({ title: 'Chapter hoodie, M', meta: 'Order 1042 · $35.00', right: U.lbl('attention', 'Not paid'), link: true, go: 'store-order' }) + U.row({ title: 'Sticker pack', meta: 'Order 1017 · $5.00', right: U.lbl('success', 'Paid') }) }) + '<div style="height:' + (isD(ctx) ? 24 : 16) + 'px"></div>';
    var items = st.empty ? U.box({ body: U.empty({ icon: 'shopping-bag', title: 'Nothing in the store yet.', btn: t ? U.btn('New item', { size: bsz(ctx), go: 'store-item-form' }) : '' }) })
      : U.box({ title: 'Items', counter: t ? null : 5, body: '<div class="grid-tiles">' + ITEMS.filter(function (x) { return t || !x.hidden; }).map(function (x) { return tile(x, t); }).join('') + '</div>' });
    return { nav: 'store', body: head(ctx, 'Store', null, t ? headAction(ctx, 'New item', 'plus', 'store-item-form') : '') + tabs + orders + items };
  };
  // st.size: -1..3 ; st.err ; st.qty
  S.storeItem = function (ctx, st) {
    st = st || {};
    var size = st.size == null ? -1 : +st.size, qty = +st.qty || 1, prices = [35, 35, 35, 40], price = size === 3 ? '$40.00' : size >= 0 ? '$35.00' : '$35.00 – $40.00';
    var segs = U.segs([['S'], ['M'], ['L'], ['XL']], size, { act: 'rs:store-item:size', aria: 'Size', style: isP(ctx) ? '' : 'max-width:320px' });
    var fields = '<div class="field" style="margin-top:16px"><div class="f-label">Size</div>' + segs + (st.err ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose a size.</span></div>' : '') + '</div>' +
      U.field({ label: 'Quantity', inp: { value: String(qty), style: 'width:72px' } });
    var total = qty > 1 && size >= 0 ? 'Order ' + qty + ' for $' + (prices[size] * qty).toFixed(2) : 'Order';
    var order = function (size2, cls, full) { return U.btn(total, { v: 'primary', size: size2, cls: cls, full: full, act: size < 0 ? 'rs:store-item:err:true' : 'go:store-order' }); };
    var info = '<h1 class="t-page">Chapter hoodie</h1><div class="tnum" style="margin-top:4px">' + price + '</div><p class="measure" style="margin-top:12px">Heavyweight navy hoodie with the chapter letters on the front. Pick it up from the Treasurer at a chapter meeting.</p>' + fields;
    if (isD(ctx)) return { nav: 'store', back: 'Store', body: '<div class="detail"><div>' + info + '</div><div class="side">' + photo('Chapter hoodie', 'sq') + order('lg', '', true) + '</div></div>' };
    // Tablet: the 296px photo beside the details, so Size and Quantity are in the first view; Order stays in the sticky bar.
    if (ctx.size === 'tablet') return { nav: 'store', back: 'Store', body: '<div class="rs-item2">' + photo('Chapter hoodie', 'sq') + '<div>' + info + '</div></div>', actionBar: order('bar', 'grow') };
    return { nav: 'store', back: 'Store', width: 'form', body: photo('Chapter hoodie', 'rs-hero') + '<div style="margin-top:16px">' + info + '</div>', actionBar: order('bar', 'grow') };
  };
  // Cancelling an order that isn't paid (DESIGN.md › The chapter store): red "Cancel order" and "Keep order", so two buttons never both say Cancel.
  function cancelOrder(ctx, title, text, act) {
    var red = U.btn('Cancel order', { v: 'danger', size: bsz(ctx), act: act }), keep = U.btn('Keep order', { size: bsz(ctx), act: 'close-overlay' });
    return isP(ctx) ? SCR.sheet(ctx, { title: title, body: '<p>' + text + '</p>', foot: red + keep, stack: true }) : SCR.dialog(ctx, { title: title, body: '<p>' + text + '</p>', foot: keep + red });
  }
  // st.paid | st.picked | st.noVenmo | st.overlay: cancel
  S.storeOrder = function (ctx, st) {
    st = st || {};
    // Not paid yet: Cancel order…, where Delete goes (last on the page on phones and tablets, last in the right column on desktop).
    var cancelBtn = U.btn('Cancel order…', { v: 'danger-outline', size: bsz(ctx), act: 'rs:store-order:overlay:cancel' }), cancelRow = '<div style="margin-top:24px">' + cancelBtn + '</div>';
    var ov = st.overlay === 'cancel' ? cancelOrder(ctx, 'Cancel order 1042?', 'It’s removed, and you won’t owe its $35.00.', 'rsm:store:overlay=|toast=Order 1042 cancelled.') : '';
    var code = function (v) { return '<div class="codebox"><span class="t-mono">' + v + '</span>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy ' + v, act: 'toast:Copied.', size: 'lg' }) + '</div>'; };
    var body;
    if (st.paid || st.picked) {
      body = '<h1 class="t-page">Order 1042 is paid</h1><div class="labels" style="margin:8px 0 16px">' + (st.picked ? U.lbl('done', 'Picked up') : U.lbl('success', 'Paid')) + '</div><p>' + (st.picked ? 'Picked up Thu, Mar 25.' : 'Pick it up from whoever runs the store.') + '</p>' +
        '<div style="margin-top:16px">' + U.box({ body: '<div class="fact-l"><span class="k">Item</span><span>Chapter hoodie, M</span></div><div class="fact-l"><span class="k">Paid</span><span class="tnum">$35.00</span></div>' }) + '</div>';
    } else {
      body = '<h1 class="t-page">Order 1042 placed</h1><p style="margin:8px 0 16px">' + (st.noVenmo ? 'Pay the Treasurer the way the chapter asks.' : 'Pay for it on Venmo. You’ll get a notification when it’s marked paid.') + '</p>' +
        (st.noVenmo ? '' : U.box({ body: '<div class="fact-l"><span class="k">Pay</span><span class="tnum">$35.00</span></div><div class="fact-l"><span class="k">To</span><span>' + code('@apo-sdsu') + '</span></div><div class="fact-l"><span class="k">Note</span><span>' + code('Order 1042') + '<div class="t-small muted" style="margin-top:4px">So your payment can be matched to the order.</div></span></div>' }));
      // Paying is the next step: Open Venmo in the sticky bar on phones and tablets, the right column on desktop.
      if (!st.noVenmo) {
        var venmo = function (size, cls, full) { return U.btn('Open Venmo', { icon: 'external-link', size: size, cls: cls, full: full, act: 'toast:Opens in a new tab.' }); };
        var backLink = '<a href="#" data-go="store">Back to the store</a>';
        if (isD(ctx)) return { nav: 'store', back: 'Store', body: '<div class="detail"><div>' + body + '</div><div class="side">' + venmo('lg', '', true) + '<div>' + backLink + '</div>' + cancelBtn + '</div></div>', overlay: ov, toast: st.toast };
        return { nav: 'store', back: 'Store', width: 'form', body: body + '<div style="margin-top:16px">' + backLink + '</div>' + cancelRow, actionBar: venmo('bar', 'grow'), overlay: ov, toast: st.toast };
      }
      body += cancelRow;
    }
    return { nav: 'store', back: 'Store', width: 'form', body: body, overlay: ov, toast: st.toast };
  };
  // st.tab: unpaid | paid | picked | all ; st.selected ; st.toast ; st.markedPaid (Jordan Lee's order 1041 just marked paid) ; st.overlay: cancel
  S.storeOrders = function (ctx, st) {
    st = st || {};
    var tab = st.tab || 'unpaid', sel = !!st.selected, mp = !!st.markedPaid, gone = !!st.cancelled;
    var toast = mp && !('toast' in st) ? U.toast('Marked paid. Jordan Lee was notified.', 'ok', 'Undo') : st.toast;
    var O = [['1042', 'ak', 'Chapter hoodie, M', '35.00', 'Mar 15', 'unpaid'], ['1041', 'jl', 'Service polo, L', '28.00', 'Mar 15', 'unpaid'], ['1039', 'pr', 'Chapter hoodie, XL', '40.00', 'Mar 14', 'unpaid'], ['1036', 'mb', 'Water bottle', '15.00', 'Mar 12', 'unpaid'], ['1031', 'hp', 'Sticker pack × 2', '10.00', 'Mar 10', 'paid'], ['1017', 'ak', 'Sticker pack', '5.00', 'Mar 4', 'picked']];
    if (mp) O[1] = O[1].slice(0, 5).concat('paid');
    if (gone) O = O.slice(1); // a cancelled order leaves the list
    var unpaid = 4 - (mp ? 1 : 0) - (gone ? 1 : 0);
    var rows = O.filter(function (o) { return tab === 'all' || o[5] === tab; });
    var label = { unpaid: ['attention', 'Not paid'], paid: ['success', 'Paid'], picked: ['done', 'Picked up'] };
    // Phones and tablets: the checkbox sits in the sticky Member cell. Phones put Total and Status first; tablets merge Order and Ordered.
    var d = isD(ctx), t = ctx.size === 'tablet';
    var cols = d ? ['mem', 'order', 'item', 'total', 'date', 'status', 'btn'] : t ? ['mem', 'both', 'item', 'total'].concat(tab === 'all' ? ['status'] : [], ['btn']) : ['mem', 'total', 'status', 'item', 'order', 'date', 'btn'];
    var TH = { mem: '<th class="sticky-col">Member</th>', order: '<th>Order</th>', both: '<th>Order</th>', item: '<th>Item and size</th>', total: '<th class="r">Total</th>', date: '<th>Ordered</th>', status: '<th>Status</th>', btn: '<th><span class="sr-only">Actions</span></th>' };
    var tr = rows.map(function (o, i) {
      var m = D.member(o[1]) || people(1)[0];
      var more = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for order ' + o[0], size: 'md', act: o[0] === '1042' ? 'rs:store-orders:overlay:cancel' : null });
      var btn = o[5] === 'unpaid' ? '<span class="rs-obtn">' + U.btn('Mark paid', { size: 'sm', act: o[0] === '1041' ? 'rs:store-orders:markedPaid:true' : 'toast:Marked paid. ' + U.name(m) + ' was notified.' }) + more + '</span>' : o[5] === 'paid' ? U.btn('Mark picked up', { size: 'sm', act: 'toast:Marked picked up.' }) : '';
      var cb = '<span class="cb' + (sel && i < 3 ? ' on' : '') + '" role="checkbox" aria-checked="' + (sel && i < 3) + '" aria-label="Select order ' + o[0] + '">' + (sel && i < 3 ? I('check', 16) : '') + '</span>';
      var c = { mem: '<td class="sticky-col nw strong">' + (d ? '' : cb) + esc(U.name(m)) + '</td>', order: '<td class="tnum">' + o[0] + '</td>', both: '<td class="tnum nw">' + o[0] + ' · ' + o[4] + '</td>', item: '<td class="nw">' + esc(o[2]) + '</td>', total: '<td class="r tnum">$' + o[3] + '</td>', date: '<td class="nw">' + o[4] + '</td>', status: '<td>' + U.lbl(label[o[5]][0], label[o[5]][1]) + '</td>', btn: '<td>' + btn + '</td>' };
      return '<tr>' + (d ? '<td class="cbcol">' + cb + '</td>' : '') + cols.map(function (k) { return c[k]; }).join('') + '</tr>';
    }).join('');
    var show = { unpaid: 'Not paid (' + unpaid + ')', paid: mp ? 'Paid (2)' : 'Paid (1)', picked: 'Picked up (1)', all: 'All (' + O.length + ')' }[tab];
    var headRow = sel ? '<div class="bulk-bar"><b>3 selected</b>' + U.btn('Mark paid', { size: 'sm', act: 'toast:Marked 3 orders paid.' }) + U.btn('Mark picked up', { size: 'sm', act: 'toast:Marked 3 orders picked up.' }) + '</div>' : '<h2 class="t-section">Orders</h2>';
    var aside = sel ? '' : '<span class="t-small muted">Show</span>' + U.input({ value: show, select: true, cls: 'rs-show', aria: 'Show' });
    var table = rows.length ? '<div class="tbl-wrap" style="position:relative"><table class="tbl rs-orders"><thead><tr>' + (d ? '<th class="cbcol"><span class="sr-only">Select</span></th>' : '') + cols.map(function (k) { return TH[k]; }).join('') + '</tr></thead><tbody>' + tr + '</tbody></table>' + (isP(ctx) ? '<span class="fade-edge"></span>' : '') + '</div>'
      : U.emptyRow('No orders waiting to be paid.');
    var body = head(ctx, 'Store', null, headAction(ctx, 'New item', 'plus', 'store-item-form')) + '<div class="bleed">' + U.tabs([{ t: 'Items', n: 6, act: 'go:store' }, { t: 'Orders', n: unpaid, cur: true, act: 'rs:store-orders:tab:orders' }]) + '</div><div style="height:16px"></div>' +
      (sel ? '<section class="box"><div class="box-h" style="padding:0">' + headRow + '</div>' + table + '</section>' : U.box({ head: headRow, aside: aside, body: table }));
    var ov = st.overlay === 'cancel' ? cancelOrder(ctx, 'Cancel Alex Kim’s order 1042?', 'It’s removed from the orders, and Alex Kim won’t owe its $35.00.', 'rsm:store-orders:overlay=|cancelled=true|toast=Order 1042 cancelled.') : '';
    return { nav: 'store', width: isD(ctx) ? 'wide' : '', body: body, overlay: ov, toast: toast };
  };
  // st.mode: edit (default, the hoodie, which has orders) | new (blank)
  S.storeItemForm = function (ctx, st) {
    st = st || {};
    var isNew = st.mode === 'new';
    var sizes = isNew ? [['', '']] : [['S', '35.00'], ['M', '35.00'], ['L', '35.00'], ['XL', '40.00']];
    var rows = sizes.map(function (s) { return '<div class="row" style="align-items:flex-start;gap:8px">' + U.input({ value: s[0], style: 'width:120px;flex:none', aria: 'Size' }) + '<div class="inp rs-money" style="width:120px;flex:none"><span class="pre">$</span><span class="v">' + (s[1] ? '<span class="vt tnum">' + s[1] + '</span>' : '<span class="ph-text"></span>') + '</span></div><span class="grow"></span>' + U.btn('', { v: 'icon', icon: 'x', aria: s[0] ? 'Remove size ' + s[0] : 'Remove size', size: bsz(ctx) }) + '</div>'; }).join('');
    var form = U.field({ label: 'Name', inp: { value: isNew ? '' : 'Chapter hoodie', state: isNew ? 'focus' : '' } }) +
      '<div class="field"><div class="f-label">Photo<span class="opt">Optional</span></div>' + (isNew ? (!isP(ctx) ? '<div class="drop">' + I('upload', 24) + '<div class="lead">Drag a file here or <a href="#" data-act="toast:Opens the file chooser.">choose a file</a></div><div class="t-small">A PNG or JPG photo.</div></div>' : U.btn('Choose file', { icon: 'upload', full: true, size: 'lg', act: 'toast:Opens the file chooser.' })) : U.box({ body: U.fileRow({ name: 'hoodie-front.jpg', meta: 'JPG · 96 KB', icon: 'image', one: true, saved: true }) })) + '</div>' +
      U.field({ label: 'Description', opt: true, input: isNew ? '<div class="ta"><span class="ph-text"></span></div>' : '<div class="ta">Heavyweight navy hoodie with the chapter letters on the front. Pick it up from the Treasurer at a chapter meeting.</div>' }) +
      '<div class="field"><div class="f-label">Sizes and prices</div>' + U.box({ body: rows }) + '<div class="fe-addb">' + U.btn('Add size', { icon: 'plus', size: bsz(ctx) }) + '</div><div style="margin-top:4px">' + U.check(false, 'One size only') + '</div></div>' +
      '<div style="margin-top:8px">' + U.switchRow('Show in the store', true) + '</div>' +
      (isNew ? '' : '<p class="t-small muted" style="margin-top:8px">This item has orders, so it can be hidden but not deleted.</p>');
    var green = function (size, cls) { return U.btn(isNew ? 'Create item' : 'Save changes', { v: 'primary', size: size, cls: cls, act: isNew ? 'toast:Item created.' : 'toast:Saved.' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'store' }); };
    var b = bar2(ctx, green, cancel);
    return { nav: 'store', back: 'Store', width: 'form', body: head(ctx, isNew ? 'New item' : 'Chapter hoodie') + '<div class="form">' + form + '</div>' + b.foot, actionBar: b.actionBar };
  };

  /* ================= Reports: the chapter's report card (DESIGN.md › Reports, Kingsley 2026-12-09) ================= */
  // The report card's figures. A test data set gives its own as 'reports.card' (js/testdata.js); Typical is below.
  // reqs: { k, kind, t (who owes what, as the Requirements list words it), owe, met, behind, cant, total }.
  var RC_TYPICAL = {
    term: 'Spring 2027', week: 'Week 7 of 16', members: 70, behind: 11, pace: 56, met: 3,
    reqs: [
      { k: 'Service', kind: 'Hours', t: 'Potential New Member 10h, Active 15h', owe: 52, met: 3, behind: 6, total: '512h 30m done', sum: '512h 30m' },
      { k: 'Fellowship', kind: 'Count', t: 'Potential New Member 4, Active 6', owe: 70, met: 9, behind: 3, total: '214 events done', sum: '214' },
      { k: 'Leadership', kind: 'Count', t: 'Active 2', owe: 52, met: 12, behind: 0, total: '61 events done', sum: '61' },
      { k: 'Chapter meetings', kind: 'Percentage of events', t: 'Potential New Member 75%, Active 75%', owe: 70, met: 0, behind: 4, cant: 1, total: '71% average attendance', sum: '71%' },
      { k: 'Interviews', kind: 'Counter only', t: 'Nothing required', owe: 18, total: '46 this term', sum: '46' }
    ],
    weeks: [['Jan 24', 40], ['Jan 31', 56], ['Feb 7', 62], ['Feb 14', 54], ['Feb 21', 78], ['Feb 28', 96], ['Mar 7', 126]], weekMax: 150, weekTotal: '512h 30m this term',
    events: [['Held', '23'], ['Closed', '21'], ['Waiting to close', '2'], ['Check-ins', '612'], ['Average turnout', '27']],
    money: { billed: '$6,380.00', paid: '$5,452.50', owed: '$927.50', overdueN: '3' }
  };
  // Typical's Service figures match the Service page's progress table (requirements.js PROG): [pct, done].
  var RC_SVC = { nw: [13, '2h'], kt: [15, '1h 30m'], en: [23, '3h 30m'], rc: [28, '2h 45m'], sg: [33, '5h'], gl: [40, '6h'], lp: [50, '5h'], jl: [56, '4h 30m'], ak: [63, '9h 30m'], mc: [80, '12h'], pr: [100, '15h'], df: [100, '15h'], hp: [110, '16h 30m'] };
  var RC_FIELDS = { email: 'Email', phone: 'Phone', bday: 'Birthday', major: 'Major', hometown: 'Hometown', grad: 'Graduation class' };
  var TDg = function (k, f) { return window.TD ? window.TD.get(k, f) : f; };
  function rcCard() { return TDg('reports.card', RC_TYPICAL); }
  var num = function (n) { return Number(n).toLocaleString('en-US'); };
  // What a member of this type owes for a requirement: { n, unit } or null (doesn't owe it).
  function rcTarget(q, type) {
    if (q.kind === 'Counter only') return { n: 0, unit: 'count' };
    var re = type === 'Potential New Member' ? /Potential New Member (\d+)(h|%)?/ : /Active (\d+)(h|%)?/, m = re.exec(q.t || '');
    return m ? { n: +m[1], unit: m[2] === 'h' ? 'h' : m[2] === '%' ? 'pct' : 'count' } : null;
  }
  function rcHash(i, j) { var a = ((i + 1) * 2654435761 + (j + 3) * 40503) >>> 0; a ^= a >>> 13; a = Math.imul(a, 1274126177) >>> 0; return (a >>> 0) % 1000 / 1000; }
  // Every member who owes something, against every requirement. A row: { m, cells: [{ fig, st, pct } | null], behind, owes }.
  function rcRows(c) {
    var ids = c.people || D.members.filter(function (m) { return m.type === 'Active' || m.type === 'Potential New Member'; }).map(function (m) { return m.id; });
    return ids.map(function (id, i) {
      var m = D.member(id), behind = 0, allMet = true;
      var cells = c.reqs.map(function (q, j) {
        var tg = rcTarget(q, m.type); if (!tg) return null;
        if (q.noneYet) return { fig: 'No events yet', st: 'pace', pct: 0 }; // no counted events this term yet: On pace, never "0 of 0"
        if (tg.unit === 'count' && q.kind === 'Counter only') return { fig: String(Math.floor(rcHash(i, j) * 6)), st: 'count' };
        var pct = Math.round(rcHash(i, j) * 125), fig;
        if (q.k === 'Service' && !c.people && RC_SVC[id]) pct = RC_SVC[id][0];
        if (!q.behind) pct = Math.max(pct, 50); // a requirement no one is behind on stays that way in every row
        if (tg.unit === 'h') { var h = Math.round(pct / 100 * tg.n * 4) / 4; fig = (q.k === 'Service' && !c.people && RC_SVC[id] ? RC_SVC[id][1] : fmtH(h)) + ' of ' + tg.n + 'h'; }
        else if (tg.unit === 'pct') { var at = Math.min(Math.round(pct / 100 * 4), 4); pct = at * 25; fig = at + ' of 4 attended'; }
        else fig = Math.round(pct / 100 * tg.n) + ' of ' + tg.n;
        var st = pct >= 100 ? 'met' : pct >= 44 ? 'pace' : tg.unit === 'pct' && pct === 0 ? 'cant' : 'behind';
        if (st === 'behind' || st === 'cant') behind++;
        if (st !== 'met') allMet = false;
        return { fig: fig, st: st, pct: pct };
      });
      return { m: m, cells: cells, behind: behind, allMet: allMet, owes: [0, 0, 0, 40, 85, 0, 120, 0, 55][i % 9] };
    });
  }
  // Components › Chapter progress row: the requirement, the chapter's total, a bar split by members, then the counts.
  function rcReqRow(q) {
    var top = '<div class="prog-top"><span class="row-title">' + esc(q.k) + '</span><span class="t-small muted tnum">' + esc(q.total) + '</span></div>';
    if (q.kind === 'Counter only') return '<a href="#" class="row row-link rc-req" data-act="rsm:reports:tab=progress|sort=' + esc(q.k) + '"><div class="row-main"><div class="prog-top"><span class="row-title">' + esc(q.k) + '</span></div>' + '<div class="prog-bot" style="margin-top:4px"><span>' + esc(q.total) + '</span></div></div>' + I('chevron-right', 16, 'chev') + '</a>';
    var bad = q.behind || 0, cant = q.cant || 0, good = q.owe - bad, gp = q.owe ? good / q.owe * 100 : 0;
    var aria = q.k + ': of ' + num(q.owe) + ' members, ' + num(q.met) + ' met, ' + num(good - q.met) + ' on pace, ' + num(bad) + ' behind';
    var bar = '<div class="cp-bar" role="img" aria-label="' + esc(aria) + '">' + (good ? '<i class="g" style="width:' + gp.toFixed(2) + '%"></i>' : '') + (bad ? '<i class="r" style="width:' + (100 - gp).toFixed(2) + '%"></i>' : '') + '</div>';
    var right = bad ? '<span class="need bad">' + num(bad) + ' behind' + (cant ? ' · ' + num(cant) + ' can’t meet' : '') + '</span>' : '<span class="need">No one behind</span>';
    return '<a href="#" class="row row-link rc-req" data-act="rsm:reports:tab=progress|sort=' + esc(q.k) + '"><div class="row-main">' + top + bar + '<div class="prog-bot"><span>' + num(q.met) + ' met · ' + num(good - q.met) + ' on pace</span>' + right + '</div></div>' + I('chevron-right', 16, 'chev') + '</a>';
  }
  function rcSum(title, rows, extra) {
    return U.box({ title: title, body: rows.map(function (r) { return '<div class="sum-row"><span class="k">' + r[0] + '</span><span class="' + (r[2] || '') + '">' + r[1] + '</span></div>'; }).join('') + (extra || '') });
  }
  function rcLinkRow(text, act) { return '<a href="#" class="row row-link rc-more" ' + (act.indexOf('go:') === 0 ? 'data-go="' + act.slice(3) : 'data-act="' + act) + '"><div class="row-main"><span class="link-text">' + esc(text) + '</span></div>' + I('chevron-right', 16, 'chev') + '</a>'; }
  function rcCopy(ctx, n, phoneRow) {
    var a = U.btn('Copy emails', { size: phoneRow ? 'lg' : 'sm', icon: 'copy', cls: phoneRow ? 'grow' : '', act: 'toast:Copied ' + num(n) + ' emails.' }), b = U.btn('Copy phones', { size: phoneRow ? 'lg' : 'sm', icon: 'copy', cls: phoneRow ? 'grow' : '', act: 'toast:Copied ' + num(n) + ' phone numbers.' });
    return phoneRow ? '<div class="row rc-copy">' + a + b + '</div>' : '<span class="btn-row rc-copy-h">' + a + b + '</span>';
  }
  function rcProfiles() {
    var base = window.MB_BASE ? window.MB_BASE() : { missing: {}, bounce: {}, email: {}, table: [] };
    var missing = TDg('members.missing', base.missing) || {}, bounce = TDg('members.bounce', base.bounce) || {}, email = TDg('members.email', base.email) || {}, table = TDg('members.table', base.table) || [];
    var last = {}; table.forEach(function (r) { last[r[0]] = r[3]; });
    var miss = Object.keys(missing).filter(function (id) { return D.member(id) && (missing[id] || []).length; }).map(function (id) { return { m: D.member(id), f: missing[id].map(function (k) { return RC_FIELDS[k] || k; }), last: last[id] || '–' }; });
    var bnc = Object.keys(bounce).filter(function (id) { return D.member(id); }).map(function (id, i) { var m = D.member(id); return { m: m, email: email[id] != null && email[id] !== '' ? email[id] : m.email || '', when: 'Mar ' + (3 + (i * 5) % 12) }; });
    var byField = {}; miss.forEach(function (x) { x.f.forEach(function (f) { byField[f] = (byField[f] || 0) + 1; }); });
    return { miss: miss, bounce: bnc, byField: Object.keys(byField).sort(function (a, b) { return byField[b] - byField[a]; }).map(function (f) { return [f, byField[f]]; }) };
  }
  var RC_TABS = [['overview', 'Overview'], ['progress', 'Member progress'], ['profiles', 'Profiles'], ['custom', 'Custom reports']];
  // st.tab: overview | progress | profiles | custom ; st.limited: an officer without money, member-details or download permissions ;
  // st.show: all | behind | pace | met ; st.sort: a requirement's name (least done first) ; st.loading
  S.reports = function (ctx, st) {
    st = st || {};
    var c = rcCard(), d = isD(ctx), t = ctx.size === 'tablet', p = isP(ctx), lim = !!st.limited, sz = bsz(ctx);
    // st.pctStart: the percentage requirement has no counted events this term yet. No average to show, and everyone who owes it is On pace.
    if (st.pctStart) c = Object.assign({}, c, { reqs: c.reqs.map(function (q) { return q.kind === 'Percentage of events' ? Object.assign({}, q, { noneYet: true, total: 'No events done yet', met: 0, behind: 0, cant: 0 }) : q; }) });
    var tabs = RC_TABS.filter(function (x) { return !(lim && x[0] === 'profiles'); }), tab = st.tab && tabs.some(function (x) { return x[0] === st.tab; }) ? st.tab : 'overview';
    var noReqs = !c.reqs.length;
    // Header actions: Download CSV (with "Download CSVs") on Member progress and Profiles; New report on Custom reports.
    var csvName = tab === 'progress' ? 'member-progress-spring-2027.csv' : 'profiles-to-fix-2027-03-15.csv';
    var act = '';
    if ((tab === 'progress' || tab === 'profiles') && !lim && !(tab === 'progress' && noReqs)) act = p ? U.btn('', { v: 'icon', icon: 'download', aria: 'Download CSV', size: 'lg', act: 'toast:Downloaded ' + csvName + '.' }) : U.btn('Download CSV', { icon: 'download', size: 'lg', act: 'toast:Downloaded ' + csvName + '.' });
    if (tab === 'custom') act = headAction(ctx, 'New report', 'plus', 'report');
    var hd = '<div class="ph c">' + SCR.termTitle(ctx, 'Reports', { next: false }) + (act ? '<div class="btn-row ph-acts">' + act + '</div>' : '') + '</div>' +
      '<div class="bleed">' + U.tabs(tabs.map(function (x) { return { t: x[1], cur: x[0] === tab, act: 'rsm:reports:tab=' + x[0] + '|sort=|show=' }; })) + '</div>' + (d ? '' : '<div style="height:16px"></div>');
    var body;
    var rows = noReqs ? [] : rcRows(c);
    if (tab === 'overview') {
      var money = c.money ? TDg('money.sum', null) || c.money : null;
      var reqBox = noReqs ? U.box({ title: 'Requirements', body: U.empty({ icon: 'clipboard-list', title: 'No requirements yet', text: 'Each requirement shows here with how the chapter is doing.', btn: lim ? '' : U.btn('Set requirements', { size: sz, go: 'requirements' }) }) })
        : U.box({ title: 'Requirements', counter: c.reqs.length, aside: esc(c.week), body: c.reqs.map(rcReqRow).join('') });
      var behindRows = rows.filter(function (r) { return r.behind; }).sort(function (a, b) { return b.behind - a.behind || (U.name(a.m) < U.name(b.m) ? -1 : 1); }).slice(0, p ? 5 : 8);
      var whoBox = noReqs ? '' : U.box({ cls: 'rc-who', title: 'Who’s behind', counter: num(c.behind), aside: c.behind && !p ? rcCopy(ctx, c.behind) : '', body: !c.behind ? U.emptyRow('No one is behind.') : (p ? rcCopy(ctx, c.behind, true) : '') + behindRows.map(function (r) {
        var on = c.reqs.filter(function (q, j) { var x = r.cells[j]; return x && (x.st === 'behind' || x.st === 'cant'); }).map(function (q) { return q.k; });
        var lbls = on.slice(0, 3).map(function (k) { return U.reqLbl(k); }).join('') + (on.length > 3 ? '<span class="lbl" title="' + esc(on.slice(3).join(', ')) + '">+' + (on.length - 3) + '</span>' : '');
        return U.row({ link: true, go: 'profile:' + r.m.id, lead: U.av(r.m, 32), title: esc(U.name(r.m)), meta: esc(r.m.type) + ' · Behind on ' + r.behind, extra: '<div class="labels row-labels">' + lbls + '</div>' });
      }).join('') + rcLinkRow('See all ' + num(c.behind) + ' in Member progress', 'rsm:reports:tab=progress|show=behind') });
      var Wc = { phone: 326, tablet: 592, desktop: 656 }[ctx.size];
      var weekBox = noReqs ? '' : U.box({ title: 'Credit by week', aside: esc(c.weekTotal), body: '<div class="rp-pick rc-pick">' + U.field({ label: 'Requirement', inp: { value: 'Service', select: true } }) + '</div>' + lineChart(ctx, null, { data: c.weeks, W: Wc, max: c.weekMax, unit: 'h', name: 'Service hours by week' }) });
      var standing = rcSum(c.term, [['Members', num(c.members)], ['Behind on something', num(c.behind), c.behind ? 'danger-text strong' : ''], ['On pace', num(c.pace)], ['Met everything', num(c.met)]]);
      var events = rcSum('Events', c.events);
      var moneyBox = lim || !money ? '' : rcSum('Money', [['Billed', money.billed], ['Paid', money.paid], ['Still owed', money.owed, 'strong'], ['Overdue', money.overdueN + ' members']], rcLinkRow('See who owes what', 'go:money'));
      var pr = rcProfiles();
      var profBox = lim ? '' : rcSum('Profiles', [['Missing fields', pr.miss.length + ' members'], ['Email bounces', pr.bounce.length + ' members']], rcLinkRow('See who', 'rsm:reports:tab=profiles'));
      if (st.loading) {
        var sk = function (title) { return U.box({ title: title, body: U.skelRows(4) }); };
        reqBox = sk('Requirements'); whoBox = sk('Who’s behind'); weekBox = ''; standing = sk(c.term); events = sk('Events'); moneyBox = lim ? '' : sk('Money'); profBox = lim ? '' : sk('Profiles');
      }
      var pair = function (a, b) { return a && b ? '<div class="rc-pair">' + a + b + '</div>' : a + b; };
      if (d) body = '<div class="sumcols"><div class="sum-main"><div class="stack">' + reqBox + whoBox + weekBox + '</div></div><aside class="sum-side" aria-label="Chapter figures">' + standing + events + moneyBox + profBox + '</aside></div>';
      else if (t) body = '<div class="stack">' + pair(standing, events) + reqBox + whoBox + pair(moneyBox, profBox) + weekBox + '</div>';
      else body = '<div class="stack">' + standing + reqBox + whoBox + events + moneyBox + profBox + weekBox + '</div>';
    } else if (tab === 'progress') {
      var show = st.show || 'all', counts = { all: c.members, behind: c.behind, pace: c.pace, met: c.met };
      var showSel = U.input({ value: { all: 'Everyone', behind: 'Behind on something', pace: 'On pace', met: 'Met everything' }[show] + ' (' + num(counts[show]) + ')', select: true, style: 'flex:none;width:' + (d ? 220 : 240) + 'px', aria: 'Show' });
      // The search row stays on its own line under the header: the term and four tabs fill the header row.
      var search = '<div class="rc-search"><div class="searchrow">' + U.input({ icon: 'search', ph: 'Search members' }) + (p ? '<button type="button" class="btn" data-act="filter">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (show !== 'all' ? U.counter(1) : '') + '</button>' :
        showSel + U.input({ value: 'All account types', select: true, style: 'flex:none;width:180px', aria: 'Account type' })) + '</div></div>' +
        (p && show !== 'all' ? '<div class="chips"><button type="button" class="chip" aria-label="Remove filter: Show Behind on something" data-act="rsm:reports:show=">Show <b>Behind on something</b>' + I('x', 16) + '</button><a href="#" data-act="rsm:reports:show=">Clear filters</a></div>' : '');
      var line = noReqs ? '' : '<p class="t-small muted rq-sum">' + num(c.members) + ' members · <span class="danger-text strong">' + num(c.behind) + ' behind on something</span> · ' + num(c.met) + ' met everything</p>';
      if (noReqs) body = search + U.box({ body: U.empty({ icon: 'clipboard-list', title: 'No requirements yet', text: 'Each member’s progress shows here once requirements are set.' }) });
      else {
        var list = rows.filter(function (r) { return show === 'behind' ? r.behind : show === 'met' ? r.allMet : show === 'pace' ? !r.behind && !r.allMet : true; });
        var si = c.reqs.map(function (q) { return q.k; }).indexOf(st.sort);
        list.sort(si >= 0 ? function (a, b) { var x = a.cells[si], y = b.cells[si]; return (x ? x.pct || 0 : 999) - (y ? y.pct || 0 : 999); } : function (a, b) { return b.behind - a.behind || (U.name(a.m) < U.name(b.m) ? -1 : 1); });
        var th = function (text, on, cls, act) { return '<th' + (cls ? ' class="' + cls + '"' : '') + '><button class="sort' + (on ? ' on' : '') + '" type="button"' + (act ? ' data-act="' + act + '"' : '') + '>' + esc(text) + ' ' + I(on ? (cls && cls.indexOf('r') >= 0 && si < 0 ? 'arrow-down' : 'arrow-up') : 'arrow-up-down', 16) + '</button></th>'; };
        var money2 = !lim;
        var headH = th('Member', false, 'sticky-col') + th('Behind on', si < 0, 'r', 'rsm:reports:sort=') + c.reqs.map(function (q) { return th(q.k, q.k === st.sort, 'nw', 'rsm:reports:sort=' + q.k); }).join('') + (money2 ? th('Owes', false, 'r') : '') + (d ? th('Account type', false) : '');
        var stTxt = { behind: '<span class="rc-st bad">Behind</span>', cant: '<span class="rc-st bad">Can’t meet</span>', pace: '<span class="rc-st">On pace</span>', met: '<span class="rc-st met">' + I('check', 12) + 'Met</span>' };
        var tr = list.slice(0, d ? 12 : 10).map(function (r) {
          return '<tr class="link" data-go="profile:' + r.m.id + '"><td class="sticky-col' + (d ? ' nw' : '') + '"><span class="who">' + U.av(r.m, 24) + '<span class="strong">' + esc(U.name(r.m)) + '</span></span>' + (d ? '' : '<div class="t-small muted rq-ty">' + esc(r.m.type) + '</div>') + '</td>' +
            '<td class="r tnum' + (r.behind ? ' danger-text strong' : '') + '">' + (r.behind || '<span class="muted">–</span>') + '</td>' +
            r.cells.map(function (x, j) { return x ? '<td class="nw rc-cell"><div class="tnum">' + esc(x.fig) + '</div>' + (stTxt[x.st] || '') + '</td>' : '<td><span class="muted" aria-label="Doesn’t owe ' + esc(c.reqs[j].k) + '">–</span></td>'; }).join('') +
            (money2 ? '<td class="r tnum">$' + r.owes.toFixed(2) + '</td>' : '') + (d ? '<td class="nw">' + esc(r.m.type) + '</td>' : '') + '</tr>';
        }).join('');
        var tot = '<tr class="tot"><td class="sticky-col strong">Chapter</td><td></td>' + c.reqs.map(function (q) { return q.noneYet ? '<td class="nw"><span class="muted">–</span></td>' : '<td class="tnum strong nw">' + esc(q.sum || '') + '</td>'; }).join('') + (money2 ? '<td class="r tnum strong">' + esc((c.money && (TDg('money.sum', null) || c.money).owed) || '') + '</td>' : '') + (d ? '<td></td>' : '') + '</tr>';
        var n = counts[show];
        var tbl = '<div style="position:relative"><div class="tbl-wrap"><table class="tbl rc-tbl"><thead><tr>' + headH + '</tr></thead><tbody>' + tr + tot + '</tbody></table></div>' + (p ? '<span class="fade-edge"></span>' : '') + '</div>';
        var boxH = U.box({ head: '<h2 class="t-section">' + num(n) + ' members</h2>', aside: n && !p ? rcCopy(ctx, n) : '', body: (p && n ? rcCopy(ctx, n, true) : '') + (list.length ? tbl : U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: sz, act: 'rsm:reports:show=' }) })) });
        body = search + line + boxH; // every member on one page (How a list loads more, rule A)
      }
    } else if (tab === 'profiles') {
      var pf = rcProfiles(), fix = '<a href="#" data-go="members">Fix in Membership</a>';
      var showF = '<span class="t-small muted">Show</span>' + U.input({ value: 'Any field (' + pf.miss.length + ')', select: true, style: 'flex:none;width:160px', aria: 'Show' });
      var missBody;
      if (!pf.miss.length) missBody = U.emptyRow('Every profile has the fields your chapter asks for.');
      else if (d) missBody = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sticky-col">Member</th><th>Missing</th><th>Account type</th><th>Last signed in</th></tr></thead><tbody>' + pf.miss.slice(0, 10).map(function (x) {
        return '<tr class="link" data-go="profile:' + x.m.id + '"><td class="sticky-col nw"><span class="who">' + U.av(x.m, 24) + '<span class="strong">' + esc(U.name(x.m)) + '</span></span></td><td>' + esc(x.f.join(', ')) + '</td><td class="nw">' + esc(x.m.type) + '</td><td class="nw">' + esc(x.last) + '</td></tr>'; }).join('') + '</tbody></table></div>';
      else missBody = '<div class="row rc-show"><span class="t-small muted">Show</span>' + U.input({ value: 'Any field (' + pf.miss.length + ')', select: true, style: 'flex:1', aria: 'Show' }) + '</div>' + pf.miss.slice(0, 10).map(function (x) { return U.row({ link: true, go: 'profile:' + x.m.id, lead: U.av(x.m, 32), title: '<span class="strong">' + esc(U.name(x.m)) + '</span>', meta: 'Missing: ' + esc(x.f.join(', ')) }); }).join('');
      if (pf.miss.length > 10) missBody += rcLinkRow('Show all ' + pf.miss.length, 'toast:Showing all ' + pf.miss.length + '.');
      var bBody;
      if (!pf.bounce.length) bBody = U.emptyRow('No emails are bouncing.');
      else if (d) bBody = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sticky-col">Member</th><th>Email</th><th>Bounced</th><th>Account type</th></tr></thead><tbody>' + pf.bounce.slice(0, 10).map(function (x) {
        return '<tr class="link" data-go="profile:' + x.m.id + '"><td class="sticky-col nw"><span class="who">' + U.av(x.m, 24) + '<span class="strong">' + esc(U.name(x.m)) + '</span></span></td><td class="rc-mail">' + esc(x.email) + '</td><td class="nw">' + esc(x.when) + '</td><td class="nw">' + esc(x.m.type) + '</td></tr>'; }).join('') + '</tbody></table></div>';
      else bBody = pf.bounce.slice(0, 10).map(function (x) { return U.row({ link: true, go: 'profile:' + x.m.id, lead: U.av(x.m, 32), title: '<span class="strong">' + esc(U.name(x.m)) + '</span>', meta: '<span class="rc-mail">' + esc(x.email) + '</span>', extra: '<div class="t-small danger-text">Bounced ' + esc(x.when) + '</div>' }); }).join('');
      if (pf.bounce.length > 10) bBody += rcLinkRow('Show all ' + pf.bounce.length, 'toast:Showing all ' + pf.bounce.length + '.');
      body = '<div class="stack">' + U.box({ title: 'Missing fields', counter: pf.miss.length, aside: pf.miss.length ? (d ? showF + fix : fix) : '', body: missBody }) + U.box({ title: 'Email bounces', counter: pf.bounce.length, aside: pf.bounce.length ? fix : '', body: bBody }) + '</div>';
    } else {
      var ready = [['Attendance across events', 'Who came to each event this term'], ['Who owes what', 'Dues, fees and store orders not paid'], ['Member details', 'Contact details and profile fields you can see']].filter(function (r) { return !(lim && r[0] === 'Who owes what'); });
      // Attendance across events opens its own page, now and once the report view exists; the other two open in the report view.
      // Saved reports (Kingsley, 2026-12-17: whoever saves one chooses private or shared): [name, kind, saved by ('' = you), date, shared].
      // st.admin: the viewer is an admin (they get the "…" on others' shared reports); st.menu: the row whose menu is open.
      var saved = TDg('reports.saved', SAVED_REPORTS);
      body = '<div class="stack">' + U.box({ title: 'Ready-made', body: ready.map(function (r) { return U.row({ title: r[0], meta: r[1], link: true, go: r[0] === 'Attendance across events' ? 'report-attendance' : 'report' }); }).join('') }) +
        U.box({ title: 'Saved reports', counter: saved.length, cls: st.menu != null && st.menu !== '' ? 'ev-ovf' : '', body: saved.length ? saved.map(function (r, i) { return savedRow(ctx, st, r, i); }).join('') : U.emptyRow('No saved reports yet.') }) + '</div>';
    }
    return { nav: 'reports', width: tab === 'custom' ? '' : 'full', body: hd + body, overlay: tab === 'custom' ? savedOverlay(ctx, st) : '', toast: st.toast };
  };
  var SAVED_REPORTS = [['Hours by member', 'Credit', 'Priya Raman', 'Mar 12', true], ['Chapter meetings by week', 'Events', '', 'Mar 8', true], ['My follow-ups', 'Members', '', 'Mar 6', false], ['Spring dues paid', 'Money', 'Marcus Brown', 'Feb 27', true]];
  function savedRow(ctx, st, r, i) {
    var mine = !r[2], who = r[4] ? 'Shared by ' + (mine ? 'you' : r[2]) : 'Only you';
    var lead = '<span class="rp-who-ic" role="img" aria-label="' + (r[4] ? 'Shared' : 'Private') + '">' + I(r[4] ? 'users' : 'lock', 16) + '</span>';
    var more = '';
    // The "…" only where its viewer can change the report: their own, and every shared one for admins. Nothing is drawn disabled.
    if (mine || (r[4] && st.admin)) {
      var open = st.menu != null && st.menu !== '' && String(st.menu) === String(i);
      var items = [{ t: 'Rename…', icon: 'pencil', act: 'rsm:reports:menu=|overlay=rename|which=' + i }];
      if (mine) items.push(r[4] ? { t: 'Make private', icon: 'lock', act: 'rsm:reports:menu=|toast=Only you can see it now.' } : { t: 'Share with report viewers', icon: 'users', act: 'rsm:reports:menu=|toast=Shared. Everyone with View reports can see it.' });
      items.push('-', { t: 'Delete…', icon: 'trash-2', danger: true, act: 'rsm:reports:menu=|overlay=delete|which=' + i });
      var menuHtml = open ? '<div class="popover menu open-in" role="menu" aria-label="More for ' + esc(r[0]) + '">' + items.map(function (it) {
        return it === '-' ? '<div class="menu-div" role="separator"></div>' : '<a href="#" class="menu-item' + (it.danger ? ' danger' : '') + '" role="menuitem" data-act="' + it.act + '">' + I(it.icon, 16) + esc(it.t) + '</a>';
      }).join('') + '</div>' : '';
      more = '<span class="menu-anchor r">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + r[0], size: bsz(ctx), act: 'rs:reports:menu:' + (open ? '' : i) }) + menuHtml + '</span>';
    }
    return '<div class="row row-link rp-saved" data-act="rsm:report:nodate=false|' + (r[0] === 'Chapter meetings by week' ? 'report=events|view=line' : 'report=credit|view=table') + '">' + lead + '<div class="row-main"><div class="row-title">' + esc(r[0]) + '</div><div class="row-meta">' + esc(r[1] + ' · ' + who + ' · ' + r[3]) + '</div></div>' + more + '</div>';
  }
  function savedOverlay(ctx, st) {
    var saved = TDg('reports.saved', SAVED_REPORTS), r = saved[+st.which || 0];
    if (!r || !st.overlay) return '';
    var d = isD(ctx);
    if (st.overlay === 'rename') {
      var empty = !!st.err;
      return SCR.modal(ctx, { title: 'Rename report', body: U.field({ label: 'Name', inp: { value: empty ? '' : r[0], state: empty ? 'error' : 'focus' }, err: empty ? 'Enter a name for the report.' : '' }),
        foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Rename', { v: 'primary', act: 'rsm:reports:overlay=|toast=Renamed.' }) : U.btn('Rename', { v: 'primary', size: 'lg', act: 'rsm:reports:overlay=|toast=Renamed.' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
    }
    if (st.overlay === 'delete') {
      var text = !r[4] ? 'This can’t be undone.' : r[2] ? esc(r[2]) + ' saved it, and everyone with View reports loses it. This can’t be undone.' : 'Everyone with View reports loses it. This can’t be undone.';
      var del = U.btn('Delete report', { v: 'danger', size: d ? '' : 'lg', act: 'rsm:reports:overlay=|toast=Report deleted.' });
      return SCR.modal(ctx, { title: 'Delete ' + r[0] + '?', body: '<p>' + text + '</p>', foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + del : del + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
    }
    return '';
  }
  var HOURS = [41, 36.5, 31, 28, 25, 22, 18.5, 12];
  var WEEKS0 = [['Jan 24', 38], ['Jan 31', 41], ['Feb 7', 36], ['Feb 14', 44], ['Feb 21', 40], ['Feb 28', 47], ['Mar 7', 43], ['Mar 14', 45]];
  // A week's whole span from its Sunday, "Mar 7 – 13" or "Mar 28 – Apr 3": the tooltip and the hidden table (the axis has the Sunday alone).
  function weekSpan(sunday) {
    var a = new Date(sunday + ', 2027'), b = new Date(a); b.setDate(a.getDate() + 6);
    return sunday + ' – ' + (a.getMonth() === b.getMonth() ? '' : b.toLocaleString('en-US', { month: 'short' }) + ' ') + b.getDate();
  }
  function fmtH(h) { var w = Math.floor(h), m = Math.round((h - w) * 60); return w + 'h' + (m ? ' ' + m + 'm' : ''); }
  var HOURS20 = [41, 36.5, 31, 28, 25, 22, 18.5, 17, 16, 15.5, 14, 13, 12.5, 12, 11, 10, 9.5, 8, 7, 6];
  function barChart(ctx) {
    var ms = D.members.slice(0, 20), max = HOURS20[0], HOURS = HOURS20;
    return '<div class="rp-bars" role="img" aria-label="Hours by member, 52 members, highest ' + esc(U.name(ms[0])) + ', 41 hours">' + ms.map(function (m, i) {
      return '<div class="rp-bar" tabindex="-1"><span class="rp-lab">' + esc(U.name(m)) + '</span><span class="rp-track"><i style="width:calc((100% - 64px) * ' + (HOURS[i] / max).toFixed(3) + ')"></i><b class="tnum">' + fmtH(HOURS[i]) + '</b></span></div>';
    }).join('') + '</div><p class="t-small muted" style="padding:0 16px 12px">Showing the 20 largest of 52. The table has them all.</p>';
  }
  function eventBars(rows) {
    var r = rows.slice().sort(function (a, b) { return b[2] - a[2]; }), max = r[0][2];
    return '<div class="rp-bars" role="img" aria-label="Attended by event, ' + r.length + ' events, highest ' + r[0][0] + ', ' + max + '">' + r.map(function (e) {
      return '<div class="rp-bar" tabindex="-1"><span class="rp-lab">' + e[0] + '</span><span class="rp-track"><i style="width:calc((100% - 64px) * ' + (e[2] / max).toFixed(3) + ')"></i><b class="tnum">' + e[2] + '</b></span></div>';
    }).join('') + '</div>';
  }
  // o (optional, the report card's Credit by week): { data: [[label, value]], W, max, name, unit }.
  function lineChart(ctx, tip, o) {
    o = o || {};
    var WEEKS = o.data || WEEKS0, u = o.unit || '', nm = o.name || 'Attended by week', top = WEEKS.reduce(function (a, b) { return b[1] > a[1] ? b : a; }, ['', -1]);
    var W = o.W || { phone: 326, tablet: 638, desktop: 946 }[ctx.size], H = ctx.size === 'phone' ? 240 : 320, L = 36, R = 40, T = 12, B = 28;
    var max = o.max || 50, x = function (i) { return L + (W - L - R) * i / (WEEKS.length - 1); }, y = function (v) { return T + (H - T - B) * (1 - v / max); };
    var grid = [0, 1, 2, 3, 4, 5].map(function (k) { var v = max * k / 5; return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="rp-grid"/><text x="' + (L - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end" class="rp-ax">' + v + '</text>'; }).join('');
    var step = ctx.size === 'phone' ? 2 : 1;
    var xl = WEEKS.map(function (w, i) { return i % step ? '' : '<text x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle" class="rp-ax">' + w[0] + '</text>'; }).join('');
    var pts = WEEKS.map(function (w, i) { return x(i).toFixed(1) + ',' + y(w[1]).toFixed(1); }).join(' ');
    var last = WEEKS.length - 1;
    var tipH = tip != null ? '<line x1="' + x(tip) + '" x2="' + x(tip) + '" y1="' + T + '" y2="' + (H - B) + '" class="rp-cross"/>' : '';
    var svg = '<svg class="rp-line" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(nm + ', ' + WEEKS.length + ' weeks, highest ' + weekSpan(top[0]) + ', ' + top[1] + u) + '">' + grid + xl + tipH + '<polyline points="' + pts + '" class="rp-path"/><circle cx="' + x(last) + '" cy="' + y(WEEKS[last][1]) + '" r="4" class="rp-dot"/><text x="' + (x(last) + 8) + '" y="' + (y(WEEKS[last][1]) + 4) + '" class="rp-val">' + WEEKS[last][1] + u + '</text>' + (tip != null ? '<circle cx="' + x(tip) + '" cy="' + y(WEEKS[tip][1]) + '" r="4" class="rp-dot"/>' : '') + '</svg>';
    var tipBox = tip != null ? '<div class="tip rp-tip" style="left:calc(16px + ' + (x(tip) / W * 100).toFixed(2) + '%);top:' + (y(WEEKS[tip][1]) < 48 ? y(WEEKS[tip][1]) + 28 : y(WEEKS[tip][1]) - 22) + 'px"><b class="tnum">' + WEEKS[tip][1] + '</b> · ' + weekSpan(WEEKS[tip][0]) + '</div>' : '';
    return '<div class="rp-chart">' + svg + tipBox + '</div><table class="sr-only"><caption>' + esc(nm) + '</caption><tr><th>Week</th><th>' + (u ? 'Hours' : 'Attended') + '</th></tr>' + WEEKS.map(function (w) { return '<tr><td>' + weekSpan(w[0]) + '</td><td>' + w[1] + '</td></tr>'; }).join('') + '</table>';
  }
  // st.report: credit | events ; st.nodate: an Events report without its Date column ; st.view: table | bar | line (or 0-2) ; st.overlay: columns | save ; st.loading ; st.empty ; st.nonum ; st.tip
  S.report = function (ctx, st) {
    st = st || {};
    var views = ['table', 'bar', 'line'], view = isNaN(+st.view) ? (st.view || 'table') : views[+st.view];
    var ev = st.report === 'events' || view === 'line', d = isD(ctx);
    // The Events report's rows, newest first: one chapter meeting a week.
    var EV = WEEKS0.map(function (w, i) { return ['Chapter meeting ' + (i + 1), w[0], w[1]]; }).reverse();
    var name = st.fresh ? 'New report' : ev ? 'Chapter meetings by week' : 'Hours by member';
    var hid = !!st.sumHidden;
    // A saved report: who it's for under the title. Someone else's shared report (st.other) is changed only by its saver and admins
    // (st.admin), so anyone else gets "Save as a copy" (Kingsley, 2026-12-17).
    var copy = st.other && !st.admin, saveLbl = st.fresh ? 'Save' : copy ? 'Save as a copy' : 'Save changes', saveOv = copy ? 'copy' : 'save';
    var who = st.fresh ? null : '<span class="rp-who">' + I(st.other || st.shared ? 'users' : 'lock', 16) + '<span>' + (st.other ? 'Shared by Priya Raman · Mar 12' : st.shared ? 'Shared by you · Mar 8' : 'Only you') + '</span></span>';
    var actions = d ? '<div class="btn-row">' + SCR.hideSummaryBtn(ctx, hid, 'rs:report:sumHidden:' + !hid) + U.btn(saveLbl, { v: 'primary', size: 'lg', act: 'rs:report:overlay:' + saveOv }) + '</div>' : '';
    var selects = '<div class="rp-sets">' + U.field({ label: 'Report on', inp: { value: ev ? 'Events' : 'Credit', select: true } }) + U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true } }) + '</div>';
    // Credit has no date column, so its Line is disabled, with the reason under the control.
    var viewSeg = U.segs([['Table', 'table'], ['Bar', 'chart-bar', '', st.nonum], ['Line', 'chart-line', '', st.nonum || !ev || st.nodate]], views.indexOf(view), { act: 'rs:report:view', aria: 'View', alwaysIcon: true });
    var colsOpen = st.overlay === 'columns' && !isP(ctx);
    var cols = ev ? [['Event', true], ['Date', !st.nodate], ['Attended', true]] : [['Member', true], ['Requirement', true], ['Hours', true], ['Events', true], ['PNM class', false], ['Position', false]];
    var colList = cols.map(function (c, i) { return '<div class="rp-col">' + U.check(c[1], c[0]) + '<span class="grow"></span>' + U.btn('', { v: 'icon', icon: 'arrow-up', aria: 'Move ' + c[0] + ' up', size: isD(ctx) ? 'md' : 'lg', disabled: i === 0 }) + U.btn('', { v: 'icon', icon: 'arrow-down', aria: 'Move ' + c[0] + ' down', size: isD(ctx) ? 'md' : 'lg', disabled: i === cols.length - 1 }) + '</div>'; }).join('') + '<p class="t-small muted" style="margin-top:8px">Only columns you’re allowed to see are listed.</p>';
    // Tablet and desktop: Columns opens a 360px popover under its button, with no Done (changes apply as they're made).
    var colsBtn = '<span class="sel-anchor"><button type="button" class="btn' + (d ? '' : ' lg') + '" aria-expanded="' + colsOpen + '" data-act="rs:report:overlay:' + (colsOpen ? '' : 'columns') + '">' + I('list-checks', 16) + '<span>Columns</span>' + U.counter(ev ? (st.nodate ? 2 : 3) : 4) + '</button>' +
      (colsOpen ? '<div class="popover menu open-in rp-colpop" role="dialog" aria-label="Columns">' + colList + '</div>' : '') + '</span>';
    var filterBtn = '<button type="button" class="btn' + (d ? '' : ' lg') + '" data-act="filter">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (st.nofilter ? '' : U.counter(1)) + '</button>';
    // The chip's x and "Clear filters" take the filter off (Filter panel, filter chips and saved filters).
    var nf = !!st.nofilter;
    var chips = nf ? '' : '<div class="chips"><button type="button" class="chip" aria-label="Remove filter: ' + (ev ? 'Event contains Chapter meeting' : 'Requirement is Service') + '" data-act="rs:report:nofilter:true">' + (ev ? 'Event contains <b>Chapter meeting' : 'Requirement <b>Service') + '</b>' + I('x', 16) + '</button><a href="#" data-act="rs:report:nofilter:true">Clear filters</a></div>';
    var nonum = st.nonum || !ev || st.nodate ? '<p class="t-small muted" style="margin-top:8px">' + (st.nonum ? 'Add the Hours column to see a chart.' : ev ? 'Add the Date column to see a line chart.' : 'Credit reports have no dates, so there’s no line chart.') + '</p>' : '';
    if (st.leftOut) nonum += '<p class="t-small muted" style="margin-top:8px">1 column is left out because you can’t see it.</p>';
    var tools;
    if (isP(ctx)) {
      // Phones: the settings, Columns and Filter collapse into one summary row; Edit opens Report settings. The view switch stays pinned.
      tools = '<div class="rp-sum"><p class="t-small muted"><b>' + (ev ? 'Events' : 'Credit') + '</b> · Spring 2027 · ' + (ev ? (st.nodate ? 2 : 3) : 4) + ' columns' + (st.nofilter ? '' : ' · 1 filter') + '</p>' + U.btn('Edit', { size: 'lg', act: 'rs:report:overlay:settings' }) + '</div>' + chips +
        '<div class="rp-pin">' + viewSeg + nonum + '</div>';
      selects = '';
    } else tools = '<div class="rp-tools">' + colsBtn + filterBtn + '<span class="grow"></span>' + viewSeg + '</div>' + nonum + chips;
    var ms = people(8), box;
    if (st.loading) box = U.box({ head: '<h2 class="t-section">Rows</h2>', body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Member</th><th>Requirement</th><th class="r">Hours</th><th class="r">Events</th></tr></thead></table></div>' + U.skelRows(5) });
    else if (st.empty) box = U.box({ body: U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: bsz(ctx), act: 'rsm:report:empty=false|nofilter=true' }) }) });
    else if (ev && view === 'bar') box = U.box({ head: '<h2 class="t-section">8 rows</h2>', body: '<div class="rp-pick">' + U.field({ label: 'Bars show', inp: { value: 'Attended', select: true } }) + U.field({ label: 'For each', inp: { value: 'Event', select: true } }) + '</div>' + eventBars(EV) });
    else if (view === 'bar') box = U.box({ head: '<h2 class="t-section">Hours by member</h2>', aside: '52 rows', body: '<div class="rp-pick">' + U.field({ label: 'Bars show', inp: { value: 'Hours', select: true } }) + U.field({ label: 'For each', inp: { value: 'Member', select: true } }) + '</div>' + barChart(ctx) });
    else if (view === 'line') box = U.box({ head: '<h2 class="t-section">8 rows</h2>', body: '<div class="rp-pick">' + U.field({ label: 'The line shows', inp: { value: 'Attended', select: true } }) + U.field({ label: 'For each', inp: { value: 'Week', select: true } }) + '</div>' + lineChart(ctx, st.tip == null ? null : +st.tip) });
    else if (ev) box = U.box({ cls: 'rp-box', head: '<h2 class="t-section">8 rows</h2>', body: '<div class="tbl-wrap" style="position:relative"><table class="tbl rp-tbl"><thead><tr><th class="sticky-col">Event</th>' + (st.nodate ? '' : '<th>Date</th>') + '<th class="r">Attended</th></tr></thead><tbody>' + EV.map(function (e) { return '<tr><td class="sticky-col strong">' + e[0] + '</td>' + (st.nodate ? '' : '<td class="nw">' + e[1] + '</td>') + '<td class="r tnum">' + e[2] + '</td></tr>'; }).join('') + '<tr class="tot"><td class="sticky-col strong">Total</td>' + (st.nodate ? '' : '<td></td>') + '<td class="r tnum strong">334</td></tr></tbody></table></div>' });
    else {
      // Phones: the figures straight after Member; Requirement is left out, since the filter fixes it to Service.
      var rq = !isP(ctx);
      var tr = ms.map(function (m, i) { return '<tr><td class="sticky-col' + (rq ? ' nw' : '') + '"><span class="who">' + U.av(m, 24) + '<span class="strong">' + esc(U.name(m)) + '</span></span></td>' + (rq ? '<td>' + U.reqLbl('Service') + '</td>' : '') + '<td class="r tnum">' + fmtH(HOURS[i]) + '</td><td class="r tnum">' + [9, 8, 7, 6, 6, 5, 4, 3][i] + '</td></tr>'; }).join('');
      box = U.box({ cls: 'rp-box', head: '<h2 class="t-section">52 rows</h2>', body: '<div class="tbl-wrap" style="position:relative"><table class="tbl rp-tbl"><thead><tr><th class="sticky-col"><button class="sort" type="button">Member ' + I('arrow-up-down', 16) + '</button></th>' + (rq ? '<th>Requirement</th>' : '') + '<th class="r"><button class="sort on" type="button">Hours ' + I('arrow-down', 16) + '</button></th><th class="r">Events</th></tr></thead><tbody>' + tr + '<tr class="tot"><td class="sticky-col strong">Total</td>' + (rq ? '<td></td>' : '') + '<td class="r tnum strong">1,204h 30m</td><td class="r tnum strong">286</td></tr></tbody></table></div>' }) +
        ''; // 52 rows: all on one page (How a list loads more, rule A)
    }
    var overlay = '';
    if (st.overlay === 'save' || st.overlay === 'copy') {
      // Who can see it: "Only me" to start, so a working view never lands in everyone's list by accident (st.share: shared chosen).
      var sh = !!st.share, cp = st.overlay === 'copy', saved = sh ? 'Saved. Everyone with View reports can see it.' : 'Saved.';
      var whoF = '<div class="field" style="margin-top:16px"><div class="f-label"><span>Who can see it</span></div><div class="f-hint">They see it under Saved reports. Only you and admins can change, rename or delete it.</div><div class="radios" role="radiogroup" aria-label="Who can see it">' +
        U.radio(!sh, 'Only me', '', 'rs:report:share:false') + U.radio(sh, 'Everyone with View reports', '', 'rs:report:share:true') + '</div></div>';
      overlay = SCR.modal(ctx, { title: cp ? 'Save a copy' : 'Save report', body: U.field({ label: 'Name', inp: { value: cp ? 'Hours by member (copy)' : 'Credit, Mar 15', state: 'focus' } }) + whoF,
        foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Save report', { v: 'primary', act: 'toast:' + saved }) : U.btn('Save report', { v: 'primary', size: 'lg', act: 'toast:' + saved }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true });
    }
    if (isP(ctx) && (st.overlay === 'columns' || st.overlay === 'settings')) {
      var setBody = '<div class="rp-sets rp-sets-sheet">' + U.field({ label: 'Report on', inp: { value: ev ? 'Events' : 'Credit', select: true } }) + U.field({ label: 'Term', inp: { value: 'Spring 2027', select: true } }) + '</div>' +
        '<div class="field"><div class="f-label">Columns</div>' + colList + '</div><div class="field">' + filterBtn.replace('class="btn lg"', 'class="btn lg full"') + '</div>';
      overlay = SCR.sheet(ctx, { title: 'Report settings', body: setBody, foot: U.btn('Done', { v: 'primary', size: 'lg', cls: 'grow', act: 'close-overlay', attrs: { style: 'flex:1' } }) });
    }
    var bar = d ? null : U.btn(saveLbl, { v: 'primary', size: 'bar', cls: 'grow', act: 'rs:report:overlay:' + saveOv }) + U.btn('Download CSV', { size: 'bar', icon: 'download', act: 'toast:Downloaded.' });
    // Summary column (DESIGN.md › Page patterns › Summary column): the report's totals and Download CSV beside the results.
    var row = function (k, v) { return '<div class="sum-row"><span class="k">' + k + '</span><span class="tnum">' + v + '</span></div>'; };
    var sumBox = st.loading ? '' : U.box({ title: 'Totals', body: (st.empty ? row(ev ? 'Events' : 'Members', '0') : ev ? row('Events', '8') + row('Attended', '334') + row('Average', '42') + row('Highest', '47') : row('Members', '52') + row('Credit', '512h 30m') + row('Average', '9h 51m') + row('Highest', '41h')) +
      (d ? '<div class="sum-pad">' + U.btn('Download CSV', { icon: 'download', size: 'md', full: true, act: 'toast:Downloaded ' + (ev ? 'chapter-meetings-by-week' : 'hours-by-member') + '-2027-03-15.csv.' }) + '</div>' : '') });
    return { nav: 'reports', back: 'Reports', width: d ? 'full' : '', body: head(ctx, name, who, actions) + selects + (sumBox ? SCR.summaryCols(ctx, tools + box, [sumBox], hid) : tools + box), actionBar: bar, overlay: overlay, toast: st.toast };
  };

  /* ================= Reports › Attendance across events (DESIGN.md › Reports › Attendance across events) ================= */
  // Closed events in the range, newest first: [name, date, main requirement, event id for the header's link].
  var AT_EVENTS = [['Chapter meeting', 'Mar 14', 'Chapter meetings', 'e4'], ['Coffee social', 'Mar 10', 'Fellowship', 'p2'], ['Chapter meeting', 'Mar 7', 'Chapter meetings', 'e4'], ['Park cleanup at Balboa', 'Mar 6', 'Service', 'p3'],
    ['Leadership workshop', 'Mar 3', 'Leadership', 'e5'], ['Chapter meeting', 'Feb 28', 'Chapter meetings', 'e4'], ['Food bank sorting shift', 'Feb 27', 'Service', 'e2'], ['Beach cleanup at Mission Bay', 'Feb 20', 'Service', 'e1']];
  // One letter per cell: a Attended, n Didn't attend, x Excused, . blank (never signed up, or cancelled).
  var AT_GRID = ['aaaaa.aa', 'a.n.aaa.', 'aa.anan.', 'x..aaaa.', '.a.a..an', 'aaa.xa.a', 'n.a..aaa', 'a.ana..a', 'aa.aaa.n', '.na.a.a.'];
  var AT_CELL = { a: ['done', 'Attended'], n: ['', 'Didn’t attend'], x: ['', 'Excused'] };
  // st.req: a requirement chosen (Service) ; st.dates: dates changed (Feb 1 – Feb 28) ; st.empty: no closed events this term ;
  // st.nomatch: filters changed and nothing matches ; st.loading ; st.failed ; st.err: To before From ; st.overlay: filter (phones)
  S.attendanceReport = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), p = isP(ctx), sz = bsz(ctx);
    var req = st.req || '', dates = !!st.dates, changed = !!(req || dates);
    var csv = 'attendance-' + (req ? req.toLowerCase() + '-' : '') + '2027-01-26-to-2027-05-14.csv';
    var idx = [], evs = AT_EVENTS.filter(function (e, i) { var on = (!req || e[2] === req) && (!dates || e[1].indexOf('Feb') === 0); if (on) idx.push(i); return on; });
    var none = st.empty || st.nomatch || st.loading || st.failed;
    // Download CSV as on Member progress: the header's right end; a 40px icon button on phones. Not there while no events show.
    var dl = none ? '' : p ? U.btn('', { v: 'icon', icon: 'download', aria: 'Download CSV', size: 'lg', act: 'toast:Downloaded ' + csv + '.' }) : U.btn('Download CSV', { icon: 'download', size: 'lg', act: 'toast:Downloaded ' + csv + '.' });
    var hd = head(ctx, 'Attendance across events', null, dl ? '<div class="btn-row ph-acts">' + dl + '</div>' : '');
    // The Ledger's filter row with Requirement in place of Category: From, To (this term to start), Requirement.
    var from = dates ? 'Mon, Feb 1' : 'Tue, Jan 26', to = st.err ? 'Fri, Jan 15' : dates ? 'Sun, Feb 28' : 'Fri, May 14';
    var tools;
    if (!p) {
      tools = '<div class="mn-ltools' + (st.err ? ' at-err' : '') + '">' + U.field({ label: 'From', inp: { value: from } }) + U.field({ label: 'To', inp: { value: to, state: st.err ? 'error' : '' } }) + U.field({ label: 'Requirement', inp: { value: req || 'All requirements', select: true } }) + '</div>' +
        (st.err ? '<div class="f-err at-rowerr" role="alert">' + I('circle-alert', 16) + '<span>Choose a To date on or after the From date.</span></div>' : '');
    } else {
      var n = (req ? 1 : 0) + (dates ? 1 : 0);
      tools = '<div class="mn-ptools"><button type="button" class="btn lg" data-act="rs:report-attendance:overlay:filter">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + (n ? U.counter(n) : '') + '</button></div>' +
        (changed ? '<div class="chips">' + (dates ? '<button type="button" class="chip" aria-label="Remove filter: Dates Feb 1 – Feb 28" data-act="rsm:report-attendance:dates=|nomatch=">Dates <b>Feb 1 – Feb 28</b>' + I('x', 16) + '</button>' : '') +
          (req ? '<button type="button" class="chip" aria-label="Remove filter: Requirement ' + esc(req) + '" data-act="rsm:report-attendance:req=|nomatch=">Requirement <b>' + esc(req) + '</b>' + I('x', 16) + '</button>' : '') +
          '<a href="#" data-act="rsm:report-attendance:req=|dates=|nomatch=">Clear filters</a></div>' : '');
    }
    var box;
    var ms = people(10).slice().sort(function (a, b) { return U.name(a) < U.name(b) ? -1 : 1; });
    if (st.loading) box = U.box({ head: '<h2 class="t-section">Members</h2>', body: '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sticky-col">Member</th><th class="r">Attended</th></tr></thead></table></div>' + U.skelRows(5) });
    else if (st.failed) box = U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: sz, act: 'rs:report-attendance:failed:' }) + '</div>' });
    else if (st.empty) box = U.box({ body: U.empty({ icon: 'calendar-check', title: 'No closed events this term', text: 'Events show here once they’re closed. Change the dates to see earlier terms.' }) });
    else if (st.nomatch) box = U.box({ body: U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: sz, act: 'rsm:report-attendance:req=|dates=|nomatch=' }) }) });
    else {
      var rows = ms.map(function (m, i) { return { m: m, c: idx.map(function (j) { return AT_GRID[i % AT_GRID.length].charAt(j); }) }; }).filter(function (r) { return r.c.some(function (x) { return x !== '.'; }); });
      var cnt = function (cs) { var a = 0, e = 0; cs.forEach(function (x) { if (x === 'a') a++; if (x === 'a' || x === 'n') e++; }); return [a, e]; };
      var th = '<th class="sticky-col" scope="col"><button class="sort on" type="button">Member ' + I('arrow-up', 16) + '</button></th><th class="r" scope="col"><button class="sort" type="button">Attended ' + I('arrow-up-down', 16) + '</button></th>' +
        evs.map(function (e) { return '<th scope="col" class="at-ev"><a href="#" class="at-evn" data-go="event:' + e[3] + '" title="' + esc(e[0]) + '">' + esc(e[0]) + '</a><span class="at-evd tnum">' + e[1] + '</span></th>'; }).join('');
      var tr = rows.map(function (r) {
        var k = cnt(r.c);
        return '<tr class="link" data-go="profile:' + r.m.id + '"><td class="sticky-col at-who"><span class="who">' + U.av(r.m, 24) + '<span class="strong">' + esc(U.name(r.m)) + '</span></span></td><td class="r tnum nw">' + k[0] + ' of ' + k[1] + '</td>' +
          r.c.map(function (x) { return x === '.' ? '<td><span class="sr-only">Not signed up</span></td>' : '<td class="nw">' + U.lbl(AT_CELL[x][0], AT_CELL[x][1]) + '</td>'; }).join('') + '</tr>';
      }).join('');
      var all = cnt([].concat.apply([], rows.map(function (r) { return r.c; })));
      var tot = '<tr class="tot"><td class="sticky-col strong">Total</td><td class="r tnum strong nw">' + all[0] + ' of ' + all[1] + '</td>' + evs.map(function (e, j) { var k = cnt(rows.map(function (r) { return r.c[j]; })); return '<td class="tnum strong nw">' + k[0] + ' of ' + k[1] + '</td>'; }).join('') + '</tr>';
      var cap = '<caption class="sr-only">Attendance across events, ' + (dates ? 'Feb 1 to Feb 28, 2027' : 'Jan 26 to May 14, 2027') + ', ' + (req ? esc(req) : 'all requirements') + '</caption>';
      box = U.box({ head: '<h2 class="t-section">' + rows.length + ' members</h2>', aside: '<span class="t-small muted">' + evs.length + (evs.length === 1 ? ' event' : ' events') + '</span>',
        body: '<div style="position:relative"><div class="tbl-wrap"><table class="tbl at-tbl">' + cap + '<thead><tr>' + th + '</tr></thead><tbody>' + tr + tot + '</tbody></table></div>' + (evs.length > 4 || p ? '<span class="fade-edge"></span>' : '') + '</div>' });
    }
    var ov = '';
    if (p && st.overlay === 'filter') ov = SCR.sheet(ctx, { title: 'Filter attendance', body: '<div class="form">' + U.field({ label: 'From', inp: { value: 'Mon, Feb 1' } }) + U.field({ label: 'To', inp: { value: 'Sun, Feb 28' } }) + U.field({ label: 'Requirement', inp: { value: 'Service', select: true } }) + '</div>',
      foot: U.btn('Clear all', { v: 'invisible', size: 'lg', act: 'rsm:report-attendance:req=|dates=|overlay=' }) + U.btn('Show 2 events', { v: 'primary', size: 'lg', cls: 'grow', act: 'rsm:report-attendance:req=Service|dates=true|overlay=', attrs: { style: 'flex:1' } }) });
    return { nav: 'reports', back: 'Reports', width: d ? 'full' : '', body: hd + tools + box, overlay: ov, toast: st.toast };
  };

  var NAMES = { 'report-attendance': 'attendanceReport', 'checkin-screen': 'checkinScreen', 'checkin-page': 'checkinPage', 'checkin-photo': 'checkinPhoto', 'chapter-group': 'chapterGroup', 'form-editor': 'formEditor', 'form-answer': 'formAnswer', 'task-form': 'taskForm', submission: 'submission', store: 'store', 'store-item': 'storeItem', 'store-order': 'storeOrder', 'store-orders': 'storeOrders', 'store-item-form': 'storeItemForm', reports: 'reports', report: 'report' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
