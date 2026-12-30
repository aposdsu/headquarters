/* Events and the calendar (DESIGN.md › Screens designed so far › Events and the calendar; Components › Calendar entry,
   Calendar month grid, Calendar time grid, Calendar list). One Events page (Kingsley, 2026-12-06: "I don't see a difference
   between Events and Calendar"): List, Day, Week (tablet and desktop) and Month, the Filter panel (which
   events show, and which calendars), the event popover, and Google Calendar settings. The old calendar route opens this page in a calendar view.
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
  // Previous and Next move by the view's own period: a month, a week or a day (3 days is kept only for old links; phones show Day).
  function step(view, date, dir) {
    if (view === 'month' || view === 'list') { var x = dt(monthStart(date)); return num(x.getUTCFullYear(), x.getUTCMonth() + dir, 1); }
    return date + dir * ({ week: 7, '3day': 3, day: 1 }[view] || 0);
  }
  function fmt(h, long) {
    var hr = Math.floor(h), mn = Math.round((h - hr) * 60); if (mn === 60) { hr++; mn = 0; }
    return (hr % 12 || 12) + (mn || long ? ':' + String(mn).padStart(2, '0') : '') + ' ' + (hr >= 12 && hr < 24 ? 'PM' : 'AM');
  }
  // "2:00–5:00 PM"; "10:00 AM–1:00 PM" when it crosses noon.
  function range(e) { if (e.allDay) return 'All day'; var a = fmt(e.s, true), b = fmt(e.e, true); return (a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a) + '–' + b; }

  /* ---------- Views: phones have List, Day and Month (Kingsley, 2026-12-09: no 3 days on phones); tablets and desktops add Week ---------- */
  var VIEWS = { phone: [['List', 'list'], ['Day', 'day'], ['Month', 'month']], big: [['List', 'list'], ['Day', 'day'], ['Week', 'week'], ['Month', 'month']] };
  function views(ctx) { return VIEWS[big(ctx) ? 'big' : 'phone']; }
  // First open: List on phones, Month on tablets and desktops. Week chosen on a computer opens as Day on a phone.
  function normView(ctx, v) {
    if (!v) return big(ctx) ? 'month' : 'list';
    if ((v === 'week' || v === '3day') && !big(ctx)) return 'day';
    if (v === '3day' && big(ctx)) return 'week';
    return v;
  }
  function canCreate(ctx) { return ctx.role !== 'member'; }

  /* ---------- More placeholder events, so Your lists hold 20 sign-ups and 20 that fit and scroll inside their boxes
     (Kingsley, 2026-12-08). They're from Apr 11 on, after March's month grid ends, so March's views don't change. ---------- */
  (function () {
    if (D.calEvents.some(function (e) { return e.d >= 42; })) return;
    var SIGNED = ['Campus garden workday', 'Senior center bingo', 'Habitat build day', 'Fellowship hike', 'Chapter meeting', 'Tutoring at Hoover High', 'Leadership retreat planning', 'Beach cleanup at Ocean Beach', 'Chapter meeting', 'Food bank sorting shift', 'Big–little dinner', 'Animal shelter walk', 'Chapter meeting', 'Spring formal setup', 'Blood drive volunteers'];
    var FITS = ['Library book sale teardown', 'Park cleanup at Balboa', 'Study night', 'Coffee with alumni', 'Rescue mission meal service', 'Pickleball social', 'Interview practice', 'Chapter meeting', 'Movie night', 'Reading buddies', 'Officer Q&A', 'Recycling drive', 'Potluck', 'Soup kitchen shift', 'Chapter meeting', 'Trail restoration, part 2'];
    var CAL = function (t) { return /meeting|planning|Q&A|Interview/.test(t) ? 'Chapter meetings' : /hike|dinner|social|night|Potluck|Pickleball|Coffee|formal/i.test(t) ? 'Fellowship' : 'Service'; };
    var IDS = ['e1', 'e6', 'e7', 'e8'];
    SIGNED.forEach(function (t, i) { D.calEvents.push({ d: 42 + i, s: [9, 13, 18, 10][i % 4], e: [12, 15, 19.5, 12][i % 4], k: 's', t: t, id: IDS[i % 4], cal: CAL(t), place: 'Student union' }); });
    FITS.forEach(function (t, i) { var mt = t === 'Chapter meeting'; D.calEvents.push({ d: 42 + i, s: mt ? 18 : [19, 8, 16, 11][i % 4], e: mt ? 19.5 : [21, 11, 18, 13][i % 4], k: 'c', t: t, id: IDS[(i + 1) % 4], cal: CAL(t), place: 'Aztec Student Union' }); });
  })();

  /* ---------- Entries ---------- */
  // Spots for chapter events data.js lists only on the calendar.
  function key(e) { return e.d + ':' + e.t.replace(/[^a-z]/gi, ''); }
  function evOf(e) { var all = D.events.concat(D.past, D.calOnly || []), i; for (i = 0; i < all.length; i++) if (all[i].title === e.t) return all[i]; return {}; }
  // What an entry earns: its event's credit, or, for the made-up April ones, its calendar's usual.
  var USUAL = { Service: 'Service 3h', Fellowship: 'Fellowship 1', Leadership: 'Leadership 1', 'Chapter meetings': 'Chapter meetings 1' };
  function creditOf(e) { var x = evOf(e).credit; return x || (USUAL[e.cal] ? [USUAL[e.cal]] : []); }
  // A Google copy of a chapter event is never shown: the chapter event is marked as in Google Calendar instead (_inG).
  function inGoogle(e, st) {
    if (st.gShow === false) return false;
    if (e.k === 's' && !e.held && st.gAuto !== false && !st.m1) return true;
    return !!e.id && e.k !== 'x' && D.googleEvents.some(function (g) { return g.copyOf === e.id && g.days.indexOf(e.d) >= 0; });
  }
  function byTime(a, b) { return (a.allDay ? -1 : a.s) - (b.allDay ? -1 : b.s); }
  // Everything on day d, filtered by the calendars shown. Copies, so the demo's sign-ups (st.over) never change data.js.
  // Google events and clash marks only while Google Calendar is connected and loaded (st.gShow).
  function entries(d, st) {
    st = st || {};
    var hid = st.hidden || [], over = st.over || {}, out = [];
    if (st.emptyPeriod) return out;
    // A calendar for some people (Kingsley, 2026-12-09): a member who can't see it never sees its events. Subscribed calendars'
    // events (k 'x') join the chapter's, read-only; a brand-new chapter (no events at all) has none yet.
    var subs = st.noSub || !D.calEvents.length ? [] : (D.subEvents || []);
    D.calEvents.concat(subs).forEach(function (e0) {
      if (e0.d !== d || hid.indexOf(e0.cal) >= 0 || !canSee(e0.cal, st)) return;
      if (st.deleted && e0.id === st.deleted) return; // an event just deleted
      var e = mix(e0, over[key(e0)]);
      if (st.gShow === false) e.clash = false;
      e._inG = inGoogle(e, st);
      if (st.gives && !gives(e, st.gives)) return;
      if (st.show === 'signed' && !mine(e)) return;
      if (st.show === 'fits' && !fits(e, st)) return;
      out.push(e);
    });
    // st.crowd: that many PNM interviews at one hour, on Thu, Mar 18
    if (st.crowd && d === 18) D.members.concat(D.others || [], D.rosterMore || []).slice(0, st.crowd).forEach(function (m) { out.push({ d: 18, s: 10, e: 11, k: 'c', t: m.first + ' ' + m.last + ', interview', cal: 'Interviews', id: 'e1', place: 'Student union' }); });
    // st.sug: a suggested event waiting for approval (Kingsley, 2026-12-09), which only its suggester and approvers see: dashed.
    if (st.sug && d === 26 && hid.indexOf('Fellowship') < 0 && (!st.show || st.show === 'all')) out.push({ d: 26, s: 19, e: 21.5, k: 'p', t: 'Movie night on the lawn', cal: 'Fellowship', id: 'sug1', place: 'Centennial Lawn' });
    if (st.gShow !== false && !st.gives) D.googleEvents.forEach(function (g) {
      if (g.days.indexOf(d) < 0 || hid.indexOf(g.cal) >= 0 || g.copyOf) return;
      out.push({ d: d, s: g.s || 0, e: g.e || 24, allDay: g.allDay, k: 'g', t: g.t, cal: g.cal });
    });
    return st.show === 'fits' ? out.sort(function (a, b) { return helps(b) - helps(a) || byTime(a, b); }) : out.sort(byTime);
  }
  // What fits puts first the events that count toward a requirement the member is behind on, as their progress rows say.
  function behindOn() { return ((D.progressBy || {})[D.me] || D.progress || []).filter(function (p) { return p.status === 'behind'; }).map(function (p) { return p.name; }); }
  function givesTo(e, req) { return e.k !== 'g' && creditOf(e).some(function (c) { return c.replace(/ [\d.]+[hm]?( \d+m)?$/, '') === req; }); }
  function helps(e) { return behindOn().some(function (r) { return givesTo(e, r); }) ? 1 : 0; }
  // each: List goes by day, so there they come first within each day.
  function whyFirst(each) {
    var b = behindOn(); if (!b.length) return '';
    return 'You’re behind on ' + (b.length > 2 ? b.length + ' requirements' : b.join(' and ')) + ', so events that count toward ' + (b.length > 1 ? 'them' : 'it') + ' come first' + (each ? ' each day.' : '.');
  }
  // Show (DESIGN.md › Events and the calendar › Show): Signed up is sign-ups, held spots and waiting-list places;
  // Fits your free time is open events from today on that the member can sign up for and that don't clash.
  function mine(e) { return e.k === 's' || e.waiting || e.held; }
  // Who sees a calendar: everyone, unless it's for some people (data.js calRestricted) and the viewer is a plain member.
  function canSee(cal, st) { return !(st.role === 'member' && (D.calRestricted || {})[cal]); }
  // The calendars this person has on Events: HQ's (the ones they can see), then subscribed ones.
  function hqCals(st) { return D.calendars.filter(function (c) { return canSee(c, st); }); }
  function subCals(st) { return st.noSub || !D.calEvents.length ? [] : (D.subCals || []).filter(function (c) { return canSee(c, st); }); }
  function fits(e, st) { return e.k !== 'p' && e.k !== 'x' && st.gc !== false && e.d >= TODAY && !mine(e) && !e.full && !e.cancelled && !e.clash && !e.opens; }
  // One requirement's events (st.gives: its name), what "6 more to sign up for" on a progress row opens: events from today on that give
  // its credit and that the member can still sign up for.
  function gives(e, req) { return e.k === 'c' && e.d >= TODAY && !mine(e) && !e.cancelled && !evOf(e).locked && givesTo(e, req); }
  function kindLabel(e) {
    if (e.k === 'g') return 'Your Google Calendar: ';
    if (e.k === 'p') return 'Suggested, waiting for approval: ';
    if (e.k === 'x') return e.cal + ', subscribed calendar: ';
    return (e.cancelled ? 'Cancelled: ' : '') + (e.held ? 'Spot held for you: ' : e.k === 's' ? 'Signed up: ' : '') + (e.clash ? 'Clashes with your calendar: ' : '') + (e._inG ? 'In Google Calendar: ' : '');
  }
  // Events over several days (2026-12-08): one entry a day, same id. multi(e) is { i: which day, n: how many, first: its first day }, or null.
  function multi(e) {
    if (!e.id || e.k === 'g' || !e.allDay) return null;
    var ds = D.calEvents.filter(function (x) { return x.id === e.id && x.t === e.t && x.allDay; }).map(function (x) { return x.d; }).sort(function (a, b) { return a - b; });
    if (ds.length < 2 || ds[ds.length - 1] - ds[0] !== ds.length - 1) return null;
    return { i: e.d - ds[0] + 1, n: ds.length, first: ds[0] };
  }
  // Where an entry opens: its event page (a suggested event's is drawn as its own screen in the design file).
  function goTo(e) { return e.k === 'p' ? 'ev-suggested' : 'event:' + e.id; }
  function dayOf(m) { return m && m.i > 1 ? 'Day ' + m.i + ' of ' + m.n : null; }
  function colorCls(e) { return e.k === 'g' ? ' g' : ' cc c-' + U.colorOf(e.cal) + (e.k === 's' ? ' s' : e.k === 'p' ? ' p' : ''); }

  /* ---------- Month line (month grid, all-day row, day popover) ---------- */
  // Only Month's clash icon; signed up is the line's muted fill and 600 weight (DESIGN.md › Calendar entry).
  // inMonth: a month cell, where a later day of an event over several days is the title alone, with a square left edge (the bar
  // carries on from the day before), and no time or "Day 2 of 3" (2026-12-08).
  function line(e, inert, inMonth) {
    var md = dayOf(multi(e)), cont = inMonth && md, tm = cont ? '' : md ? '<span class="tm">' + md + '</span>' : e.allDay ? '' : '<span class="tm">' + fmt(e.s) + '</span>';
    var lab = esc(kindLabel(e) + e.t + (md ? ', ' + md : e.allDay ? ', all day' : ', ' + fmt(e.s, true)));
    var cls = 'cal-line' + colorCls(e) + (e.cancelled ? ' x' : '') + (cont ? ' cont' : '');
    if (e.k === 'g') return '<span class="' + cls + '"><span class="sr-only">Your Google Calendar: </span>' + (inert ? '' : tm) + '<span class="nm">' + esc(e.t) + '</span></span>';
    // Tablets (DESIGN.md › Calendar month grid › Tablets): the 20px lines are too small to tap, so the whole day cell opens the day popover.
    var lead = (e.clash ? I('calendar-x', 16, 'clash') : '') + U.calDot(e.cal);
    if (inert) return '<span class="' + cls + '" aria-hidden="true">' + lead + '<span class="nm">' + esc(e.t) + '</span></span>';
    return '<a class="' + cls + '" href="#" role="button" data-act="calpop:' + key(e) + '" aria-label="' + lab + '">' + lead + tm + '<span class="nm">' + esc(e.t) + '</span></a>';
  }

  /* ---------- Month ---------- */
  function month(ctx, st) {
    var first = monthStart(st.date), len = monthLen(st.date), lead = wd(first), weeks = Math.ceil((lead + len) / 7), start = first - lead;
    var sel = st.sel >= first && st.sel < first + len ? st.sel : TODAY >= first && TODAY < first + len ? TODAY : first;
    var rank = { s: 0, c: 1, g: 2 };
    // The weeks have their own wrapper so a phone swipe moves them while the weekday row stays put (DESIGN.md › Swiping).
    var h = '<div class="box cal-month"><div class="cal-wd">' + WD.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div><div class="cal-weeks">';
    for (var w = 0; w < weeks; w++) {
      h += '<div class="cal-week">';
      for (var i = 0; i < 7; i++) {
        var d = start + w * 7 + i, out = d < first || d >= first + len, es = st.loading ? [] : entries(d, st);
        var n = '<span class="cal-num' + (d === TODAY ? ' today' : '') + '">' + dom(d) + '</span>';
        if (big(ctx)) {
          var shown = es.slice().sort(function (a, b) { return rank[a.k] - rank[b.k] || byTime(a, b); });
          var tab = ctx.size === 'tablet';
          var more = shown.length > 3 ? (tab ? '<span class="cal-more" aria-hidden="true">' : '<a href="#" class="cal-more" data-act="calday:' + d + '">') + (shown.length - 3) + ' more' + (tab ? '</span>' : '</a>') : '';
          var cellA = tab && !st.loading ? ' role="button" tabindex="0" data-act="calday:' + d + '" aria-label="' + esc(dayName(d) + ', ' + es.length + (es.length === 1 ? ' event' : ' events')) + '"' : '';
          h += '<div class="cal-day' + (out ? ' out' : '') + (cellA ? ' tap' : '') + '"' + cellA + '>' + n + (st.loading ? '<span class="skel" style="width:70%;margin:4px"></span>' : shown.slice(0, 3).map(function (e) { return line(e, tab, true); }).join('') + more) + '</div>';
        } else {
          // Phones (Kingsley, 2026-12-09): each day shows its events' titles, cut at the cell's edge, as many as the cell has room for;
          // when some don't fit, the last line is "+N" (fitChips, after each render). Tapping a day opens it in Day view: there's no day box.
          var ph = es.slice().sort(function (a, b) { return rank[a.k] - rank[b.k] || byTime(a, b); });
          var chips = ph.map(function (e) { return '<span class="cal-chip' + colorCls(e) + (e.cancelled ? ' x' : '') + '">' + esc(e.t) + '</span>'; }).join('') + '<span class="cal-chip more" hidden></span>';
          h += '<div class="cal-day' + (out ? ' out' : '') + '" role="button" tabindex="0" data-act="caldayview:' + d + '" aria-label="' + esc(dayName(d) + ', ' + es.length + (es.length === 1 ? ' event' : ' events') + ', open in Day view') + '">' + n + (st.loading ? '<span class="skel" style="width:80%;height:8px;margin:2px auto"></span>' : '<span class="cal-chips" aria-hidden="true">' + chips + '</span>') + '</div>';
        }
      }
      h += '</div>';
    }
    h += '</div></div>';
    return h;
  }

  /* ---------- Day, 3 days and Week (the time grid) ---------- */
  // Overlaps, as Google Calendar does them (DESIGN.md › Calendar time grid › Overlaps; Kingsley, 2026-12-09: no "+N more" chip,
  // every event drawn so clashes show). Events starting within 45 minutes of each other share the width side by side, however many
  // there are. An event starting 45 minutes or more after one it overlaps is indented one step and drawn on top, reaching the right
  // edge, while that leaves it at least half the column; past that it joins the deepest one it overlaps, side by side.
  function lanes(es, hr, colW, step) {
    var timed = es.filter(function (e) { return !e.allDay; }).sort(function (a, b) { return a.s - b.s || (b.e - b.s) - (a.e - a.s); }), placed = [];
    timed.forEach(function (e) {
      var over = placed.filter(function (o) { return o.s < e.e && o.e > e.s; });
      var near = over.filter(function (o) { return e.s - o.s < 0.75; });
      if (near.length) { e._grp = near[0]._grp; e._grp.push(e); e._indent = near[0]._indent; }
      else if (over.length) {
        var deep = over.reduce(function (m, o) { return o._indent >= m._indent ? o : m; }, over[0]);
        if (colW && (deep._indent + 1) * step > colW / 2) { e._grp = deep._grp; e._grp.push(e); e._indent = deep._indent; }
        else { e._indent = deep._indent + 1; e._grp = [e]; }
      } else { e._indent = 0; e._grp = [e]; }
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
  // A block narrower than 28px (many at once in a narrow column) is its color and border only, with everything in its accessible name.
  // The two marks (DESIGN.md › Calendar entry): signed up, and in the member's Google Calendar. In a block they're decoration, since the block's
  // accessible name already says both; in a List row the calendar mark carries its words for screen readers.
  function okMark(e) { return e.k === 's' && !e.held ? I('circle-check', 12, 'ok-mark') : ''; }
  function gMark(sz, named) { return '<span class="g-mark" data-tip="In Google Calendar"' + (named ? '' : ' aria-hidden="true"') + '>' + I('calendar-check', sz) + (named ? '<span class="sr-only">In Google Calendar</span>' : '') + '</span>'; }
  // Crowded days (DESIGN.md › Calendar time grid › Crowded days): the least width of an event, 24px in Week and 36px in Day, and so of its day.
  function least(es, o) { return es.reduce(function (m, e) { return Math.max(m, e._indent * o.step + e._n * (o.min + 2) + 3); }, 64); } // 2px at the edge and the day's 1px line
  // What minmax(least, 1fr) columns come to in W pixels: a day that needs more than its share takes it, and the others share the rest.
  function shares(need, W) {
    var fixed = {}, again = true, f = 0;
    while (again) {
      again = false; var left = W, n = 0;
      need.forEach(function (x, i) { if (fixed[i]) left -= x; else n++; });
      f = n ? left / n : 0;
      need.forEach(function (x, i) { if (!fixed[i] && x > f) { fixed[i] = again = true; } });
    }
    return need.map(function (x, i) { return fixed[i] ? x : f; });
  }
  function block(e, o) {
    var top = e.s * o.hr, ht = Math.max(20, (e.e - e.s) * o.hr - 2), ind = e._indent * o.step;
    // 2px in from the column's edges and 2px between blocks side by side.
    var pos = 'top:' + top + 'px;height:' + ht + 'px;left:calc(' + ind + 'px + (100% - ' + ind + 'px - 2px) * ' + e._slot + ' / ' + e._n + ' + 2px);width:calc((100% - ' + ind + 'px - 2px) / ' + e._n + ' - 2px);z-index:' + (1 + e._indent);
    var thin = o.colW && (e._w - ind - 2) / e._n - 2 < 28;
    var room = Math.min(ht, e._room || ht), short = room < 40, lines = Math.max(1, Math.floor((room - 6) / o.lh));
    var second = o.day ? range(e) + (e.k === 'g' ? '' : (e.place ? ' · ' + e.place : '')) : fmt(e.s);
    var ok = okMark(e), gm = e._inG ? gMark(12) : '';
    // In Day a block under 64px has no room for its full time, so its title takes every line
    var inner = (o.phone && !o.day && room < 64) || (o.day && o.colW && (e._w - ind - 2) / e._n - 2 < 64) ? '<span class="tt" style="-webkit-line-clamp:' + Math.max(1, Math.floor((room - 4) / o.lh)) + '">' + ok + esc(e.t) + '</span>'
      : short ? '<span class="t1">' + ok + esc(e.t) + '<span class="tm-in">, ' + fmt(e.s) + '</span></span>'
      : '<span class="tt" style="-webkit-line-clamp:' + Math.max(1, lines - 1) + '">' + ok + esc(e.t) + '</span><span class="tm">' + gm + esc(second) + '</span>';
    var a = e.k === 'g' ? '' : ' role="button" tabindex="0" data-act="calpop:' + key(e) + '"';
    return '<div class="cal-blk' + colorCls(e) + (e.cancelled ? ' x' : '') + (e._indent ? ' over' : '') + (thin ? ' thin' : '') + '"' + a + ' style="' + pos + '" aria-label="' + esc(kindLabel(e) + e.t + ', ' + range(e)) + '">' + (thin ? '' : inner) + '</div>';
  }
  function timegrid(ctx, st, days, view) {
    // Phones use desktop's 48px hours with smaller text (Kingsley, 2026-12-09: the calendar is data dense), and Day view has no day
    // header: the week strip above the grid says which day it is.
    var phone = !big(ctx), hr = 48;
    // In Week and 3 days a day's header opens that day in Day view (Kingsley, 2026-12-09), as in Google Calendar: the way to read a
    // crowded day at full width.
    var head = phone && view === 'day' ? '' : '<div class="cal-tg-head"><div></div>' + days.map(function (d) {
      var n = '<b' + (d === TODAY ? ' class="today"' : '') + '>' + dom(d) + '</b>', go = view !== 'day';
      return '<div class="' + (go ? 'go' : '') + '"' + (go ? ' role="button" tabindex="0" data-act="caldayview:' + d + '" aria-label="' + WD[wd(d)] + ' ' + dom(d) + ', open in Day view"' : '') + '>' + '<span class="cal-hd">' + WD[wd(d)] + ' ' + n + '</span></div>';
    }).join('') + '</div>';
    var dayEs = days.map(function (d) { return st.loading ? [] : entries(d, st); });
    var all = dayEs.map(function (es) { return es.filter(function (e) { return e.allDay; }); });
    // Events over several days (2026-12-08): one bar across the days they cover, each in its own line above the single-day ones.
    var bars = [], seenBar = {};
    all.forEach(function (a, i) { a.forEach(function (e) { var m = multi(e); if (!m || seenBar[e.id]) return; seenBar[e.id] = 1; var from = i - (m.i - 1), s0 = Math.max(0, from), e0 = Math.min(days.length - 1, from + m.n - 1); bars.push({ e: mix(e, { d: m.first }), s: s0, k: e0 - s0 + 1 }); }); });
    var B = bars.length, R = B + 1, padT = B * 22 + 2;
    var allRow = all.some(function (a) { return a.length; }) ? '<div class="cal-allday"' + (B ? ' style="grid-template-rows:repeat(' + B + ',22px) auto"' : '') + '><div' + (B ? ' style="grid-row:1 / span ' + R + '"' : '') + '></div>' +
      all.map(function (a, i) { return '<div' + (B ? ' style="grid-column:' + (i + 2) + ';grid-row:1 / span ' + R + ';padding-top:' + padT + 'px"' : '') + '>' + a.filter(function (e) { return !multi(e); }).map(line).join('') + '</div>'; }).join('') +
      bars.map(function (b, j) { return '<div class="cal-span" style="grid-column:' + (b.s + 2) + ' / span ' + b.k + ';grid-row:' + (j + 1) + '">' + line(b.e) + '</div>'; }).join('') + '</div>' : '';
    var gut = '<div class="cal-gut" aria-hidden="true">' + Array.from({ length: 23 }, function (_, i) { return '<span style="top:' + ((i + 1) * hr) + 'px">' + fmt(i + 1) + '</span>'; }).join('') + '</div>';
    // The day column's width at this size and view (about): it decides how deep indents go and when a block is too thin for words.
    var colW = view === 'week' ? (ctx.size === 'desktop' && st.sumHidden ? 126 : 83) : phone ? 335 : 580;
    var o = { hr: hr, step: ctx.size === 'tablet' ? 12 : 24, day: view === 'day', lh: phone ? 15 : 18, phone: phone, colW: colW, min: view === 'day' ? 36 : 24 }, first = 7;
    var laid = dayEs.map(function (es) { return lanes(es, hr, colW, o.step); }), need = laid.map(function (es) { return least(es, o); }), W = colW * days.length;
    var ws = shares(need, W), sum = need.reduce(function (a, b) { return a + b; }, 0), wide = sum > W, gutW = phone ? 36 : 52;
    var cols = days.map(function (d, i) {
      var es = laid[i];
      es.forEach(function (e) { e._w = ws[i]; first = Math.min(first, e.s); });
      // Loading: two blocks a day, so it doesn't look like a week with nothing on.
      if (st.loading) return '<div class="cal-col">' + [[9 + i % 3, 2], [14 + i % 2 * 2, 1.5]].map(function (x) { return '<span class="skel cal-skb" style="top:' + (x[0] * hr + 2) + 'px;height:' + (x[1] * hr - 4) + 'px"></span>'; }).join('') + '</div>';
      return '<div class="cal-col">' + es.map(function (e) { return block(e, o); }).join('') + (d === TODAY ? '<div class="cal-now" style="top:' + (NOW * hr) + 'px" aria-hidden="true"></div>' : '') + '</div>';
    }).join('');
    // The hours open 12px above 7:00 AM, so that label shows in full, or above the first event if it's earlier.
    var top = Math.max(0, Math.floor(first) * hr - 12);
    var tpl = need.map(function (x) { return 'minmax(' + x + 'px,1fr)'; }).join(' '), body = '<div class="cal-tg-body">' + gut + cols + '</div>';
    // Too wide for the screen: one box scrolls both ways, with the hours pinned at the left and the headers at the top.
    var at = Math.max(0, days.indexOf(st.sel || st.date || TODAY)), x0 = need.slice(0, at).reduce(function (a, b) { return a + b; }, 0);
    if (wide) return '<div class="box cal-tg wide v-' + view + '" style="--n:' + days.length + ';--hr:' + hr + 'px;--cols:' + tpl + '"><div class="cal-scroll" data-scroll7="' + top + '" data-scrollx="' + (x0 + need[at] > W ? x0 : 0) + '"><div style="width:' + (gutW + sum) + 'px"><div class="cal-pin">' + head + allRow + '</div>' + body + '</div></div></div>';
    return '<div class="box cal-tg v-' + view + '" style="--n:' + days.length + ';--hr:' + hr + 'px;--cols:' + tpl + '">' + head + allRow + '<div class="cal-scroll" data-scroll7="' + top + '">' + body + '</div></div>';
  }

  /* ---------- List ---------- */
  function credits(e) { return e.k === 'g' ? '' : creditOf(e).map(function (c) { return U.reqLbl(c); }).join(''); }
  // Cancelled and Clash come first; In Google Calendar is a mark at the start of the time line, not a label (DESIGN.md › Calendar entry).
  function labelsFor(e, o) {
    if (e.k === 'g' || e.k === 'x') return '';
    o = o || {};
    // Past sign-ups, under every Show (DESIGN.md › Events and the calendar › List › Past sign-ups): Attended (done), Excused or Didn't attend
    // (default) once the event closes; until then, Signed up. In the placeholder data Blood drive volunteers (the 13th) is still waiting to close.
    var mine = o.past ? (e.k === 's' ? (e.d === 13 ? U.lbl('accent', 'Signed up') : e.d === 14 ? U.lbl('', 'Excused') : e.d === 7 ? U.lbl('', 'Didn’t attend') : U.lbl('done', 'Attended')) : '')
      : (e.k === 's' ? (evOf(e).my === 'checkedin' ? U.lbl('success', 'Checked in') : e.held ? U.lbl('attention', 'Spot held') : U.lbl('accent', 'Signed up')) : '') + (e.waiting ? U.lbl('attention', 'Waiting list') : '') + (e.full ? U.lbl('', 'Full') : '');
    if (e.k === 'p') return U.lbl('attention', 'Waiting for approval');
    return (e.cancelled ? U.lbl('danger', 'Cancelled') : '') + (e.clash ? U.lbl('attention', 'Clash') : '') + mine + (credits(e) || U.lbl('', 'No credit'));
  }
  // Phones have no time column (DESIGN.md › Calendar list › Rows): the time leads the second line, so titles keep about 290px.
  var PHONE = false;
  function lrow(e, o) {
    var md = dayOf(multi(e)), labs = labelsFor(e, o), when = md ? '<span class="t-small muted">' + md + '</span>' : range(e);
    var ev = evOf(e), open = !o.past && e.k === 'c' && !e.full && !e.waiting && !e.cancelled && !ev.locked && ev.cap, left = ev.cap - ev.signed;
    // The calendar's name only when no credit label says it (an Exec board or Socials event).
    var named = (e.k === 'c' || e.k === 's') && creditOf(e).some(function (x) { return x.indexOf(e.cal) === 0; });
    var parts = [e.place ? esc(e.place) : '', e.opens && !o.past ? '<span class="nw">Sign-ups open ' + e.opens + '</span>' : open ? '<span class="nw">' + left + (left === 1 ? ' spot left' : ' spots left') + '</span>' : '', ev.linked ? 'Part ' + ev.linked.part + ' of ' + ev.linked.of + ' linked events' : '', named ? '' : esc(e.cal) + ' calendar'].filter(Boolean).join('&nbsp;· '); // the dot stays at a line's end
    var meta = (e._inG && !o.past ? gMark(PHONE ? 14 : 16, true) : '') + (PHONE ? when + ' · ' : '') + (e.k === 'g' ? 'Your Google Calendar · ' + esc(e.cal) : parts);
    var inner = (PHONE ? '' : '<span class="when">' + when + '</span>') + (e.k === 'g' ? '<i class="cdot ring" aria-hidden="true"></i>' : U.calDot(e.cal)) +
      '<div class="row-main"><div class="row-title">' + esc(e.t) + '</div><div class="row-meta">' + meta + '</div>' + (labs ? '<div class="labels row-labels">' + labs + '</div>' : '') + '</div>';
    if (e.k === 'g') return '<div class="cal-lrow g">' + inner + '</div>';
    // A subscribed calendar's event has no event page: its row opens the popover (a sheet on phones), with no chevron.
    if (e.k === 'x') return '<a class="cal-lrow" href="#" role="button" data-act="calpop:' + key(e) + '" aria-label="' + esc(kindLabel(e) + e.t) + '">' + inner + '</a>';
    return '<a class="cal-lrow" href="#" data-go="' + goTo(e) + '">' + inner + I('chevron-right', 16, 'chev') + '</a>';
  }
  function dayBox(d, st) {
    var es = entries(d, st), o = { past: d < TODAY };
    var head = '<h2 class="t-section">' + (d === TODAY ? 'Today · ' : '') + dayName(d) + '</h2>' + (st.loading ? '' : U.counter(es.length));
    return U.box({ head: head, body: st.loading ? U.skelRows(3) : es.length ? es.map(function (e) { return lrow(e, o); }).join('') : U.emptyRow('Nothing on this day.') });
  }
  var LAST = 61; // chapter events run to Apr 30 (data.js, and the extra April events above); a test data set may run later
  function last() { var m = LAST; D.calEvents.forEach(function (e) { if (e.d > m) m = e.d; }); return m; }
  // Show's counters: upcoming sign-ups, and upcoming events that fit. Neither depends on the period or the calendars shown.
  function counts(st) {
    var c = { signed: 0, fits: 0 }, all = mix(st, { show: 'all', hidden: [], gives: null });
    for (var d = TODAY, L = last(); d <= L; d++) entries(d, all).forEach(function (e) { if (e.k === 'g') return; if (mine(e)) c.signed++; else if (fits(e, all)) c.fits++; });
    return c;
  }
  function upcoming(st, test, n) {
    var out = [], all = mix(st, { show: 'all', hidden: [], gives: null }); // whichever calendars are hidden, as the counters
    for (var d = TODAY, L = last(); d <= L && out.length < n; d++) entries(d, all).forEach(function (e) { if (e.k !== 'g' && test(e, all) && out.length < n) out.push(e); });
    return out;
  }
  // Everything that fits, the ones that count toward what the member is behind on first, each part by date.
  function fitList(st) { var r = upcoming(st, fits, 999); return r.filter(helps).concat(r.filter(function (e) { return !helps(e); })); }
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
    // While Show narrows the list, a day with only the member's own Google events answers nothing, so it's left out.
    var narrowed = st.show && st.show !== 'all';
    for (var d = from; d <= per.to; d++) if (entries(d, st).some(function (e) { return !narrowed || e.k !== 'g'; })) days.push(d);
    if (st.show === 'fits' && noGoogle(st)) return U.box({ body: U.empty({ icon: 'calendar', title: NO_GOOGLE }) });
    var earlier = trimmed && st.show !== 'fits' ? '<div class="ev-earlier">' + U.btn('Show earlier days', { v: 'invisible', size: sz, act: 'calearly' }) + '</div>' : '';
    var why = st.show === 'fits' && days.length && whyFirst() ? '<p class="cal-note ev-why">' + whyFirst(true) + '</p>' : '';
    if (!days.length && st.gives) return U.box({ body: U.empty({ icon: 'calendar', title: 'No events to sign up for give ' + st.gives + ' credit right now.', text: { Service: 'An officer can also add credit for service outside the chapter, up to 5h this term.', Leadership: 'An officer can also add credit for leadership outside the chapter, up to 1 this term.' }[st.gives], btn: U.btn('Show all events', { go: 'events', size: sz }) }) });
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
  // Each box lists every item, not the first few (Kingsley, 2026-12-08): the column fills the height left, the two boxes share it,
  // and each box's rows scroll inside it between its header and its "Show on calendar" row.
  // Google can't be read (failed or access ended): HQ can't tell what fits, so nothing is listed or counted.
  var NO_GOOGLE = 'HQ can’t tell what fits until it can read your Google Calendar.';
  function noGoogle(st) { return !!(st.gfail || st.gend); }
  function sideBoxes(ctx, st, c) {
    var link = function (show) { return '<div class="ev-side-link">' + (st.show === show ? '<a href="#" data-act="calshow:all">Show all events</a>' : '<a href="#" data-act="calshow:' + show + '">Show on calendar</a>') + '</div>'; };
    var list = function (rows, lead) { return (lead || '') + '<div class="ev-sbody" tabindex="0" role="region" aria-label="' + rows.length + ' events">' + rows.map(sideRow).join('') + '</div>'; };
    var mineRows = upcoming(st, mine, 999);
    var boxes = [U.box({ cls: mineRows.length ? 'ev-sbox' : '', head: '<h2 class="t-section">Your sign-ups</h2>' + U.counter(c.signed), body: mineRows.length ? list(mineRows) + link('signed') : U.emptyRow('You’re not signed up for anything coming up.') })];
    if (st.gc === false) boxes.push(U.box({ title: 'Fits your free time', body: '<div class="row-empty">Connect Google Calendar to see events that fit your free time.<div style="margin-top:8px">' + U.btn('Connect Google Calendar', { size: 'md', go: 'gcal' }) + '</div></div>' }));
    else if (noGoogle(st)) boxes.push(U.box({ title: 'Fits your free time', body: U.emptyRow(NO_GOOGLE) }));
    else { var fitRows = fitList(st); boxes.push(U.box({ cls: fitRows.length ? 'ev-sbox' : '', head: '<h2 class="t-section">Fits your free time</h2>' + U.counter(c.fits), body: fitRows.length ? list(fitRows, whyFirst() ? '<div class="row t-small muted ev-swhy">' + whyFirst() + '</div>' : '') + link('fits') : U.emptyRow('No open events fit your free time right now.') })); }
    return boxes;
  }
  // The filters that are on: a Show other than All events counts one, and each hidden calendar one.
  function filterN(st) { return (st.show && st.show !== 'all' ? 1 : 0) + (st.hidden || []).length; }
  // Filter (Kingsley, 2026-12-08): one button, which replaced the Calendars button and the Show chips. A default button with the
  // sliders icon and a counter on tablet and desktop; on phones a 40px icon button on the period line, the counter as a badge.
  function filterBtn(ctx, st) {
    var n = filterN(st), sz = ctx.size === 'desktop' ? 'md' : 'lg', open = st.overlay === 'cals';
    var aria = (big(ctx) || st.noMonth ? 'Filter' : 'View and filter') + (n ? ', ' + n + ' on' : '');
    if (!big(ctx)) return '<button type="button" class="btn icon lg ev-fbtn" data-act="calcals" aria-label="' + aria + '" aria-haspopup="dialog" aria-expanded="' + open + '">' + I('sliders-horizontal', 16) + (n ? '<span class="ev-fbadge" aria-hidden="true">' + n + '</span>' : '') + '</button>';
    return '<button type="button" class="btn ' + sz + ' ev-fbtn" data-act="calcals" aria-haspopup="dialog" aria-expanded="' + open + '"' + (n ? ' aria-label="' + aria + '"' : '') + '>' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (n ? U.counter(n) : '') + '</button>';
  }
  // A Show other than All events also shows as a filter chip under the toolbar (Components › Filter panel › Filter chips); its x goes back to All events.
  var SHOW_T = { signed: 'Your sign-ups', fits: 'Fits your free time' };
  function showChip(st) {
    if (st.gives) return '<div class="chips ev-chips"><button type="button" class="chip" data-go="events" aria-label="Remove filter: gives credit for ' + esc(st.gives) + '">Gives credit for <b>' + esc(st.gives) + '</b>' + I('x', 16) + '</button></div>';
    if (!SHOW_T[st.show]) return '';
    return '<div class="chips ev-chips"><button type="button" class="chip" data-act="calshow:all" aria-label="Remove filter: ' + SHOW_T[st.show] + '"><b>' + SHOW_T[st.show] + '</b>' + I('x', 16) + '</button></div>';
  }

  // Your sign-ups and Fits your free time on phones and tablets (Kingsley, 2026-12-09: on a phone there was no way to find them).
  // Two default buttons with their counters: on phones a row under the view switch, on tablets in the page header before New
  // event. Each opens its list: a tall sheet on phones, a 360px popover under the button on tablets. Desktop has the column.
  function listBtn(ctx, st, which, n) {
    var t = which === 'mine' ? 'Your sign-ups' : 'Fits your free time', open = st.overlay === 'cal' + which;
    return '<button type="button" class="btn lg ev-lbtn" data-act="callist:' + which + '" aria-haspopup="dialog" aria-expanded="' + open + '"><span class="lt">' + t + '</span>' + (n != null ? U.counter(n) : '') + '</button>';
  }
  function listBtns(ctx, st) {
    var c = counts(st);
    return listBtn(ctx, st, 'mine', c.signed) + listBtn(ctx, st, 'fits', st.gc === false || noGoogle(st) ? null : c.fits);
  }
  function listPanel(ctx, st, which) {
    var c = counts(st), mineL = which === 'mine', show = mineL ? 'signed' : 'fits', t = mineL ? 'Your sign-ups' : 'Fits your free time';
    var ng = !mineL && noGoogle(st), rows = ng ? [] : mineL ? upcoming(st, mine, 999) : fitList(st), off = !mineL && st.gc === false;
    var body = off ? '<div class="ev-lempty">Connect Google Calendar to see events that fit your free time.<div style="margin-top:8px">' + U.btn('Connect Google Calendar', { size: 'lg', go: 'gcal' }) + '</div></div>'
      : rows.length ? (mineL || !whyFirst() ? '' : '<div class="t-small muted ev-lwhy">' + whyFirst() + '</div>') + '<div class="ev-lrows" tabindex="0" role="region" aria-label="' + rows.length + ' events">' + rows.map(sideRow).join('') + '</div>'
      : '<div class="ev-lempty">' + (mineL ? 'You’re not signed up for anything coming up.' : ng ? NO_GOOGLE : 'No open events fit your free time right now.') + '</div>';
    var on = st.show === show, act = on ? 'callistshow:all' : 'callistshow:' + show, words = on ? 'Show all events' : 'Show on calendar';
    if (!big(ctx)) return SCR.sheet(ctx, { title: t, body: '<div class="ev-lsheet">' + body + '</div>', foot: off || !rows.length ? '' : U.btn(words, { size: 'lg', full: true, act: act }), cls: 'tall' });
    return '<div class="popover menu open-in ev-lpop" style="top:96px;right:24px" data-anchor="callist:' + which + '" data-place="below" role="dialog" aria-label="' + t + '">' +
      '<div class="ev-lpop-h"><h2 class="t-section">' + t + '</h2>' + (off ? '' : U.counter(mineL ? c.signed : c.fits)) + '</div>' + body +
      (off || !rows.length ? '' : '<div class="ev-side-link"><a href="#" data-act="' + act + '">' + words + '</a></div>') + '</div>';
  }

  /* ---------- Header ---------- */
  function segs(ctx, st) {
    var vs = views(ctx), cur = vs.map(function (v) { return v[1]; }).indexOf(st.view);
    return U.segs(vs.map(function (v) { return [v[0]]; }), cur, { act: 'calview', aria: 'View' });
  }
  // Phone (Kingsley, 2026-12-09: the calendar is what members look at, not its controls): one 44px row pinned under the app bar:
  // Previous, the period, Next, then Today, "View and filter" and New event. Day view adds the week strip under it; a Show other
  // than All events adds its filter chip. The view, Show (Your sign-ups, Fits your free time) and the calendars are in the sheet.
  function headPhone(ctx, st, per) {
    if (st.gives) return '<div class="ev-head lines ev-h2l ev-hp"><h1 class="sr-only">Events</h1><div class="ev-per ev-per1"><h2 class="ev-period">' + esc(per.title) + '</h2></div>' + showChip(st) + '</div>';
    var acts = filterBtn(ctx, st) + (canCreate(ctx) ? U.btn('', { v: 'icon', icon: 'plus', aria: 'New event', act: 'ev:new', size: 'lg' }) : '');
    return '<div class="ev-head lines ev-h2l ev-hp"><h1 class="sr-only">Events</h1><div class="ev-per ev-per1">' + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous', act: 'calprev', size: 'lg' }) +
      '<h2 class="ev-period">' + esc(per.title) + '</h2>' + U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next', act: 'calnext', size: 'lg' }) + '<span class="grow"></span>' +
      '<span class="ev-acts">' + U.btn('Today', { size: 'sm', act: 'caltoday' }) + acts + '</span></div>' + (st.view === 'day' ? weekStrip(st) : '') + showChip(st) + '</div>';
  }
  // Day view's week strip (phones, as Apple Calendar's): the seven days of the shown day's week, one tap to any of them. Each is its
  // weekday's letter over the date, with a dot under days that have events. Today is blue; the shown day is filled.
  function weekStrip(st) {
    var w = st.date - wd(st.date), h = '<div class="ev-strip" role="group" aria-label="Days of the week">';
    for (var i = 0; i < 7; i++) {
      var d = w + i, on = d === st.date, has = !st.loading && entries(d, st).length > 0;
      h += '<button type="button" class="ev-sd' + (on ? ' sel' : '') + (d === TODAY ? ' today' : '') + '" data-act="caldayview:' + d + '" aria-pressed="' + on + '" aria-label="' + esc(dayName(d) + (has ? '' : ', no events')) + '"><span class="w" aria-hidden="true">' + WD[wd(d)].charAt(0) + '</span><b aria-hidden="true">' + dom(d) + '</b><i' + (has ? '' : ' class="none"') + ' aria-hidden="true"></i></button>';
    }
    return h + '</div>';
  }
  // Tablet and desktop: the page header (tablets: the two list buttons; desktop: the column's Hide button), then the toolbar, one aligned row pinned at the top
  // (Kingsley, 2026-12-08): Today, Previous, Next and the period on the left; the view switch and Filter on the right. Every
  // control is 32px on desktop and 40px on tablets (touch sizes). A Show chip, when one is on, sits under the row.
  function headBig(ctx, st, per) {
    // Desktop's button names what the column holds (Kingsley, 2026-12-09: "Hide summary" named our layout, not the lists).
    var hide = ctx.size === 'desktop' ? SCR.hideSummaryBtn(ctx, !!st.sumHidden, 'calsum', st.gc === false ? 'your sign-ups' : 'sign-ups and free time') : listBtns(ctx, st);
    var ph = '<div class="ph c ev-ph"><h1 class="t-page">Events</h1><div class="ph-acts">' + hide + (canCreate(ctx) ? U.btn('New event', { v: 'primary', size: 'lg', act: 'ev:new' }) : '') + '</div></div>';
    var sz = ctx.size === 'tablet' ? 'lg' : 'md';
    var left = U.btn('Today', { size: sz, act: 'caltoday' }) + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous', act: 'calprev', size: sz }) +
      U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next', act: 'calnext', size: sz }) + '<h2 class="t-section ev-period">' + esc(per.title) + '</h2>';
    var right = (st.noMonth ? '' : segs(ctx, st)) + filterBtn(ctx, st);
    if (st.gives) { left = '<h2 class="t-section ev-period" style="margin-left:0">' + esc(per.title) + '</h2>'; right = ''; } // every one from today on: nothing to page through or switch
    return { ph: ph, bar: '<div class="ev-bar lines"><div class="ev-bar-row"><div class="ev-bar-l">' + left + '</div><div class="ev-bar-r">' + right + '</div></div>' + showChip(st) + '</div>' };
  }

  /* ---------- Overlays ---------- */
  function findEntry(k, st) {
    var p = String(k).split(':'), d = +p[0];
    return entries(d, mix(st, { hidden: [], emptyPeriod: false, show: 'all' })).filter(function (e) { return e.k !== 'g' && e.t.replace(/[^a-z]/gi, '') === p[1]; })[0];
  }
  // The event popover (DESIGN.md › Calendar entry): one fact per line, one status in words, the buttons together at the bottom.
  // A subscribed calendar's event (Kingsley, 2026-12-09): not an HQ event, so a plain title, its description, and only
  // "Open in Google Calendar" when the calendar is public. o.sheet: drawn inside the phone's sheet (the sheet has the title and x).
  function subInner(ctx, e, o) {
    var sz = ctx.size === 'desktop' ? 'md' : 'lg';
    var top = o && o.sheet ? '' : '<div class="pop-top">' + U.calDot(e.cal, true) + '<h2 class="t-section">' + esc(e.t) + '</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'calpopclose', size: 'md' }) + '</div>';
    return top + '<div class="pop-facts"><div>' + dayName(e.d) + ', ' + range(e) + '</div>' + (e.place ? '<div>' + esc(e.place) + '</div>' : '') + '<div>' + esc(e.cal) + ' calendar · Subscribed</div></div>' +
      (e.desc ? '<p class="t-small cl-desc' + (o && o.sheet ? ' all' : '') + '">' + esc(e.desc) + '</p>' : '') +
      '<p class="pop-status muted">This event isn’t run in HQ, so there’s nothing to sign up for here.</p>' +
      (e.pub ? '<div class="pop-btns">' + U.btn('Open in Google Calendar', { size: sz, icon: 'external-link', act: 'toast:Opens Google Calendar in a new tab.' }) + '</div>' : '');
  }
  function popInner(ctx, e, st) {
    if (e.k === 'x') return subInner(ctx, e);
    var ev = evOf(e), sz = ctx.size === 'desktop' ? 'md' : 'lg', act = '', s;
    if (e.k === 'p') s = 'Waiting for approval.';
    else if (e.cancelled) s = 'Cancelled.';
    else if (e.d < TODAY) s = e.k === 's' ? 'You were signed up.' : 'This event is over.';
    else if (e.held) { s = 'A spot is held for you until ' + String(ev.heldUntil || '6:15 PM Mon').replace(/,.*$/, '') + '.'; act = U.btn('Accept spot', { size: sz, act: 'calaccept' }); }
    else if (e.k === 's' && ev.my === 'checkedin') s = null; // one line: a success "Checked in" label and the time (2026-12-08)
    else if (e.k === 's') { s = 'You’re signed up.'; if (!ev.locked) act = U.btn('Cancel sign-up', { size: sz, act: 'calcancel' }); }
    else if (e.waiting) { s = 'You’re ' + (ev.line || '4th') + ' on the waiting list.'; act = U.btn('Leave waiting list', { size: sz, act: 'calleavewait' }); }
    else if (e.full) { s = 'Full. ' + (ev.waiting || 3) + ' people are waiting.'; act = U.btn('Join waiting list', { size: sz, act: 'caljoinwait' }); }
    else if (ev.locked) s = 'Sign-ups are locked.';
    else if (e.opens) s = 'Sign-ups open ' + e.opens + ', 9:00 AM.';
    else { s = (ev.signed || 0) + ' of ' + (ev.cap || 20) + ' spots taken.'; act = U.btn('Sign up', { size: sz, act: 'calsignup' }); }
    var clash = e.clash ? D.googleEvents.filter(function (g) { return !g.copyOf && g.days.indexOf(e.d) >= 0 && g.s < e.e && g.e > e.s; })[0] : null;
    var status = (s == null ? U.lbl('success', 'Checked in') + ' <span class="muted">' + esc(ev.ciAt || '9:02 AM') + '</span>' : esc(s)) + (clash ? ' <span class="warn">Clashes with ' + esc(clash.t) + '.</span>' : '') + (e._inG ? ' <span class="muted g-line">' + I('calendar-check', 16) + 'In Google Calendar.</span>' : '');
    var cr = e.cancelled ? '' : credits(e);
    // An event over several days: which day this is and the days it covers, "Day 2 of 3, Fri, Mar 26 – Sun, Mar 28".
    var m = multi(e), when = m ? 'Day ' + m.i + ' of ' + m.n + ', ' + dayName(m.first) + ' – ' + dayName(m.first + m.n - 1) : dayName(e.d) + ', ' + range(e);
    return '<div class="pop-top">' + U.calDot(e.cal, true) + '<h2 class="t-section"><a href="#" data-go="' + goTo(e) + '">' + esc(e.t) + '</a></h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: 'calpopclose', size: 'md' }) + '</div>' +
      '<div class="pop-facts"><div>' + when + '</div>' + (e.place ? '<div>' + esc(e.place) + '</div>' : '') + '<div>' + esc(e.cal) + ' calendar</div></div>' +
      '<p class="pop-status">' + status + '</p>' + (cr ? '<div class="labels pop-credit">' + cr + '</div>' : '') +
      '<div class="pop-btns">' + U.btn('Open event', { size: sz, go: goTo(e) }) + act + '</div>';
  }
  // Phones: a subscribed calendar's event has no event page, so tapping it opens the popover's content as a sheet.
  function subSheet(ctx, st) {
    var e = findEntry(st.pop, st); if (!e || e.k !== 'x') return '';
    return SCR.sheet(ctx, { title: e.t, body: subInner(ctx, e, { sheet: true }) });
  }
  function popover(ctx, st) {
    var e = findEntry(st.pop, st); if (!e) return '';
    return '<div class="popover menu cal-pop open-in" style="top:160px;left:200px" data-anchor="calpop:' + key(e) + '" role="dialog" aria-label="' + esc(e.t) + '">' + popInner(ctx, e, st) + '</div>';
  }
  // st.dayPop: a day ("18"). Month's "N more" (and a tablet's day cell) opens the day popover with every entry for the day.
  // A time grid has no such popover: every event is drawn (Kingsley, 2026-12-09).
  function dayPopover(ctx, st) {
    var d = +st.dayPop, es = entries(d, st), head = dayName(d);
    var lines = '<div class="pop-lines' + (ctx.size !== 'desktop' ? ' touch' : '') + '">' + es.map(function (e) { return line(e); }).join('') + '</div>';
    return '<div class="popover menu cal-pop day open-in" style="top:400px;left:400px" data-anchor="calday:' + d + '" role="dialog" aria-label="' + esc(head) + '"><h2 class="t-section">' + head + '</h2>' + lines + '</div>';
  }
  // Every status of the popover side by side, for the design file's canvas (not a screen).
  var POP_STATES = [['Spots open, with a clash', '18:BeachcleanupatMissionBay'], ['Signed up, in your Google Calendar', '21:Chaptermeeting'], ['A spot held for you', '19:Trivianight'], ['Full', '20:Foodbanksortingshift'],
    ['On the waiting list', '24:Leadershipworkshop'], ['Signed up, sign-ups locked: no action', '16:Librarybooksalesetup'], ['Saved to Google Calendar by the member', '17:PotentialNewMemberstudyhall'], ['Cancelled', '25:Bowlingsocial'], ['Sign-ups not open yet', '41:Riverbankplanting']];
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
    return { nav: 'requirements', back: big(ctx) ? null : 'Manage requirements', body: '<h1 class="t-page">Service</h1><p class="t-small muted" style="margin:4px 0 16px">Only the Color field is drawn here.</p>' + U.box({ body: '<div style="padding:16px">' + field + '</div>' }) };
  };
  // The filter panel's Show group: three rows, a check on the chosen one and its counter on the right, applied at once.
  function showList(ctx, st) {
    var c = counts(st);
    var one = function (id, t, n) { var on = (st.show || 'all') === id; return '<a href="#" class="menu-item ev-shopt" role="menuitemradio" aria-checked="' + on + '" data-act="calshow:' + id + '"><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t">' + t + '</span>' + (n != null ? U.counter(n) : '') + '</a>'; };
    return '<div class="cal-grp ev-showgrp" role="group" aria-label="Show"' + (big(ctx) || st.noMonth ? '' : ' style="margin-top:8px"') + '><div class="pick-h">Show</div>' + one('all', 'All events') + one('signed', 'Your sign-ups', c.signed) + one('fits', 'Fits your free time', st.gc === false ? null : c.fits) + '</div>';
  }
  function calendarsList(ctx, st) {
    var hid = st.hidden || [];
    // A calendar for some people has a lock after its name (Kingsley, 2026-12-09), with its tooltip on tablet and desktop.
    var lock = function (c) { var r = (D.calRestricted || {})[c]; return r ? '<span class="cl-lock" title="Only some members can see ' + esc(c) + '">' + I('lock', 16) + '<span class="sr-only">, only some members can see it</span></span>' : ''; };
    var chap = '<div class="cal-grp" style="margin-top:8px"><div class="pick-h">HQ calendars</div>' + hqCals(st).map(function (c) {
      var row = U.check(hid.indexOf(c) < 0, c, null, 'caltoggle:' + c).replace('<span><span>', '<span><span>' + U.calDot(c, true) + ' ').replace(esc(c) + '</span>', esc(c) + lock(c) + '</span>');
      // Members get the Share button only (DESIGN.md › Sharing calendars: everyone sees it); color-setters also get the color button, and events.js puts Share before it.
      if (ctx.role === 'member') return row.replace(/<\/label>$/, U.btn('', { v: 'icon', icon: 'share', aria: 'Share ' + c + ' calendar', act: 'ev:go:cal-share', size: 'md', cls: 'cal-share' }) + '</label>');
      return row.replace(/<\/label>$/, U.btn('', { v: 'icon', icon: 'palette', aria: 'Color for ' + c, act: 'calcolor:' + c, size: 'md', cls: 'cal-pal' }) + '</label>');
    }).join('') + '</div>';
    // Subscribed calendars: their own group, no Share button (they aren't HQ's to share); the color button for Manage calendars.
    var subs = subCals(st);
    if (subs.length) chap += '<div class="cal-grp" style="margin-top:8px"><div class="pick-h">Subscribed calendars</div>' + subs.map(function (c) {
      var row = U.check(hid.indexOf(c) < 0, c, null, 'caltoggle:' + c).replace('<span><span>', '<span><span>' + U.calDot(c, true) + ' ');
      return ctx.role === 'member' ? row : row.replace(/<\/label>$/, U.btn('', { v: 'icon', icon: 'palette', aria: 'Color for ' + c, act: 'calcolor:' + c, size: 'md', cls: 'cal-pal cl-subpal' }) + '</label>');
    }).join('') + '</div>';
    var goog = st.gc === false
      ? '<div class="cal-grp" style="margin-top:8px"><div class="pick-h">Your Google calendars</div><div style="padding:12px 16px"><p class="t-small muted" style="margin-bottom:8px">See your own events next to the chapter’s.</p>' + U.btn('Connect Google Calendar', { go: 'gcal' }) + '</div></div>'
      : '<div class="cal-grp" style="margin-top:8px"><div class="pick-h">Your Google calendars</div>' + D.googleCals.map(function (c) { return U.check(hid.indexOf(c) < 0, c, null, 'caltoggle:' + c); }).join('') +
        '<p class="t-small muted" style="padding:4px 16px 0">Hidden calendars don’t count toward your free time.</p><div style="padding:8px 16px 0"><a href="#" data-go="gcal">Google Calendar settings</a></div></div>';
    return chap + goog;
  }
  // Phones: the view is chosen here too, in "View and filter" (Kingsley, 2026-12-09): a view is set once and remembered, so it's two taps.
  function viewList(ctx, st) {
    return '<div class="cal-grp ev-showgrp" role="group" aria-label="View"><div class="pick-h">View</div>' + views(ctx).map(function (v) {
      var on = st.view === v[1];
      return '<a href="#" class="menu-item ev-shopt" role="menuitemradio" aria-checked="' + on + '" data-act="calview:' + v[1] + '"><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t">' + v[0] + '</span></a>';
    }).join('') + '</div>';
  }
  // The filter panel (Components › Filter panel): Show, then the calendars. A 360px popover under Filter on tablet and desktop, with
  // "Clear all" as a link at its bottom; a sheet on phones, with "Clear all" and a green button that counts what the filters leave.
  function calendarsOverlay(ctx, st) {
    var body = (big(ctx) || st.noMonth ? '' : viewList(ctx, st)) + showList(ctx, st) + calendarsList(ctx, st);
    if (big(ctx)) return '<div class="popover menu open-in ev-calpop" style="top:136px;right:' + (ctx.size === 'desktop' ? 32 : 24) + 'px"' + (st.calsEnd ? ' data-scrollend' : '') + ' data-anchor="calcals" data-place="below" role="dialog" aria-label="Filter events">' + body +
      '<div class="ev-clear">' + (filterN(st) ? '<a href="#" data-act="calclear">Clear all</a>' : '<span class="muted">Clear all</span>') + '</div></div>';
    var per = period(st.view, st.date), n = 0;
    for (var d = per.from; d <= per.to; d++) n += entries(d, st).filter(function (e) { return e.k !== 'g'; }).length;
    return SCR.sheet(ctx, { title: st.noMonth ? 'Filter events' : 'View and filter', body: body, foot: '<div class="ev-ffoot">' + U.btn('Clear all', { v: 'invisible', size: 'lg', act: 'calclear', disabled: !filterN(st) }) + U.btn('Show ' + n + (n === 1 ? ' event' : ' events'), { v: 'primary', size: 'lg', act: 'close-overlay', cls: 'grow' }) + '</div>', cls: 'tall' }).replace('class="dlg-b"', st.calsEnd ? 'class="dlg-b" data-scrollend' : 'class="dlg-b"');
  }

  /* ---------- The page ---------- */
  // st: view list|day|3day|week|month, show all|signed|fits, early (List shows this month's days before today), sumHidden, date (the anchor day), sel (the phone month's chosen day),
  // hidden (calendars), over (the demo's sign-ups), pop, dayPop, overlay cals (the filter panel; calsEnd: scrolled to its end)|color|calmine|calfits (a list, phones and tablets), colorCal, gc false (not connected), gAuto,
  // noMonth (month-calendar off: List only), m1, loading, emptyPeriod, later (an empty July), gfail, gend, failed, tz, scrollPage.
  S.events = function (ctx, st) {
    st = mix(st);
    st.role = ctx.role; // a calendar for some people isn't there for a plain member
    PHONE = !big(ctx);
    if (st.later) st.date = num(2027, 6, 1);
    st.view = st.noMonth ? 'list' : normView(ctx, st.view);
    st.date = st.date == null ? TODAY : +st.date;
    st.sel = st.sel == null ? st.date : +st.sel;
    st.show = st.show || 'all';
    st.gShow = st.gc !== false && !st.gfail && !st.gend;
    if (st.gives) { st.view = 'list'; st.date = TODAY; st.show = 'all'; st.hidden = []; st.early = false; }
    // Desktop with Your lists beside the view fills the height in List too, so the column can split it (List then scrolls inside its area).
    var side = ctx.size === 'desktop' && !st.sumHidden && !st.failed;
    var per = st.gives ? { from: TODAY, to: num(2027, 4, 14), title: 'Today to May 14', name: 'Spring 2027' } : period(st.view, st.date), fill = !st.failed && (['day', '3day', 'week', 'month'].indexOf(st.view) >= 0 || side);
    var hb = big(ctx) ? headBig(ctx, st, per) : null, head = hb ? hb.bar : headPhone(ctx, st, per);
    // Lines under the header: hidden calendars, nothing in the period, the timezone, Google's flashes.
    var hiddenN = (st.hidden || []).length, total = hqCals(st).length + subCals(st).length + D.googleCals.length, notes = '';
    if (hiddenN) notes += '<p class="cal-note">Showing ' + (total - hiddenN) + ' of ' + total + ' calendars. <a href="#" data-act="calshowall">Show all</a></p>';
    if (st.view !== 'list' && !st.loading && !st.failed) {
      // An empty grid says it's empty by itself, and a Show filter's chip or the hidden-calendars line says why (Kingsley, 2026-12-09:
      // "No events on Mon, Mar 15" was a wasted line). The only line left is the one that needs an action: connecting Google.
      if (st.show === 'fits' && st.gc === false) notes += '<p class="cal-note">Connect Google Calendar to see events that fit your free time. <a href="#" data-go="gcal">Connect Google Calendar</a></p>';
    }
    if (st.tz) notes += '<p class="cal-note">Times are Pacific</p>';
    if (st.gfail) notes += '<div class="ev-flash">' + U.flash('attention', 'Couldn’t load your Google Calendar. Chapter events are still here.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' }) + '</div>';
    else if (st.gend) notes += '<div class="ev-flash">' + U.flash('attention', 'Google Calendar stopped working. Reconnect it to see your own events.', '<a href="#" data-go="gcal">Reconnect</a>') + '</div>';
    var view;
    if (st.failed) view = U.flash('danger', 'Couldn’t load the calendar. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: big(ctx) ? 'md' : 'lg' }) + '</div>' });
    else if (st.view === 'month') view = month(ctx, st);
    else if (st.view === 'list') view = list(ctx, st, per);
    else { var days = []; for (var x = per.from; x <= per.to; x++) days.push(x); view = timegrid(ctx, st, days, st.view); }
    var overlay = st.overlay === 'color' ? colorMenu(ctx, st) : st.overlay === 'cals' ? calendarsOverlay(ctx, st) : (st.overlay === 'calmine' || st.overlay === 'calfits') && ctx.size !== 'desktop' ? listPanel(ctx, st, st.overlay.slice(3)) : st.pop && big(ctx) ? popover(ctx, st) : st.pop ? subSheet(ctx, st) : st.dayPop && big(ctx) ? dayPopover(ctx, st) : '';
    var inner = head + notes + '<div class="cal-view">' + view + '</div>';
    // Desktop: Your lists beside the view, unless hidden (DESIGN.md › Events and the calendar › Your lists, desktop).
    if (side) inner ='<div class="ev-cols"><div class="ev-main">' + inner + '</div><aside class="ev-side" aria-label="Your sign-ups and what fits your free time">' + (st.loading ? '' : sideBoxes(ctx, st, counts(st)).join('')) + '</aside></div>';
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
      body = '<div class="stack">' + U.box({ body: U.skelRows(1) }) + U.box({ title: 'Show in the app', body: U.skelRows(3) }) + U.box({ title: 'Events you sign up for', body: U.skelRows(1) }) + '</div>';
    } else if (state === 'none' || state === 'cancelled' || state === 'failed') {
      var fl = state === 'cancelled' ? U.flash('attention', 'Google Calendar wasn’t connected. Connect it when you’re ready.') + '<div style="height:16px"></div>'
        : state === 'failed' ? U.flash('danger', 'Couldn’t connect to Google. Try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: d ? 'md' : 'lg', act: 'calconnect' }) + '</div>' }) + '<div style="height:16px"></div>' : '';
      body = fl + U.box({ body: U.empty({ icon: 'calendar', title: 'Google Calendar isn’t connected', text: 'Connect it to see your own events next to the chapter’s' + (st.adding === false ? '' : ' and add events you sign up for to your calendar') + '. Officers only ever see how many people are free, never who or why.', btn: U.btn('Connect Google Calendar', { v: 'primary', size: d ? 'md' : 'lg', act: 'calconnect' }) }) });
    } else {
      var catchup = state === 'catchup' || state === 'adding' ? U.flash('info', 'You’re signed up for 6 events this term that aren’t in your Google Calendar.', null, { extra: '<div style="margin-top:8px">' + U.btn(state === 'adding' ? 'Adding…' : 'Add 6 events to Personal', { size: 'sm', loading: state === 'adding', loadingText: 'Adding…', act: 'caladd6' }) + '</div>' }) + '<div style="height:16px"></div>' : '';
      var auto = st.auto !== false;
      body = catchup + U.box({ body: U.fact('calendar', 'alex.kim@gmail.com', 'Connected Mon, Mar 15') }) +
        '<div style="height:16px"></div>' + U.box({ title: 'Show in the app', body: '<div style="padding:4px 16px">' + D.googleCals.map(function (c, i) { return U.switchRow(c, true, 'toast:Saved.'); }).join('') + '</div>' }) +
        '<p class="t-small muted" style="margin-top:8px">Hidden calendars don’t show in the app and don’t count toward your free time.</p>' +
        '<div style="height:16px"></div>' + U.box({ title: 'Events you sign up for', body: '<div style="padding:4px 16px 16px">' + U.switchRow('Add events I sign up for to Google Calendar', auto, 'calauto') +
          (auto ? '<div style="margin-top:8px">' + U.field({ label: 'Add them to', inp: { value: 'Personal', select: true } }) + '</div><p class="t-small muted" style="margin-top:8px">Cancelling in the app takes the event off again.</p>' : '') + '</div>' }) +
        '<div style="margin-top:24px">' + U.btn('Disconnect Google Calendar…', { v: 'danger-outline', act: 'caldisconnect' }) + '</div>';
    }
    var overlay = st.overlay === 'disconnect' ? SCR.modal(ctx, { title: 'Disconnect Google Calendar?', body: '<p>The app stops reading your calendars and deletes the busy times it kept. Events it added to your Google Calendar stay there.</p>',
      foot: d ? U.btn('Cancel', { act: 'close-overlay' }) + U.btn('Disconnect', { v: 'danger', act: 'caldodisconnect' }) : U.btn('Disconnect', { v: 'danger', size: 'lg', act: 'caldodisconnect' }) + U.btn('Cancel', { size: 'lg', act: 'close-overlay' }), stack: true }) : '';
    // Shown inside the member's Settings (settings.js): the sub-navigation on desktop, its own page with "Settings" as the back button on phones and tablets.
    return window.SETTINGS_FRAME(ctx, 'gcal', 'Google Calendar', body, { overlay: overlay, toast: st.toast });
  };

  /* ---------- After drawing (the canvas, a focused frame and the demo call this) ---------- */
  // Opens each time grid at its hour (7:00 AM, or keep: the hour the demo was showing), scrolls a page drawn "scrolled",
  // then puts each popover next to the control it came from: beside an event, or under the Calendars or color button.
  var once = null; // an hour to open the time grid at, once (caldayview can carry one)
  // Phone Month: each day shows the titles that fit its height; the rest become the last line's "+N".
  function fitChips(root) {
    root.querySelectorAll('.cal-month .cal-chips').forEach(function (box) {
      var all = Array.prototype.slice.call(box.querySelectorAll('.cal-chip:not(.more)')), more = box.querySelector('.cal-chip.more'), cell = box.parentElement;
      if (!all.length || !more) return;
      all.forEach(function (c) { c.hidden = false; }); more.hidden = true;
      var fit = Math.max(0, Math.floor((cell.getBoundingClientRect().bottom - box.getBoundingClientRect().top - 2 + 1) / 15));
      if (all.length <= fit) return;
      var keep = Math.max(0, fit - 1);
      all.forEach(function (c, i) { c.hidden = i >= keep; });
      more.textContent = '+' + (all.length - keep); more.hidden = false;
    });
  }
  function after(root, keep) {
    fitChips(root);
    root = root || document;
    root.querySelectorAll('[data-scrollx]').forEach(function (s) {
      s.scrollLeft = +s.getAttribute('data-scrollx') || 0;
      if (!s.closest('.sz-phone')) return;
      var ends = function () { s.style.touchAction = s.scrollLeft <= 1 ? 'pan-y pan-right' : s.scrollLeft >= s.scrollWidth - s.clientWidth - 1 ? 'pan-y pan-left' : 'pan-x pan-y'; };
      s.addEventListener('scroll', ends, { passive: true }); ends();
    });
    root.querySelectorAll('[data-scroll7]').forEach(function (s) {
      if (once != null) { var hr = parseFloat(getComputedStyle(s.closest('.cal-tg')).getPropertyValue('--hr')) || 48; s.scrollTop = Math.max(0, once * hr - 12); return; }
      s.scrollTop = keep != null ? keep : +s.getAttribute('data-scroll7') || 0;
    });
    if (root.querySelector('[data-scroll7]')) once = null;
    root.querySelectorAll('.tp-list .tp-on').forEach(function (on) { on.parentNode.scrollTop = Math.max(0, on.offsetTop - 80); }); // a time list opens at the chosen time
    root.querySelectorAll('[data-pagescroll]').forEach(function (el) { var sc = el.classList.contains('fill') ? el.querySelector('.cal-daybox') || (el.classList.contains('v-list') ? el.querySelector('.cal-view') : null) : el.closest('.main-scroll'); if (sc) sc.scrollTop = +el.getAttribute('data-pagescroll'); });
    root.querySelectorAll('[data-scrollend]').forEach(function (el) { el.scrollTop = el.scrollHeight; });
    root.querySelectorAll('[data-anchor]').forEach(function (pop) {
      var app = pop.closest('.app-ui.app'); if (!app) return;
      var to = pop.getAttribute('data-anchor'), at = function (act) { return app.querySelector('[data-act="' + act + '"]'); };
      var a = at(to) || at(to.replace(/^calpop:(\d+):.*$/, 'calday:$1')); if (!a) return; // a tablet's month: the event's day cell is the button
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
    scroll7: after, entries: entries, scrollOnce: function (h) { once = h; }, findEntry: function (k, st) { return findEntry(k, st || {}); }, TODAY: TODAY, step: step, popSheet: popSheet,
    // The view a segment of the view switch stands for, at this width.
    viewAt: function (size, i) { return VIEWS[size === 'phone' ? 'phone' : 'big'][+i][1]; },
    // The day the phone month selects after Previous, Next or Today: today in its month, else the 1st.
    selFor: function (date) { var a = monthStart(date); return TODAY >= a && TODAY < a + monthLen(date) ? TODAY : a; }
  };
})();
