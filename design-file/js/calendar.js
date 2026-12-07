/* Events and the calendar (DESIGN.md › Screens designed so far › Events and the calendar; Components › Calendar entry,
   Calendar month grid, Calendar time grid, Calendar list). One Events page (Kingsley, 2026-12-06: "I don't see a difference
   between Events and Calendar"): List, Day, 3 days (phones) or Week (tablet and desktop), and Month, showing or hiding
   calendars, the event popover, and Google Calendar settings. The old calendar route opens this page in a calendar view.
   Placeholder data is March 2027 (data.js calEvents and googleEvents); today is Mon, Mar 15. */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var TODAY = 15, NOW = 10.5;
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var big = function (ctx) { return ctx.size !== 'phone'; };
  var mix = function () { var o = {}; for (var i = 0; i < arguments.length; i++) for (var k in arguments[i] || {}) o[k] = arguments[i][k]; return o; };

  /* ---------- Dates. Day numbers count from Mar 1, 2027 (a Monday): 0 is Feb 28, 32 is Apr 1. ---------- */
  var DAY = 864e5, BASE = Date.UTC(2027, 2, 1);
  function dt(d) { return new Date(BASE + (d - 1) * DAY); }
  function num(y, m, day) { return Math.round((Date.UTC(y, m, day) - BASE) / DAY) + 1; }
  function wd(d) { return dt(d).getUTCDay(); }
  function dom(d) { return dt(d).getUTCDate(); }
  function md(d) { var x = dt(d); return MON[x.getUTCMonth()] + ' ' + x.getUTCDate(); }
  function dayName(d) { var x = dt(d); return WD[x.getUTCDay()] + ', ' + md(d) + (x.getUTCFullYear() !== 2027 ? ', ' + x.getUTCFullYear() : ''); }
  function monthStart(d) { var x = dt(d); return num(x.getUTCFullYear(), x.getUTCMonth(), 1); }
  function monthLen(d) { var x = dt(d); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); }
  function span(a, b) { return md(a) + ' – ' + (dt(a).getUTCMonth() === dt(b).getUTCMonth() ? dom(b) : md(b)); }
  // The days a view shows, from its anchor day, and the period line's words ("March 2027", "Mar 14 – 20", "Thu, Mar 18").
  function period(view, date) {
    if (view === 'month' || view === 'list') { var a = monthStart(date), x = dt(a); return { from: a, to: a + monthLen(date) - 1, title: MONTH[x.getUTCMonth()] + ' ' + x.getUTCFullYear(), name: MONTH[x.getUTCMonth()] }; }
    if (view === 'week') { var w = date - wd(date); return { from: w, to: w + 6, title: span(w, w + 6) }; }
    if (view === '3day') return { from: date, to: date + 2, title: span(date, date + 2) };
    return { from: date, to: date, title: dayName(date) };
  }
  // Previous and Next move by the view's own period: a month, a week, 3 days or a day.
  function step(view, date, dir) {
    if (view === 'month' || view === 'list') { var x = dt(monthStart(date)); return num(x.getUTCFullYear(), x.getUTCMonth() + dir, 1); }
    return date + dir * ({ week: 7, '3day': 3, day: 1 }[view] || 0);
  }
  function fmt(h, long) {
    var hr = Math.floor(h), mn = Math.round((h - hr) * 60); if (mn === 60) { hr++; mn = 0; }
    return (hr % 12 || 12) + (mn || long ? ':' + String(mn).padStart(2, '0') : '') + ' ' + (hr >= 12 && hr < 24 ? 'PM' : 'AM');
  }
  function range(e) { return e.allDay ? 'All day' : fmt(e.s, true) + '–' + fmt(e.e, true); }

  /* ---------- Views: phones have 3 days where tablets and desktops have Week ---------- */
  var VIEWS = { phone: [['List', 'list'], ['Day', 'day'], ['3 days', '3day'], ['Month', 'month']], big: [['List', 'list'], ['Day', 'day'], ['Week', 'week'], ['Month', 'month']] };
  function views(ctx) { return VIEWS[big(ctx) ? 'big' : 'phone']; }
  // First open: List on phones, Month on tablets and desktops. Week chosen on a computer opens as 3 days on a phone.
  function normView(ctx, v) {
    if (!v) return big(ctx) ? 'month' : 'list';
    if (v === 'week' && !big(ctx)) return '3day';
    if (v === '3day' && big(ctx)) return 'week';
    return v;
  }
  function canCreate(ctx) { return ctx.role !== 'member'; }

  /* ---------- Entries ---------- */
  // Spots for chapter events data.js lists only on the calendar.
  var EXTRA = { 'Exec board meeting': { signed: 9, cap: 12 }, 'Potential New Member study hall': { signed: 6, cap: 20 }, 'Bowling social': { signed: 0, cap: 24 } };
  function key(e) { return e.d + ':' + e.t.replace(/[^a-z]/gi, ''); }
  function evOf(e) { var all = D.events.concat(D.past); for (var i = 0; i < all.length; i++) if (all[i].title === e.t) return all[i]; return EXTRA[e.t] || {}; }
  // A Google copy of a chapter event is never shown: the chapter event is marked as in Google Calendar instead (_inG).
  function inGoogle(e, st) {
    if (st.gShow === false) return false;
    if (e.k === 's' && !e.held && st.gAuto !== false && !st.m1) return true;
    return D.googleEvents.some(function (g) { return g.copyOf === e.id && g.days.indexOf(e.d) >= 0; });
  }
  function byTime(a, b) { return (a.allDay ? -1 : a.s) - (b.allDay ? -1 : b.s); }
  // Everything on day d, filtered by the calendars shown. Copies, so the demo's sign-ups (st.over) never change data.js.
  // Google events and clash marks only while Google Calendar is connected and loaded (st.gShow).
  function entries(d, st) {
    st = st || {};
    var hid = st.hidden || [], over = st.over || {}, out = [];
    if (st.emptyPeriod) return out;
    D.calEvents.forEach(function (e0) {
      if (e0.d !== d || hid.indexOf(e0.cal) >= 0) return;
      var e = mix(e0, over[key(e0)]);
      if (st.gShow === false) e.clash = false;
      e._inG = inGoogle(e, st);
      if (st.show === 'signed' && !mine(e)) return;
      if (st.show === 'fits' && !fits(e, st)) return;
      out.push(e);
    });
    if (st.gShow !== false) D.googleEvents.forEach(function (g) {
      if (g.days.indexOf(d) < 0 || hid.indexOf(g.cal) >= 0 || g.copyOf) return;
      out.push({ d: d, s: g.s || 0, e: g.e || 24, allDay: g.allDay, k: 'g', t: g.t, cal: g.cal });
    });
    return out.sort(byTime);
  }
  // Show (DESIGN.md › Events and the calendar › Show): Signed up is sign-ups, held spots and waiting-list places;
  // Fits your free time is open events from today on that the member can sign up for and that don't clash.
  function mine(e) { return e.k === 's' || e.waiting || e.held; }
  function fits(e, st) { return st.gc !== false && e.d >= TODAY && !mine(e) && !e.full && !e.cancelled && !e.clash; }
  function kindLabel(e) {
    if (e.k === 'g') return 'Your Google Calendar: ';
    return (e.cancelled ? 'Cancelled: ' : '') + (e.held ? 'Spot held for you: ' : e.k === 's' ? 'Signed up: ' : '') + (e.clash ? 'Clashes with your calendar: ' : '') + (e._inG ? 'In your Google Calendar: ' : '');
  }
  function colorCls(e) { return e.k === 'g' ? ' g' : ' cc c-' + U.colorOf(e.cal) + (e.k === 's' ? ' s' : ''); }

  /* ---------- Month line (month grid, all-day row, day popover) ---------- */
  // Only Month's clash icon; signed up is the line's muted fill and 600 weight (DESIGN.md › Calendar entry).
  function line(e, inert) {
    var tm = e.allDay ? '' : '<span class="tm">' + fmt(e.s) + '</span>';
    var lab = esc(kindLabel(e) + e.t + (e.allDay ? ', all day' : ', ' + fmt(e.s, true)));
    var cls = 'cal-line' + colorCls(e) + (e.cancelled ? ' x' : '');
    if (e.k === 'g') return '<span class="' + cls + '"><span class="sr-only">Your Google Calendar: </span>' + (inert ? '' : tm) + '<span class="nm">' + esc(e.t) + '</span></span>';
    // Tablets (DESIGN.md › Calendar month grid › Tablets): the 20px lines are too small to tap, so the whole day cell opens the day popover.
    if (inert) return '<span class="' + cls + '" aria-hidden="true">' + (e.clash ? I('calendar-x', 16, 'clash') : '') + U.calDot(e.cal) + '<span class="nm">' + esc(e.t) + '</span></span>';
    return '<a class="' + cls + '" href="#" role="button" data-act="calpop:' + key(e) + '" aria-label="' + lab + '">' + (e.clash ? I('calendar-x', 16, 'clash') : '') + U.calDot(e.cal) + tm + '<span class="nm">' + esc(e.t) + '</span></a>';
  }

  /* ---------- Month ---------- */
  function month(ctx, st) {
    var first = monthStart(st.date), len = monthLen(st.date), lead = wd(first), weeks = Math.ceil((lead + len) / 7), start = first - lead;
    var sel = st.sel >= first && st.sel < first + len ? st.sel : TODAY >= first && TODAY < first + len ? TODAY : first;
    var rank = { s: 0, c: 1, g: 2 };
    var h = '<div class="box cal-month"><div class="cal-wd">' + WD.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div>';
    for (var w = 0; w < weeks; w++) {
      h += '<div class="cal-week">';
      for (var i = 0; i < 7; i++) {
        var d = start + w * 7 + i, out = d < first || d >= first + len, es = st.loading ? [] : entries(d, st);
        var n = '<span class="cal-num' + (d === TODAY ? ' today' : '') + (!big(ctx) && d === sel ? ' sel' : '') + '">' + dom(d) + '</span>';
        if (big(ctx)) {
          var shown = es.slice().sort(function (a, b) { return rank[a.k] - rank[b.k] || byTime(a, b); });
          var tab = ctx.size === 'tablet';
          var more = shown.length > 3 ? (tab ? '<span class="cal-more" aria-hidden="true">' : '<a href="#" class="cal-more" data-act="calday:' + d + '">') + (shown.length - 3) + ' more' + (tab ? '</span>' : '</a>') : '';
          var cellA = tab && !st.loading ? ' role="button" tabindex="0" data-act="calday:' + d + '" aria-label="' + esc(dayName(d) + ', ' + es.length + (es.length === 1 ? ' event' : ' events')) + '"' : '';
          h += '<div class="cal-day' + (out ? ' out' : '') + (cellA ? ' tap' : '') + '"' + cellA + '>' + n + (st.loading ? '<span class="skel" style="width:70%;margin:4px"></span>' : shown.slice(0, 3).map(function (e) { return line(e, tab); }).join('') + more) + '</div>';
        } else {
          var dots = es.slice().sort(function (a, b) { return rank[a.k] - rank[b.k]; }).slice(0, 3).map(function (e) { return '<i class="' + (e.k === 'g' ? 'g' : 'cc c-' + U.colorOf(e.cal)) + '"></i>'; }).join('');
          h += '<div class="cal-day' + (out ? ' out' : '') + '" role="button" tabindex="0" data-act="calsel:' + d + '" aria-label="' + esc(dayName(d) + ', ' + es.length + (es.length === 1 ? ' event' : ' events')) + '">' + n + '<span class="cal-dots" aria-hidden="true">' + dots + '</span></div>';
        }
      }
      h += '</div>';
    }
    h += '</div>';
    if (!big(ctx)) h += '<div class="cal-daybox">' + dayBox(sel, st, { emptyText: 'Nothing on this day.' }) + '</div>';
    return h;
  }

  /* ---------- Day, 3 days and Week (the time grid) ---------- */
  // Overlaps, as Google Calendar does them (DESIGN.md › Calendar time grid): an event starting 45 minutes or more after one it
  // overlaps is indented one step and drawn on top, reaching the right edge; events starting within 45 minutes share the width.
  function lanes(es, hr) {
    var timed = es.filter(function (e) { return !e.allDay; }).sort(function (a, b) { return a.s - b.s || (b.e - b.s) - (a.e - a.s); }), placed = [];
    timed.forEach(function (e) {
      var over = placed.filter(function (o) { return o.s < e.e && o.e > e.s; });
      var near = over.filter(function (o) { return e.s - o.s < 0.75 && o._grp.length < 3; });
      if (near.length) { e._grp = near[0]._grp; e._grp.push(e); e._indent = near[0]._indent; }
      else { e._grp = [e]; e._indent = over.length ? 1 + over.reduce(function (m, o) { return Math.max(m, o._indent); }, 0) : 0; }
      placed.push(e);
    });
    timed.forEach(function (e) {
      e._slot = e._grp.indexOf(e); e._n = e._grp.length;
      // Where a later, indented event starts covering this one: its text has to fit above that.
      var cov = timed.filter(function (o) { return o._indent > e._indent && o.s > e.s && o.s < e.e; }).reduce(function (m, o) { return Math.min(m, o.s); }, e.e);
      e._room = (cov - e.s) * hr;
    });
    return timed;
  }
  // Nothing but words: the title, then the start time (Day: the full time, the place, and the marks in words).
  function block(e, o) {
    var top = e.s * o.hr, ht = Math.max(20, (e.e - e.s) * o.hr - 2), ind = e._indent * o.step;
    var pos = 'top:' + top + 'px;height:' + ht + 'px;left:calc(' + ind + 'px + (100% - ' + ind + 'px) * ' + e._slot + ' / ' + e._n + ' + 2px);width:calc((100% - ' + ind + 'px) / ' + e._n + ' - 4px);z-index:' + (1 + e._indent);
    var room = Math.min(ht, e._room || ht), short = room < 40, lines = Math.max(1, Math.floor((room - 6) / o.lh));
    var second = o.day ? range(e) + (e.k === 'g' ? '' : (e.place ? ' · ' + e.place : '') + (e.held ? '' : e.k === 's' ? ' · Signed up' : '') + (e._inG ? ' · In Google Calendar' : '')) : fmt(e.s);
    var inner = o.phone && !o.day && room < 64 ? '<span class="tt" style="-webkit-line-clamp:' + Math.max(1, Math.floor((room - 4) / o.lh)) + '">' + esc(e.t) + '</span>'
      : short ? '<span class="t1">' + esc(e.t) + '<span class="tm-in">, ' + fmt(e.s) + '</span></span>'
      : '<span class="tt" style="-webkit-line-clamp:' + Math.max(1, lines - 1) + '">' + esc(e.t) + '</span><span class="tm">' + esc(second) + '</span>';
    var a = e.k === 'g' ? '' : ' role="button" tabindex="0" data-act="calpop:' + key(e) + '"';
    return '<div class="cal-blk' + colorCls(e) + (e.cancelled ? ' x' : '') + (e._indent ? ' over' : '') + '"' + a + ' style="' + pos + '" aria-label="' + esc(kindLabel(e) + e.t + ', ' + range(e)) + '">' + inner + '</div>';
  }
  function timegrid(ctx, st, days, view) {
    var phone = !big(ctx), hr = phone ? 56 : 48, two = phone && view === '3day';
    var head = '<div class="cal-tg-head"><div></div>' + days.map(function (d) {
      var n = '<b' + (d === TODAY ? ' class="today"' : '') + '>' + dom(d) + '</b>';
      return '<div' + (two ? ' class="two"' : '') + '>' + (two ? '<span>' + WD[wd(d)] + '</span>' + n : WD[wd(d)] + ' ' + n) + '</div>';
    }).join('') + '</div>';
    var dayEs = days.map(function (d) { return st.loading ? [] : entries(d, st); });
    var all = dayEs.map(function (es) { return es.filter(function (e) { return e.allDay; }); });
    var allRow = all.some(function (a) { return a.length; }) ? '<div class="cal-allday"><div></div>' + all.map(function (a) { return '<div>' + a.map(line).join('') + '</div>'; }).join('') + '</div>' : '';
    var gut = '<div class="cal-gut" aria-hidden="true">' + Array.from({ length: 23 }, function (_, i) { return '<span style="top:' + ((i + 1) * hr) + 'px">' + fmt(i + 1) + '</span>'; }).join('') + '</div>';
    var o = { hr: hr, step: two || ctx.size === 'tablet' ? 12 : 24, day: view === 'day', lh: phone ? 20 : 18, phone: phone }, first = 7;
    var cols = days.map(function (d, i) {
      var es = lanes(dayEs[i], hr);
      es.forEach(function (e) { first = Math.min(first, e.s); });
      return '<div class="cal-col">' + es.map(function (e) { return block(e, o); }).join('') + (d === TODAY ? '<div class="cal-now" style="top:' + (NOW * hr) + 'px" aria-hidden="true"></div>' : '') + '</div>';
    }).join('');
    // The hours open 12px above 7:00 AM, so that label shows in full, or above the first event if it's earlier.
    var top = Math.max(0, Math.floor(first) * hr - 12);
    return '<div class="box cal-tg v-' + view + '" style="--n:' + days.length + ';--hr:' + hr + 'px">' + head + allRow + '<div class="cal-scroll" data-scroll7="' + top + '"><div class="cal-tg-body">' + gut + cols + '</div></div></div>';
  }

  /* ---------- List ---------- */
  function credits(e) { return ((e.k === 'g' ? null : evOf(e).credit) || []).map(function (c) { return U.reqLbl(c); }).join(''); }
  // Cancelled and Clash come first; In Google Calendar after Signed up; then the credit (DESIGN.md › Calendar entry).
  function labelsFor(e, o) {
    if (e.k === 'g') return '';
    o = o || {};
    var mine = o.past ? (e.k === 's' ? (e.d === 7 ? U.lbl('', 'Didn’t attend') : U.lbl('done', 'Attended')) : '')
      : (e.k === 's' ? U.lbl('accent', 'Signed up') : '') + (e.waiting ? U.lbl('attention', 'Waiting list') : '') + (e._inG ? U.lbl('', 'In Google Calendar') : '') + (e.full ? U.lbl('', 'Full') : '');
    return (e.cancelled ? U.lbl('danger', 'Cancelled') : '') + (e.clash ? U.lbl('attention', 'Clash') : '') + mine + credits(e);
  }
  // Phones have no time column (DESIGN.md › Calendar list › Rows): the time leads the second line, so titles keep about 290px.
  var PHONE = false;
  function lrow(e, o) {
    var labs = labelsFor(e, o), when = e.allDay ? 'All day' : fmt(e.s, true);
    var meta = (PHONE ? when + ' · ' : '') + (e.k === 'g' ? 'Your Google Calendar · ' + esc(e.cal) : (e.place ? esc(e.place) + ' · ' : '') + esc(e.cal) + ' calendar');
    var inner = (PHONE ? '' : '<span class="when">' + when + '</span>') + (e.k === 'g' ? '<i class="cdot ring" aria-hidden="true"></i>' : U.calDot(e.cal)) +
      '<div class="row-main"><div class="row-title">' + esc(e.t) + '</div><div class="row-meta">' + meta + '</div>' + (labs ? '<div class="labels row-labels">' + labs + '</div>' : '') + '</div>';
    if (e.k === 'g') return '<div class="cal-lrow g">' + inner + '</div>';
    return '<a class="cal-lrow" href="#" data-go="event:' + e.id + '">' + inner + I('chevron-right', 16, 'chev') + '</a>';
  }
  function dayBox(d, st) {
    var es = entries(d, st), o = { past: d < TODAY };
    var head = '<h2 class="t-section">' + (d === TODAY ? 'Today · ' : '') + dayName(d) + '</h2>' + (st.loading ? '' : U.counter(es.length));
    return U.box({ head: head, body: st.loading ? U.skelRows(3) : es.length ? es.map(function (e) { return lrow(e, o); }).join('') : U.emptyRow('Nothing on this day.') });
  }
  var LAST = 34; // data.js has chapter events up to Apr 3
  // The chips' counters: upcoming sign-ups, and upcoming events that fit. Neither depends on the period or the calendars shown.
  function counts(st) {
    var c = { signed: 0, fits: 0 }, all = mix(st, { show: 'all', hidden: [] });
    for (var d = TODAY; d <= LAST; d++) entries(d, all).forEach(function (e) { if (e.k === 'g') return; if (mine(e)) c.signed++; else if (fits(e, all)) c.fits++; });
    return c;
  }
  function upcoming(st, test, n) {
    var out = [], all = mix(st, { show: 'all' });
    for (var d = TODAY; d <= LAST && out.length < n; d++) entries(d, all).forEach(function (e) { if (e.k !== 'g' && test(e, all) && out.length < n) out.push(e); });
    return out;
  }
  var WHY = 'You’re behind on Service, so Service events come first.';
  // What a Show's empty line says for the period ("in March", "this week", "on Thu, Mar 18").
  function inPeriod(st, per) {
    if (st.view === 'month' || st.view === 'list') return 'in ' + per.name;
    if (st.view === 'day') return 'on ' + per.title;
    return st.view === 'week' && TODAY >= per.from && TODAY <= per.to ? 'this week' : 'in ' + per.title;
  }
  function showEmpty(st, per) {
    if (st.show === 'fits' && st.gc === false) return null;
    return st.show === 'signed' ? 'You’re not signed up for anything ' + inPeriod(st, per) + '.' : st.show === 'fits' ? 'Nothing fits your free time ' + inPeriod(st, per) + '.' : null;
  }
  function connectEmpty(sz) { return U.empty({ icon: 'calendar', title: 'Connect Google Calendar to see events that fit your free time.', btn: U.btn('Connect Google Calendar', { size: sz, go: 'gcal' }) }); }
  // List: the period's days, one box each. This month starts at today, with "Show earlier days" above.
  function list(ctx, st, per) {
    var hidden = (st.hidden || []).length, sz = big(ctx) ? 'md' : 'lg';
    if (st.loading) return '<div class="stack">' + dayBox(16, st) + dayBox(17, st) + '</div>';
    if (st.show === 'fits' && st.gc === false) return U.box({ body: connectEmpty(sz) });
    var from = per.from, trimmed = false, days = [];
    if (TODAY > per.from && TODAY <= per.to && !st.early) { from = TODAY; trimmed = true; }
    for (var d = from; d <= per.to; d++) if (entries(d, st).length) days.push(d);
    var earlier = trimmed ? '<div class="ev-earlier">' + U.btn('Show earlier days', { v: 'invisible', size: sz, act: 'calearly' }) + '</div>' : '';
    var why = st.show === 'fits' && days.length ? '<p class="cal-note ev-why">' + WHY + '</p>' : '';
    if (!days.length) {
      var se = showEmpty(st, per);
      return earlier + U.box({ body: U.empty({ icon: 'calendar', title: se || (hidden ? 'No events in the calendars you’re showing.' : 'No events in ' + per.name + '.'), btn: se ? U.btn('Show all events', { act: 'calshow:all', size: sz }) : hidden ? U.btn('Show all calendars', { act: 'calshowall', size: sz }) : '' }) });
    }
    return why + earlier + '<div class="stack">' + days.map(function (x) { return dayBox(x, st); }).join('') + '</div>';
  }
  // Your lists (desktop): the next sign-ups and what fits, beside every view. Rows lead with the date.
  function sideRow(e) {
    var labs = e.waiting ? U.lbl('attention', 'Waiting list') : e.held ? U.lbl('attention', 'Spot held') : '';
    return '<a class="cal-lrow ev-srow" href="#" data-go="event:' + e.id + '">' + U.calDot(e.cal) + '<div class="row-main"><div class="row-title">' + esc(e.t) + '</div><div class="row-meta">' + dayName(e.d) + ' · ' + (e.allDay ? 'All day' : fmt(e.s, true)) + '</div>' + (labs ? '<div class="labels row-labels">' + labs + '</div>' : '') + '</div></a>';
  }
  function sideBoxes(ctx, st, c) {
    var link = function (show) { return '<div class="ev-side-link">' + (st.show === show ? '<a href="#" data-act="calshow:all">Show all events</a>' : '<a href="#" data-act="calshow:' + show + '">Show on calendar</a>') + '</div>'; };
    var mineRows = upcoming(st, mine, 3);
    var boxes = [U.box({ head: '<h2 class="t-section">Your sign-ups</h2>' + U.counter(c.signed), body: mineRows.length ? mineRows.map(sideRow).join('') + link('signed') : U.emptyRow('You’re not signed up for anything coming up.') })];
    if (st.gc === false) boxes.push(U.box({ title: 'Fits your free time', body: '<div class="row-empty">Connect Google Calendar to see events that fit your free time.<div style="margin-top:8px">' + U.btn('Connect Google Calendar', { size: 'md', go: 'gcal' }) + '</div></div>' }));
    else { var fitRows = upcoming(st, fits, 3); boxes.push(U.box({ head: '<h2 class="t-section">Fits your free time</h2>' + U.counter(c.fits), body: fitRows.length ? '<div class="row t-small muted">' + WHY + '</div>' + fitRows.map(sideRow).join('') + link('fits') : U.emptyRow('No open events fit your free time right now.') })); }
    return boxes;
  }
  // Show: choice chips, one chosen, in every view (DESIGN.md › Components › Choice chips).
  function chips(ctx, st) {
    var c = counts(st);
    var one = function (id, t, n) { var on = st.show === id; return '<button type="button" class="cchip' + (on ? ' on' : '') + '" role="radio" aria-checked="' + on + '" data-act="calshow:' + id + '">' + t + (n != null ? U.counter(n) : '') + '</button>'; };
    return '<div class="cchips" role="radiogroup" aria-label="Show">' + one('all', 'All events') + one('signed', 'Signed up', c.signed) + one('fits', 'Fits your free time', st.gc === false ? null : c.fits) + '</div>';
  }

  /* ---------- Header ---------- */
  function segs(ctx, st) {
    var vs = views(ctx), cur = vs.map(function (v) { return v[1]; }).indexOf(st.view);
    return U.segs(vs.map(function (v) { return [v[0]]; }), cur, { act: 'calview', aria: 'View' });
  }
  // Phone: pinned under the app bar, three lines in every view: Previous, the period, Next, Today and the two icon buttons;
  // the view switch; then the Show chips.
  function headPhone(ctx, st, per) {
    var acts = U.btn('', { v: 'icon', icon: 'sliders-horizontal', aria: 'Calendars', act: 'calcals', size: 'lg' }) +
      (canCreate(ctx) ? U.btn('', { v: 'icon', icon: 'plus', aria: 'New event', go: 'event-form', size: 'lg' }) : '');
    return '<div class="ev-head lines ev-h2l"><h1 class="sr-only">Events</h1><div class="ev-per ev-per1">' + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous', act: 'calprev', size: 'lg' }) +
      '<h2 class="ev-period">' + esc(per.title) + '</h2>' + U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next', act: 'calnext', size: 'lg' }) + '<span class="grow"></span>' +
      '<span class="ev-acts">' + U.btn('Today', { size: 'sm', act: 'caltoday' }) + acts + '</span></div>' + (st.noMonth ? '' : '<div class="ev-seg">' + segs(ctx, st) + '</div>') +
      '<div class="ev-show">' + chips(ctx, st) + '</div></div>';
  }
  // Tablet and desktop: the page header (desktop adds Hide summary), then the toolbar and the Show chips, pinned together.
  function headBig(ctx, st, per) {
    var hide = ctx.size === 'desktop' ? SCR.hideSummaryBtn(ctx, !!st.sumHidden, 'calsum') : '';
    var ph = '<div class="ph c ev-ph"><h1 class="t-page">Events</h1><div class="ph-acts">' + hide + (canCreate(ctx) ? U.btn('New event', { v: 'primary', size: 'lg', go: 'event-form' }) : '') + '</div></div>';
    // Tablets: touch sizes (40px), and "Calendars" as an icon button so the toolbar fits one 648px line.
    var tb = ctx.size === 'tablet';
    var left = U.btn('Today', { size: tb ? 'lg' : 'sm', act: 'caltoday' }) + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous', act: 'calprev', size: tb ? 'lg' : 'md' }) +
      U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next', act: 'calnext', size: tb ? 'lg' : 'md' }) + '<h2 class="t-section ev-period">' + esc(per.title) + '</h2>';
    var right = (st.noMonth ? '' : segs(ctx, st)) + (tb ? U.btn('', { v: 'icon', icon: 'sliders-horizontal', aria: 'Calendars', act: 'calcals', size: 'lg' }) : U.btn('Calendars', { icon: 'sliders-horizontal', act: 'calcals', size: 'md' }));
    return { ph: ph, bar: '<div class="ev-bar lines"><div class="ev-bar-row"><div class="ev-bar-l">' + left + '</div><div class="ev-bar-r">' + right + '</div></div><div class="ev-show">' + chips(ctx, st) + '</div></div>' };
  }

  /* ---------- Overlays ---------- */
  function findEntry(k, st) {
    var p = String(k).split(':'), d = +p[0];
    return entries(d, mix(st, { hidden: [], emptyPeriod: false, show: 'all' })).filter(function (e) { return e.k !== 'g' && e.t.replace(/[^a-z]/gi, '') === p[1]; })[0];
  }
  // The event popover (DESIGN.md › Calendar entry): one fact per line, one status in words, the buttons together at the bottom.
  function popInner(ctx, e, st) {
    var ev = evOf(e), sz = ctx.size === 'desktop' ? 'md' : 'lg', act = '', s;
    if (e.cancelled) s = 'Cancelled.';
    else if (e.d < TODAY) s = 'Sign-ups are locked.';
    else if (e.held) { s = 'A spot is held for you until ' + String(ev.heldUntil || '10:00 AM Thu').replace(/,.*$/, '') + '.'; act = U.btn('Accept spot', { size: sz, act: 'calaccept' }); }
    else if (e.k === 's') { s = 'You’re signed up.'; if (!ev.locked) act = U.btn('Cancel sign-up', { size: sz, act: 'calcancel' }); }
    else if (e.waiting) { s = 'You’re ' + (ev.line || '4th') + ' on the waiting list.'; act = U.btn('Leave waiting list', { size: sz, act: 'calleavewait' }); }
    else if (e.full) { s = 'Full. ' + (ev.waiting || 3) + ' people are waiting.'; act = U.btn('Join waiting list', { size: sz, act: 'caljoinwait' }); }
    else if (ev.locked) s = 'Sign-ups are locked.';
    else { s = (ev.signed || 0) + ' of ' + (ev.cap || 20) + ' spots taken.'; act = U.btn('Sign up', { size: sz, act: 'calsignup' }); }
    var clash = e.clash ? D.googleEvents.filter(function (g) { return !g.copyOf && g.days.indexOf(e.d) >= 0 && g.s < e.e && g.e > e.s; })[0] : null;
    var status = esc(s) + (clash ? ' <span class="warn">Clashes with ' + esc(clash.t) + '.</span>' : '') + (e._inG ? ' <span class="muted">In your Google Calendar.</span>' : '');
    var cr = e.cancelled ? '' : credits(e);
    return '<div class="pop-top">' + U.calDot(e.cal, true) + '<h2 class="t-section"><a href="#" data-go="event:' + e.id + '">' + esc(e.t) + '</a></h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'calpopclose', size: 'md' }) + '</div>' +
      '<div class="pop-facts"><div>' + dayName(e.d) + ', ' + range(e) + '</div>' + (e.place ? '<div>' + esc(e.place) + '</div>' : '') + '<div>' + esc(e.cal) + ' calendar</div></div>' +
      '<p class="pop-status">' + status + '</p>' + (cr ? '<div class="labels pop-credit">' + cr + '</div>' : '') +
      '<div class="pop-btns">' + U.btn('Open event', { size: sz, go: 'event:' + e.id }) + act + '</div>';
  }
  function popover(ctx, st) {
    var e = findEntry(st.pop, st); if (!e) return '';
    return '<div class="popover menu cal-pop open-in" style="top:160px;left:200px" data-anchor="calpop:' + key(e) + '" role="dialog" aria-label="' + esc(e.t) + '">' + popInner(ctx, e, st) + '</div>';
  }
  function dayPopover(ctx, st) {
    var d = +st.dayPop, es = entries(d, st);
    return '<div class="popover menu cal-pop day open-in" style="top:400px;left:400px" data-anchor="calday:' + d + '" role="dialog" aria-label="' + esc(dayName(d)) + '"><h2 class="t-section">' + dayName(d) + '</h2><div class="pop-lines' + (ctx.size === 'tablet' ? ' touch' : '') + '">' + es.map(function (e) { return line(e); }).join('') + '</div></div>';
  }
  // Every status of the popover side by side, for the design file's canvas (not a screen).
  var POP_STATES = [['Spots open, with a clash', '18:BeachcleanupatMissionBay'], ['Signed up, in your Google Calendar', '21:Chaptermeeting'], ['A spot held for you', '19:Trivianight'], ['Full', '20:Foodbanksortingshift'],
    ['On the waiting list', '24:Leadershipworkshop'], ['Signed up, sign-ups locked: no action', '16:Librarybooksalesetup'], ['Saved to Google Calendar by the member', '17:PotentialNewMemberstudyhall'], ['Cancelled', '25:Bowlingsocial']];
  function popSheet(ctx) {
    return '<div class="cal-popsheet">' + POP_STATES.map(function (p) { var e = findEntry(p[1], {}); return '<figure><figcaption class="t-small muted">' + esc(p[0]) + '</figcaption><div class="menu cal-pop" role="dialog" aria-label="' + esc(e.t) + '">' + popInner(ctx, e, {}) + '</div></figure>'; }).join('') + '</div>';
  }
  // The Calendar color menu: a popover under the palette button on tablet and desktop, a sheet on phones.
  function colorMenu(ctx, st) {
    var c = st.colorCal || 'Socials';
    if (big(ctx)) return calendarsOverlay(ctx, st) + '<div class="popover menu open-in" style="top:360px;right:48px;min-width:0;padding:12px" data-anchor="calcolor:' + esc(c) + '" data-place="below" role="dialog" aria-label="Color for ' + esc(c) + '"><div class="t-label" style="font-weight:600;margin-bottom:8px">' + esc(c) + '</div>' + U.swatches(c, { act: 'calsetcolor:' + c }) + '</div>';
    return SCR.sheet(ctx, { title: 'Color for ' + c, body: '<div style="display:flex;justify-content:center;padding:8px 0 16px">' + U.swatches(c, { act: 'calsetcolor:' + c }) + '</div>' });
  }
  // The requirement form's Color field (DESIGN.md: Requirement and calendar colors). The rest of the form isn't drawn in DESIGN.md.
  S.reqColor = function (ctx, st) {
    var field = '<div class="f-label">Color</div>' + U.swatches('Service', { row8: big(ctx) }) + '<p class="t-small muted" style="margin-top:8px">Its calendar and credit labels use this color.</p>';
    return { nav: 'requirements', back: big(ctx) ? null : 'Requirements', body: '<h1 class="t-page">Service</h1><p class="t-small muted" style="margin:4px 0 16px">Only the Color field is drawn here.</p>' + U.box({ body: '<div style="padding:16px">' + field + '</div>' }) };
  };
  function calendarsList(ctx, st) {
    var hid = st.hidden || [];
    var chap = '<div class="cal-grp"><div class="pick-h">Chapter calendars</div>' + D.calendars.map(function (c) {
      var row = U.check(hid.indexOf(c) < 0, c, null, 'caltoggle:' + c).replace('<span><span>', '<span><span>' + U.calDot(c, true) + ' ');
      // Members get the Share button only (DESIGN.md › Sharing calendars: everyone sees it); color-setters also get the color button, and events.js puts Share before it.
      if (ctx.role === 'member') return row.replace(/<\/label>$/, U.btn('', { v: 'icon', icon: 'share', aria: 'Share ' + c + ' calendar', act: 'ev:go:cal-share', size: 'md', cls: 'cal-share' }) + '</label>');
      return row.replace(/<\/label>$/, U.btn('', { v: 'icon', icon: 'palette', aria: 'Color for ' + c, act: 'calcolor:' + c, size: 'md', cls: 'cal-pal' }) + '</label>');
    }).join('') + '</div>';
    var goog = st.gc === false
      ? '<div class="cal-grp" style="margin-top:8px"><div class="pick-h">Your Google calendars</div><div style="padding:12px 16px"><p class="t-small muted" style="margin-bottom:8px">See your own events next to the chapter’s.</p>' + U.btn('Connect Google Calendar', { go: 'gcal' }) + '</div></div>'
      : '<div class="cal-grp" style="margin-top:8px"><div class="pick-h">Your Google calendars</div>' + D.googleCals.map(function (c) { return U.check(hid.indexOf(c) < 0, c, null, 'caltoggle:' + c); }).join('') +
        '<p class="t-small muted" style="padding:4px 16px 0">Hidden calendars don’t count toward your free time.</p><div style="padding:8px 16px 0"><a href="#" data-go="gcal">Google Calendar settings</a></div></div>';
    return chap + goog;
  }
  function calendarsOverlay(ctx, st) {
    if (big(ctx)) return '<div class="popover menu open-in ev-calpop" style="top:136px;right:' + (ctx.size === 'desktop' ? 32 : 24) + 'px" data-anchor="calcals" data-place="below" role="dialog" aria-label="Calendars">' + calendarsList(ctx, st) + '</div>';
    return SCR.sheet(ctx, { title: 'Calendars', body: calendarsList(ctx, st), foot: U.btn('Done', { v: 'primary', size: 'lg', act: 'close-overlay' }) + U.btn('Show all', { v: 'invisible', size: 'lg', act: 'calshowall' }), stack: true, cls: 'tall' });
  }

  /* ---------- The page ---------- */
  // st: view list|day|3day|week|month, show all|signed|fits, early (List shows this month's days before today), sumHidden, date (the anchor day), sel (the phone month's chosen day),
  // hidden (calendars), over (the demo's sign-ups), pop, dayPop, overlay cals|color, colorCal, gc false (not connected), gAuto,
  // noMonth (month-calendar off: List only), m1, loading, emptyPeriod, later (an empty July), gfail, gend, failed, tz, scrollPage.
  S.events = function (ctx, st) {
    st = mix(st);
    PHONE = !big(ctx);
    if (st.later) st.date = num(2027, 6, 1);
    st.view = st.noMonth ? 'list' : normView(ctx, st.view);
    st.date = st.date == null ? TODAY : +st.date;
    st.sel = st.sel == null ? st.date : +st.sel;
    st.show = st.show || 'all';
    st.gShow = st.gc !== false && !st.gfail && !st.gend;
    var per = period(st.view, st.date), fill = !st.failed && ['day', '3day', 'week', 'month'].indexOf(st.view) >= 0;
    var hb = big(ctx) ? headBig(ctx, st, per) : null, head = hb ? hb.bar : headPhone(ctx, st, per);
    // Lines under the header: hidden calendars, nothing in the period, the timezone, Google's flashes.
    var hiddenN = (st.hidden || []).length, total = D.calendars.length + D.googleCals.length, notes = '';
    if (hiddenN) notes += '<p class="cal-note">Showing ' + (total - hiddenN) + ' of ' + total + ' calendars. <a href="#" data-act="calshowall">Show all</a></p>';
    if (st.view !== 'list' && !st.loading && !st.failed) {
      var empty = true; for (var d = per.from; d <= per.to && empty; d++) if (entries(d, st).some(function (e) { return e.k !== 'g' || st.show === 'all'; })) empty = false;
      var se = showEmpty(st, per);
      if (st.show === 'fits' && st.gc === false) notes += '<p class="cal-note">Connect Google Calendar to see events that fit your free time. <a href="#" data-go="gcal">Connect Google Calendar</a></p>';
      else if (empty && se) notes += '<p class="cal-note">' + se + ' <a href="#" data-act="calshow:all">Show all events</a></p>';
      else if (empty) notes += '<p class="cal-note">' + (hiddenN && !st.emptyPeriod ? 'No events in the calendars you’re showing. <a href="#" data-act="calshowall">Show all calendars</a>'
        : st.view === 'month' ? 'No events in ' + per.name + '.' : st.view === 'day' ? 'No events on ' + per.title + '.' : st.view === 'week' && TODAY >= per.from && TODAY <= per.to ? 'No events this week.' : 'No events in ' + per.title + '.') + '</p>';
    }
    if (st.tz) notes += '<p class="cal-note">Times are Pacific</p>';
    if (st.gfail) notes += '<div class="ev-flash">' + U.flash('attention', 'Couldn’t load your Google Calendar. Chapter events are still here.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) + '</div>';
    else if (st.gend) notes += '<div class="ev-flash">' + U.flash('attention', 'Google Calendar stopped working. Reconnect it to see your own events.', '<a href="#" data-go="gcal">Reconnect</a>') + '</div>';
    var view;
    if (st.failed) view = U.flash('danger', 'Couldn’t load the calendar. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: big(ctx) ? 'md' : 'lg' }) + '</div>' });
    else if (st.view === 'month') view = month(ctx, st);
    else if (st.view === 'list') view = list(ctx, st, per);
    else { var days = []; for (var x = per.from; x <= per.to; x++) days.push(x); view = timegrid(ctx, st, days, st.view); }
    var overlay = st.overlay === 'color' ? colorMenu(ctx, st) : st.overlay === 'cals' ? calendarsOverlay(ctx, st) : st.pop && big(ctx) ? popover(ctx, st) : st.dayPop && big(ctx) ? dayPopover(ctx, st) : '';
    var inner = head + notes + '<div class="cal-view">' + view + '</div>';
    // Desktop: Your lists beside the view, unless hidden (DESIGN.md › Events and the calendar › Your lists, desktop).
    if (ctx.size === 'desktop' && !st.sumHidden && !st.failed) inner = '<div class="ev-cols"><div class="ev-main">' + inner + '</div><aside class="ev-side" aria-label="Your lists">' + (st.loading ? '' : sideBoxes(ctx, st, counts(st)).join('')) + '</aside></div>';
    var body = (hb ? hb.ph : '') + '<div class="ev-page v-' + st.view + (fill ? ' fill' : '') + (hb ? '' : '') + '"' + (st.scrollPage ? ' data-pagescroll="' + st.scrollPage + '"' : '') + '>' + inner + '</div>';
    return { nav: 'events', body: body, overlay: overlay, toast: st.toast };
  };
  // The old Calendar route opens Events in the member's last calendar view (Month, the first time).
  S.calendar = function (ctx, st) { return S.events(ctx, mix(st, { view: (st && st.view) || 'month' })); };
  // Milestone 1: only calendar-reading is on, so Events is the List view: no view switch and no period line.
  S.calendarM1 = function (ctx, st) { return S.events(ctx, mix(st, { view: 'list', noMonth: true, m1: true })); };

  /* ---------- Google Calendar settings ---------- */
  S.gcal = function (ctx, st) {
    st = st || {};
    var state = st.state || 'connected';
    var d = ctx.size === 'desktop';
    var body;
    if (state === 'loading') {
      body = '<div class="stack">' + U.box({ body: U.skelRows(1) }) + U.box({ title: 'Show in HQ', body: U.skelRows(3) }) + U.box({ title: 'Events you sign up for', body: U.skelRows(1) }) + '</div>';
    } else if (state === 'none' || state === 'cancelled' || state === 'failed') {
      var fl = state === 'cancelled' ? U.flash('attention', 'Google Calendar wasn’t connected. Connect it when you’re ready.') + '<div style="height:16px"></div>'
        : state === 'failed' ? U.flash('danger', 'Couldn’t connect to Google. Try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: d ? 'md' : 'lg' }) + '</div>' }) + '<div style="height:16px"></div>' : '';
      body = fl + U.box({ body: U.empty({ icon: 'calendar', title: 'Google Calendar isn’t connected', text: 'Connect it to see your own events next to the chapter’s and add events you sign up for to your calendar. Officers only ever see how many people are free, never who or why.', btn: U.btn('Connect Google Calendar', { v: 'primary', size: d ? 'md' : 'lg', act: 'calconnect' }) }) });
    } else {
      var catchup = state === 'catchup' || state === 'adding' ? U.flash('info', 'You’re signed up for 6 events this term that aren’t in your Google Calendar.', null, { extra: '<div style="margin-top:8px">' + U.btn(state === 'adding' ? 'Adding…' : 'Add 6 events to Personal', { size: 'sm', loading: state === 'adding', loadingText: 'Adding…', act: 'caladd6' }) + '</div>' }) + '<div style="height:16px"></div>' : '';
      var auto = st.auto !== false;
      body = catchup + U.box({ body: U.fact('calendar', 'alex.kim@gmail.com', 'Connected Mon, Mar 15') }) +
        '<div style="height:16px"></div>' + U.box({ title: 'Show in HQ', body: '<div style="padding:4px 16px">' + D.googleCals.map(function (c, i) { return U.switchRow(c, i < 2, 'toast:Saved.'); }).join('') + '</div>' }) +
        '<p class="t-small muted" style="margin-top:8px">Hidden calendars don’t show in HQ and don’t count toward your free time.</p>' +
        '<div style="height:16px"></div>' + U.box({ title: 'Events you sign up for', body: '<div style="padding:4px 16px 16px">' + U.switchRow('Add events I sign up for to Google Calendar', auto, 'calauto') +
          (auto ? '<div style="margin-top:8px">' + U.field({ label: 'Add them to', inp: { value: 'Personal', select: true } }) + '</div>' : '') + '<p class="t-small muted" style="margin-top:8px">Cancelling in HQ takes the event off again.</p></div>' }) +
        '<div style="margin-top:24px">' + U.btn('Disconnect Google Calendar…', { v: 'danger-outline', act: 'caldisconnect' }) + '</div>';
    }
    var overlay = st.overlay === 'disconnect' ? SCR.modal(ctx, { title: 'Disconnect Google Calendar?', body: '<p>HQ stops reading your calendars and deletes the busy times it kept. Events HQ added to your Google Calendar stay there.</p>',
      foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Disconnect', { v: 'danger', act: 'caldodisconnect' }) : U.btn('Disconnect', { v: 'danger', size: 'lg', act: 'caldodisconnect' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true }) : '';
    // Shown inside the member's Settings (settings.js): the sub-navigation on desktop, its own page with "Settings" as the back button on phones and tablets.
    return window.SETTINGS_FRAME(ctx, 'gcal', 'Google Calendar', body, { overlay: overlay, toast: st.toast });
  };

  /* ---------- After drawing (the canvas, a focused frame and the demo call this) ---------- */
  // Opens each time grid at its hour (7:00 AM, or keep: the hour the demo was showing), scrolls a page drawn "scrolled",
  // then puts each popover next to the control it came from: beside an event, or under the Calendars or color button.
  function after(root, keep) {
    root = root || document;
    root.querySelectorAll('[data-scroll7]').forEach(function (s) { s.scrollTop = keep != null ? keep : +s.getAttribute('data-scroll7') || 0; });
    root.querySelectorAll('[data-pagescroll]').forEach(function (el) { var sc = el.classList.contains('fill') ? el.querySelector('.cal-daybox') : el.closest('.main-scroll'); if (sc) sc.scrollTop = +el.getAttribute('data-pagescroll'); });
    root.querySelectorAll('[data-anchor]').forEach(function (pop) {
      var app = pop.closest('.hq.app'); if (!app) return;
      var a = app.querySelector('[data-act="' + pop.getAttribute('data-anchor') + '"]'); if (!a) return;
      var ar = a.getBoundingClientRect(), br = app.getBoundingClientRect(); if (!ar.width || !br.width || !app.offsetWidth) return;
      var k = br.width / app.offsetWidth, W = app.offsetWidth, H = app.offsetHeight, w = pop.offsetWidth, h = pop.offsetHeight;
      var L = (ar.left - br.left) / k, T = (ar.top - br.top) / k, R = (ar.right - br.left) / k, B = (ar.bottom - br.top) / k, left, top;
      if (pop.getAttribute('data-place') === 'below') { left = R - w; top = B + 4; }
      else { left = R + 8; if (left + w > W - 8) left = L - w - 8; top = T; }
      pop.style.right = 'auto';
      pop.style.left = Math.round(Math.max(8, Math.min(left, W - w - 8))) + 'px';
      pop.style.top = Math.round(Math.max(8, Math.min(top, H - h - 8))) + 'px';
    });
  }
  window.CAL = {
    scroll7: after, entries: entries, findEntry: function (k, st) { return findEntry(k, st || {}); }, TODAY: TODAY, step: step, popSheet: popSheet,
    // The view a segment of the view switch stands for, at this width.
    viewAt: function (size, i) { return VIEWS[size === 'phone' ? 'phone' : 'big'][+i][1]; },
    // The day the phone month selects after Previous, Next or Today: today in its month, else the 1st.
    selFor: function (date) { var a = monthStart(date); return TODAY >= a && TODAY < a + monthLen(date) ? TODAY : a; }
  };
})();
