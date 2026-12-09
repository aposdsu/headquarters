/* Test data sets for QA-ing the design (Kingsley, 2026-12-08: "we need to add more test data for QA-ing the design").
   Placeholder data only: every name, number and date is made up.

   THE FOUR SETS (the demo's "Test data" control, next to Light/Dark; remembered with size and theme; or ?data=busy|new|edge
   on the demo's address, e.g. #demo/home?data=busy):
     typical  window.DATA as data.js (and the screens' own arrays) draw it. The default; nothing here changes it.
     busy     a big, active chapter mid-term: 600 members, 25 events this week, many sign-ups, notifications, banners, pop-ups.
     new      day one: one admin, nothing else. Every empty state.
     edge     the awkward values: long names and titles, every status at once, clashes, zero and maximum values.

   API (window.TD)
     TD.define(set, area, fn)  Adds an area's data to a set ('busy' | 'new' | 'edge'). fn(H, base) returns an object of
                               values by key. A key without a dot ('events', 'notifications') replaces that property of
                               window.DATA while the set is on; a dotted key ('tasks.todo', 'owe.items') is for a list a
                               screen file keeps itself, read there with TD.get. Areas run in the order they're defined;
                               a later area sees what earlier ones set through H.val(key).
     TD.get(key, fallback)     The active set's value for key, or fallback (the screen's own Typical value). Use this in a
                               screen wherever it reads a hard-coded array, so Typical stays exactly as it was.
     TD.has(key)               Whether the active set gives key.
     TD.active()               'typical' | 'busy' | 'new' | 'edge'.
     TD.apply(set)             Restores Typical, then applies set. The demo calls it (switching, loading); the canvas always
                               draws Typical. Each apply rebuilds the set from scratch, so the demo's earlier changes go.
     TD.SETS                   [[key, label]] in the control's order.
     TD.fromAddress()          The set the address asks for (?data=… in the query or after the hash), or null.
     H (the helper passed to each area): H.rng(seed) a seeded random (0..1) so sets never change between reloads;
       H.person(i) a made-up person; H.day(d) 'Tue, Mar 16' for a day number (1 = Mon, Mar 1, 2027; 32 = Apr 1, as
       calendar.js counts); H.time(h) '2:00 PM'; H.span(s, e) '2:00–5:00 PM'; H.val(key) a value an earlier area set.

   KEYS THE SCREENS READ (add yours here)
     DATA keys: members, others, counts, me's record (memberPatch: { id: {fields} }), events, past, calEvents, googleEvents,
       notifications, announcements, annMore, annScheduled, progress, chapter, plus:
       unread (the bell's starting count), viewerOffExec (the viewer isn't on the executive board, so exec-only
       announcements are hidden), inSetup (setup isn't finished: the admin's home shows the setup box).
     Dotted keys: tasks.todo (requirements.js), owe.items / owe.total (money.js), files.shared (comms.js),
       setup.done (milestone1.js, the home setup box), notifications.page (notifications shown before "load more"),
       notifications.incoming (arrive while scrolled), search.q (the Search page's starting query),
       search.recent (Search's recent searches), eventForm.st (the event form's starting state), popups.open (the pop-up
       window opens on switching to the set; ?popups=seen on the address skips it, for screenshots). */
