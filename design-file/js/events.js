/* Events (DESIGN.md › Layout › The event form, The event page for organisers,
   Notes, attendance and the closing queue, Carpools, Sharing calendars and events).
   Every name, number, date, address and file is placeholder data. In the demo, buttons marked ev:<command> change
   these screens' state (EVENTS.act, called from demo.js). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var mix = function () { var o = {}; for (var i = 0; i < arguments.length; i++) for (var k in arguments[i] || {}) o[k] = arguments[i][k]; return o; };

  // Lucide icons this area needs that icons.js doesn't have yet (ISC licence, from lucide-icons/lucide on main).
  var ICONS = window.ICONS;
  ICONS['repeat'] = ICONS['repeat'] || '<path d="m17 2 4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="m7 22-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" />';
  ICONS['video'] = ICONS['video'] || '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" /><rect x="2" y="6" width="14" height="12" rx="2" />';
  ICONS['paperclip'] = ICONS['paperclip'] || '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />';
  ICONS['award'] = ICONS['award'] || '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526" /><circle cx="12" cy="8" r="6" />';
  ICONS['link'] = ICONS['link'] || '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />';

  // A past event the viewer (Alex Kim) is only signed up for, to draw Submit attendance.
  if (!D.past.filter(function (x) { return x.id === 'p4'; }).length) D.past.push({ id: 'p4', title: 'Food drive at Vons', date: 'Sun, Mar 14', time: '10:00 AM–1:00 PM', credit: ['Service 3h'], signed: 9, cap: 12, state: 'to-close', org: 'pr', chair: 'nw', place: 'Vons, College Ave', address: '6155 El Cajon Blvd, San Diego' });

  // The Carpools row's wording (DESIGN.md › Carpools), matching the Carpools page's cars.
  D.events.forEach(function (x) { if (x.id === 'e1') x.carpools = '3 cars · 4 seats left'; });
  var CAR_ROW = { none: 'No one’s driving yet', riding: 'You’re riding with Jordan Lee', driving: 'You’re driving · 1 seat left', stopped: 'You don’t have a seat' };

  /* ---------- Shared pieces ---------- */
  function findEvent(id) { var all = D.events.concat(D.past); for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i]; return D.events[1]; }
  // A sheet's or dialog's buttons: phones and tablets list the main button first (tablets reverse it on screen), desktop puts Cancel first.
  function foot(ctx, main, other) { return isD(ctx) ? (other ? other('md') : '') + main('md') : main('lg') + (other ? other('lg') : ''); }
  function cancelBtn(text) { return function (size) { return U.btn(text || 'Cancel', { size: size, act: 'close-overlay', attrs: { 'data-autofocus': '' } }); }; }
  function confirmBox(ctx, o) {
    var body = (o.text ? '<p>' + o.text + '</p>' : '') + (o.extra || '') + (o.affected ? '<div style="margin-top:16px">' + o.affected + '</div>' : '') + (o.after || '');
    if (ctx.size !== 'phone') return SCR.dialog(ctx, { title: o.title, body: body, foot: o.cancel('md') + o.danger('md') });
    return SCR.sheet(ctx, { title: o.title, body: body, foot: o.danger('lg') + o.cancel('lg'), stack: true });
  }
  function radios(label, items, hint) {
    return '<div class="field">' + (label ? '<div class="f-label"><span>' + esc(label) + '</span></div>' : '') + (hint ? '<div class="f-hint">' + hint + '</div>' : '') + '<div class="radios">' + items.join('') + '</div></div>';
  }
  function two(a, b) { return '<div class="ev-2">' + a + b + '</div>'; }
  function num(v, suffix, o) { o = o || {}; return U.input({ value: v, suffix: suffix, state: o.state, cls: 'ev-num' + (o.w ? ' w' + o.w : '') }); }
  function ta(text, ph, state) { return '<div class="ta' + (state ? ' ' + state : '') + '">' + (text ? esc(text) : '<span class="ph-text">' + esc(ph || '') + '</span>') + '</div>'; }
  function filesField(ctx, label, hint, opt) {
    // Phones: full width. Tablets: the button keeps its natural width, left-aligned (Layout › Tablets).
    var ctl = isD(ctx) ? '<div class="drop">' + I('upload', 24) + '<div class="lead">Drag files here or <a href="#">choose files</a></div><div class="t-small">' + esc(hint) + '</div></div>'
      : '<div>' + U.btn('Choose files', { icon: 'upload', full: ctx.size === 'phone', size: 'lg' }) + '</div>';
    return '<div class="field"><div class="f-label"><span>' + esc(label) + '</span>' + (opt ? '<span class="opt">Optional</span>' : '') + '</div>' + (isD(ctx) ? '' : '<div class="f-hint">' + esc(hint) + '</div>') + ctl + '</div>';
  }
  // The place row (DESIGN.md › Facts list › Links): the whole row opens maps, with an external-link icon where a chevron goes.
  function placeFact(place, address) { return U.fact('map-pin', esc(place), esc(address), { link: true, act: 'toast:Opens in maps.' }).replace(I('chevron-right', 16, 'chev'), I('external-link', 16, 'chev')); }
  // A saved file's row: the whole row opens the file; the trash button keeps its own target on the right.
  function fileLink(name, meta, icon, trash) {
    return '<div class="file-row ev-frow"><a href="#" class="ev-fopen" aria-label="Open ' + esc(name) + '"></a><span class="thumb">' + I(icon, 16) + '</span><div class="row-main"><div class="fn">' + esc(name) + '</div><div class="row-meta">' + esc(meta) + '</div></div>' + (trash || '') + '</div>';
  }
  // A side-by-side pair's error sits under the pair, spanning both columns (DESIGN.md › The event form › Date and time).
  function pairErr(text) { return '<div class="f-err">' + I('circle-alert', 16) + '<span>' + esc(text) + '</span></div>'; }
  function code(v, what) { return '<div class="codebox"><span class="t-mono">' + esc(v) + '</span>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy ' + what, act: 'toast:Copied.', size: 'lg' }) + '</div>'; }
  function mlist(ids) { return ids.map(function (x) { return D.member(x); }); }
  function menu(items, o) {
    o = o || {};
    return '<div class="popover menu open-in' + (o.cls ? ' ' + o.cls : '') + '" role="menu"' + (o.style ? ' style="' + o.style + '"' : '') + '>' + items.map(function (it) {
      if (it === '-') return '<div class="menu-div"></div>';
      if (it.h) return '<div class="ev-mh">' + esc(it.h) + '</div>';
      return '<a href="#" class="menu-item' + (it.danger ? ' danger' : '') + (it.off ? ' is-off' : '') + '" role="' + (it.radio != null ? 'menuitemradio' : 'menuitem') + '"' + (it.radio != null ? ' aria-checked="' + !!it.radio + '"' : '') + (it.act ? ' data-act="' + it.act + '"' : '') + (it.go ? ' data-go="' + it.go + '"' : '') + '>' +
        (it.radio != null ? (it.radio ? I('check', 16) : '<span class="ev-mspace"></span>') : it.icon ? I(it.icon, 16) : '') + esc(it.t) + '</a>';
    }).join('') + '</div>';
  }
  function anchor(btn, open, items, right, up) { return '<span class="menu-anchor' + (right ? ' r' : ' ev-ma') + (up ? ' up' : '') + '">' + btn + (open ? menu(items) : '') + '</span>'; }

  /* ================= The event form ================= */
  // "When they're free" (DESIGN.md › Free time and the create-event form › On the create-event form; Components › Heat map):
  // the week of the event's date (Mar 14 – 20, this week, so the past half hours are empty), its time outlined (Thu, 2:00–5:00 PM).
  function heatBox(ctx, aud) {
    var conn = Math.round(aud * 34 / 70), d = isD(ctx);
    var DAYS = [['Sun', 'Sunday', 14], ['Mon', 'Monday', 15], ['Tue', 'Tuesday', 16], ['Wed', 'Wednesday', 17], ['Thu', 'Thursday', 18], ['Fri', 'Friday', 19], ['Sat', 'Saturday', 20]];
    var free = function (dd, s) {
      var h = 7 + s / 2, p;
      if (dd >= 1 && dd <= 5) { p = h < 8 ? 0.06 : h < 9 ? 0.2 : h < 12 ? 0.12 : h < 13 ? 0.3 : h < 15 ? 0.14 : h < 17 ? 0.36 : h < 18.5 ? 0.55 : h < 21.5 ? 0.8 : 0.58; if (dd === 5 && h >= 18) p -= 0.32; }
      else if (dd === 6) p = h < 8 ? 0.18 : h < 9 ? 0.45 : h < 13 ? 0.82 : h < 17 ? 0.62 : h < 19 ? 0.5 : 0.28;
      else p = h < 9 ? 0.12 : h < 11 ? 0.36 : h < 17 ? 0.66 : h < 20 ? 0.84 : h < 22 ? 0.7 : 0.44;
      return Math.max(0, Math.min(conn, Math.round((p + (((dd * 31 + s * 17) % 7) - 3) * 0.022) * conn)));
    };
    var stepOf = function (c) { return c === 0 ? 0 : c / conn < 0.25 ? 1 : c / conn < 0.5 ? 2 : c / conn < 0.75 ? 3 : 4; };
    var tm = function (s) { var h = 7 + Math.floor(s / 2); return (h > 12 ? h - 12 : h) + ':' + (s % 2 ? '30' : '00') + ' ' + (h >= 12 ? 'PM' : 'AM'); };
    var g = '<div class="hm-grid" role="table" aria-label="People free each half hour, Mar 14 to 20"><div></div>' + DAYS.map(function (x) { return '<div class="hm-day" role="columnheader"><span>' + x[0] + '</span><b>' + x[2] + '</b></div>'; }).join('');
    for (var s = 0; s < 32; s++) {
      g += '<div class="hm-t" role="rowheader">' + (s % 2 ? '' : tm(s).replace(':00', '')) + '</div>';
      for (var dd = 0; dd < 7; dd++) {
        var past = dd === 0 || (dd === 1 && s < 7), c = past ? 0 : free(dd, s);
        g += past ? '<div class="hm-c ev-hpast" role="cell" aria-label="' + DAYS[dd][1] + ', March ' + DAYS[dd][2] + ', ' + tm(s) + ': past"></div>'
          : '<div class="hm-c l' + stepOf(c) + '" role="cell" aria-label="' + DAYS[dd][1] + ', March ' + DAYS[dd][2] + ', ' + tm(s) + ': ' + c + ' of ' + conn + ' free">' + c + '</div>';
      }
    }
    g += '<span class="hm-sel" aria-hidden="true" style="grid-column:6 / 7;grid-row:16 / 22"></span></div>';
    var wk = '<div class="hm-wk on-canvas">' + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous week', size: 'md', disabled: true }) + '<span class="hm-wk-t">Mar 14 – 20</span>' + U.btn('This week', { size: 'sm', disabled: true }) + U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next week', size: 'md' }) + '</div>';
    var head = '<div class="box-h"><h3 class="t-section">When they’re free</h3><div class="aside">' + conn + ' of ' + aud + ' connected' + (d ? ' · counts only' : '') + '</div></div>';
    return '<section class="box" style="margin-top:16px">' + head + wk + '<div class="hm">' + g + '</div><div class="hm-legend">Fewer free' + [0, 1, 2, 3, 4].map(function (i) { return '<i class="l' + i + '"></i>'; }).join('') + 'More free<span style="flex:1"></span>Pacific time</div></section>' +
      '<p class="t-small muted" style="margin-top:8px">The outlined cells are the date and time below.</p>';
  }

  // People › volunteering to chair, and extra credit for running it and for drivers (decided 2026-12-06).
  // st.volunteer 'on' | 'off' (ticked: the chair limit shows under it) ; st.chairLimit ; st.extra (the organiser's and chairs' extra) ; st.driverExtra ; st.carpools 'off' hides For drivers
  function peopleExtras(ctx, st) {
    var d = isD(ctx), on = st.volunteer === 'on' || st.volunteer === true;
    var vol = '<div class="field">' + U.check(on, 'Let members volunteer to chair', null, 'ev:set:volunteer:' + (on ? 'off' : 'on')) +
      (on ? '<div class="xc-limit"><span class="t-small muted">Members who can sign up see a Volunteer to chair button. Up to</span>' + num(st.chairLimit || '2', null, { w: 64 }) + '<span class="t-small muted">chairs.</span></div>' : '') + '</div>';
    var xrow = function (v) { return U.box({ body: '<div class="row ev-req">' + U.reqLbl('Service') + '<span class="grow"></span>' + num(v || '', 'hours', { w: 96 }) + '</div>' }); };
    var extra = '<div class="field"><div class="f-label"><span>Extra credit for running it</span><span class="opt">Optional</span></div><div class="f-hint">The organiser and chairs get this on top of the event’s credit when it closes.</div>' + xrow(st.extra) + '</div>';
    var drivers = st.carpools === 'off' ? '' : '<div class="field"><div class="f-label"><span>For drivers</span><span class="opt">Optional</span></div><div class="f-hint">Members who drive in a carpool get this on top. Shown only while carpools are on.</div>' + xrow(st.driverExtra) + '</div>';
    return vol + extra + drivers;
  }
  var AUD = [['users', 'Actives', 'Account type · 52 members'], ['users', 'Service committee', 'Group · 6 members']];
  // st.mode new|edit; st.where person|online; st.see all|some; st.signup all|some; st.repeat none|weekly|custom;
  // st.errors; st.loading; st.uploading; st.overlay custom|series|audience|leave|picker
  S.eventForm = function (ctx, st) {
    st = st || {};
    var edit = st.mode === 'edit', d = isD(ctx), xs = d ? 'md' : 'lg';
    var title = edit ? 'Edit event' : 'New event';
    var head = '<div class="ph' + (edit ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + title + '</h1>' + (edit ? '<div class="ph-sub">Beach cleanup at Mission Bay</div>' : '') + '</div></div>';
    if (st.loading) {
      var sk = function () { return '<div class="ev-skf"><span class="skel" style="width:30%"></span><span class="ev-skin"></span></div>'; };
      return { nav: 'events', back: 'Event', width: 'form', body: head + '<div class="form" aria-busy="true">' + sk() + sk() + sk() + '<div class="form-section">' + sk() + sk() + '</div></div>' };
    }
    var err = !!st.errors, sec = function (t, inner, id) { return '<div class="form-section"' + (id ? ' id="' + id + '"' : '') + '><h2 class="t-section">' + esc(t) + '</h2>' + inner + '</div>'; };
    var online = st.where === 'online';
    var details = U.field({ label: 'Title', inp: { value: st.title || 'Beach cleanup at Mission Bay' } }) +
      U.field({ label: 'Description', opt: true, hint: 'What to bring, where to meet, who to ask.', input: ta('We’ll pick up litter along the shore with the Mission Bay conservancy. Gloves, bags and grabbers are provided.') }) +
      radios('Where', [U.radio(!online, 'In person', null, 'ev:set:where:person'), U.radio(online, 'Online', null, 'ev:set:where:online')]) +
      (online ? U.field({ label: 'Call link', opt: true, hint: 'Members who can see the event see this link.', inp: { value: 'https://meet.google.com/abc-defg-hij' } })
        : U.field({ label: 'Place', opt: true, inp: { value: 'De Anza Cove, Mission Bay' } }) + U.field({ label: 'Address', opt: true, hint: 'Members get a link to maps.', inp: { value: '3000 N Mission Bay Dr, San Diego' } }));
    var picker = function (chosen, covers) {
      return U.input({ icon: 'search', ph: 'Search account types, groups and positions' }) + (chosen.length ? '<div class="box" style="margin-top:8px">' + chosen.map(function (c) { return U.chosen({ lead: U.av(null, d ? 24 : 32, { icon: c[0] }), name: c[1], meta: c[2] }); }).join('') + '</div>' : '') + (covers ? '<div class="t-small muted" style="margin-top:8px">' + covers + '</div>' : '');
    };
    var someSee = st.see === 'some', someSign = st.signup === 'some';
    var who = radios('Who can see it', [U.radio(!someSee, 'Everyone in the chapter', null, 'ev:set:see:all'), U.radio(someSee, 'Only some people', null, 'ev:set:see:some')]) +
      (someSee ? '<div class="ev-sub">' + picker(AUD, 'Covers 58 members') + '</div>' : '') +
      radios('Who can sign up', [U.radio(!someSign, 'Everyone who can see it', null, 'ev:set:signup:all'), U.radio(someSign, 'Only some people', null, 'ev:set:signup:some')], 'Others can see the event but can’t sign up.') +
      (someSign ? '<div class="ev-sub">' + (st.audErr ? U.input({ icon: 'search', ph: 'Search account types, groups and positions', state: 'error' }) + '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, d ? 24 : 32, { icon: 'users' }), name: 'Actives', meta: 'Account type · 52 members' }) + U.chosen({ lead: '<span class="av sq s' + (d ? 24 : 32) + ' ev-bad" aria-hidden="true">' + I('circle-alert', 16) + '</span>', name: 'PNMs', meta: 'Account type · 18 members', err: 'PNMs can’t see this event. Add them to who can see it first.' }) + '</div>' : picker([AUD[0]], 'Covers 52 members')) + '</div>' : '') +
      (someSign ? '' : '<p class="t-small muted" style="margin-top:8px">Covers 70 members</p>') + heatBox(ctx, someSign ? 52 : 70);
    var rep = st.repeat || 'none';
    var repLabel = { none: 'Doesn’t repeat', weekly: 'Weekly on Thursday', custom: 'Every 2 weeks on Tuesday and Thursday' }[rep];
    var serr = !!st.seriesErr;
    var ends = function (inSheet) {
      return radios('Ends', ['<label class="check-row ev-endrow"><span class="rb on" role="radio" aria-checked="true"></span><span>On</span>' + U.input({ value: serr && !inSheet ? 'Tue, Mar 16' : 'Sun, May 9', icon: 'calendar', cls: 'grow', state: serr && !inSheet ? 'error' : '' }) + '</label>' + (serr && !inSheet ? '<div class="f-err ev-enderr">' + I('circle-alert', 16) + '<span>Choose an end date after the event’s date.</span></div>' : ''),
        '<label class="check-row ev-endrow"><span class="rb" role="radio" aria-checked="false"></span><span>After</span>' + num('8', null, { w: 72 }) + '<span class="muted">events</span></label>']) +
        (inSheet || serr ? '' : '<div class="t-small muted" style="margin-top:8px">' + (rep === 'custom' ? 'Every 2 weeks on Tuesday and Thursday, 8 events, until Thu, May 6.' : 'Every Thursday, 8 events, until Thu, May 6.') + '</div>');
    };
    var when = U.field({ label: 'Date', input: U.input({ value: 'Thu, Mar 18', icon: 'calendar' }) + '<div class="t-small muted" style="margin-top:4px">Times are Pacific</div>' }) +
      two(U.field({ label: 'Starts', inp: { value: '2:00 PM' } }), U.field({ label: 'Ends', inp: { value: err ? '1:00 PM' : '5:00 PM', state: err ? 'error' : '' }, id: 'ev-ends' })) + (err ? pairErr('Enter an end time after the start time.') : '') +
      U.field({ label: 'Repeat', inp: { value: repLabel, select: true } }) + (rep !== 'none' ? ends(false) : '');
    var reqRow = function (name, v, unit) { return '<div class="row ev-req">' + U.reqLbl(name) + '<span class="grow"></span>' + num(v, unit, { w: 96 }) + U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + name.replace(/ .*$/, ''), size: xs }) + '</div>'; };
    var credit = U.field({ label: 'Main requirement', hint: 'The event shows on its calendar.', inp: err ? { ph: 'Choose a requirement', select: true, state: 'error' } : { value: 'Service', select: true }, err: err ? 'Choose a main requirement.' : null, id: 'ev-main' }) +
      (err ? '' : U.field({ label: 'Credit', input: num(serr ? '' : '3', 'hours', { w: 96, state: serr ? 'error' : '' }), err: serr ? 'Enter the credit, or 0.' : null })) +
      '<div class="field"><div class="f-label"><span>Other requirements</span><span class="opt">Optional</span></div><div class="f-hint">Credit can be 0, to count the event without giving credit.</div>' +
      U.box({ body: reqRow('Fellowship', '1', 'events') }) + '<div style="margin-top:8px">' + U.btn('Add a requirement', { icon: 'plus', size: xs }) + '</div></div>';
    var people = U.field({ label: 'Organiser', input: '<div class="inp ev-one">' + U.av(D.member('pr'), 24) + '<span class="v"><span class="vt">Priya Raman</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear organiser', size: 'md', cls: 'clear' }) + '</div>' }) +
      U.field({ label: 'Event chairs', opt: true, hint: 'Chairs can edit the event, run check-in, add guests and close it.', input: U.input({ icon: 'search', ph: 'Search members' }) + '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(D.member('jl'), d ? 24 : 32), name: 'Jordan Lee', meta: 'Member' }) + '</div>' }) +
      peopleExtras(ctx, st);
    var signups = U.field({ label: 'Attendance limit', opt: true, hint: 'Guests count toward it. Leave it empty for no limit.', input: num('20', 'people', { w: 96 }) }) +
      '<div class="field"><div class="f-label"><span>Sign-ups open</span><span class="opt">Optional</span></div><div class="f-hint">Leave it empty to open them as soon as you save.</div>' + two(U.input({ ph: 'Date', icon: 'calendar' }), U.input({ ph: 'Time' })) + '</div>' +
      '<div class="field"><div class="f-label"><span>Sign-ups lock</span></div><div class="f-hint">After this, members can’t sign up or cancel. You can still change the list.</div>' + two(U.input({ value: 'Wed, Mar 17', icon: 'calendar' }), U.input({ value: '5:00 PM' })) + '</div>';
    // Check-in times (Kingsley, 2026-12-04): opens 30 min before or at the start; closes halfway by default; only choices inside the event; at least 30 minutes open.
    var cerr = !!st.checkErr;
    var closeOpts = [['At the start', '2:00 PM'], ['10 minutes after the start', '2:10 PM'], ['20 minutes after the start', '2:20 PM'], ['30 minutes after the start', '2:30 PM'], ['1 hour after the start', '3:00 PM'], ['Halfway through', '3:30 PM'], ['1 hour before the end', '4:00 PM'], ['30 minutes before the end', '4:30 PM'], ['10 minutes before the end', '4:50 PM'], ['At the end', '5:00 PM']];
    var closesSel = U.input({ value: cerr ? '20 minutes after the start (2:20 PM)' : 'Halfway through (3:30 PM)', select: true, state: cerr ? 'error' : (st.overlay === 'closes' ? 'focus' : '') });
    var checkin = U.field({ label: 'Check-in opens', inp: { value: cerr ? 'At the start (2:00 PM)' : '30 minutes before the start (1:30 PM)', select: true } }) +
      U.field({ label: 'Check-in closes', input: st.overlay === 'closes' && ctx.size !== 'phone' ? '<span class="menu-anchor ev-selm">' + closesSel + menu(closeOpts.map(function (o) { return { t: o[0] + ' (' + o[1] + ')', radio: o[0] === 'Halfway through' }; })) + '</span>' : closesSel,
        err: cerr ? 'Check-in has to be open for at least 30 minutes. Choose a later time.' : null, id: 'ev-checkin' }) +
      (cerr ? '' : '<div class="t-small muted">Members can check in from 1:30 PM to 3:30 PM. You can check people in by hand at any time, even after it closes.</div>');
    // Linked events (DESIGN.md › Linked events on the event form): one part isn't a link yet, so only the hint and "Add an event";
    // two or more show the box with each share and the Total row. st.parts: 3 draws a three-part series; st.err: shares that don't add up.
    var PICK = [['Trail restoration, part 2', 'Sat, Apr 10 · Service 4h'], ['Canyon cleanup', 'Sat, Apr 3 · Service 3h'], ['Food bank sorting shift', 'Sat, Mar 20 · Service 3h']];
    var pickRows = PICK.map(function (x) { return '<div class="pick-row" role="option" data-act="close-overlay">' + U.av(null, d ? 24 : 32, { icon: 'calendar' }) + '<div style="min-width:0">' + (d ? '<span class="nm">' + esc(x[0]) + '</span> <span class="t-small muted">' + esc(x[1]) + '</span>' : '<div class="nm">' + esc(x[0]) + '</div><div class="t-small muted">' + esc(x[1]) + '</div>') + '</div></div>'; }).join('');
    // Tablet and desktop: the picker is a 360px popover under the button, from its left edge; phones get the sheet (handle only, below).
    var pickPop = st.overlay === 'picker' && ctx.size !== 'phone' ? '<div class="popover menu open-in ev-pickpop' + (d ? ' pick-pop' : '') + '" role="listbox" aria-label="Events"><div style="padding:8px">' + U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '</div><div class="pick-h">Events</div>' + pickRows + '</div>' : '';
    var many = st.parts === 3 || !!st.linkErr;
    var parts = many ? [['Trail restoration at Mission Trails', 'Sat, Mar 27 · This event', 40], ['Trail restoration, part 2', 'Sat, Apr 10', 30], ['Trail restoration, part 3', 'Sat, Apr 24', st.linkErr ? 20 : 30]] : [];
    var linked = '<p class="f-hint" style="margin:0 0 8px">A member gets the credit only after attending every part. Each part gives its share.</p>' +
      (many ? U.box({ body: parts.map(function (pp, i) {
        return '<div class="row ev-req"><div class="row-main"><div class="row-title">' + esc(pp[0]) + '</div><div class="row-meta">' + esc(pp[1]) + '</div></div>' + num(String(pp[2]), '%', { w: 72, state: st.linkErr ? 'error' : '' }) + (i ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + pp[0], size: xs }) : '<span class="ev-xsp"></span>') + '</div>';
      }).join('') + '<div class="row ev-req ev-total"><div class="row-main">Total</div><span class="tnum">' + (st.linkErr ? '90%' : '100%') + '</span><span class="ev-xsp"></span></div>' }) +
        (st.linkErr ? pairErr('Shares add up to 90%. Make them add up to 100%.') : '') : '') +
      '<div style="margin-top:' + (many ? 12 : 0) + 'px"><span class="menu-anchor">' + U.btn('Add an event', { icon: 'plus', size: xs, act: 'ev:ov:picker' }) + pickPop + '</span></div>';
    var trash = function (n) { return U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove ' + n }); };
    var fileRows = fileLink('Beach cleanup flyer.png', 'PNG · 184 KB', 'image', trash('Beach cleanup flyer.png')) + fileLink('Conservancy waiver.pdf', 'PDF · 1.2 MB', 'file-text', trash('Conservancy waiver.pdf')) +
      (st.uploading ? U.fileRow({ name: 'Parking map.pdf', uploading: '1.2 of 3.4 MB', pct: 35 }) : '');
    var files = filesField(ctx, 'Flyers and documents', 'Images (PNG or JPG) or PDFs up to 10 MB. Members who can see the event can open them.', true) + '<div class="box" style="margin-top:8px">' + fileRows + '</div>' +
      '<div style="height:16px"></div>' + filesField(ctx, 'Photos from the event', 'PNG or JPG. Often added after the event.', true);
    var errFlash = err ? U.flash('danger', 'Fix 2 problems before saving.', '<a href="#ev-ends" class="ul">Ends: enter an end time after the start time.</a><br><a href="#ev-main" class="ul">Main requirement: choose a main requirement.</a>') + '<div style="height:16px"></div>' : '';
    var green = edit ? 'Save changes' : 'Create event', busy = st.uploading ? 'Uploading…' : null;
    var saveAct = edit && rep !== 'none' ? 'ev:ov:series' : edit && someSign ? 'ev:ov:audience' : 'toast:' + (edit ? 'Saved.' : 'Event created.');
    var btns = d ? '<div class="btn-row" style="margin-top:32px">' + U.btn(busy || green, { v: 'primary', act: saveAct, disabled: !!busy }) + U.btn('Cancel', { v: 'invisible', act: 'ev:ov:leave' }) + '</div>' : '';
    if (st.focus === 'linked') {
      var short = '<div class="form">' + U.field({ label: 'Title', inp: { value: 'Trail restoration at Mission Trails' } }) + U.field({ label: 'Date', input: U.input({ value: 'Sat, Mar 27', icon: 'calendar' }) }) +
        two(U.field({ label: 'Starts', inp: { value: '8:00 AM' } }), U.field({ label: 'Ends', inp: { value: '12:00 PM' } })) + '</div>' + sec('Linked events', linked) + btns;
      return { nav: 'events', back: 'Events', width: 'form', body: head + short, overlay: overlay0(), toast: st.toast,
        actionBar: U.btn(green, { v: 'primary', size: 'bar', cls: 'grow', act: saveAct }) + U.btn('Cancel', { v: 'invisible', size: 'bar', act: 'ev:ov:leave' }) };
    }
    var form = errFlash + '<div class="form">' + details + '</div>' + sec('Who can see and sign up', who) + sec('Date and time', when) + sec('Credit', credit) + sec('People', people) + sec('Sign-ups', signups) + sec('Check-in', checkin) + sec('Linked events', linked) + sec('Files', files) + btns;

    function overlay0() { return st.overlay === 'picker' && ctx.size === 'phone' ? SCR.sheet(ctx, { body: U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '<div style="margin:12px -16px 0"><div class="pick-h">Events</div>' + pickRows + '</div>', cls: 'tall' }) : ''; }
    var overlay = '';
    // Phones: a select with more than 6 choices opens a sheet titled with its label (DESIGN.md › Menu and popover › Phone).
    if (st.overlay === 'closes' && ctx.size === 'phone') overlay = SCR.sheet(ctx, { title: 'Check-in closes', body: '<div class="sel-sheet" role="listbox" aria-label="Check-in closes">' + U.selectItems({ options: closeOpts.map(function (o) { return o[0] + ' (' + o[1] + ')'; }), cur: 'Halfway through (3:30 PM)', pick: 'close-overlay' }) + '</div>' });
    if (st.overlay === 'custom') {
      var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(function (n, i) { var on = i === 2 || i === 4; return '<button type="button" class="ev-day' + (on ? ' on' : '') + '" aria-pressed="' + on + '" aria-label="' + n + '">' + n[0] + '</button>'; }).join('');
      overlay = SCR.modal(ctx, { title: 'Custom repeat', body: '<div class="field"><div class="f-label"><span>Repeat every</span></div><div class="ev-every">' + num('2', null, { w: 72 }) + U.input({ value: 'weeks', select: true, cls: 'grow' }) + '</div></div>' +
        '<div class="field"><div class="f-label"><span>On</span></div><div class="ev-days" role="group" aria-label="On">' + days + '</div></div>' + ends(true),
        foot: foot(ctx, function (s) { return U.btn('Done', { v: 'primary', size: s, act: 'ev:set:repeat:custom' }); }, cancelBtn()), stack: true });
    } else if (st.overlay === 'series') {
      overlay = SCR.modal(ctx, { title: 'Change repeating event', body: '<div class="radios">' + U.radio(true, 'This event') + U.radio(false, 'This and following events') + U.radio(false, 'All events') + '</div>',
        foot: foot(ctx, function (s) { return U.btn('Save changes', { v: 'primary', size: s, act: 'ev:saved:Saved.' }); }, cancelBtn()), stack: true });
    } else if (st.overlay === 'audience') {
      var gone = mlist(['zm', 'lp', 'en']);
      overlay = confirmBox(ctx, { title: 'Save these changes?', text: '3 people on the list aren’t in the new audience. They keep their spot unless you take them off the list.',
        affected: U.box({ title: 'Not in the new audience', counter: 3, body: gone.map(function (m) { return U.row({ lead: U.av(m, 32), title: esc(U.name(m)), meta: esc(m.type) }); }).join('') }),
        danger: function (s) { return U.btn('Save changes', { v: 'primary', size: s, act: 'ev:saved:Saved.' }); }, cancel: cancelBtn() });
    } else if (st.overlay === 'leave') {
      overlay = confirmBox(ctx, { title: 'Leave without saving?', text: 'Your changes will be lost.', danger: function (s) { return U.btn('Leave', { v: 'danger', size: s, go: 'events' }); }, cancel: cancelBtn('Stay') });
    } else if (st.overlay === 'picker') {
      // Phones: the sheet with the handle only (no title, no x), the search at its top (DESIGN.md › Picker › Opened from a button).
      if (ctx.size === 'phone') overlay = SCR.sheet(ctx, { body: U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '<div style="margin:12px -16px 0"><div class="pick-h">Events</div>' + pickRows + '</div>', cls: 'tall' });
    }
    return { nav: 'events', back: edit ? 'Event' : 'Events', width: 'form', body: head + form, overlay: overlay, toast: st.toast,
      actionBar: U.btn(busy || green, { v: 'primary', size: 'bar', cls: 'grow', act: saveAct, disabled: !!busy }) + U.btn('Cancel', { v: 'invisible', size: 'bar', act: 'ev:ov:leave' }) };
  };

  /* ================= The event page: organisers, notes, attendance, cancelled ================= */
  var GUESTS = [{ name: 'Sam Rivera', email: 'sam.rivera@gmail.com', ans: 'Going' }, { name: 'Dana Ortiz', email: null, ans: null }];
  function guestRow(ctx, g, org, i, menuOpen) {
    var lead = g.email ? U.av(null, isD(ctx) ? 32 : 40, { icon: 'mail' }) : '<span class="av s' + (isD(ctx) ? 32 : 40) + '" aria-hidden="true"><span class="lt">' + g.name.split(' ').map(function (p) { return p[0]; }).join('') + '</span></span>';
    var ans = g.email ? (g.ans === 'Not going' ? 'Not going · doesn’t take a spot' : g.ans || 'Hasn’t answered') : 'Added by name';
    var meta = (org && g.email ? esc(g.email) + ' · ' : '') + esc(ans);
    var right = U.lbl('', 'Guest') + (org ? anchor(U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + g.name, size: isD(ctx) ? 'md' : 'lg', act: 'ev:ov:guestmenu' }), menuOpen, g.email ? [{ h: 'Answer' }, { t: 'Going', radio: g.ans === 'Going', act: 'ev:toast:Saved. Google Calendar was updated.' }, { t: 'Maybe', radio: g.ans === 'Maybe', act: 'ev:toast:Saved. Google Calendar was updated.' }, { t: 'Not going', radio: g.ans === 'Not going', act: 'ev:toast:Saved. Google Calendar was updated.' }, '-', { t: 'Remove guest…', danger: true, act: 'ev:ov:removeguest' }] : [{ t: 'Remove guest…', danger: true, act: 'ev:ov:removeguest' }], true, true) : '');
    return U.row({ lead: lead, title: esc(g.name), meta: meta, right: '<span class="ev-right">' + right + '</span>' });
  }
  // Who closed the event and when, for the bar's status line (placeholder: the organiser, two days after).
  var CLOSED_ON = { p1: 'Mon, Mar 15', p2: 'Fri, Mar 12' };
  function closedLine(e) { return 'Closed ' + (CLOSED_ON[e.id] || 'Mon, Mar 15') + ' by ' + U.name(D.member(e.org)); }
  // st: id, org, my (none|signed|ended|sent|checkedin|to-close|closed), cancelled, repeat, online, guests, files (some|none), note, overlay
  function evPage(ctx, st) {
    st = st || {};
    var e = findEvent(st.id || 'e1'), d = isD(ctx), org = !!st.org, tab = ctx.size === 'tablet', big = !!(d || tab);
    // st.fresh: an event just created: nobody signed up or driving yet; its fields (title, date, time, lock) override the sample's.
    if (st.fresh) e = mix(e, { signed: 0, waiting: 0, carpools: e.carpools ? CAR_ROW.none : null }, st.fresh);
    var past =!!(D.past.filter(function (x) { return x.id === e.id; })[0]);
    var my = st.cancelled ? 'cancelled' : st.my || (past ? (e.state === 'closed' ? 'closed' : 'to-close') : 'none');
    var orgM = D.member(e.org), chair = D.member(e.chair);
    var guests = st.guests ? GUESTS : [];
    var signedN = e.signed + (my === 'signed' && e.my === 'none' ? 1 : 0);
    var who = '<div class="t-small muted" style="margin-top:4px">Organiser <b style="color:var(--fg-default)">' + esc(U.name(orgM)) + '</b>, ' + esc(orgM.pos || 'Member') + '</div><div class="t-small muted">Event chair <b style="color:var(--fg-default)">' + esc(U.name(chair)) + '</b></div>';
    var status = my === 'cancelled' ? U.lbl('danger', 'Cancelled') : my === 'closed' ? U.lbl('done', 'Closed') : '';
    var credit = '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px"><span class="muted">Credit</span>' + e.credit.map(function (c) { return U.reqLbl(c); }).join('') + '</div>';
    var cancelledFlash = my === 'cancelled' ? U.flash('info', '<b>Priya Raman</b> cancelled this event on Mon, Mar 15.', '“High surf warning for Thursday. We’ll pick a new date soon.”') : '';
    var lock = past || my === 'cancelled' ? 'Sign-ups locked' : 'Sign-ups lock ' + e.lock;
    var facts = U.box({ body:
      U.fact('calendar', e.date + ', ' + e.time) +
      (st.repeat ? U.fact('repeat', 'Repeats every Thursday', 'Until Thu, May 6 · 8 events') : '') +
      (st.online ? U.fact('video', 'Online', '<a href="#" class="ul">meet.google.com/abc-defg-hij</a>') : e.place ? placeFact(e.place, e.address) : '') +
      U.fact('users', '<span class="num">' + (signedN + guests.length) + ' of ' + e.cap + ' signed up</span>', lock, guests.length ? { second2: 'Includes ' + guests.length + ' guests' } : {}) +
      (e.carpools && !past && my !== 'cancelled' ? U.fact('car', 'Carpools', CAR_ROW[st.carState] || e.carpools, { link: true, act: 'ev:go:carpools' }) : '') +
      (e.cal ? U.fact('calendar-days', U.calDot(e.cal) + ' ' + esc(e.cal)) : '') });
    var about = '<h2 class="t-section section-h">About</h2><p class="measure">' + esc(e.about || 'Placeholder description of the event: what to bring, where to meet and who to ask.') + '</p>';
    // Files
    var fileBoxes = '';
    if (st.files === 'some') {
      var add = org && big ? U.btn('Add files', { icon: 'upload', size: d ? 'sm' : 'lg' }) : '';
      var frows = [['Beach cleanup flyer.png', 'PNG · 184 KB', 'image'], ['Conservancy waiver.pdf', 'PDF · 1.2 MB', 'file-text']].map(function (f) {
        return fileLink(f[0], f[1], f[2], org ? U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove ' + f[0], act: 'ev:ov:fileremove', size: d ? 'md' : 'lg' }) : '');
      }).join('') + (org && !big ? '<div class="row">' + U.btn('Add files', { icon: 'upload', full: true, size: 'lg' }) + '</div>' : '');
      var tiles = '<div class="grid-tiles">' + ['Group photo at the cove', 'Sorting the bags', 'Before', 'After'].map(function (t) {
        return '<div class="tile ev-tile" tabindex="0" role="img" aria-label="' + esc(t) + ' (placeholder photo)"><div class="tile-prev">' + I('image', 24) + '</div>' + (org ? U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + t, size: 'md', cls: 'ev-tilemenu' }) : '') + '</div>';
      }).join('') + '</div>';
      fileBoxes = '<div style="margin-top:24px">' + U.box({ title: 'Files', counter: 2, aside: add, body: frows }) + '</div><div style="margin-top:24px">' + U.box({ title: 'Photos', counter: 4, cls: 'ev-photos', body: tiles }) + '</div>';
    } else if (st.files === 'none' && org) {
      fileBoxes = '<div style="margin-top:24px">' + U.box({ title: 'Files', aside: big ? U.btn('Add files', { icon: 'upload', size: d ? 'sm' : 'lg' }) : '', body: U.emptyRow('No files yet.') + (big ? '' : '<div class="row">' + U.btn('Add files', { icon: 'upload', full: true, size: 'lg' }) + '</div>') }) + '</div>';
    }
    // Sign-up list, with notes for the organiser and the member's own note
    var people = D.members.filter(function (x) { return x.type === 'Active' && x.id !== D.me; }).slice(0, guests.length ? 4 : 5);
    var mine = my === 'signed' || my === 'ended' || my === 'sent';
    if (mine) people = [D.member(D.me)].concat(people.slice(0, people.length - 1));
    // Who sees a note is the writer's choice: 'org' (the organiser and chairs, the default) or 'all' (everyone signed up).
    var notes = { jl: ['I’ll bring extra gloves and the grabbers.', 'org'] };
    var pub = people.filter(function (x) { return x.id !== 'jl' && x.id !== D.me; })[1]; if (pub) notes[pub.id] = ['I can drive two people from campus.', 'all'];
    if (st.note) notes[D.me] = [st.note, st.noteWho || 'org'];
    var listRows = people.map(function (x) {
      var nt = notes[x.id], n = nt && (org || x.id === D.me || (nt[1] === 'all' && mine)) ? '<div class="row-meta ev-notel">“' + esc(nt[0]) + '”</div>' : '';
      return U.row({ lead: U.av(x, d ? 32 : 40), title: esc(U.name(x)) + ' <span class="t-small muted" style="font-weight:400">' + esc(x.pronouns) + '</span>', meta: esc(x.cls), extra: n, right: x.id === D.me ? U.lbl('accent', 'You') : '' });
    }).join('') + guests.map(function (g, i) { return guestRow(ctx, g, org, i, st.overlay === 'guestmenu' && i === 0); }).join('');
    var noone = !signedN && !guests.length;
    var list = U.box({ cls: st.overlay === 'guestmenu' ? 'ev-ovf' : '', title: 'Sign-up list', counter: signedN + guests.length, aside: guests.length ? signedN + ' members · ' + guests.length + ' guests' : '', body: noone ? U.emptyRow('No one has signed up yet.') : listRows });
    var listBlock = '<div style="margin-top:24px">' + list + (noone ? '' : '<div style="text-align:center;margin-top:16px">' + U.btn('Show more', { size: d ? 'md' : 'lg' }) + '</div>') + '</div>';

    // The primary action, by state
    var sz = d ? 'lg' : 'bar', full = d;
    var o2 = function (x) { return mix({ size: sz, full: full, cls: full ? '' : 'grow' }, x); };
    var top = '', bar = '';
    switch (my) {
      case 'cancelled': break;
      case 'to-close': top = bar = U.btn('Close event', o2({ v: 'primary', go: 'close:' + (past ? e.id : 'p1') })); break;
      // Closed: the bar holds the page's status; Reopen goes where Delete goes (Sticky action bar › Not for something destructive).
      case 'closed': bar = U.lbl('done', 'Closed') + '<span class="note">' + esc(closedLine(e)) + '</span>';
        top = '<div class="ev-closed">' + U.lbl('done', 'Closed') + '<div class="t-small muted">' + esc(closedLine(e)) + '</div></div>'; break;
      case 'ended': top = bar = U.btn('Submit attendance', o2({ v: 'primary', act: 'ev:ov:attend' })); break;
      // Check-in time: the organiser's action is Open check-in.
      case 'organiser-live': top = bar = U.btn('Open check-in', o2({ v: 'primary', icon: 'qr-code', go: 'checkin-screen' })); break;
      case 'sent':
        bar = U.lbl('attention', 'Waiting for approval') + '<span class="grow"></span>' + U.btn('Edit attendance', { size: sz, act: 'ev:ov:attendedit' });
        top = '<div>' + U.lbl('attention', 'Waiting for approval') + '</div>' + U.btn('Edit attendance', { size: 'lg', full: true, act: 'ev:ov:attendedit' }); break;
      case 'signed':
        bar = U.lbl('accent', 'Signed up') + '<span class="grow"></span>' + U.btn('Edit note', { size: sz, act: 'ev:ov:note' }) + U.btn('Cancel sign-up', { size: sz, act: 'cancel-signup' });
        top = '<div>' + U.lbl('accent', 'Signed up') + '</div>' + U.btn('Cancel sign-up', { size: 'lg', full: true, act: 'cancel-signup' }); break;
      default:
        bar = U.btn('Sign up', { v: 'primary', size: sz, cls: 'grow', act: 'signup' }) + U.btn('Add a note', { size: sz, act: 'ev:ov:note' });
        top = U.btn('Sign up', { v: 'primary', size: 'lg', full: true, act: 'signup' });
    }
    // Secondary actions
    var moreItems = my === 'cancelled' ? [{ t: 'Delete event…', icon: 'trash-2', danger: true, act: 'ev:ov:delete' }]
      : [{ t: 'Add guests', icon: 'user-plus', act: 'ev:ov:guests' }, '-', { t: 'Cancel event…', icon: 'calendar-x', danger: true, act: 'ev:ov:cancel' }, { t: 'Delete event…', icon: 'trash-2', danger: true, act: 'ev:ov:delete' }];
    if (past && my !== 'cancelled') moreItems = [{ t: 'Delete event…', icon: 'trash-2', danger: true, act: 'ev:ov:delete' }];
    var moreOpen = st.overlay === 'more';
    var phoneRow, sideBtns;
    if (org) {
      phoneRow = U.btn('Edit', { icon: 'pencil', go: 'event-form', act: 'ev:edit' }) + U.btn('Share', { icon: 'share', act: 'ev:ov:share' }) + anchor(U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More actions', size: 'lg', act: 'ev:ov:more' }), moreOpen, moreItems);
      sideBtns = (d && (my === 'none' || my === 'signed') ? U.btn(my === 'signed' ? 'Edit note' : 'Add a note', { v: 'invisible', icon: 'sticky-note', act: 'ev:ov:note' }) : '') +
        U.btn('Edit event', { v: 'invisible', icon: 'pencil', act: 'ev:edit' }) + U.btn('Share', { v: 'invisible', icon: 'share', act: 'ev:ov:share' }) +
        (my === 'cancelled' || past ? '' : U.btn('Add guests', { v: 'invisible', icon: 'user-plus', act: 'ev:ov:guests' })) +
        anchor(U.btn('More actions', { v: 'invisible', icon: 'ellipsis', act: 'ev:ov:more' }), moreOpen, my === 'cancelled' || past ? moreItems : moreItems.slice(2));
    } else {
      phoneRow = U.btn('Share', { icon: 'share', act: 'ev:ov:share' });
      sideBtns = U.btn('Share', { v: 'invisible', icon: 'share', act: 'ev:ov:share' }) + (d && (my === 'none' || my === 'signed') ? U.btn(my === 'signed' ? 'Edit note' : 'Add a note', { v: 'invisible', icon: 'sticky-note', act: 'ev:ov:note' }) : '');
    }
    var body;
    var titleBlock = '<h1 class="t-page">' + esc(e.title) + '</h1>' + who + (status ? '<div class="labels" style="margin-top:8px">' + status + '</div>' : '') + credit;
    // Reopen event… goes where Delete goes: the last of the desktop right column, under the last box on phones and tablets.
    var reopen = my === 'closed' ? U.btn('Reopen event…', { v: 'danger-outline', size: d ? 'md' : 'lg', act: 'reopen' }) : '';
    // Order at every width: About, the sign-up list, Files, Photos.
    var mainCol = about + listBlock + fileBoxes + (reopen && !d ? '<div style="margin-top:24px">' + reopen + '</div>' : '');
    if (big) {
      // Tablet and desktop: the right column holds the facts and the secondary actions; the primary action is at its top on desktop only (tablets keep it in the sticky bar).
      var side = '<div class="side">' + (d && top ? '<div style="display:flex;flex-direction:column;gap:8px">' + top + '</div>' : '') + facts + '<div>' + sideBtns + (reopen && d ? '<div style="margin-top:8px">' + reopen + '</div>' : '') + '</div></div>';
      body = '<div class="detail"><div>' + titleBlock + (cancelledFlash ? '<div style="margin-top:16px">' + cancelledFlash + '</div>' : '') + mainCol + '</div>' + side + '</div>';
    } else {
      body = titleBlock + '<div class="btn-row" style="margin-top:16px">' + phoneRow + '</div>' + (cancelledFlash ? '<div style="margin-top:16px">' + cancelledFlash + '</div>' : '') + '<div style="margin-top:16px">' + facts + '</div>' + mainCol;
    }
    var officerSide = past && (org || my === 'to-close' || my === 'closed');
    var page = { nav: officerSide ? 'closing' : 'events', back: officerSide ? 'Closing queue' : 'Events', body: body, actionBar: bar || null, toast: st.toast };
    page.overlay = eventOverlay(ctx, st, e, my, guests);
    return page;
  }

  function eventOverlay(ctx, st, e, my, guests) {
    var d = isD(ctx), ov = st.overlay;
    var green = function (t, act, o) { return function (s) { return U.btn(t, mix({ v: 'primary', size: s, act: act }, o)); }; };
    var dangerB = function (t, act) { return function (s) { return U.btn(t, { v: 'danger', size: s, act: act }); }; };
    switch (ov) {
      case 'note': {
        var edit = my === 'signed', over = !!st.noteOver, text = over ? 'I’ll be about 15 minutes late because my lab runs until 1:45 and the 2:00 bus from campus usually gets to the cove around 2:20. I can stay until the end to help carry the bags back to the van, and I’ll bring my own gloves.' : edit ? (st.note || 'I’ll be 15 minutes late.') : '';
        var all = st.noteWho === 'all';
        return SCR.modal(ctx, { title: edit ? 'Edit note' : 'Sign up with a note', body: U.field({ label: 'Note', input: ta(text, 'For example, I’ll be 15 minutes late.', over ? 'error' : 'focus') + '<div class="t-small tnum ev-count' + (over ? ' ev-cbad' : ' muted') + '">' + text.length + ' of 200</div>', err: over ? 'Keep the note to 200 characters.' : null }) +
          '<div style="margin-top:16px">' + radios('Who sees it', [U.radio(!all, 'Only the organisers', 'The organiser and the event’s chairs.', 'ev:set:noteWho:org'), U.radio(all, 'Everyone on the list', 'Everyone signed up, and the organisers.', 'ev:set:noteWho:all')]) + '</div>',
          foot: foot(ctx, edit ? green('Save note', 'ev:notesave') : green('Sign up', 'ev:notesignup'), cancelBtn()), stack: true });
      }
      case 'attend': case 'attendedit': {
        var times = st.attendMode === 'times', closedNow = !!st.attendClosed;
        var b = (closedNow ? U.flash('danger', 'This event was closed, so attendance can’t be sent. Ask the organiser.') + '<div style="height:16px"></div>' : '') +
          '<p class="t-small muted">The closer approves it when they close the event. It doesn’t give credit by itself.</p><div style="margin-top:16px">' + U.segs([['Summary', null, ''], ['Times', null, '']], times ? 1 : 0, { aria: 'How to report it', act: 'ev:attendmode' }) + '</div><div style="margin-top:16px">' +
          (times ? two(U.field({ label: 'Arrived', inp: { value: '9:00 AM' } }), U.field({ label: 'Left', inp: { value: '12:15 PM' } })) + '<div class="t-small muted" style="margin-top:8px">Times are Pacific</div>'
            : U.field({ label: 'What you did', input: ta(ov === 'attendedit' ? 'Came at 10 and sorted cans until noon.' : '', 'For example, came at 10 and sorted cans until noon.', 'focus') })) + '</div>';
        return SCR.modal(ctx, { title: 'Submit attendance', body: b, foot: foot(ctx, green(ov === 'attendedit' ? 'Save changes' : 'Submit attendance', 'ev:attendsent', { disabled: closedNow }), cancelBtn()), stack: true });
      }
      case 'share': {
        var b2 = U.field({ label: 'Link for members', hint: 'Opens the event in HQ, for members who can see it.', input: code('hq.aposdsu.org/events/beach-cleanup-mar-18', 'link for members') }) +
          (st.org ? U.field({ label: 'Public link', hint: 'Anyone with this link can see the title, time, place and description, and save it to their own calendar.', input: code('calendar.google.com/calendar/event?eid=YmVhY2gtY2xlYW51cA', 'public link') }) : '') +
          (ctx.size === 'phone' ? '<div style="margin-top:16px">' + U.btn('Share with another app', { icon: 'share', full: true, size: 'lg' }) + '</div>' : '');
        return SCR.modal(ctx, { title: 'Share event', body: b2 });
      }
      case 'cancel': {
        var told = mlist(['jl', 'nw', 'gl']);
        var aff = U.box({ title: (e.signed + guests.length || 16) + ' people are told', body: told.map(function (m) { return U.row({ lead: U.av(m, 32), title: esc(U.name(m)) }); }).join('') +
          U.row({ lead: U.av(null, 32, { icon: 'mail' }), title: 'Sam Rivera', meta: 'Guest. Google sends their update.' }) + '<a href="#" class="row row-link"><div class="row-main" style="color:var(--link)">Show 12 more</div></a>' });
        return confirmBox(ctx, { title: 'Cancel this event?', text: 'It stays in HQ, marked cancelled, and never counts toward anyone’s progress. Everyone signed up gets an email.',
          extra: '<div style="margin-top:16px">' + U.field({ label: 'Message', opt: true, hint: 'Added to the email.', input: ta('High surf warning for Thursday. We’ll pick a new date soon.') }) + '</div>' +
            (st.repeat ? '<div style="margin-top:16px">' + radios('', [U.radio(true, 'This event'), U.radio(false, 'This and following events'), U.radio(false, 'All events')]) + '</div>' : ''),
          affected: aff, danger: dangerB('Cancel event', 'ev:cancelled'), cancel: cancelBtn('Keep event') });
      }
      case 'delete': {
        var closed = my === 'closed';
        var aff2 = U.box({ body: U.fact('users', e.signed + ' members' + (guests.length ? ' and ' + guests.length + ' guests' : '') + ' lose their spot') +
          (e.signed ? U.fact('bell', e.signed + ' members get a notification in HQ', 'And by email or push, if they turned it on.') : '') +
          (closed ? U.fact('award', (e.approved != null ? e.approved : e.signed) + ' members lose the credit closing gave', esc(e.credit.join(', '))) : '') +
          // The event's calendar, or its main requirement's calendar when the sample data names none.
          U.fact('calendar-x', 'It comes off the ' + esc((e.cal || e.credit[0].replace(/ [\d.]+h?$/, '') + ' calendar').replace(/ calendar$/, '')) + ' calendar in Google', guests.length ? 'Guests get Google’s cancellation.' : null) +
          U.fact('paperclip', '3 files are deleted') });
        return confirmBox(ctx, { title: 'Delete this event?', text: 'This can’t be undone. HQ deletes its sign-up list, files and check-ins.' + (e.signed ? ' Members signed up get a notification.' : ''), affected: aff2,
          after: my === 'cancelled' ? '' : '<p class="t-small muted" style="margin-top:12px">To keep it in HQ and email everyone signed up, cancel it instead. <a href="#" data-act="ev:ov:cancel">Cancel it instead</a></p>',
          danger: dangerB('Delete event', 'ev:deleted'), cancel: cancelBtn() });
      }
      case 'guests': {
        var byName = st.guestMode === 'name', isFull = !!st.guestsFull;
        var fld = byName ? '<div class="field"><div class="f-label"><span>Name</span></div><div class="f-hint">They’re on the list, but nobody contacts them.</div><div class="ev-add">' + U.input({ value: 'Dana Ortiz', state: isFull ? 'disabled' : 'focus', cls: 'grow' }) + U.btn('Add', { size: d ? 'md' : 'lg', disabled: isFull }) + '</div></div>'
          : '<div class="field"><div class="f-label"><span>Email addresses</span></div><div class="f-hint">Google emails each one an invitation from the Service calendar. They answer in Google.</div><div class="ev-add">' + U.input({ ph: 'name@example.com', state: isFull ? 'disabled' : 'focus', cls: 'grow' }) + U.btn('Add', { size: d ? 'md' : 'lg', disabled: isFull }) + '</div></div>';
        var chosenL = isFull ? '' : '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, 32, { icon: 'mail' }), name: 'sam.rivera@gmail.com', meta: 'Email' }) + U.chosen({ lead: '<span class="av s32" aria-hidden="true"><span class="lt">DO</span></span>', name: 'Dana Ortiz', meta: 'Name only' }) + '</div>' + (st.guestsOver ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Only 1 spot is left. Remove a guest or raise the attendance limit.</span></div>' : '<div class="t-small muted" style="margin-top:8px">6 spots left.</div>');
        var b3 = (isFull ? U.flash('attention', 'The event is full. Raise the attendance limit to add guests.', '<a href="#" class="ul" data-act="ev:edit">Edit event</a>') + '<div style="height:16px"></div>' : '') +
          U.segs([['By email', null, ''], ['By name only', null, '']], byName ? 1 : 0, { aria: 'How to add them', act: 'ev:guestmode' }) + '<div style="margin-top:16px">' + fld + '</div>' + chosenL;
        return SCR.modal(ctx, { title: 'Add guests', body: b3, foot: foot(ctx, green(isFull ? 'Add guests' : 'Add 2 guests', 'ev:guestsadded', { disabled: isFull }), cancelBtn()), stack: true });
      }
      case 'removeguest':
        return confirmBox(ctx, { title: 'Remove Sam Rivera?', text: 'Google tells them they’re no longer invited.', danger: dangerB('Remove guest', 'ev:toast:Removed from the list.'), cancel: cancelBtn() });
      case 'fileremove':
        return confirmBox(ctx, { title: 'Remove Beach cleanup flyer.png?', text: 'It’s deleted for everyone.', danger: dangerB('Remove file', 'ev:toast:Removed.'), cancel: cancelBtn() });
      case 'linked': return linkedSheet(ctx, e, st);
    }
    return '';
  }
  function linkedSheet(ctx, e, st) {
    if (!e.linked) return '';
    return SCR.modal(ctx, { title: 'Linked events', body: '<p class="muted t-small" style="margin-bottom:8px">Credit comes after you attend all ' + e.linked.of + '.</p>' + U.box({ body: e.linked.parts.map(function (pp, i) {
      return U.row({ title: esc(pp[0]), meta: esc(pp[1]), link: true, act: 'close-overlay', right: '<span class="ev-right">' + (i === 0 ? U.lbl('', 'This event') : '') + (i === 0 && st.attended ? U.lbl('done', 'Attended') : '') + '</span>' });
    }).join('') }) });
  }

  // The member's event page keeps its own code (screens.js); these states and overlays are drawn here.
  var baseEvent = S.event;
  var OWN = { note: 1, attend: 1, attendedit: 1, share: 1, linked: 1 };
  S.event = function (ctx, st) {
    st = st || {};
    if (st.org || st.cancelled || st.my === 'ended' || st.my === 'sent' || st.files || st.guests) return evPage(ctx, st);
    var r = baseEvent(ctx, st);
    // Share opens its sheet everywhere.
    r.body = r.body.replace(/<button class="btn( invisible)?" type="button">(<svg[\s\S]*?<\/svg>)<span class="lt">Share<\/span>/g, '<button class="btn$1" type="button" data-act="ev:ov:share">$2<span class="lt">Share</span>');
    if (OWN[st.overlay]) {
      var e = findEvent(st.id || 'e1');
      var my = st.my || (e.my === 'signed' ? 'signed' : 'none');
      r.overlay = eventOverlay(ctx, st, e, my, []);
    }
    if (st.volunteer) volunteer(ctx, st, r);
    return r;
  };
  // Volunteer to chair (decided 2026-12-06). st.volunteer: the event lets members volunteer; st.chaired: the viewer just did;
  // st.chairsFull: the chair limit is reached. A default button next to Share (phones), an invisible one under Share in the right column
  // (tablets, where secondary actions sit there; Tablets › the event page), or under the primary action (desktop).
  function volunteer(ctx, st, r) {
    var e = findEvent(st.id || 'e1'), d = isD(ctx);
    if (st.chaired) {
      r.body = r.body.replace(/Event chair <b style="color:var\(--fg-default\)">([^<]*)<\/b>/, 'Event chairs <b style="color:var(--fg-default)">$1</b>, <b style="color:var(--fg-default)">' + esc(U.name(D.member(D.me))) + '</b>');
      return;
    }
    if (st.chairsFull) return;
    var act = st.volAct || 'rsm:ev-volunteer:my=signed|chaired=true|toast=You’re a chair for ' + e.title.replace(/ at .*$/, '') + '.';
    if (d) {
      var btn = U.btn('Volunteer to chair', { size: 'lg', full: true, act: act });
      r.body = r.body.replace(/(<div class="side"><div style="display:flex;flex-direction:column;gap:8px">[\s\S]*?)(<\/div><section class="box)/, function (m, a, b) { return a + btn + b; });
    } else if (ctx.size === 'tablet') {
      var tbtn = U.btn('Volunteer to chair', { v: 'invisible', size: 'lg', full: true, icon: 'hand', act: act });
      r.body = r.body.replace(/(<span class="lt">Share<\/span><\/button>)/, function (m) { return m + tbtn; });
    } else {
      var pbtn = U.btn('Volunteer to chair', { act: act });
      r.body = r.body.replace(/(<button class="btn" type="button"[^>]*>(<svg[\s\S]*?<\/svg>)?<span class="lt">Share<\/span><\/button>)/, function (m) { return m + pbtn; });
    }
  }
  // The Carpools row by where the member stands, as four facts boxes.
  S.evCarRows = function (ctx) {
    var box = function (v) { return U.box({ body: U.fact('car', 'Carpools', v, { link: true }) }); };
    var body = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Beach cleanup at Mission Bay</h1><div class="ph-sub">The Carpools row in the facts box, by where the member stands</div></div></div><div class="stack">' +
      ['3 cars · 4 seats left', CAR_ROW.none, CAR_ROW.riding, CAR_ROW.driving, CAR_ROW.stopped].map(box).join('') + '</div>';
    return { nav: 'events', back: 'Events', width: 'form', body: body };
  };
  S.evOrg = function (ctx, st) { return evPage(ctx, mix({ id: 'e1', org: true, files: 'some', guests: true }, st)); };
  S.evMember = function (ctx, st) { return evPage(ctx, mix({ id: 'p4', my: 'ended' }, st)); };
  // Beach cleanup with volunteering on (up to 2 chairs, Jordan Lee is the first): the member's page, before and after volunteering.
  S.evVolunteer = function (ctx, st) { var r = S.event(ctx, mix({ id: 'e1', my: 'none', clash: false, volunteer: true }, st)); r.nav = 'events'; return r; };

  /* ================= Close event page: name the event; Change credit ================= */
  var baseClose = S.close;
  S.close = function (ctx, st) {
    st = st || {};
    var r = baseClose(ctx, st), e = findEvent(st.id || 'p1');
    if (st.overlay === 'credit') {
      r.overlay = SCR.modal(ctx, { title: 'Change credit', body: '<p class="t-small muted" style="margin-bottom:16px">For Marcus Brown at ' + esc(e.title) + '.</p>' +
        U.field({ label: 'Service', hint: 'The event gives Service 3h.', input: num('2', 'hours', { w: 96 }) }) + U.field({ label: 'Fellowship', input: num('1', 'events', { w: 96 }) }),
        foot: foot(ctx, function (s) { return U.btn('Save credit', { v: 'primary', size: s, act: 'ev:toast:Credit changed.' }); }, cancelBtn()), stack: true });
    }
    return r;
  };

  /* ================= The closing queue ================= */
  var QUEUE = [
    { id: 'q1', title: 'Spring recruitment table', ended: 'Fri, Mar 5', days: 10, list: 6, sent: 2, credit: ['Leadership 1'], mine: false },
    { id: 'q2', title: 'Leadership retreat planning', ended: 'Mon, Mar 8', days: 7, list: 9, sent: 0, credit: ['Leadership 1'], mine: true },
    { id: 'p1', title: 'Blood drive volunteers', ended: 'Sat, Mar 13', days: 2, list: 8, sent: 1, credit: ['Service 3h', 'Fellowship 1'], mine: true },
    { id: 'q4', title: 'Coffee with alumni', ended: 'Sun, Mar 14', days: 1, list: 12, sent: 3, credit: ['Fellowship 1'], mine: false }
  ];
  function waitTxt(q) { return q.days + (q.days === 1 ? ' day' : ' days'); }
  // st.tab mine|all, st.only (an organiser with no permission to close others' events), st.empty, st.loading, st.failed, st.p1closed
  S.closingQueue = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), tab = st.only ? 'mine' : st.tab || 'all';
    var rows = QUEUE.filter(function (q) { return !(st.p1closed && q.id === 'p1'); });
    var mineN = rows.filter(function (q) { return q.mine; }).length;
    if (tab === 'mine') rows = rows.filter(function (q) { return q.mine; });
    if (st.empty) rows = [];
    var head = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Closing queue</h1></div></div>' +
      (st.only ? '' : '<div class="bleed">' + U.tabs([{ t: 'Mine', n: st.empty ? 0 : mineN, cur: tab === 'mine', act: 'ev:qtab:mine' }, { t: 'All', n: st.empty ? 0 : QUEUE.length - (st.p1closed ? 1 : 0), cur: tab === 'all', act: 'ev:qtab:all' }]) + '</div><div style="height:16px"></div>');
    var go = function (q) { return 'close:' + (ctx.size === 'phone' ? 'p1' : q.id); }; // every row's page is drawn from p1's placeholder data
    var body;
    if (st.failed) body = U.box({ title: 'Waiting to be closed', body: '<div class="row" style="display:block">' + U.flash('danger', 'Couldn’t load the closing queue.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) + '</div>' });
    else if (st.loading) body = U.box({ title: 'Waiting to be closed', body: d ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Event</th><th>Ended</th><th class="r">Waiting</th><th class="r">On the list</th><th class="r">Sent attendance</th><th>Credit</th></tr></thead></table></div>' + U.skelRows(5) : U.skelRows(3) });
    else if (!rows.length) body = U.box({ title: 'Waiting to be closed', counter: 0, body: U.emptyRow('No events waiting to be closed.') });
    else if (d) {
      body = U.box({ title: 'Waiting to be closed', counter: rows.length, body: '<div class="tbl-wrap"><table class="tbl ev-q"><thead><tr><th>Event</th><th>Ended</th><th class="r">Waiting</th><th class="r">On the list</th><th class="r">Sent attendance</th><th>Credit</th></tr></thead><tbody>' + rows.map(function (q) {
        var over = q.days > 7;
        return '<tr class="row-link" data-go="' + go(q) + '"><td><a href="#" class="strong" data-go="' + go(q) + '">' + esc(q.title) + '</a></td><td class="nw tnum">' + esc(q.ended) + '</td><td class="r nw">' + (over ? '<span class="ev-over">' + U.lbl('danger', 'Overdue') + '<span class="tnum">' + waitTxt(q) + '</span></span>' : '<span class="tnum">' + waitTxt(q) + '</span>') + '</td><td class="r tnum">' + q.list + '</td><td class="r tnum">' + q.sent + '</td><td><div class="labels">' + q.credit.map(function (c) { return U.reqLbl(c); }).join('') + '</div></td></tr>';
      }).join('') + '</tbody></table></div>' });
    } else {
      body = U.box({ title: 'Waiting to be closed', counter: rows.length, body: rows.map(function (q) {
        var over = q.days > 7;
        return U.row({ title: esc(q.title), meta: 'Ended ' + esc(q.ended) + ' · waiting ' + waitTxt(q) + ' · ' + q.list + ' on the list' + (q.sent ? ' · ' + q.sent + ' sent attendance' : ''), link: true, go: go(q), extra: '<div class="labels row-labels">' + (over ? U.lbl('danger', 'Overdue') : '') + q.credit.map(function (c) { return U.reqLbl(c); }).join('') + '</div>' });
      }).join('') });
    }
    // Details panel (tablet and desktop): a row opens its closing page in the panel.
    body = SCR.panelRows(ctx, body, 'close', 'closing', st.panel);
    var cov = st.panel && ctx.size !== 'phone' ? SCR.pagePanel(ctx, 'close:p1', { title: (QUEUE.filter(function (q) { return q.id === st.panel; })[0] || QUEUE[0]).title, list: rows.map(function (q) { return q.id; }), key: st.panel, at: 'closing' }) : '';
    return { nav: 'closing', width: d ? 'wide' : '', body: head + body, overlay: cov || undefined };
  };

  /* ================= Carpools ================= */
  var CARS = [
    { driver: 'jl', seats: 3, riders: ['nw', 'gl'], from: 'Aztec Student Union lot at 1:30 PM' },
    { driver: 'sg', seats: 4, riders: ['en'], from: null },
    { driver: 'mb', seats: 2, riders: ['lp', 'zm'], from: 'Villa Alvarado at 1:20 PM' }
  ];
  // st.state signed|riding|driving|stopped|notsigned|empty|loading; st.overlay offer|change|stop|drivermenu
  S.carpools = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), s = st.state || 'signed', e = findEvent('e1');
    var cars = CARS.map(function (c) { return { driver: c.driver, seats: c.seats, riders: c.riders.slice(), from: c.from }; });
    if (s === 'riding') cars[0].riders.push(D.me);
    if (s === 'driving') cars.unshift({ driver: D.me, seats: 3, riders: ['hp', 'am'], from: 'Parking structure 6 at 1:30 PM' });
    var free = !(s === 'riding' || s === 'driving') && s !== 'notsigned';
    var big = ctx.size !== 'phone', sub = esc(e.title) + ' · ' + esc(e.date) + ', ' + esc(e.time);
    var offerBtn = free && s !== 'empty' && s !== 'loading';
    var head = '<div class="ph"><div style="flex:1;min-width:0"><h1 class="t-page">Carpools</h1><div class="ph-sub">' + sub + '</div></div>' + (offerBtn && big ? U.btn('Offer to drive', { v: 'primary', size: 'lg', act: 'ev:ov:offer' }) : '') + '</div>' +
      (offerBtn && !big ? U.btn('Offer to drive', { full: true, size: 'lg', act: 'ev:ov:offer', attrs: { style: 'margin:-4px 0 16px' } }) : '');
    var flashH = s === 'stopped' ? U.flash('attention', 'Jordan Lee stopped driving, so you don’t have a seat. Take another one below.') + '<div style="height:16px"></div>'
      : s === 'notsigned' ? U.flash('info', 'Sign up for the event to drive or take a seat.') + '<div style="height:16px"></div>' : '';
    if (s === 'stopped') cars.shift();
    var body;
    if (s === 'loading') body = '<div class="stack">' + U.box({ head: '<span class="skel" style="width:40%;height:12px"></span>', body: U.skelRows(2) }) + U.box({ head: '<span class="skel" style="width:35%;height:12px"></span>', body: U.skelRows(2) }) + '</div>';
    else if (s === 'empty') body = U.box({ body: U.empty({ icon: 'car', title: 'No one’s driving yet', text: 'Offer to drive and others can take a seat.', btn: U.btn('Offer to drive', { size: d ? 'md' : 'lg', act: 'ev:ov:offer' }) }) });
    else body = '<div class="stack">' + cars.map(function (c, i) {
      var left = c.seats - c.riders.length, own = c.driver === D.me, inIt = c.riders.indexOf(D.me) >= 0;
      var aside = (left ? '<span class="tnum">' + left + ' of ' + c.seats + ' seats left</span>' : U.lbl('', 'Full'));
      var act = own ? anchor(U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for your car', size: 'md', act: 'ev:ov:drivermenu' }), st.overlay === 'drivermenu', [{ t: 'Change seats…', icon: 'pencil', act: 'ev:ov:change' }, { t: 'Stop driving…', icon: 'x', danger: true, act: 'ev:ov:stop' }], true)
        : inIt ? U.btn('Leave car', { size: d ? 'sm' : 'lg', full: ctx.size === 'phone', act: 'ev:car:signed:Left the car.' })
        : free && left ? U.btn('Take a seat', { size: d ? 'sm' : 'lg', full: ctx.size === 'phone', act: 'ev:car:riding:You’re riding with ' + U.name(D.member(c.driver)) + '.' }) : '';
      // Phones: the seat button is the box's last row, so the header keeps the driver's name on one line.
      var lastRow = ctx.size === 'phone' && !own && act ? '<div class="row">' + act + '</div>' : '';
      if (lastRow) act = '';
      var dm = D.member(c.driver);
      var riders = (c.from ? '<div class="row t-small muted">Leaving from ' + esc(c.from) + '</div>' : '') + c.riders.map(function (r) { var m = D.member(r); return U.row({ lead: U.av(m, d ? 24 : 32), title: esc(U.name(m)), right: r === D.me ? U.lbl('accent', 'You') : '' }); }).join('') +
        (c.riders.length ? '' : U.emptyRow('No riders yet.')) + lastRow;
      return U.box({ head: '<span class="ev-car">' + U.av(dm, 24) + '<h2 class="t-section">' + esc(own ? 'Your car' : U.name(dm) + '’s car') + '</h2></span>', aside: '<span class="ev-caraside">' + aside + act + '</span>', body: riders });
    }).join('') + '</div>';
    var overlay = '';
    if (st.overlay === 'offer' || st.overlay === 'change') {
      var ch = st.overlay === 'change', bad = !!st.seatErr;
      overlay = SCR.modal(ctx, { title: ch ? 'Change seats' : 'Offer to drive', body: U.field({ label: 'Seats for riders', input: num(bad ? '0' : ch ? '3' : '3', null, { w: 72, state: bad ? 'error' : '' }), err: bad ? 'You have 2 riders, so you need at least 2 seats.' : null }) +
        U.field({ label: 'Leaving from', opt: true, inp: { ph: 'For example, the Aztec Student Union lot', value: ch ? 'Parking structure 6' : '' } }) + U.field({ label: 'Leaving at', opt: true, inp: { ph: 'Time', value: ch ? '1:30 PM' : '' } }),
        foot: foot(ctx, function (sz) { return U.btn(ch ? 'Save changes' : 'Offer to drive', { v: 'primary', size: sz, act: ch ? 'ev:toast:Saved.' : 'ev:car:driving:You’re driving. 3 seats are open.' }); }, cancelBtn()), stack: true });
    } else if (st.overlay === 'stop') {
      overlay = confirmBox(ctx, { title: 'Stop driving?', text: 'Your 2 riders are told and lose their seat.', danger: function (sz) { return U.btn('Stop driving', { v: 'danger', size: sz, act: 'ev:car:signed:You stopped driving. Your 2 riders were told.' }); }, cancel: cancelBtn('Keep driving') });
    }
    return { nav: 'events', back: e.title, body: flashH ? head + flashH + body : head + body, overlay: overlay, toast: st.toast };
  };

  /* ================= Sharing a calendar ================= */
  // st.canShare, st.adding (the member adds signed-up events to Google Calendar), st.typed, st.failed
  function calShare(ctx, st) {
    var d = isD(ctx), can = st.canShare !== false;
    var people = '<div class="form-section" style="margin-top:0"><h2 class="t-section">Share with specific people</h2>' +
      '<div class="field"><div class="f-hint">They can see all event details. Google emails them a link.</div><div class="ev-add">' + U.input({ ph: 'name@example.com', cls: 'grow', state: 'focus' }) + U.btn('Add', { size: d ? 'md' : 'lg' }) + '</div></div>' +
      (st.typed ? '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, 32, { icon: 'mail' }), name: 'service.chair@apo-ucsd.org', meta: 'Email' }) + U.chosen({ lead: U.av(null, 32, { icon: 'mail' }), name: 'advisor@sdsu.edu', meta: 'Email' }) + '</div>' : '') +
      '<div style="margin-top:16px">' + U.box({ title: 'Shared with', counter: 2, body: ['ic.service@apo-region.org', 'kappa.chapter@gmail.com'].map(function (a) { return '<div class="chosen">' + U.av(null, 32, { icon: 'mail' }) + '<div class="row-main"><div class="row-title">' + esc(a) + '</div><div class="row-meta">Can see all event details</div></div>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Stop sharing with ' + a, act: 'ev:toast:Stopped sharing with ' + a + '.' }) + '</div>'; }).join('') }) + '</div></div>';
    var sub = '<div class="form-section"' + (can ? '' : ' style="margin-top:0"') + '><h2 class="t-section">Subscribe</h2>' +
      (st.adding !== false ? U.flash('attention', 'You already add events you sign up for to Google Calendar. Subscribing as well shows them twice.', null, { extra: '<div style="margin-top:8px">' + U.btn('Turn off adding', { size: 'sm', act: 'ev:toast:Saved. HQ no longer adds the events you sign up for.' }) + '</div>' }) + '<div style="height:16px"></div>' : '') +
      U.field({ label: 'Public URL to this calendar', input: code('calendar.google.com/calendar/embed?src=service%40hq.aposdsu.org', 'public URL') }) +
      U.field({ label: 'Public address in iCal format', input: code('calendar.google.com/calendar/ical/service%40hq.aposdsu.org/public/basic.ics', 'iCal address') }) +
      '<p class="t-small muted" style="margin-top:12px">In Google Calendar, choose Other calendars, then From URL, and paste the iCal address. In Apple Calendar, choose File, then New Calendar Subscription.</p>' +
      (ctx.size === 'phone' ? '<div class="ev-2" style="margin-top:16px">' + U.btn('Add to Google Calendar', { size: 'lg', full: true }) + U.btn('Add to Apple Calendar', { size: 'lg', full: true }) + '</div>' : '') + '</div>';
    var n = st.typed ? 2 : 0;
    var f = can ? foot(ctx, function (s) { return U.btn(n ? 'Share with ' + n + ' people' : 'Share', { v: 'primary', size: s, disabled: !n, act: 'ev:toast:Shared with 2 people.' }); }, function (s) { return U.btn('Close', { size: s, act: 'close-overlay' }); }) : null;
    return SCR.modal(ctx, { title: 'Share Service calendar', body: (st.failed ? U.flash('danger', 'Google didn’t share the calendar. Try again.') + '<div style="height:16px"></div>' : '') + (can ? people : '') + sub, foot: f, stack: true, cls: ctx.size === 'phone' ? (can ? 'tall' : '') : 'ev-wide' });
  }
  S.calShare = function (ctx, st) {
    st = st || {};
    var r = S.events(ctx, {});
    r.overlay = calShare(ctx, st);
    return r;
  };
  // The Calendars sheet (on the Events page) gets a Share button on each chapter calendar's row.
  var baseEvents = S.events;
  S.events = function (ctx, st) {
    var r = baseEvents(ctx, st);
    if (r.overlay && st && st.overlay === 'cals') {
      r.overlay = r.overlay.replace(/<button class="([^"]*cal-pal[^"]*)" type="button" data-act="calcolor:([^"]+)"/g, function (m, cls, name) {
        return U.btn('', { v: 'icon', icon: 'share', aria: 'Share ' + name + ' calendar', act: 'ev:go:cal-share', size: 'md', cls: 'cal-share' }) + m;
      });
    }
    return r;
  };

  /* ================= Demo actions (ev:<command>) ================= */
  // api: { route, id, go, toast, render, act, overlay(v) }
  function act(Sd, v, api) {
    var p = v.split(':'), k = p[0], a = p[1], b = p.slice(2).join(':');
    var routeSt = function () { var r = Sd.route === 'event' ? 'ev-' + (Sd.params.id || 'e1') : Sd.route; if (r === '__proto__' || r === 'constructor' || r === 'prototype') return {}; if (!Object.prototype.hasOwnProperty.call(Sd.rs, r)) Sd.rs[r] = {}; return Sd.rs[r]; };
    switch (k) {
      case 'ov': Sd.overlay = Sd.overlay === 'ev-' + a && (a === 'more' || a === 'guestmenu' || a === 'drivermenu') ? null : 'ev-' + a; break;
      case 'set': if (a === '__proto__' || a === 'constructor' || a === 'prototype') break; routeSt()[a] = b; if (Sd.overlay === 'ev-custom') Sd.overlay = null; if (a === 'repeat' && b === 'custom') Sd.overlay = null; if (k === 'set' && a === 'repeat') break; break;
      case 'toast': Sd.overlay = null; api.toast(p.slice(1).join(':')); break;
      case 'saved': Sd.overlay = null; api.toast(p.slice(1).join(':')); break;
      case 'go': api.go(a === 'carpools' ? 'carpools' : a); return true;
      case 'edit': Sd.rs['event-form'] = { mode: 'edit' }; api.go('event-form'); return true;
      case 'notesave': routeSt().note = 'I’ll be 15 minutes late.'; Sd.overlay = null; api.toast('Saved.'); break;
      case 'notesignup': routeSt().note = 'I’ll be 15 minutes late.'; Sd.overlay = null; api.act('signup'); return true;
      case 'attendmode': routeSt().attendMode = a === '1' ? 'times' : 'summary'; break;
      case 'attendsent': routeSt().my = 'sent'; Sd.overlay = null; api.toast('Attendance sent.'); break;
      case 'cancelled': routeSt().cancelled = true; Sd.overlay = null; api.toast('Cancelled. Emails are on their way.'); break;
      case 'deleted': Sd.overlay = null; api.go('events'); api.toast('Deleted. Everyone signed up was notified.'); api.render(); return true;
      case 'guestmode': routeSt().guestMode = a === '1' ? 'name' : 'email'; break;
      case 'guestsadded': Sd.overlay = null; api.toast('Added 2 guests.'); break;
      case 'qtab': routeSt().tab = a; break;
      case 'car': routeSt().state = a; Sd.overlay = null; api.toast(b); break;
      default: return false;
    }
    api.render();
    return true;
  }

  // SCR.render looks screens up by route id.
  S['ev-org'] = S.evOrg; S['ev-member'] = S.evMember; S['cal-share'] = S.calShare; S['ev-carrows'] = S.evCarRows; S['ev-volunteer'] = S.evVolunteer;

  window.EVENTS = { act: act, evPage: evPage, placeFact: placeFact, closedLine: closedLine };
})();
