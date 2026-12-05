/* The calendar (DESIGN.md › Layout › Calendar): Month, Week, Day and List views, showing or hiding calendars,
   the event popover, and Google Calendar settings. Placeholder data is March 2027 (data.js calEvents). */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var TODAY = 15, NOW = 10.5, WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var big = function (ctx) { return ctx.size !== 'phone'; };
  var wd = function (d) { return ((d % 7) + 7) % 7; };            // Mar 1, 2027 is a Monday
  var md = function (d) { return d <= 0 ? 'Feb ' + (28 + d) : d > 31 ? 'Apr ' + (d - 31) : 'Mar ' + d; };
  var dayName = function (d) { return WD[wd(d)] + ', ' + md(d); };
  function fmt(h, long) {
    var hr = Math.floor(h), mn = Math.round((h - hr) * 60); if (mn === 60) { hr++; mn = 0; }
    return (hr % 12 || 12) + (mn || long ? ':' + String(mn).padStart(2, '0') : '') + ' ' + (hr >= 12 && hr < 24 ? 'PM' : 'AM');
  }
  function range(e) { return e.allDay ? 'All day' : fmt(e.s, true) + '–' + fmt(e.e, true); }

  // Everything on day d, filtered by the calendars shown. Google events only while connected.
  // A Google copy of a chapter event is never shown: the chapter event is marked as in Google Calendar instead (_inG).
  function inGoogle(e, d, st) {
    if (st.gc === false || st.m1) return false;
    if (e.k === 's' && st.gAuto !== false) return true;
    return D.googleEvents.some(function (g) { return g.copyOf === e.id && g.days.indexOf(d) >= 0; });
  }
  function entries(d, st) {
    var hid = st.hidden || [], out = [];
    if (!st.m1) D.calEvents.forEach(function (e) { if (e.d === d && hid.indexOf(e.cal) < 0) { e._inG = inGoogle(e, d, st); out.push(e); } });
    if (st.gc !== false) D.googleEvents.forEach(function (g) { if (g.days.indexOf(d) >= 0 && hid.indexOf(g.cal) < 0 && !(g.copyOf && !st.m1)) out.push({ d: d, s: g.s || 0, e: g.e || 24, allDay: g.allDay, k: 'g', t: g.t, cal: g.cal }); });
    return out.sort(function (a, b) { return (a.allDay ? -1 : a.s) - (b.allDay ? -1 : b.s); });
  }
  function kindLabel(e) {
    if (e.k === 'g') return 'Your Google Calendar: ';
    return (e.cancelled ? 'Cancelled: ' : '') + (e.k === 's' ? 'Signed up: ' : '') + (e.clash ? 'Clashes with your calendar: ' : '') + (e._inG ? 'In your Google Calendar: ' : '');
  }
  function marks(e) { return (e.clash ? I('calendar-x', 16, 'clash') : '') + (e.k === 's' ? I('check', 16, 'ok') : '') + (e._inG ? I('calendar-check', 16, 'ing') : ''); }
  // Month lines and Week blocks carry at most one icon: the clash icon, else the check (DESIGN.md › Calendar entry).
  function oneMark(e) { return e.clash ? I('calendar-x', 16, 'clash') : e.k === 's' ? I('check', 16, 'ok') : ''; }
  function line(e, o) {
    o = o || {};
    var icon = oneMark(e);
    var cls = 'cal-line' + (e.k === 's' ? ' s' : '') + (e.k === 'g' ? ' g' : '') + (e.cancelled ? ' x' : '') + (o.hover ? ' is-hover' : '');
    var tm = e.allDay ? '' : '<span class="tm">' + fmt(e.s) + '</span>';
    var a = e.k === 'g' ? '' : ' href="#" data-act="calpop:' + e.d + ':' + e.t.replace(/[^a-z]/gi, '') + '" role="button"';
    return '<a class="' + cls + '"' + a + ' aria-label="' + esc(kindLabel(e) + e.t + (e.allDay ? ', all day' : ', ' + fmt(e.s, true))) + '">' + (e.k === 'g' ? '' : U.calDot(e.cal)) + icon + tm + '<span class="nm">' + esc(e.t) + '</span></a>';
  }
  function labelsFor(e) {
    if (e.k === 'g') return '';
    return (e.clash ? U.lbl('attention', 'Clash') : '') + (e.cancelled ? U.lbl('danger', 'Cancelled') : '') + (e.k === 's' ? U.lbl('accent', 'Signed up') : '') +
      (e.waiting ? U.lbl('attention', 'Waiting list') : '') + (e._inG ? U.lbl('', 'In Google Calendar') : '') + (e.full ? U.lbl('', 'Full') : '');
  }

  /* ---------- Header ---------- */
  function header(ctx, st, title) {
    var views = [['Month'], ['Week'], ['Day'], ['List']], cur = ['month', 'week', 'day', 'list'].indexOf(st.view);
    var nav = st.view === 'list' ? '' : U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous', act: 'calprev', size: big(ctx) ? 'md' : 'lg' });
    var nav2 = st.view === 'list' ? '' : U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next', act: 'calnext', size: big(ctx) ? 'md' : 'lg' });
    var today = U.btn('Today', { size: big(ctx) ? 'md' : 'lg', act: 'caltoday' });
    var seg = U.segs(views, cur, { act: 'calview', aria: 'View', style: big(ctx) ? 'width:280px' : '' });
    var hiddenN = (st.hidden || []).length;
    var note = hiddenN ? '<p class="cal-note">Showing ' + (D.calendars.length + D.googleCals.length - hiddenN) + ' of ' + (D.calendars.length + D.googleCals.length) + ' calendars. <a href="#" data-act="calshowall">Show all</a></p>' : '';
    if (big(ctx)) {
      return '<div class="cal-head"><h1 class="t-page">' + esc(title) + '</h1>' + nav + nav2 + today + '<div class="push">' + seg + U.btn('Calendars', { icon: 'sliders-horizontal', act: 'calcals', size: 'md' }) + '</div></div>' + note;
    }
    return '<div class="cal-head">' + nav + '<h1 class="t-page">' + esc(title) + '</h1>' + nav2 + today + '</div><div class="cal-head2">' + seg + U.btn('', { v: 'icon', icon: 'sliders-horizontal', aria: 'Calendars', act: 'calcals', size: 'lg' }) + '</div>' + note;
  }

  /* ---------- Month ---------- */
  function month(ctx, st) {
    var h = '<div class="box cal-month"><div class="cal-wd">' + WD.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div>';
    var sel = st.sel || TODAY;
    // st.later: an empty month after this one (July 2027: the 1st is a Thursday, June has 30 days), with no today.
    var off = st.later ? 3 : 0, prevLen = st.later ? 30 : 28, today = st.later ? -99 : TODAY;
    for (var w = 0; w < 5; w++) {
      h += '<div class="cal-week">';
      for (var i = 0; i < 7; i++) {
        var d = w * 7 + i - off, out = d < 1 || d > 31, es = st.emptyPeriod || st.later ? [] : entries(d, st);
        var num = '<span class="cal-num' + (d === today ? ' today' : '') + (!big(ctx) && d === sel ? ' sel' : '') + '">' + (d <= 0 ? prevLen + d : d > 31 ? d - 31 : d) + '</span>';
        if (big(ctx)) {
          var rank = { s: 0, c: 1, g: 2 }, shown = es.slice().sort(function (a, b) { return rank[a.k] - rank[b.k] || (a.allDay ? -1 : a.s) - (b.allDay ? -1 : b.s); });
          var lines = shown.slice(0, 3).map(function (e) { return line(e, { hover: st.hoverD === d && e.k !== 'g' }); }).join('');
          var more = shown.length > 3 ? '<a href="#" class="cal-more" data-act="calday:' + d + '">' + (shown.length - 3) + ' more</a>' : '';
          h += '<div class="cal-day' + (out ? ' out' : '') + '">' + (st.loading ? num + '<span class="skel" style="width:70%;margin:4px"></span>' : num + lines + more) + '</div>';
        } else {
          var dots = st.loading ? '' : es.slice().sort(function (a, b) { var r = { s: 0, c: 1, g: 2 }; return r[a.k] - r[b.k]; }).slice(0, 3).map(function (e) { return '<i class="' + (e.k === 'g' ? 'g' : 'cc c-' + U.colorOf(e.cal)) + '"></i>'; }).join('');
          h += '<div class="cal-day' + (out ? ' out' : '') + '" role="button" tabindex="0" data-act="calsel:' + d + '" aria-label="' + esc(dayName(d) + ', ' + es.length + ' events') + '">' + num + '<span class="cal-dots" aria-hidden="true">' + dots + '</span></div>';
        }
      }
      h += '</div>';
    }
    h += '</div>';
    if (!big(ctx)) h += '<div style="margin-top:16px">' + dayBox(sel, st, { emptyText: 'Nothing on this day.' }) + '</div>';
    return h;
  }

  /* ---------- Week and day (time grid) ---------- */
  // Overlaps, as Google Calendar does them (DESIGN.md › Calendar time grid): an event starting 45 minutes or more after one it
  // overlaps is indented one step and drawn on top, reaching the right edge; events starting within 45 minutes share the width.
  function lanes(es) {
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
      e._room = (cov - e.s) * 48;
    });
    return timed;
  }
  function block(e, dayView, step) {
    var hr = 48, top = e.s * hr, ht = Math.max(20, (e.e - e.s) * hr - 2);
    var ind = e._indent * step, icon = dayView ? marks(e) : oneMark(e);
    var pos = 'left:calc(' + ind + 'px + (100% - ' + ind + 'px) * ' + e._slot + ' / ' + e._n + ' + 2px);right:auto;width:calc((100% - ' + ind + 'px) / ' + e._n + ' - 4px);z-index:' + (1 + e._indent);
    var room = Math.min(ht, e._room || ht), short = room < 40, lines = Math.max(1, Math.floor((room - 8) / 16));
    var cls = 'cal-blk' + (e.k === 's' ? ' s' : '') + (e.k === 'g' ? ' g' : ' cc c-' + U.colorOf(e.cal)) + (e.cancelled ? ' x' : '');
    var a = e.k === 'g' ? '' : ' data-act="calpop:' + e.d + ':' + e.t.replace(/[^a-z]/gi, '') + '" role="button" tabindex="0"';
    var title = short ? '<span class="t1">' + esc(e.t) + '<span class="tm-in">, ' + fmt(e.s) + '</span></span>' : '<span class="tt" style="-webkit-line-clamp:' + Math.max(1, lines - 1) + '">' + esc(e.t) + '</span>';
    return '<div class="' + cls + (e._indent ? ' over' : '') + '"' + a + ' style="top:' + top + 'px;height:' + ht + 'px;' + pos + '" aria-label="' + esc(kindLabel(e) + e.t + ', ' + range(e)) + '">' +
      '<span class="nm">' + icon + title + '</span>' + (short ? '' : '<span class="tm">' + (dayView ? range(e) + (e.place ? ' · ' + esc(e.place) : '') : fmt(e.s)) + '</span>') + '</div>';
  }
  function timegrid(ctx, st, days) {
    var dayView = days.length === 1;
    var head = '<div class="cal-tg-head"><div></div>' + days.map(function (d) {
      var n = '<b' + (d === TODAY ? ' class="today"' : '') + '>' + (d > 31 ? d - 31 : d) + '</b>';
      return '<div>' + (big(ctx) ? WD[wd(d)] + ' ' + n : WD[wd(d)] + n) + '</div>';
    }).join('') + '</div>';
    var all = days.map(function (d) { return entries(d, st).filter(function (e) { return e.allDay; }); });
    var allRow = all.some(function (a) { return a.length; }) ? '<div class="cal-allday"><div>All day</div>' + all.map(function (a) { return '<div>' + a.map(function (e) { return line(e); }).join('') + '</div>'; }).join('') + '</div>' : '';
    var gut = '<div class="cal-gut">' + Array.from({ length: 23 }, function (_, i) { return '<span style="top:' + ((i + 1) * 48) + 'px">' + fmt(i + 1) + '</span>'; }).join('') + '</div>';
    var cols = days.map(function (d) {
      var es = st.loading || st.emptyPeriod ? [] : lanes(entries(d, st));
      return '<div class="cal-col">' + es.map(function (e) { return block(e, dayView, ctx.size === 'phone' && !dayView ? 12 : 24); }).join('') + (d === TODAY ? '<div class="cal-now" style="top:' + (NOW * 48) + 'px" aria-hidden="true"></div>' : '') + '</div>';
    }).join('');
    return '<div class="box cal-tg' + (dayView ? ' day' : ' week') + '" style="--n:' + days.length + '">' + head + allRow + '<div class="cal-scroll" data-scroll7>' + '<div class="cal-tg-body">' + gut + cols + '</div></div></div>';
  }

  /* ---------- List ---------- */
  function lrow(e) {
    var meta = e.k === 'g' ? 'Your Google Calendar · ' + esc(e.cal) : esc(e.place || '') + ' · ' + esc(e.cal) + ' calendar';
    var labs = labelsFor(e);
    var inner = '<span class="when">' + (e.allDay ? 'All day' : fmt(e.s, true)) + '</span>' + (e.k === 'g' ? '<i class="cdot ring" aria-hidden="true"></i>' : U.calDot(e.cal)) + '<div class="row-main"><div class="row-title">' + esc(e.t) + '</div><div class="row-meta">' + meta + '</div>' + (labs ? '<div class="labels row-labels">' + labs + '</div>' : '') + '</div>';
    if (e.k === 'g') return '<div class="cal-lrow g">' + inner + '</div>';
    return '<a class="cal-lrow" href="#" data-go="event:' + e.id + '">' + inner + I('chevron-right', 16, 'chev') + '</a>';
  }
  function dayBox(d, st, o) {
    o = o || {};
    var es = entries(d, st);
    var head = '<h2 class="t-section">' + (d === TODAY ? 'Today · ' : '') + dayName(d) + '</h2>' + (st.loading ? '' : U.counter(es.length));
    return U.box({ head: head, body: st.loading ? U.skelRows(3) : es.length ? es.map(lrow).join('') : U.emptyRow(o.emptyText || 'Nothing on this day.') });
  }
  function list(ctx, st) {
    if (st.loading) return dayBox(16, st) + '<div style="height:16px"></div>' + dayBox(17, st);
    var days = []; for (var d = TODAY; d <= 34 && days.length < (st.m1 ? 8 : 6); d++) if (entries(d, st).length) days.push(d);
    if (!days.length) return U.box({ body: U.empty({ icon: 'calendar', title: (st.hidden || []).length ? 'No events in the calendars you’re showing.' : 'Nothing coming up.', btn: (st.hidden || []).length ? U.btn('Show all calendars', { act: 'calshowall', size: big(ctx) ? 'md' : 'lg' }) : '' }) });
    return '<div class="stack">' + days.map(function (d) { return dayBox(d, st); }).join('') + '</div><div style="text-align:center;margin-top:16px">' + U.btn('Show more', { size: big(ctx) ? 'md' : 'lg' }) + '</div>';
  }

  /* ---------- Overlays ---------- */
  function findEntry(key) {
    var p = String(key).split(':'), d = +p[0];
    return entries(d, {}).filter(function (e) { return e.t.replace(/[^a-z]/gi, '') === p[1]; })[0];
  }
  function popover(ctx, st) {
    var e = findEntry(st.pop); if (!e) return '';
    var ev = D.events.concat(D.past).filter(function (x) { return x.id === e.id; })[0] || {};
    var act = e.cancelled ? '' : e.held ? U.btn('Accept spot', { v: 'primary', full: true, act: 'accept-spot' }) :
      e.k === 's' ? '<div style="display:flex;gap:8px;align-items:center">' + U.lbl('accent', 'Signed up') + '<span style="flex:1"></span>' + U.btn('Cancel sign-up', { act: 'toast:Removed from the list.' }) + '</div>' :
      e.waiting ? '<div style="display:flex;gap:8px;align-items:center">' + U.lbl('attention', 'Waiting list') + '<span style="flex:1"></span>' + U.btn('Leave waiting list') + '</div>' :
      e.full ? U.btn('Join waiting list', { full: true }) : U.btn('Sign up', { v: 'primary', full: true, act: 'calsignup' });
    var spots = ev.cap ? '<div class="t-small tnum" style="margin-top:8px">' + (ev.signed || 0) + ' of ' + ev.cap + ' signed up</div>' : '';
    var credit = (ev.credit || []).map(function (c) { return U.reqLbl(c); }).join('');
    var labs = labelsFor(e).replace(U.lbl('accent', 'Signed up'), '') + credit;
    var body = '<h2 class="t-section" style="display:flex;align-items:center;gap:8px">' + U.calDot(e.cal, true) + '<a href="#" data-go="event:' + e.id + '">' + esc(e.t) + '</a></h2><div class="t-small muted" style="margin-top:4px">' + dayName(e.d) + ', ' + range(e) + '</div><div class="t-small muted">' + esc(e.place || '') + '</div><div class="t-small muted">' + esc(e.cal) + ' calendar</div>' + spots +
      (labs ? '<div class="labels" style="margin-top:8px">' + labs + '</div>' : '') + (act ? '<div style="margin-top:12px">' + act + '</div>' : '') + '<div style="text-align:center;margin-top:8px"><a href="#" data-go="event:' + e.id + '">Open event</a></div>';
    var dsk = ctx.size === 'desktop', pos = st.view === 'month' ? 'top:400px;left:' + (dsk ? 504 : 140) + 'px' : 'top:' + (dsk ? 500 : 520) + 'px;left:' + (dsk ? 528 : 160) + 'px';
    return '<div class="popover menu cal-pop open-in" style="' + pos + '" role="dialog" aria-label="' + esc(e.t) + '">' + body + '</div>';
  }
  function dayPopover(ctx, st) {
    var d = +st.dayPop, es = entries(d, st);
    return '<div class="popover menu cal-pop open-in" style="top:536px;left:' + (ctx.size === 'desktop' ? 834 : 467) + 'px" role="dialog" aria-label="' + esc(dayName(d)) + '"><h2 class="t-section" style="margin-bottom:8px">' + dayName(d) + '</h2>' + es.map(function (e) { return line(e); }).join('') + '</div>';
  }
  // The Calendar color menu: a popover beside the Calendars popover on tablet and desktop, a sheet on phones.
  function colorMenu(ctx, st) {
    var c = st.colorCal || 'Socials';
    if (big(ctx)) return calendarsOverlay(ctx, st) + '<div class="popover menu open-in" style="top:' + (ctx.size === 'desktop' ? 367 : 405) + 'px;right:' + (ctx.size === 'desktop' ? 49 : 56) + 'px;min-width:0;padding:12px" role="dialog" aria-label="Color for ' + esc(c) + '"><div class="t-label" style="font-weight:600;margin-bottom:8px">' + esc(c) + '</div>' + U.swatches(c, { act: 'calsetcolor:' + c }) + '</div>';
    return SCR.sheet(ctx, { title: 'Color for ' + c, body: '<div style="display:flex;justify-content:center;padding:8px 0 16px">' + U.swatches(c, { act: 'calsetcolor:' + c }) + '</div>' });
  }
  // The requirement form's Color field (DESIGN.md: Requirement and calendar colors). The rest of the form isn't drawn in DESIGN.md.
  S.reqColor = function (ctx, st) {
    var field = '<div class="f-label">Color</div>' + U.swatches('Service', { row8: big(ctx) }) + '<p class="t-small muted" style="margin-top:8px">Its calendar and credit labels use this color.</p>';
    return { nav: 'requirements', back: big(ctx) ? null : 'Requirements', body: '<h1 class="t-page">Service</h1><p class="t-small muted" style="margin:4px 0 16px">Only the Color field is drawn here.</p>' + U.box({ body: '<div style="padding:16px">' + field + '</div>' }) };
  };
  function calendarsList(ctx, st) {
    var hid = st.hidden || [];
    var chap = st.m1 ? '' : '<div class="cal-grp"><div class="pick-h">Chapter calendars</div>' + D.calendars.map(function (c) {
      var row = U.check(hid.indexOf(c) < 0, c, null, 'caltoggle:' + c).replace('<span><span>', '<span><span>' + U.calDot(c, true) + ' ');
      // Members get the Share button only (DESIGN.md › Sharing calendars: everyone sees it); color-setters also get the color button, and events.js puts Share before it.
      if (ctx.role === 'member') return row.replace(/<\/label>$/, U.btn('', { v: 'icon', icon: 'share', aria: 'Share ' + c + ' calendar', act: 'ev:go:cal-share', size: 'md', cls: 'cal-share' }) + '</label>');
      return row.replace(/<\/label>$/, U.btn('', { v: 'icon', icon: 'palette', aria: 'Color for ' + c, act: 'calcolor:' + c, size: 'md', cls: 'cal-pal' }) + '</label>');
    }).join('') + '</div>';
    var goog = st.gc === false
      ? '<div class="cal-grp" style="margin-top:8px"><div class="pick-h">Your Google calendars</div><div style="padding:12px 16px"><p class="t-small muted" style="margin-bottom:8px">See your own events next to the chapter’s.</p>' + U.btn('Connect Google Calendar', { act: 'calconnect' }) + '</div></div>'
      : '<div class="cal-grp" style="margin-top:8px"><div class="pick-h">Your Google calendars</div>' + D.googleCals.map(function (c) { return U.check(hid.indexOf(c) < 0, c, null, 'caltoggle:' + c); }).join('') +
        '<p class="t-small muted" style="padding:4px 16px 0">Hidden calendars don’t count toward your free time.</p><p style="padding:8px 16px 0"><a href="#" data-go="gcal">Google Calendar settings</a></p></div>';
    return chap + goog;
  }
  function calendarsOverlay(ctx, st) {
    if (big(ctx)) return '<div class="popover menu open-in" style="top:128px;right:' + (ctx.size === 'desktop' ? 32 : 24) + 'px;width:360px;padding:8px 16px 16px;max-height:560px;overflow:auto" role="dialog" aria-label="Calendars">' + calendarsList(ctx, st) + '</div>';
    return SCR.sheet(ctx, { title: 'Calendars', body: calendarsList(ctx, st), foot: U.btn('Show all', { v: 'invisible', size: 'lg', act: 'calshowall' }) + U.btn('Done', { v: 'primary', size: 'lg', act: 'close-overlay', attrs: { style: 'flex:1' } }), cls: 'tall' });
  }

  /* ---------- The page ---------- */
  S.calendar = function (ctx, st) {
    st = st || {};
    if (!st.view) st.view = big(ctx) ? 'month' : 'list';
    var title = st.later && st.view === 'month' ? 'July 2027' : { month: 'March 2027', week: 'Mar 14 – 20', day: 'Thu, Mar 18', list: 'Upcoming' }[st.view];
    var gflash = st.gfail ? U.flash('attention', 'Couldn’t load your Google Calendar. Chapter events are still here.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</div>' })
      : st.gend ? U.flash('attention', 'Google Calendar stopped working. Reconnect it to see your own events.', '<a href="#" data-go="gcal">Reconnect</a>') : '';
    var stF = st.gfail || st.gend ? { view: st.view, hidden: st.hidden, gc: false, loading: st.loading, emptyPeriod: st.emptyPeriod, later: st.later, sel: st.sel, hoverD: st.hoverD } : st;
    var view;
    if (st.failed) view = U.flash('danger', 'Couldn’t load the calendar. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: big(ctx) ? 'md' : 'lg' }) + '</div>' });
    else if (st.view === 'month') view = month(ctx, stF);
    else if (st.view === 'week') view = timegrid(ctx, stF, [14, 15, 16, 17, 18, 19, 20]);
    else if (st.view === 'day') view = timegrid(ctx, stF, [18]);
    else view = list(ctx, stF);
    var emptyNote = st.later && st.view === 'month' ? '<p class="cal-note">No events in July.</p>' : st.emptyPeriod && st.view !== 'list' ? '<p class="cal-note">' + { month: 'No events in March.', week: 'No events this week.', day: 'No events on Thu, Mar 18.' }[st.view] + '</p>' : '';
    var overlay = st.overlay === 'color' ? colorMenu(ctx, st) : st.overlay === 'cals' ? calendarsOverlay(ctx, st) : st.pop && big(ctx) ? popover(ctx, st) : st.dayPop && big(ctx) ? dayPopover(ctx, st) : '';
    return { nav: 'calendar', width: big(ctx) ? 'wide' : '', body: header(ctx, st, title) + emptyNote + (gflash ? '<div style="margin-top:16px">' + gflash + '</div>' : '') + '<div class="cal-view">' + view + '</div>', overlay: overlay, toast: st.toast };
  };

  // Milestone 1: only calendar-reading is on, so the tab lists the member's own Google events.
  S.calendarM1 = function (ctx, st) {
    st = st || {};
    var s2 = { view: 'list', m1: true, gc: st.gc, hidden: st.hidden, loading: st.loading };
    var body;
    if (st.gc === false) {
      body = '<h1 class="t-page" style="margin-bottom:16px">Calendar</h1>' + U.box({ body: U.empty({ icon: 'calendar', title: 'Google Calendar isn’t connected', text: 'Connect it to see your own events in HQ.', btn: U.btn('Connect Google Calendar', { v: 'primary', size: big(ctx) ? 'md' : 'lg', act: 'calconnect' }) }) });
    } else {
      body = '<div class="cal-head"><h1 class="t-page">Calendar</h1><div class="push">' + (big(ctx) ? U.btn('Calendars', { icon: 'sliders-horizontal', act: 'calcals', size: 'md' }) : U.btn('', { v: 'icon', icon: 'sliders-horizontal', aria: 'Calendars', act: 'calcals', size: 'lg' })) + '</div></div>' +
        '<div class="cal-view">' + list(ctx, s2) + '</div>';
    }
    return { nav: 'calendar', body: body, overlay: st.overlay === 'cals' ? calendarsOverlay(ctx, s2) : '' };
  };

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

  // Scroll every time grid to 7:00 AM (the frames and the demo call this after drawing).
  window.CAL = { scroll7: function (root) { (root || document).querySelectorAll('[data-scroll7]').forEach(function (s) { s.scrollTop = 7 * 48 - 12; }); }, entries: entries, findEntry: findEntry, TODAY: TODAY };
})();