window.TD = (function () {
  var D = window.DATA;
  var SETS = [['typical', 'Typical'], ['busy', 'Busy'], ['new', 'New chapter'], ['edge', 'Edge cases']];
  var defs = { busy: [], 'new': [], edge: [] };
  var base = null, over = {}, active = 'typical', baseMember = D.member;

  function define(set, area, fn) { if (defs[set]) defs[set].push({ area: area, fn: fn }); }
  function get(key, fallback) { return Object.prototype.hasOwnProperty.call(over, key) ? over[key] : fallback; }
  function has(key) { return Object.prototype.hasOwnProperty.call(over, key); }

  /* ---------- Helpers ---------- */
  function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function day(d) { var x = new Date(Date.UTC(2027, 2, 1) + (d - 1) * 864e5); return WD[x.getUTCDay()] + ', ' + MON[x.getUTCMonth()] + ' ' + x.getUTCDate(); }
  function time(h) { var hr = Math.floor(h), mn = Math.round((h - hr) * 60); return (hr % 12 || 12) + ':' + String(mn).padStart(2, '0') + ' ' + (hr >= 12 && hr < 24 ? 'PM' : 'AM'); }
  function span(s, e) { var a = time(s), b = time(e); return (a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a) + '–' + b; }
  // Made-up names. No first or last name here starts with "Re", so Busy's search for "re" finds exactly the 40 it means to.
  var FIRST = ['Ava', 'Ben', 'Cara', 'Dev', 'Ella', 'Finn', 'Gia', 'Hugo', 'Isla', 'Jonah', 'Kira', 'Luca', 'Mila', 'Nico', 'Olive', 'Pablo', 'Quinn', 'Rosa', 'Sami', 'Tess', 'Uri', 'Vera', 'Wade', 'Xena', 'Yuki', 'Zane',
    'Amir', 'Bea', 'Cole', 'Dina', 'Eli', 'Fay', 'Gus', 'Hana', 'Ivo', 'Jada', 'Kofi', 'Lara', 'Moe', 'Nell', 'Omar', 'Pia', 'Raj', 'Sia', 'Theo', 'Uma', 'Vik', 'Wren', 'Yara', 'Zoe'];
  var LAST = ['Abbott', 'Baptiste', 'Castillo', 'Dunn', 'Ebert', 'Fontaine', 'Gallo', 'Hughes', 'Ibarra', 'Jansen', 'Kowal', 'Lindqvist', 'Mbeki', 'Novak', 'Osei', 'Pham', 'Quiroga', 'Sato', 'Torres', 'Ulloa',
    'Vance', 'Wolfe', 'Xu', 'Yilmaz', 'Zamora', 'Acosta', 'Bianchi', 'Cho', 'Delgado', 'Eze', 'Farah', 'Grant', 'Holm', 'Iyer', 'Jovanovic', 'Kaur', 'Lowe', 'Moreau', 'Nakamura', 'Okafor', 'Petrov', 'Sandoval'];
  var PRON = ['she/her', 'he/him', 'they/them'], CLS = ['Fall 2023', 'Spring 2024', 'Fall 2024', 'Spring 2025', 'Fall 2025', 'Spring 2026'];
  function person(i, o) {
    o = o || {};
    var f = FIRST[i % FIRST.length], l = o.last || LAST[(i * 7 + Math.floor(i / FIRST.length)) % LAST.length];
    var type = o.type || (i % 10 < 7 ? 'Active' : i % 10 < 9 ? 'Potential New Member' : 'Alum');
    return { id: (o.prefix || 'g') + i, first: f, last: l, pronouns: PRON[i % 3], type: type, cls: type === 'Potential New Member' ? 'Spring 2027' : CLS[i % CLS.length], pos: '',
      phone: '(619) 555-' + String(1000 + (i * 37) % 9000).slice(-4), email: (f + '.' + l + i).toLowerCase().replace(/[^a-z0-9.]/g, '') + '@example.edu' };
  }
  var H = { rng: rng, day: day, time: time, span: span, person: person, val: function (k) { return over[k]; } };

  /* ---------- Applying a set ---------- */
  function snapshot() { if (base) return; base = {}; Object.keys(D).forEach(function (k) { base[k] = D[k]; }); }
  function apply(name) {
    snapshot();
    Object.keys(D).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(base, k)) delete D[k]; });
    Object.keys(base).forEach(function (k) { D[k] = base[k]; });
    over = {}; active = defs[name] ? name : 'typical';
    if (active !== 'typical') defs[active].forEach(function (d) {
      var r = d.fn(H, base) || {};
      Object.keys(r).forEach(function (k) { over[k] = r[k]; if (k.indexOf('.') < 0 && k !== 'memberPatch') D[k] = r[k]; });
    });
    // D.member(id) finds the set's people first, then Typical's (so a screen's own sample ids never break).
    if (active !== 'typical') {
      var by = {}, patch = over.memberPatch || {};
      (D.members || []).concat(D.others || []).forEach(function (m) { by[m.id] = m; });
      Object.keys(patch).forEach(function (id) { var b = by[id] || baseMember(id) || { id: id }, x = {}; for (var k in b) x[k] = b[k]; for (var k2 in patch[id]) x[k2] = patch[id][k2]; by[id] = x; });
      D.members = (D.members || []).map(function (m) { return by[m.id] || m; });
      D.member = function (id) { return by[id] || baseMember(id); };
    }
    return active;
  }
  function fromAddress() {
    var m = /[?&]data=(typical|busy|new|edge)\b/.exec((location.search || '') + '&' + (location.hash || '').replace(/^[^?]*\?/, ''));
    return m ? m[1] : null;
  }

  /* =====================================================================================================
     SHELL, HOME, NOTIFICATIONS, SEARCH, ANNOUNCEMENTS, EVENTS (phase 1). Other areas add their own defines below.
     ===================================================================================================== */

  /* ---------- Busy ---------- */
  define('busy', 'people', function (H, base) {
    // 600 in all: Typical's 24 members, then 576 made-up people. 40 of them have a last name starting "Re" (Search: "re").
    var RE = ['Reyes', 'Reed', 'Reid', 'Rees', 'Renner'], others = [];
    for (var i = 0; i < 576; i++) others.push(person(i, i % 14 === 3 && others.filter(function (o) { return /^Re/.test(o.last); }).length < 40 ? { last: RE[i % 5] } : {}));
    var links = ['Chapter website', 'National APO site', 'Service hour form', 'Section 89 conference', 'Chapter Instagram', 'Spring formal tickets', 'Lost and found form', 'Alumni newsletter'];
    return { others: others, links: links, counts: { Active: 412, 'Potential New Member': 64, Alum: 124 }, 'search.q': 're' };
  });

  // Events: Mar 1 to May 31. This week (Mar 14 to 20) has 25. From today on: 25 sign-ups (3 held spots, 2 waiting-list
  // places), 20 that fit the member's free time, and the rest full, cancelled or clashing with their Google Calendar.
  // Thu, Mar 18 has 8 entries in Month ("5 more"); Wed, Mar 17 has 4 events at 7:00 PM; the spring retreat runs 3 days.
  define('busy', 'events', function (H) {
    var CAL = ['Service', 'Fellowship', 'Leadership', 'Chapter meetings', 'Socials', 'Potential New Member program'];
    var CREDIT = { Service: function (h) { return 'Service ' + h + 'h'; }, Fellowship: function () { return 'Fellowship 1'; }, Leadership: function () { return 'Leadership 1'; }, 'Chapter meetings': function () { return 'Chapter meetings 1'; } };
    var PLACES = [['Aztec Student Union, Room 220', '6075 Aztec Walk, San Diego'], ['Love Library, Room 430', '5500 Campanile Dr, San Diego'], ['De Anza Cove, Mission Bay', '3000 N Mission Bay Dr, San Diego'],
      ['San Diego Food Bank', '9850 Distribution Ave, San Diego'], ['Balboa Park, Sixth Ave entrance', '1549 El Prado, San Diego'], ['Arts and Letters, Room 101', '5500 Campanile Dr, San Diego']];
    // The 12 events whose titles have a word starting "re" (Search: "re"). No other title does.
    var RE_T = ['Recycling drive', 'Reading buddies at Hoover Elementary', 'Rescue mission meal service', 'Resume workshop', 'Relay for Life setup', 'Red Cross blood drive', 'Refugee tutoring', 'Reef cleanup at La Jolla Cove',
      'Retirement home visit', 'Recruitment table on the Walk', 'Rest stop at the marathon', 'Research night at the library'];
    var T = ['Beach cleanup at Ocean Beach', 'Trivia night', 'Food bank sorting shift', 'Chapter meeting', 'Leadership workshop', 'Campus garden workday', 'Senior center bingo', 'Habitat build day', 'Fellowship hike',
      'Tutoring at Crawford High', 'Big–little dinner', 'Animal shelter walk', 'Study night', 'Coffee with alumni', 'Pickleball social', 'Interview practice', 'Canyon cleanup', 'Movie night', 'Officer Q&A', 'Potluck',
      'Soup kitchen shift', 'Board games night', 'Park cleanup at Balboa', 'Library book sale setup', 'Committee chairs meeting', 'Karaoke social', 'Toy drive sorting', 'Kayak cleanup on the bay', 'Exec board meeting', 'PNM study hall'];
    var calOf = function (t) { return /meeting|Q&A|Interview|Exec/.test(t) ? 'Chapter meetings' : /workshop|Leadership|Resume|Research|Committee/.test(t) ? 'Leadership' : /PNM/.test(t) ? 'Potential New Member program' : /social|Karaoke|Movie|games|Pickleball|Potluck|Trivia|dinner|Coffee/.test(t) ? 'Socials' : /hike|Big–little/.test(t) ? 'Fellowship' : 'Service'; };
    // [day, start, end, title, role] role: S signed, W waiting, H held, F fits, X full, C cancelled, K clash (a Google event), P past signed, Q past not signed
    var spec = [
      [2, 18, 19.5, 'Chapter meeting', 'P'], [3, 16, 18, 'Campus garden workday', 'P'], [6, 9, 12, 'Park cleanup at Balboa', 'P'], [7, 18, 19.5, 'Chapter meeting', 'P'], [9, 19, 21, 'Trivia night', 'Q'], [10, 10, 11, 'Coffee with alumni', 'Q'],
      [11, 14, 16, 'Senior center bingo', 'P'], [12, 17, 19, 'Big–little dinner', 'Q'], [13, 9, 13, 'Red Cross blood drive', 'P'],
      // This week: 25 events (2 on Sunday, before today)
      [14, 18, 19.5, 'Chapter meeting', 'P'], [14, 11, 13, 'Habitat build day', 'Q'],
      [15, 12, 13, 'Officer Q&A', 'S'], [15, 15, 17, 'Library book sale setup', 'F'], [15, 19, 21, 'Board games night', 'X'],
      [16, 9, 11, 'Recycling drive', 'S'], [16, 16, 18, 'Tutoring at Crawford High', 'K'], [16, 19, 20.5, 'Study night', 'F'],
      [17, 10, 12, 'Animal shelter walk', 'F'], [17, 19, 20.5, 'Leadership workshop', 'S'], [17, 19, 21, 'Karaoke social', 'F'], [17, 19.25, 20.5, 'Committee chairs meeting', 'H'], [17, 19, 20, 'PNM study hall', 'F'],
      [18, 8, 10, 'Soup kitchen shift', 'S'], [18, 10, 12, 'Reading buddies at Hoover Elementary', 'F'], [18, 12.5, 14, 'Interview practice', 'W'], [18, 14, 17, 'Beach cleanup at Ocean Beach', 'K'], [18, 18, 19, 'Exec board meeting', 'S'], [18, 19, 21, 'Movie night', 'X'], [18, 20, 22, 'Pickleball social', 'C'],
      [19, 9, 12, 'Food bank sorting shift', 'S'], [19, 19, 20.5, 'Trivia night', 'H'],
      [20, 8, 12, 'Canyon cleanup', 'F'], [20, 13, 16, 'Rescue mission meal service', 'S'],
      // Later: through May, with the 3-day retreat (Mar 26 to 28) and an all-day event (Sat, Apr 10)
      [21, 18, 19.5, 'Chapter meeting', 'S'], [22, 16, 18, 'Resume workshop', 'K'], [23, 18, 20, 'Coffee with alumni', 'F'], [24, 9, 12, 'Toy drive sorting', 'S'], [25, 19, 21, 'Potluck', 'F'],
      [26, 0, 24, 'Spring getaway in Julian', 'S', 3], [28, 18, 19.5, 'Chapter meeting', 'S'], [30, 16, 17.5, 'Refugee tutoring', 'K'], [31, 9, 12, 'Kayak cleanup on the bay', 'X'],
      [33, 10, 12, 'Relay for Life setup', 'F'], [34, 18, 20, 'Fellowship hike', 'S'], [35, 18, 19.5, 'Chapter meeting', 'S'], [37, 9, 12, 'Habitat build day', 'F'], [38, 19, 21, 'Trivia night', 'C'],
      [40, 0, 24, 'Service day of action', 'S', 1], [42, 18, 19.5, 'Chapter meeting', 'S'], [44, 9, 12, 'Reef cleanup at La Jolla Cove', 'F'], [46, 14, 16, 'Retirement home visit', 'S'], [47, 18, 20, 'Big–little dinner', 'W'],
      [49, 18, 19.5, 'Chapter meeting', 'S'], [51, 17, 19, 'Senior center bingo', 'F'], [54, 9, 12, 'Food bank sorting shift', 'X'], [56, 18, 19.5, 'Chapter meeting', 'S'], [58, 11, 13, 'Recruitment table on the Walk', 'F'],
      [61, 7, 11, 'Rest stop at the marathon', 'H'], [63, 18, 19.5, 'Chapter meeting', 'X'], [65, 19, 21, 'Research night at the library', 'F'], [68, 9, 12, 'Campus garden workday', 'C'], [70, 18, 19.5, 'Chapter meeting', 'X'],
      [72, 16, 18, 'Animal shelter walk', 'F'], [75, 9, 13, 'Beach cleanup at Ocean Beach', 'F'], [77, 18, 19.5, 'Chapter meeting', 'X'], [80, 12, 14, 'Officer Q&A', 'F'], [84, 18, 19.5, 'Chapter meeting', 'C'],
      [86, 9, 12, 'Canyon cleanup', 'F'], [89, 19, 21, 'Movie night', 'F'], [91, 18, 19.5, 'Chapter meeting', 'X']
    ];
    var r = rng(11), events = [], past = [], cal = [], ids = {};
    spec.forEach(function (x, n) {
      var d = x[0], s = x[1], e = x[2], t = x[3], role = x[4], days = x[5] || 1, c = calOf(t), allDay = days > 1 || (s === 0 && e === 24);
      var id = 'b' + n, pl = PLACES[n % PLACES.length], cap = [10, 12, 15, 20, 24, 30, 40][n % 7], signed = Math.min(cap - 1, Math.round(cap * (0.3 + r() * 0.6)));
      if (role === 'X') signed = cap;
      var credit = CREDIT[c] ? [CREDIT[c](Math.max(1, Math.round(e - s)))] : [];
      var ev = { id: id, title: t, date: days > 1 ? day(d) + ' – ' + day(d + days - 1) : day(d), time: allDay ? 'All day' : span(s, e), week: d <= 20 ? 'This week' : 'Later', credit: credit, signed: signed, cap: cap,
        lock: day(Math.max(d - 1, 1)) + ' at 5:00 PM', my: role === 'S' ? 'signed' : role === 'W' ? 'waiting' : role === 'H' ? 'held' : 'none', org: ['pr', 'hp', 'df', 'am', 'mc'][n % 5], chair: ['jl', 'gl', 'nw', 'mb', 'sg'][n % 5],
        place: pl[0], address: pl[1], cal: c + ' calendar' };
      if (role === 'X' || role === 'H' || role === 'W') { ev.signed = cap; ev.waiting = 2 + (n % 9); }
      if (role === 'H') ev.heldUntil = '10:00 AM ' + day(Math.max(16, d - 1));
      if (role === 'W') ev.line = ['2nd', '5th', '9th'][n % 3];
      if (role === 'K') ev.clash = 'CS 210 lab, 4:00–5:50 PM';
      if (role === 'C') ev.cancelled = true;
      if (role === 'P' || role === 'Q') { ev.state = 'closed'; past.push(ev); } else events.push(ev);
      ids[id] = 1;
      for (var k = 0; k < days; k++) {
        var ce = { d: d + k, s: allDay ? 0 : s, e: allDay ? 24 : e, k: role === 'S' || role === 'P' ? 's' : 'c', t: t, id: id, cal: c, place: pl[0].replace(/, Room.*$/, '') };
        if (allDay) ce.allDay = true;
        if (role === 'H') { ce.k = 'c'; ce.held = true; }
        if (role === 'W') ce.waiting = true;
        if (role === 'X') ce.full = true;
        if (role === 'C') ce.cancelled = true;
        if (role === 'K') ce.clash = true;
        cal.push(ce);
      }
    });
    var lab = []; for (var dd = 2; dd <= 92; dd++) { var w = new Date(Date.UTC(2027, 2, 1) + (dd - 1) * 864e5).getUTCDay(); if (w === 2 || w === 4) lab.push(dd); }
    var google = [{ days: lab, s: 16, e: 17.84, t: 'CS 210 lab', cal: 'CS classes' }, { days: [17], s: 7, e: 8, t: 'Dentist', cal: 'Personal' }, { days: [13, 27, 41, 55], s: 13, e: 17, t: 'Work shift', cal: 'Personal' },
      { days: [31], allDay: true, t: 'César Chávez Day', cal: 'Holidays in United States' }];
    return { events: events, past: past, calEvents: cal, googleEvents: google };
  });

  // Notifications: 250 over the last weeks, every kind, 140 unread (the bell says 99+); three held spots (only the newest Accept
  // is green); 50 load at a time; 3 more arrive while the member is scrolled down.
  define('busy', 'notifications', function (H) {
    var ev = H.val('events') || [], held = ev.filter(function (e) { return e.my === 'held'; }), signed = ev.filter(function (e) { return e.my === 'signed'; });
    var people = ['Diego Flores', 'Hannah Park', 'Priya Raman', 'Maya Chen', 'Aisha Mohammed', 'Jordan Lee'];
    var K = [
      function (i) { var e = signed[i % signed.length]; return { kind: 'events', icon: 'circle-check', html: 'You’re signed up for <b>' + e.title + '</b> on ' + e.date + '.', go: 'event:' + e.id }; },
      function (i) { var e = ev[(i * 3) % ev.length]; return { kind: 'events', icon: 'calendar-days', html: '<b>' + e.title + '</b> moved to ' + e.date + ', ' + e.time + '.', go: 'event:' + e.id }; },
      function (i) { return { kind: 'credit', icon: 'circle-check', html: 'Your attendance at <b>' + ['Chapter meeting', 'Park cleanup at Balboa', 'Senior center bingo'][i % 3] + '</b> was approved: ' + ['Chapter meetings 1', 'Service 3h', 'Service 2h'][i % 3] + '.', go: 'tasks' }; },
      function (i) { return { kind: 'credit', icon: 'circle-alert', html: 'You’re behind on <b>' + ['Service', 'Fellowship', 'Chapter meetings'][i % 3] + '</b>.', go: 'tasks' }; },
      function (i) { return { kind: 'tasks', icon: 'list-checks', html: 'New task: <b>' + ['Read the chapter bylaws', 'Update your emergency contact', 'Submit your service reflection', 'Sign the photo release'][i % 4] + '</b>, due Fri, Apr 2.', go: 'tasks', action: Math.floor(i / 10) % 2 ? 'task' : null, task: 't-b' + i }; },
      function (i) { return { kind: 'money', icon: 'wallet', html: '<b>' + ['Spring 2027 dues', 'Spring formal ticket', 'Late fee', 'Chapter hoodie'][i % 4] + '</b> of $' + [85, 40, 10, 35][i % 4] + '.00 is due ' + ['Fri, Mar 19', 'Fri, Mar 26'][i % 2] + '.', go: 'owe' }; },
      function (i) { return { kind: 'ann', icon: 'megaphone', html: '<b>' + people[i % 6] + '</b> posted an announcement.', go: 'announcements', prio: i % 5 === 0 ? 'important' : null }; },
      function (i) { return { kind: 'blog', icon: 'newspaper', html: 'New blog post: <b>' + ['Beach cleanup recap', 'Spotlight: our PNM class', 'What we learned at the retreat'][i % 3] + '</b> by ' + people[(i + 2) % 6] + '.', go: 'blog' }; },
      function (i) { return { kind: 'members', icon: 'user-plus', html: '<b>' + people[(i + 1) % 6] + '</b> accepted your invitation and joined HQ.', go: 'roster' }; },
      function () { return { kind: 'system', icon: 'gauge', html: 'HQ is running low on database time this month.', go: 'home' }; }
    ];
    var out = [], WHEN_TODAY = ['Just now', '4m ago', '12m ago', '25m ago', '40m ago', '1h ago', '2h ago', '3h ago', '5h ago', '7h ago'];
    held.forEach(function (e, i) { out.push({ id: 'nb-spot' + i, kind: 'events', icon: 'clock', html: 'A spot opened for you at <b>' + e.title + '</b>. Accept it by ' + e.heldUntil + '.', action: 'spot', event: e.id, go: 'event:' + e.id }); });
    for (var i = 0; out.length < 250; i++) { var n = K[i % K.length](i); n.id = 'nb' + i; out.push(n); }
    out.forEach(function (n, j) {
      var dayN = 15 - Math.floor(j / 12); // about 12 a day
      n.when = j < 10 ? WHEN_TODAY[j] : dayN >= 15 ? (j % 9 + 1) + 'h ago' : day(dayN);
      n.day = dayN >= 15 ? 'Today' : dayN === 14 ? 'Yesterday' : 'Older';
      n.unread = j < 140;
      if (!n.action) delete n.action;
    });
    // Three newest held spots go first, newest at the top: only that one's Accept is green.
    var incoming = [0, 1, 2].map(function (k) { return { id: 'nb-new' + k, kind: 'ann', icon: 'megaphone', html: '<b>' + people[k] + '</b> posted an announcement.', when: 'Just now', day: 'Today', unread: true, go: 'announcements' }; });
    return { notifications: out, unread: 140, 'notifications.page': 50, 'notifications.incoming': incoming };
  });

  // Announcements: 40 posted (3 pop-ups, 4 live banners, one announcement with both), 5 scheduled. The pop-up window opens on switching.
  define('busy', 'announcements', function (H) {
    var who = ['df', 'hp', 'pr', 'mc', 'am', 'jl', 'ak'];
    var TXT = ['Sunday’s chapter meeting moves to Room 220 in the student union. Same time, 6:00 PM.', 'Spring formal tickets are on sale until Fri, Mar 26. Pay for yours on What I owe.', 'Food bank shifts are back every Saturday this term. Sign up on Events.',
      'Big–little reveal is Friday at 7:00 PM. Bring a snack to share.', 'The service hour form closes at midnight on the last day of the term.', 'Photos from the beach cleanup are in Shared files.', 'Interview slots for PNMs open Monday at noon.',
      'Leadership workshop sign-ups close Thursday. Six spots left.', 'Please update your emergency contact on your profile before the retreat.', 'The exec board is looking for a new Historian. Ask Diego if you’re interested.'];
    var when = function (i) { return i < 2 ? (i + 1) + 'h ago' : i < 4 ? 'Yesterday' : day(Math.max(1, 14 - Math.floor(i / 3))); };
    var list = [];
    for (var i = 0; i < 40; i++) list.push({ who: who[i % who.length], when: when(i), aud: ['Everyone', 'Actives', 'Actives, PNMs', 'PNMs'][i % 4], text: TXT[i % TXT.length] + (i >= TXT.length ? ' (' + (Math.floor(i / TXT.length) + 1) + ')' : '') });
    // Banners (latest first: 1 of 4): urgent, warning, notice, notice. Pop-ups: 3. List 0 has both a banner and a pop-up.
    list[0].banner = 'urgent'; list[0].popup = 'Chapter meeting moves to Room 220'; list[0].bnText = 'Sunday’s chapter meeting moves to Room 220 in the student union.';
    list[1].banner = 'warning'; list[1].important = true;
    list[2].popup = 'Formal tickets: last week to buy'; list[2].img = { h: 220, alt: 'Spring formal flyer' };
    list[3].banner = 'notice';
    list[5].popup = 'New: food bank shifts every Saturday';
    list[6].banner = 'notice';
    list[8].important = true;
    var sched = [0, 1, 2, 3, 4].map(function (k) { return { who: who[k], when: 'Posts ' + day(19 + k * 3) + ', 9:00 AM', aud: 'Everyone', banner: k === 1 ? 'notice' : null, popup: k === 3 ? 'Retreat packing list' : null, text: TXT[(k + 3) % TXT.length] }; });
    return { announcements: list, annMore: [], annScheduled: sched, 'popups.open': true };
  });

  // Home: 12 requirements, 15 open tasks, 6 things owed.
  define('busy', 'home', function () {
    var R = [['Service', 'behind', 40, '6h of 15h'], ['Fellowship', 'pace', 50, '3 of 6 events'], ['Leadership', 'pace', 50, '1 of 2 events'], ['Chapter meetings', 'behind', 22, '2 of 12 attended'], ['Interviews', 'pace', 60, '3 of 5 interviews'],
      ['Fundraising', 'cant', 10, '$20 of $200'], ['Big–little events', 'pace', 75, '3 of 4 events'], ['Committee meetings', 'behind', 30, '3 of 10 attended'], ['Study hours', 'pace', 55, '11h of 20h'], ['Campus service', 'met', 100, '5h of 5h'],
      ['Socials', 'pace', 67, '2 of 3 events'], ['Workshops', 'behind', 0, '0 of 2 workshops']];
    var progress = R.map(function (x) { var st = x[1]; return { name: x[0], status: st, pct: x[2], done: x[3], need: st === 'behind' ? 'Needs more to be on pace' : st === 'cant' ? 'Can’t be met this term' : st === 'met' ? 'Done for this term' : 'On pace', aria: x[2] + '%, ' + (st === 'pace' ? 'on pace' : st === 'cant' ? 'can’t meet this term' : st) }; });
    var TT = ['Sign up for a spring interview slot', 'Pay spring dues', 'Submit attendance for Park cleanup at Balboa', 'Close Senior center bingo', 'Sign the risk waiver', 'Read the chapter bylaws', 'Spring transcript', 'Update your emergency contact',
      'Sign the photo release', 'Submit your service reflection', 'Bring a canned food item to chapter', 'RSVP for the spring formal', 'Pick a big–little family', 'Take the chapter survey', 'Upload your volunteer waiver'];
    var ST = ['overdue', 'due', 'none', 'none', 'waiting', 'none', 'none', 'sentback', 'due', 'none', 'overdue', 'none', 'due', 'none', 'none'];
    var todo = TT.map(function (t, i) { return { id: 't-b' + i, how: ['tick', 'auto', 'hq', 'form'][i % 4], title: t, meta: ST[i] === 'overdue' ? 'Was due Fri, Mar 12' : 'Due ' + day(17 + i * 2), st: ST[i] }; });
    var items = [{ t: 'Fall 2026 dues', lbl: ['danger', 'Overdue'], meta: 'Due Fri, Oct 16, 2026', metaShort: 'Fri, Oct 16, 2026', amt: '$85.00' }, { t: 'Late fee', meta: 'Fall 2026 dues not paid by Fri, Oct 23, 2026', amt: '$10.00' },
      { t: 'Spring 2027 dues', lbl: ['attention', 'Due soon'], meta: '$85.00 · Due Fri, Mar 19', metaShort: 'Fri, Mar 19', amt: '$85.00' }, { t: 'Spring formal ticket', meta: 'Due Fri, Mar 26', amt: '$40.00' },
      { t: 'Chapter hoodie, M', meta: 'Store order 1042 · Pay on Venmo', metaShort: 'Store order 1042', amt: '$35.00', link: true, go: 'store-order' }, { t: 'Retreat fee', meta: 'Due Fri, Mar 26', amt: '$60.00' }];
    return { progress: progress, 'tasks.todo': todo, 'owe.items': items, 'owe.total': '$315.00' };
  });

  /* ---------- New chapter: day one ---------- */
  define('new', 'everything', function () {
    return { members: [baseMember('ak')], others: [], counts: { Active: 1, 'Potential New Member': 0, Alum: 0 }, events: [], past: [], calEvents: [], googleEvents: [], notifications: [], unread: 0,
      announcements: [], annMore: [], annScheduled: [], progress: [], attendance: [], links: [], inSetup: true, 'setup.done': 0,
      'tasks.todo': [], 'owe.items': [], 'files.shared': [] };
  });

  /* ---------- Edge cases ---------- */
  var LONG_NAME = ['Maximiliana-Josefina', 'Okonkwo-Vandenbergh']; // 40 characters with the space, no photo, no pronouns
  define('edge', 'people', function () {
    // Search: a query that matches only an exec-board announcement this viewer can't read (no results, no "matches" line);
    // recent searches hold a typo and one with no results.
    return { 'search.q': 'zoom', 'search.recent': ['zoom', 'beach claenup', 'xylophone'], memberPatch: { ak: { first: LONG_NAME[0], last: LONG_NAME[1], pronouns: '', fullFirst: null }, pr: { first: 'Priya Lakshmi', last: 'Raman-Subramanian' } }, viewerOffExec: true, unread: 6 };
  });
  define('edge', 'events', function () {
    var T90 = 'Mission Bay shoreline cleanup, native dune replanting, and a picnic with a bay conservancy';
    var E = [
      // id, day, s, e, title, my, extra
      ['x1', 16, 9, 12, T90, 'none', { credit: ['Service 3h', 'Fellowship 1', 'Leadership 1'] }],
      ['x2', 16, 16, 18, 'Tutoring at Crawford High', 'waiting', { clash: 'CS 210 lab, 4:00–5:50 PM', line: '12th', credit: ['Service 2h'], waiting: 12, cal: 'Service', calFlags: { clash: true, waiting: true } }],
      ['x3', 17, 18, 20, 'Service fair: in person and online', 'none', { locs: [{ place: 'Aztec Student Union, Room 220', address: '6075 Aztec Walk, San Diego', note: 'Meet at the second-floor doors' }, { link: 'https://zoom.us/j/8812345678', kind: 'Zoom', note: 'For people joining online' }] }],
      ['x4', 18, 9, 12, 'Food bank sorting shift', 'none', { signed: 20, cap: 20, waiting: 12, calFlags: { full: true } }],
      ['x5', 18, 19, 20.5, 'Trivia night', 'held', { heldUntil: '10:00 AM Thu, Mar 18', calFlags: { held: true } }],
      ['x6', 19, 18, 19.5, 'Chapter meeting', 'signed', { credit: ['Chapter meetings 1'], signed: 100, cap: 120, cal: 'Chapter meetings' }],
      ['x7', 15, 8, 10, 'Coffee with alumni', 'checkedin', { ciAt: '8:02 AM', credit: ['Fellowship 1'], cal: 'Fellowship' }],
      ['x8', 20, 20, 22, 'Bowling social', 'none', { cancelled: true, credit: ['Fellowship 1'], cal: 'Socials', calFlags: { cancelled: true } }],
      ['x9', 22, 17, 18, 'Officer Q&A (counts, no credit)', 'none', { credit: ['Chapter meetings 0'], cal: 'Chapter meetings' }],
      ['x10', 18, 16, 17, 'Library book sale setup', 'none', { clash: 'CS 210 lab, 4:00–5:50 PM', calFlags: { clash: true } }],
      ['x11', 25, 14, 17, 'Beach cleanup at Mission Bay', 'none', { changed: true }],
      ['x12', 23, 10, 11, 'Leadership workshop', 'none', { signed: 0, cap: 20, credit: ['Leadership 1'], cal: 'Leadership' }]
    ];
    var events = [], cal = [];
    E.forEach(function (x) {
      var o = x[6] || {}, c = o.cal || 'Service';
      var ev = { id: x[0], title: x[4], date: day(x[1]), time: span(x[2], x[3]), week: 'This week', credit: o.credit || ['Service ' + Math.round(x[3] - x[2]) + 'h'], signed: o.signed != null ? o.signed : 6, cap: o.cap || 20,
        lock: day(x[1] - 1) + ' at 5:00 PM', my: x[5], org: 'pr', chair: 'ak', place: 'De Anza Cove, Mission Bay', address: '3000 N Mission Bay Dr, San Diego', cal: c + ' calendar' };
      ['clash', 'line', 'waiting', 'heldUntil', 'locs', 'ciAt', 'cancelled', 'changed'].forEach(function (k) { if (o[k] != null) ev[k] = o[k]; });
      if (o.locs) { ev.place = o.locs[0].place; ev.address = o.locs[0].address; }
      if (x[5] === 'waiting') ev.signed = ev.cap;
      events.push(ev);
      var ce = { d: x[1], s: x[2], e: x[3], k: x[5] === 'signed' || x[5] === 'checkedin' ? 's' : 'c', t: x[4], id: x[0], cal: c, place: ev.place };
      for (var k2 in o.calFlags || {}) ce[k2] = o.calFlags[k2];
      cal.push(ce);
    });
    var past = [{ id: 'xp1', title: 'Park cleanup at Balboa', date: day(6), time: '9:00 AM–12:00 PM', credit: ['Service 3h'], signed: 15, cap: 15, state: 'closed', org: 'pr', chair: 'jl' }];
    cal.push({ d: 6, s: 9, e: 12, k: 's', t: 'Park cleanup at Balboa', id: 'xp1', cal: 'Service', place: 'Balboa Park' });
    return { events: events, past: past, calEvents: cal };
  });
  define('edge', 'notifications', function () {
    var N = [
      { id: 'nx-del', kind: 'events', icon: 'trash-2', html: '<b>Beach cleanup at Mission Bay</b> on Thu, Mar 18 was deleted. You’re no longer signed up.', when: '10m ago', day: 'Today', unread: true, nolink: true },
      { id: 'nx-spot', kind: 'events', icon: 'clock', html: 'A spot opened for you at <b>Trivia night</b>. Accept it by 10:00 AM Thu, Mar 18.', when: '1h ago', day: 'Today', unread: true, go: 'event:x5', action: 'spot', event: 'x5' },
      { id: 'nx-long', kind: 'ann', icon: 'megaphone', html: '<b>Priya Lakshmi Raman-Subramanian</b> posted an important announcement: Everyone driving to a service event this term needs their license, insurance and the signed carpool waiver on file by Friday.', when: '2h ago', day: 'Today', unread: true, go: 'announcements', prio: 'important', popup: true },
      { id: 'nx-title', kind: 'events', icon: 'circle-check', html: 'You’re signed up for <b>Mission Bay shoreline cleanup, native dune replanting, and a picnic with a bay conservancy</b> on Tue, Mar 16.', when: '3h ago', day: 'Today', unread: true, go: 'event:x1' },
      { id: 'nx-task', kind: 'tasks', icon: 'list-checks', html: 'New task: <b>Read the chapter bylaws</b>, due Fri, Apr 2.', when: '5h ago', day: 'Today', unread: true, go: 'tasks', action: 'task', task: 't-bylaws' },
      { id: 'nx-over', kind: 'tasks', icon: 'circle-alert', html: '<b>Submit your fall transcript</b> was due Fri, Feb 12, 30 days ago.', when: 'Sun, Mar 14', day: 'Yesterday', unread: true, go: 'tasks' },
      { id: 'nx-money', kind: 'money', icon: 'wallet', html: '<b>Spring 2027 dues, late fees and the formal ticket</b> of $1,285.00 are due Fri, Mar 19.', when: 'Sun, Mar 14', day: 'Yesterday', unread: true, go: 'owe' },
      { id: 'nx-url', kind: 'blog', icon: 'newspaper', html: 'New blog post: <b>Thecarpoolspreadsheetisathttps://docs.google.com/spreadsheets/d/carpools-spring-2027</b> by Jordan Lee.', when: 'Sat, Mar 13', day: 'Older', unread: false, go: 'blog' },
      { id: 'nx-sys', kind: 'system', icon: 'gauge', html: 'HQ is out of database time for March. Pages may be slow until Apr 1.', when: 'Fri, Mar 12', day: 'Older', unread: false, go: 'home' }
    ];
    return { notifications: N };
  });
  define('edge', 'announcements', function () {
    var LONG = 'Everyone driving to a service event this term needs three things on file before they can drive in a carpool: a photo of their driver’s license, a photo of their insurance card that shows their name, and the signed carpool waiver from Shared files. ' +
      'Add the photos on your profile under Driving. The waiver is a Google Form; it takes two minutes. If you don’t drive, you don’t need any of this, but please still read the riders’ section of the waiver, because it covers what happens if a carpool is late or cancelled. ' +
      'Drivers who haven’t added these by Fri, Mar 19 at midnight will be taken off the driver list for every carpool after that date, and riders in their cars will be asked to find another ride. We know it’s a lot. Ask Priya or Diego if anything is unclear, and thank you for keeping everyone safe on the road.';
    var B120 = 'Sunday’s chapter meeting moves to Room 220 in the student union, same time 6:00 PM, and dinner is provided once it ends.';
    var list = [
      { who: 'pr', when: '1h ago', aud: 'Everyone', important: true, popup: 'License, insurance and the carpool waiver by Friday, or you can’t drive in a carpool after that', text: LONG },
      { who: 'df', when: '2h ago', aud: 'Actives, PNMs', banner: 'urgent', bnText: B120, text: B120 + ' Bring your laptop for the budget vote.' },
      { who: 'df', when: '3h ago', aud: 'Executive board', exec: true, banner: 'warning', popup: 'Exec only: budget vote tonight', text: 'Tonight’s exec meeting moves to 8:00 PM, on Zoom. Only the executive board should see this.' },
      { who: 'hp', when: 'Yesterday', aud: 'Everyone', popup: 'Spring formal flyer', img: { h: 420, alt: 'Spring formal flyer' }, text: 'Spring formal tickets are on sale until Fri, Mar 26.' },
      { who: 'mc', when: 'Mon, Mar 1', aud: 'Everyone', popup: 'Winter dues reminder', popEnded: true, text: 'Winter dues were due Mon, Mar 1. This pop-up’s window ended, so it never shows.' },
      { who: 'jl', when: 'Sun, Mar 7', aud: 'Everyone', text: 'Photos: https://drive.google.com/drive/folders/1aB2cD3eF4gH5iJ6kL7mN8oP9qR0sT1uV2wX3yZ4-beach-cleanup-photos-spring-2027' }
    ];
    return { announcements: list, annMore: [], annScheduled: [{ who: 'ak', when: 'Posts today, 10:45 AM', aud: 'Everyone', banner: 'notice', text: 'Chapter photo at 6:00 PM before the meeting. Wear letters.' }], 'popups.open': true };
  });
  define('edge', 'eventForm', function () {
    // Every validation error at once: no title, the end before the start, a series that ends before it starts, check-in open
    // under 30 minutes, someone who can't see the event allowed to sign up, linked shares that don't add up. Nobody has
    // connected Google Calendar, so Find a time shows its empty state.
    return { 'eventForm.st': { errors: true, rep: 'week', seriesErr: true, checkErr: true, signup: 'some', audErr: true, linkErr: true, parts: 3, nobodyConnected: true } };
  });

  return { SETS: SETS, define: define, get: get, has: has, apply: apply, active: function () { return active; }, fromAddress: fromAddress, H: H };
})();
