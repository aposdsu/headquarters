/* Private messages (DESIGN.md › Layout › Messages), behind the Messages feature switch, off at launch. Every name, message, date and
   time is placeholder data. One route: messages (the list; on tablets and desktop with a conversation beside it) and messages:<id>.
   In the demo, rs:/rsm: acts change a screen's state (demo.js); msg:<command> acts go to MSGS.act below.
   ctx.msgs: the switch is on, so the menu, the app bar and profiles show Messages. Frames elsewhere leave it off, as at launch. */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  // Lucide icons this file adds (ISC licence, copied from github.com/lucide-icons/lucide icons/*.svg).
  var ADD = {
    send: '<path d="M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z" /><path d="M20.7 3.3 9.34 14.66" />',
    flag: '<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528" />',
    ban: '<path d="M4.929 4.929 19.07 19.071" /><circle cx="12" cy="12" r="10" />',
    paperclip: '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />',
    smile: '<circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><path d="M9 9h.01" /><path d="M15 9h.01" />',
    'smile-plus': '<path d="M22 11v1a10 10 0 1 1-9-10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><path d="M9 9h.01" /><path d="M15 9h.01" /><path d="M16 5h6" /><path d="M19 2v6" />',
    reply: '<path d="M20 18v-2a4 4 0 0 0-4-4H4" /><path d="m9 17-5-5 5-5" />',
    'bell-off': '<path d="M10.268 21a2 2 0 0 0 3.464 0" /><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742" /><path d="m2 2 20 20" /><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05" />'
  };
  for (var ic in ADD) if (!window.ICONS[ic]) window.ICONS[ic] = ADD[ic];

  var FORMER = 'former';
  var M = function (id) { return D.member(id); };
  var nm = function (id) { return id === FORMER ? 'Former member' : U.name(M(id)); };
  var first = function (id) { return id === FORMER ? 'Former member' : M(id).first; };

  /* ---------- Placeholder conversations ---------- */
  // m: [who, text, time, extra]; 'me' is the signed-in member; a string is a day; {sys} is a line about the group.
  var CONV = {
    jl: { with: 'jl', when: '2:14 PM', unread: 2, m: ['Fri, Mar 12',
      ['me', 'Are you taking photos on Saturday?', '4:02 PM'], ['jl', 'Yep, bringing the good camera.', '4:10 PM'], 'Today',
      ['me', 'Do we have enough drivers for the beach cleanup?', '1:58 PM'], ['me', 'I count three so far.', '1:58 PM'],
      ['jl', 'Four with Noah. He signed up last night, so everyone on the list has a seat.', '2:14 PM'], ['jl', 'Here’s the parking map: sandiego.gov/mission-bay', '2:14 PM']] },
    formal: { name: 'Spring formal', people: ['hp', 'ak', 'mc', 'gl', 'en', 'am'], owner: 'hp', when: '1:32 PM', unread: 5, m: ['Today',
      { sys: 'Hannah Park added Aisha Mohammed · 12:05 PM' }, ['hp', 'The venue needs a final count by Friday.', '12:06 PM'], ['hp', 'Can someone chase the people who haven’t answered?', '12:06 PM'],
      ['me', 'I can do that tonight.', '12:20 PM'], ['gl', 'Thanks! There are 11 left.', '1:30 PM'], ['mc', 'The deposit is paid.', '1:32 PM', { re: [['👍', ['hp', 'me', 'gl']], ['🎉', ['en']]] }]] },
    // More than 20 people: no words in the list, no Seen, no typing. n is its size; only the frames that ask for it (st.big, or its id) list it.
    chapter: { name: 'Whole chapter', n: 150, people: ['hp', 'ak', 'mc', 'gl', 'en', 'am', 'nw', 'pr'], owner: 'hp', when: '1:50 PM', unread: 1, m: ['Today', { sys: 'Hannah Park started the group · 1:40 PM' },
      ['hp', 'Dinner after the meeting tonight, everyone’s welcome.', '1:41 PM'], ['nw', 'I can drive four people.', '1:46 PM'], ['gl', 'Save me a seat!', '1:50 PM', { re: [['👍', ['hp', 'nw', 'pr']]] }]] },
    pr: { with: 'pr', when: '11:20 AM', m: ['Today', ['pr', 'Can you send me the minutes from Sunday?', '11:02 AM'], ['me', 'Just posted them in Shared files.', '11:20 AM', { seen: true }]] },
    // Photos, a file, a link's preview card, a reply, a mention, emoji on their own, and a pinned message.
    beach: { name: 'Beach cleanup', people: ['nw', 'jl', 'pr', 'gl', 'mc'], owner: 'nw', when: '3:05 PM', pin: ['nw', 'Meet at 2700 N Mission Bay Dr at 9:00. Park on the east side.'], m: ['Today',
      ['nw', 'The volunteer page has the waiver.', '2:30 PM', { url: 'missionbayconservancy.org/volunteer', link: { kind: 'web', site: 'Mission Bay Conservancy', title: 'Volunteer with us', desc: 'Shoreline cleanups every Saturday, all supplies provided.', img: 'right', url: 'https://missionbayconservancy.org/volunteer' } }],
      ['jl', 'From last time:', '2:41 PM', { ph: 3 }], ['gl', '', '2:44 PM', { file: ['Cleanup checklist.pdf', 'PDF · 240 KB'] }],
      ['pr', '@ME can you bring the gloves?', '2:58 PM', { re: [['🧤', ['nw']], ['👍', ['gl', 'mc']]] }], ['me', 'Yes, two boxes.', '3:01 PM', { q: ['pr', '@ME can you bring the gloves?'] }], ['nw', '🎉🙌', '3:05 PM']] },
    trio: { people: ['ak', 'nw', 'gl', 'en'], owner: 'nw', when: 'Yesterday', m: ['Yesterday', ['nw', 'Carpool leaves from the library at 7:30.', '6:40 PM']] },
    mc: { with: 'mc', when: 'Sat', muted: true, m: ['Sat, Mar 13', ['mc', 'Your reimbursement went out today.', '3:15 PM']] },
    df: { with: 'df', when: 'Mar 10', m: ['Wed, Mar 10', ['me', 'Agenda is ready for you to look at.', '9:12 AM'], ['df', 'Looks good to me.', '9:40 AM', { edited: true }]] },
    bc: { with: 'bc', when: 'Mar 4', m: ['Thu, Mar 4', ['bc', 'Good luck with rush! Happy to help with interviews.', '5:21 PM']] },
    former: { with: FORMER, when: 'Feb 19', m: ['Fri, Feb 19', ['me', 'Thanks for everything this term.', '2:00 PM']] }
  };
  CONV.beach.m.forEach(function (x) { if (Array.isArray(x)) { x[1] = x[1].replace('@ME', '@' + nm(D.me)); if (x[3] && x[3].q) x[3].q[1] = x[3].q[1].replace('@ME', '@' + nm(D.me)); } });
  var ORDER = ['jl', 'formal', 'pr', 'trio', 'mc', 'df', 'bc', 'former'];
  var DEMO = { sent: {}, read: {} }; // what the demo typed and opened
  function isGroup(c) { return !!c.people; }
  function others(c) { return (c.people || []).filter(function (p) { return p !== D.me; }); }
  function title(c, st) { if (!isGroup(c)) return nm(c.with); return (st && st.gname) || c.name || others(c).map(first).join(', '); }
  function cav(c, size) { return isGroup(c) ? U.av(null, size, { icon: 'users' }) : c.with === FORMER ? '<span class="av s' + size + ' av-former" aria-hidden="true">' + I('user', 16) + '</span>' : U.av(c.with, size); }
  // Who has HQ open now. st.nodots: the member turned it off.
  var ONLINE = ['jl', 'mc', 'gl'], PINNED = { formal: 1 };
  function isPinned(id, st) { return !!PINNED[id] && !(st && st.nopins); }
  function isOn(st, p) { return !(st && st.nodots) && ONLINE.indexOf(p) >= 0; }
  function dotted(html, on) { return on ? '<span class="ms-on">' + html + '</span>' : html; }
  function msgs(ctx, id) { var c = CONV[id]; return c.m.concat(ctx.demo && DEMO.sent[id] || []); }
  function last(ctx, id) { var l = msgs(ctx, id).filter(function (x) { return Array.isArray(x); }); return l[l.length - 1]; }
  // Web addresses are links, and @ with a member's name is a mention. Nothing else is formatted.
  function text(t) {
    t = t || '';
    D.members.forEach(function (x) { var n = '@' + U.name(x), i = t.indexOf(n); if (i >= 0) t = t.slice(0, i) + '\u0001' + (x.id === D.me ? 'm' : 'o') + n + '\u0002' + t.slice(i + n.length); });
    return esc(t).replace(/\u0001m([^\u0002]*)\u0002/g, '<span class="ms-men me">$1</span>').replace(/\u0001o([^\u0002]*)\u0002/g, '<span class="ms-men">$1</span>').replace(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:gov|org|com|edu)(?:\/[^\s<]*)?)/gi, '<a href="#" data-act="toast:Opens in a new tab.">$1</a>'); }

  // One to three emoji and nothing else: shown large, with no bubble.
  function bigEmoji(t) { return /^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*\s*){1,3}$/u.test(t || ''); }
  function photo(i, act, more) { return '<button type="button" class="ms-ph" aria-label="Photo ' + (i + 1) + ' (placeholder), opens full size" data-act="' + act + 'overlay=photo">' + I('image', 24) + (more ? '<span class="more">+' + more + '</span>' : '') + '</button>'; }
  function photos(n, act) { var h = ''; for (var i = 0; i < Math.min(n, 4); i++) h += photo(i, act, i === 3 && n > 4 ? n - 4 : 0); return '<div class="ms-phs n' + Math.min(n, 4) + '">' + h + '</div>'; }
  // A photo that didn't load ('fail'), or one HQ has deleted ('gone').
  function noPhoto(why) { return '<div class="ms-ph no">' + I('image-off', 24) + '<span>' + (why === 'gone' ? 'This photo is no longer available.' : 'Couldn’t load this photo.') + '</span></div>'; }
  // What a quote says when its message can't be shown. It goes nowhere, so it isn't a button.
  var NOQUOTE = { del: 'Message deleted', blocked: 'Message from someone you blocked', early: 'An earlier message' };
  function fileRow(f) { return '<a href="#" class="ms-file" data-act="toast:Downloads the file."><span class="ic">' + I('file-text', 16) + '</span><span class="tx"><span class="nm">' + esc(f[0]) + '</span><span class="s">' + esc(f[1]) + '</span></span></a>'; }
  function what(l) { var o = l[3] || {}; return o.poll ? 'Poll: ' + l[1] : o.del ? 'Message deleted' : l[1] || (o.ph ? (o.ph === 1 ? 'Photo' : o.ph + ' photos') : o.file ? o.file[0] : ''); }

  /* ---------- The list ---------- */
  function convRow(ctx, id, st) {
    var c = CONV[id], l = last(ctx, id), un = c.unread && st.id !== id && !(ctx.demo && DEMO.read[id]) ? c.unread : 0;
    var big = c.n > 20, by = big ? '' : l[0] === 'me' ? 'You: ' : isGroup(c) ? first(l[0]) + ': ' : '';
    return '<a href="#" class="ms-row' + (st.id === id ? ' cur' : '') + (un ? ' un' : '') + '"' + (st.dock ? ' data-act="msg:dockid:' + id + '"' : ' data-go="messages:' + id + '"') + (st.id === id ? ' aria-current="true"' : '') + '>' + dotted(cav(c, 40), isOn(st, c.with)) +
      '<span class="ms-rm"><span class="ms-r1"><span class="nm">' + esc(title(c, id === 'formal' ? st : null)) + '</span>' + (isOn(st, c.with) ? '<span class="sr">, online</span>' : '') + (isPinned(id, st) ? I('pin', 16) + '<span class="sr">Pinned</span>' : '') + (c.muted ? I('bell-off', 16) + '<span class="sr">Muted</span>' : '') + '<span class="t">' + esc(ctx.demo && DEMO.sent[id] ? 'Now' : c.when) + '</span></span>' +
      '<span class="ms-r2"><span class="s">' + esc(big ? (un ? (st.men ? 'Hannah mentioned you' : 'New messages') : c.n + ' people') : by + what(l)) + '</span>' + (un && big ? '<span class="ms-dot" aria-hidden="true"></span>' : un ? '<span class="badge" aria-label="' + un + ' unread"><span class="lt">' + un + '</span></span>' : '') + '</span></span></a>';
  }
  function skel(n) { var h = ''; for (var i = 0; i < n; i++) h += '<div class="ms-row sk"><span class="skel ms-ska"></span><span class="ms-rm"><span class="skel" style="width:' + [55, 40, 62, 48, 58][i % 5] + '%"></span><span class="skel" style="width:' + [80, 90, 70, 84, 66][i % 5] + '%"></span></span></div>'; return h; }
  var PAUSED = 'Messages are paused until 5:00 PM.';
  function listBody(ctx, st) {
    var q = (st.q || '').toLowerCase(), top = function (a, b) { return isPinned(b, st) - isPinned(a, st); }, ids = (st.big || st.id === 'chapter' ? ['jl', 'chapter'].concat(ORDER.slice(1)) : ORDER).slice().sort(top).filter(function (id) { var c = CONV[id]; return !q || (title(c) + ' ' + others(c).map(nm).join(' ')).toLowerCase().indexOf(q) >= 0; });
    var body;
    if (st.list === 'loading') body = '<div aria-busy="true" aria-label="Loading messages">' + skel(7) + '</div>';
    else if (st.list === 'slow') body = '<div aria-busy="true"><p class="ms-note" role="status">Still loading…</p>' + skel(5) + '</div>';
    else if (st.list === 'failed') body = '<div class="ms-pad">' + U.flash('danger', 'Couldn’t load your messages.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rsm:messages:list=' }) + '</div>' }) + '</div>';
    else if (st.list === 'paused') body = U.empty({ icon: 'clock', title: PAUSED, text: 'HQ reached today’s limit for messages. Everything else in HQ works, and nothing you sent is lost.' });
    else if (st.list === 'empty') body = U.empty({ icon: 'message-square', title: 'No messages yet.', text: 'Message anyone in the chapter, or start a group.' });
    else if (!ids.length) body = U.empty({ icon: 'search', title: 'No conversations match “' + st.q + '”.', text: 'Search finds people and group names, not what was said.' });
    else body = '<nav class="ms-rows" aria-label="Conversations">' + ids.map(function (id) { return convRow(ctx, id, st); }).join('') + '</nav>' + (st.more ? skel(2) : '');
    return body;
  }
  function listPane(ctx, st) {
    var bare = st.list === 'empty' || st.list === 'paused', body = listBody(ctx, st);
    return '<section class="ms-list"><div class="ms-lh"><h1 class="t-page">Messages</h1>' + (st.list === 'paused' ? '' : U.btn(ctx.size === 'tablet' ? 'New' : 'New message', { icon: 'square-pen', size: isP(ctx) ? null : 'md', aria: ctx.size === 'tablet' ? 'New message' : null, act: 'rsm:messages:overlay=new' })) + '</div>' +
      (bare ? '' : '<div class="ms-lq">' + U.input({ icon: 'search', ph: 'Search conversations', live: true, id: 'ms-q', aria: 'Search conversations', value: st.q || '', clear: !!st.q, clearAct: 'rsm:messages:q=' }) + '</div>') +
      '<div class="ms-ls main-scroll">' + (st.offline && !bare ? '<p class="ms-note" role="status">You’re offline. These may be out of date.</p>' : '') + body + '</div></section>';
  }

  /* ---------- A conversation ---------- */
  // An HQ event someone linked to: what's true of it now. as: what the member can do (in | full | locked | line | over | off).
  function evCard(id, as) {
    var e = D.events.filter(function (x) { return x.id === id; })[0], ln = function (i, t) { return '<div class="ln">' + I(i, 16) + '<span>' + esc(t) + '</span></div>'; };
    var say = { in: ['circle-check', 'You’re signed up'], locked: ['lock', 'Sign-ups are locked'], line: ['clock', 'You’re 4th in line'], soon: ['clock', 'Sign-ups open Tue, Mar 9 at 5:00 PM'], some: ['lock', 'Only some people can sign up'], held: ['clock', 'A spot is held for you'] }[as];
    return '<div class="ms-evc"><div class="t"><a href="#" data-go="event:' + id + '">' + esc(e.title) + '</a>' + (as === 'off' ? U.lbl('danger', 'Cancelled') : '') + '</div>' + ln('calendar', e.date + ' · ' + e.time) + ln('map-pin', e.place + (as === 'open' ? ' +1 more' : '')) + ln('users', as === 'open' ? e.signed + ' signed up' : (as === 'full' || as === 'line' || as === 'held' ? e.cap : e.signed + (as === 'in' ? 1 : 0)) + ' of ' + e.cap + ' spots') +
      (say ? '<div class="st ' + as + '">' + I(say[0], 16) + '<span>' + say[1] + '</span>' + (as === 'held' ? '<a href="#" data-go="event:' + id + '">View event</a>' : '') + '</div>' : as === 'full' ? '<div class="st"><span>This event is full</span><a href="#" data-go="event:' + id + '">View event</a></div>' : as === 'over' ? '<div class="st"><span>This event is over</span></div>' : as === 'off' ? '' : U.btn('Sign up', { full: true, act: 'toast:Signed up.' })) + '</div>';
  }
  // poll: { opts: [[words, who voted]], many, ended }
  function pollBox(q, p, act, i, sel) {
    var most = Math.max.apply(null, p.opts.map(function (o) { return o[1].length; })), all = {}; p.opts.forEach(function (o) { o[1].forEach(function (v) { all[v] = 1; }); });
    var n = Object.keys(all).length;
    return '<div class="ms-poll"><div class="q" data-act="' + act + 'sel=' + (sel ? '' : i) + '">' + esc(q) + '</div><div class="k">' + (p.ended ? 'Poll ended' : p.many ? 'Choose any' : 'Choose one') + '</div><div role="group" aria-label="' + esc(q) + '">' +
      p.opts.map(function (o) { var on = o[1].indexOf('me') >= 0, v = o[1].length; return '<button type="button" class="po' + (p.ended && v === most ? ' won' : '') + '" aria-pressed="' + on + '"' + (p.ended ? ' disabled' : ' data-act="toast:' + (on ? 'Vote taken back.' : 'Voted.') + '"') + ' aria-label="' + esc(o[0]) + ', ' + v + (v === 1 ? ' vote' : ' votes') + '"><span class="' + (p.many ? 'cb' : 'rb') + (on ? ' on' : '') + '">' + (p.many && on ? I('check', 16) : '') + '</span><span class="w">' + esc(o[0]) + '</span><span class="n">' + v + '</span><span class="pbar meter"><i style="width:' + (n ? Math.round(v / n * 100) : 0) + '%"></i></span></button>'; }).join('') +
      '</div><div class="f"><span>' + (n ? n + (n === 1 ? ' person' : ' people') + ' voted' : 'No votes yet') + '</span>' + (n ? '<button type="button" class="linkbtn" data-act="' + act + 'overlay=votes">See who voted</button>' : '') + '</div></div>';
  }
  function stateLine(o, act) {
    if (o.st === 'sending') return '<div class="ms-st me">Sending…</div>';
    if (o.st === 'waiting') return '<div class="ms-st me">Waiting to send</div>';
    if (o.st === 'failed') return '<div class="ms-st me bad" role="alert">' + I('circle-alert', 16) + '<span>Not sent.</span><button type="button" class="linkbtn" data-act="' + act + 'fixed=1">Try again</button><button type="button" class="linkbtn" data-act="' + act + 'fixed=1">Delete</button></div>';
    return '';
  }
  // Reactions (Messages › Reactions): one each per person, any emoji. These six are one tap away; the rest are in the picker.
  var REACT = [['👍', 'Thumbs up'], ['❤️', 'Heart'], ['😂', 'Laughing'], ['🎉', 'Celebrate'], ['😮', 'Surprised'], ['😢', 'Sad']];
  // The picker's placeholder emoji: the real one holds every emoji the device can draw.
  var EMO = [['😀', 'Grinning'], ['😂', 'Laughing'], ['🥹', 'Holding back tears'], ['😍', 'Heart eyes'], ['😎', 'Cool'], ['🤔', 'Thinking'], ['😴', 'Asleep'], ['🥳', 'Party'], ['😭', 'Crying'], ['😤', 'Huffing'], ['🫡', 'Salute'], ['🤯', 'Mind blown'], ['👍', 'Thumbs up'], ['👎', 'Thumbs down'], ['👏', 'Clapping'], ['🙌', 'Raised hands'], ['🙏', 'Folded hands'], ['💪', 'Strong'], ['🤝', 'Handshake'], ['👀', 'Eyes'], ['❤️', 'Heart'], ['💙', 'Blue heart'], ['🔥', 'Fire'], ['✨', 'Sparkles'], ['🎉', 'Celebrate'], ['🧤', 'Gloves'], ['🚗', 'Car'], ['📚', 'Books'], ['📷', 'Camera'], ['🍕', 'Pizza'], ['☕', 'Coffee'], ['✅', 'Check']];
  function reName(e) { return (REACT.concat(EMO).filter(function (r) { return r[0] === e; })[0] || [0, 'Emoji'])[1]; }
  function picker(ctx, st) {
    var q = (st.eq || '').toLowerCase(), list = EMO.filter(function (e) { return e[1].toLowerCase().indexOf(q) >= 0; });
    var grid = function (t, l) { return '<div class="ms-eg" role="group" aria-label="' + t + '"><div class="h">' + t + '</div><div class="g">' + l.map(function (e) { return '<button type="button" class="ms-e" aria-label="' + e[1] + '" title="' + e[1] + '" data-act="toast:' + (st.emo === 'react' ? 'Reaction added.' : 'Added to your message.') + '">' + e[0] + '</button>'; }).join('') + '</div></div>'; };
    return '<div class="ms-ep">' + U.input({ icon: 'search', ph: 'Search emoji', aria: 'Search emoji', value: st.eq || '', state: isD(ctx) ? 'focus' : '' }) + '<div class="ms-es">' +
      (st.efail ? U.emptyRow('Couldn’t load the emoji.') + '<div class="btn-row" style="justify-content:center">' + U.btn('Try again', { size: bsz(ctx), act: 'rsm:messages:efail=' }) + '</div>' : q ? (list.length ? grid('Results', list) : U.emptyRow('No emoji match “' + st.eq + '”.')) : grid('Used lately', [EMO[16], EMO[22], EMO[7], EMO[19]]) + grid('Smileys and people', EMO.slice(0, 20)) + grid('Everything else', EMO.slice(20))) +
      '</div><div class="ms-ef"><span>Skin tone</span><button type="button" class="ms-e" aria-label="Skin tone: yellow" data-act="toast:Six tones to choose from.">👋</button></div></div>';
  }
  function reNames(ids) { return ids.map(function (p) { return p === 'me' ? 'You' : nm(p); }).join(', '); }
  function reacts(re, side, open) {
    if (!re || !re.length) return '';
    return '<div class="ms-re' + side + '">' + re.map(function (r) { var mine = r[1].indexOf('me') >= 0; return '<button type="button" class="ms-r' + (mine ? ' on' : '') + '" aria-pressed="' + (mine ? 'true' : 'false') + '" aria-label="' + esc(reName(r[0]) + ', ' + r[1].length + ': ' + reNames(r[1])) + '" title="' + esc(reNames(r[1])) + '" data-act="toast:' + (mine ? 'Reaction removed.' : 'Reaction added.') + '"><span aria-hidden="true">' + r[0] + '</span><span class="n">' + r[1].length + '</span></button>'; }).join('') + '</div>' +
      (open ? '<div class="ms-rw' + side + '">' + re.map(function (r) { return '<div><span aria-hidden="true">' + r[0] + '</span> ' + esc(reNames(r[1])) + '</div>'; }).join('') + '</div>' : '');
  }
  function typingText(t) { var p = String(t).split('.'); return p.length === 1 ? first(p[0]) + ' is typing…' : p.length === 2 ? first(p[0]) + ' and ' + first(p[1]) + ' are typing…' : p.length + ' people are typing…'; }
  // The messages, grouped: messages one after another from the same person within 5 minutes share one name and one time.
  function thread(ctx, id, st) {
    var c = CONV[id], g = isGroup(c), list = st.ph ? msgs(ctx, id).slice(0, 3) : msgs(ctx, id).slice(), h = '', act = 'rsm:messages:', mineLast = -1;
    if (st.extra) list = list.concat(st.extra);
    if (st.fresh) list.splice(list.length - (+st.fresh), 0, { fresh: 1 });
    list.forEach(function (x, i) { if (Array.isArray(x) && x[0] === 'me' && !(x[3] && x[3].st)) mineLast = i; });
    list.forEach(function (x, i) {
      if (typeof x === 'string') { h += '<div class="ms-day"><span>' + esc(x) + '</span></div>'; return; }
      if (x.sys) { h += '<div class="ms-sys">' + esc(x.sys) + '</div>'; return; }
      if (x.fresh) { h += '<div class="ms-new" role="separator"><span>New</span></div>'; return; }
      var o = x[3] || {}, me = x[0] === 'me', p = list[i - 1], n = list[i + 1];
      var firstOf = !(Array.isArray(p) && p[0] === x[0] && p[2] === x[2]), lastOf = !(Array.isArray(n) && n[0] === x[0] && n[2] === x[2]);
      var hid = st.blockedIn && x[0] === st.blockedIn, sel = st.sel && +st.sel === i, side = (me ? ' me' : '') + (g && !me ? ' in' : '');
      if (firstOf) h += '<div class="ms-gap"></div>';
      if (firstOf && g && !me) h += '<div class="ms-by">' + U.av(x[0], 24) + '<span>' + esc(nm(x[0])) + '</span></div>';
      var inner = hid ? '<span class="ms-hid">Message from someone you blocked. <button type="button" class="linkbtn" data-act="' + act + 'blockedIn=">Show</button></span>'
        : o.del ? (me ? '<span class="ms-hid">You deleted this message.</span>' : '<div class="ms-hid" data-act="' + act + 'sel=' + (sel ? '' : i) + '">Message deleted</div><button type="button" class="ms-mo" aria-label="Message options" aria-expanded="' + (sel ? 'true' : 'false') + '" data-act="' + act + 'sel=' + (sel ? '' : i) + '">' + I('ellipsis', 16) + '</button>')
        : '<div class="ms-bc">' + (o.ph ? (st.ph ? '<div class="ms-phs n1">' + noPhoto(st.ph) + '</div>' : photos(o.ph, act)) : '') + (o.file ? fileRow(o.file) : '') +
          (o.poll ? pollBox(x[1], o.poll, act, i, sel) : x[1] || o.q ? '<div class="ms-b' + (bigEmoji(x[1]) && !o.q ? ' big' : '') + (st.hit && +st.hit === i ? ' hit' : '') + '" data-act="' + act + 'sel=' + (sel ? '' : i) + '">' + (o.q && st.noq ? '<span class="ms-qt"><span>' + NOQUOTE[st.noq] + '</span></span>' : o.q ? '<button type="button" class="ms-qt" data-act="toast:Goes to that message."><b>' + esc(o.q[0] ? nm(o.q[0]) : 'Earlier message') + '</b><span>' + esc(o.q[1]) + '</span></button>' : '') + text(x[1] + (o.url ? ' ' + o.url : '')) + '</div>' : '') +
          (o.link ? U.linkCard(o.link) : '') + (o.ev ? evCard(o.ev, o.as) : '') + '</div><button type="button" class="ms-mo" aria-label="Message options" aria-expanded="' + (sel ? 'true' : 'false') + '" data-act="' + act + 'sel=' + (sel ? '' : i) + '">' + I('ellipsis', 16) + '</button>';
      h += '<div class="ms-m' + side + (sel ? ' sel' : '') + '"><span class="sr">' + esc(me ? 'You' : nm(x[0])) + ', ' + esc(x[2]) + ': </span>' + inner + '</div>';
      if (!hid && !o.del) h += reacts(o.re, side, sel);
      // Someone else's deleted message can still be reported for 14 days, so its one option is Report.
      if (sel && o.del) h += '<div class="ms-acts' + side + '"><span class="t">' + esc(x[2]) + '</span>' + U.btn('Report', { v: 'invisible', size: 'sm', icon: 'flag', act: act + 'repdel=1|overlay=report' }) + '</div>';
      else if (sel) h += '<div class="ms-pick' + side + '" role="group" aria-label="React">' + REACT.map(function (r) { return '<button type="button" class="ms-e" aria-label="' + r[1] + '" title="' + r[1] + '" data-act="toast:Reaction added.">' + r[0] + '</button>'; }).join('') + '<button type="button" class="ms-e more" aria-label="More reactions" title="More reactions" data-act="' + act + 'emo=react">' + I('smile-plus', 16) + '</button></div><div class="ms-acts' + side + '"><span class="t">' + esc(x[2]) + (o.edited ? ' · Edited' : '') + '</span>' + U.btn('Reply', { v: 'invisible', size: 'sm', icon: 'reply', act: act + 'sel=|reply=' + i }) + (me && o.poll && !o.poll.ended ? U.btn('End poll', { v: 'invisible', size: 'sm', icon: 'circle-check', act: 'toast:Poll ended.' }) : '') + (me && st.canedit && !o.poll ? U.btn('Edit', { v: 'invisible', size: 'sm', icon: 'pencil', act: act + 'sel=|editing=' + i }) : '') + U.btn('Copy', { v: 'invisible', size: 'sm', icon: 'copy', act: 'toast:Copied.' }) + U.btn(st.unpin ? 'Unpin' : 'Pin', { v: 'invisible', size: 'sm', icon: 'pin', act: st.unpin ? 'toast:Unpinned.' : 'toast:Pinned.' }) + (o.link && me ? U.btn('Remove preview', { v: 'invisible', size: 'sm', icon: 'x', act: 'toast:Preview removed.' }) : '') +
        (me ? U.btn('Delete', { v: 'invisible', size: 'sm', icon: 'trash-2', act: act + 'overlay=delete' }) : U.btn('Report', { v: 'invisible', size: 'sm', icon: 'flag', act: act + 'overlay=report' })) + '</div>';
      else if (o.st) h += stateLine(o, act);
      else if (lastOf) h += '<div class="ms-st' + side + '">' + esc(x[2]) + (o.edited ? ' · Edited' : '') + (me && i === mineLast && !st.noseen && (o.seen || st.seen) ? '<span aria-live="off"> · ' + (st.seen && st.seen !== '1' ? '<button type="button" class="linkbtn" aria-expanded="' + (st.seenby ? 'true' : 'false') + '" data-act="' + act + 'seenby=' + (st.seenby ? '' : 1) + '">' + esc(st.seen) + '</button>' : 'Seen') + '</span>' : '') + '</div>' + (me && i === mineLast && st.seenby ? '<div class="ms-rw me" aria-live="off">Seen by ' + esc(others(c).slice(0, 3).map(nm).join(', ')) + '</div>' : '');
    });
    return h;
  }
  function menuItem(icon, label, act, danger) { return '<a href="#" class="menu-item' + (danger ? ' danger' : '') + '" role="menuitem" data-act="' + act + '">' + I(icon, 16) + '<span>' + esc(label) + '</span></a>'; }
  function convMenu(ctx, id, st) {
    var c = CONV[id], R = 'rsm:messages:', un = st.muted || c.muted, g = isGroup(c), gone = c.with === FORMER;
    return '<div class="popover menu open-in" role="menu">' + (g ? menuItem('users', 'Group details', R + 'menu=|overlay=group') : gone ? '' : '<a href="#" class="menu-item" role="menuitem" data-go="profile:' + c.with + '">' + I('user', 16) + '<span>View profile</span></a>') +
      menuItem('search', 'Search conversation', R + 'menu=|find=1') + menuItem('pin', isPinned(id, st) ? 'Unpin from top' : 'Pin to top', 'toast:' + (isPinned(id, st) ? 'Unpinned.' : 'Pinned to the top.')) + menuItem(un ? 'bell' : 'bell-off', un ? 'Unmute' : 'Mute', un ? R + 'menu=|muted=' : R + 'menu=|overlay=mute') + (gone ? '' : '<div class="menu-div"></div>') +
      (g ? menuItem('log-out', 'Leave group', R + 'menu=|overlay=leave', true) : gone ? '' : st.blocked ? menuItem('ban', 'Unblock ' + first(c.with), R + 'menu=|blocked=') : menuItem('ban', 'Block ' + first(c.with), R + 'menu=|overlay=block', true)) + '</div>';
  }
  // Search inside a conversation: its field takes the header's place, and the results take the messages' place.
  function findHead(ctx, st) { return '<header class="ms-ch find">' + U.input({ icon: 'search', ph: 'Search this conversation', aria: 'Search this conversation', value: st.fq || '', state: 'focus' }) + U.btn('Cancel', { v: 'invisible', size: isP(ctx) ? null : 'md', act: 'rsm:messages:find=|fq=' }) + '</header>'; }
  function findBody(ctx, id, st) {
    var q = (st.fq || '').toLowerCase(); if (!q) return '<p class="ms-sys">Finds words in messages, and file names.</p>';
    if (st.find === 'busy') return '<div aria-busy="true" aria-label="Searching">' + skel(3) + '</div>';
    if (st.find === 'failed') return '<div class="ms-pad">' + U.flash('danger', 'Couldn’t search. Try again.') + '</div>';
    if (st.find === 'limit') return '<div class="ms-pad">' + U.flash('attention', 'You’ve reached today’s limit for searching. You can search again after 5:00 PM.') + '</div>';
    var hits = msgs(ctx, id).filter(function (x) { return Array.isArray(x) && what(x).toLowerCase().indexOf(q) >= 0; }).reverse();
    if (!hits.length) return U.empty({ icon: 'search', title: 'Nothing here matches “' + st.fq + '”.', text: 'Search finds words in this conversation only.' });
    return '<div class="ms-found" role="list" aria-label="' + hits.length + ' found">' + hits.map(function (x) {
      var t = what(x), k = t.toLowerCase().indexOf(q);
      return '<div role="listitem"><a href="#" class="ms-row" data-act="rsm:messages:find=|fq=">' + U.av(x[0] === 'me' ? D.me : x[0], 32) + '<span class="ms-rm"><span class="ms-r1"><span class="nm">' + esc(x[0] === 'me' ? 'You' : nm(x[0])) + '</span><span class="t">' + esc(x[2]) + '</span></span><span class="ms-r2"><span class="s">' + esc(t.slice(0, k)) + '<mark>' + esc(t.slice(k, k + q.length)) + '</mark>' + esc(t.slice(k + q.length)) + '</span></span></span></a></div>';
    }).join('') + '</div>';
  }
  function pinBar(ctx, id, st) { var p = CONV[id].pin; return !p || st.nopin ? '' : '<div class="ms-pin">' + I('pin', 16) + '<button type="button" class="ms-pt" data-act="toast:Goes to that message."><span class="sr">Pinned message from </span><b>' + esc(nm(p[0])) + '</b><span>' + esc(p[1]) + '</span></button></div>'; }
  function convHead(ctx, id, st, pop) {
    var c = CONV[id], g = isGroup(c), up = g && !(c.n > 20) ? others(c).filter(function (p) { return isOn(st, p); }).length : 0, sub = g ? (c.n || c.people.length) + ' people' + (up ? ', ' + up + ' online' : '') : c.with === FORMER ? 'No longer in the chapter' : M(c.with).pos || M(c.with).type;
    var who = '<span class="ms-hw"><span class="nm">' + esc(title(c, st)) + '</span><span class="s">' + (st.muted || c.muted ? 'Muted · ' : '') + (isOn(st, c.with) ? 'Online · ' : '') + esc(sub) + '</span></span>';
    var link = c.with === FORMER ? '<span class="ms-hl">' + cav(c, 32) + who + '</span>' : '<a href="#" class="ms-hl"' + (g ? ' data-act="rsm:messages:overlay=group" aria-label="' + esc(title(c, st)) + ', group details"' : ' data-go="profile:' + c.with + '" aria-label="' + esc(title(c)) + ', view profile"') + '>' + dotted(cav(c, 32), isOn(st, c.with)) + who + '</a>';
    return '<header class="ms-ch">' + (isP(ctx) ? '<a class="ms-back" href="#" data-go="messages" aria-label="Back to Messages">' + I('chevron-left', 20) + '</a>' : '') + link +
      '<span class="menu-anchor r">' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'Conversation options', size: isP(ctx) ? null : 'md', act: 'rsm:messages:menu=' + (st.menu ? '' : 1) }) + (st.menu ? convMenu(ctx, id, st) : '') + '</span>' +
      (pop ? U.btn('', { v: 'icon', icon: 'maximize-2', aria: 'Open in Messages', size: 'md', go: 'messages:' + id }) + U.btn('', { v: 'icon', icon: 'x', aria: 'Close conversation', size: 'md', act: 'msg:dockid:' }) : '') + '</header>';
  }
  function composer(ctx, id, st) {
    var c = CONV[id], R = 'rsm:messages:';
    var no = function (t, b) { return '<div class="ms-no" role="status"><span>' + t + '</span>' + (b || '') + '</div>'; };
    if (st.blocked) return no('You blocked ' + esc(first(c.with)) + '.', U.btn('Unblock', { size: isP(ctx) ? null : 'md', act: R + 'blocked=' }));
    if (c.with === FORMER) return no('This person is no longer in the chapter.');
    if (st.unavail) return no(esc(first(c.with)) + ' can’t get messages right now.');
    if (st.left) return no('You’re no longer in this group.');
    if (st.stopped) return no('Sending messages is turned off for you. Talk to the executive board if you have questions.');
    if (st.paused) return no('<b>' + PAUSED + '</b> HQ reached today’s limit for messages. What you typed is kept.');
    var v = st.draft || '', over = st.over, note = st.note, ed = !!st.editing;
    if (ed && !v) v = (msgs(ctx, id)[+st.editing] || [])[1] || '';
    var rp = st.reply ? msgs(ctx, id)[+st.reply] : null, tr = st.tray;
    var tray = !tr ? '' : '<div class="ms-tray" role="group" aria-label="Photos and files to send">' + [0, 1].map(function (i) { return '<span class="ms-tp ms-ph">' + I('image', 24) + (tr === 'up' && i ? '<span class="bar" role="progressbar" aria-label="Uploading photo 2" aria-valuenow="60" aria-valuemin="0" aria-valuemax="100"><i></i></span>' : '') + '<button type="button" class="x" aria-label="Remove photo ' + (i + 1) + '" data-act="' + R + 'tray=">' + I('x', 16) + '</button></span>'; }).join('') +
      '<span class="ms-tf' + (tr === 'bad' ? ' bad' : '') + '">' + I(tr === 'bad' ? 'circle-alert' : 'file-text', 16) + '<span class="nm">' + (tr === 'bad' ? 'Upload failed. <button type="button" class="linkbtn" data-act="' + R + 'tray=1">Try again</button>' : 'Cleanup checklist.pdf') + '</span><button type="button" class="x" aria-label="Remove Cleanup checklist.pdf" data-act="' + R + 'tray=">' + I('x', 16) + '</button></span></div>';
    var men = !st.at ? '' : '<div class="ms-at popover" role="listbox" aria-label="People in this conversation">' + others(c).slice(0, 4).map(function (p, i) { return '<div class="pick-row" role="option" aria-selected="' + (i ? 'false' : 'true') + '" data-act="' + R + 'at=|draft=@' + esc(nm(p)) + ' ">' + U.av(p, 24) + '<span class="nm">' + esc(nm(p)) + '</span></div>'; }).join('') + '</div>';
    var emo = st.emo && st.emo !== 'react' && isD(ctx) ? '<div class="popover ms-epop open-in">' + picker(ctx, st) + '</div>' : '';
    var plus = st.plus ? '<div class="popover menu ms-plus open-in" role="menu">' + menuItem('image', 'Photos or files', R + 'plus=|tray=1') + menuItem('chart-column', 'Poll', R + 'plus=|overlay=poll') + '</div>' : '';
    return '<div class="ms-cmp">' + men + emo + plus + (rp ? '<div class="ms-rq">' + I('reply', 16) + '<span class="tx"><b>Replying to ' + esc(rp[0] === 'me' ? 'yourself' : nm(rp[0])) + '</b><span>' + esc(what(rp)) + '</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Stop replying', size: isD(ctx) ? 'md' : null, act: R + 'reply=' }) + '</div>' : '') + tray + (ed ? '<div class="ms-ed"><span>Editing your message</span>' + U.btn('Cancel', { v: 'invisible', size: 'sm', act: R + 'editing=|draft=|over=' }) + '</div>' : '') + (note ? '<div class="ms-ed" role="status"><span>' + esc(note) + '</span></div>' : '') + (over ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>' + esc(over) + '</span></div>' : '') +
      '<div class="ms-ci">' + (ed ? '' : U.btn('', { v: 'icon', icon: 'plus', aria: 'Add to your message', act: R + 'plus=' + (st.plus ? '' : 1), cls: 'ms-send' })) + '<textarea class="ta ms-ta' + (st.focus ? ' focus' : '') + '" id="ms-text" rows="1" aria-label="Message ' + esc(title(c, st)) + '" placeholder="Write a message">' + esc(v) + '</textarea>' +
      (isD(ctx) ? U.btn('', { v: 'icon', icon: 'smile', aria: 'Emoji', act: R + 'emo=' + (st.emo ? '' : 1), cls: 'ms-send' }) : '') + U.btn('', { v: 'icon', icon: ed ? 'check' : 'send', aria: ed ? 'Save' : 'Send', act: ed ? R + 'editing=|toast=Saved.' : 'msg:send:' + id, cls: 'ms-send' + ((v || tr) && !over && tr !== 'up' && tr !== 'bad' ? ' on' : '') }) + '</div></div>';
  }
  function convPane(ctx, st, pop) {
    var id = st.id, c = CONV[id];
    if (!c) return '<section class="ms-conv none">' + (st.list ? '' : U.empty({ icon: 'message-square', title: 'Pick a conversation.', text: 'Or start a new one.' })) + '</section>';
    var body;
    if (st.conv === 'loading') body = '<div class="ms-sks" aria-busy="true" aria-label="Loading messages"><span class="skel blk"></span><span class="skel blk me"></span><span class="skel blk"></span><span class="skel blk me s"></span></div>';
    else if (st.conv === 'failed') body = '<div class="ms-pad">' + U.flash('danger', 'Couldn’t load this conversation.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx), act: 'rsm:messages:conv=' }) + '</div>' }) + '</div>';
    else if (st.conv === 'new') body = '<div class="ms-start">' + cav(c, 48) + '<div class="nm">' + esc(title(c, st)) + '</div><p>' + (isGroup(c) ? 'Only the people in this group can read it.' : 'Only the two of you can read this.') + ' Messages are deleted after 12 months.</p></div>';
    else body = (st.older ? '<div class="ms-sks older" aria-busy="true"><span class="skel blk"></span><span class="skel blk me s"></span></div>' : '') + (st.start ? '<p class="ms-sys">Messages older than 12 months are deleted.</p>' : '') + '<div class="ms-th" role="log" aria-label="Messages in ' + esc(title(c, st)) + '">' + thread(ctx, id, st) + '</div><div class="ms-typ">' + (st.typing ? esc(typingText(st.typing)) : '') + '</div>';
    if (st.find) body = findBody(ctx, id, st);
    return '<section class="ms-conv">' + (st.find ? findHead(ctx, st) : convHead(ctx, id, st, pop) + (st.conv ? '' : pinBar(ctx, id, st))) + (st.offline ? U.banner('attention', 'You’re offline. Messages send when you reconnect.', { icon: 'wifi-off' }) : st.recon === 'stopped' ? U.banner('attention', 'Couldn’t reconnect. <a href="#" data-act="rsm:messages:recon=1">Try again</a>') : st.recon ? U.banner('info', 'Reconnecting…') : '') +
      '<div class="ms-cs main-scroll' + (st.find && st.fq ? ' flat' : '') + '">' + body + '</div>' + (st.drop ? '<div class="ms-drop"><span>Drop to add to your message</span></div>' : '') + (st.pill ? '<button type="button" class="ms-pill" data-act="rsm:messages:pill=">' + I('arrow-down', 16) + '<span>' + esc(st.pill) + '</span></button>' : '') + (st.find || st.conv === 'loading' || st.conv === 'failed' ? '' : composer(ctx, id, st)) + '</section>';
  }

  /* ---------- Dialogs and sheets ---------- */
  function two(ctx, o) { return isP(ctx) ? SCR.sheet(ctx, { title: o.title, body: o.body, foot: o.main + o.cancel, stack: true, cls: o.cls }) : SCR.dialog(ctx, { title: o.title, body: o.body, foot: o.cancel + o.main, cls: o.cls }); }
  function cancel(ctx) { return U.btn('Cancel', { size: bsz(ctx), act: 'rsm:messages:overlay=' }); }
  function pickRow(id, on, dis, act) { var x = M(id); return '<div class="pick-row' + (dis ? ' dis' : '') + '" role="option" aria-selected="' + (on ? 'true' : 'false') + '"' + (dis ? ' aria-disabled="true"' : ' data-act="' + act + '"') + '><span class="cb' + (on ? ' on' : '') + '">' + (on ? I('check', 16) : '') + '</span>' + U.av(id, 32) + '<div style="min-width:0"><div class="nm">' + esc(U.name(x)) + '</div><div class="t-small muted">' + esc(dis || x.pos || x.type) + '</div></div></div>'; }
  function err(t) { return '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>' + esc(t) + '</span></div>'; }
  function overlay(ctx, st) {
    var ov = st.overlay, R = 'rsm:messages:', id = st.id || 'jl', c = CONV[id] || CONV.jl;
    if (!ov && st.emo && (st.emo === 'react' || !isD(ctx))) return two(ctx, { title: 'React', body: picker(ctx, st), main: '', cancel: '' });
    if (!ov) return '';
    if (ov === 'photo') {
      var pic = '<div class="ann-img" style="height:' + (isP(ctx) ? '480px' : '400px') + ';width:100%;margin:0">' + I('image', 32) + '<span class="t-small">Placeholder photo</span></div>';
      var bar = '<div class="ms-pv"><span class="muted">1 of 3 · Today, 2:41 PM</span><span class="r">' + U.btn('', { v: 'icon', icon: 'chevron-left', aria: 'Previous', disabled: true, size: bsz(ctx) }) + U.btn('', { v: 'icon', icon: 'chevron-right', aria: 'Next', size: bsz(ctx) }) + U.btn('', { v: 'icon', icon: 'download', aria: 'Download', size: bsz(ctx) }) + '</span></div>';
      return !isP(ctx) ? SCR.dialog(ctx, { title: 'Jordan Lee', cls: 'image', body: pic + bar }) : '<div class="backdrop"></div><div class="sheet full open-in" role="dialog" aria-label="Photo from Jordan Lee"><div class="dlg-h"><h2 class="t-section">Jordan Lee</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', act: R + 'overlay=' }) + '</div><div class="dlg-b" style="display:flex;flex-direction:column;justify-content:center">' + pic + bar + '</div></div>';
    }
    if (ov === 'new' && st.stopped) return two(ctx, { title: 'New message', body: '<p>Sending messages is turned off for you. Talk to the executive board if you have questions.</p>', main: '', cancel: U.btn('Close', { size: bsz(ctx), act: R + 'overlay=' }) });
    if (ov === 'new' || ov === 'add') {
      var got = String(st.pick || '').split('.').filter(Boolean), q = (st.pq || '').toLowerCase(), add = ov === 'add';
      var pool = D.members.map(function (x) { return x.id; }).filter(function (x) { return x !== D.me && nm(x).toLowerCase().indexOf(q) >= 0; }).slice(0, 8);
      var all = st.all, allRow = q || st.lim ? '' : '<div class="pick-row" role="option" aria-selected="' + (all ? 'true' : 'false') + '" data-act="' + R + 'pick=|all=' + (all ? '' : 1) + '"><span class="cb' + (all ? ' on' : '') + '">' + (all ? I('check', 16) : '') + '</span>' + U.av(null, 32, { icon: 'users' }) + '<div style="min-width:0"><div class="nm">Everyone in the chapter</div><div class="t-small muted">149 people</div></div></div>';
      var chips = all ? '<div class="ms-chips"><button type="button" class="chip" aria-label="Remove Everyone in the chapter" data-act="' + R + 'all=">Everyone in the chapter' + I('x', 16) + '</button></div><p class="t-small muted" style="margin-top:8px">People who join the chapter later aren’t added on their own.</p>' : got.length ? '<div class="ms-chips">' + got.map(function (g) { return '<button type="button" class="chip" aria-label="Remove ' + esc(nm(g)) + '" data-act="' + R + 'pick=' + got.filter(function (z) { return z !== g; }).join('.') + '">' + esc(nm(g)) + I('x', 16) + '</button>'; }).join('') + '</div>' : '';
      var rows = pool.length ? '<div class="ms-picks" role="listbox" aria-multiselectable="true" aria-label="Members">' + allRow + pool.map(function (p) { var on = !all && got.indexOf(p) >= 0; return pickRow(p, on, all ? (M(p).pos || M(p).type) : add && c.people && c.people.indexOf(p) >= 0 ? 'Already in the group' : '', R + 'pick=' + (on ? got.filter(function (z) { return z !== p; }) : got.concat([p])).join('.')); }).join('') + '</div>' : U.emptyRow('No members match “' + st.pq + '”.');
      var body = U.input({ icon: 'search', ph: 'Search members', state: 'focus', value: st.pq || '' }) + chips + (st.err ? '<div style="margin-top:8px">' + err(st.err) + '</div>' : '') + ((all || got.length > 1) && !add ? '<div style="margin-top:16px">' + U.field({ label: 'Group name', opt: true, inp: { value: st.gn || '', ph: all ? 'Everyone in the chapter' : got.map(first).join(', ') } }) + '</div>' : '') + rows;
      var lab = all ? (add ? 'Add everyone' : 'Start group') : add ? 'Add' + (got.length ? ' ' + got.length + (got.length === 1 ? ' person' : ' people') : '') : got.length > 1 ? 'Start group' : 'Next';
      return two(ctx, { title: add ? 'Add people' : 'New message', cls: 'tall', body: (add ? '<p style="margin-bottom:12px">They see messages from now on, not earlier ones.</p>' : '') + body,
        main: U.btn(lab, { v: 'primary', size: bsz(ctx), disabled: !got.length && !all, loading: !!st.busy, loadingText: 'Starting…', act: all ? 'toast:146 people added. 3 couldn’t be added.' : add ? 'toast:Added.' : 'msg:start:' + got.join('.') }), cancel: cancel(ctx) });
    }
    if (ov === 'group') {
      var gc = isGroup(c) ? c : CONV.formal, own = st.owner || gc.owner === D.me, sz = bsz(ctx);
      var nameRow = st.rename ? '<div class="field"><div class="f-label"><span>Group name</span><span class="opt">Optional</span></div>' + U.input({ value: title(gc, st), state: 'focus' }) + '<div class="btn-row" style="margin-top:8px">' + U.btn('Save', { v: 'primary', size: sz, act: R + 'rename=' }) + U.btn('Cancel', { size: sz, act: R + 'rename=' }) + '</div></div>' :
        '<div class="ms-gn">' + cav(gc, 40) + '<div class="row-main"><div class="row-title">' + esc(title(gc, st)) + '</div><div class="row-meta">Started by ' + (own ? 'you' : esc(nm(gc.owner))) + '</div></div>' + U.btn('Rename', { size: sz, act: R + 'rename=1' }) + '</div>';
      var order = own ? [D.me].concat(others(gc)) : gc.people;
      var ppl = order.map(function (p) { return '<div class="chosen"><a href="#" class="ms-pl" data-go="profile:' + p + '">' + dotted(U.av(p, 32), !(gc.n > 20) && isOn(st, p)) + '<span class="row-main"><span class="row-title">' + esc(nm(p)) + (p === D.me ? ' (you)' : '') + (!(gc.n > 20) && isOn(st, p) ? '<span class="sr">, online</span>' : '') + '</span><span class="row-meta">' + esc(M(p).pos || M(p).type) + '</span></span></a>' + (own && p !== D.me ? U.btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + nm(p) + ' from the group', act: R + 'overlay=kick' }) : '') + '</div>'; }).join('');
      return SCR.modal(ctx, { title: 'Group details', body: nameRow + '<div style="margin-top:16px">' + U.box({ title: 'People', counter: (gc.n || gc.people.length) + (st.lim ? ' of ' + st.lim : ''), aside: U.btn('Add people', { size: isD(ctx) ? 'sm' : 'md', icon: 'plus', act: R + 'overlay=add' }), body: (gc.n > 20 ? '<div class="ms-ps">' + U.input({ icon: 'search', ph: 'Search people' }) + '</div>' : '') + ppl + (gc.n > 20 ? U.skelRows(2) : '') }) + '</div><div class="ms-sw">' + U.switchRow('Mute this group', !!st.muted, st.muted ? R + 'muted=' : R + 'overlay=mute') + (st.muted ? '<p class="row-meta">Until 3:20 PM</p>' : '') + '</div>' +
        '<div style="margin-top:8px">' + U.btn('Leave group', { v: 'danger-outline', icon: 'log-out', size: sz, act: R + 'overlay=leave' }) + '</div>' });
    }
    if (ov === 'mute') {
      var mr = function (t, m, say) { return '<button type="button" class="ms-mr" data-act="' + R + 'overlay=|muted=1|toast=' + say + '"><span class="row-title">' + t + '</span>' + (m ? '<span class="row-meta">' + m + '</span>' : '') + '</button>'; };
      return two(ctx, { title: 'Mute ' + title(c, st) + '?', body: '<p style="margin-bottom:12px">You won’t get notifications from it. The others aren’t told.</p><div class="box">' + mr('For 1 hour', 'Until 3:20 PM', 'Muted until 3:20 PM.') + mr('Until tomorrow', 'Tue, Mar 16 at 8:00 AM', 'Muted until tomorrow at 8:00 AM.') + mr('Until I unmute it', '', 'Muted.') + '</div>', main: '', cancel: cancel(ctx) });
    }
    if (ov === 'poll') {
      var po = st.pe ? ['Tacos', 'Tacos'] : st.pf ? ['Tacos', 'Pizza', 'Ramen'] : ['', ''], e1 = st.pe === 'q' ? 'Write a question.' : '';
      return two(ctx, { title: 'New poll', cls: 'tall', body: U.field({ label: 'Question', inp: { value: st.pf || (st.pe && !e1) ? 'Where should we eat after the meeting?' : '', state: e1 ? 'error' : 'focus' }, err: e1 || null }) +
        '<div class="ms-pos">' + po.map(function (v, k) { return U.field({ label: 'Option ' + (k + 1), inp: { value: v, state: st.pe && !e1 && k ? 'error' : '' }, err: st.pe && !e1 && k ? 'Two options are the same.' : null }); }).join('') + '</div>' + U.btn('Add an option', { icon: 'plus', size: bsz(ctx), act: R + 'pf=1' }) +
        '<div style="margin-top:16px">' + U.check(!!st.pm, 'People can choose more than one', null, R + 'pm=' + (st.pm ? '' : 1)) + '</div><p class="t-small muted" style="margin-top:12px">Everyone in the conversation can see who voted for what.</p>',
        main: U.btn('Send poll', { v: 'primary', size: bsz(ctx), act: R + 'overlay=|toast=Poll sent.' }), cancel: cancel(ctx) });
    }
    if (ov === 'votes') {
      var vp = (st.extra || []).filter(function (x) { return x[3] && x[3].poll; })[0] || ['', 'Poll', '', { poll: { opts: [] } }];
      return SCR.modal(ctx, { title: 'Who voted', body: '<p style="margin-bottom:12px">' + esc(vp[1]) + '</p>' + vp[3].poll.opts.map(function (o) { return '<div style="margin-bottom:16px">' + U.box({ title: o[0], counter: o[1].length, body: o[1].length ? o[1].map(function (v) { var w = v === 'me' ? D.me : v; return '<div class="row">' + U.av(w, 32) + '<div class="row-main"><div class="row-title">' + esc(nm(w)) + (v === 'me' ? ' (you)' : '') + '</div></div></div>'; }).join('') : U.emptyRow('No votes yet.') }) + '</div>'; }).join('') });
    }
    if (ov === 'leave') return two(ctx, { title: 'Leave ' + title(isGroup(c) ? c : CONV.formal, st) + '?', body: '<p>You stop getting this group’s messages, and it goes from your list. The others see that you left. Anyone in the group can add you back.</p>', main: U.btn('Leave group', { v: 'danger', size: bsz(ctx), act: 'toast:You left the group.' }), cancel: cancel(ctx) });
    if (ov === 'kick') return two(ctx, { title: 'Remove Grace Liu from the group?', body: '<p>Grace stops getting this group’s messages. The group sees that you removed Grace.</p>', main: U.btn('Remove', { v: 'danger', size: bsz(ctx), act: 'toast:Removed.' }), cancel: cancel(ctx) });
    if (ov === 'delete') return two(ctx, { title: 'Delete this message?', body: '<p>It’s deleted for everyone in the conversation, and they see “Message deleted” in its place. Someone may already have read it.</p><p>HQ keeps it out of sight for 14 days in case someone reports it, then erases it.</p>', main: U.btn('Delete message', { v: 'danger', size: bsz(ctx), act: 'toast:Message deleted.' }), cancel: cancel(ctx) });
    if (ov === 'block') return two(ctx, { title: 'Block ' + nm(c.with) + '?', body: '<ul class="ms-ul"><li>' + first(c.with) + ' can’t message you or add you to a group.</li><li>In groups you’re both in, ' + first(c.with) + '’s messages are hidden from you.</li><li>' + first(c.with) + ' isn’t told, and you can unblock at any time.</li></ul><p style="margin-top:12px">You still see each other in the rest of HQ, such as events and Members.</p>', main: U.btn('Block', { v: 'danger', size: bsz(ctx), act: R + 'overlay=|blocked=1' }), cancel: cancel(ctx) });
    if (ov === 'report') {
      var rs = [['harass', 'Harassment or bullying'], ['unsafe', 'Someone may be unsafe'], ['spam', 'Spam or a scam'], ['other', 'Something else']];
      var who = isGroup(c) ? 'gl' : c.with;
      return two(ctx, { title: 'Report this message?', body: '<blockquote class="ms-q"><b>' + esc(nm(who)) + '</b><span>' + esc(st.repdel ? 'This message was deleted. HQ can still send it with your report.' : isGroup(c) ? 'Thanks! There are 11 left.' : last(ctx, id)[1]) + '</span></blockquote>' +
        '<div class="field" role="radiogroup" aria-label="What’s wrong?" style="margin-top:16px"><div class="f-label"><span>What’s wrong?</span></div>' + rs.map(function (r) { return U.radio(st.why === r[0], r[1], null, R + 'why=' + r[0]); }).join('') + (st.needwhy ? err('Choose what’s wrong.') : '') + '</div>' +
        '<div style="margin-top:16px">' + U.field({ label: 'Anything they should know', opt: true, input: '<textarea class="ta" rows="2" aria-label="Anything they should know"></textarea>' }) + '</div>' +
        '<p class="ms-fine">The executive board and admins get this message, the 10 before it (yours included), any photos and files in them, and your name. ' + esc(first(who)) + ' isn’t told. If someone is in danger, call 911.</p>',
        main: U.btn('Send report', { v: 'primary', size: bsz(ctx), loading: !!st.busy, loadingText: 'Sending…', act: R + 'overlay=reported' }), cancel: cancel(ctx) });
    }
    if (ov === 'reported') return two(ctx, { title: 'Report sent', body: '<p>The executive board and admins were told. One of them will look at it and may contact you.</p>', main: isGroup(c) ? '' : U.btn('Block ' + first(c.with) + ' too', { size: bsz(ctx), act: R + 'overlay=block' }), cancel: U.btn('Done', { v: 'primary', size: bsz(ctx), act: R + 'overlay=' }) });
    return '';
  }

  /* ---------- The Messages bar and window (desktop) ---------- */
  // ctx.dock: { open, id }. The shell draws it on every desktop page but Messages, under dialogs and the details panel.
  function dock(ctx, p) {
    if (!isD(ctx) || !ctx.msgs || p.nav === 'messages' || p.sys || p.bare || ctx.noDock) return '';
    var dk = ctx.dock || {}, n = unread(ctx), st = {}; for (var k in dk.st || {}) st[k] = dk.st[k]; st.id = dk.id;
    var head = '<button type="button" class="ms-bar" aria-expanded="' + (dk.open ? 'true' : 'false') + '" data-act="msg:dock:' + (dk.open ? '' : 1) + '">' + I('message-square', 16) + '<b>Messages</b>' + (n ? '<span class="badge" aria-label="' + n + ' unread"><span class="lt">' + n + '</span></span>' : '') + I(dk.open ? 'chevron-down' : 'chevron-up', 16, 'chev') + '</button>';
    var list = dk.open ? '<div class="ms-dl">' + listBody(ctx, { id: dk.id, q: '', list: dk.list, dock: true }) + '</div><div class="ms-df">' + U.btn('New message', { icon: 'square-pen', size: 'md', act: 'rsm:messages:overlay=new' }) + '<a href="#" data-go="messages">See all</a></div>' : '';
    return '<div class="ms-dock">' + (dk.id && CONV[dk.id] ? '<section class="ms-win" role="region" aria-label="Conversation with ' + esc(title(CONV[dk.id])) + '">' + convPane(ctx, st, true) + '</section>' : '') + '<section class="ms-win ms-wl' + (dk.open ? ' open' : '') + '" role="region" aria-label="Messages">' + head + list + '</section></div>';
  }
  function unread(ctx) { return ctx && ctx.msgs === 'none' ? 0 : (ctx && ctx.msBig ? 1 : 0) + ORDER.filter(function (id) { return CONV[id].unread && !(ctx && ctx.demo && DEMO.read[id]); }).length; }

  /* ---------- Reports (officers) ---------- */
  var REPORTS = [
    { id: 'r1', who: 'rc', by: 'zm', why: 'Harassment or bullying', when: 'Today, 1:10 PM', note: 'This is the third time this week.', where: 'One-to-one conversation' },
    { id: 'r2', who: 'sr', by: 'gl', why: 'Spam or a scam', when: 'Yesterday, 8:32 PM', where: 'Group: Carpool Saturday' }
  ];
  var DONE = [{ id: 'r0', who: 'sr', by: 'en', why: 'Something else', when: 'Feb 22', by2: 'df', out: 'Talked to both. No further action.' }];
  var RMSG = ['Mon, Mar 15', ['rc', 'Are you coming to the study session?', '12:40 PM'], ['zm', 'Not today, sorry.', '12:44 PM'], ['rc', 'You always say that.', '12:45 PM'], ['zm', 'I have a midterm.', '12:46 PM'], ['rc', 'Sure you do.', '12:46 PM'],
    ['zm', 'Please stop.', '12:51 PM'], ['rc', 'Or what?', '12:52 PM'], ['rc', 'Nobody wants you there anyway.', '12:58 PM', { edited: true, was: 'Nobody likes you.' }], ['zm', 'I’m muting this.', '1:02 PM'], ['rc', 'Go ahead.', '1:03 PM'], ['rc', 'Placeholder for a hurtful message.', '1:05 PM', { flag: true }]];
  S['msg-reports'] = function (ctx, st) {
    st = st || {}; ctx.msgs = true;
    var tab = st.tab || 'open', list = st.empty ? [] : tab === 'open' ? REPORTS : DONE;
    var rows = st.loading ? U.skelRows(3) : list.length ? list.map(function (r) { return U.row({ lead: U.av(r.who, 32), title: esc(nm(r.who)), meta: esc(r.why + ' · Reported by ' + nm(r.by) + ' · ' + r.when) + (r.by2 ? '<br>' + esc('Closed by ' + nm(r.by2) + ': ' + r.out) : ''), link: true, go: 'msg-report:' + r.id }); }).join('')
      : U.empty({ icon: 'flag', title: tab === 'open' ? 'No open reports.' : 'No closed reports.', text: tab === 'open' ? 'When a member reports a message, it shows here and you’re notified.' : 'Reports are deleted after 12 months.' });
    var body = st.failed ? U.flash('danger', 'Couldn’t load the reports.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' }) : U.box({ body: rows });
    return { nav: 'msg-reports', body: SCR.pageHead(ctx, 'Message reports') + U.tabs([{ t: 'Open', n: st.empty ? 0 : REPORTS.length, cur: tab === 'open', act: 'rsm:msg-reports:tab=open' }, { t: 'Closed', cur: tab === 'closed', act: 'rsm:msg-reports:tab=closed' }]) + '<div style="margin-top:16px">' + body + '</div>' };
  };
  S['msg-report'] = function (ctx, st) {
    st = st || {}; ctx.msgs = true;
    var R = 'rsm:msg-report:', r = REPORTS[0], sz = bsz(ctx), closed = !!st.closed, off = !!st.off;
    if (st.loading) return { nav: 'msg-reports', back: 'Message reports', body: '<h1 class="t-page">Message report</h1>' + U.box({ body: U.skelRows(6) }) };
    if (st.gone) return { nav: 'msg-reports', back: 'Message reports', body: '<h1 class="t-page">Message report</h1>' + U.box({ body: U.empty({ icon: 'search', title: 'This report doesn’t exist or was deleted.', btn: U.btn('Back to Message reports', { size: sz, go: 'msg-reports' }) }) }) };
    var th = RMSG.map(function (x) {
      if (typeof x === 'string') return '<div class="ms-day">' + x + '</div>';
      var o = x[3] || {};
      return '<div class="ms-rl' + (o.flag ? ' flag' : '') + '">' + U.av(x[0], 24) + '<div class="row-main"><div class="ms-rh"><b>' + esc(nm(x[0])) + '</b><span>' + esc(x[2]) + (o.edited ? ' · Edited' : '') + '</span>' + (o.flag ? U.lbl('danger', 'Reported', 'flag') : '') + '</div><div>' + esc(x[1]) + '</div>' + (o.flag && st.photo ? (st.photo === 'show' ? '<div class="ms-rph">' + photos(1, 'rsm:msg-report:') + '</div>' : '<div class="ms-rhide"><span>1 photo, hidden until you choose to see it.</span>' + U.btn('Show photo', { size: isD(ctx) ? 'sm' : 'lg', act: R + 'photo=show' }) + '</div>') : '') + (o.was ? '<div class="row-meta">Before the edit: ' + esc(o.was) + '</div>' : '') + '</div></div>';
    }).join('');
    var facts = U.fact('flag', esc(r.why), 'What’s wrong') + U.fact('user', '<a href="#" data-go="profile:' + r.by + '">' + esc(nm(r.by)) + '</a>', 'Reported by, ' + esc(r.when)) + U.fact('message-square', esc(r.where), 'Where it was said') + U.fact('sticky-note', esc(r.note), 'Their note');
    var status = closed ? U.flash('success', 'Closed by you.', st.out === '' ? null : 'Talked to Ryan. Sending is off until the board meets.') : '';
    var acts = '<div class="ms-ract">' + (closed ? U.btn('Reopen', { size: sz, act: R + 'closed=' }) : U.btn('Close report', { v: 'primary', size: sz, act: R + 'overlay=close' })) + U.btn(off ? 'Turn on sending' : 'Turn off sending', { v: off ? 'default' : 'danger-outline', icon: off ? null : 'ban', size: sz, act: R + 'overlay=' + (off ? 'on' : 'off') }) + '</div>';
    var side = U.box({ title: 'About this report', body: facts }) + U.box({ title: 'What you can do', body: '<div class="ms-rside">' + (off ? '<p class="ms-off">' + I('ban', 16) + '<span>Sending is off for Ryan since today. Ryan can still read messages and use the rest of HQ.</span></p>' : '') + acts + (off ? '' : '<p class="row-meta">Turning off sending stops Ryan from writing, reacting or starting conversations until someone turns it back on.</p>') + '</div>' });
    var main = (status ? status + '<div style="height:16px"></div>' : '') + U.box({ title: 'The message and the 10 before it', body: '<div class="ms-rt">' + th + '</div>' }) + '<p class="ms-fine">Only the executive board and admins can open this, and the audit log records each time someone does. HQ deletes it on Mar 15, 2028.</p>';
    var ov = st.overlay, cc = U.btn('Cancel', { size: sz, act: R + 'overlay=' }), o2 = '';
    if (ov === 'off') o2 = two(ctx, { title: 'Turn off sending for Ryan Cooper?', body: '<p>Ryan can’t write messages, react or start conversations until someone turns it back on. Ryan sees that sending is off and is asked to talk to the executive board.</p><p style="margin-top:12px">Ryan can still read messages and use the rest of HQ.</p>', main: U.btn('Turn off sending', { v: 'danger', size: sz, act: R + 'overlay=|off=1' }), cancel: cc });
    if (ov === 'on') o2 = two(ctx, { title: 'Turn on sending for Ryan Cooper?', body: '<p>Ryan can write messages again right away.</p>', main: U.btn('Turn on sending', { v: 'primary', size: sz, act: R + 'overlay=|off=' }), cancel: cc });
    if (ov === 'close') o2 = two(ctx, { title: 'Close this report?', body: U.field({ label: 'What was done', opt: true, hint: 'Only the people who can open reports see this.', input: '<textarea class="ta" rows="3" aria-label="What was done"></textarea>' }) + '<p style="margin-top:12px">Zoe is told that someone looked at the report, not what was done.</p>', main: U.btn('Close report', { v: 'primary', size: sz, act: R + 'overlay=|closed=1' }), cancel: cc });
    return { nav: 'msg-reports', back: 'Message reports', body: '<h1 class="t-page">Report about Ryan Cooper</h1><div class="ms-rpage"><div class="ms-rmain">' + main + '</div><div class="ms-raside">' + side + '</div></div>', overlay: o2, toast: st.toast ? U.toast(st.toast) : null };
  };

  /* ---------- Settings › Privacy: the Messages box ---------- */
  // st.msgs: off (Seen turned off; the frame also shows nobody blocked) | loading
  function privacyBox(ctx, st) {
    if (st.msgs === 'loading') return U.box({ title: 'Messages', body: U.skelRows(2) });
    var on = st.msgs !== 'off', bl = !on ? [] : ['sr', 'lr'], line = function (inner) { return '<div class="row" style="display:block">' + inner + '</div>'; };
    return U.box({ title: 'Messages', body: line(U.switchRow('Show when I’ve seen a message or I’m typing', on, 'rsm:set-privacy:msgs=' + (on ? 'off' : '')) + '<p class="row-meta" style="margin-top:4px">Groups of more than 20 people never show either. ' + (on ? 'If you turn this off, you don’t see it for other people either.' : 'Nobody sees when you’ve read a message or are typing, and you don’t see it for them.') + '</p>') + line(U.switchRow('Show when I’m online', st.msgs !== 'nodots', 'rsm:set-privacy:msgs=' + (st.msgs === 'nodots' ? '' : 'nodots')) + '<p class="row-meta" style="margin-top:4px">' + (st.msgs === 'nodots' ? 'Nobody sees when you have HQ open, and you don’t see it for them.' : 'People you can message see a green dot while you have HQ open. If you turn this off, you don’t see it for other people either.') + '</p>') + (isD(ctx) ? line(U.switchRow('Show the Messages bar on every page', !st.nobar, 'rsm:set-privacy:nobar=' + (st.nobar ? '' : 1)) + '<p class="row-meta" style="margin-top:4px">The bar at the bottom right on computers.</p>') : '') }) +
      '<div style="margin-top:16px">' + U.box({ title: 'People you blocked', counter: bl.length || null, body: bl.length ? bl.map(function (b) { return '<div class="row">' + U.av(b, 32) + '<div class="row-main"><div class="row-title">' + esc(nm(b)) + '</div><div class="row-meta">Blocked Mar ' + (b === 'sr' ? 2 : 9) + '</div></div>' + U.btn('Unblock', { size: bsz(ctx) === 'md' ? 'sm' : 'lg', aria: 'Unblock ' + nm(b), act: 'toast:Unblocked.' }) + '</div>'; }).join('') : U.emptyRow('You haven’t blocked anyone. You can block someone from a conversation with them.') }) + '</div>';
  }

  /* ---------- The page ---------- */
  S.messages = function (ctx, st) {
    st = st || {}; var solo = isP(ctx), open = st.id && CONV[st.id];
    if (ctx.demo && open) DEMO.read[st.id] = true;
    ctx.msBig = !!st.big; ctx.msgs = st.list === 'empty' || st.list === 'paused' ? 'none' : true;
    var body = '<div class="ms-page' + (solo ? ' solo' : '') + '">' + (solo ? (open ? convPane(ctx, st) : listPane(ctx, st)) : listPane(ctx, st) + convPane(ctx, st)) + '</div>';
    return { nav: 'messages', width: 'full', noTabs: solo && !!open, noBar: solo && !!open, body: body, overlay: overlay(ctx, st), toast: st.toast ? U.toast(st.toast, st.toastKind) : null };
  };

  /* ---------- The demo ---------- */
  function act(Sx, v, o) {
    var i = v.indexOf(':'), k = i < 0 ? v : v.slice(0, i), val = i < 0 ? '' : v.slice(i + 1);
    if (k === 'send') {
      var ta = document.querySelector('#device #ms-text'), t = ta && ta.value.trim(); if (!t) return true;
      (DEMO.sent[val] = DEMO.sent[val] || []).push(['me', t, 'Now']); Sx.rs.messages = {}; o.render();
      var s = document.querySelector('#device .ms-cs'); if (s) s.scrollTop = s.scrollHeight; var nt = document.querySelector('#device #ms-text'); if (nt) nt.focus();
      return true;
    }
    if (k === 'dock') { Sx.dock = Sx.dock || {}; Sx.dock.open = !!val; o.render(); return true; }
    if (k === 'dockid') { Sx.dock = Sx.dock || {}; Sx.dock.id = val; if (val) DEMO.read[val] = true; o.render(); return true; }
    if (k === 'with') { if (Sx.size === 'desktop') { Sx.dock = { open: Sx.dock && Sx.dock.open, id: CONV[val] ? val : 'jl' }; o.render(); } else o.go('messages:' + (CONV[val] ? val : 'jl')); return true; }
    if (k === 'start') {
      var ids = val.split('.').filter(Boolean); if (!ids.length) return true;
      var id = ids.length === 1 ? ids[0] : 'g-' + ids.join('-');
      if (!CONV[id]) { CONV[id] = ids.length === 1 ? { with: ids[0], when: 'Now', m: [] } : { people: [D.me].concat(ids), owner: D.me, when: 'Now', m: [{ sys: 'You started the group · Now' }] }; CONV[id].m.push(['me', 'Hi!', 'Now']); ORDER.unshift(id); }
      Sx.rs.messages = {}; o.go('messages:' + id); return true;
    }
    return false;
  }
  document.addEventListener('input', function (e) { var t = e.target; if (!t || t.id !== 'ms-text') return; var b = t.parentNode.querySelector('.ms-send'); if (b) b.classList.toggle('on', !!t.value.trim()); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, 136) + 'px'; });
  window.MSGS = { act: act, CONV: CONV, ORDER: ORDER, unread: unread, dock: dock, privacyBox: privacyBox };
})();
