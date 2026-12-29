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
  if (!D.past.filter(function (x) { return x.id === 'p4'; }).length) D.past.push({ id: 'p4', title: 'Food drive at Vons', date: 'Sun, Mar 14', time: '10:00 AM–1:00 PM', credit: ['Service 3h'], signed: 9, cap: 12, state: 'to-close', org: 'pr', chair: 'nw', place: 'Vons, College Ave', address: '6155 El Cajon Blvd, San Diego', cal: 'Service calendar', about: 'We stand by the doors with lists of what the food bank needs, and box what shoppers give.' });

  // The Carpools row's wording (DESIGN.md › Carpools), matching the Carpools page's cars.
  D.events.forEach(function (x) { if (x.id === 'e1') x.carpools = '3 cars · 4 seats left'; });
  var CAR_ROW = { none: 'No one’s driving yet', riding: 'You’re riding with Jordan Lee', driving: 'You’re driving · 1 seat left', stopped: 'You don’t have a seat' };

  /* ---------- Shared pieces ---------- */
  // A sample screen's event (e1, p1) that a test data set doesn't have (New chapter has none) comes from Typical.
  function findEvent(id) { var all = D.events.concat(D.past, D.calOnly || []); for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i]; if (window.TD && TD.active() !== 'typical') { all = TD.typical('events').concat(TD.typical('past')); for (i = 0; i < all.length; i++) if (all[i].id === id) return all[i]; return D.events[1] || D.events[0] || TD.typical('events')[1]; } return D.events[1]; }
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
  // The event form's Files (Kingsley, 2026-12-08): the label and hint, the files so far, then "Add file", which opens the Add file
  // dialog (comms.js, Components › File upload field › The Add file dialog). Phones: full width; tablet and desktop: natural width, left-aligned.
  function filesField(ctx, label, hint, opt, rows) {
    return '<div class="field"><div class="f-label"><span>' + esc(label) + '</span>' + (opt ? '<span class="opt">Optional</span>' : '') + '</div><div class="f-hint">' + esc(hint) + '</div>' +
      (rows ? '<div class="box ev-fbox">' + rows + '</div>' : '') + '<div class="ev-fadd">' + U.btn('Add file', { icon: 'plus', full: ctx.size === 'phone', size: isD(ctx) ? 'md' : 'lg', act: 'af:open:event-form' }) + '</div></div>';
  }
  // The Add file dialog with an event's rules: HQ's own storage, images or PDFs up to 10 MB, several files, no name field for uploads.
  function addFile(ctx, st, r) {
    var u = UPLOADS[(+st.up || 0) % UPLOADS.length];
    return window.ADDFILE ? window.ADDFILE.dialog(ctx, st, { r: r, ev: true, drive: true, file: [u[2] === 'image' ? 'image' : 'pdf', u[0], u[1]], big: [['pdf', 'Parking map.pdf', 'PDF · 14 MB'], 'Parking map.pdf is 14 MB. Files can be up to 10 MB.'], kind: [['other', 'Parking map.heic', 'File · 2.1 MB'], 'HQ takes images (PNG or JPG) and PDFs.'] }) : '';
  }
  // The place row (DESIGN.md › Facts list › Links): the whole row opens maps, with an external-link icon where a chevron goes.
  function placeFact(place, address) { return U.fact('map-pin', esc(place), esc(address), { link: true, act: 'toast:Opens in maps.' }).replace(I('chevron-right', 16, 'chev'), I('external-link', 16, 'chev')); }
  // A saved file's row: the whole row opens the file; the trash button keeps its own target on the right.
  // th: a linked file's thumbnail (Components › File preview › Thumbnails); without one, the kind's icon.
  function fileLink(name, meta, icon, trash, th) {
    if (th && window.ADDFILE && window.ADDFILE.thumb[th]) return fileLink(name, meta, icon, trash).replace('<span class="thumb">' + I(icon, 16) + '</span>', '<span class="thumb fp-th"><img src="' + window.ADDFILE.thumb[th] + '" alt=""></span>');
    return '<div class="file-row ev-frow"><a href="#" class="ev-fopen" aria-label="Open ' + esc(name) + '" data-act="toast:Opens in a new tab."></a><span class="thumb">' + I(icon, 16) + '</span><div class="row-main"><div class="fn">' + esc(name) + '</div><div class="row-meta">' + esc(meta) + '</div></div>' + (trash || '') + '</div>';
  }
  // Uploads in the demo (ev:fupload): each choice uploads the next placeholder file in place; st.up counts them, st.gone lists removed names.
  var UPLOADS = [['Parking map.pdf', 'PDF · 3.4 MB', 'file-text'], ['Supply list.pdf', 'PDF · 220 KB', 'file-text'], ['Cove map.png', 'PNG · 640 KB', 'image']];
  function fileGone(st, name) { return String(st.gone || '').split('|').indexOf(name) >= 0; }
  function upCount(st) { var n = 0, i; for (i = 0; i < (+st.up || 0); i++) if (!fileGone(st, UPLOADS[i % UPLOADS.length][0])) n++; for (i = 0; i < Math.min(+st.links || 0, 2); i++) if (!fileGone(st, ['Formal ticket design', 'Spring retreat packing list'][i])) n++; return n; }
  // Links added through the Add file dialog's Link side (st.links counts them): a row with the kind and the site.
  var LINKS = [['Formal ticket design', 'Web page · canva.com', 'link', 'web'], ['Spring retreat packing list', 'Google Doc · docs.google.com', 'file-text', 'doc']];
  function upRows(st, trash) {
    var h = '', i;
    for (i = 0; i < Math.min(+st.up || 0, UPLOADS.length); i++) { var u = UPLOADS[i]; if (!fileGone(st, u[0])) h += fileLink(u[0], u[1], u[2], trash ? trash(u[0]) : ''); }
    // A link has nothing to delete, so removing one asks nothing: it goes at once, with "Link removed." and Undo (File upload field, 2026-12-08).
    for (i = 0; i < Math.min(+st.links || 0, LINKS.length); i++) { var k = LINKS[i]; if (!fileGone(st, k[0])) h += fileLink(k[0], k[1], k[2], trash ? trash(k[0]).replace(/data-act="[^"]*"/, 'data-act="ev:frm:' + U.esc(k[0]) + ':link"') : '', k[3]); }
    return h;
  }
  function upping(st) { return st.uploading === true ? U.fileRow({ name: UPLOADS[(+st.up || 0) % UPLOADS.length][0], uploading: '1.2 of 3.4 MB', pct: 35 }) : ''; }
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
  // Rebuilt after Google Calendar's form (Kingsley, 2026-12-08; DESIGN.md › The event form). A large title; the time line (start
  // date, start time "to" end time, end date) with All day and Repeat under it; then "Event details" and "Find a time" underline
  // tabs. Desktop puts who can see and sign up, the calendar, the people and the sign-up limit in a right column; phones and
  // tablets put them after the details. Every control works in the demo: selects open their list, dates a month calendar, times a
  // list every 15 minutes (or typing), the free-time map takes a click or a drag, and the description is a rich-text editor.

  // More Lucide icons for the form (ISC licence, from lucide-icons/lucide on main).
  ICONS['bold'] = ICONS['bold'] || '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8" />';
  ICONS['italic'] = ICONS['italic'] || '<line x1="19" x2="10" y1="4" y2="4" /><line x1="14" x2="5" y1="20" y2="20" /><line x1="15" x2="9" y1="4" y2="20" />';
  ICONS['underline'] = ICONS['underline'] || '<path d="M6 4v6a6 6 0 0 0 12 0V4" /><line x1="4" x2="20" y1="20" y2="20" />';
  ICONS['heading'] = ICONS['heading'] || '<path d="M6 12h12" /><path d="M6 20V4" /><path d="M18 20V4" />';
  ICONS['list-ordered'] = ICONS['list-ordered'] || '<path d="M11 5h10" /><path d="M11 12h10" /><path d="M11 19h10" /><path d="M4 4h1v5" /><path d="M4 9h2" /><path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02" />';
  ICONS['remove-formatting'] = ICONS['remove-formatting'] || '<path d="M4 7V4h16v3" /><path d="M5 20h6" /><path d="M13 4 8 20" /><path d="m15 15 5 5" /><path d="m20 15-5 5" />';

  /* ---------- Dates and times. Day numbers count from Mar 1, 2027 (as calendar.js): 15 is today, Mon, Mar 15. ---------- */
  var WDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYMS = 864e5, BASE = Date.UTC(2027, 2, 1), TODAY = 15, NOW = 10.5;
  function dtOf(d) { return new Date(BASE + (d - 1) * DAYMS); }
  function wdOf(d) { return dtOf(d).getUTCDay(); }
  function dayLbl(d) { var x = dtOf(d); return WDS[x.getUTCDay()] + ', ' + MONS[x.getUTCMonth()] + ' ' + x.getUTCDate(); }
  function shortDay(d) { var x = dtOf(d); return MONS[x.getUTCMonth()] + ' ' + x.getUTCDate(); }
  function tLbl(h) { h = ((h % 24) + 24) % 24; var hr = Math.floor(h + 1e-9), mn = Math.round((h - hr) * 60); if (mn === 60) { hr++; mn = 0; } return ((hr % 12) || 12) + ':' + String(mn).padStart(2, '0') + ' ' + (hr % 24 >= 12 ? 'PM' : 'AM'); }
  function durLbl(m) { return m < 60 ? m + ' mins' : m === 60 ? '1 hr' : String(+(m / 60).toFixed(2)) + ' hrs'; }
  // Typed times: "2", "2pm", "2:30 PM", "14:30", "230p". A bare 1 to 6 means the afternoon.
  function parseTime(str) {
    var m = /^\s*(\d{1,2})(?:[:.]?(\d{2}))?\s*([ap])?\.?\s*(?:m\.?)?\s*$/i.exec(String(str || ''));
    if (!m) return null;
    var h = +m[1], mn = m[2] ? +m[2] : 0;
    if (mn > 59 || h > 23) return null;
    if (m[3]) { if (h > 12 || h === 0) return null; h = h % 12 + (m[3].toLowerCase() === 'p' ? 12 : 0); } else if (h >= 1 && h <= 6) h += 12;
    return h + mn / 60;
  }
  var ORD = ['first', 'second', 'third', 'fourth', 'last'];
  function repItems(f) {
    var w = WDL[wdOf(f.ds)], nth = ORD[Math.min(4, Math.ceil(dtOf(f.ds).getUTCDate() / 7) - 1)];
    var items = [['Does not repeat', 'none'], ['Every day', 'day'], ['Every week on ' + w, 'week'], ['Every month on the ' + nth + ' ' + w, 'month']];
    if (f.rep === 'rule') items.push(['Every 2 weeks on Tuesday and Thursday', 'rule']);
    return items.concat([['Custom…', 'custom']]);
  }

  /* ---------- What the form holds ---------- */
  // Text typed into the demo's fields (title, description, locations, amounts), kept between redraws. Jumping to the form clears it.
  var FT = {};
  var SUG = [['De Anza Cove', '3000 N Mission Bay Dr, San Diego'], ['Mission Bay Park', '2688 E Mission Bay Dr, San Diego'], ['Mission Trails Regional Park', '1 Father Junipero Serra Trail, San Diego']];
  var DESC = '<p>We’ll pick up litter along the shore with the Mission Bay conservancy. Gloves, bags and grabbers are provided.</p><ul><li>Wear closed-toe shoes.</li><li>Bring water and sunscreen.</li></ul>' +
    // A link pasted on its own, with its preview card under it (Components › Rich-text editor; Link preview card)
    '<p><a href="https://missionbayconservancy.org/volunteer" data-act="rte:link">https://missionbayconservancy.org/volunteer</a></p>' + U.linkCard(U.linkMeta('https://missionbayconservancy.org/volunteer'), { edit: true, id: 'desc1' });
  // New event opens empty, with only sensible defaults: today, the next whole hour, one hour long, everyone, the calendar the
  // organiser used last. Edit event is the same form filled in.
  function formDefaults(edit) {
    return edit
      ? { ds: 18, de: 18, s: 14, e: 17, allDay: false, rep: 'none', see: 'all', signup: 'all', cal: 'Service', title: 'Beach cleanup at Mission Bay', desc: DESC,
        locs: [{ v: 'De Anza Cove, 3000 N Mission Bay Dr, San Diego', note: '' }], credit: [{ r: 'Service', a: '3' }, { r: 'Fellowship', a: '1' }], extra: [], drivers: [],
        limit: '20', dso: null, tso: null, dsl: 17, tsl: 17, opens: 'before', closes: 'half', endsBy: 'on', dend: 70, endsN: '8', organiser: 'pr', chairs: ['jl', 'sg'],
        chairCr: [{ c: 'jl', r: 'Service', a: '1' }, { c: 'sg', r: 'Fellowship', a: '1' }], code: null, remind: 'evening' }
      : { ds: TODAY, de: TODAY, s: Math.ceil(NOW), e: Math.ceil(NOW) + 1, allDay: false, rep: 'none', see: 'all', signup: 'all', cal: 'Service', title: '', desc: '',
        locs: [{ v: '', note: '' }], credit: [{ r: '', a: '' }], extra: [], drivers: [], limit: '', dso: null, tso: null, dsl: null, tsl: null, opens: 'before', closes: 'half', endsBy: 'on', dend: 70, endsN: '8', organiser: D.me, chairs: [],
        chairCr: [], code: null, remind: 'evening' };
  }
  var REP_OLD = { weekly: 'week', daily: 'day', monthly: 'month', custom: 'rule' };
  function formState(st) {
    var def = formDefaults(st.mode === 'edit'), f = {};
    for (var k in def) f[k] = st[k] != null ? st[k] : def[k];
    if (st.rep == null && st.repeat) f.rep = st.repeat;
    if (REP_OLD[f.rep]) f.rep = REP_OLD[f.rep];
    if (st.where === 'online') f.locs = [{ v: 'https://meet.google.com/abc-defg-hij', note: '' }];
    if (st.errors === true && st.e == null) f.e = f.s - 1; // the drawn "two problems" state: the end before the start
    // Sign-ups lock starts the day before at 5:00 PM, or at the start when that has passed (a new event today).
    if (f.dsl == null) { var before = f.ds - 1 > TODAY || (f.ds - 1 === TODAY && 17 > NOW); f.dslD = before ? f.ds - 1 : f.ds; f.tslD = before ? 17 : f.s; }
    return f;
  }
  // A typed value, or the form's own.
  function typed(k, v) { return FT[k] != null ? FT[k] : v; }

  /* ---------- Controls ---------- */
  // A select (Components › Fields › Select): a button showing the choice, its list a popover under it (a sheet on phones past 6 choices).
  // items: [label, value]. o: { ph, aria, help (a line under it describing the choice), err, act (instead of opening its list) }
  function selCtl(ctx, st, key, items, cur, o) {
    o = o || {};
    var open = st.open === key, it = items.filter(function (x) { return String(x[1]) === String(cur); })[0];
    var b = '<button type="button" class="inp select selbtn' + (open ? ' focus' : '') + (o.err ? ' error' : '') + '" aria-haspopup="listbox" aria-expanded="' + open + '"' + (o.aria ? ' aria-label="' + esc(o.aria + (it ? ', ' + it[0] : '')) + '"' : '') + ' data-act="' + (o.act || 'ev:fopen:' + key) + '">' +
      '<span class="v">' + (it ? '<span class="vt">' + esc(it[0]) + '</span>' : '<span class="ph-text">' + esc(o.ph || 'Choose') + '</span>') + '</span>' + I('chevron-down', 16) + '</button>';
    var divided = false;
    var list = open && !o.act ? '<div class="popover menu open-in sel-menu" role="listbox"' + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + '>' + items.map(function (x) {
      var on = it && x[1] === it[1], sub = x[2] ? '<span class="ds-d">' + esc(x[2]) + '</span>' : '';
      // x[3]: why it can't be chosen. Those sit under a divider, disabled, with the reason as their second line.
      if (x[3]) { var div = divided ? '' : '<div class="menu-div" role="separator"></div>'; divided = true; return div + '<div class="menu-item sel-opt evf-dis evf-two" role="option" aria-disabled="true" aria-selected="false"><span class="sel-ck"></span><span class="sel-t evf-st"><span>' + esc(x[0]) + '</span><span class="ds-d">' + esc(x[3]) + '</span></span></div>'; }
      return '<a href="#" class="menu-item sel-opt' + (sub ? ' evf-two' : '') + '" role="option" aria-selected="' + !!on + '" data-act="ev:fv:' + key + ':' + x[1] + '"><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t' + (sub ? ' evf-st' : '') + '">' + (sub ? '<span>' + esc(x[0]) + '</span>' + sub : esc(x[0])) + '</span></a>';
    }).join('') + '</div>' : '';
    return '<span class="sel-anchor' + (o.cls ? ' ' + o.cls : '') + '">' + b + list + '</span>' + (o.help ? '<div class="evf-help">' + esc(o.help) + '</div>' : '');
  }
  // A date field: opens a month calendar under it. o: { aria, ph, err, r (the popover lines up with the field's right edge) }
  function dateCtl(ctx, st, key, d, o) {
    o = o || {};
    var open = st.open === key;
    var b = '<button type="button" class="inp evf-date' + (open ? ' focus' : '') + (o.err ? ' error' : '') + '" data-act="ev:fopen:' + key + '" aria-haspopup="dialog" aria-expanded="' + open + '" aria-label="' + esc(o.aria + ', ' + (d ? dayLbl(d) : 'not set')) + '">' +
      '<span class="v">' + (d ? '<span class="vt">' + dayLbl(d) + '</span>' : '<span class="ph-text">' + esc(o.ph || 'Date') + '</span>') + '</span></button>';
    return '<span class="evf-anchor' + (o.r ? ' r' : '') + '">' + b + (open ? monthPop(st, key, d) : '') + '</span>';
  }
  // The month calendar (Components › Date picker): the month and Previous and Next, the weekday row, then the days; today ringed.
  function monthPop(st, key, d) {
    var base = dtOf(d || TODAY), first = Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + (+st.mon || 0), 1), fx = new Date(first);
    var mm = fx.getUTCMonth(), len = new Date(Date.UTC(fx.getUTCFullYear(), mm + 1, 0)).getUTCDate(), lead = fx.getUTCDay();
    var start = Math.round((first - BASE) / DAYMS) + 1 - lead, n = Math.ceil((lead + len) / 7) * 7, cells = '';
    for (var i = 0; i < n; i++) {
      var dn = start + i, x = dtOf(dn), out = x.getUTCMonth() !== mm;
      cells += '<button type="button" class="evf-day' + (out ? ' out' : '') + (dn === d ? ' on' : '') + (dn === TODAY ? ' today' : '') + '" data-act="ev:fv:' + key + ':' + dn + '" aria-label="' + dayLbl(dn) + '"' + (dn === d ? ' aria-pressed="true"' : '') + '>' + x.getUTCDate() + '</button>';
    }
    return '<div class="popover menu open-in evf-pop evf-cal" role="dialog" aria-label="Choose a date"><div class="evf-mh"><span class="evf-mt">' + MONTHS[mm] + ' ' + fx.getUTCFullYear() + '</span>' +
      U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous month', act: 'ev:fmon:-1', size: 'md' }) + U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next month', act: 'ev:fmon:1', size: 'md' }) + '</div>' +
      '<div class="evf-grid">' + 'SMTWTFS'.split('').map(function (c, j) { return '<span class="evf-wd" aria-hidden="true" title="' + WDL[j] + '">' + c + '</span>'; }).join('') + cells + '</div></div>';
  }
  // A time field (Components › Time picker): type a time, or pick one from a list every 15 minutes. An end time's list starts
  // 15 minutes after the start and says how long the event would be.
  function timeCtl(ctx, st, key, h, o) {
    o = o || {};
    var open = st.open === key, id = 'evf-' + key, items = '';
    if (open) {
      for (var i = 0; i < 96; i++) {
        var v = o.from != null ? o.from + (i + 1) / 4 : i / 4, on = h != null && Math.abs(v - h) < 0.01;
        if (o.from != null && v > o.from + 24) break;
        items += '<a href="#" class="menu-item sel-opt' + (on ? ' on' : '') + '" role="option" aria-selected="' + on + '" data-act="ev:fv:' + key + ':' + v + '"><span class="sel-t tnum">' + tLbl(v) + (o.from != null ? ' <span class="muted">(' + durLbl(Math.round((v - o.from) * 60)) + ')</span>' : '') + '</span></a>';
      }
    }
    var f = '<div class="inp evf-time' + (open ? ' focus' : '') + (o.err ? ' error' : '') + '" data-act="ev:fopenin:' + key + '"><input type="text" id="' + id + '" value="' + (h == null ? '' : tLbl(h)) + '" placeholder="' + esc(o.ph || 'Time') + '" data-evtime="' + key + '" aria-label="' + esc(o.aria) + '" role="combobox" aria-autocomplete="none" aria-expanded="' + open + '" aria-controls="' + id + '-list" autocomplete="off" inputmode="text"></div>';
    return '<span class="evf-anchor' + (o.r ? ' r' : '') + '">' + f + (open ? '<div class="popover menu open-in evf-pop evf-times" role="listbox" id="' + id + '-list" aria-label="' + esc(o.aria) + '" data-scrollsel>' + items + '</div>' : '') + '</span>';
  }
  // A text input that keeps what's typed (FT). o: { ph, aria, suffix, cls, err, w }
  function liveIn(k, v, o) {
    o = o || {};
    return '<div class="inp' + (o.cls ? ' ' + o.cls : '') + (o.err ? ' error' : '') + '"' + (o.w ? ' style="width:' + o.w + 'px"' : '') + '><input type="text" id="evf-' + k + '" value="' + esc(typed(k, v)) + '" placeholder="' + esc(o.ph || '') + '" data-evf="' + k + '"' + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + (o.num ? ' inputmode="decimal"' : '') + ' autocomplete="off">' + (o.suffix ? '<span class="suffix">' + esc(o.suffix) + '</span>' : '') + '</div>';
  }
  function fld(label, inner, o) {
    o = o || {};
    return '<div class="field"' + (o.id ? ' id="' + o.id + '"' : '') + '><div class="f-label"><span>' + esc(label) + '</span>' + (o.opt ? '<span class="opt">Optional</span>' : '') + '</div>' + (o.hint ? '<div class="f-hint">' + o.hint + '</div>' : '') + inner + (o.err ? pairErr(o.err) : '') + '</div>';
  }

  /* ---------- Location (Components › Location field) ---------- */
  // A pasted link is recognised and named by its kind; anything else is a place, with suggestions from the places service.
  function linkKind(v) {
    v = String(v || '').trim();
    if (!/^(https?:\/\/)?[\w-]+(\.[\w-]+)+\/?\S*$/i.test(v) || /\s/.test(v) || !/[./]/.test(v) || !/^(https?:\/\/|www\.|[\w-]+\.(com|us|gg|org|net|io|edu|app)\b)/i.test(v)) return null;
    if (/meet\.google\.com/i.test(v)) return ['Google Meet', 'video'];
    if (/zoom\.us/i.test(v)) return ['Zoom', 'video'];
    if (/teams\.(microsoft|live)\.com/i.test(v)) return ['Microsoft Teams', 'video'];
    if (/discord\.(gg|com)/i.test(v)) return ['Discord', 'message-square'];
    return ['Link', 'link'];
  }
  function locField(ctx, st, f) {
    var sz = isD(ctx) ? 'md' : 'lg';
    var rows = f.locs.map(function (l, i) {
      var v = typed('loc' + i, l.v), k = linkKind(v);
      var inp = '<div class="inp evf-loc' + (k ? ' is-link' : '') + '">' + I(k ? k[1] : 'map-pin', 16) + '<input type="text" id="evf-loc' + i + '" value="' + esc(v) + '" placeholder="' + (i ? 'Add a place, address or link' : 'Add a place, address or call link') + '" data-evf="loc' + i + '" data-evloc="' + i + '" aria-label="Location' + (f.locs.length > 1 ? ' ' + (i + 1) : '') + '" autocomplete="off">' +
        (k ? '<span class="lbl evf-kind"><span class="lt">' + k[0] + '</span></span>' : '') + '</div>';
      var sug = '<div class="popover menu evf-pop evf-sug" hidden role="listbox" aria-label="Suggested places">' + SUG.map(function (s, j) {
        return '<a href="#" class="menu-item evf-sugrow" role="option" data-act="ev:floc:' + i + ':' + j + '">' + I('map-pin', 16) + '<span><span class="evf-sugt">' + esc(s[0]) + '</span><span class="evf-suga">' + esc(s[1]) + '</span></span></a>';
      }).join('') + '</div>';
      var x = f.locs.length > 1 ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove location ' + (i + 1), act: 'ev:flocrm:' + i, size: sz }) : '';
      // The note shows once the location has something in it.
      var note = !String(v).trim() && !typed('locn' + i, l.note) ? '' : liveIn('locn' + i, l.note, { ph: i ? 'Note, like “For people joining online”' : 'Note, like “Meet at Drop-off 2”', aria: 'Note for location' + (f.locs.length > 1 ? ' ' + (i + 1) : ''), cls: 'evf-locnote' });
      return '<div class="evf-locrow"><div class="evf-locmain"><span class="evf-anchor grow">' + inp + sug + '</span>' + x + '</div>' + note + '</div>';
    }).join('');
    return fld('Location', rows + '<div class="evf-add">' + U.btn('Add another location', { v: 'invisible', icon: 'plus', act: 'ev:flocadd', size: sz }) + '</div>', { opt: true });
  }

  /* ---------- Description (Components › Rich-text editor) ---------- */
  var TOOLS = [['bold', 'Bold', 'bold'], ['italic', 'Italic', 'italic'], ['underline', 'Underline', 'underline'], '|', ['heading', 'Heading', 'heading'], ['list', 'Bulleted list', 'insertUnorderedList'], ['list-ordered', 'Numbered list', 'insertOrderedList'], '|',
    ['link', 'Link', 'link'], ['image', 'Image', 'image'], ['table', 'Table', 'table'], '|', ['remove-formatting', 'Clear formatting', 'clear']];
  // step: what a toolbar button opened, drawn for the frames: link | linkedit | image | table (the demo adds a sample at once).
  function rte(ctx, f, step) {
    var phone = ctx.size === 'phone', sz = isD(ctx) ? 'md' : 'lg', TOG = { bold: 1, italic: 1, underline: 1, heading: 1, insertUnorderedList: 1, insertOrderedList: 1 };
    var it = function (icon, t, bad) { return '<a href="#" class="menu-item' + (bad ? ' danger' : '') + '" role="menuitem">' + I(icon, 16) + t + '</a>'; };
    var STEP = !step ? null
      : step === 'table' ? ['table', '<div class="popover menu open-in rte-pop" role="menu" aria-label="Table">' + it('plus', 'Add row') + it('plus', 'Add column') + '<div class="menu-div"></div>' + it('x', 'Delete row') + it('x', 'Delete column') + it('trash-2', 'Delete table', true) + '</div>']
      : step === 'image' ? ['image', U.field({ label: 'Image description', hint: 'For members who use a screen reader.', inp: { value: 'Members holding full bags on the shore', state: 'focus' } }) + U.field({ label: 'Caption', opt: true, inp: {} }) + '<div class="btn-row">' + U.btn('Add image', { size: sz }) + '</div>']
      : ['link', U.field({ label: 'Address', inp: { value: step === 'linkedit' ? 'https://missionbayconservancy.org/volunteer' : '', state: 'focus' } }) + '<div class="btn-row">' + (step === 'linkedit' ? U.btn('Save', { size: sz }) + U.btn('Remove link', { v: 'invisible', size: sz }) : U.btn('Add link', { size: sz })) + '</div>'];
    var pop = STEP && !phone ? (step === 'table' ? STEP[1] : '<div class="popover menu open-in rte-pop rte-step" role="dialog" aria-label="' + (STEP[0] === 'image' ? 'Image' : 'Link') + '">' + STEP[1] + '</div>') : '';
    var bar = '<div class="rte-bar" role="toolbar" aria-label="Formatting">' + TOOLS.map(function (t) {
      if (t === '|') return '<span class="rte-sep" aria-hidden="true"></span>';
      var on = STEP && STEP[0] === t[2], b = '<button type="button" class="btn icon ' + sz + ' rte-btn" data-rte="' + t[2] + '" data-act="rte:' + t[2] + '" aria-label="' + t[1] + '" title="' + t[1] + '"' + (TOG[t[2]] ? ' aria-pressed="' + (step === 'link' && t[2] === 'bold') + '"' : on ? ' aria-expanded="true"' : '') + '>' + I(t[0], 16) + '</button>';
      return on && pop ? '<span class="menu-anchor">' + b + pop + '</span>' : b;
    }).join('') + '</div>' + (STEP && phone ? '<div class="rte-row">' + STEP[1] + '</div>' : '');
    return fld('Description', '<div class="rte">' + bar + '<div class="rte-b" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Description" id="evf-desc" data-evf="desc" data-ph="What to bring, where to meet, who to ask.">' + typed('desc', f.desc) + '</div></div>', { opt: true });
  }

  /* ---------- Credit rows ---------- */
  var REQS = ['Service', 'Fellowship', 'Leadership', 'Chapter meetings'], UNIT = { Service: 'hours', Fellowship: 'events', Leadership: 'events', 'Chapter meetings': 'events' };
  function credRows(ctx, st, f, kind, label, hint, add) {
    var sz = isD(ctx) ? 'md' : 'lg', rows = f[kind];
    var chap = !!st.onChap; // a chapter calendar: credit is optional, so no row is fixed as Main
    var body = rows.map(function (r, i) {
      // st.cals 'few': the requirement whose calendar they can edit comes first; the others say they can't add events to it.
      var reqItems = st.cals === 'few' && kind === 'credit' && i === 0 ? [['Chapter meetings', 'Chapter meetings']].concat(REQS.filter(function (q) { return q !== 'Chapter meetings'; }).map(function (q) { return [q, q, 'You can’t add events to its calendar']; })) : REQS.map(function (q) { return [q, q]; });
      var sel = selCtl(ctx, st, 'cr.' + kind + '.' + i, reqItems, r.r, { ph: 'Choose a requirement', aria: 'Requirement', cls: 'grow' }), phone = ctx.size === 'phone';
      // Phones: the requirement on its own line, so its name is never cut short, as the chairs' rows do.
      return (phone ? '<div class="evf-ccrow">' + sel : '') + '<div class="evf-crrow">' + (phone ? '' : sel) +
        liveIn('amt-' + kind + '-' + i, r.a, { ph: '0', suffix: r.r ? UNIT[r.r] : '', aria: 'Credit for ' + (r.r || 'this requirement'), cls: 'ev-num evf-amt', num: true }) +
        (kind === 'credit' && i === 0 && !chap ? '<span class="evf-mainreq t-small muted">Main</span>' : U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + (r.r || 'this credit'), act: 'ev:fcrrm:' + kind + ':' + i, size: sz })) + '</div>' + (phone ? '</div>' : '');
    }).join('');
    return fld(label, (body ? '<div class="evf-crs">' + body + '</div>' : '') + '<div class="evf-add">' + U.btn(add || 'Add credit', { v: 'invisible', icon: 'plus', act: 'ev:fcradd:' + kind, size: sz }) + '</div>', { opt: kind !== 'credit' || chap, hint: hint });
  }

  // Extra credit for chairs (only while the chapter's setting is on): a chair, a requirement, an amount and an x per row.
  // st.chairSet (the chapter setting is on) ; f.chairCr [{ c, r, a }] ; st.chairGone (a chair just taken off the event) ; st.ccErr (the date moved into Fall 2027)
  var CC_OFF = [['Chapter meetings', 'A percentage can’t be given as credit'], ['Fundraising', 'Not set for Spring 2027']];
  function chairRows(ctx, st, f) {
    var sz = isD(ctx) ? 'md' : 'lg', phone = ctx.size === 'phone';
    var chairItems = f.chairs.map(function (c) { return [U.name(D.member(c)), c]; });
    var reqItems = REQS.filter(function (q) { return UNIT[q] && q !== 'Chapter meetings'; }).map(function (q) { return [q, q]; }).concat(CC_OFF.map(function (x) { return [x[0], x[0], null, x[1]]; }));
    var body = f.chairCr.map(function (r, i) {
      var who = r.c ? U.name(D.member(r.c)) : 'this chair', bad = st.ccErr && r.r === 'Fellowship';
      var chair = selCtl(ctx, st, 'cc.c.' + i, chairItems, r.c, { ph: 'Choose a chair', aria: 'Chair', cls: 'evf-ccchair' });
      var rest = selCtl(ctx, st, 'cc.r.' + i, reqItems, r.r, { ph: 'Choose a requirement', aria: 'Requirement', cls: 'grow', err: bad }) +
        liveIn('amt-chairCr-' + i, r.a, { ph: '1', suffix: r.r ? UNIT[r.r] : '', aria: 'Chair credit for ' + who, cls: 'ev-num evf-amt', num: true }) +
        U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + who + '’s ' + (r.r || '') + ' credit', act: 'ev:fcrrm:chairCr:' + i, size: sz });
      return (phone ? '<div class="evf-ccrow">' + chair + '<div class="evf-crrow">' + rest + '</div></div>' : '<div class="evf-crrow">' + chair + rest + '</div>') + (bad ? pairErr('Fellowship isn’t set for Fall 2027. Choose another requirement.') : '');
    }).join('');
    var gone = st.chairGone ? '<p class="t-small muted evf-ccgone">' + esc(U.name(D.member(st.chairGone))) + '’s chair credit went with them.</p>' : '';
    var inner = !f.chairs.length ? '<p class="t-small muted evf-ccnone">Add chairs under Organiser and chairs first.</p>'
      : (body ? '<div class="evf-crs evf-ccs">' + body + '</div>' : '') + gone + '<div class="evf-add">' + U.btn('Add chair credit', { v: 'invisible', icon: 'plus', act: 'ev:fcradd:chairCr', size: sz }) + '</div>';
    return fld('Extra credit for chairs', inner, { opt: true, hint: 'Chairs you choose get this on top of their attendance credit when the event closes. Nobody gets it on their own.' });
  }

  // Each event's reminder (Kingsley, 2026-12-17): a select with a line under each choice, and when it goes out under it.
  // f.remind evening|24h|2h|none ; st.soon (the event is less than a day away when it's made) ; st.passed (that time has passed)
  function reminder(ctx, st, f) {
    var items = [['6 PM the evening before', 'evening', 'For an event made less than a day ahead, it goes out closer to the start'], ['24 hours before', '24h', 'At this time the day before'], ['2 hours before', '2h', 'Two hours before it starts'], ['No reminder', 'none', 'Nobody is reminded']];
    // Less than a day away when it's made: the evening before becomes 2 hours before, and 24 hours before has passed.
    var soon = !!st.soon || f.ds === TODAY || (f.ds === TODAY + 1 && f.s < NOW);
    var cur = f.remind || 'evening', passed = !!st.passed || (cur === '24h' && soon) || (cur === '2h' && f.ds === TODAY && f.s - 2 < NOW) || (cur === 'evening' && soon && f.ds === TODAY && f.s - 2 < NOW);
    var at = cur === 'evening' ? (soon ? null : dayLbl(f.ds - 1) + ' at 6:00 PM') : cur === '24h' ? dayLbl(f.ds - 1) + ' at ' + tLbl(f.s) : cur === '2h' ? dayLbl(f.ds) + ' at ' + tLbl(f.s - 2) : null;
    var line = cur === 'none' ? '' : passed ? '<div class="warn-line evf-remwarn">' + I('circle-alert', 16) + '<span>' + (f.ds === TODAY && f.s - 2 < NOW ? 'It starts in less than 2 hours, so no reminder goes out.' : 'That time has passed, so no reminder goes out. Choose 2 hours before, or another time.') + '</span></div>'
      : '<div class="evf-help">' + (at ? 'Goes out ' + at + (f.rep !== 'none' ? ' for this date. Each date’s reminder goes out at its own time.' : '.') : 'Goes out 2 hours before, at ' + tLbl(f.s - 2) + ': this event is less than a day away.') + '</div>';
    return '<div class="field"><div class="f-hint">Everyone signed up gets it, as their notification settings say.</div>' + selCtl(ctx, st, 'remind', items, cur, { aria: 'Reminder', cls: 'evf-remsel' }) + line + '</div>';
  }

  /* ---------- Find a time: the free-time map you can pick on (Components › Heat map › Picking a time) ---------- */
  function findTab(ctx, st, f) {
    var d = isD(ctx), aud = f.signup === 'some' ? 63 : 615, conn = f.signup === 'some' ? 28 : 34, hw = +st.hw || 0;
    var ws = f.ds - wdOf(f.ds) + 7 * hw;
    var free = function (dd, s) {
      var h = 7 + s / 2, p, k = (dd + 7 * hw) % 7;
      if (k >= 1 && k <= 5) { p = h < 8 ? 0.06 : h < 9 ? 0.2 : h < 12 ? 0.12 : h < 13 ? 0.3 : h < 15 ? 0.14 : h < 17 ? 0.36 : h < 18.5 ? 0.55 : h < 21.5 ? 0.8 : 0.58; if (k === 5 && h >= 18) p -= 0.32; }
      else if (k === 6) p = h < 8 ? 0.18 : h < 9 ? 0.45 : h < 13 ? 0.82 : h < 17 ? 0.62 : h < 19 ? 0.5 : 0.28;
      else p = h < 9 ? 0.12 : h < 11 ? 0.36 : h < 17 ? 0.66 : h < 20 ? 0.84 : h < 22 ? 0.7 : 0.44;
      return Math.max(0, Math.min(conn, Math.round((p + ((((dd + hw) * 31 + s * 17) % 7) - 3) * 0.022) * conn)));
    };
    var stepOf = function (c) { return c === 0 ? 0 : c / conn < 0.25 ? 1 : c / conn < 0.5 ? 2 : c / conn < 0.75 ? 3 : 4; };
    var tm = function (s) { return tLbl(7 + s / 2); };
    var es = Math.round((f.s - 7) * 2), ee = Math.round((f.e - 7) * 2), inWeek = !f.allDay && f.ds === f.de && f.ds >= ws && f.ds <= ws + 6;
    // Phones and tablets: a 12-row window around the event's time (or 5:00 to 11:00 PM), with Show all hours.
    var r0 = 0, r1 = 32;
    if (!d && !st.allHours) { r0 = inWeek ? Math.max(0, Math.min(20, Math.round((es + ee) / 2) - 6)) : 20; r1 = r0 + 12; }
    var g = '<div class="hm-grid evf-hm" role="grid" aria-label="People free each half hour, ' + shortDay(ws) + ' to ' + shortDay(ws + 6) + '. Drag to pick a time." data-ws="' + ws + '" data-r0="' + r0 + '"><div></div>' +
      [0, 1, 2, 3, 4, 5, 6].map(function (i) { return '<div class="hm-day" role="columnheader"><span>' + WDS[i] + '</span><b>' + dtOf(ws + i).getUTCDate() + '</b></div>'; }).join('');
    for (var s = r0; s < r1; s++) {
      g += '<div class="hm-t" role="rowheader">' + (s % 2 ? '' : tm(s).replace(':00', '')) + '</div>';
      for (var dd = 0; dd < 7; dd++) {
        var day = ws + dd, past = day < TODAY || (day === TODAY && 7 + s / 2 < NOW), c = past ? 0 : free(dd, s), lab = WDL[dd] + ', ' + shortDay(day) + ', ' + tm(s);
        g += past ? '<div class="hm-c ev-hpast" role="gridcell" aria-label="' + lab + ': past"></div>'
          : '<div class="hm-c l' + stepOf(c) + '" role="gridcell" data-hd="' + dd + '" data-hs="' + s + '" aria-label="' + lab + ': ' + c + ' of ' + conn + ' free">' + c + '</div>';
      }
    }
    if (inWeek && ee > r0 && es < r1) {
      var a = Math.max(es, r0), b = Math.min(ee, r1), col = f.ds - ws + 2;
      g += '<span class="hm-sel evf-sel" role="img" aria-label="Your event: ' + dayLbl(f.ds) + ', ' + tLbl(f.s) + ' to ' + tLbl(f.e) + '" data-dd="' + (f.ds - ws) + '" data-s="' + es + '" data-e="' + ee + '" style="grid-column:' + col + ' / ' + (col + 1) + ';grid-row:' + (a - r0 + 2) + ' / ' + (b - r0 + 2) + '"><i class="evf-h t" title="Drag to change the start"></i><i class="evf-h b" title="Drag to change the end"></i></span>';
    }
    g += '</div>';
    var wk = '<div class="hm-wk on-canvas">' + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous week', size: 'md', act: 'ev:fweek:-1', disabled: ws <= TODAY - wdOf(TODAY) }) + '<span class="hm-wk-t">' + shortDay(ws) + ' – ' + (dtOf(ws).getUTCMonth() === dtOf(ws + 6).getUTCMonth() ? dtOf(ws + 6).getUTCDate() : shortDay(ws + 6)) + '</span>' +
      U.btn('This week', { size: 'sm', act: 'ev:fweek:0', disabled: ws === TODAY - wdOf(TODAY) }) + U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next week', size: 'md', act: 'ev:fweek:1', disabled: ws >= TODAY - wdOf(TODAY) + 49 }) + '</div>';
    // Nobody who can sign up has connected Google Calendar (test data: Edge cases): the box's empty state, no counts (Free time › States).
    if (st.nobodyConnected) return '<p class="t-small muted evf-findlead">Sign-up access: <b>' + (f.signup === 'some' ? 'Actives' : 'Everyone who can see it') + '</b> · ' + aud + ' members</p>' +
      '<section class="box evf-hmbox"><div class="box-h"><h3 class="t-section">Availability</h3></div>' + wk + U.empty({ icon: 'calendar-x', title: 'No calendars connected', text: 'None of these ' + aud + ' members have connected Google Calendar. The map shows as soon as one does.' }) + '</section>';
    var head = '<div class="box-h"><h3 class="t-section">Availability</h3><div class="aside">' + conn + ' of ' + aud + ' connected' + (d ? ' · counts only' : '') + '</div></div>';
    var more = d ? '' : '<div class="hm-more">' + U.btn(st.allHours ? 'Show fewer hours' : 'Show all hours', { size: 'lg', act: 'ev:set:allHours:' + (st.allHours ? '' : '1') }) + '</div>';
    return '<p class="t-small muted evf-findlead">Sign-up access: <b>' + (f.signup === 'some' ? 'Actives' : 'Everyone who can see it') + '</b> · ' + aud + ' members</p>' +
      '<section class="box evf-hmbox">' + head + wk + '<div class="hm">' + g + '</div>' + more + '<div class="hm-legend">Fewer free' + [0, 1, 2, 3, 4].map(function (i) { return '<i class="l' + i + '"></i>'; }).join('') + 'More free<span style="flex:1"></span>Pacific time</div></section>' +
      '<p class="t-small muted" style="margin-top:8px">Click or drag across the map to pick the time. Drag the outlined time to move it, or its top or bottom edge to change how long it is. The date and time above change with it.</p>';
  }

  /* ---------- People: the organiser, chairs and volunteering (decided 2026-12-06) ---------- */
  function peopleExtras(ctx, st) {
    var on = st.volunteer === 'on' || st.volunteer === true;
    return '<div class="field">' + U.check(on, 'Let members volunteer to chair', null, 'ev:set:volunteer:' + (on ? 'off' : 'on')) +
      (on ? '<div class="xc-limit"><span class="t-small muted xc-line1">Members who can sign up see a Volunteer to chair button.</span><span class="t-small muted">Up to</span>' + liveIn('chairLimit', st.chairLimit || '2', { w: 64, cls: 'ev-num', aria: 'Most chairs', num: true }) + '<span class="t-small muted">chairs</span></div>' : '') + '</div>';
  }
  var AUD = [['users', 'Actives', 'Account type · 63 members', 'Includes ' + U.atNames(U.atInclude('act'), 3)], ['users', 'Service committee', 'Group · 6 members']];

  // st: mode new|edit; tab details|find; open (the control whose list is open); mon (the month calendar's offset); hw (Find a
  // time's week offset); allHours; the form's values (formDefaults); errors; seriesErr; checkErr; audErr; changed (a date of a
  // series changed on its own); loading; uploading; overlay custom|series|audience|leave|picker|closes|cancel|delete; focus 'linked'.
  S.eventForm = function (ctx, st) {
    st = st || {};
    var edit = st.mode === 'edit', d = isD(ctx), phone = ctx.size === 'phone', sz = d ? 'md' : 'lg', f = formState(st);
    var title = edit ? 'Edit event' : 'New event';
    // st.suggest: the person has "Suggest events (needs approval)" and can't edit the calendar (Kingsley, 2026-12-09): the same form, and
    // the green button submits it for approval. Editing a suggestion that's waiting keeps "Save changes"; a declined one resubmits.
    var sug = !!st.suggest;
    var green = sug && (!edit || st.suggest === 'declined') ? 'Submit for approval' : edit ? 'Save changes' : 'Create event';
    var acts = d ? '<div class="ph-acts">' + U.btn('Cancel', { v: 'invisible', size: 'lg', act: 'ev:ov:leave' }) + U.btn(green, { v: 'primary', size: 'lg', act: 'ev:fsave' }) + '</div>' : '';
    var head = '<div class="ph' + (edit ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + title + '</h1>' + (edit && st.changed ? '<div class="ph-sub">' + U.lbl('', 'Changed for this date only') + '</div>' : '') + '</div>' + acts + '</div>';
    var back = edit ? 'Beach cleanup at Mission Bay' : 'Events';
    var bar = U.btn(green, { v: 'primary', size: 'bar', cls: 'grow', act: 'ev:fsave' }) + U.btn('Cancel', { v: 'invisible', size: 'bar', act: 'ev:ov:leave' });
    // Can't edit (Kingsley, 2026-12-17: edit access is per calendar): no calendar to add events to (st.cals 'none', on New event), or
    // the edit link opened by someone who can't edit this event (st.noEdit). The page empty state takes the form's place.
    if ((st.cals === 'none' && !edit) || (st.noEdit && edit)) {
      var none = !edit, hd = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">' + title + '</h1></div></div>';
      return { nav: 'events', back: back, body: hd + U.box({ body: U.empty(none ? { icon: 'calendar-x', title: 'You can’t add events yet', text: 'Each calendar’s editors add its events. Ask the President or a calendar’s editor to share one with you.', btn: U.btn('Back to Events', { size: sz, go: 'events' }) }
        : { icon: 'lock', title: 'You can’t edit this event', text: 'Only people who can edit the Service calendar change its events.', btn: U.btn('Back to the event', { size: sz, go: 'event:e1' }) }) }) };
    }
    if (st.loading) {
      var sk = function () { return '<div class="ev-skf"><span class="skel" style="width:30%"></span><span class="ev-skin"></span></div>'; };
      return { nav: 'events', back: back, body: head + '<div class="form" aria-busy="true">' + sk() + sk() + sk() + '<div class="form-section">' + sk() + sk() + '</div></div>' };
    }

    // The title and the time line
    var tTitle = typed('title', f.title), errTitle = !!st.errors && !String(tTitle).trim();
    var errEnd = f.de < f.ds || (f.de === f.ds && !f.allDay && f.e <= f.s);
    var sD = dateCtl(ctx, st, 'ds', f.ds, { aria: 'Start date' }), eD = dateCtl(ctx, st, 'de', f.de, { aria: 'End date', r: !phone, err: f.de < f.ds });
    var sT = f.allDay ? '' : timeCtl(ctx, st, 's', f.s, { aria: 'Start time' }), eT = f.allDay ? '' : timeCtl(ctx, st, 'e', f.e, { aria: 'End time', from: f.de === f.ds ? f.s : null, err: errEnd, r: phone });
    var when = phone
      ? '<div class="evf-when ph"><div class="evf-pair"><span class="evf-pl">Starts</span>' + sD + sT + '</div><div class="evf-pair"><span class="evf-pl">Ends</span>' + eD + eT + '</div></div>'
      : '<div class="evf-when">' + sD + sT + '<span class="evf-to">to</span>' + eT + eD + '</div>';
    var whenErr = st.terr ? pairErr('Enter a time like 2:30 PM.') : errEnd ? pairErr(f.de < f.ds ? 'Choose an end date on or after the start date.' : 'Enter an end time after the start time.') : '';
    var serr = !!st.seriesErr;
    var ends = function (inSheet) {
      var by = st.endsBy || 'on', bad = serr && !inSheet;
      return '<div class="evf-ends">' + radios('Ends', ['<div class="check-row ev-endrow"><span data-act="ev:set:endsBy:on" class="rb' + (by === 'on' ? ' on' : '') + '" role="radio" aria-checked="' + (by === 'on') + '" aria-label="On a date"></span><span>On</span>' + dateCtl(ctx, st, inSheet ? 'dend2' : 'dend', bad ? 16 : f.dend, { aria: 'Last date', err: bad }) + '</div>' + (bad ? '<div class="f-err ev-enderr">' + I('circle-alert', 16) + '<span>Choose an end date after the event’s date.</span></div>' : ''),
        '<div class="check-row ev-endrow"><span data-act="ev:set:endsBy:after" class="rb' + (by === 'after' ? ' on' : '') + '" role="radio" aria-checked="' + (by === 'after') + '" aria-label="After a number of events"></span><span>After</span>' + liveIn('endsN', f.endsN, { w: 72, cls: 'ev-num', aria: 'Number of events', num: true }) + '<span class="muted">events</span></div>']) +
        (inSheet || bad ? '' : '<div class="t-small muted" style="margin-top:8px">' + (f.rep === 'rule' ? 'Every 2 weeks on Tuesday and Thursday, 8 events, until Thu, May 6.' : f.rep === 'day' ? 'Every day, 8 events, until ' + dayLbl(f.ds + 7) + '.' : f.rep === 'month' ? 'Every month, 8 events, until ' + dayLbl(f.ds + 7 * 35) + '.' : 'Every ' + WDL[wdOf(f.ds)] + ', 8 events, until ' + dayLbl(f.ds + 49) + '.') + '</div>') + '</div>';
    };
    var opts = '<div class="evf-opts">' + U.check(!!f.allDay, 'All day', null, 'ev:fallday') + selCtl(ctx, st, 'rep', repItems(f), f.rep, { aria: 'Repeat', cls: 'evf-rep' }) + '</div>';
    var top = '<div class="evf-top">' + '<div class="inp evf-title' + (errTitle ? ' error' : '') + '"><input type="text" id="evf-title" value="' + esc(tTitle) + '" placeholder="Add title" aria-label="Title" data-evf="title" autocomplete="off"></div>' + (errTitle ? pairErr('Add a title.') : '') +
      when + whenErr + opts + (f.rep !== 'none' ? ends(false) : '') + (st.tz ? '<div class="t-small muted" style="margin-top:8px">Times are Pacific</div>' : '') + '</div>';

    // Linked events (DESIGN.md › Linked events on the event form)
    var PICK = [['Trail restoration, part 2', 'Sat, Apr 10 · Service 4h'], ['Canyon cleanup', 'Sat, Apr 3 · Service 3h'], ['Food bank sorting shift', 'Sat, Mar 20 · Service 3h']];
    var pickRows = PICK.map(function (x) { return '<div class="pick-row" role="option" data-act="close-overlay">' + U.av(null, d ? 24 : 32, { icon: 'calendar' }) + '<div style="min-width:0">' + (d ? '<span class="nm">' + esc(x[0]) + '</span> <span class="t-small muted">' + esc(x[1]) + '</span>' : '<div class="nm">' + esc(x[0]) + '</div><div class="t-small muted">' + esc(x[1]) + '</div>') + '</div></div>'; }).join('');
    var pickPop = st.overlay === 'picker' && !phone ? '<div class="popover menu open-in ev-pickpop' + (d ? ' pick-pop' : '') + '" role="listbox" aria-label="Events"><div style="padding:8px">' + U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '</div><div class="pick-h">Events</div>' + pickRows + '</div>' : '';
    var many = st.parts === 3;
    var parts = many ? [['Trail restoration at Mission Trails', 'Sat, Mar 27 · This event'], ['Trail restoration, part 2', 'Sat, Apr 10'], ['Trail restoration, part 3', 'Sat, Apr 24']] : [];
    var linked = '<p class="f-hint" style="margin:0 0 8px">Members get the credit for every part once they’ve attended them all. Excused counts as attended.</p>' +
      (many ? U.box({ body: parts.map(function (pp, i) {
        return '<div class="row ev-req"><div class="row-main"><div class="row-title">' + esc(pp[0]) + '</div><div class="row-meta">' + esc(pp[1]) + '</div></div>' + (i ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + pp[0], size: sz }) : '<span class="ev-xsp"></span>') + '</div>';
      }).join('') }) : '') +
      '<div style="margin-top:' + (many ? 12 : 0) + 'px"><span class="menu-anchor">' + U.btn('Add an event', { icon: 'plus', size: sz, act: 'ev:ov:picker' }) + pickPop + '</span></div>';
    var sec = function (t, inner, id) { return '<div class="form-section"' + (id ? ' id="' + id + '"' : '') + '><h2 class="t-section">' + esc(t) + '</h2>' + inner + '</div>'; };
    var pickerSheet = st.overlay === 'picker' && phone ? SCR.sheet(ctx, { body: U.input({ icon: 'search', ph: 'Search events', state: 'focus' }) + '<div style="margin:12px -16px 0"><div class="pick-h">Events</div>' + pickRows + '</div>', cls: 'tall' }) : '';
    if (st.focus === 'linked') {
      return { nav: 'events', back: back, body: head + top + sec('Linked events', linked), overlay: pickerSheet, toast: st.toast, form: true, actionBar: bar };
    }

    // Event details
    // A saved file is deleted, so removing it confirms first; a file uploaded since the form opened just goes (File upload field).
    var trash = function (n) { return U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove ' + n, act: 'ask:Remove ' + n + '?~It’s deleted for everyone.~Remove file~ev:frm:' + n }); };
    var trashNew = function (n) { return U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove ' + n, act: 'ev:frm:' + n + ':quiet' }); };
    var fileRows = (edit ? [['Beach cleanup flyer.png', 'PNG · 184 KB', 'image'], ['Conservancy waiver.pdf', 'PDF · 1.2 MB', 'file-text']].filter(function (x) { return !fileGone(st, x[0]); }).map(function (x) { return fileLink(x[0], x[1], x[2], trash(x[0])); }).join('') : '') +
      upRows(st, trashNew) + (st.uploading === true || st.uploading === 'true' ? U.fileRow({ name: UPLOADS[(+st.up || 0) % UPLOADS.length][0], uploading: '1.2 of 3.4 MB', pct: 35 }) : '');
    var files = filesField(ctx, 'Files', 'Flyers, documents, photos or links. Members who can see the event can open them.', true, fileRows);
    // Check-in (Kingsley, 2026-12-04): opens 30 minutes before or at the start; closes halfway by default; only times inside the event; at least 30 minutes open.
    var cerr = !!st.checkErr || st.clash === 'latest', open0 = f.opens === 'start' || cerr ? f.s : f.s - 0.5;
    var CLOSE = [['start', 'At the start', f.s], ['10a', '10 minutes after the start', f.s + 1 / 6], ['20a', '20 minutes after the start', f.s + 1 / 3], ['30a', '30 minutes after the start', f.s + 0.5], ['60a', '1 hour after the start', f.s + 1], ['half', 'Halfway through', (f.s + f.e) / 2], ['60b', '1 hour before the end', f.e - 1], ['30b', '30 minutes before the end', f.e - 0.5], ['10b', '10 minutes before the end', f.e - 1 / 6], ['end', 'At the end', f.e]];
    // In time order, one choice a time: Halfway through, the one it starts on, when it's one of them.
    var seen = {}, closeItems = CLOSE.slice().sort(function (a, b) { return a[2] - b[2] || (b[0] === 'half') - (a[0] === 'half'); }).filter(function (c) { var k = c[2].toFixed(3); if (c[2] < f.s || c[2] > f.e || c[2] - open0 < 0.5 || seen[k]) return false; seen[k] = 1; return true; }).map(function (c) { return [c[1] + ' (' + tLbl(c[2]) + ')', c[0]]; });
    var closesCur = cerr ? '20a' : f.closes, badEnd = f.ds === f.de && f.e <= f.s; // the end isn't after the start: no clock times to work out yet
    if (badEnd) closeItems = CLOSE.map(function (c) { return [c[1], c[0]]; });
    if (cerr) closeItems = [['20 minutes after the start (' + tLbl(f.s + 1 / 3) + ')', '20a']].concat(closeItems);
    var closeAt = (CLOSE.filter(function (c) { return c[0] === closesCur; })[0] || CLOSE[5])[2];
    var checkin = fld('Check-in opens', selCtl(ctx, st, 'opens', [['30 minutes before the start (' + tLbl(f.s - 0.5) + ')', 'before'], ['At the start (' + tLbl(f.s) + ')', 'start']], cerr ? 'start' : f.opens, { aria: 'Check-in opens' })) +
      fld('Check-in closes', selCtl(ctx, st, 'closes', closeItems, closesCur, { aria: 'Check-in closes', err: cerr, act: phone ? 'ev:ov:closes' : null }), { id: 'ev-checkin', err: cerr ? 'Check-in has to be open for at least 30 minutes. Choose a later time.' : null }) +
      (cerr || badEnd ? '' : '<div class="t-small muted">Members can check in from ' + tLbl(open0) + ' to ' + tLbl(closeAt) + '. You can check people in by hand at any time, even after it closes.</div>');
    // The typed code (Kingsley, 2026-12-17): ticked to start when every location is a call link; the organiser decides for a hybrid event.
    var kinds = f.locs.map(function (l, i) { return linkKind(typed('loc' + i, l.v)); }), filled = f.locs.filter(function (l, i) { return String(typed('loc' + i, l.v)).trim(); }).length;
    var calls = kinds.filter(function (k) { return k && k[1] === 'video'; }).length, onlineOnly = filled > 0 && calls === filled, hybrid = calls > 0 && calls < filled;
    var codeOn = f.code != null ? f.code === true || f.code === 'true' : onlineOnly;
    var codeNote = hybrid ? '<div class="t-small muted evf-codesub">This event is in person and online. Tick it so people on the call can check in.</div>'
      : onlineOnly && !codeOn ? '<div class="warn-line evf-codewarn">' + I('circle-alert', 16) + '<span>Nobody can scan a code over a call. Without the typed code, you check people in by hand.</span></div>' : '';
    if (st.codeOff !== true) checkin += '<div class="field evf-code">' + U.check(codeOn, 'Members can type the code', 'For members who can’t scan the QR code, like those joining a call. The check-in screen shows a 6-character code for them to type.', 'ev:set:code:' + !codeOn) + codeNote + '</div>';
    // Calendar (Kingsley, 2026-12-09): the main requirement's calendar, or one of the chapter's own. A calendar for some people
    // caps who can see the event; one that isn't a requirement's makes credit optional.
    var mainReq = (f.credit && f.credit[0] && f.credit[0].r) || 'Service';
    var chapCals = ['Socials', 'Potential New Member program', 'Exec board'];
    var onChap = chapCals.indexOf(f.cal) >= 0, calLimit = (D.calRestricted || {})[f.cal];
    // Only the calendars the member can edit (Kingsley, 2026-12-17). st.cals 'few': Alex Kim, the Secretary, edits Chapter meetings and Exec board.
    var few = st.cals === 'few';
    if (few) chapCals = ['Exec board'];
    var calErr = few && !onChap && !!(f.credit[0] && f.credit[0].r) && mainReq !== 'Chapter meetings';
    var calCtl = fld('Calendar', selCtl(ctx, st, 'cal', [[f.credit[0] && f.credit[0].r ? mainReq + ' (main requirement)' : 'Main requirement’s calendar', 'Service']].concat(chapCals.map(function (c) { return [c, c]; })), onChap ? f.cal : 'Service', { aria: 'Calendar', err: calErr,
      help: calErr ? null : !onChap ? (f.credit[0] && f.credit[0].r ? 'Shows on the ' + mainReq + ' calendar.' + (st.keptOff && !(f.see !== 'some' && st.showOut) ? ' People outside the chapter can’t see it, because it was on a calendar only some people can see.' : '') : 'Shows on the calendar of the main requirement you choose.') : calLimit ? 'Shows on ' + f.cal + '. Only the executive board can see it.' : 'Shows on ' + f.cal + '. Everyone in the chapter can see it.' }) + (st.keptOff && f.see !== 'some' && !st.showOut ? '<div class="t-small" style="margin-top:4px"><a href="#" data-act="ev:set:showOut:true">Let people outside the chapter see it</a></div>' : ''),
      { err: calErr ? 'You can’t add events to the ' + mainReq + ' calendar. Choose another calendar, or a main requirement whose calendar you can edit.' : null });
    var details = locField(ctx, st, f) + rte(ctx, f, st.rteStep) + files +
      sec('Credit', credRows(ctx, onChap ? mix(st, { onChap: true }) : st, f, 'credit', 'Credit for attending', onChap ? f.cal + ' isn’t a requirement’s calendar, so credit is optional. The first row is the main requirement.' : 'The first is the main requirement: the event shows on its calendar. Credit can be 0, to count the event without giving credit.') +
        (st.carpools === 'off' ? '' : credRows(ctx, st, f, 'drivers', 'Credit for drivers', 'Members who drive in a carpool get this on top.')) +
        (st.chairSet ? chairRows(ctx, st, f) : '')) +
      sec('Check-in', checkin) + sec('Linked events', linked);

    // The right column on desktop (after the details on phones and tablets)
    // What people outside the chapter can see (st.keptOff: the event came from a calendar for some people, so it's off the public one)
    var outside = function (t) { return '<div class="warn-line" style="margin:8px 0 0">' + I('circle-alert', 16) + '<span>' + t + '</span></div>'; };
    var seeNote = calLimit ? '' : f.see === 'some' ? (st.keptOff ? '' : outside('This only hides it in HQ. People outside the chapter can still see its title, time, place and description on the chapter’s public Google calendar. To hide it there too, choose a calendar only some people can see.'))
      : st.keptOff && st.showOut ? outside('When you save, people outside the chapter can see its title, time, place and description too, on the chapter’s public Google calendar. <a href="#" data-act="ev:set:showOut:">Keep it hidden from them</a>') : '';
    var someSee = f.see === 'some', someSign = f.signup === 'some';
    var picker = function (chosen, covers) {
      return '<div class="ev-sub">' + U.input({ icon: 'search', ph: 'Search account types, groups and positions' }) + (chosen.length ? '<div class="box" style="margin-top:8px">' + chosen.map(function (c) { return U.chosen({ lead: U.av(null, d ? 24 : 32, { icon: c[0] }), name: c[1], meta: c[2], meta2: c[3] }); }).join('') + '</div>' : '') + (covers ? '<div class="t-small muted" style="margin-top:8px">' + covers + '</div>' : '') + '</div>';
    };
    var signPick = !someSign ? '' : st.audErr ? '<div class="ev-sub">' + U.input({ icon: 'search', ph: 'Search account types, groups and positions', state: 'error' }) + '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, d ? 24 : 32, { icon: 'users' }), name: 'Actives', meta: AUD[0][2], meta2: AUD[0][3] }) + U.chosen({ lead: '<span class="av sq s' + (d ? 24 : 32) + ' ev-bad" aria-hidden="true">' + I('circle-alert', 16) + '</span>', name: 'PNMs', meta: 'Account type · 84 members', meta2: 'Includes ' + U.atNames(U.atInclude('pnm'), 3), err: 'PNMs can’t see this event. Add them to who can see it first.' }) + '</div></div>' : picker([AUD[0]], 'Covers 63 members');
    var org = D.member(f.organiser);
    var side = sec('Visibility and sign-up', calCtl + fld('Visibility', selCtl(ctx, st, 'see', [[calLimit ? 'Everyone who can see ' + f.cal : 'Everyone in the chapter', 'all'], ['Only some people', 'some']], f.see, { aria: 'Visibility', help: someSee ? (calLimit ? 'Only the people you choose from the executive board.' : 'Only the account types, groups and positions you choose.') : calLimit ? 'Covers 11 members.' : 'Every member can see it and its details.' }) + seeNote) + (someSee ? picker(AUD, 'Covers 66 members') : '') +
        fld('Sign-up access', selCtl(ctx, st, 'signup', [['Everyone who can see it', 'all'], ['Only some people', 'some']], f.signup, { aria: 'Sign-up access', help: someSign ? 'Others can see the event but can’t sign up.' : 'Anyone who can see it can sign up. Covers ' + (calLimit ? '11' : 'all 615') + ' members.' })) + signPick) +
      sec('Organiser and chairs', fld('Organiser', st.orgClear ? U.input({ icon: 'search', ph: 'Search members' }) : '<div class="inp ev-one">' + U.av(org, 24) + '<span class="v"><span class="vt">' + esc(U.name(org)) + '</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear organiser', size: 'md', cls: 'clear', act: 'ev:set:orgClear:true' }) + '</div>') +
        fld('Event chairs', U.input({ icon: 'search', ph: 'Search members' }) + (f.chairs.length ? '<div class="box" style="margin-top:8px">' + f.chairs.map(function (c) { return U.chosen({ lead: U.av(D.member(c), d ? 24 : 32), name: U.name(D.member(c)), meta: 'Member', act: 'ev:fchairrm:' + c }); }).join('') + '</div>' : ''),
          { opt: true, hint: st.chairsEdit ? 'Chairs can edit the event, run check-in, add guests and close it.' : 'Chairs run check-in, add guests and close the event.' }) + peopleExtras(ctx, st)) +
      sec('Sign-up limit and lock', fld('Attendance limit', liveIn('limit', f.limit, { ph: 'No limit', suffix: 'people', w: 136, cls: 'ev-num', aria: 'Attendance limit', num: true }), { opt: true, hint: 'Guests count toward it. When it’s full, members join the waiting list.' }) +
        fld('Sign-ups open', '<div class="evf-dt">' + dateCtl(ctx, st, 'dso', f.dso, { aria: 'Sign-ups open, date' }) + timeCtl(ctx, st, 'tso', f.tso, { aria: 'Sign-ups open, time', r: true }) + '</div>', { opt: true, hint: 'Leave it empty to open them as soon as you save.' }) +
        fld('Sign-ups lock', '<div class="evf-dt">' + dateCtl(ctx, st, 'dsl', f.dsl != null ? f.dsl : f.dslD, { aria: 'Sign-ups lock, date' }) + timeCtl(ctx, st, 'tsl', f.tsl != null ? f.tsl : f.tslD, { aria: 'Sign-ups lock, time', r: true }) + '</div>', { hint: 'After this, members can’t sign up or cancel. You can still change the list.' })) +
      // Only while the Messages switch is on.
      (ctx.msgs ? '<div class="evf-chat">' + sec('Event chat', U.switchRow('Make a chat for this event', !!st.chat, 'ev:set:chat:' + (st.chat ? '' : 'true')) + '<p class="row-meta">People who sign up can join it, and leave it, whenever they like. Cancelling their sign-up takes them out.</p>' + (st.chat && f.rep !== 'none' ? '<div class="field" role="radiogroup" aria-label="Chats for a repeating event" style="margin-top:12px">' + U.radio(!st.chatEach, 'One chat for all the dates', null, 'ev:set:chatEach:') + U.radio(!!st.chatEach, 'A chat for each date', null, 'ev:set:chatEach:true') + '</div>' : '')) + '</div>' : '') +
      sec('Reminder', reminder(ctx, st, f));

    var tab = st.tab === 'find' ? 'find' : 'details';
    var tabs = U.tabs([{ t: 'Event details', cur: tab === 'details', act: 'ev:set:tab:details' }, { t: 'Find a time', cur: tab === 'find', act: 'ev:set:tab:find' }], 'evf-tabs');
    var main = tab === 'find' ? '<div class="evf-tab">' + findTab(ctx, st, f) + '</div>' : '<div class="evf-tab">' + details + '</div>';
    var danger = edit ? '<div class="evf-danger">' + U.btn('Cancel event…', { v: 'danger-outline', icon: 'calendar-x', size: sz, act: 'ev:ov:cancel' }) + U.btn('Delete event…', { v: 'danger-outline', icon: 'trash-2', size: sz, act: 'ev:ov:delete' }) + '</div>' : '';
    // The summary names every problem on the form, each a link to its field (Components › Forms).
    var probs = [];
    if (errTitle) probs.push(['#evf-title', 'Title: add a title.']);
    if (errEnd) probs.push(['#evf-e', 'Ends: enter an end time after the start time.']);
    if (serr && f.rep !== 'none') probs.push(['#', 'Ends: choose an end date after the event’s date.']);
    if (cerr) probs.push(['#ev-checkin', 'Check-in closes: check-in has to be open for at least 30 minutes. Choose a later time.']);
    if (st.audErr && someSign) probs.push(['#', 'Sign-up access: PNMs can’t see this event.']);
    var errN = probs.length;
    var errFlash = st.errors && errN > 1 ? U.flash('danger', 'Fix ' + errN + ' problems before saving.', probs.map(function (x) { return '<a href="' + x[0] + '" class="ul">' + esc(x[1]) + '</a>'; }).join('<br>')) + '<div style="height:16px"></div>' : '';
    // Two people editing (DESIGN.md › Components › Forms). st.clash: two | own | latest | chosen
    if (st.clash) {
      var CL = { two: [['Location', '#', 'Priya Raman changed it to Mariner’s Point.'], ['Description', '#', 'Priya Raman changed it.']], one: [['Description', '#', 'Priya Raman changed it.']], own: [['Attendance limit', '#', 'You changed it to 20 in another window.']] }[st.clash] || [], own = st.clash === 'own';
      var clB = function (t, p, act) { return U.btn(t, { size: d ? 'sm' : 'md', aria: t + ' for ' + p, act: act }); };
      var clNews = '<a href="#" class="ul">Date and time</a>, <a href="#ev-checkin" class="ul">Check-in</a>';
      // A part that took the other change keeps its row until the save, for the way back
      var clDone = '<li><span><a href="#" class="ul">Location</a>: now has Priya Raman’s change.</span><span class="evf-clash-b">' + clB('Put mine back', 'Location', 'ev:set:clash:' + (st.clash === 'one' ? 'one' : 'chosen')) + '</span></li>';
      var clRest = function (i) { return i || CL.length < 2 ? 'chosen' : 'one'; };
      errFlash = (st.clash === 'chosen' ? U.flash('info', 'Nothing is saved yet. Save when you’re ready.', '', { extra: '<ul class="evf-clash">' + clDone + '</ul><div class="f-2nd" style="margin-top:12px">These also show the latest: ' + clNews + '</div>' })
        : U.flash('danger', '<b>This changed while you had it open, so nothing was saved.</b>', st.clash === 'latest' ? 'What you typed is still here. This now shows the latest: <a href="#ev-checkin" class="ul">Check-in</a>' : 'What you typed is still here. Choose which to keep.',
          { extra: st.clash === 'latest' ? '<div style="margin-top:8px"><a href="#ev-checkin" class="ul">Check-in closes: check-in has to be open for at least 30 minutes. Choose a later time.</a></div>' : '<ul class="evf-clash">' + (st.clash === 'one' ? clDone : '') + CL.map(function (c, i) { return '<li><span><a href="' + c[1] + '" class="ul">' + c[0] + '</a>: ' + esc(c[2]) + '</span><span class="evf-clash-b">' + clB(own ? 'Use that' : 'Use theirs', c[0], 'ev:set:clash:' + clRest(i)) + clB(own ? 'Keep this' : 'Keep mine', c[0], 'ev:set:clash:' + clRest(i)) + '</span></li>'; }).join('') + '</ul>' + (own ? '' : '<div class="f-2nd" style="margin-top:12px">These also show the latest: ' + clNews + '</div>') })) + '<div style="height:16px"></div>';
    }
    if (st.clash === 'one' || st.clash === 'chosen') main = main.split('De Anza Cove, 3000 N Mission Bay Dr, San Diego').join('Mariner’s Point, San Diego'); // theirs, just used
    var sugFlash = sug && !edit ? U.flash('info', 'An officer approves new events before they go on the calendar.', 'Until then, only you and the officers who approve events can see it.') + '<div style="height:16px"></div>' : '';
    var form = errFlash + sugFlash + top + (d ? '<div class="evf-cols"><div class="evf-main">' + tabs + main + danger + '</div><aside class="evf-side" aria-label="Who, where it shows, people and sign-ups">' + side + '</aside></div>'
      : tabs + main + '<div class="evf-side">' + side + '</div>' + danger);

    var overlay = pickerSheet;
    if (st.overlay === 'closes' && phone) overlay = SCR.sheet(ctx, { title: 'Check-in closes', body: '<div class="sel-sheet" role="listbox" aria-label="Check-in closes">' + closeItems.map(function (x) { var on = x[1] === closesCur; return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + on + '" data-act="ev:fv:closes:' + x[1] + '"><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(x[0]) + '</span></a>'; }).join('') + '</div>' });
    if (st.overlay === 'addfile') overlay = addFile(ctx, st, 'event-form');
    else if (st.overlay === 'custom') {
      var days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(function (n, i) { var on = i === 2 || i === 4; return '<button type="button" class="ev-day' + (on ? ' on' : '') + '" aria-pressed="' + on + '" aria-label="' + n + '">' + n[0] + '</button>'; }).join('');
      overlay = SCR.modal(ctx, { title: 'Custom repeat', body: '<div class="field"><div class="f-label"><span>Repeat every</span></div><div class="ev-every">' + num('2', null, { w: 72 }) + U.input({ value: 'weeks', select: true, cls: 'grow' }) + '</div></div>' +
        '<div class="field"><div class="f-label"><span>On</span></div><div class="ev-days" role="group" aria-label="On">' + days + '</div></div>' + ends(true),
        foot: foot(ctx, function (s) { return U.btn('Done', { v: 'primary', size: s, act: 'ev:fv:rep:rule' }); }, cancelBtn()), stack: true });
    } else if (st.overlay === 'series') {
      // Saving a change to a repeating event (Kingsley, 2026-12-08): any field can change for one date only.
      var which = st.which || '0';
      overlay = SCR.modal(ctx, { title: 'Change which events?', body: '<div class="radios" role="radiogroup" aria-label="Change which events?">' + U.radio(which === '0', 'This event', 'Only Thu, Mar 18 changes.', 'ev:set:which:0') + U.radio(which === '1', 'This and following events', 'Thu, Mar 18 and every date after it.', 'ev:set:which:1') + U.radio(which === '2', 'All events', 'Every date in the series.', 'ev:set:which:2') + '</div>',
        foot: foot(ctx, function (s) { return U.btn('Save changes', { v: 'primary', size: s, act: 'ev:fsaved:' + which }); }, cancelBtn()), stack: true });
    } else if (st.overlay === 'public' || st.overlay === 'public-many') {
      var many = st.overlay === 'public-many';
      overlay = confirmBox(ctx, { title: many ? 'Let people outside the chapter see these events?' : 'Let people outside the chapter see this event?', text: many ? 'The title, time, place and description of 8 dates go on the chapter’s public Google calendar. Until now, only some people could see them.' : 'Its title, time, place and description go on the chapter’s public Google calendar. Until now, only some people could see it.', danger: function (s) { return U.btn('Save and show outside the chapter', { v: 'primary', size: s, act: 'ev:fsaved:0' }); }, cancel: cancelBtn() });
    } else if (st.overlay === 'audience') {
      var gone = mlist(['zm', 'lp', 'en']);
      overlay = confirmBox(ctx, { title: 'Save these changes?', text: '3 people on the list aren’t in the new audience. They keep their spot unless you take them off the list.',
        affected: U.box({ title: 'Not in the new audience', counter: 3, body: gone.map(function (m) { return U.row({ lead: U.av(m, 32), title: esc(U.name(m)), meta: esc(m.type) }); }).join('') }),
        danger: function (s) { return U.btn('Save changes', { v: 'primary', size: s, act: 'ev:fsaved:a' }); }, cancel: cancelBtn() });
    } else if (st.overlay === 'leave') {
      overlay = confirmBox(ctx, { title: 'Leave without saving?', text: 'Your changes won’t be saved.', danger: function (s) { return U.btn('Leave', { v: 'danger', size: s, act: 'ev:fleave:' + (edit ? 'edit' : 'new') }); }, cancel: cancelBtn('Keep editing') });
    } else if (st.overlay === 'cancel' || st.overlay === 'delete') {
      overlay = eventOverlay(ctx, { overlay: st.overlay, repeat: f.rep !== 'none' }, findEvent('e1'), 'none', []).replace('ev:cancelled', 'ev:fcancelled');
    }
    return { nav: 'events', back: back, body: head + '<div class="evf">' + form + '</div>', overlay: overlay, toast: st.toast, actionBar: bar };
  };
  // Find a time, from Free time (Free time and the create-event form › On the create-event form).
  S.eventHeat = function (ctx, st) { return S.eventForm(ctx, mix({ tab: 'find' }, st)); };

  /* ---------- The form's demo behaviour: typing, the time fields, the editor's buttons, picking on the map ---------- */
  // A change made outside a click (typing, a drag) reaches the demo as a click on a hidden button carrying its action.
  function fire(from, a) {
    var root = from && from.closest && from.closest('.app-ui.app'); if (!root) return;
    var b = document.createElement('button'); b.type = 'button'; b.hidden = true; b.setAttribute('data-act', a); root.appendChild(b); b.click(); b.remove();
  }
  if (typeof document !== 'undefined' && !window.__EVF_WIRED) {
    window.__EVF_WIRED = true;
    document.addEventListener('input', function (e) {
      var t = e.target, k = t && t.getAttribute && t.getAttribute('data-evf'); if (!k) return;
      FT[k] = t.isContentEditable ? t.innerHTML : t.value;
      // Typing a place shows suggestions (from the places service); a link shows none.
      if (t.hasAttribute('data-evloc')) { var sug = t.closest('.evf-anchor').querySelector('.evf-sug'); if (sug) sug.hidden = !(t.value.trim().length >= 2 && !linkKind(t.value)); }
    });
    document.addEventListener('change', function (e) {
      var t = e.target; if (!t || !t.getAttribute) return;
      if (t.hasAttribute('data-evtime')) fire(t, 'ev:ftime:' + t.getAttribute('data-evtime') + ':' + t.value);
      else if (t.hasAttribute('data-evloc')) fire(t, 'ev:flocv:' + t.getAttribute('data-evloc') + ':' + t.value);
    });
    document.addEventListener('keydown', function (e) {
      var t = e.target;
      if (e.key === 'Enter' && t && t.hasAttribute && (t.hasAttribute('data-evtime') || t.hasAttribute('data-evloc'))) { e.preventDefault(); t.blur(); }
      if (e.key === 'Escape' && t && t.closest && t.closest('.app-ui.app') && t.closest('.app-ui.app').querySelector('.evf-pop:not([hidden])')) fire(t, 'ev:fclose');
    });
    // A click outside an open list or month calendar closes it.
    document.addEventListener('mousedown', function (e) {
      var t = e.target, app = t.closest && t.closest('.app-ui.app'); if (!app) return;
      var rb = t.closest('[data-rte]');
      if (rb) {
        e.preventDefault();
        var c = rb.getAttribute('data-rte'), ed = rb.closest('.rte').querySelector('.rte-b'); ed.focus();
        if (c === 'heading') document.execCommand('formatBlock', false, 'h3');
        else if (c === 'link') document.execCommand('createLink', false, 'https://example.org');
        else if (c === 'image') document.execCommand('insertHTML', false, '<figure class="rte-img" contenteditable="false"><span>Image (placeholder)</span></figure><p><br></p>');
        else if (c === 'table') document.execCommand('insertHTML', false, '<table class="rte-tbl"><tr><th>What</th><th>Who</th></tr><tr><td>&nbsp;</td><td>&nbsp;</td></tr></table><p><br></p>');
        else if (c === 'clear') { document.execCommand('removeFormat'); document.execCommand('formatBlock', false, 'p'); }
        else document.execCommand(c);
        FT.desc = ed.innerHTML;
        return;
      }
      if (app.querySelector('.evf-pop:not([hidden]), .evf .sel-menu') && !t.closest('.evf-anchor, .sel-anchor')) fire(t, 'ev:fclose');
    });
    // Find a time: click or drag across the map to pick a time; drag the outlined time to move it, or its top or bottom edge to resize it.
    document.addEventListener('pointerdown', function (e) {
      var grid = e.target.closest && e.target.closest('.evf-hm'); if (!grid || e.button > 0) return;
      var sel = grid.querySelector('.evf-sel'), r0 = +grid.getAttribute('data-r0'), mode, start, cur, grab = 0;
      var at = function (x, y) { if (sel) sel.style.pointerEvents = 'none'; var el = document.elementFromPoint(x, y); if (sel) sel.style.pointerEvents = ''; el = el && el.closest && el.closest('.hm-c[data-hs]'); return el && grid.contains(el) ? { dd: +el.getAttribute('data-hd'), s: +el.getAttribute('data-hs') } : null; };
      if (sel) cur = { dd: +sel.getAttribute('data-dd'), s: +sel.getAttribute('data-s'), e: +sel.getAttribute('data-e') };
      if (e.target.classList.contains('evf-h')) mode = e.target.classList.contains('t') ? 'top' : 'bottom';
      else if (e.target.closest('.evf-sel')) { mode = 'move'; var g0 = at(e.clientX, e.clientY); grab = g0 ? g0.s - cur.s : 0; }
      else { start = at(e.clientX, e.clientY); if (!start) return; mode = 'new'; cur = { dd: start.dd, s: start.s, e: start.s + 1 }; }
      e.preventDefault();
      if (!sel) { sel = document.createElement('span'); sel.className = 'hm-sel evf-sel'; sel.innerHTML = '<i class="evf-h t"></i><i class="evf-h b"></i>'; grid.appendChild(sel); }
      var draw = function () { sel.style.gridColumn = (cur.dd + 2) + ' / ' + (cur.dd + 3); sel.style.gridRow = (Math.max(cur.s, r0) - r0 + 2) + ' / ' + (cur.e - r0 + 2); };
      draw(); grid.classList.add('is-dragging');
      var move = function (ev) {
        var c = at(ev.clientX, ev.clientY); if (!c) return;
        if (mode === 'new') { cur.s = Math.min(start.s, c.s); cur.e = Math.max(start.s, c.s) + 1; }
        else if (mode === 'top') cur.s = Math.min(c.s, cur.e - 1);
        else if (mode === 'bottom') cur.e = Math.max(c.s + 1, cur.s + 1);
        else { var len = cur.e - cur.s; cur.s = Math.max(0, Math.min(32 - len, c.s - grab)); cur.e = cur.s + len; cur.dd = c.dd; }
        draw();
      };
      var up = function () {
        document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up);
        grid.classList.remove('is-dragging');
        fire(grid, 'ev:fpick:' + (+grid.getAttribute('data-ws') + cur.dd) + ':' + cur.s + ':' + cur.e);
      };
      document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
    });
  }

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
  var CLOSED_ON = { p1: 'Mon, Mar 15', p2: 'Fri, Mar 12', p3: 'Sun, Mar 7' };
  function closedLine(e) { return 'Closed ' + (CLOSED_ON[e.id] || 'Mon, Mar 15') + ' by ' + U.name(D.member(e.org)); }
  // st: id, org, my (none|signed|ended|sent|checkedin|to-close|closed), cancelled, repeat, online, guests, files (some|none), note, overlay
  // The suggested event the design file shows (placeholder).
  var SUGGESTED = { id: 'sug1', title: 'Movie night on the lawn', date: 'Fri, Mar 26', time: '7:00–9:30 PM', place: 'Centennial Lawn', address: '5500 Campanile Dr, San Diego', signed: 0, waiting: 0, carpools: null,
    credit: ['Fellowship 1'], cal: 'Fellowship calendar', cap: 40, lock: 'Thu, Mar 25 at 5:00 PM', about: 'An outdoor movie for the chapter on the lawn. Bring a blanket; we’ll vote on the film.', aboutLinks: null, linked: null };
  function evPage(ctx, st) {
    st = st || {};
    var e = findEvent(st.id || 'e1'), d = isD(ctx), org = !!st.org, tab = ctx.size === 'tablet', big = !!(d || tab);
    // st.fresh: an event just created: nobody signed up or driving yet; its fields (title, date, time, lock) override the sample's.
    if (st.fresh) e = mix(e, { signed: 0, waiting: 0, carpools: e.carpools ? CAR_ROW.none : null }, st.fresh);
    // A suggested event (Kingsley, 2026-12-09): st.suggested 'waiting' | 'declined'; st.approver: seen by an editor of the calendar it would go on
    // (the suggestion is Jordan Lee's), otherwise by the person who suggested it. Off the calendar, and nobody can sign up, until approved.
    var sug = st.suggested || null, appr = !!st.approver && sug === 'waiting';
    if (sug) e = mix(e, SUGGESTED, { org: appr ? 'jl' : D.me }, st.passed ? { date: 'Fri, Mar 12', lock: 'Thu, Mar 11 at 5:00 PM' } : {}, st.fresh || {});
    var sugOn = st.passed ? 'Mon, Mar 8' : 'Mon, Mar 15'; // when it was suggested
    var past =!!(D.past.filter(function (x) { return x.id === e.id; })[0]);
    var my = sug ? 'sug' : st.cancelled ? 'cancelled' : st.my || (past ? (e.state === 'closed' ? 'closed' : 'to-close') : 'none');
    var orgM = D.member(e.org), chair = D.member(e.chair);
    var guests = st.guests ? GUESTS : [];
    var signedN = e.signed + (my === 'signed' && e.my === 'none' ? 1 : 0);
    var who = '<div class="t-small muted" style="margin-top:4px">Organiser <b style="color:var(--fg-default)">' + esc(U.name(orgM)) + '</b>, ' + esc(orgM.pos || 'Member') + '</div><div class="t-small muted">Event chair <b style="color:var(--fg-default)">' + esc(U.name(chair)) + '</b></div>';
    if (sug) who = '<div class="t-small muted" style="margin-top:4px">Organiser <b style="color:var(--fg-default)">' + esc(U.name(orgM)) + '</b></div>';
    // A suggestion's state is said by the action box or bar (the status line), not by a label under the title.
    var status = (my === 'cancelled' ? U.lbl('danger', 'Cancelled') : my === 'closed' ? U.lbl('done', 'Closed') : my === 'close-wait' ? U.lbl('attention', 'Waiting for approval') : '') + (st.changed ? U.lbl('', 'Changed for this date only') : '');
    var credit = '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px"><span class="muted">Credit</span>' + (e.credit.map(function (c) { return U.reqLbl(c); }).join('') || U.lbl('', 'No credit')) + '</div>' + (e.drive && !sug && !st.online ? '<div class="t-small muted" style="margin-top:4px">Drivers get ' + esc(e.drive) + ' on top.</div>' : '');
    var sugBy = esc(U.name(orgM));
    var cancelledFlash = sug === 'declined' ? U.flash('attention', '<b>Diego Flores</b> declined this event on Mon, Mar 15.', (st.noReason ? '' : '“We already have a social that night. Could it move to Saturday?” ') + 'Edit it and submit it again, or delete it.')
      : appr ? U.flash('attention', '<b>' + sugBy + '</b> suggested this event on ' + sugOn + '.', 'It isn’t on the calendar, and only officers who approve events can see it' + (st.passed ? '.' : ', until you approve it.'))
      : sug && st.passed ? U.flash('attention', 'This event’s date has passed, so it can’t be approved.', 'Change the date, or delete it.')
      : sug ? U.flash('info', 'It isn’t on the calendar yet, and nobody can sign up.', 'You’ll get a notification when an officer approves or declines it.')
      : my === 'close-wait' && st.member && !d ? U.flash('info', 'Your hours and credit count once the close is approved.') // desktop says it in the action box
      : my === 'cancelled' ? U.flash('info', '<b>Priya Raman</b> cancelled this event on Mon, Mar 15.', '“High surf warning for Thursday. We’ll pick a new date soon.”') : '';
    var lock = past || my === 'cancelled' || my === 'organiser-live' ? 'Sign-ups locked' : 'Sign-ups lock ' + e.lock;
    var facts = U.box({ body:
      U.fact('calendar', e.date + ', ' + e.time) +
      (st.repeat ? U.fact('repeat', 'Repeats every Thursday', 'Until Thu, May 6 · 8 events') : '') +
      (st.online ? U.fact('video', 'Google Meet', '<a href="#" class="ul">meet.google.com/abc-defg-hij</a>') : e.place ? placeFact(e.place, e.address) : '') +
      (sug ? U.fact('users', 'Up to ' + e.cap + ' people', 'Sign-ups open once it’s approved') : U.fact('users', '<span class="num">' + (signedN + guests.length) + ' of ' + e.cap + ' signed up</span>', lock, guests.length ? { second2: 'Includes ' + guests.length + ' guests' } : {})) +
      (appr ? U.fact('calendar-x', 'Same time as Board games night', (st.passed ? 'Fri, Mar 12' : 'Fri, Mar 26') + ', 7:00–9:00 PM · Fellowship calendar') : '') +
      (e.carpools && !past && my !== 'cancelled' && !st.online ? U.fact('car', 'Carpools', CAR_ROW[st.carState] || e.carpools, { link: true, act: 'ev:go:carpools' }) : '') +
      (e.cal ? U.fact('calendar-days', U.calDot(e.cal) + ' ' + esc(e.cal)) : '') });
    var about = !e.about ? '' : '<h2 class="t-section section-h">About</h2><p class="measure">' + esc(e.about) + '</p>' + (e.aboutLinks ? '<div class="lp-read">' + U.linkText(e.aboutLinks) + '</div>' : ''); // its links' preview cards (Components › Link preview card)
    // Files
    var fileBoxes = '';
    if (st.files === 'some') {
      var add = org && big ? U.btn('Add file', { icon: 'plus', size: d ? 'sm' : 'lg', act: 'af:open:ev-org' }) : ''; // the Add file dialog (Kingsley, 2026-12-08)
      var saved = [['Beach cleanup flyer.png', 'PNG · 184 KB', 'image'], ['Conservancy waiver.pdf', 'PDF · 1.2 MB', 'file-text']].filter(function (f) { return !fileGone(st, f[0]); });
      // A file the system admin deleted to save space leaves a line in its place (Stored files (system admin)); st.freed names it,
      // and in the demo, so does a deletion on Stored files (window.HQ_SF).
      var freed = function (n) { return st.freed === n || (ctx.demo && window.HQ_SF && window.HQ_SF.freed.indexOf(n) >= 0); };
      var nFreed = saved.filter(function (f) { return freed(f[0]); }).length;
      var frows = saved.map(function (f) {
        if (freed(f[0])) return '<div class="file-row ev-freed"><span class="t-small muted">Removed to save space Mar 15</span></div>';
        return fileLink(f[0], f[1], f[2], org ? U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove ' + f[0], act: 'ask:Remove ' + f[0] + '?~It’s deleted for everyone.~Remove file~ev:frm:' + f[0], size: d ? 'md' : 'lg' }) : '');
      }).join('') + upRows(st, org ? function (n) { return U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove ' + n, act: 'ask:Remove ' + n + '?~It’s deleted for everyone.~Remove file~ev:frm:' + n, size: d ? 'md' : 'lg' }); } : null) + upping(st) +
        (org && !big ? '<div class="row">' + U.btn('Add file', { icon: 'plus', full: true, size: 'lg', act: 'af:open:ev-org' }) + '</div>' : '');
      // A tile opens the photo full size; an organiser's "…" has Remove photo… (The event page for organisers › Photos).
      var photos = ['Group photo at the cove', 'Sorting the bags', 'Before', 'After'].filter(function (t) { return !fileGone(st, t); });
      var tiles = '<div class="grid-tiles">' + photos.map(function (t) {
        var mb = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + t, size: 'md', cls: 'ev-tilemenu', act: 'ev:set:pmenu:' + (st.pmenu === t ? '' : t) });
        return '<div class="tile ev-tile" tabindex="0" role="button" aria-label="' + esc(t) + ' (placeholder photo)" data-act="ev:pview:' + esc(t) + '"><div class="tile-prev">' + I('image', 24) + '</div>' + (org ? anchor(mb, st.pmenu === t, [{ t: 'Remove photo…', icon: 'trash-2', danger: true, act: 'ask:Remove this photo?~It’s deleted for everyone.~Remove photo~ev:frm:' + t }], true) : '') + '</div>';
      }).join('') + '</div>';
      fileBoxes = '<div style="margin-top:24px">' + U.box({ title: 'Files', counter: saved.length - nFreed + upCount(st), aside: add, body: frows || U.emptyRow('No files yet.') }) + '</div>' + (photos.length ? '<div style="margin-top:24px">' + U.box({ title: 'Photos', counter: photos.length, cls: 'ev-photos' + (st.pmenu ? ' ev-pmenu-open' : ''), body: tiles }) + '</div>' : '');
    } else if (st.files === 'none' && org) {
      var ups = upRows(st, function (n) { return U.btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove ' + n, act: 'ask:Remove ' + n + '?~It’s deleted for everyone.~Remove file~ev:frm:' + n, size: d ? 'md' : 'lg' }); }) + upping(st);
      fileBoxes = '<div style="margin-top:24px">' + U.box({ title: 'Files', counter: upCount(st) || null, aside: big ? U.btn('Add file', { icon: 'plus', size: d ? 'sm' : 'lg', act: 'af:open:ev-org' }) : '', body: (ups || U.emptyRow('No files yet.')) + (big ? '' : '<div class="row">' + U.btn('Add file', { icon: 'plus', full: true, size: 'lg', act: 'af:open:ev-org' }) + '</div>') }) + '</div>';
    }
    // Sign-up list, with notes for the organiser and the member's own note
    // Everyone on the list, never "Show more" (Kingsley, 2026-12-08): see SCR.signupList.
    var mine = my === 'signed' || my === 'ended' || my === 'sent';
    var people = SCR.signupPeople(signedN - (mine ? 1 : 0));
    if (e.id === 'p1' && D.attendance) people = D.attendance.map(function (a) { return D.member(a.id); }).sort(function (a, b) { return (b.id === D.me) - (a.id === D.me); }); // the closing page's list, the viewer first
    if (mine) people = [D.member(D.me)].concat(people);
    // Who sees a note is the writer's choice: 'org' (the organiser and chairs, the default) or 'all' (everyone signed up).
    var notes = { jl: ['I’ll bring extra gloves and the grabbers.', 'org'] };
    var pub = people.filter(function (x) { return x.id !== 'jl' && x.id !== D.me; })[1]; if (pub) notes[pub.id] = ['I can drive two people from campus.', 'all'];
    if (st.note) notes[D.me] = [st.note, st.noteWho || 'org'];
    // Changing the list (Kingsley, 2026-12-17): anyone with edit access to the event adds people and takes them off, at any time.
    var canList = org && !st.noEdit && !sug && my !== 'cancelled';
    var listRows = guests.map(function (g, i) { return guestRow(ctx, g, org, i, st.overlay === 'guestmenu' && i === 0); }).join('') + (st.gStale ? '<div class="row"><span class="t-small muted" role="status">Couldn’t check Google for guests’ answers. ' + (st.gStale === 'never' ? 'They’ll show here once HQ reads them.' : 'Last checked 8:15 PM Sat, Mar 13.') + '</span></div>' : '') + people.map(function (x) {
      var nt = notes[x.id], n = nt && (org || x.id === D.me || (nt[1] === 'all' && mine)) ? '<div class="row-meta ev-notel">“' + esc(nt[0]) + '”</div>' : '';
      var you = x.id === D.me ? U.lbl('accent', 'You') : '';
      var more = canList ? anchor(U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + U.name(x), size: d ? 'md' : 'lg', act: 'ev:ov:membermenu' }), st.overlay === 'membermenu' && x.id === 'jl', [{ t: 'Take off the list…', danger: true, act: 'ev:ov:takeoff' }], true) : '';
      return U.row({ lead: U.av(x, d ? 32 : 40), title: esc(U.name(x)) + ' <span class="t-small muted" style="font-weight:400">' + esc(x.pronouns) + '</span>', extra: n, right: more ? '<span class="ev-right">' + you + more + '</span>' : you });
    }).join('');
    var addBtn = canList ? (big ? U.btn('Add people', { icon: 'user-plus', size: 'sm', act: 'ev:ov:addpeople' }) : '') : '';
    var addRow = canList && !big ? '<div class="row">' + U.btn('Add people', { icon: 'user-plus', size: 'lg', full: true, act: 'ev:ov:addpeople' }) + '</div>' : '';
    var noone = !signedN && !guests.length;
    // Guests first, so the organiser's guest menu opens near the top of the scrolling list.
    var list = noone ? U.box({ title: 'Sign-up list', counter: 0, aside: addBtn, body: '<div class="row-empty">No one has signed up yet.' + (org ? ' <a href="#" data-act="ev:ov:share">Share event</a>' : '') + '</div>' + addRow }) // Nobody yet (2026-12-08): the organiser gets Share event
      : SCR.signupList(ctx, { cls: st.overlay === 'guestmenu' || st.overlay === 'membermenu' ? 'ev-ovf' : '', title: 'Sign-up list', counter: signedN + guests.length, aside: (guests.length ? '<span class="t-small muted">' + signedN + ' members · ' + guests.length + ' guests</span>' : '') + addBtn, body: listRows + addRow });
    var listBlock = sug ? '' : '<div style="margin-top:24px">' + list + '</div>';

    // The primary action, by state
    var sz = d ? 'lg' : 'bar', full = d;
    var o2 = function (x) { return mix({ size: sz, full: full, cls: full ? '' : 'grow' }, x); };
    var top = '', bar = '';
    switch (my) {
      case 'cancelled': break;
      // A suggested event: the approver gets Approve and Decline…; the person who suggested it, where it stands and Edit.
      case 'sug':
        if (appr && st.passed) {
          var gone = '<div class="t-small muted">This event’s date has passed.</div>';
          bar = gone + '<span class="grow"></span>' + U.btn('Decline…', { size: sz, act: 'ev:ov:decline' });
          top = SCR.myStatus('clock', 'attention', 'Waiting for approval', 'Suggested by ' + U.name(orgM) + ' · ' + sugOn, { box: '<div style="display:flex;flex-direction:column;gap:8px">' + gone + U.btn('Decline…', { size: 'lg', full: true, act: 'ev:ov:decline' }) + '</div>' });
        } else if (appr) {
          bar = U.btn('Approve', { v: 'primary', size: sz, cls: 'grow', act: 'ev:toast:Approved. It’s on the calendar.' }) + U.btn('Decline…', { size: sz, act: 'ev:ov:decline' });
          top = SCR.myStatus('clock', 'attention', 'Waiting for approval', 'Suggested by ' + U.name(orgM) + ' · Mon, Mar 15', { box: '<div style="display:flex;flex-direction:column;gap:8px">' + U.btn('Approve', { v: 'primary', size: 'lg', full: true, act: 'ev:toast:Approved. It’s on the calendar.' }) + U.btn('Decline…', { size: 'lg', full: true, act: 'ev:ov:decline' }) + '</div>' });
        } else if (sug === 'declined') {
          bar = SCR.myStatus('circle-alert', 'danger', 'Declined') + '<span class="grow"></span>' + U.btn('Edit event', { size: sz, act: 'ev:sugedit:declined' });
          top = SCR.myStatus('circle-alert', 'danger', 'Declined', 'By Diego Flores · Mon, Mar 15', { box: U.btn('Edit event', { size: 'lg', full: true, act: 'ev:sugedit:declined' }) });
        } else if (st.passed) {
          bar = SCR.myStatus('circle-alert', 'attention', 'Date has passed') + '<span class="grow"></span>' + U.btn('Edit event', { size: sz, act: 'ev:sugedit:waiting' });
          top = SCR.myStatus('circle-alert', 'attention', 'Date has passed', null, { box: U.btn('Edit event', { size: 'lg', full: true, act: 'ev:sugedit:waiting' }) });
        } else {
          bar = SCR.myStatus('clock', 'attention', 'Waiting for approval') + '<span class="grow"></span>' + U.btn('Edit event', { size: sz, act: 'ev:sugedit:waiting' });
          top = SCR.myStatus('clock', 'attention', 'Waiting for approval', 'Submitted Mon, Mar 15', { box: U.btn('Edit event', { size: 'lg', full: true, act: 'ev:sugedit:waiting' }) });
        }
        break;
      case 'to-close': top = bar = U.btn('Close event', o2({ v: 'primary', go: 'close:' + (past ? e.id : 'p1') })); break;
      // Closed: the bar holds the page's status; Reopen goes where Delete goes (Sticky action bar › Not for something destructive).
      case 'closed': bar = U.lbl('done', 'Closed') + '<span class="note">' + esc(closedLine(e)) + '</span>';
        top = '<div class="ev-closed">' + U.lbl('done', 'Closed') + '<div class="t-small muted">' + esc(closedLine(e)) + '</div></div>'; break;
      // Closed while closing needs a second approval (Kingsley, 2026-12-17): the organiser and chairs reach the Close event page;
      // a member on the list (st.member) sees their hours wait for the approval.
      case 'close-wait':
        if (st.member) {
          bar = SCR.myStatus('clock', 'attention', 'Closed, waiting for approval');
          top = SCR.myStatus('clock', 'attention', 'Closed, waiting for approval', 'Your hours and credit count once the close is approved.');
        } else {
          bar = SCR.myStatus('clock', 'attention', 'Waiting for approval') + '<span class="grow"></span>' + U.btn('Open closing', { size: sz, go: 'close:p1' });
          top = SCR.myStatus('clock', 'attention', 'Waiting for approval', 'Closed Sat, Mar 13 by Priya Raman', { box: U.btn('Open closing', { size: 'lg', full: true, go: 'close:p1' }) });
        }
        break;
      case 'ended': top = bar = U.btn('Submit attendance', o2({ v: 'primary', act: 'ev:ov:attend' })); break;
      // Check-in time: the organiser's action is Open check-in.
      case 'organiser-live': top = bar = U.btn('Open check-in', o2({ v: 'primary', icon: 'qr-code', go: 'checkin-screen' })); break;
      // Where the member stands, said by the action itself (Kingsley, 2026-12-08; SCR.myStatus).
      case 'sent':
        bar = SCR.myStatus('clock', 'attention', 'Waiting for approval') + '<span class="grow"></span>' + U.btn('Edit attendance', { size: sz, act: 'ev:ov:attendedit' });
        top = SCR.myStatus('clock', 'attention', 'Attendance sent', 'Waiting for approval', { box: U.btn('Edit attendance', { size: 'lg', full: true, act: 'ev:ov:attendedit' }) }); break;
      case 'signed':
        bar = SCR.myStatus('circle-check', 'success', 'You’re signed up') + '<span class="grow"></span>' + (ctx.size === 'phone' ? U.btn('', { v: 'icon', icon: 'sticky-note', aria: 'Edit note', size: 'lg', cls: 'bar-ic', act: 'ev:ov:note' }) : U.btn('Edit note', { size: sz, act: 'ev:ov:note' })) + U.btn('Cancel sign-up', { size: sz, act: 'cancel-signup' });
        top = SCR.myStatus('circle-check', 'success', 'You’re signed up', null, { box: U.btn('Cancel sign-up', { size: 'lg', full: true, act: 'cancel-signup' }) }); break;
      default:
        bar = U.btn('Sign up', { v: 'primary', size: sz, cls: 'grow', act: 'signup' }) + U.btn('Add a note', { size: sz, act: 'ev:ov:note' });
        top = U.btn('Sign up', { v: 'primary', size: 'lg', full: true, act: 'signup' });
    }
    // Secondary actions
    var moreItems = my === 'cancelled' ? [{ t: 'Delete event…', icon: 'trash-2', danger: true, act: 'ev:ov:delete' }]
      : [{ t: 'Add guests', icon: 'user-plus', act: 'ev:ov:guests' }, '-', { t: 'Cancel event…', icon: 'calendar-x', danger: true, act: 'ev:ov:cancel' }, { t: 'Delete event…', icon: 'trash-2', danger: true, act: 'ev:ov:delete' }];
    if (past && my !== 'cancelled') moreItems = [{ t: 'Delete event…', icon: 'trash-2', danger: true, act: 'ev:ov:delete' }];
    // Cancelling after the start, while the chapter allows it (st.lateCancel; Chapter settings › Events).
    if (past && my !== 'cancelled' && st.lateCancel) moreItems = [{ t: 'Cancel event…', icon: 'calendar-x', danger: true, act: 'ev:ov:cancel' }].concat(moreItems);
    // An organiser or chair who can't edit the event (st.noEdit: no edit access to its calendar, and the chapter's "Chairs can edit
    // their events" is off) keeps Add guests but gets no Edit, Cancel or Delete.
    var noEdit = !!st.noEdit;
    if (noEdit) moreItems = moreItems.filter(function (x) { return x !== '-' && !x.danger; });
    // Minutes not linked yet: phones and tablets have "Link minutes" first in More actions; desktop, after Share (Meeting minutes).
    var linkMin = { t: 'Link minutes', icon: 'file-text', act: 'rsm:meeting:overlay=mcheck|mcheck=' };
    if (st.linkMin && !d) moreItems = [linkMin].concat(moreItems.length && moreItems[0].danger ? ['-'] : [], moreItems);
    var moreOpen = st.overlay === 'more';
    // Phones: an icon; tablets have the room for its words.
    var phoneRow, sideBtns, moreB = tab ? U.btn('More actions', { icon: 'ellipsis', act: 'ev:ov:more' }) : U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More actions', size: 'lg', act: 'ev:ov:more' });
    if (sug) {
      // No Share or Add guests before approval; the person who suggested it can delete it (nobody's signed up, so no affected box).
      // Phones: the suggester's Edit event is in the sticky bar, so the row under the title holds only More actions.
      var delItems = [{ t: 'Delete event…', icon: 'trash-2', danger: true, act: 'ev:ov:sugdelete' }];
      phoneRow = appr ? U.btn(tab ? 'Edit event' : 'Edit', { icon: 'pencil', act: 'ev:sugedit:approver' }) : anchor(moreB, moreOpen, delItems);
      // The right column: the approver's Edit event (their action box holds Approve and Decline…); the suggester's Edit event is in the
      // action box on desktop and the sticky bar on tablets, so only More actions stays here.
      sideBtns = (appr ? U.btn('Edit event', { v: 'invisible', icon: 'pencil', act: 'ev:sugedit:' + (appr ? 'approver' : sug) }) : '') + (appr ? '' : anchor(U.btn('More actions', { v: 'invisible', icon: 'ellipsis', act: 'ev:ov:more' }), moreOpen, delItems));
    } else if (org) {
      phoneRow = (noEdit ? '' : U.btn(tab ? 'Edit event' : 'Edit', { icon: 'pencil', go: 'event-form', act: 'ev:edit' })) + U.btn('Share', { icon: 'share', act: 'ev:ov:share' }) + (noEdit && !moreItems.length ? '' : anchor(moreB, moreOpen, moreItems));
      sideBtns = (d && (my === 'none' || my === 'signed') ? U.btn(my === 'signed' ? 'Edit note' : 'Add a note', { v: 'invisible', icon: 'sticky-note', act: 'ev:ov:note' }) : '') +
        (noEdit ? '' : U.btn('Edit event', { v: 'invisible', icon: 'pencil', act: 'ev:edit' })) + U.btn('Share', { v: 'invisible', icon: 'share', act: 'ev:ov:share' }) + (st.linkMin ? U.btn(linkMin.t, { v: 'invisible', icon: linkMin.icon, act: linkMin.act }) : '') +
        (noEdit && !moreItems.length ? '' : anchor(U.btn('More actions', { v: 'invisible', icon: 'ellipsis', act: 'ev:ov:more' }), moreOpen, moreItems));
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
    if (d) {
      // Desktop: the right column holds the primary action, the facts and the secondary actions. Tablets keep the phone's one column.
      var side = '<div class="side">' + (d && top ? '<div style="display:flex;flex-direction:column;gap:8px">' + top + '</div>' : '') + facts + '<div>' + sideBtns + (reopen && d ? '<div style="margin-top:8px">' + reopen + '</div>' : '') + '</div></div>';
      body = '<div class="detail"><div>' + titleBlock + (cancelledFlash ? '<div style="margin-top:16px">' + cancelledFlash + '</div>' : '') + mainCol + '</div>' + side + '</div>';
    } else {
      body = titleBlock + '<div class="btn-row" style="margin-top:16px">' + phoneRow + '</div>' + (cancelledFlash ? '<div style="margin-top:16px">' + cancelledFlash + '</div>' : '') + '<div style="margin-top:16px">' + facts + '</div>' + mainCol;
    }
    var officerSide = appr || past && (org || my === 'to-close' || my === 'closed');
    var page = { nav: officerSide ? 'closing' : 'events', back: officerSide ? 'Closing queue' : 'Events', body: body, actionBar: bar || null, toast: st.toast };
    page.overlay = eventOverlay(ctx, st, e, my, guests);
    return page;
  }

  function eventOverlay(ctx, st, e, my, guests) {
    var d = isD(ctx), ov = st.overlay;
    var green = function (t, act, o) { return function (s) { return U.btn(t, mix({ v: 'primary', size: s, act: act }, o)); }; };
    var dangerB = function (t, act) { return function (s) { return U.btn(t, { v: 'danger', size: s, act: act }); }; };
    switch (ov) {
      // A photo full size, as an announcement's image opens: a full-screen sheet on phones, a dialog with an x elsewhere.
      case 'addfile': return addFile(ctx, st, 'ev-org'); // the organiser's Add file (The event page for organisers › Files box)
      case 'photo': {
        var pt = st.photo || 'Photo', img = function (h) { return '<div class="ann-img" style="height:' + h + ';width:100%;margin:0">' + I('image', 32) + '<span class="t-small">Placeholder photo</span></div>'; };
        return ctx.size !== 'phone' ? SCR.dialog(ctx, { title: pt, cls: 'image', body: img(d ? '420px' : '360px') })
          : '<div class="backdrop"></div><div class="sheet full open-in" role="dialog" aria-label="' + esc(pt) + '"><div class="dlg-h"><h2 class="t-section">' + esc(pt) + '</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'close-overlay' }) + '</div><div class="dlg-b" style="display:grid;place-items:center">' + img('480px') + '</div></div>';
      }
      case 'note': {
        var edit = my === 'signed', over = !!st.noteOver, text = over ? 'I’ll be about 15 minutes late because my lab runs until 1:45 and the 2:00 bus from campus usually gets to the cove around 2:20. I can stay until the end to help carry the bags back to the van, and I’ll bring my own gloves.' : edit ? (st.note || 'I’ll be 15 minutes late.') : '';
        var all = st.noteWho === 'all';
        return SCR.modal(ctx, { title: edit ? 'Edit note' : 'Sign up with a note', body: U.field({ label: 'Note', input: ta(text, 'For example, I’ll be 15 minutes late.', over ? 'error' : 'focus') + '<div class="t-small tnum ev-count' + (over ? ' ev-cbad' : ' muted') + '">' + text.length + ' of 200</div>', err: over ? 'Keep the note to 200 characters.' : null }) +
          '<div style="margin-top:16px">' + radios('Visibility', [U.radio(!all, 'Only the organisers', 'The organiser and the event’s chairs.', 'ev:set:noteWho:org'), U.radio(all, 'Everyone on the list', 'Everyone signed up, and the organisers.', 'ev:set:noteWho:all')]) + '</div>',
          foot: foot(ctx, edit ? green('Save note', 'ev:notesave') : green('Sign up', 'ev:notesignup'), cancelBtn()), stack: true });
      }
      case 'attend': case 'attendedit': {
        var times = st.attendMode === 'times', closedNow = !!st.attendClosed;
        var b = (closedNow ? U.flash('danger', 'This event was closed, so attendance can’t be sent. Ask the organiser.') + '<div style="height:16px"></div>' : '') +
          '<p class="t-small muted">Whoever closes the event reads this and decides. You get your credit once they approve it.</p><div style="margin-top:16px">' + U.segs([['Summary', null, ''], ['Times', null, '']], times ? 1 : 0, { aria: 'Attendance method', act: 'ev:attendmode' }) + '</div><div style="margin-top:16px">' +
          (times ? two(U.field({ label: 'Arrived', inp: { value: '10:00 AM' } }), U.field({ label: 'Left', inp: { value: '1:00 PM' } })) + '<div class="t-small muted" style="margin-top:8px">Times are Pacific</div>'
            : U.field({ label: 'Attendance summary', input: ta(ov === 'attendedit' ? 'Came at 10 and sorted cans until noon.' : '', 'For example, came at 10 and sorted cans until noon.', 'focus') })) + '</div>';
        return SCR.modal(ctx, { title: 'Submit attendance', body: b, foot: foot(ctx, green(ov === 'attendedit' ? 'Save changes' : 'Submit attendance', 'ev:attendsent', { disabled: closedNow }), cancelBtn()), stack: true });
      }
      case 'share': {
        var b2 = U.field({ label: 'Link for members', hint: 'Opens the event in HQ, for members who can see it.', input: code('app.aposdsu.org/events/beach-cleanup-mar-18', 'link for members') }) +
          (st.org ? U.field({ label: 'Public link', hint: 'Anyone with this link can see the title, time, place and description, and save it to their own calendar.', input: code('calendar.google.com/calendar/event?eid=YmVhY2gtY2xlYW51cA', 'public link') }) : '') +
          (ctx.size === 'phone' ? '<div style="margin-top:16px">' + U.btn('Share with another app', { icon: 'share', full: true, size: 'lg', act: 'toast:Opens the phone’s share sheet.' }) + '</div>' : '');
        return SCR.modal(ctx, { title: 'Share event', body: b2 });
      }
      // Add people (Kingsley, 2026-12-17): members only, several at once. st.overlay addpeople | addpeople-picked | addpeople-over.
      case 'addpeople': case 'addpeople-picked': case 'addpeople-over': {
        var picked = ov !== 'addpeople', pk = ['ar', 'tk']; // people who aren't on the list yet
        var results = picked ? '' : '<div class="box cl-pick">' + ['ar', 'tk', 'ny', 'im'].map(function (id) {
          var m = D.member(id);
          return U.row({ lead: U.av(m, 32), title: esc(U.name(m)), meta: esc(m.cls), link: false, act: 'ev:ov:addpeople-picked' });
        }).join('') + '</div>';
        var chosen = picked ? '<div class="box" style="margin-top:8px">' + pk.map(function (id) { var m = D.member(id); return U.chosen({ lead: U.av(m, d ? 24 : 32), name: U.name(m), meta: m.cls }); }).join('') + '</div>' : '';
        var over = ov === 'addpeople-over' ? '<div class="warn-line ev-overl">' + I('circle-alert', 16) + '<span>This puts the event over its limit: 22 of 20 spots. Nobody on the waiting list is moved.</span></div>' : '';
        var ab = U.field({ label: 'Members', input: U.input({ icon: 'search', ph: 'Search members', state: picked ? '' : 'focus' }) }) + results + chosen + over;
        return SCR.modal(ctx, { title: 'Add people', body: ab, foot: foot(ctx, green(picked ? 'Add 2 people' : 'Add people', 'ev:toast:Added 2 people. They were told.', { disabled: !picked }), cancelBtn()), stack: true });
      }
      case 'takeoff':
        return confirmBox(ctx, { title: 'Take Jordan Lee off the list?', text: 'They’re told, and their spot is open again.', danger: dangerB('Take off list', 'ev:toast:Jordan Lee is off the list.'), cancel: cancelBtn() });
      case 'cancel': {
        var total = e.signed + guests.length || 16, told = mlist(guests.length ? ['jl', 'nw', 'gl'] : ['nw', 'gl', 'sg', 'en']);
        var aff = U.box({ title: total + ' people are told', body: told.map(function (m) { return U.row({ lead: U.av(m, 32), title: esc(U.name(m)) }); }).join('') +
          (guests.length ? U.row({ lead: U.av(null, 32, { icon: 'mail' }), title: 'Sam Rivera', meta: 'Guest. Google sends their update.' }) : '') + (total > 4 ? '<a href="#" class="row row-link"><div class="row-main" style="color:var(--link)">Show ' + (total - 4) + ' more</div></a>' : '') });
        return confirmBox(ctx, { title: 'Cancel this event?', text: 'It stays in HQ, marked cancelled, and never counts toward anyone’s progress. Everyone signed up is told in HQ, and by email unless they’ve turned that email off.' +
            (st.lateCancel ? '</p><p style="margin-top:12px">It has already started, so the credit it gave is taken back: ' + e.signed + ' members lose ' + e.credit.join(' and ') + '.' : ''),
          extra: '<div style="margin-top:16px">' + U.field({ label: 'Message', opt: true, hint: 'Added to the email, and shown on the event page.', input: ta(st.lateCancel ? 'The blood bank had to leave early. We’ll find another day with them.' : 'High surf warning for Thursday. We’ll pick a new date soon.') }) + '</div>' +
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
          (st.files === 'some' ? U.fact('paperclip', '2 files and 4 photos are deleted') : '') });
        return confirmBox(ctx, { title: 'Delete this event?', text: 'This can’t be undone. HQ deletes its sign-up list, files and check-ins.' + (e.signed ? ' Members signed up get a notification.' : ''), affected: aff2,
          after: my === 'cancelled' || (/^(closed|to-close|close-wait)$/.test(my) && !st.lateCancel) ? '' : '<p class="t-small muted" style="margin-top:12px">To keep it in HQ and email everyone signed up, cancel it instead. <a href="#" data-act="ev:ov:cancel">Cancel it instead</a></p>',
          danger: dangerB('Delete event', 'ev:deleted'), cancel: cancelBtn() });
      }
      case 'guests': {
        var byName = st.guestMode === 'name', isFull = !!st.guestsFull;
        var fld = byName ? '<div class="field"><div class="f-label"><span>Name</span></div><div class="f-hint">They’re on the list, but nobody contacts them.</div><div class="ev-add">' + U.input({ value: 'Dana Ortiz', state: isFull ? 'disabled' : 'focus', cls: 'grow' }) + U.btn('Add', { size: d ? 'md' : 'lg', disabled: isFull, act: 'ev:set:gAdded:1' }) + '</div></div>'
          : '<div class="field"><div class="f-label"><span>Email addresses</span></div><div class="f-hint">Google emails each one an invitation from the ' + esc(e.cal || 'Service calendar') + '. They answer in Google.</div><div class="ev-add">' + U.input({ ph: 'name@example.com', state: isFull ? 'disabled' : 'focus', cls: 'grow' }) + U.btn('Add', { size: d ? 'md' : 'lg', disabled: isFull, act: 'ev:set:gAdded:1' }) + '</div></div>';
        var chosenL = isFull ? '' : '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, 32, { icon: 'mail' }), name: 'sam.rivera@gmail.com', meta: 'Email' }) + U.chosen({ lead: '<span class="av s32" aria-hidden="true"><span class="lt">DO</span></span>', name: 'Dana Ortiz', meta: 'Name only' }) +
          (st.gAdded ? (byName ? U.chosen({ lead: '<span class="av s32" aria-hidden="true"><span class="lt">RN</span></span>', name: 'Riley Nguyen', meta: 'Name only' }) : U.chosen({ lead: U.av(null, 32, { icon: 'mail' }), name: 'riley.nguyen@gmail.com', meta: 'Email' })) : '') + '</div>' + (st.guestsOver ? '<div class="f-err">' + I('circle-alert', 16) + '<span>Only 1 spot is left. Remove a guest or raise the attendance limit.</span></div>' : '<div class="t-small muted" style="margin-top:8px">6 spots left.</div>');
        var b3 = (isFull ? U.flash('attention', 'The event is full. Raise the attendance limit to add guests.', '<a href="#" class="ul" data-act="ev:edit">Edit event</a>') + '<div style="height:16px"></div>' : '') +
          U.segs([['By email', null, ''], ['By name only', null, '']], byName ? 1 : 0, { aria: 'Adding method', act: 'ev:guestmode' }) + '<div style="margin-top:16px">' + fld + '</div>' + chosenL;
        return SCR.modal(ctx, { title: 'Add guests', body: b3, foot: foot(ctx, green(isFull ? 'Add guests' : 'Add 2 guests', 'ev:guestsadded', { disabled: isFull }), cancelBtn()), stack: true });
      }
      case 'removeguest':
        return confirmBox(ctx, { title: 'Remove Sam Rivera?', text: 'Google tells them they’re no longer invited.', danger: dangerB('Remove guest', 'ev:toast:Removed from the list.'), cancel: cancelBtn() });
      case 'fileremove':
        return confirmBox(ctx, { title: 'Remove Beach cleanup flyer.png?', text: 'It’s deleted for everyone.', danger: dangerB('Remove file', 'ev:toast:Removed.'), cancel: cancelBtn() });
      case 'linked': return linkedSheet(ctx, e, st);
      // Declining a suggested event (Kingsley, 2026-12-09): nothing is lost, so the button is green; the reason is optional.
      case 'decline': {
        var sb = U.name(D.member(e.org)), first = sb.split(' ')[0];
        return SCR.modal(ctx, { title: 'Decline ' + e.title + '?', body: '<p>' + esc(sb) + ' gets a notification. The event stays off the calendar, and ' + esc(first) + ' can change it and submit it again.</p><div style="margin-top:16px">' +
          U.field({ label: 'Reason', opt: true, hint: esc(first) + ' sees it on the event and in the notification.', input: ta('', 'For example, we already have a social that night.') }) + '</div>',
          foot: foot(ctx, green('Decline', 'ev:toast:Declined. ' + sb + ' was told.'), cancelBtn()), stack: true });
      }
      case 'sugdelete':
        return confirmBox(ctx, { title: 'Delete this event?', text: 'This can’t be undone. Nobody else was told about it.', danger: dangerB('Delete event', 'ev:toast:Deleted.'), cancel: cancelBtn() });
    }
    return '';
  }
  function linkedSheet(ctx, e, st) {
    if (!e.linked) return '';
    if (st.attended) e = mix(e, { linked: { part: 2, of: 3, parts: [['Trail restoration, part 1', 'Sat, Mar 6'], ['Trail restoration at Mission Trails', 'Sat, Mar 27'], ['Trail restoration, part 3', 'Sat, Apr 24']] } }); // later on: the first part done
    return SCR.modal(ctx, { title: 'Linked events', body: '<p class="muted t-small" style="margin-bottom:8px">Credit comes after you attend all ' + e.linked.of + '.</p>' + U.box({ body: e.linked.parts.map(function (pp, i) {
      return U.row({ title: esc(pp[0]), meta: esc(pp[1]), link: true, act: 'close-overlay', right: '<span class="ev-right">' + (i === e.linked.part - 1 ? U.lbl('', 'This event') : '') + (i === 0 && st.attended ? U.lbl('done', 'Attended') : '') + '</span>' });
    }).join('') }) });
  }

  // The member's event page keeps its own code (screens.js); these states and overlays are drawn here.
  var baseEvent = S.event;
  var OWN = { note: 1, attend: 1, attendedit: 1, share: 1, linked: 1 };
  S.event = function (ctx, st) {
    st = st || {};
    if (st.org || st.cancelled || st.my === 'ended' || st.my === 'sent' || st.my === 'close-wait' || st.files || st.guests || st.suggested) return evPage(ctx, st);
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
  // st.chairsFull: the chair limit is reached. A default button next to Share (phones and tablets), or under the
  // primary action (desktop). st.overlay volask: it asks first.
  function volunteer(ctx, st, r) {
    var e = findEvent(st.id || 'e1'), d = isD(ctx);
    if (st.chaired) {
      r.body = r.body.replace(/Event chair <b style="color:var\(--fg-default\)">([^<]*)<\/b>/, 'Event chairs <b style="color:var(--fg-default)">$1</b>, <b style="color:var(--fg-default)">' + esc(U.name(D.member(D.me))) + '</b>');
      return;
    }
    if (st.chairsFull) return;
    var act = st.volAct || 'rsm:ev-volunteer:overlay=|my=signed|chaired=true|toast=You’re a chair for ' + e.title.replace(/ at .*$/, '') + '.';
    // It asks first: chairing is a job, and only an organiser can undo it.
    if (st.overlay === 'volask') {
      var on = st.my === 'signed';
      r.overlay = confirmBox(ctx, { title: 'Volunteer to chair?', text: 'Chairs run check-in, add guests and close the event afterwards.' + (on ? '' : ' You’re signed up too.') + ' To step down later, ask ' + U.name(D.member(e.org)) + '.',
        danger: function (s) { return U.btn('Volunteer', { v: 'primary', size: s, act: act }); }, cancel: cancelBtn() });
    }
    act = 'rs:ev-volunteer:overlay:volask';
    if (d) {
      var btn = U.btn('Volunteer to chair', { size: 'lg', full: true, act: act });
      r.body = r.body.replace(/(<div class="side"><div style="display:flex;flex-direction:column;gap:8px">[\s\S]*?)(<\/div><section class="box)/, function (m, a, b) { return a + btn + b; });
    } else {
      var pbtn = U.btn('Volunteer to chair', { act: act });
      r.body = r.body.replace(/(<button class="btn" type="button"[^>]*>(<svg[\s\S]*?<\/svg>)?<span class="lt">Share<\/span><\/button>)/, function (m) { return m + pbtn; });
    }
  }
  // The Carpools row by where the member stands, as four facts boxes.
  S.evCarRows = function (ctx) {
    var box = function (v) { return U.box({ body: U.fact('car', 'Carpools', v, { link: true, act: 'go:carpools' }) }); };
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
  // While it loads: the real title, a bar where the date and credit go, then the box in the shape of what's coming, with no button to close it.
  function closeLoading(ctx) {
    var d = isD(ctx), p = ctx.size === 'phone', s = '';
    var bar = function (w) { return '<span class="skel" style="width:' + w + '"></span>'; };
    var circle = '<span class="skel" style="flex:none;width:32px;height:32px"></span>';
    var block = function (w, h) { return '<span class="skel" style="flex:none;width:' + w + ';height:' + h + 'px;border-radius:6px"></span>'; };
    for (var i = 0; i < (d ? 5 : 3); i++) {
      s += d ? '<tr><td><div style="display:flex;align-items:center;gap:8px">' + circle + bar('120px') + '</div></td><td>' + bar('70%') + '</td><td>' + bar('48px') + '</td><td>' + block('300px', 32) + '</td></tr>'
        : '<div class="row" style="display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px' + (p ? '' : ';min-height:64px') + '">' + circle + '<div style="flex:1;min-width:0;display:grid;gap:8px">' + bar('55%') + bar('35%') + '</div>' + block(p ? '100%' : '300px', 40) + '</div>';
    }
    return { nav: 'closing', back: 'Event', width: d ? 'wide' : '', body: '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Close event</h1><div class="ph-sub" style="padding:4px 0">' + bar('240px') + '</div></div></div>' +
      U.box({ title: 'Attendance', body: d ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Member</th><th>Sign-up and check-in</th><th>Credit</th><th>Decision</th></tr></thead><tbody>' + s + '</tbody></table></div>' : s }) };
  }
  S.close = function (ctx, st) {
    st = st || {};
    if (st.loading) return closeLoading(ctx);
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
    { id: 'p1', title: 'Blood drive volunteers', ended: 'Sat, Mar 13', days: 2, list: 9, sent: 1, credit: ['Service 3h', 'Fellowship 1'], mine: true },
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
    // Suggested events waiting for approval (Kingsley, 2026-12-09), for editors of the calendars they'd go on: one box above the closing list,
    // oldest first, shown only while something waits. Each row opens the event page with Approve and Decline….
    var SUGQ = [['Movie night on the lawn', 'Fri, Mar 26 · 7:00 PM · Suggested by Jordan Lee today', ['Fellowship 1']], ['Beach volleyball social', 'Sat, Apr 3 · 2:00 PM · Suggested by Maya Chen today', ['Fellowship 1']]];
    var sugBox = st.sug && !st.loading && !st.failed ? U.box({ title: 'Waiting for approval', counter: SUGQ.length, body: SUGQ.map(function (q) {
      return U.row({ title: esc(q[0]), meta: esc(q[1]), link: true, go: 'ev-approve', extra: '<div class="labels row-labels">' + q[2].map(function (c) { return U.reqLbl(c); }).join('') + '</div>' });
    }).join('') }) + '<div style="height:24px"></div>' : '';
    // Closed events to approve (Kingsley, 2026-12-17; st.approve): while closing needs a second approval, for people who can approve a
    // close, oldest close first. The event someone closed themselves isn't theirs to approve, so it isn't listed for them.
    var APQ = [['Park cleanup at Balboa', 'Closed Sat, Mar 13 by Priya Raman · 14 approved, 1 rejected', ['Service 3h']], ['Study night', 'Closed Mon, Mar 15 by Hannah Park · 9 approved', ['Fellowship 1']]];
    var apBox = st.approve && !st.loading && !st.failed ? U.box({ title: 'Closed events to approve', counter: APQ.length, body: APQ.map(function (q) {
      return U.row({ title: esc(q[0]), meta: esc(q[1]), link: true, act: 'rsm:close:wait=approver|overlay=', extra: '<div class="labels row-labels">' + q[2].map(function (c) { return U.reqLbl(c); }).join('') + '</div>' });
    }).join('') }) + '<div style="height:24px"></div>' : '';
    var head = '<div class="ph c"><div style="flex:1;min-width:0"><h1 class="t-page">Closing queue</h1></div></div>' + sugBox + apBox +
      (st.only ? '' : '<div class="bleed">' + U.tabs([{ t: 'Mine', n: st.empty ? 0 : mineN, cur: tab === 'mine', act: 'ev:qtab:mine' }, { t: 'All', n: st.empty ? 0 : QUEUE.length - (st.p1closed ? 1 : 0), cur: tab === 'all', act: 'ev:qtab:all' }]) + '</div><div style="height:16px"></div>');
    var go = function (q) { return 'close:' + (ctx.size === 'phone' ? 'p1' : q.id); }; // every row's page is drawn from p1's placeholder data
    // The tabs say what's here and how many. Someone with only their own events has no tabs, so there the box says it.
    var qBox = function (n, b) { return U.box(st.only ? { title: 'Waiting to be closed', counter: n, body: b } : { label: 'Waiting to be closed', body: b }); };
    var body;
    if (st.failed) body = qBox(null, '<div class="row" style="display:block">' + U.flash('danger', 'Couldn’t load the closing queue.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) + '</div>');
    else if (st.loading) body = qBox(null, d ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Event</th><th>Ended</th><th class="r">Waiting</th><th class="r">On the list</th><th class="r">Sent attendance</th><th>Credit</th></tr></thead></table></div>' + U.skelRows(5) : U.skelRows(3));
    else if (!rows.length) body = qBox(0, U.emptyRow('No events waiting to be closed.'));
    else if (d) {
      body = qBox(rows.length, '<div class="tbl-wrap"><table class="tbl ev-q"><thead><tr><th>Event</th><th>Ended</th><th class="r">Waiting</th><th class="r">On the list</th><th class="r">Sent attendance</th><th>Credit</th></tr></thead><tbody>' + rows.map(function (q) {
        var over = q.days > 7;
        return '<tr class="row-link" data-go="' + go(q) + '"><td><a href="#" class="strong" data-go="' + go(q) + '">' + esc(q.title) + '</a></td><td class="nw tnum">' + esc(q.ended) + '</td><td class="r nw">' + (over ? '<span class="ev-over">' + U.lbl('danger', 'Overdue') + '<span class="tnum">' + waitTxt(q) + '</span></span>' : '<span class="tnum">' + waitTxt(q) + '</span>') + '</td><td class="r tnum">' + q.list + '</td><td class="r tnum">' + q.sent + '</td><td><div class="labels">' + q.credit.map(function (c) { return U.reqLbl(c); }).join('') + '</div></td></tr>';
      }).join('') + '</tbody></table></div>');
    } else {
      body = qBox(rows.length, rows.map(function (q) {
        var over = q.days > 7;
        return U.row({ title: esc(q.title), meta: 'Ended ' + esc(q.ended) + ' · waiting ' + waitTxt(q) + ' · ' + q.list + ' on the list' + (q.sent ? ' · ' + q.sent + ' sent attendance' : ''), link: true, go: go(q), extra: '<div class="labels row-labels">' + (over ? U.lbl('danger', 'Overdue') : '') + q.credit.map(function (c) { return U.reqLbl(c); }).join('') + '</div>' });
      }).join(''));
    }
    // Details panel (tablet and desktop): a row opens its closing page in the panel.
    body = SCR.panelRows(ctx, body, 'close', 'closing', st.panel);
    var cov = st.panel && ctx.size !== 'phone' ? SCR.pagePanel(ctx, 'close:p1', { title: (QUEUE.filter(function (q) { return q.id === st.panel; })[0] || QUEUE[0]).title, list: rows.map(function (q) { return q.id; }), key: st.panel, at: 'closing' }) : '';
    // The sample attendance list is Blood drive volunteers'; another event's panel still says its own name, date and credit.
    var pq = QUEUE.filter(function (q) { return q.id === st.panel; })[0];
    if (cov && pq && pq.id !== 'p1') cov = cov.replace(/<b class="cl-ev">[^<]*<\/b> · [^<]*/, '<b class="cl-ev">' + esc(pq.title) + '</b> · ' + esc(pq.ended) + ' · Credit: ' + esc(pq.credit.join(', ')));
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
      '<div class="field"><div class="f-hint">They can see all event details. Google emails them a link.</div><div class="ev-add">' + U.input({ ph: 'name@example.com', cls: 'grow', state: 'focus' }) + U.btn('Add', { size: d ? 'md' : 'lg', act: 'rs:cal-share:typed:true' }) + '</div></div>' +
      (st.typed ? '<div class="box" style="margin-top:8px">' + U.chosen({ lead: U.av(null, 32, { icon: 'mail' }), name: 'service.chair@apo-ucsd.org', meta: 'Email' }) + U.chosen({ lead: U.av(null, 32, { icon: 'mail' }), name: 'advisor@sdsu.edu', meta: 'Email' }) + '</div>' : '') +
      '<div style="margin-top:16px">' + U.box({ title: 'Shared with', counter: 2, body: ['ic.service@apo-region.org', 'kappa.chapter@gmail.com'].map(function (a) { return '<div class="chosen">' + U.av(null, 32, { icon: 'mail' }) + '<div class="row-main"><div class="row-title">' + esc(a) + '</div><div class="row-meta">Can see all event details</div></div>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Stop sharing with ' + a, act: 'ev:toast:Stopped sharing with ' + a + '.' }) + '</div>'; }).join('') }) + '</div></div>';
    var sub = '<div class="form-section"' + (can ? '' : ' style="margin-top:0"') + '><h2 class="t-section">Subscribe</h2>' +
      (st.adding !== false ? U.flash('attention', 'You already add events you sign up for to Google Calendar. Subscribing as well shows them twice.', null, { extra: '<div style="margin-top:8px">' + U.btn('Turn off adding', { size: 'sm', act: 'ev:toast:Saved. HQ no longer adds the events you sign up for.' }) + '</div>' }) + '<div style="height:16px"></div>' : '') +
      U.field({ label: 'Public URL to this calendar', input: code('calendar.google.com/calendar/embed?src=calendar%40app.aposdsu.org', 'public URL') }) +
      U.field({ label: 'Public address in iCal format', input: code('calendar.google.com/calendar/ical/calendar%40app.aposdsu.org/public/basic.ics', 'iCal address') }) +
      (ctx.size === 'phone' ? '' : '<p class="t-small muted" style="margin-top:12px">In Google Calendar, choose Other calendars, then From URL, and paste the iCal address. In Apple Calendar, choose File, then New Calendar Subscription.</p>') + // phones have the two buttons that do it
      (ctx.size === 'phone' ? '<div class="ev-2" style="margin-top:16px">' + U.btn('Add to Google Calendar', { size: 'lg', full: true, act: 'toast:Opens in Google Calendar.' }) + U.btn('Add to Apple Calendar', { size: 'lg', full: true, act: 'toast:Opens in Apple Calendar.' }) + '</div>' : '') + '</div>';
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
        if (/cl-subpal/.test(cls)) return m; // a subscribed calendar isn't HQ's to share
        return U.btn('', { v: 'icon', icon: 'share', aria: 'Share ' + name + ' calendar', act: 'ev:go:cal-share', size: 'md', cls: 'cal-share' }) + m;
      });
    }
    return r;
  };

  /* ---------- The event form's state in the demo (S.rs['event-form']) ---------- */
  // Fills in what the form hasn't changed yet from its defaults, so lists and rows can change in place.
  function ensure(rs) {
    var def = formDefaults(rs.mode === 'edit');
    ['locs', 'credit', 'extra', 'drivers', 'chairCr', 'chairs'].forEach(function (k) { if (!rs[k]) rs[k] = JSON.parse(JSON.stringify(def[k])); });
    ['ds', 'de', 's', 'e', 'allDay', 'rep'].forEach(function (k) { if (rs[k] == null) rs[k] = k === 'rep' && rs.repeat ? REP_OLD[rs.repeat] || rs.repeat : def[k]; });
  }
  // What's typed into the location and amount fields goes into the rows before rows are added or removed (and the typed copies go).
  function syncLocs(rs) { rs.locs.forEach(function (l, i) { if (FT['loc' + i] != null) l.v = FT['loc' + i]; if (FT['locn' + i] != null) l.note = FT['locn' + i]; delete FT['loc' + i]; delete FT['locn' + i]; }); }
  function syncAmts(rs, kind) { (rs[kind] || []).forEach(function (r, i) { var k = 'amt-' + kind + '-' + i; if (FT[k] != null) r.a = FT[k]; delete FT[k]; }); }
  // A choice from a list or calendar. The start date moves the end date with it; the start time keeps the event's length.
  function fset(Sd, rs, key, v) {
    ensure(rs);
    var val = /^-?\d+(\.\d+)?$/.test(String(v)) ? +v : v;
    if (key.indexOf('cr.') === 0) { var q = key.split('.'); syncAmts(rs, q[1]); if (rs[q[1]] && rs[q[1]][+q[2]]) rs[q[1]][+q[2]].r = val; }
    else if (key.indexOf('cc.') === 0) { var qc = key.split('.'); syncAmts(rs, 'chairCr'); if (rs.chairCr[+qc[2]]) rs.chairCr[+qc[2]][qc[1]] = val; }
    else if (key === 'ds') { rs.de = Math.max(val, rs.de + (val - rs.ds)); rs.ds = val; }
    else if (key === 's') { var len = rs.e - rs.s + (rs.de - rs.ds) * 24; rs.s = val; rs.e = val + len; rs.de = rs.ds; while (rs.e >= 24) { rs.e -= 24; rs.de++; } }
    else if (key === 'e') { rs.e = val; rs.de = rs.ds; while (rs.e >= 24) { rs.e -= 24; rs.de++; } }
    else if (key === 'rep') { if (val === 'custom') { rs.open = null; Sd.overlay = 'ev-custom'; return; } rs.rep = val; if (Sd.overlay === 'ev-custom') Sd.overlay = null; }
    else if (key === 'closes') { rs.closes = val; if (Sd.overlay === 'ev-closes') Sd.overlay = null; }
    else if (key === 'dend2') rs.dend = val;
    else if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') rs[key] = val;
    rs.open = null; rs.terr = null; rs.mon = 0;
  }

  /* ================= Demo actions (ev:<command>) ================= */
  // api: { route, id, go, toast, render, act, overlay(v) }
  function act(Sd, v, api) {
    var p = v.split(':'), k = p[0], a = p[1], b = p.slice(2).join(':');
    var routeSt = function () { var r = Sd.route === 'event' ? 'ev-' + (Sd.params.id || 'e1') : Sd.route; if (r === '__proto__' || r === 'constructor' || r === 'prototype') return {}; if (!Object.prototype.hasOwnProperty.call(Sd.rs, r)) Sd.rs[r] = {}; return Sd.rs[r]; };
    switch (k) {
      case 'ov': Sd.overlay = Sd.overlay === 'ev-' + a && (a === 'more' || a === 'guestmenu' || a === 'membermenu' || a === 'drivermenu') ? null : 'ev-' + a; break;
      case 'set': if (a === '__proto__' || a === 'constructor' || a === 'prototype') break; routeSt()[a] = b; break;
      case 'toast': Sd.overlay = null; api.toast(p.slice(1).join(':')); break;
      case 'saved': Sd.overlay = null; api.toast(p.slice(1).join(':')); break;
      case 'go': api.go(a === 'carpools' ? 'carpools' : a); return true;
      case 'edit': Sd.rs['event-form'] = { mode: 'edit' }; FT = {}; api.go('event-form'); return true;
      // Editing a suggested event: the person who suggested it ('waiting' or 'declined') or an approver ('approver').
      case 'sugedit': Sd.rs['event-form'] = a === 'approver' ? { mode: 'edit' } : { mode: 'edit', suggest: a }; FT = {}; api.go('event-form'); return true;
      // The event form (S.eventForm): New event opens it empty; its controls open, choose and close here.
      case 'new': Sd.rs['event-form'] = {}; FT = {}; api.go('event-form'); return true;
      case 'fopen': { var ro = routeSt(); ro.open = ro.open === a ? null : a; ro.mon = 0; break; }
      case 'fopenin': { var ri = routeSt(); if (ri.open === a) return true; ri.open = a; ri.mon = 0; break; }
      case 'fclose': routeSt().open = null; break;
      case 'fmon': routeSt().mon = (+routeSt().mon || 0) + (+a); break;
      case 'fv': fset(Sd, routeSt(), a, b); break;
      case 'ftime': { var rt = routeSt(), tv = parseTime(b); ensure(rt); if (tv == null) { if (String(b).trim()) rt.terr = a; else if (a !== 's' && a !== 'e') { rt[a] = null; rt.terr = null; } rt.open = null; } else fset(Sd, rt, a, tv); break; }
      case 'fallday': { var ra = routeSt(); ensure(ra); ra.allDay = !ra.allDay; ra.open = null; break; }
      case 'flocv': { var rl = routeSt(); ensure(rl); if (rl.locs[+a]) rl.locs[+a].v = b; break; }
      case 'floc': { var rg = routeSt(), sg = SUG[+b]; ensure(rg); if (rg.locs[+a] && sg) { rg.locs[+a].v = sg[0] + ', ' + sg[1]; FT['loc' + a] = rg.locs[+a].v; } break; }
      case 'flocadd': { var rn = routeSt(); ensure(rn); syncLocs(rn); rn.locs.push({ v: '', note: '' }); break; }
      case 'flocrm': { var rr = routeSt(); ensure(rr); syncLocs(rr); rr.locs.splice(+a, 1); break; }
      // A new chair credit row starts on the chair of the row above, so a second requirement for one chair is one more row.
      case 'fcradd': { var rc = routeSt(); ensure(rc); syncAmts(rc, a); var up = rc[a][rc[a].length - 1]; rc[a].push(a === 'chairCr' ? { c: up ? up.c : rc.chairs[0], r: null, a: '' } : { r: null, a: '' }); break; }
      // Taking a chair off the event takes their chair credit rows with them; the form says so until it's saved or left.
      case 'fchairrm': { var rh = routeSt(); ensure(rh); syncAmts(rh, 'chairCr'); rh.chairs = rh.chairs.filter(function (c) { return c !== a; }); rh.chairCr = rh.chairCr.filter(function (r) { return r.c !== a; }); rh.chairGone = a; break; }
      case 'fcrrm': { var rx = routeSt(); ensure(rx); syncAmts(rx, a); rx[a].splice(+b, 1); break; }
      case 'fpick': { var rp = routeSt(), pq = b.split(':'); ensure(rp); rp.ds = rp.de = +a; rp.s = 7 + pq[0] / 2; rp.e = 7 + pq[1] / 2; rp.allDay = false; rp.terr = null; rp.open = null; break; }
      case 'pview': routeSt().photo = a; routeSt().pmenu = ''; Sd.overlay = 'ev-photo'; break;
      case 'fupload': { var ru = routeSt(); if (ru.uploading === true) return true; ru.uploading = true; api.render(); setTimeout(function () { ru.uploading = false; ru.up = (+ru.up || 0) + 1; api.render(); }, 1200); return true; }
      case 'frm': {
        var rm = routeSt(), was = rm.gone; rm.gone = (rm.gone ? rm.gone + '|' : '') + a; rm.pmenu = ''; Sd.overlay = null;
        if (b === 'link') api.toast('Link removed.', 'ok', { fn: function () { rm.gone = was; } }); // Undo puts it back
        else if (b !== 'quiet') api.toast('Removed.');
        break;
      }
      case 'fweek': routeSt().hw = a === '0' ? 0 : (+routeSt().hw || 0) + (+a); break;
      case 'fsave': {
        var rf = routeSt(), fe = rf.mode === 'edit'; ensure(rf);
        var ff = formState(rf), tt = String(typed('title', ff.title)).trim();
        if (!tt || rf.terr || ff.de < ff.ds || (ff.de === ff.ds && !ff.allDay && ff.e <= ff.s)) { rf.errors = true; break; }
        rf.errors = false;
        if (fe && ff.rep !== 'none') { Sd.overlay = 'ev-series'; break; }
        if (fe && ff.signup === 'some') { Sd.overlay = 'ev-audience'; break; }
        Sd.rs['ev-org'] = fe ? {} : { files: 'none', guests: false, fresh: { title: tt, date: dayLbl(ff.ds), time: ff.allDay ? 'All day' : tLbl(ff.s) + '–' + tLbl(ff.e), lock: dayLbl(ff.dsl != null ? ff.dsl : ff.dslD) + ' at ' + tLbl(ff.tsl != null ? ff.tsl : ff.tslD), cal: ff.cal } };
        if (rf.suggest && !fe) { Sd.rs['ev-suggested'] = { fresh: Sd.rs['ev-org'].fresh }; Sd.rs['event-form'] = {}; FT = {}; api.go('ev-suggested'); api.toast('Submitted for approval.'); api.render(); return true; }
        Sd.rs['event-form'] = {}; FT = {}; api.go('ev-org'); api.toast(fe ? 'Saved.' : 'Event created.'); api.render(); return true;
      }
      case 'fsaved': Sd.overlay = null; Sd.rs['ev-org'] = a === '0' ? { repeat: true, changed: true } : a === 'a' ? {} : { repeat: true }; Sd.rs['event-form'] = {}; FT = {}; api.go('ev-org'); api.toast('Saved.'); api.render(); return true;
      case 'fleave': Sd.overlay = null; Sd.rs['event-form'] = {}; FT = {}; api.go(a === 'edit' ? 'ev-org' : 'events'); return true;
      case 'fcancelled': Sd.overlay = null; Sd.rs['ev-org'] = { cancelled: true }; Sd.rs['event-form'] = {}; FT = {}; api.go('ev-org'); api.toast('Cancelled. Everyone signed up is being told.'); api.render(); return true;
      case 'notesave': routeSt().note = 'I’ll be 15 minutes late.'; Sd.overlay = null; api.toast('Saved.'); break;
      case 'notesignup': routeSt().note = 'I’ll be 15 minutes late.'; Sd.overlay = null; api.act('signup'); return true;
      case 'attendmode': routeSt().attendMode = a === '1' ? 'times' : 'summary'; break;
      case 'attendsent': routeSt().my = 'sent'; Sd.overlay = null; api.toast('Attendance sent.'); break;
      case 'cancelled': routeSt().cancelled = true; Sd.overlay = null; api.toast('Cancelled. Everyone signed up is being told.'); break;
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
  S['ev-approve'] = function (ctx, st) { return evPage(ctx, mix({ id: 'e1', suggested: 'waiting', approver: true }, st)); };
  S['ev-suggested'] = function (ctx, st) { return evPage(ctx, mix({ id: 'e1', suggested: 'waiting' }, st)); };
  var NT_MAIL = {
    reminder: ['Tomorrow: Beach cleanup at Mission Bay, 2:00 PM', '<b>Beach cleanup at Mission Bay</b> is tomorrow at 2:00 PM, at De Anza Cove.', 'An event you signed up for is coming up', 'Goes out Wed, Mar 17 at 6:00 PM, the evening before.', 'event:e1'],
    soon: ['In 2 hours: Library book sale setup, 3:00 PM', '<b>Library book sale setup</b> starts at 3:00 PM, in 2 hours, at Love Library.', 'An event you signed up for is coming up', 'Goes out Tue, Mar 16 at 1:00 PM, 2 hours before.', 'event:e7'],
    approve: ['Approve the close: Blood drive volunteers', '<b>Priya Raman</b> closed <b>Blood drive volunteers</b>. It’s waiting for your approval.', 'A closed event is waiting for your approval', 'Sent when Priya Raman closed it, while closing needs a second approval.', 'close:p1'],
    movedin: ['You’re in: Leadership workshop, Wed, Mar 24', 'A spot opened at <b>Leadership workshop</b> on Wed, Mar 24, so you’re signed up.', 'Your sign-up is confirmed, or a spot opens for you', 'Sent when a spot opened and the member was next on the waiting list.', 'event:e5'],
    added: ['You’re signed up for Chapter meeting, Sun, Mar 21', '<b>Diego Flores</b> signed you up for <b>Chapter meeting</b> on Sun, Mar 21.', 'Your sign-up is confirmed, or a spot opens for you', 'Sent when someone who can edit the event added them with Add people.', 'event:e4'] };
  S['nt-email'] = function (ctx, st) {
    st = st || {};
    var m = NT_MAIL[st.kind] || NT_MAIL.reminder, kv = function (k, v) { return '<div class="cm-kv"><div class="k t-small muted">' + k + '</div><div>' + v + '</div></div>'; };
    var body = '<p>' + m[1] + '</p><p><a href="#" data-go="' + m[4] + '">Open in APO HQ</a></p>' +
      '<div class="cm-mail-f">You get these emails for “' + esc(m[2]) + '”. Change that in <a href="#" data-go="set-notifications">Notification settings</a>.</div>';
    var mail = '<section class="box cm-mail">' + kv('From', 'APO HQ &lt;notifications@app.aposdsu.org&gt;') + kv('To', 'Alex Kim &lt;alex.kim@example.edu&gt;') + kv('Subject', esc(m[0])) + '<div class="cm-mail-b">' + body + '</div></section>';
    return { bare: true, body: '<div class="mb-mailpage"><p class="t-small muted">' + esc(m[3]) + '</p>' + mail + '</div>' };
  };
  S['ev-org'] = S.evOrg; S['ev-member'] = S.evMember; S['cal-share'] = S.calShare; S['ev-carrows'] = S.evCarRows; S['ev-volunteer'] = S.evVolunteer;

  window.EVENTS = { act: act, evPage: evPage, placeFact: placeFact, closedLine: closedLine, resetForm: function () { FT = {}; } };
})();
