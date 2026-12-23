/* Events › Swiping (DESIGN.md › Events and the calendar › Swiping), phones only, in the demo.
   Day: the hours sideways move one day (the week strip slides along when the day crosses into another week).
   Week strip: sideways moves one week, keeping the weekday; the hours slide with it.
   Month: the weeks up or down move one month.
   The page follows the finger; letting go decides. Numbers from Android's ViewPager and Apple's interruptible gestures:
   a 10px tap slop, a 1.5 : 1 direction lock, 24px left to the phone's edge Back gesture, and a flick of 400px/s past 25px
   or a drag past half the size moves on. Velocity is the last 100ms, so a drag that holds still before letting go is judged
   by distance alone, and a flick back cancels. */
(function () {
  var SLOP = 10, RATIO = 1.5, EDGE = 24, MIN_D = 25, MIN_V = 0.4, WIN = 100, BACK = 200, MAX_SETTLE = 300;
  var EASE = 'cubic-bezier(0.25, 1, 0.5, 1)'; // starts at four times the average speed, then slows to a stop
  var g = null, swallowUntil = 0;

  function reduced() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function onPhone() { return window.DEMO && DEMO.calPeek && DEMO.size() === 'phone'; }
  function kindAt(t) {
    if (!t || !t.closest || !t.closest('#device')) return null;
    if (t.closest('.ev-strip')) return 'week';
    if (t.closest('.ev-page.v-day .cal-tg')) return 'day';
    if (t.closest('.ev-page.v-month .cal-weeks')) return 'month';
    return null;
  }
  // The change one step makes to the calendar's state (S.cal in demo.js): step is +1 (next) or -1 (previous).
  function change(kind, step) {
    return function (c) {
      if (kind === 'month') { c.date = window.CAL.step('month', c.date, step); c.sel = window.CAL.selFor(c.date); }
      else { c.date = c.sel = c.date + step * (kind === 'week' ? 7 : 1); }
    };
  }
  function shift(el, px, vertical) { el.style.transform = vertical ? 'translate3d(0,' + px + 'px,0)' : 'translate3d(' + px + 'px,0,0)'; }

  // One moving thing: the current pane and the panes beside it (drawn by DEMO.calPeek), clipped by its parent.
  function track(app, sel, kind, vertical, steps) {
    var pane = app.querySelector(sel); if (!pane) return null;
    var parent = pane.parentNode; parent.classList.add('sw-clip');
    var size = vertical ? pane.offsetHeight : pane.offsetWidth, t = { pane: pane, size: size, vertical: vertical, peers: {} };
    steps.forEach(function (step) {
      var tpl = document.createElement('template'); tpl.innerHTML = DEMO.calPeek(change(kind, step));
      var p = tpl.content.querySelector(sel); if (!p) return;
      p.classList.add('sw-peer'); p.setAttribute('aria-hidden', 'true');
      p.style.left = pane.offsetLeft + (vertical ? 0 : step * size) + 'px'; p.style.top = pane.offsetTop + (vertical ? step * size : 0) + 'px';
      p.style.width = pane.offsetWidth + 'px'; p.style.height = pane.offsetHeight + 'px';
      parent.appendChild(p);
      var s0 = pane.querySelector('.cal-scroll'), s1 = p.querySelector('.cal-scroll'); if (s0 && s1) s1.scrollTop = s0.scrollTop; // the hours keep their place
      t.peers[step] = p;
    });
    if (kind === 'month' && window.CAL) window.CAL.scroll7(parent); // each month's cells show the titles that fit
    return t;
  }
  function setup(app) {
    var vertical = g.kind === 'month', tracks = [];
    if (g.kind === 'month') tracks.push(track(app, '.cal-weeks', 'month', true, [-1, 1]));
    else if (g.kind === 'week') { tracks.push(track(app, '.ev-strip', 'week', false, [-1, 1])); tracks.push(track(app, '.cal-tg', 'week', false, [-1, 1])); }
    else {
      tracks.push(track(app, '.cal-tg', 'day', false, [-1, 1]));
      // The strip slides along only in the direction that crosses into another week.
      var sds = Array.prototype.slice.call(app.querySelectorAll('.ev-strip .ev-sd')), i = sds.indexOf(app.querySelector('.ev-strip .ev-sd.sel'));
      var cross = []; if (i === 0) cross.push(-1); if (i === 6) cross.push(1);
      if (cross.length) { var st = track(app, '.ev-strip', 'day', false, cross); if (st) { st.only = cross[0]; tracks.push(st); } }
    }
    g.tracks = tracks.filter(Boolean); g.vertical = vertical;
    g.size = g.tracks.length ? g.tracks[0].size : 0;
    document.querySelector('#device').classList.add('sw-drag');
  }
  // off is in the first track's pixels, negative toward next (left, or up in Month).
  function apply(off) {
    g.off = off;
    var step = off < 0 ? 1 : -1;
    g.tracks.forEach(function (t) {
      var px = t.only != null && t.only !== step ? 0 : off / g.size * t.size;
      shift(t.pane, px, t.vertical);
      for (var k in t.peers) shift(t.peers[k], px, t.vertical);
    });
  }
  function each(fn) { g.tracks.forEach(function (t) { fn(t.pane); for (var k in t.peers) fn(t.peers[k]); }); }
  function cleanup() {
    if (!g) return;
    each(function (el) { if (el.classList.contains('sw-peer')) el.remove(); else { el.style.transform = ''; el.style.transition = ''; } });
    document.querySelectorAll('#device .sw-clip').forEach(function (el) { el.classList.remove('sw-clip'); });
    document.querySelector('#device').classList.remove('sw-drag');
    g = null;
  }
  function settle(commit, v) {
    var target = commit ? (g.off < 0 ? -g.size : g.size) : 0, rest = Math.abs(target - g.off);
    var ms = reduced() ? 0 : !commit ? BACK : Math.abs(v) > 0.05 ? Math.max(120, Math.min(MAX_SETTLE, 4 * rest / Math.abs(v))) : 250;
    each(function (el) { el.style.transition = ms ? 'transform ' + ms + 'ms ' + EASE : 'none'; });
    apply(target);
    g.anim = true; g.commit = commit;
    var step = target < 0 ? 1 : -1, kind = g.kind;
    g.timer = setTimeout(function () {
      if (!g || !g.anim) return;
      if (commit) { g = null; document.querySelector('#device').classList.remove('sw-drag'); DEMO.calSet(change(kind, step)); }
      else cleanup();
    }, ms + 20);
  }

  document.addEventListener('pointerdown', function (e) {
    if (e.button > 0 || !onPhone()) return;
    // Touching it while it settles catches it where it is.
    if (g && g.anim) {
      if (!e.target.closest || !e.target.closest('#device')) return;
      clearTimeout(g.timer); g.anim = false;
      var m = new DOMMatrixReadOnly(getComputedStyle(g.tracks[0].pane).transform);
      var now = g.vertical ? m.m42 : m.m41;
      each(function (el) { el.style.transition = 'none'; });
      apply(now);
      g.base = now; g.x0 = e.clientX; g.y0 = e.clientY; g.id = e.pointerId; g.samples = [{ t: e.timeStamp, p: now }];
      return;
    }
    var kind = kindAt(e.target); if (!kind) return;
    var app = e.target.closest('.app-ui'), r = app.getBoundingClientRect(), k = r.width / app.offsetWidth || 1;
    if (kind !== 'month' && (e.clientX - r.left < EDGE * k || r.right - e.clientX < EDGE * k)) return; // the phone's Back gesture
    // A day too crowded for the screen: its own sideways scroll comes first, and only a swipe that starts at that end changes the day.
    var sc = kind === 'day' && e.target.closest('.cal-tg.wide .cal-scroll');
    g = { sc: sc, sx: sc ? sc.scrollLeft : 0, kind: kind, app: app, k: k, x0: e.clientX, y0: e.clientY, id: e.pointerId, locked: false, base: 0, samples: [] };
  }, true);

  document.addEventListener('pointermove', function (e) {
    if (!g || g.anim || e.pointerId !== g.id) return;
    var dx = (e.clientX - g.x0) / g.k, dy = (e.clientY - g.y0) / g.k;
    var prim = g.kind === 'month' ? dy : dx, sec = g.kind === 'month' ? dx : dy;
    if (!g.locked) {
      if (Math.sqrt(dx * dx + dy * dy) < SLOP) return; // still a tap
      if (Math.abs(prim) < RATIO * Math.abs(sec)) { g = null; return; } // a scroll: the browser has it
      if (g.sc && (prim < 0 ? g.sx < g.sc.scrollWidth - g.sc.clientWidth - 1 : g.sx > 0)) { g = null; return; }
      g.locked = true; setup(g.app);
      if (!g.size) { cleanup(); return; }
      try { document.querySelector('#device').setPointerCapture(e.pointerId); } catch (err) { /* the pointer already left */ }
    }
    e.preventDefault();
    var off = Math.max(-g.size, Math.min(g.size, g.base + prim)); // one step at most
    apply(off);
    g.samples.push({ t: e.timeStamp, p: off });
    while (g.samples.length > 2 && e.timeStamp - g.samples[0].t > WIN * 2) g.samples.shift();
  }, { capture: true, passive: false });

  function end(e) {
    if (!g || g.anim || e.pointerId !== g.id) return;
    if (!g.locked) { g = null; return; } // a tap: the click goes through
    swallowUntil = Date.now() + 400; // the click that ends a drag opens nothing
    var s = g.samples.filter(function (x) { return e.timeStamp - x.t <= WIN; }), v = 0;
    if (s.length >= 2 && e.timeStamp - s[s.length - 1].t <= WIN) v = (s[s.length - 1].p - s[0].p) / Math.max(1, s[s.length - 1].t - s[0].t);
    var off = g.off || 0, dir = off < 0 ? -1 : off > 0 ? 1 : 0;
    var commit = e.type !== 'pointercancel' && dir !== 0 && ((Math.abs(off) >= MIN_D && v * dir >= MIN_V) || (Math.abs(off) > g.size / 2 && v * dir > -MIN_V));
    settle(commit, v);
  }
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', end, true);
  document.addEventListener('click', function (e) {
    if (Date.now() < swallowUntil && e.target.closest && e.target.closest('#device')) { e.stopPropagation(); e.preventDefault(); swallowUntil = 0; }
  }, true);
})();
