/* Placeholder data. Every name, number, date, place, price and image here is made up for the design file
   and labelled as placeholder wherever it shows. PRODUCT.md: "No real member data yet". */
window.DATA = (function () {
  var m = function (id, first, last, pronouns, type, cls, pos, extra) {
    var o = { id: id, first: first, last: last, pronouns: pronouns, type: type, cls: cls, pos: pos || '',
      phone: '(619) 555-01' + String(10 + (id.charCodeAt(0) + id.charCodeAt(1)) % 89).padStart(2, '0'),
      email: (first + '.' + last).toLowerCase().replace(/[^a-z.]/g, '') + '@example.edu' };
    for (var k in extra || {}) o[k] = extra[k];
    return o;
  };
  var members = [
    m('ak', 'Alex', 'Kim', 'he/him', 'Active', 'Fall 2025', 'Secretary', { fullFirst: 'Alexander', birthday: 'March 18' }),
    m('pr', 'Priya', 'Raman', 'she/her', 'Active', 'Spring 2024', 'VP Service', { birthday: 'August 14' }),
    m('jl', 'Jordan', 'Lee', 'they/them', 'Active', 'Fall 2024', 'Historian', { birthday: 'November 2' }),
    m('mc', 'Maya', 'Chen', 'she/her', 'Active', 'Spring 2025', 'Treasurer', { birthday: 'June 11' }),
    m('df', 'Diego', 'Flores', 'he/him', 'Active', 'Fall 2023', 'President', { birthday: 'January 9' }),
    m('hp', 'Hannah', 'Park', 'she/her', 'Active', 'Fall 2024', 'VP Fellowship', { birthday: 'July 23' }),
    m('nw', 'Noah', 'Williams', 'he/him', 'Active', 'Spring 2025', '', { birthday: 'April 2' }),
    m('am', 'Aisha', 'Mohammed', 'she/her', 'Active', 'Fall 2025', 'VP Leadership', { birthday: 'October 5' }),
    m('en', 'Ethan', 'Nguyen', 'he/him', 'Active', 'Spring 2024', 'Treasurer', { birthday: 'February 27' }),
    m('gl', 'Grace', 'Liu', 'she/her', 'Active', 'Fall 2025', '', { birthday: 'September 30' }),
    m('mb', 'Marcus', 'Brown', 'he/him', 'Active', 'Spring 2025', 'Parliamentarian', { birthday: 'May 19' }),
    m('sg', 'Sofia', 'Garcia', 'she/her', 'Active', 'Fall 2024', ''), // no birthday: the officer table marks her Missing fields
    m('lp', 'Liam', 'Patel', 'he/him', 'Potential New Member', 'Spring 2027', ''), // no birthday: the officer table marks him Missing fields
    m('zm', 'Zoe', 'Martinez', 'she/her', 'Potential New Member', 'Spring 2027', '', { birthday: 'December 1' }),
    m('rc', 'Ryan', 'Cooper', 'he/him', 'Potential New Member', 'Spring 2027', '', { birthday: 'March 3' }),
    m('ed', 'Emma', 'Davis', 'she/her', 'Potential New Member', 'Spring 2027', '', { birthday: 'July 8' }),
    m('kt', 'Kai', 'Tanaka', 'they/them', 'Potential New Member', 'Spring 2027', '', { birthday: 'January 25' }),
    m('lr', 'Lucia', 'Romero', 'she/her', 'Potential New Member', 'Spring 2027', '', { birthday: 'October 17' }),
    m('bc', 'Ben', 'Carter', 'he/him', 'Alum', 'Fall 2019', '', { birthday: 'April 29', email: '' }),
    m('ns', 'Nina', 'Shah', 'she/her', 'Alum', 'Spring 2020', '', { birthday: 'December 12' }),
    m('oh', 'Omar', 'Haddad', 'he/him', 'Alum', 'Fall 2020', '', { birthday: 'June 30' }),
    m('cw', 'Chloe', 'Wright', 'she/her', 'Alum', 'Spring 2021', '', { birthday: 'September 6' }),
    m('do', 'Daniel', 'Ortiz', 'he/him', 'Alum', 'Fall 2021', '', { birthday: 'February 14' }),
    m('sr', 'Sam', 'Rivera', 'he/him', 'Associate', 'Fall 2025', '', { birthday: 'May 5' })
  ];
  // More of the chapter (feedback 2026-12-06): the rest of the 52 actives and 18 PNMs, for the leaderboards, and the older
  // members of the family tree's lines. Kept out of `members`, so the roster and other lists draw what they always did.
  // [id, first, last, pronouns, type, PNM class]
  var others = [
    ['ra', 'Rosa', 'Alvarez', 'she/her', 'Alum', 'Spring 2021'], ['kv', 'Kevin', 'Tran', 'he/him', 'Alum', 'Fall 2022'], ['lf', 'Lena', 'Fischer', 'she/her', 'Alum', 'Fall 2021'],
    ['op', 'Owen', 'Price', 'he/him', 'Alum', 'Spring 2022'], ['ts', 'Tara', 'Singh', 'she/her', 'Alum', 'Fall 2022'], ['jb', 'Jamal', 'Baker', 'he/him', 'Alum', 'Spring 2022'],
    ['cl', 'Camila', 'Lopez', 'she/her', 'Alum', 'Fall 2022'], ['mg', 'Miguel', 'Gomez', 'he/him', 'Alum', 'Spring 2023'],
    ['ar', 'Ana', 'Ruiz', 'she/her', 'Active', 'Fall 2023'], ['tk', 'Theo', 'King', 'he/him', 'Active', 'Fall 2025'], ['dw', 'David', 'Walsh', 'he/him', 'Active', 'Spring 2024'],
    ['ny', 'Nora', 'Young', 'she/her', 'Active', 'Spring 2026'], ['lh', 'Leo', 'Hart', 'he/him', 'Active', 'Spring 2026'], ['si', 'Sara', 'Ito', 'she/her', 'Active', 'Fall 2024'],
    ['im', 'Isaac', 'Moore', 'he/him', 'Potential New Member', 'Spring 2027'], ['vr', 'Vivian', 'Reed', 'she/her', 'Potential New Member', 'Spring 2027'],
    // Redwood, Tidepool and the second line in No family
    ['f01', 'Grant', 'Ellis', 'he/him', 'Alum', 'Fall 2019'], ['f02', 'Hana', 'Sato', 'she/her', 'Alum', 'Fall 2021'], ['f03', 'Marco', 'Bianchi', 'he/him', 'Active', 'Spring 2024'],
    ['f04', 'Tessa', 'Lowe', 'she/her', 'Active', 'Fall 2025'], ['f05', 'Dev', 'Kapoor', 'he/him', 'Potential New Member', 'Spring 2027'], ['f06', 'Wendy', 'Clarke', 'she/her', 'Alum', 'Spring 2020'],
    ['f07', 'Rahul', 'Mehta', 'he/him', 'Alum', 'Fall 2022'], ['f08', 'Elena', 'Petrova', 'she/her', 'Active', 'Spring 2025'], ['f09', 'Jonas', 'Berg', 'he/him', 'Active', 'Fall 2025'],
    ['f10', 'Hazel', 'Brooks', 'she/her', 'Alum', 'Fall 2020'], ['f11', 'Mateo', 'Castro', 'he/him', 'Alum', 'Spring 2022'], ['f12', 'June', 'Ota', 'she/her', 'Active', 'Fall 2024'],
    ['f13', 'Rory', 'Byrne', 'he/him', 'Active', 'Spring 2025'], ['f14', 'Simone', 'Leroy', 'she/her', 'Alum', 'Spring 2021'], ['f15', 'Arjun', 'Rao', 'he/him', 'Active', 'Fall 2023'],
    ['f16', 'Maeve', 'Doyle', 'she/her', 'Active', 'Fall 2025'], ['f17', 'Peter', 'Lund', 'he/him', 'Alum', 'Fall 2020'], ['f18', 'Yara', 'Nasser', 'she/her', 'Alum', 'Spring 2022'],
    ['f19', 'Cole', 'Becker', 'he/him', 'Active', 'Fall 2024'], ['f20', 'Lina', 'Moretti', 'she/her', 'Active', 'Spring 2026']
  ];
  var MORE_ACTIVE = ['Caleb Morris he', 'Dana Kowalski she', 'Eli Foster he', 'Fatima Ali she', 'Gabe Ortega he', 'Holly Chang she', 'Ian Murphy he', 'Jade Lin she', 'Kyle Bennett he', 'Lily Sanders she', 'Mason Reyes he', 'Nadia Hassan she',
    'Oscar Vega he', 'Paige Collins she', 'Quinn Harper they', 'Riley Adams they', 'Sienna Cruz she', 'Tomas Silva he', 'Uma Joshi she', 'Victor Lam he', 'Wes Coleman he', 'Ximena Rios she', 'Yusuf Demir he', 'Zara Ahmed she'];
  var MORE_PNM = ['Aiden Scott he', 'Brooke Kelly she', 'Carlos Mendez he', 'Delia Ross she', 'Felix Grant he', 'Gemma Lewis she', 'Hector Diaz he', 'Ivy Larson she', 'Jasper Cole he'];
  var PRON = { he: 'he/him', she: 'she/her', they: 'they/them' };
  var CLASSES = ['Fall 2023', 'Spring 2024', 'Fall 2024', 'Spring 2025', 'Fall 2025', 'Spring 2026'];
  MORE_ACTIVE.forEach(function (s, i) { var p = s.split(' '); others.push(['qa' + i, p[0], p[1], PRON[p[2]], 'Active', CLASSES[i % CLASSES.length]]); });
  MORE_PNM.forEach(function (s, i) { var p = s.split(' '); others.push(['qp' + i, p[0], p[1], PRON[p[2]], 'Potential New Member', 'Spring 2027']); });
  others = others.map(function (o) { return m(o[0], o[1], o[2], o[3], o[4], o[5], ''); });
  // The chapter's other account types (Kingsley, 2026-12-09: the Members directory has a tab for every account type): a few
  // members for the Associates (with Sam Rivera, above), Half actives, Leave of absence and Bad standing tabs. Kept out of `members`
  // and `others`, so the lists that draw those stay as they were; Reports and the leaderboards add them, since they owe requirements too.
  var rosterMore = [
    m('ah', 'Ava', 'Hughes', 'she/her', 'Associate', 'Fall 2024', ''), m('bw', 'Blake', 'Ward', 'he/him', 'Associate', 'Spring 2025', ''),
    m('dn', 'Dante', 'Nolan', 'he/him', 'Half active', 'Fall 2023', ''), m('ep', 'Erin', 'Pace', 'she/her', 'Half active', 'Spring 2024', ''), m('fb', 'Finn', 'Bauer', 'he/him', 'Half active', 'Fall 2024', ''),
    m('gm', 'Gia', 'Marsh', 'she/her', 'Half active', 'Spring 2025', ''), m('hq', 'Hugo', 'Quinn', 'he/him', 'Half active', 'Fall 2025', ''), m('iv', 'Iris', 'Vance', 'she/her', 'Half active', 'Spring 2026', ''),
    m('jw', 'Jude', 'Wolfe', 'they/them', 'Leave of absence', 'Fall 2023', ''), m('kd', 'Kira', 'Dunn', 'she/her', 'Leave of absence', 'Spring 2024', ''), m('lb', 'Luca', 'Black', 'he/him', 'Leave of absence', 'Fall 2025', ''),
    m('mf', 'Mira', 'Frost', 'she/her', 'Bad standing', 'Spring 2024', ''), m('nh', 'Nate', 'Hale', 'he/him', 'Bad standing', 'Fall 2024', '')
  ];
  var byId = {}; members.forEach(function (x) { byId[x.id] = x; }); others.forEach(function (x) { byId[x.id] = x; }); rosterMore.forEach(function (x) { byId[x.id] = x; });

  // Where each member stands this term, the one source for Reports, the leaderboards and other members' profiles, so no two screens
  // disagree: id: [service hours, fellowship events, leadership events, chapter meetings of the 12 (4 held so far), interviews].
  // Chapter totals, all 84 who owe something: Service 605h, Fellowship 254, Leadership 75 (the 63 on Active's amounts), Chapter meetings
  // 256 of 336, Interviews 46 (PNMs only).
  var standing = {
    ak: [9.5, 3, 1, 2, 0], pr: [15, 3, 1, 4, 0], jl: [4.5, 5, 1, 3, 0], mc: [12, 3, 1, 4, 0], df: [15, 4, 1, 3, 0], hp: [16.5, 6, 1, 4, 0], nw: [2, 3, 1, 2, 0], am: [9.25, 2, 1, 3, 0],
    en: [3.5, 3, 1, 3, 0], gl: [6, 3, 1, 3, 0], mb: [9, 3, 1, 2, 0], sg: [5, 3, 1, 3, 0], lp: [5, 1, 0, 4, 3], zm: [8.25, 1, 0, 3, 3], rc: [2.75, 2, 0, 3, 2], ed: [8.75, 2, 0, 4, 4], kt: [1.5, 2, 0, 0, 1], lr: [8.5, 2, 0, 3, 3]
  };
  var HRS = { ar: 9, dw: 9, si: 9, ny: 8.5, tk: 8.5, lh: 8.25, f03: 8, f04: 8, f08: 8, im: 7.75 }, nA = 0, nP = 0;
  others.forEach(function (x) {
    if (x.type === 'Active') { standing[x.id] = [HRS[x.id] || [6.75, 7, 7.5, 7.5][nA % 4], nA % 13 === 5 ? 6 : 3, nA % 3 === 1 && nA < 36 ? 2 : 1, nA % 20 === 2 ? 4 : 3, 0]; nA++; }
    if (x.type === 'Potential New Member') { standing[x.id] = [HRS[x.id] || [5.75, 5.5, 6][nP % 3], nP < 5 ? 4 : 2, 0, nP === 7 ? 4 : 3, nP % 2 ? 2 : 3]; nP++; }
  });

  // Associates owe what PNMs do; half actives, members on leave and in bad standing owe what actives do.
  var MORE = { sr: [5, 2, 0, 3, 0], ah: [4.5, 2, 0, 3, 0], bw: [5.5, 3, 0, 3, 0], dn: [7, 3, 1, 3, 0], ep: [7.5, 3, 1, 3, 0], fb: [6.75, 3, 1, 3, 0], gm: [8, 3, 1, 4, 0], hq: [7, 3, 1, 4, 0], iv: [7, 3, 1, 4, 0],
    jw: [6.75, 3, 1, 3, 0], kd: [7, 3, 1, 3, 0], lb: [6.75, 3, 1, 3, 0], mf: [7, 3, 1, 3, 0], nh: [6.75, 3, 1, 2, 0] };
  for (var mk in MORE) standing[mk] = MORE[mk];

  // A member's progress rows from their standing, in week 7 of 16 (7/16 of an amount is an even share).
  var hm = function (h) { var w = Math.floor(h + 1e-9), n = Math.round((h - w) * 60); return w && n ? w + 'h ' + n + 'm' : n ? n + 'm' : w + 'h'; };
  function progressOf(id) {
    var s = standing[id], act = ['Potential New Member', 'Associate'].indexOf(byId[id].type) < 0, rows = [];
    var row = function (name, done, of, unit, all) {
      var pct = Math.min(100, Math.round(done / of * 100)), even = of * 7 / 16, hrs = unit === 'h', st = done >= of ? 'met' : done >= even ? 'pace' : 'behind', f = hrs ? hm : String;
      var short = hrs ? hm(Math.ceil((even - done) * 60) / 60) : String(Math.ceil(even - done));
      rows.push({ name: name, status: st, pct: pct, all: act ? all : f(done), done: f(done) + ' of ' + f(of) + (hrs ? '' : ' events'),
        need: st === 'met' ? 'Done for this term' : st === 'pace' ? (hrs ? hm(Math.ceil(even * 60) / 60) : Math.ceil(even)) + ' needed by now' : 'Needs ' + short + (hrs ? '' : ' more') + ' to be on pace', aria: pct + '%, ' + { met: 'met', pace: 'on pace', behind: 'behind' }[st] });
    };
    row('Service', s[0], id === 'jl' ? 8 : act ? 15 : 10, 'h', '61h');
    if (id === 'jl') { rows[0].adjusted = true; rows[0].aria += ', adjusted for this term'; } // Jordan's amount is adjusted to 8h
    row('Fellowship', s[1], act ? 6 : 4, '', '22');
    if (act) row('Leadership', s[2], 2, '', '6');
    var n = s[3], cant = n === 0, mst = cant ? 'cant' : 9 - n > 4 ? 'behind' : 'pace', // behind: needs more than half of the 8 left
       need = cant ? 'Needs 9, only 8 left' : 'Needs ' + (9 - n) + ' of the 8 left', mp = Math.round(n / 9 * 100);
    rows.push({ name: 'Chapter meetings', status: mst, pct: mp, all: act ? '41 of 48' : n + ' of 4', done: n + ' of 12 attended', need: need, aria: mp + '%, ' + (cant ? 'can’t meet this term' : (mst === 'pace' ? 'on pace' : 'behind') + ', ' + need.charAt(0).toLowerCase() + need.slice(1)) });
    return rows;
  }
  var progressBy = {};
  Object.keys(standing).forEach(function (id) { if (id !== 'ak') progressBy[id] = progressOf(id); }); // Alex's own rows are 'progress', with what he's signed up for

  return {
    standing: standing,
    // Hours from events that have ended and aren't closed yet. Officers see them, so nobody chases these members for them.
    waiting: { nw: 3, en: 3, sg: 3, gl: 3, lp: 3, ak: 3, jl: 3 },
    chapter: { app: 'APO App', term: 'Spring 2027', week: 'Week 7 of 16', today: 'Mon, Mar 15' },
    me: 'ak',
    members: members,
    others: others, // the rest of the chapter (see above): everyone = members.concat(others)
    member: function (id) { return byId[id]; },
    rosterMore: rosterMore,
    counts: { Active: 52, 'Potential New Member': 18, Alum: 531, Associate: 3, 'Half active': 6, 'Leave of absence': 3, 'Bad standing': 2, Officers: 9 },

    // The signed-in member's progress. Statuses follow DESIGN.md's Progress row table.
    progress: [
      // signed: the signed-up segment's width in %, what's waiting to be counted included; waitTxt (Blood drive volunteers has ended and
      // isn't closed), signedTxt and more: the member's own view (Kingsley, 2026-12-08). more: the term's amount less all three.
      { name: 'Service', status: 'pace', pct: 63, all: '61h', done: '9h 30m of 15h', need: '6h 34m needed by now', aria: '63%, on pace', signed: 33, waitTxt: '3h', signedTxt: '2h', more: '30m more to sign up for', still: 30 },
      { name: 'Fellowship', status: 'pace', pct: 50, all: '22', done: '3 of 6 events', need: '3 needed by now', aria: '50%, on pace', signed: 17, waitTxt: '1', signedTxt: '', more: '2 more to sign up for', still: 2 },
      { name: 'Leadership', status: 'pace', pct: 50, all: '6', done: '1 of 2 events', need: '1 needed by now', aria: '50%, on pace', signed: 50, signedTxt: '1', more: 'Signed up for enough', still: 0 },
      { name: 'Chapter meetings', status: 'behind', pct: 22, all: '41 of 48', done: '2 of 12 attended', need: 'Needs 7 of the 8 left', aria: '22%, behind, needs 7 of the 8 left', signed: 11, signedTxt: '1', more: '6 more to sign up for', still: 6 }
    ],
    // Another member's progress, one row per kind of status (week 7 of 16: 4 of the 12 chapter meetings held, 8 left).
    progressOther: [
      { name: 'Service', status: 'met', pct: 100, all: '61h', done: '15h of 15h', need: 'Done for this term', aria: '100%, met' },
      { name: 'Fellowship', status: 'cant', pct: 17, all: '22', done: '1 of 6 events', need: 'Needs 5, only 4 left', aria: '17%, can’t meet this term' },
      { name: 'Chapter meetings', status: 'behind', pct: 33, all: '41 of 48', done: '3 of 11 attended', need: 'Needs 6 of the 8 left', excused: '1 excused', aria: '33%, behind, needs 6 of the 8 left' },
      { name: 'Interviews', status: 'count', all: '19', done: '4 this term' }
    ],
    // A requirement the member's account type is set to 0 for: Met from the start (DESIGN.md › Progress row › A requirement set to 0).
    // Nothing done, credit anyway, and a percentage. year: the "This year" figure, since there's no "of" to cut at.
    progressZero: {
      none: { name: 'Leadership', status: 'met', pct: 100, all: '6', year: '0', done: '0 required', zeroTxt: '', need: 'Done for this term', aria: '100%, met, 0 required' },
      credit: { name: 'Service', status: 'met', pct: 100, all: '61h', year: '3h', done: '3h done', zeroTxt: '0 required', need: 'Done for this term', aria: '100%, met, 0 required' },
      pct: { name: 'Chapter meetings', status: 'met', pct: 100, all: '41 of 48', year: '2 of 12 attended', done: '2 of 12 attended', zeroTxt: '0% required', need: 'Done for this term', aria: '100%, met, 0% required' }
    },
    // What an Active owes, on another Active's profile (the rows above, with Leadership).
    progressActive: [
      { name: 'Service', status: 'met', pct: 100, all: '61h', done: '15h of 15h', need: 'Done for this term', aria: '100%, met' },
      { name: 'Fellowship', status: 'cant', pct: 17, all: '22', done: '1 of 6 events', need: 'Needs 5, only 4 left', aria: '17%, can’t meet this term' },
      { name: 'Leadership', status: 'pace', pct: 50, all: '6', done: '1 of 2 events', need: '1 needed by now', aria: '50%, on pace' },
      { name: 'Chapter meetings', status: 'behind', pct: 33, all: '41 of 48', done: '3 of 11 attended', need: 'Needs 6 of the 8 left', excused: '1 excused', aria: '33%, behind, needs 6 of the 8 left' }
    ],
    // Every other member's progress on their profile, from standing above.
    progressBy: progressBy,

    tasks: [
      { id: 't1', title: 'Pay Spring 2027 dues', meta: 'Due Fri, Mar 19 · Ticks off when your dues are paid', label: ['attention', 'Due soon'] },
      { id: 't2', title: 'Fill out the PNM mentor form', meta: 'Was due Fri, Mar 12', label: ['danger', 'Overdue'] },
      { id: 't3', title: 'Sign the risk waiver', meta: 'Sent Mon, Mar 8', label: ['attention', 'Waiting for approval'] },
      { id: 't4', title: 'Submit your transcript', meta: 'Due Mon, Apr 5', label: null },
      { id: 't5', title: 'Update your contact details', meta: 'Done Tue, Feb 2', label: ['done', 'Done'], done: true }
    ],

    events: [
      { id: 'e7', title: 'Library book sale setup', date: 'Tue, Mar 16', time: '3:00–5:00 PM', week: 'This week', credit: ['Service 2h'], signed: 8, cap: 10, lock: 'Mon, Mar 15 at 12:00 PM', locked: true, my: 'signed', org: 'pr', chair: 'jl', place: 'Love Library, Room 430', address: '5500 Campanile Dr, San Diego', cal: 'Service calendar' },
      { id: 'e1', title: 'Beach cleanup at Mission Bay', date: 'Thu, Mar 18', time: '2:00–5:00 PM', week: 'This week', credit: ['Service 3h', 'Fellowship 1'], signed: 14, cap: 20, lock: 'Wed, Mar 17 at 5:00 PM', my: 'none', org: 'pr', chair: 'jl', place: 'De Anza Cove, Mission Bay', address: '3000 N Mission Bay Dr, San Diego', cal: 'Service calendar', clash: 'CS 210 lab, 4:00–5:50 PM', carpools: '3 carpools · 9 seats free', drive: 'Service 1h', ciAt: '1:58 PM',
        about: 'We’ll pick up litter along the shore with the Mission Bay conservancy. Gloves, bags and grabbers are provided. Wear closed-toe shoes and bring water and sunscreen.',
        aboutLinks: [{ url: 'https://missionbayconservancy.org/volunteer' }, 'Sign the waiver before you come:', { url: 'https://drive.google.com/file/d/waiver/view' }] }, // link preview cards (Components › Link preview card)
      { id: 'e3', title: 'Trivia night', date: 'Fri, Mar 19', time: '7:00–8:30 PM', week: 'This week', credit: ['Fellowship 1'], signed: 11, cap: 12, lock: 'Fri, Mar 19 at 12:00 PM', my: 'held', heldUntil: '6:15 PM Mon, Mar 15', org: 'hp', chair: 'gl', place: 'Aztec Student Union, Room 220', address: '6075 Aztec Walk, San Diego', cal: 'Fellowship calendar', about: 'Teams of four, made at the door. Six rounds, with snacks after the third.' },
      { id: 'e2', title: 'Food bank sorting shift', date: 'Sat, Mar 20', time: '9:00 AM–12:00 PM', week: 'This week', credit: ['Service 3h'], signed: 20, cap: 20, waiting: 3, heldUntil: '6:15 PM Mon, Mar 15', lock: 'Thu, Mar 18 at 5:00 PM', my: 'none', org: 'pr', chair: 'nw', place: 'San Diego Food Bank', address: '9850 Distribution Ave, San Diego', cal: 'Service calendar' },
      { id: 'e4', title: 'Chapter meeting', date: 'Sun, Mar 21', time: '6:00–7:30 PM', week: 'This week', credit: ['Chapter meetings 1'], signed: 41, cap: 80, lock: 'Sun, Mar 21 at 12:00 PM', my: 'signed', org: 'df', chair: 'ak', place: 'Aztec Student Union, Room 220', address: '6075 Aztec Walk, San Diego', cal: 'Chapter meetings calendar', ciAt: '5:52 PM', about: 'Committee reports, then the vote on the spring retreat budget.' },
      { id: 'e5', title: 'Leadership workshop', date: 'Wed, Mar 24', time: '7:00–8:30 PM', week: 'Next week', credit: ['Leadership 1'], signed: 15, cap: 15, waiting: 5, lock: 'Tue, Mar 23 at 5:00 PM', my: 'waiting', line: '4th', org: 'am', chair: 'mb', place: 'Arts and Letters, Room 101', address: '5500 Campanile Dr, San Diego', cal: 'Leadership calendar', about: 'How to run a meeting that ends on time: agendas, votes and who does what next.' },
      { id: 'e6', title: 'Trail restoration at Mission Trails', date: 'Sat, Mar 27', time: '8:00 AM–12:00 PM', week: 'Next week', credit: ['Service 4h'], signed: 9, cap: 16, lock: 'Thu, Mar 25 at 5:00 PM', my: 'none', org: 'pr', chair: 'sg', place: 'Mission Trails Regional Park', address: '1 Father Junipero Serra Trail, San Diego', cal: 'Service calendar', about: 'Clear and rebuild the Oak Canyon trail with the park’s rangers. Tools are provided; bring water and a hat.',
        linked: { part: 1, of: 3, parts: [['Trail restoration at Mission Trails', 'Sat, Mar 27'], ['Trail restoration, part 2', 'Sat, Apr 10'], ['Trail restoration, part 3', 'Sat, Apr 24']] } },
      { id: 'e8', title: 'Canyon cleanup', date: 'Sat, Apr 3', time: '9:00 AM–12:00 PM', week: 'April', credit: ['Service 3h'], signed: 4, cap: 20, lock: 'Thu, Apr 1 at 5:00 PM', my: 'none', org: 'pr', chair: 'en', place: 'Tecolote Canyon', address: '5180 Tecolote Rd, San Diego', cal: 'Service calendar' }
    ],
    past: [
      { id: 'p1', title: 'Blood drive volunteers', date: 'Sat, Mar 13', time: '9:00 AM–1:00 PM', credit: ['Service 3h', 'Fellowship 1'], signed: 9, cap: 10, state: 'to-close', org: 'pr', chair: 'ak', mine: true, place: 'Aztec Student Union', address: '6075 Aztec Walk, San Diego', cal: 'Service calendar', about: 'Check donors in, hand out snacks and keep the line moving for the San Diego Blood Bank.' },
      { id: 'p2', title: 'Coffee social', date: 'Wed, Mar 10', time: '10:00–11:00 AM', credit: ['Fellowship 1'], signed: 12, cap: 20, state: 'closed', approved: 11, org: 'hp', chair: 'gl', place: 'Starbucks, Aztec Walk', address: '5140 College Ave, San Diego', cal: 'Socials calendar' },
      { id: 'p3', title: 'Park cleanup at Balboa', date: 'Sat, Mar 6', time: '9:00 AM–12:00 PM', credit: ['Service 3h'], signed: 15, cap: 15, state: 'closed', org: 'pr', chair: 'jl', place: 'Balboa Park', address: '1549 El Prado, San Diego', cal: 'Service calendar' }
    ],
    // On the calendar only: Home's lists leave these out, and their own pages open from the calendar.
    calOnly: [
      { id: 'c1', title: 'Exec board meeting', date: 'Thu, Mar 18', time: '8:00–9:00 PM', credit: [], signed: 9, cap: 12, lock: 'Thu, Mar 18 at 12:00 PM', my: 'none', org: 'df', chair: 'ak', place: 'Aztec Student Union, Room 210', address: '6075 Aztec Walk, San Diego', cal: 'Exec board calendar' },
      { id: 'c2', title: 'Bowling social', date: 'Thu, Mar 25', time: '8:00–10:00 PM', credit: [], signed: 0, cap: 24, lock: 'Thu, Mar 25 at 12:00 PM', my: 'none', cancelled: true, org: 'hp', chair: 'gl', place: 'Kearny Mesa Bowl', address: '7585 Clairemont Mesa Blvd, San Diego', cal: 'Socials calendar' },
      { id: 'c9', title: 'Riverbank planting', date: 'Sat, Apr 10', time: '9:00 AM–12:00 PM', credit: ['Service 3h'], signed: 0, cap: 20, lock: 'Fri, Apr 9 at 6:00 PM', my: 'notopen', org: 'pr', chair: 'sg', place: 'San Dieguito River Park', address: '18372 Sycamore Creek Rd, Escondido', cal: 'Service calendar' },
      { id: 'c3', title: 'Potential New Member study hall', date: 'Wed, Mar 17', time: '6:00–7:00 PM', credit: [], signed: 6, cap: 20, lock: 'Wed, Mar 17 at 12:00 PM', my: 'none', org: 'am', chair: 'nw', place: 'Love Library, 2nd floor', address: '5500 Campanile Dr, San Diego', cal: 'Potential New Member program calendar' },
      { id: 'c4', title: 'Meeting minutes workshop', date: 'Tue, Mar 30', time: '6:00–7:00 PM', credit: ['Chapter meetings 1'], signed: 12, cap: 30, lock: 'Mon, Mar 29 at 5:00 PM', my: 'none', org: 'df', chair: 'nw', place: 'Aztec Student Union, Room 210', address: '6075 Aztec Walk, San Diego', cal: 'Chapter meetings calendar' }
    ],
    attendance: [
      { id: 'nw', what: 'Checked in 9:02 AM', d: 'ok' },
      { id: 'gl', what: 'Checked in 9:05 AM', d: 'ok' },
      { id: 'sg', what: 'Checked in 8:58 AM', d: null },
      { id: 'en', what: 'Sent attendance: “Came at 10”', d: null },
      { id: 'mb', what: 'Checked in 9:15 AM', d: 'ok', changed: 'Service 2h' },
      { id: 'hp', what: 'Signed up, didn’t check in', d: 'ex' },
      { id: 'lp', what: 'Sent a photo 9:00 AM', photo: true, d: null },
      { id: 'zm', what: 'Checked in 11:48 AM', d: 'no' },
      { id: 'ak', what: 'Signed up, didn’t check in', d: null }
    ],

    announcements: [
      { who: 'df', when: '2h ago', aud: 'PNMs, Actives, Associates and 3 more', urgent: true, text: 'Sunday’s chapter meeting moves to Room 220 in the student union. Same time, 6:00 PM.' },
      { who: 'hp', when: 'Yesterday', aud: 'Everyone', text: 'Spring formal tickets are on sale until Fri, Mar 26. What I owe says how to pay for yours.', img: { h: 200, alt: 'Spring formal flyer' } },
      { who: 'mc', when: 'Mon, Mar 8', aud: 'Actives', text: 'Spring dues are $85.00 and due Fri, Mar 19. Need a payment plan? Fill this in and I’ll get back to you:', links: [{ url: 'https://docs.google.com/forms/d/payment-plan' }] },
      // Link preview cards for readers (DESIGN.md › Components › Link preview card): an X post, and a page with no preview (a plain link).
      { who: 'jl', when: 'Sun, Mar 7', aud: 'Everyone', text: 'Great work at the beach cleanup, everyone. The Volunteer Center shared this:', links: [{ url: 'https://x.com/sdsuvolunteer/status/1897' }, 'Photos from the day are up too:', { url: 'https://example.org/cleanup-photos' }] }
    ],

    notifications: [
      // Newest first, today being Mon, Mar 15 (DESIGN.md › Bell and notifications; wording from Notification wording).
      // go: what the row opens; action: 'spot' (Accept spot, Decline) or 'task' (Mark as done, for a task the member ticks off); task: its id.
      { id: 'n-behind', icon: 'circle-alert', html: 'You’re behind on <b>Chapter meetings</b>.', when: '20m ago', day: 'Today', unread: true, go: 'tasks' },
      { id: 'n-spot', icon: 'clock', html: 'A spot opened for you at <b>Trivia night</b>. Accept it by 6:15 PM Mon, Mar 15.', when: '1h ago', day: 'Today', unread: true, go: 'event:e3', action: 'spot', event: 'e3' },
      // prio: an announcement's priority, which styles its row (Kingsley, 2026-12-08): urgent (danger), important (attention), standard (none).
      { id: 'n-ann', icon: 'megaphone', html: '<b>Diego Flores</b> posted an urgent announcement: Sunday’s chapter meeting moves to Room 220.', when: '2h ago', day: 'Today', unread: true, go: 'announcements', prio: 'urgent' },
      { id: 'n-task', icon: 'list-checks', html: 'New task: <b>Read the chapter bylaws</b>, due Fri, Apr 2.', when: '5h ago', day: 'Today', unread: false, go: 'task', action: 'task', task: 't-bylaws' },
      // One for the executive board only, with a Warning banner (styled by its tone), and an Important one.
      { id: 'n-exec', icon: 'megaphone', html: '<b>Priya Raman</b> posted an announcement: Tonight’s exec meeting moves to 8:00 PM, on Zoom.', when: '5h ago', day: 'Today', unread: false, go: 'announcements', tone: 'warning', exec: true },
      { id: 'n-ann3', icon: 'megaphone', html: '<b>Priya Raman</b> posted an important announcement: Someone is asking members for dues by text.', when: '7h ago', day: 'Today', unread: false, go: 'announcements', prio: 'important', popup: true },
      { id: 'n-close', icon: 'inbox', html: '<b>Blood drive volunteers</b> is waiting for you to close it.', when: 'Sun, Mar 14', day: 'Yesterday', unread: false, go: 'closing' },
      { id: 'n-ann2', icon: 'megaphone', html: '<b>Hannah Park</b> posted an announcement: Spring formal tickets are on sale until Fri, Mar 26.', when: 'Sun, Mar 14', day: 'Yesterday', unread: false, go: 'announcements' },
      // One with a pop-up.
      { id: 'n-must', icon: 'megaphone', html: '<b>Diego Flores</b> posted an announcement: Everyone driving to a service event needs their license on file by Fri, Mar 19.', when: 'Sun, Mar 14', day: 'Yesterday', unread: false, go: 'announcements', popup: true },
      { id: 'n-signed', icon: 'circle-check', html: 'You’re signed up for <b>Chapter meeting</b> on Sun, Mar 21.', when: 'Sun, Mar 14', day: 'Yesterday', unread: false, go: 'event:e4' },
      // The chapter blog (built in milestone 4): a new post, and one waiting for this officer's approval.
      { id: 'n-blog', icon: 'newspaper', html: 'New blog post: <b>Beach cleanup recap</b> by Jordan Lee.', when: 'Sat, Mar 13', day: 'Older', unread: false, go: 'blog-post:b1' },
      { id: 'n-blog2', icon: 'newspaper', html: '<b>Zoe Martinez</b> submitted <b>My first service project</b> for approval.', when: 'Sat, Mar 13', day: 'Older', unread: false, go: 'blog-post:b7' },
      { id: 'n-overdue', icon: 'circle-alert', html: '<b>Sign up for a spring interview slot</b> was due Fri, Mar 12.', when: 'Sat, Mar 13', day: 'Older', unread: false, go: 'tasks', action: 'task', task: 't-int' },
      { id: 'n-dues', icon: 'wallet', html: 'You owe $40.00 for <b>Spring 2027 dues</b>, due Fri, Mar 19.', when: 'Fri, Mar 12', day: 'Older', unread: false, go: 'owe' },
      { id: 'n-att', icon: 'circle-check', html: 'Your attendance at <b>Coffee social</b> was approved: Fellowship 1.', when: 'Thu, Mar 11', day: 'Older', unread: false, go: 'event:p2' }
    ],

    files: [
      { name: 'Spring 2027 calendar.pdf', kind: 'file-text', meta: 'PDF', updated: 'Updated Mar 2' },
      { name: 'Bylaws.pdf', kind: 'file-text', meta: 'PDF', updated: 'Updated Jan 18' },
      { name: 'Service hours log.csv', kind: 'file-spreadsheet', meta: 'CSV', updated: 'Updated Mar 12' },
      { name: 'Spring formal flyer.png', kind: 'image', meta: 'PNG', updated: 'Updated Mar 9' },
      { name: 'Potential New Member handbook.pdf', kind: 'file-text', meta: 'PDF', updated: 'Updated Jan 21' },
      { name: 'Meeting minutes, Mar 7.pdf', kind: 'file-text', meta: 'PDF', updated: 'Updated Mar 8' }
    ],

    links: ['Chapter website', 'Discord', 'Service hour form'],

    rosterCheck: [
      { id: 'nw', email: 'noah.williams@example.ed', phone: '', type: 'Active', birthday: 'Apr 2', major: '', flag: ['attention', 'Missing fields'], flag2: ['danger', 'Email bounces'] },
      { id: 'gl', email: 'grace.liu@example', phone: '(619) 555-0177', type: 'Active', birthday: 'Sep 30', major: 'Biology', flag: ['danger', 'Email bounces'] },
      { id: 'lp', email: 'liam.patel@example.edu', phone: '(619) 555-0119', type: 'Potential New Member', birthday: '', major: '', flag: ['attention', 'Missing fields'] },
      { id: 'mc', email: 'maya.chen@example.edu', phone: '(619) 555-0131', type: 'Active', birthday: 'Jun 11', major: 'Accounting', flag: null },
      { id: 'sg', email: 'sofia.garcia@example.edu', phone: '(619) 555-0154', type: 'Active', birthday: '', major: 'Nursing', flag: ['attention', 'Missing fields'] },
      { id: 'zm', email: 'zoe.martinez@example.edu', phone: '(619) 555-0162', type: 'Potential New Member', birthday: 'Dec 1', major: 'Kinesiology', flag: null }
    ],

    importCols: [
      { col: 'Full name', sample: 'Diego Flores, Maya Chen, Alex Kim', to: 'Name' },
      { col: 'E-mail', sample: 'diego.flores@example.edu, maya.chen@example.edu', to: 'Email' },
      { col: 'Cell', sample: '(619) 555-0148, (619) 555-0131', to: 'Phone' },
      { col: 'Class', sample: 'Fall 2023, Spring 2025, Fall 2025', to: 'PNM class' },
      { col: 'Status', sample: 'Active, Active, Alumni', to: 'Status' },
      { col: 'Notes', sample: 'Moved to Austin, (blank)', to: 'Don’t import' }
    ],
    importRows: [
      ['Diego Flores', ['success', 'Ready'], 'diego.flores@example.edu', 'Fall 2023', '', 'Active', '(619) 555-0119'],
      ['Devon Marsh', ['success', 'Ready'], 'devon.marsh@example.edu', 'Fall 1987', 'PNM class “Fall 1987” isn’t one of the chapter’s terms. It’s kept as written.', 'Alumni', '(858) 555-0104'],
      ['Maya Chen', ['danger', 'Bad email'], 'maya.chen@example', 'Spring 2025', '', 'Active', '(619) 555-0137'],
      ['—', ['danger', 'Missing name'], 'old.member@example.edu', 'Fall 2016', '', 'Alumni', ''],
      ['Diego Flores', ['danger', 'Duplicate'], 'diego.flores@example.edu', 'Fall 2023', '', 'Active', '(619) 555-0119'],
      ['Nina Shah', ['', 'No email'], '', 'Spring 2020', '', 'Alumni', '(619) 555-0152'],
      ['Ben Carter', ['success', 'Ready'], 'ben.carter@example.edu', 'Fall 2019', '', 'Alumni', '(619) 555-0129'],
      ['Chloe Wright', ['success', 'Ready'], 'chloe.wright@example.edu', 'Spring 2021', '', 'Alumni', '(619) 555-0150']
    ],

    meters: [
      { box: 'Database', plan: 'Neon free plan', items: [
        { name: 'Compute hours', state: 'out', pct: 71, fig: '71.3 of 100 hours', note: 'Runs out Mar 24 at this pace', cost: 'The paid plan would cost about $6.40 for the rest of March.', aria: 'Compute hours, 71.3 of 100 used, runs out early' },
        { name: 'Storage', state: 'ok', pct: 36, fig: '0.18 of 0.5 GB', note: 'No monthly reset', aria: 'Storage, 0.18 of 0.5 GB used, within limit' },
        { name: 'Data transfer', state: 'ok', pct: 24, fig: '1.2 of 5 GB', note: 'Resets Apr 1', aria: 'Data transfer, 1.2 of 5 GB used, within limit' } ] },
      { box: 'Hosting', plan: 'Vercel Hobby plan', items: [
        { name: 'Function time', state: 'ok', pct: 12, fig: '12 of 100 GB-hours', note: 'Resets Apr 1', aria: 'Function time, 12 of 100 used, within limit' },
        { name: 'Image optimisations', state: 'fail', service: 'Vercel' } ] }
    ],

    // Calendar. Day numbers are March 2027 (Mar 1 is a Monday); 32+ means April.
    // k: 'c' chapter, 's' signed up (or held), 'g' the member's own Google event. s/e: start and end in hours.
    calendars: ['Service', 'Fellowship', 'Leadership', 'Chapter meetings', 'Socials', 'Potential New Member program', 'Exec board'],
    // Who can see a chapter calendar that's for some people (Kingsley, 2026-12-09). Members without access never see it or its events.
    calRestricted: { 'Exec board': 'Executive board' },
    // Subscribed calendars (Kingsley, 2026-12-09): Google calendars from outside HQ, read-only. k: 'x'. pub: the calendar is public in Google.
    subCals: ['Gamma Omicron'],
    subEvents: [
      { d: 20, s: 10, e: 14, k: 'x', t: 'Inter-chapter service day', cal: 'Gamma Omicron', place: 'Chicano Park', pub: true, desc: 'Every chapter in the section is welcome. We’re repainting the kiosk murals and clearing the planters. Bring water and closed-toe shoes.' },
      { d: 26, s: 18, e: 21, k: 'x', t: 'Gamma Omicron chartering banquet', cal: 'Gamma Omicron', place: 'Town and Country, Atlas Ballroom', pub: true, desc: 'Our 40th chartering banquet. Tickets for visiting brothers are $35 at the door.' },
      // No title in Google: HQ shows it as Untitled event.
      { d: 23, s: 12, e: 13, k: 'x', t: 'Untitled event', cal: 'Gamma Omicron', pub: true }
    ],
    googleCals: ['Personal', 'CS classes', 'Holidays in United States'],
    // Requirement and calendar colors (DESIGN.md): requirements first (Service, Fellowship, Leadership, Chapter meetings), then other calendars.
    calColors: { 'Service': 'blue', 'Fellowship': 'green', 'Leadership': 'purple', 'Chapter meetings': 'orange', 'Socials': 'pink', 'Potential New Member program': 'yellow', 'Exec board': 'red', 'Gamma Omicron': 'gray' },
    colorOrder: ['gray', 'blue', 'green', 'yellow', 'orange', 'red', 'pink', 'purple'],
    calEvents: [
      { d: 6, s: 9, e: 12, k: 's', t: 'Park cleanup at Balboa', id: 'p3', cal: 'Service', place: 'Balboa Park' },
      { d: 7, s: 18, e: 19.5, k: 's', t: 'Chapter meeting', id: 'e4', cal: 'Chapter meetings', place: 'Student union, Room 220' },
      { d: 10, s: 10, e: 11, k: 'c', t: 'Coffee social', id: 'p2', cal: 'Socials', place: 'Starbucks, Aztec Walk' },
      { d: 13, s: 9, e: 13, k: 's', t: 'Blood drive volunteers', id: 'p1', cal: 'Service', place: 'Student union' },
      { d: 14, s: 18, e: 19.5, k: 's', t: 'Chapter meeting', id: 'e4', cal: 'Chapter meetings', place: 'Student union, Room 220' },
      { d: 16, s: 15, e: 17, k: 's', t: 'Library book sale setup', id: 'e7', cal: 'Service', place: 'Love Library, Room 430' },
      { d: 17, s: 18, e: 19, k: 'c', t: 'Potential New Member study hall', id: 'c3', cal: 'Potential New Member program', place: 'Love Library, 2nd floor' },
      { d: 18, s: 14, e: 17, k: 'c', t: 'Beach cleanup at Mission Bay', id: 'e1', cal: 'Service', place: 'De Anza Cove, Mission Bay', clash: true },
      { d: 18, s: 20, e: 21, k: 'c', t: 'Exec board meeting', id: 'c1', cal: 'Exec board', place: 'Student union, Room 210' },
      { d: 19, s: 19, e: 20.5, k: 's', t: 'Trivia night', id: 'e3', cal: 'Fellowship', place: 'Student union, Room 220', held: true },
      { d: 20, s: 9, e: 12, k: 'c', t: 'Food bank sorting shift', id: 'e2', cal: 'Service', place: 'San Diego Food Bank', full: true },
      { d: 21, s: 18, e: 19.5, k: 's', t: 'Chapter meeting', id: 'e4', cal: 'Chapter meetings', place: 'Student union, Room 220' },
      { d: 24, s: 19, e: 20.5, k: 'c', t: 'Leadership workshop', id: 'e5', cal: 'Leadership', place: 'Arts and Letters, Room 101', waiting: true },
      { d: 25, s: 20, e: 22, k: 'c', t: 'Bowling social', id: 'c2', cal: 'Socials', place: 'Kearny Mesa Bowl', cancelled: true },
      { d: 27, s: 8, e: 12, k: 'c', t: 'Trail restoration at Mission Trails', id: 'e6', cal: 'Service', place: 'Mission Trails Regional Park' },
      { d: 28, s: 18, e: 19.5, k: 's', t: 'Chapter meeting', id: 'e4', cal: 'Chapter meetings', place: 'Student union, Room 220' },
      { d: 30, s: 18, e: 19, k: 'c', t: 'Meeting minutes workshop', id: 'c4', cal: 'Chapter meetings', place: 'Student union, Room 210' },
      { d: 34, s: 9, e: 12, k: 'c', t: 'Canyon cleanup', id: 'e8', cal: 'Service', place: 'Tecolote Canyon' },
      { d: 41, s: 9, e: 12, k: 'c', t: 'Riverbank planting', id: 'c9', cal: 'Service', place: 'San Dieguito River Park', opens: 'Mon, Mar 22' } // its sign-ups aren't open yet
    ],
    googleEvents: [
      { days: [2, 4, 9, 11, 16, 18, 23, 25, 30], s: 16, e: 17.84, t: 'CS 210 lab', cal: 'CS classes' },
      { days: [17], s: 10, e: 11, t: 'Dentist', cal: 'Personal' },
      { days: [18], s: 12, e: 13, t: 'Office hours', cal: 'CS classes' },
      { days: [13, 27], s: 13, e: 17, t: 'Work shift', cal: 'Personal' },
      { days: [31], allDay: true, t: 'César Chávez Day', cal: 'Holidays in United States' },
      // A copy of a chapter event the member saved to Google themselves. HQ hides it and marks the chapter event instead.
      { days: [17], s: 18, e: 19, t: 'Potential New Member study hall', cal: 'Personal', copyOf: 'c3' }
    ],

    // 2026-12-08: announcement channels (refined the same day). More announcements, shown in date order among the ones above
    // (screens.js › annAll): banner: a banner's tone (urgent | warning | notice; the first announcement's urgent: true is an urgent banner),
    // popup: the pop-up's title (shown in one window on opening HQ). Live banners page "1 of 3", latest first.
    annMore: [
      { key: 'exec', who: 'pr', when: '5h ago', aud: 'Executive board', exec: true, banner: 'warning', after: 0, text: 'Tonight’s exec meeting moves to 8:00 PM, on Zoom. The link is in the exec chat.' },
      { key: 'pop2', who: 'pr', when: '7h ago', aud: 'Everyone', important: true, popup: 'Pay dues only to the Treasurer', after: 0, text: 'Someone is asking members for dues by text. Pay only the Treasurer, Maya Chen, or @apo-sdsu on Venmo, as What I owe says.' },
      { key: 'notice', who: 'am', when: 'Sun, Mar 14, 8:45 PM', aud: 'PNMs, Actives, Associates and 3 more', banner: 'notice', after: 1, text: 'Leadership workshop sign-ups lock Tue, Mar 23. It’s full, so join the waiting list if you want in.' },
      { key: 'pop1', who: 'df', when: 'Sun, Mar 14, 8:30 PM', aud: 'Everyone', popup: 'License and insurance by Fri, Mar 19', after: 1, text: 'Everyone driving to a service event needs their license and insurance on file by Fri, Mar 19. Add them on your profile, or you can’t drive in a carpool after that.', img: { h: 180, alt: 'A driver’s license and an insurance card on a table' } }
    ],
    // Scheduled announcements (the Scheduled tab, for people with Post announcements).
    annScheduled: [
      { key: 'lastweek', who: 'ak', when: 'Posts Fri, Mar 19, 9:00 AM', aud: 'Everyone', banner: 'notice', text: 'Last week for spring formal tickets. They’re on sale until Fri, Mar 26.' }
    ],

    // The chapter blog (built in milestone 4; DESIGN.md › The chapter blog). Newest first. cats: category keys; pub: Public; reads: members
    // who opened it (Most read); st: published | waiting | draft | sent (sent back) ; cover: a placeholder picture's tone, or none.
    blogCats: [['recap', 'Recap', 12], ['service', 'Service', 9], ['fellowship', 'Fellowship', 6], ['spotlight', 'Spotlight', 4]],
    blog: [
      { id: 'b1', title: 'Beach cleanup recap: 412 pounds off Mission Bay', by: 'jl', date: 'Mar 12', full: 'Fri, Mar 12, 2027', min: 4, cats: ['recap', 'service'], pub: true, reads: 212, cover: 'sea', st: 'published',
        excerpt: 'Thirty-one of us met at De Anza Cove at 8 AM with gloves, buckets and far too much coffee. By noon we’d filled 26 bags, and the conservancy weighed them on the spot.' },
      { id: 'b2', title: 'Spotlight: Maya Chen keeps the chapter’s books', by: 'hp', date: 'Mar 9', full: 'Tue, Mar 9, 2027', min: 3, cats: ['spotlight'], pub: false, reads: 61, cover: 'warm', st: 'published',
        excerpt: 'Our treasurer has run dues, the store and three budgets this year. We asked her how she does it, and what she wants every new member to know about money in the chapter.' },
      { id: 'b3', title: 'What we learned at the leadership retreat', by: 'am', date: 'Mar 4', full: 'Thu, Mar 4, 2027', min: 6, cats: ['fellowship'], pub: true, reads: 37, cover: 'forest', st: 'published',
        excerpt: 'Two days in Julian, six workshops and one very competitive game of charades. Here are the five ideas we’re bringing back to chapter meetings this term.' },
      { id: 'b4', title: 'Food bank shifts: how to sign up and what to bring', by: 'pr', date: 'Feb 26', full: 'Fri, Feb 26, 2027', min: 2, cats: ['service'], pub: false, reads: 29, cover: null, st: 'published',
        excerpt: 'The San Diego Food Bank has Saturday morning shifts all term. Closed-toe shoes, a water bottle and your HQ sign-up are all you need.' },
      { id: 'b5', title: 'Winter social recap', by: 'en', date: 'Feb 19', full: 'Fri, Feb 19, 2027', min: 3, cats: ['recap', 'fellowship'], pub: true, reads: 55, cover: 'night', st: 'published',
        excerpt: 'Ice skating at the Kroc Center, hot chocolate after, and a surprise visit from three alumni. Photos are in shared files.' },
      { id: 'b6', title: 'Spotlight: our Spring 2027 PNM class', by: 'df', date: 'Feb 12', full: 'Fri, Feb 12, 2027', min: 5, cats: ['spotlight'], pub: true, reads: 70, cover: 'warm', st: 'published',
        excerpt: 'Eighteen potential new members joined this term. Meet them, find out where they’re from and what got them into service.' },
      // Waiting for approval (Zoe isn't a publisher), and the demo member's own drafts.
      { id: 'b7', title: 'My first service project', by: 'zm', date: 'Mar 13', full: 'Sat, Mar 13, 2027', min: 2, cats: ['service'], pub: false, reads: 0, cover: 'sea', st: 'waiting',
        excerpt: 'I was nervous walking into the food bank on Saturday. Three hours later I’d packed 140 boxes and made four friends.' },
      { id: 'b8', title: 'Chapter meeting notes, explained', by: 'ak', date: 'Mar 14', min: 1, cats: [], pub: false, reads: 0, cover: null, st: 'draft', edited: 'Edited 2h ago', excerpt: '' },
      { id: 'b9', title: 'Carpool recap from the trail restoration', by: 'ak', date: 'Mar 11', min: 2, cats: ['recap'], pub: true, reads: 0, cover: 'forest', st: 'sent', edited: 'Sent back by Diego Flores · Mon, Mar 15', note: 'Add who drove and the total hours.', excerpt: '' }
    ],

    backupCodes: ['4f7k-29qd', 'm3x8-p2vt', 'h6rn-75cw', 'q9bz-k41e', 'w2td-8jxa', 'c5ym-3nfg', 'r8ue-61hs', 'z4pk-9dwb', 'j7ga-2tqm', 'x1vh-5ecr'],
    authKey: 'JBSW Y3DP EHPK 3PXP KQ4R 2LMN 7YTA'
  };
})();
