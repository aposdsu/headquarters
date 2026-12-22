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
     TD.typical(key)           Typical's own value of a DATA key while another set is on.
     TD.fromAddress()          The set the address asks for (?data=… in the query or after the hash), or null.
     H (the helper passed to each area): H.rng(seed) a seeded random (0..1) so sets never change between reloads;
       H.person(i) a made-up person; H.day(d) 'Tue, Mar 16' for a day number (1 = Mon, Mar 1, 2027; 32 = Apr 1, as
       calendar.js counts); H.time(h) '2:00 PM'; H.span(s, e) '2:00–5:00 PM'; H.val(key) a value an earlier area set.

   KEYS THE SCREENS READ (add yours here)
     DATA keys: members, others, counts, me's record (memberPatch: { id: {fields} }), events, past, calEvents, googleEvents,
       notifications, announcements, annMore, annScheduled, progress, chapter, plus:
       unread (the bell's starting count), viewerOffExec (the viewer isn't on the executive board, so exec-only
       announcements are hidden), inSetup (setup isn't finished: the admin's home shows the setup box).
     Files and the blog (comms.js, admin.js, blog.js): files.shared (Shared files' list), stored.files / stored.kinds (Stored files'
       records and By kind, as admin.js's SF_FILES and SF_KINDS), stored.extra (records added in front of Typical's), stored.meter
       ({ fig, pct, norec }: the System page's File storage; from 80% it says Near the limit), blog.older (the feed's next batch),
       blog.months (the archive), blog.extra ({ id: { tags, views, likes, edited } }), blog.comments ({ id: [comments] }), blog.coff
       ({ id: true }: comments off), blog.featured (a post id), blog.per (the endless feed's batch size), blog.sched (scheduled posts in Your drafts). DATA keys blog, blogCats.
     Requirements, tasks and money (requirements.js, money.js): reqs.list (the officer's Requirements list, as REQS), req.stats
       ({ members, behind, met, credits, week }: Service's figures; members 0 is "No one owes Service"), req.prog (its progress rows,
       as PROG), req.credit (its Credit tab, as CREDIT), tasks.done / tasks.closed / tasks.managing (the other Tasks tabs), taskMembers
       ({ rows, counts: { all, overdue, waiting, done } }: Who's done), lb.reqs (the boards; none: no requirements yet), reqForm.st /
       reqForm.edit (the requirement form's starting state: typed { type: text }, capTyped, errors), owe.hist / owe.due (What I owe's
       History and Due dates), money.owers (Who owes what, as OWERS), money.counts ({ paid, all }), money.sum (its summary column),
       money.none (nothing set up: every Money tab's empty state), money.paidFull. DATA key calColors (Busy's 12 requirements).
     Dotted keys: tasks.todo (requirements.js), owe.items / owe.total (money.js), files.shared (comms.js),
       setup.done (milestone1.js, the home setup box), notifications.page (notifications shown before "load more"),
       notifications.incoming (arrive while scrolled), search.q (the Search page's starting query),
       eventForm.st (the event form's starting state), popups.open (the pop-up
       window opens on switching to the set; ?popups=seen on the address skips it, for screenshots).
       Members (screens.js roster, members.js, familytree.js): roster.people, members.table, members.total, members.email,
       members.bounce, members.missing, members.invites, members.removed, members.choices, members.values, tree.big,
       tree.big2, tree.fams, tree.nofam (see their section below). A member's record may carry positions: [[position, group]].
     Reports (remaining.js): reports.card (the report card's figures), reports.saved (Custom reports' saved list). */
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
  var SET_NAMES = { typical: 'typical', busy: 'busy', new: 'new', edge: 'edge' };
  function fromAddress() {
    var m = /[?&]data=(typical|busy|new|edge)\b/.exec((location.search || '') + '&' + (location.hash || '').replace(/^[^?]*\?/, ''));
    return m ? SET_NAMES[m[1]] || null : null; // the set's own name, never the address's text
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
    var TXT = ['Sunday’s chapter meeting moves to Room 220 in the student union. Same time, 6:00 PM.', 'Spring formal tickets are on sale until Fri, Mar 26. What I owe says how to pay for yours.', 'Food bank shifts are back every Saturday this term. Sign up on Events.',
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
    var TT = ['Sign up for a spring interview slot', 'Pay Spring 2027 dues', 'Submit attendance for Park cleanup at Balboa', 'Close Senior center bingo', 'Sign the risk waiver', 'Read the chapter bylaws', 'Spring transcript', 'Update your emergency contact',
      'Sign the photo release', 'Submit your service reflection', 'Bring a canned food item to chapter', 'RSVP for the spring formal', 'Pick a big–little family', 'Take the chapter survey', 'Upload your volunteer waiver'];
    var ST = ['overdue', 'due', 'none', 'none', 'waiting', 'none', 'none', 'sentback', 'due', 'none', 'overdue', 'none', 'due', 'none', 'none'];
    var todo = TT.map(function (t, i) { return { id: 't-b' + i, how: ['tick', 'auto', 'app', 'form'][i % 4], title: t, meta: ST[i] === 'overdue' ? 'Was due Fri, Mar 12' : 'Due ' + day(17 + i * 2), st: ST[i] }; });
    var items = [{ t: 'Fall 2026 dues', lbl: ['danger', 'Overdue'], meta: 'Due Fri, Oct 16, 2026', metaShort: 'Fri, Oct 16, 2026', amt: '$85.00' }, { t: 'Late fee', lbl: ['danger', 'Overdue'], meta: 'Fall 2026 dues not paid by Fri, Oct 23, 2026', metaShort: 'Fall 2026 dues', amt: '$10.00' },
      { t: 'Spring 2027 dues', lbl: ['attention', 'Due soon'], meta: '$85.00 · Due Fri, Mar 19', metaShort: 'Fri, Mar 19', amt: '$85.00' }, { t: 'Spring formal ticket', meta: '$40.00 · $20.00 paid · Due Fri, Mar 26', amt: '$20.00' },
      { t: 'Chapter hoodie, M', meta: 'Store order 1042 · Pay on Venmo', metaShort: 'Store order 1042', amt: '$35.00', link: true, go: 'store-order' }, { t: 'Retreat fee', meta: 'Due Fri, Mar 26', amt: '$60.00' }];
    return { progress: progress, 'tasks.todo': todo, 'owe.items': items, 'owe.total': '$295.00' };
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
    // Search: a query that matches only an exec-board announcement this viewer can't read (no results, no "matches" line).
    return { 'search.q': 'zoom', memberPatch: { ak: { first: LONG_NAME[0], last: LONG_NAME[1], pronouns: '', fullFirst: null }, pr: { first: 'Priya Lakshmi', last: 'Raman-Subramanian' } }, viewerOffExec: true, unread: 6 };
  });
  define('edge', 'events', function () {
    var T90 = 'Mission Bay shoreline cleanup, native dune replanting, and a picnic with a bay conservancy';
    var E = [
      // id, day, s, e, title, my, extra
      ['x1', 16, 9, 12, T90, 'none', { credit: ['Service 3h', 'Fellowship 1', 'Leadership 1'] }],
      ['x2', 16, 16, 18, 'Tutoring at Crawford High', 'waiting', { clash: 'CS 210 lab, 4:00–5:50 PM', line: '12th', credit: ['Service 2h'], waiting: 12, cal: 'Service', calFlags: { clash: true, waiting: true } }],
      ['x3', 17, 18, 20, 'Service fair: in person and online', 'none', { locs: [{ place: 'Aztec Student Union, Room 220', address: '6075 Aztec Walk, San Diego', note: 'Meet at the second-floor doors' }, { link: 'https://zoom.us/j/8812345678', kind: 'Zoom', note: 'For people joining online' }] }],
      ['x4', 18, 9, 12, 'Food bank sorting shift', 'none', { signed: 20, cap: 20, waiting: 12, calFlags: { full: true } }],
      ['x5', 18, 19, 20.5, 'Trivia night', 'held', { heldUntil: '6:15 PM Mon, Mar 15', calFlags: { held: true } }],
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
      { id: 'nx-spot', kind: 'events', icon: 'clock', html: 'A spot opened for you at <b>Trivia night</b>. Accept it by 6:15 PM Mon, Mar 15.', when: '1h ago', day: 'Today', unread: true, go: 'event:x5', action: 'spot', event: 'x5' },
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
    // under 30 minutes, someone who can't see the event allowed to sign up. Nobody has
    // connected Google Calendar, so Find a time shows its empty state.
    return { 'eventForm.st': { errors: true, rep: 'week', seriesErr: true, checkErr: true, signup: 'some', audErr: true, parts: 3, nobodyConnected: true } };
  });

  /* =====================================================================================================
     PHASE 2: members, requirements and money, files and the blog, forms. Each area adds its defines in its section.
     ===================================================================================================== */
  /* ---------- Members, the officer table, the family tree, profiles ----------
     roster.people (the directory's whole chapter), members.table (the officer table's rows: [id, status, position, last signed
     in, two-step, owes, service minutes]), members.total, members.email / .bounce / .missing, members.invites, members.removed,
     members.choices (who a member lets see a field), members.values (About values), tree.big / .big2 / .fams / .nofam. */
  function countsOf(list) { var c = { Active: 0, 'Potential New Member': 0, Alum: 0 }; list.forEach(function (m) { if (c[m.type] != null) c[m.type]++; }); return c; }
  var MB = function () { return window.MB_BASE ? window.MB_BASE() : { table: [], email: {}, bounce: {}, missing: {}, invites: [], removed: [], choices: {} }; };
  var TREE = function () { return window.FAMTREE && window.FAMTREE.base ? window.FAMTREE.base() : { big: {}, big2: {}, fams: [], nofam: [] }; };
  var copy = function (o) { var x = {}; for (var k in o) x[k] = o[k]; return x; };
  // Busy: the 600 in the directory and the officer table, 50 to a page; 40 invitations, 12 removed.
  define('busy', 'members', function (H, base) {
    var r = rng(41), people = base.members.concat(H.val('others') || []), table = [], bounce = {}, missing = {};
    people.forEach(function (p, i) {
      var st = p.type === 'Alum' ? 'Alumni' : p.type, pnm = st === 'Potential New Member', x = r();
      var last = pnm && x < 0.2 ? 'Not joined yet' : x < 0.26 ? 'Never' : (x < 0.6 ? 'Feb ' : 'Mar ') + (1 + Math.floor(r() * 15));
      var req = pnm ? 600 : st === 'Alumni' ? 0 : 900;
      table.push([p.id, st, p.pos || '', last, r() < 0.45 ? 'On' : 'Off', [0, 0, 0, 0, 40, 60, 85, 120, 125][Math.floor(r() * 9)], req ? Math.round(r() * 1.2 * req / 15) * 15 : null]);
      if (i % 47 === 5) bounce[p.id] = 1;
      if (i % 29 === 7) missing[p.id] = i % 2 ? ['major'] : ['bday', 'major'];
    });
    var others = H.val('others') || [], ST = ['bounce', 'expired', 'none', 'none', 'waiting', 'waiting', 'waiting', 'accepted', 'accepted', 'expired'];
    var invites = others.filter(function (p) { return p.type === 'Potential New Member'; }).slice(0, 40).map(function (p, i) {
      var st = ST[i % ST.length], d = 1 + (i % 14);
      return { id: p.id, email: st === 'none' ? '' : p.email, st: st, when: st === 'bounce' ? 'Bounced Mar ' + (d + 1) : st === 'expired' ? 'Expired Mar ' + d : st === 'none' ? 'Imported Mar 8' : st === 'accepted' ? 'Accepted Mar ' + d : 'Sent Mar ' + d + ' · expires Mar ' + (d + 7),
        sent: st === 'none' ? '—' : 'Mar ' + d, exp: st === 'none' ? '—' : st === 'expired' ? 'Expired Mar ' + d : st === 'accepted' ? 'Accepted Mar ' + d : 'Mar ' + (d + 7) };
    });
    var removed = others.filter(function (p) { return p.type === 'Alum'; }).slice(0, 12).map(function (p, i) { var d = 'Mar ' + (14 - i), by = ['Diego Flores', 'Maya Chen'][i % 2]; return i === 3 ? [p.id, 'Account deleted ' + d + ' by ' + by, d, by, true] : [p.id, 'Removed ' + d + ' by ' + by, d, by]; });
    return { 'roster.people': people, counts: countsOf(people), 'members.table': table, 'members.total': people.length, 'members.email': {}, 'members.bounce': bounce, 'members.missing': missing, 'members.invites': invites, 'members.removed': removed };
  });
  define('new', 'members', function () {
    return { 'members.table': [['ak', 'Active', 'Secretary', 'Mar 15', 'On', 0, null]], 'members.total': 1, 'members.email': {}, 'members.bounce': {}, 'members.missing': {}, 'members.invites': [], 'members.removed': [],
      'tree.big': {}, 'tree.big2': {}, 'tree.fams': [], 'tree.nofam': [] };
  });
  // Edge cases: accents and hyphens, a 41-character name, no pronouns, an email that bounces, every required field missing, a member
  // with bigs in two families (José), a line six generations deep (Ben Carter's, down to Thanh-Hương), a family of one (Lone Pine),
  // a member with 5 positions, every field hidden from others and very long About values (Wilhelmina).
  define('edge', 'members', function (H, base) {
    var mk = function (id, first, last, pron, type, cls, pos, x) { var o = { id: id, first: first, last: last, pronouns: pron, type: type, cls: cls, pos: pos || '', phone: '(619) 555-0' + (100 + id.charCodeAt(1)), email: (first + '.' + last).toLowerCase().normalize('NFD').replace(/[^a-z.\-]/g, '') + '@example.edu' }; for (var k in x || {}) o[k] = x[k]; return o; };
    var extra = [
      mk('xa', 'José', 'Ñúñez-García', '', 'Active', 'Fall 2024', '', { birthday: 'May 2' }),
      mk('xb', 'Zoë', 'O’Connor-Łukasiewicz', 'she/her', 'Potential New Member', 'Spring 2027', ''),
      mk('xd', 'Mai', 'Ng', '', 'Active', 'Spring 2025', '', { phone: '', email: '' }),
      mk('xe', 'Thanh-Hương', 'Lê-Nguyễn', 'they/them', 'Potential New Member', 'Spring 2027', '', { birthday: 'January 30' }),
      mk('xh', 'Wilhelmina', 'Featherstonehaugh-Cholmondeley', 'she/her', 'Active', 'Fall 2023', 'Historian', { birthday: 'February 29', email: 'wilhelmina.featherstonehaugh-cholmondeley.alumni-relations@students.sdsu-example.edu',
        positions: [['Historian', 'Executive board'], ['VP Fellowship', 'Executive board'], ['Fundraising chair', 'Fundraising committee'], ['Big–little coordinator', 'Fellowship committee'], ['Webmaster', 'Communications committee']] }),
      mk('xs', 'Ifeoma', 'Adébáyọ̀-Okonkwo', 'she/her', 'Alum', 'Fall 2020', '', { birthday: 'August 8' })
    ];
    var members = base.members.concat(extra), mb = MB(), t = TREE();
    var table = mb.table.concat([['ak', 'Active', 'Secretary', 'Mar 15', 'On', 0, 840], ['xa', 'Active', '', 'Mar 3', 'Off', 40, 300], ['xb', 'Potential New Member', '', 'Not joined yet', 'Off', 120, 0], ['xd', 'Active', '', 'Never', 'Off', 0, 0],
      ['xe', 'Potential New Member', '', 'Mar 14', 'Off', 0, 120], ['xh', 'Active', 'Historian', 'Mar 15', 'On', 1285, 1350], ['xs', 'Alumni', '', 'Jan 4', 'Off', 0, null]]);
    var email = copy(mb.email), bounce = copy(mb.bounce), missing = copy(mb.missing), choices = copy(mb.choices), big = copy(t.big), big2 = copy(t.big2);
    email.xa = 'jose.nunez-garcia@exmaple.edu'; email.xd = ''; bounce.xa = 1; bounce.xh = 1; missing.xd = ['email', 'phone', 'bday', 'major'];
    choices.xh = { pronouns: 'private', birthday: 'private', birthyear: 'private', address: 'private', grad: 'private', major: 'private', hometown: 'private' };
    big.xe = 'lp'; big.xa = 'f03'; big2.xa = [['ns', 'official']];
    var xr = mk('xr', 'Anastasiya-Konstantina', 'Vasquez-Wojciechowski', 'she/her', 'Alum', 'Spring 2022', '');
    return { members: members, others: (base.others || []).concat([xr]), counts: countsOf(members), 'members.table': table, 'members.total': table.length, 'members.email': email, 'members.bounce': bounce, 'members.missing': missing,
      'members.invites': [{ id: 'xh', email: 'wilhelmina.featherstonehaugh-cholmondeley.alumni-relations@students.sdsu-example.edu', st: 'bounce', when: 'Bounced Mar 14', sent: 'Mar 13', exp: 'Mar 20' },
        { id: 'xb', email: 'zoe.oconnor-lukasiewicz@example.edu', st: 'expired', when: 'Expired Mar 10', sent: 'Mar 3', exp: 'Expired Mar 10' }].concat(mb.invites),
      'members.removed': mb.removed.concat([['xr', 'Removed Mar 14 by Priya Lakshmi Raman-Subramanian', 'Mar 14', 'Priya Lakshmi Raman-Subramanian']]),
      'members.choices': choices, 'members.values': { xh: { major: 'Interdisciplinary studies in environmental engineering, public policy and Indigenous land stewardship', hometown: 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch',
        address: 'Apartment 4B, 12345 Rancho Bernardo Community Park Road North, San Diego, CA 92128-1234' } },
      'tree.big': big, 'tree.big2': big2, 'tree.fams': t.fams.concat([['Lone Pine', ['xs']]]), 'tree.nofam': t.nofam };
  });
  /* ---------- Requirements, tasks, money, leaderboards ---------- */
  function hm(mins) { var h = Math.floor(mins / 60), m = mins % 60; return h && m ? h + 'h ' + m + 'm' : m ? m + 'm' : h + 'h'; }
  function usd(v) { return (v < 0 ? '−' : '') + '$' + Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  // Busy: 12 requirements (Service owed by 476 members), 15 tasks to do and more in every tab, 60 members who owe, 6 things owed.
  define('busy', 'requirements', function (H, base) {
    var others = (H.val('others') || []).filter(function (m) { return m.type !== 'Alum'; }), r = H.rng(29);
    var cc = {}; for (var k in base.calColors) cc[k] = base.calColors[k];
    // Eight colors for twelve requirements: the last four share one with an earlier requirement.
    [['Fundraising', 'gray'], ['Big–little events', 'yellow'], ['Committee meetings', 'orange'], ['Study hours', 'blue'], ['Campus service', 'green'], ['Workshops', 'purple']].forEach(function (x) { cc[x[0]] = x[1]; });
    var L = [['Service', 'Hours', 'Potential New Member 10h, Active 15h', 'Up to 5h from outside events', 'Up to 5h', 188], ['Fellowship', 'Count', 'Potential New Member 4, Active 6', null, 'No cap', 143],
      ['Leadership', 'Count', 'Active 2', 'Up to 1 from outside events', 'Up to 1', 97], ['Chapter meetings', 'Percentage of events', 'Potential New Member 75%, Active 75%', 'Hand entry off', null, 121],
      ['Interviews', 'Count', 'Potential New Member 5', null, 'No cap', 22], ['Fundraising', 'Count', 'Active 1', null, 'No cap', 311], ['Big–little events', 'Count', 'Potential New Member 4, Active 4', null, 'No cap', 64],
      ['Committee meetings', 'Count', 'Active 10', null, 'No cap', 205], ['Study hours', 'Hours', 'Potential New Member 20h', 'Up to 20h from outside events', 'Up to 20h', 30], ['Campus service', 'Hours', 'Active 5h', 'Up to 5h from outside events', 'Up to 5h', 0],
      ['Socials', 'Count', 'Potential New Member 3, Active 3', null, 'No cap', 58], ['Workshops', 'Count', 'Active 2', null, 'No cap', 412]];
    var list = L.map(function (x) { return { k: x[0], kind: x[1], t: x[2], td: x[2].replace(/, /g, ' · '), cap: x[3] === 'Hand entry off' ? null : x[3], capD: x[4], blocked: x[3] === 'Hand entry off', behind: x[5] }; });
    // Service, least done first: the first 50 of the 476 who owe it.
    var prog = others.slice(0, 50).map(function (m, i) {
      var pnm = m.type === 'Potential New Member', of = pnm ? 600 : 900, done = Math.round(i * of * 0.012 / 15) * 15, pct = Math.round(done / of * 100);
      return [m.id, hm(done), pct, pnm ? '10h' : '15h', pnm ? '4h 23m' : '6h 34m', pct < 44 ? 'behind' : 'pace'];
    });
    var credit = others.slice(60, 72).map(function (m, i) {
      var hand = i % 3 === 1;
      return hand ? { id: m.id, amt: ['1h 30m', '2h', '45m'][i % 3], part: ['Community', 'Campus', 'Chapter'][i % 3], from: 'Added by Priya Raman', date: 'Mar ' + (15 - (i >> 1)), note: ['Tutoring at Hoover High, Mar 12', 'Shelving at Love Library, Mar 9', 'Habitat for Humanity build, Mar 13'][i % 3], hand: true }
        : { id: m.id, amt: ['3h', '2h', '4h'][i % 3], part: ['Community', 'Campus', 'Chapter'][i % 3], from: ['Red Cross blood drive', 'Park cleanup at Balboa', 'Senior center bingo'][i % 3], date: 'Mar ' + (15 - (i >> 1)) };
    });
    var done = ['Submit attendance for Chapter meeting', 'Update your contact details', 'Fall transcript', 'Sign the photo release', 'Pick a committee', 'Read the risk policy', 'RSVP for the winter retreat', 'Upload your volunteer waiver']
      .map(function (t, i) { return { id: 't-bd' + i, how: ['app', 'tick', 'form', 'tick'][i % 4], title: t, meta: 'Done ' + H.day(14 - i), st: 'done', go: i % 4 === 2 ? 'task-form' : i % 4 === 0 ? 'event:b0' : undefined }; });
    var closed = ['Fall service reflection', 'Fall chapter survey', 'Winter retreat carpool form'].map(function (t, i) { return { id: 't-bc' + i, how: i === 2 ? 'form' : 'tick', title: t, meta: 'Closed Fri, Dec ' + (18 - i), st: 'closed', go: i === 2 ? 'task-form' : undefined }; });
    var managing = [['Sign the risk waiver', 'Was due Fri, Mar 12 · For Actives, PNMs · 412 of 476 done', 'waiting', 'form'], ['Pay Spring 2027 dues', 'Due Fri, Mar 19 · For Actives, PNMs · 301 of 476 done', 'none', 'auto'], ['Read the chapter bylaws', 'Due Fri, Apr 2 · For PNMs · 18 of 64 done', 'none', 'tick'],
      ['Sign up for a spring interview slot', 'Was due Fri, Mar 12 · For PNMs · 51 of 64 done', 'overdue', 'tick'], ['Submit your service reflection', 'Due Fri, Apr 30 · For Actives · 0 of 412 done', 'none', 'form'],
      ['Update your emergency contact', 'Due Fri, Mar 19 · For everyone · 377 of 476 done', 'due', 'tick'], ['Take the chapter survey', 'Due Fri, May 7 · For everyone · 96 of 476 done', 'none', 'tick']]
      .map(function (x, i) { return { id: 'm-b' + i, how: x[3], title: x[0], meta: x[1], st: x[2], go: x[3] === 'auto' ? 'task-members-dues' : 'task-members' }; });
    var TMS = ['overdue', 'sentback', 'overdue', 'waiting', 'waiting', 'overdue', 'done', 'done', 'done', 'done', 'done', 'done'];
    var tmRows = others.slice(100, 100 + TMS.length).map(function (m, i) { return [m.id, TMS[i], TMS[i] === 'done' ? 'Mar ' + (3 + i) : null]; });
    // Who owes what: 60 members, largest first.
    var owers = others.slice(0, 60).map(function (m, i) {
      var pnm = m.type === 'Potential New Member', late = i < 9, dues = late ? 170 : pnm ? 120 : [85, 85, 45, 0][i % 4], fees = late ? 10 + (i % 2) * 40 : [40, 0, 10, 50][i % 4], store = [0, 35, 0, 28, 0][i % 5];
      return [m.id, pnm ? 'Potential New Member' : 'Active', dues, fees, store, late ? 'Fri, Oct 16, 2026' : i % 3 ? 'Fri, Mar 19' : 'Fri, Mar 26', late ? 'danger' : i % 3 ? 'attention' : ''];
    }).filter(function (x) { return x[2] + x[3] + x[4] > 0; }).sort(function (a, b) { return (b[2] + b[3] + b[4]) - (a[2] + a[3] + a[4]); });
    var sumOf = function (g) { return owers.reduce(function (a, x) { return a + g(x); }, 0); }, all = sumOf(function (x) { return x[2] + x[3] + x[4]; }), stores = sumOf(function (x) { return x[4]; }), earlier = 95 * owers.filter(function (x) { return x[6] === 'danger'; }).length, owed = all - stores - earlier, od = owers.filter(function (x) { return x[6] === 'danger'; });
    var hist = [{ t: 'Retreat fee', date: 'Wed, Mar 10', amt: '$60.00' }, { t: 'Spring formal ticket', date: 'Mon, Mar 8', amt: '$40.00', subs: [{ t: 'Payment', date: 'Fri, Mar 12', meta: 'Recorded by Maya Chen · Venmo', amt: '−$20.00' }] },
      { t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$85.00' }, { t: 'Late fee', date: 'Fri, Oct 23, 2026', meta: 'For Fall 2026 dues', amt: '$10.00' }];
    // Fundraising is a count (requirements have no dollar kind: DESIGN.md › The requirement form), so its row counts events.
    var progress = (H.val('progress') || []).map(function (p) { return p.name !== 'Fundraising' ? p : { name: 'Fundraising', status: 'cant', pct: 10, done: '1 of 10 events', need: 'Needs 9, only 2 left', aria: '10%, can’t meet this term' }; });
    list[5].t = 'Active 10'; list[5].td = 'Active 10';
    return { progress: progress, calColors: cc, 'reqs.list': list, 'lb.reqs': L.map(function (x) { return x[0]; }), 'lb.hours': ['Service', 'Study hours', 'Campus service'], 'req.stats': { members: 476, behind: 188, met: 61, credits: 1912, week: '412h 30m' }, 'req.prog': prog, 'req.credit': credit,
      'tasks.done': done, 'tasks.closed': closed, 'tasks.managing': managing, taskMembers: { rows: tmRows, counts: { all: 476, overdue: 41, waiting: 12, done: 380 } },
      'owe.hist': hist, 'owe.due': [['Fall 2026 dues', '<span class="ad-bad">Overdue</span>'], ['Late fee, Fall 2026', '<span class="ad-bad">Overdue</span>'], ['Spring 2027 dues', 'Fri, Mar 19'], ['Spring formal ticket', 'Fri, Mar 26'], ['Retreat fee', 'Fri, Mar 26']],
      'money.owers': owers, 'money.counts': { paid: 416, all: 476 }, 'money.paidFull': (476 - owers.filter(function (x) { return x[2] > 0; }).length) + ' of 476',
      'money.sum': { billed: '$44,620.00', paid: usd(44620 - owed), owed: usd(owed), earlier: usd(earlier), store: usd(stores), total: usd(all), due: [['Dues', 'Fri, Mar 19'], ['Spring formal ticket', 'Fri, Mar 26'], ['Retreat fee', 'Fri, Mar 26']], overdueN: String(od.length), overdue: usd(earlier) } };
  });
  // New chapter: nothing set up. No requirements (the Requirements list's empty state; Leaderboards has no boards), no tasks in any
  // tab, nothing owed and no history, and every Money tab empty.
  define('new', 'requirements', function () {
    return { 'reqs.list': [], 'req.stats': { members: 0, behind: 0, met: 0, credits: 0, week: '0h' }, 'req.prog': [], 'req.credit': [], 'tasks.done': [], 'tasks.closed': [], 'tasks.managing': [],
      taskMembers: { rows: [], counts: { all: 0, overdue: 0, waiting: 0, done: 0 } }, 'lb.reqs': [], 'owe.hist': [], 'owe.due': [], 'owe.total': '$0.00',
      'money.owers': [], 'money.counts': { paid: 1, all: 1 }, 'money.none': true, 'money.paidFull': '0 of 1', 'money.sum': { billed: '$0.00', paid: '$0.00', owed: '$0.00', due: [], overdueN: '0', overdue: '$0.00' } };
  });
  // Edge: met exactly, far over (150%), can't be met, a percentage at 0 of 12, a counter at 0, a 60-character name; every task label
  // at once, overdue by 30 days, a title with no spaces; amounts over $1,000 (HQ never records a credit: DESIGN.md › Money ›
  // Never more than owed); the requirement form with every error at once, and Edit Service with every duration format.
  define('edge', 'requirements', function (H, base) {
    var LONGREQ = 'Community service at partner organizations and campus events';
    var cc = {}; for (var k in base.calColors) cc[k] = base.calColors[k]; cc[LONGREQ] = 'gray'; cc['Fundraising'] = 'red';
    var progress = [
      { name: 'Service', status: 'met', pct: 100, done: '15h of 15h', need: 'Done for this term', aria: '100%, met' },
      { name: 'Fellowship', status: 'met', pct: 100, done: '9 of 6 events', need: 'Done for this term', aria: '150%, met' },
      { name: 'Fundraising', status: 'cant', pct: 10, done: '1 of 10 events', need: 'Needs 9, only 2 left', aria: '10%, can’t meet this term' },
      { name: 'Chapter meetings', status: 'cant', pct: 0, done: '0 of 12 attended', need: 'Needs 9, only 8 left', aria: '0%, can’t meet this term' },
      { name: LONGREQ, status: 'behind', pct: 4, done: '30m of 12h 30m', need: 'Needs 4h 50m to be on pace', aria: '4%, behind', signed: 16, signedTxt: '2h', more: '10h more to sign up for' },
      { name: 'Interviews', status: 'count', done: '0 this term' }
    ];
    var list = [{ k: 'Service', kind: 'Hours', t: 'Potential New Member 10h, Active 15h, Associate 15h, Alumni 1h 30m', td: 'Potential New Member 10h · Active 15h · Associate 15h · Alumni 1h 30m', cap: 'Up to 5h from outside events', capD: 'Up to 5h', behind: 0 },
      { k: LONGREQ, kind: 'Hours', t: 'Active 12h 30m', td: 'Active 12h 30m', cap: null, capD: 'No cap', behind: 1284 },
      { k: 'Fellowship', kind: 'Count', t: 'Potential New Member 6, Active 6', td: 'Potential New Member 6 · Active 6', cap: null, capD: 'No cap', behind: 0 },
      { k: 'Fundraising', kind: 'Count', t: 'Active 10', td: 'Active 10', cap: 'Up to 10 from outside events', capD: 'Up to 10', behind: 12 },
      { k: 'Chapter meetings', kind: 'Percentage of events', t: 'Potential New Member 100%, Active 100%', td: 'Potential New Member 100% · Active 100%', blocked: true, behind: 70 },
      { k: 'Interviews', kind: 'Counter only', t: 'Nothing required', td: '–', cap: null, capD: 'No cap', behind: 0 }];
    var prog = [['ak', '0h', 0, '15h', '6h 34m', 'behind'], ['nw', '2h', 13, '15h', '6h 34m', 'behind'], ['jl', '8h', 100, '8h', null, 'met', true], ['df', '15h', 100, '15h', null, 'met'], ['pr', '22h 30m', 150, '15h', null, 'met'], ['hp', '1,284h', 8560, '15h', null, 'met']];
    var credit = [{ id: 'pr', amt: '12h 30m', part: 'Community', from: 'Added by Priya Raman', date: 'Mar 15', note: 'Thecarpoolspreadsheetisathttps://docs.google.com/spreadsheets/d/carpools-spring-2027', hand: true, over: '0h counts · over the 5h cap' },
      { id: 'ak', amt: '45m', part: 'Campus', from: 'Mission Bay shoreline cleanup, native dune replanting, and a picnic with a bay conservancy', date: 'Mar 14' },
      { id: 'hp', amt: '1,280h', part: 'Chapter', from: 'Added by Diego Flores', date: 'Mar 13', note: 'Moved from the old spreadsheet. Every hour Hannah logged since Fall 2023, Community, Campus and Chapter together.', hand: true }];
    var todo = [
      { id: 't-e1', how: 'tick', title: 'Submit your fall transcript', meta: 'Was due Fri, Feb 12 · Closes Fri, May 14', st: 'overdue' },
      { id: 't-e2', how: 'form', title: 'Upload a photo of your driver’s license, your insurance card and the signed carpool waiver before the first service drive of the term', meta: 'Due Wed, Mar 17', st: 'due', go: 'task-form' },
      { id: 't-e3', how: 'form', title: 'Thecarpoolwaiverathttps://docs.google.com/forms/d/carpool-waiver-spring-2027', meta: 'Sent back Mon, Mar 15', st: 'sentback', go: 'task-form' },
      { id: 't-e4', how: 'form', title: 'Sign the risk waiver', meta: 'Sent Mon, Mar 8', st: 'waiting', go: 'task-form' },
      { id: 't-e5', how: 'app', title: 'Submit attendance for Mission Bay shoreline cleanup, native dune replanting, and a picnic with a bay conservancy', meta: 'Added by HQ · Ticks off when you submit attendance', st: 'none', go: 'event:x1' },
      { id: 't-e6', how: 'auto', title: 'Pay Spring 2027 dues', meta: 'Due Fri, Mar 19 · Ticks off when your dues are paid', st: 'due' },
      { id: 't-e7', how: 'tick', title: 'Read', meta: 'Due Fri, May 14', st: 'none' }
    ];
    var done = [{ id: 't-ed1', how: 'tick', title: 'Update your contact details', meta: 'Done Tue, Feb 2', st: 'done' }];
    var managing = [{ id: 'm-e1', how: 'tick', title: 'Read the chapter bylaws', meta: 'Due Fri, Apr 2 · For Actives, PNMs, Associates, Alumni, the executive board and 4 more · 0 of 1,284 done', st: 'none', go: 'task-members' }];
    var items = [{ t: 'Spring 2027 dues', lbl: ['danger', 'Overdue'], meta: '$1,285.00 · $85.00 paid · Due Fri, Mar 12', metaShort: 'Fri, Mar 12', amt: '$1,200.00' },
      { t: 'National convention registration, hotel share and bus seat to Indianapolis', lbl: ['attention', 'Due soon'], meta: '$2,450.00 · $1,000.00 paid · Due Fri, Mar 19', metaShort: 'Fri, Mar 19', amt: '$1,450.00' },
      { t: 'Late fee', lbl: ['danger', 'Overdue'], meta: 'Spring 2027 dues not paid by Fri, Mar 12', metaShort: 'Spring 2027 dues', amt: '$10.00' },
      { t: 'Chapter hoodie, XXXL', meta: 'Store order 10428 · Pay on Venmo', metaShort: 'Store order 10428', amt: '$35.00', link: true, go: 'store-order' }];
    var hist = [{ t: 'National convention registration, hotel share and bus seat to Indianapolis', date: 'Mon, Mar 1', amt: '$2,450.00', subs: [{ t: 'Payment', date: 'Mon, Mar 15', meta: 'Recorded by Maya Chen · Check 4471, from the scholarship fund for the national convention', amt: '−$1,000.00' }] },
      { t: 'Spring 2027 dues', date: 'Mon, Jan 25', meta: 'Actives', amt: '$1,325.00', subs: [{ t: 'Payment', date: 'Tue, Mar 2', meta: 'Recorded by Maya Chen · Cash', amt: '−$85.00' }, { t: 'Dues changed', date: 'Wed, Mar 10', meta: '$1,325.00 to $1,285.00', amt: '−$40.00' }] }];
    var owers = [['ak', 'Active', 1200, 1460, 35, 'Fri, Mar 12', 'danger'], ['pr', 'Active', 1285, 0, 0, 'Fri, Mar 12', 'danger'], ['nw', 'Active', 0, 0, 1180.5, 'Fri, Mar 26', ''], ['jl', 'Active', 0.01, 0, 0, 'Fri, Mar 19', 'attention'], ['lp', 'Potential New Member', 120, 40, 0, 'Fri, Mar 19', 'attention']];
    return { calColors: cc, progress: progress, 'reqs.list': list, 'lb.reqs': list.map(function (q) { return q.k; }), 'lb.hours': ['Service', LONGREQ], 'req.stats': { members: 1284, behind: 2, met: 1282, credits: 3, week: '1,293h 15m' }, 'req.prog': prog, 'req.credit': credit,
      'tasks.todo': todo, 'tasks.done': done, 'tasks.closed': [], 'tasks.managing': managing,
      taskMembers: { rows: [['ak', 'overdue', null], ['pr', 'sentback', null], ['nw', 'waiting', null], ['jl', 'done', 'Mar 4'], ['hp', 'done', 'Mar 5']], counts: { all: 1284, overdue: 1, waiting: 1, done: 1282 } },
      'owe.items': items, 'owe.total': '$2,695.00', 'owe.hist': hist, 'owe.due': [['Spring 2027 dues', '<span class="ad-bad">Overdue</span>'], ['National convention registration, hotel share and bus seat to Indianapolis', 'Fri, Mar 19'], ['Late fee, Spring 2027', '<span class="ad-bad">Overdue</span>']],
      'money.owers': owers, 'money.counts': { paid: 1279, all: 1284 },
      'money.sum': { billed: '$1,650,330.00', paid: '$1,646,224.99', owed: '$4,105.01', store: '$1,215.50', total: '$5,320.51', due: [['Dues', 'Fri, Mar 12'], ['National convention registration, hotel share and bus seat to Indianapolis', 'Fri, Mar 19']], overdueN: '2', overdue: '$2,495.00' },
      'reqForm.st': { errors: true, typed: { 'Potential New Member': '1:75', Active: '15 hrs and a half' }, capTyped: 'five hours' },
      'reqForm.edit': { typed: { 'Potential New Member': '600m', Active: '15:30', Associate: '15.5h', Alumni: '1.5' }, capTyped: '12 hours 30 min' } };
  });
  /* ---------- Reports: the report card (remaining.js, DESIGN.md › Reports, Kingsley 2026-12-09) ----------
     reports.card: { term, week, members, behind, pace, met (the last three add up to members), reqs: [{ k, kind, t, owe, met,
     behind, cant, total, sum }], people (ids in Member progress; its cells are made from them), weeks ([[label, hours]]), weekMax,
     weekTotal, events ([[name, figure]]), money (Typical's; a set's money.sum wins) }. reports.saved: [[name, kind, saved by ('' = you), date, shared]]. */
  define('busy', 'reports', function (H) {
    var rq = H.val('reqs.list') || [], MET = [0.13, 0.22, 0.3, 0, 0.45, 0.2, 0.16, 0.1, 0.25, 0.4, 0.33, 0];
    var reqs = rq.map(function (q, j) {
      var both = /Potential New Member/.test(q.t) && /Active/.test(q.t), owe = both ? 476 : /Active/.test(q.t) ? 412 : 64;
      var behind = Math.min(q.behind, owe), met = Math.min(Math.round(owe * MET[j % MET.length]), owe - behind);
      var unit = q.kind === 'Hours' ? 'h' : q.kind === 'Count' ? ' events' : '';
      var n = [1912, 1388, 503, 0, 141, 287, 610, 2214, 734, 401, 655, 230][j % 12];
      return { k: q.k, kind: q.kind, t: q.t, owe: owe, met: met, behind: behind, cant: j === 0 ? 24 : j === 5 ? 41 : 0,
        total: q.kind === 'Percentage of events' ? '68% average attendance' : num(n) + unit + ' done', sum: q.kind === 'Percentage of events' ? '68%' : num(n) + (q.kind === 'Hours' ? 'h' : '') };
    });
    var people = (H.val('others') || []).filter(function (m) { return m.type !== 'Alum'; }).slice(0, 50).map(function (m) { return m.id; });
    return { 'reports.card': { term: 'Spring 2027', week: 'Week 7 of 16', members: 476, behind: 352, pace: 101, met: 23, reqs: reqs, people: people,
      weeks: [['Jan 24', 180], ['Jan 31', 236], ['Feb 7', 262], ['Feb 14', 251], ['Feb 21', 298], ['Feb 28', 322], ['Mar 7', 363]], weekMax: 400, weekTotal: '1,912h this term',
      events: [['Held', '212'], ['Closed', '188'], ['Waiting to close', '24'], ['Check-ins', '9,840'], ['Average turnout', '46']], money: {} },
      'reports.saved': ['Hours by member', 'Chapter meetings by week', 'Spring dues paid', 'PNM interviews', 'Fundraising by event', 'Retreat carpools', 'Committee attendance', 'Who hasn’t signed in', 'Study hours by week', 'Socials turnout', 'Campus service by member', 'Workshops attended']
        .map(function (n, i) { var by = ['Priya Raman', '', 'Marcus Brown', 'Diego Flores'][i % 4]; return [n, n === 'Chapter meetings by week' ? 'Events' : ['Credit', 'Attendance', 'Money', 'Members', 'Events'][i % 5], by, 'Mar ' + (14 - i), by ? true : i % 3 !== 1]; }) }; // others' reports are listed only when shared
    function num(n) { return Number(n).toLocaleString('en-US'); }
  });
  // New chapter: no requirements, nobody owes anything, no events, nothing billed, no saved reports.
  define('new', 'reports', function () {
    return { 'reports.card': { term: 'Spring 2027', week: 'Week 7 of 16', members: 0, behind: 0, pace: 0, met: 0, reqs: [], people: [], weeks: [], weekMax: 10, weekTotal: '0h this term',
      events: [['Held', '0'], ['Closed', '0'], ['Waiting to close', '0'], ['Check-ins', '0'], ['Average turnout', '0']], money: {} }, 'reports.saved': [] };
  });
  /* ---------- Shared files, Stored files, the blog ---------- */
  // Busy: 80 shared files (thumbnails, previews, Previous and Next through many); 2,000 stored files at 86% (8.6 of 10 GB, so
  // the meter says Near the limit); 60 blog posts in 12 categories, a featured post, loading 20 at a time.
  define('busy', 'files', function (H) {
    var base = (window.COMMS && COMMS.FILES) || [], r = rng(31), out = base.slice();
    var KINDS = [['doc', 'doc'], ['sheet', 'sheet'], ['slides', 'slides'], ['pdf', 'pdf'], ['image', 'poster'], ['web', 'web'], ['pdf', 'pdf2'], ['other', null]];
    var NAMES = ['Committee roster', 'Fall 2026 budget', 'Rush week sign-in sheet', 'Service partner list', 'Formal seating chart', 'Retreat schedule', 'Big–little pairings', 'Chapter photo', 'Bylaws amendments',
      'Food bank shift guide', 'Fundraiser tracker', 'Officer transition notes', 'Alumni contact list', 'Interview questions', 'Merch order form', 'Campus map for events', 'Carpool driver list', 'Workshop slides',
      'Spring calendar', 'Historian scrapbook', 'Sponsorship letter', 'Thank-you card template', 'Risk management guide', 'Meeting agenda template'];
    var SITES = ['canva.com', 'dropbox.com', 'sdfoodbank.org', 'youtube.com', 'notion.so'], BY = ['pr', 'mc', 'hp', 'df', 'am', 'jl', 'ak', 'en', 'nw'];
    for (var i = 0; out.length < 80; i++) {
      var k = KINDS[i % KINDS.length], t = new Date(Date.UTC(2027, 2, 14) - Math.floor(i * 2.5) * 864e5);
      var added = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][t.getUTCMonth()] + ' ' + t.getUTCDate() + (t.getUTCFullYear() < 2027 ? ', 2026' : '');
      var f = { id: 'fb' + i, name: NAMES[i % NAMES.length] + (i >= NAMES.length ? ' (' + (Math.floor(i / NAMES.length) + 1) + ')' : ''), kind: k[0], added: added, by: BY[i % BY.length] };
      if (k[1]) f.th = k[1];
      if (k[0] === 'web') { f.site = SITES[i % SITES.length]; f.desc = 'A page the chapter keeps coming back to.'; } else if (k[1] === 'pdf2') f.site = 'dropbox.com'; else f.updated = added;
      if (i === 40) f.gone = true;
      out.push(f);
    }
    return { 'files.shared': out };
  });
  define('busy', 'stored', function (H) {
    // [key, name, icon, count, MB]: 2,000 files, 8,806.4 MB (8.6 GB).
    var kinds = [['photo', 'Profile photos', 'user', 600, 240], ['ann', 'Announcement images', 'megaphone', 180, 260], ['desc', 'Images in descriptions', 'image', 310, 140],
      ['event', 'Event files', 'file-text', 420, 1400], ['checkin', 'Check-in photos', 'camera', 260, 690], ['task', 'Task uploads', 'list-checks', 150, 90],
      ['store', 'Store photos', 'shopping-bag', 40, 52], ['logo', 'Logo', 'frame', 1, 0.4], ['backup', 'Backups', 'archive', 39, 5934]];
    var ev = (H.val('events') || []).concat(H.val('past') || []), people = (H.val('others') || []).slice(0, 600), r = rng(41), files = [], n = 0;
    var iso = function (k) { var t = new Date(Date.UTC(2027, 2, 15) - k * 864e5); return t.toISOString().slice(0, 10); };
    kinds.forEach(function (k) {
      for (var j = 0; j < k[3]; j++) {
        var id = 'sb' + (n++), mb = Math.round(k[4] / k[3] * (0.4 + r() * 1.2) * 100) / 100, up = iso(Math.floor(r() * 180)), roll = r(), st = roll < 0.82 ? 'use' : roll < 0.985 ? 'unused' : 'norec', who = people[j % Math.max(1, people.length)];
        var e = ev[j % Math.max(1, ev.length)], belongs = null, name;
        if (k[0] === 'backup') { name = 'hq-backup-' + iso(j) + '.sql.gz'; files.push([id, name, 'backup', ['Backups', 'sys:system', 'backup'], Math.round(k[4] / k[3] * 10) / 10, iso(j), 'HQ', 'use']); continue; }
        if (k[0] === 'logo') { files.push([id, 'apo-logo.png', 'logo', ['Chapter settings', 'ch-general', 'logo'], 0.4, '2026-09-01', 'df', 'use']); continue; }
        if (k[0] === 'photo') { name = (who ? (who.first + '-' + who.last).toLowerCase() : 'member-' + j) + '.jpg'; if (st === 'use' && who) belongs = [who.first + ' ' + who.last + '’s profile', 'profile:' + who.id, 'profile']; }
        else if (k[0] === 'event' || k[0] === 'checkin' || k[0] === 'desc') { name = k[0] === 'checkin' ? 'IMG_' + (4000 + j) + '.jpg' : (e ? e.title : 'Event') + [' flyer.pdf', ' map.png', ' waiver.pdf', ' sign-up sheet.pdf'][j % 4]; if (st === 'use' && e) belongs = [e.title + ', ' + e.date, 'event:' + e.id, e.state === 'closed' ? 'past' : 'event']; }
        else if (k[0] === 'ann') { name = ['Flyer', 'Poster', 'Photo'][j % 3] + ' ' + (j + 1) + '.png'; if (st === 'use') belongs = ['Announcement, ' + day(14 - (j % 13)).replace(/^\w+, /, ''), 'announcements', 'ann']; }
        else if (k[0] === 'task') { name = 'Signed waiver ' + (j + 1) + '.png'; if (st === 'use' && who) belongs = ['Sign the risk waiver, ' + who.first + ' ' + who.last, 'submission', 'task']; }
        else { name = ['Hoodie', 'Crewneck', 'Tote', 'Sticker'][j % 4] + ' photo ' + (j + 1) + '.jpg'; if (st === 'use') belongs = ['Chapter store', 'store-item', 'store']; }
        if (st === 'norec') { name = 'upload-' + (0x1000 + Math.floor(r() * 0xefff)).toString(16) + (j % 2 ? '.jpg' : '.pdf'); belongs = null; }
        if (st === 'use' && !belongs) st = 'unused';
        files.push([id, name, k[0], belongs, mb, up, st === 'norec' ? '' : who ? who.id : 'HQ', st]);
      }
    });
    var norec = files.filter(function (f) { return f[7] === 'norec'; }).length;
    return { 'stored.kinds': kinds, 'stored.files': files, 'stored.meter': { fig: '8.6 of 10 GB', pct: 86, norec: norec } };
  });
  define('busy', 'blog', function (H, base) {
    var CATS = [['recap', 'Recap'], ['service', 'Service'], ['fellowship', 'Fellowship'], ['spotlight', 'Spotlight'], ['leadership', 'Leadership'], ['alumni', 'Alumni'], ['how-to', 'How-to'], ['pnm', 'PNM program'],
      ['socials', 'Socials'], ['fundraising', 'Fundraising'], ['campus', 'Campus'], ['officers', 'From the officers']];
    var T = ['Beach cleanup recap', 'Spotlight: our treasurer', 'What we learned at the retreat', 'How to sign up for food bank shifts', 'Winter social recap', 'Meet the PNM class', 'Alumni night: five stories', 'Habitat build in photos',
      'How credit for service hours works', 'The formal, by the numbers', 'Officer elections: what each role does', 'Trivia night champions', 'A semester of tutoring at Crawford High', 'Canyon cleanup recap', 'Five easy ways to earn fellowship',
      'Spotlight: the historian’s camera', 'Fundraiser results', 'Campus garden workday', 'Big–little reveal recap', 'Leadership workshop takeaways'];
    var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var AUTH = ['jl', 'hp', 'am', 'pr', 'en', 'df'], COV = ['sea', 'warm', 'forest', 'night', null], r = rng(51), posts = [], extra = {}, months = {}, comments = {};
    for (var i = 0; i < 60; i++) {
      var t = new Date(Date.UTC(2027, 2, 14) - i * 4 * 864e5), y = t.getUTCFullYear(), m = MON[t.getUTCMonth()], dd = t.getUTCDate();
      var id = 'bb' + (i + 1), c1 = CATS[i % 12][0], c2 = i % 3 ? CATS[(i * 5 + 3) % 12][0] : null;
      posts.push({ id: id, title: T[i % T.length] + (i >= T.length ? ', part ' + (Math.floor(i / T.length) + 1) : ''), by: AUTH[i % AUTH.length], date: m + ' ' + dd + (y === 2026 ? ', 2026' : ''), full: WD[t.getUTCDay()] + ', ' + m + ' ' + dd + ', ' + y,
        min: 1 + (i % 7), cats: c2 && c2 !== c1 ? [c1, c2] : [c1], pub: i % 2 === 0, reads: 10 + Math.floor(r() * 120), cover: COV[i % COV.length], st: 'published', in30: i < 8,
        excerpt: 'Placeholder text for a busy chapter’s blog: what happened, who came, and what’s next. Post ' + (i + 1) + ' of 60.' });
      extra[id] = { tags: ['spring', 'chapter', 'service', 'photos', 'recap'].slice(0, 1 + (i % 5)), views: 40 + Math.floor(r() * 300), likes: Math.floor(r() * 40) };
      var key = y + '-' + String(t.getUTCMonth() + 1).padStart(2, '0'); months[key] = months[key] || [key, ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][t.getUTCMonth()] + ' ' + y, 0]; months[key][2]++;
      if (i % 4 === 0) comments[id] = [{ id: id + 'c1', by: 'hp', when: '2h ago', text: 'Great recap. Count me in next time.', replies: [{ id: id + 'c1r', by: AUTH[i % AUTH.length], when: '1h ago', text: 'See you there.' }] }, { id: id + 'c2', by: 'nw', when: '40m ago', text: 'Thanks to everyone who drove.' }];
    }
    var cats = CATS.map(function (c) { return [c[0], c[1], posts.filter(function (p) { return p.cats.indexOf(c[0]) >= 0; }).length]; });
    var drafts = (base.blog || []).filter(function (p) { return p.st !== 'published'; }); // the waiting post and the demo member's drafts stay
    return { blog: posts.concat(drafts), blogCats: cats, 'blog.older': [], 'blog.months': Object.keys(months).sort().reverse().map(function (k) { return months[k]; }), 'blog.extra': extra, 'blog.comments': comments, 'blog.featured': 'bb5', 'blog.per': 20 };
  });
  // New chapter: nothing shared, no posts, and Stored files holds only the logo, the admin's photo and the first backups.
  define('new', 'files', function () {
    var kinds = [['photo', 'Profile photos', 'user', 1, 0.4], ['ann', 'Announcement images', 'megaphone', 0, 0], ['desc', 'Images in descriptions', 'image', 0, 0], ['event', 'Event files', 'file-text', 0, 0],
      ['checkin', 'Check-in photos', 'camera', 0, 0], ['task', 'Task uploads', 'list-checks', 0, 0], ['store', 'Store photos', 'shopping-bag', 0, 0], ['logo', 'Logo', 'frame', 1, 0.2], ['backup', 'Backups', 'archive', 3, 1.2]];
    var files = [['nb3', 'hq-backup-2027-03-15.sql.gz', 'backup', ['Backups', 'sys:system', 'backup'], 0.4, '2027-03-15', 'HQ', 'use'], ['nb2', 'hq-backup-2027-03-14.sql.gz', 'backup', ['Backups', 'sys:system', 'backup'], 0.4, '2027-03-14', 'HQ', 'use'],
      ['nb1', 'hq-backup-2027-03-13.sql.gz', 'backup', ['Backups', 'sys:system', 'backup'], 0.4, '2027-03-13', 'HQ', 'use'], ['nak', 'alex-kim.jpg', 'photo', ['Alex Kim’s profile', 'profile:ak', 'profile'], 0.4, '2027-03-13', 'ak', 'use'],
      ['nlogo', 'apo-logo.png', 'logo', ['Chapter settings', 'ch-general', 'logo'], 0.2, '2027-03-13', 'ak', 'use']];
    return { 'files.shared': [], 'stored.kinds': kinds, 'stored.files': files, 'stored.meter': { fig: '1.8 MB of 10 GB', pct: 0, norec: 0 },
      blog: [], blogCats: [], 'blog.older': [], 'blog.months': [], 'blog.comments': {}, 'blog.sched': [] };
  });
  // Edge cases: a 60-character file name with no spaces, a link whose site gives no preview image, a Drive file from outside the
  // chapter's Drive, a file that no longer opens, a 91-character name; a stored file with a 60-character name; a post with no cover,
  // a very long title, 20 tags and 40 comments with replies, and a post with comments turned off.
  define('edge', 'files', function () {
    var base = (window.COMMS && COMMS.FILES) || [];
    var mine = [
      { id: 'fx1', name: 'Spring_2027_service_hours_master_spreadsheet_FINAL_v12_copy2', drive: 'Spring_2027_service_hours_master_spreadsheet_FINAL_v12_copy2.xlsx', kind: 'sheet', added: 'Mar 15', by: 'ak', updated: 'Mar 15', th: 'sheet' },
      { id: 'fx2', name: 'San Diego Food Bank volunteer shifts', kind: 'web', site: 'sdfoodbank.org', added: 'Mar 14', by: 'pr' },
      { id: 'fx3', name: 'Regional retreat agenda', kind: 'pdf', site: 'drive.google.com', added: 'Mar 13', by: 'df', th: 'pdf2' },
      { id: 'fx4', name: 'Mission Bay shoreline cleanup sign-in sheets, waivers and the conservancy partner agreement', kind: 'doc', added: 'Mar 12', by: 'pr', updated: 'Mar 12', th: 'doc' },
      { id: 'fx5', name: 'Old carpool spreadsheet', kind: 'sheet', added: 'Mar 11', by: 'jl', updated: 'Feb 2', gone: true }
    ];
    var LONG = 'IMG_20270313_0945_spring_beach_cleanup_group_photo_FINAL.jpg';
    // Stored files: Typical's records with two awkward ones in front (a 60-character name nobody has a record of, and a 0 KB file).
    return { 'files.shared': mine.concat(base), 'stored.extra': [['sx1', LONG, 'checkin', null, 0.004, '2027-03-13', '', 'norec'], ['sx2', 'a.png', 'desc', null, 0, '2027-03-14', 'zm', 'unused']] };
  });
  define('edge', 'blog', function (H, base) {
    var TAGS = ['beach', 'mission-bay', 'cleanup', 'conservancy', 'dunes', 'native-plants', 'replanting', 'picnic', 'carpools', 'service', 'spring-2027', 'photos', 'volunteers', 'partners', 'sunscreen', 'gloves', 'buckets',
      'crab-sightings', 'thank-you', 'a-really-long-tag-name-for-the-chapter-scrapbook'];
    var WHO = ['hp', 'jl', 'nw', 'pr', 'df', 'mc', 'am', 'en', 'ak'], TXT = ['Great day.', 'Thanks to everyone who drove, and to the conservancy for the gloves and the snacks. Count me in for the spring date, and I’m bringing two friends from my dorm who want to join.',
      'Photos: https://drive.google.com/drive/folders/1aB2cD3eF4gH5iJ6kL7mN8oP9qR0sT1uV2wX3yZ4-beach-cleanup-photos', 'Same.', '¡Qué bien! Nos vemos en la próxima.'];
    var cm = [], n = 0;
    for (var i = 0; n < 40; i++) {
      var c = { id: 'xc' + i, by: WHO[i % WHO.length], when: (i + 1) * 3 + 'm ago', text: TXT[i % TXT.length] }; n++;
      if (i % 2 === 0 && n < 40) { c.replies = [{ id: 'xc' + i + 'r', by: WHO[(i + 3) % WHO.length], when: (i + 1) * 2 + 'm ago', text: TXT[(i + 1) % TXT.length] }]; n++; }
      cm.push(c);
    }
    var posts = [
      { id: 'xb1', title: 'Mission Bay shoreline cleanup, native dune replanting, and a picnic with the bay conservancy: everything we did, everyone who came, and what we’re planning next', by: 'pr', date: 'Mar 15', full: 'Mon, Mar 15, 2027', min: 12,
        cats: ['recap', 'service', 'fellowship', 'spotlight'], pub: false, reads: 140, cover: null, st: 'published', in30: true, excerpt: 'Forty-three of us spent Saturday on the shore. This is the long version: the cleanup, the replanting, the picnic, the photos and the plan for spring, with thanks to everyone by name.' },
      { id: 'xb2', title: 'Comments are off on this one', by: 'df', date: 'Mar 14', full: 'Sun, Mar 14, 2027', min: 1, cats: ['service'], pub: true, reads: 12, cover: 'sea', st: 'published', in30: true, excerpt: 'A short note from the president. Comments are turned off for this post.' }
    ];
    var M = [['2027-03', 'March 2027', 6], ['2027-02', 'February 2027', 3], ['2026-12', 'December 2026', 1], ['2026-11', 'November 2026', 2], ['2026-10', 'October 2026', 2]];
    // Comments made before they were turned off still count: 2 comments and a reply, so the post shows 3 (2026-12-08).
    var XB2 = [{ id: 'xb2c1', by: 'pr', when: 'Mar 14', text: 'Thanks for the update.', replies: [{ id: 'xb2c2', by: 'df', when: 'Mar 14', text: 'Glad it helped.' }] }, { id: 'xb2c3', by: 'jl', when: 'Mar 14', text: 'See everyone Sunday.' }];
    return { blog: posts.concat(base.blog || []), 'blog.months': M, 'blog.extra': { xb1: { tags: TAGS, views: 1204, likes: 0, edited: 'Mar 15' }, xb2: { tags: [], views: 12, likes: 1 } }, 'blog.comments': { xb1: cm, xb2: XB2 }, 'blog.coff': { xb2: true } };
  });

  // Typical's own value of a DATA key, whatever set is on (a screen's sample event that a set doesn't have).
  function typical(k) { snapshot(); return base[k]; }
  return { SETS: SETS, define: define, get: get, has: has, apply: apply, active: function () { return active; }, fromAddress: fromAddress, typical: typical, H: H };
})();
