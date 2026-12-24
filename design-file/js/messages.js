// Messages (off at launch): DESIGN.md › Layout › Messages.
// The chats themselves are messages.html, a working drawing: frames and the demo show it in an iframe, at a moment named in its
// address (js/messages-live.js reads it). Message reports and the Privacy box are drawn here, like every other screen.
(function () {
  'use strict';
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var isP = function (ctx) { return ctx.size === 'phone'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var M = function (id) { return D.member(id); };
  var nm = function (id) { return U.name(M(id)); };

  /* ---------- The working screens ---------- */
  var UNREAD = 3; // chats with something new, as the working screens last said
  var CHATS = ['beach', 'formal', 'chapter', 'trio']; // its group chats; every other chat is named by the member
  function live(ctx, v, s) { return '<iframe class="ms-live" title="Messages" loading="lazy" src="messages.html#v=' + v + (v === 'desk' && !isD(ctx) ? '&r=1' : '') + '&t=' + ctx.theme + '&s=' + encodeURIComponent(s || '') + '"></iframe>'; }
  function unread(ctx) { return ctx && ctx.msgs === 'none' ? 0 : UNREAD; }
  // st: { s: the moment, as in messages.html's address } or { id: a chat }. Phones: the whole screen, its own bars included.
  // Tablets and desktop: inside HQ's own menu. On a tablet the drawing is as wide as the screen, with its rail under HQ's.
  S.messages = function (ctx, st) {
    st = st || {}; ctx.msgs = st.none ? 'none' : true;
    return { nav: 'messages', width: 'full', noTabs: isP(ctx), noBar: isP(ctx), body: '<div class="ms-page">' + live(ctx, isP(ctx) ? 'phone' : 'desk', st.s || (st.id ? (CHATS.indexOf(st.id) < 0 ? 'person:' : 'open:') + st.id : '')) + '</div>' };
  };
  // The small window (desktop): a bar on every page but Messages, or the window in its place. ctx.dock: { open, s }.
  function dock(ctx, p) {
    if (!isD(ctx) || !ctx.msgs || p.nav === 'messages' || p.sys || p.bare || ctx.noDock) return '';
    var dk = ctx.dock || {}, n = unread(ctx);
    if (dk.open) return '<div class="ms-dock"><section class="ms-win" role="region" aria-label="Messages">' + live(ctx, 'mini', dk.s) + '</section></div>';
    return '<div class="ms-dock"><button type="button" class="ms-bar" aria-expanded="false" data-act="msg:dock:1">' + I('message-square', 16) + '<b>Messages</b>' + (n ? '<span class="badge" aria-label="' + n + ' unread"><span class="lt">' + n + '</span></span>' : '') + I('chevron-up', 16, 'chev') + '</button></div>';
  }
  // Message reports hide a reported photo until someone asks to see it.
  function photo() { return '<div class="ms-phs">' + I('image', 24) + '</div>'; }

  function two(ctx, o) { return isP(ctx) ? SCR.sheet(ctx, { title: o.title, body: o.body, foot: o.main + o.cancel, stack: true, cls: o.cls }) : SCR.dialog(ctx, { title: o.title, body: o.body, foot: o.cancel + o.main, cls: o.cls }); }

  /* ---------- Reports (officers) ---------- */
  var REPORTS = [
    { id: 'r1', who: 'rc', by: 'zm', why: 'Harassment or bullying', when: 'Today, 1:10 PM', note: 'This is the third time this week.', where: 'Chat with one person' },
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
      return '<div class="ms-rl' + (o.flag ? ' flag' : '') + '">' + U.av(x[0], 24) + '<div class="row-main"><div class="ms-rh"><b>' + esc(nm(x[0])) + '</b><span>' + esc(x[2]) + (o.edited ? ' · Edited' : '') + '</span>' + (o.flag ? U.lbl('danger', 'Reported', 'flag') : '') + '</div><div>' + esc(x[1]) + '</div>' + (o.flag && st.photo ? (st.photo === 'show' ? '<div class="ms-rph">' + photo() + '</div>' : '<div class="ms-rhide"><span>1 photo, hidden until you choose to see it.</span>' + U.btn('Show photo', { size: isD(ctx) ? 'sm' : 'lg', act: R + 'photo=show' }) + '</div>') : '') + (o.was ? '<div class="row-meta">Before the edit: ' + esc(o.was) + '</div>' : '') + '</div></div>';
    }).join('');
    var facts = U.fact('flag', esc(r.why), 'What’s wrong') + U.fact('user', '<a href="#" data-go="profile:' + r.by + '">' + esc(nm(r.by)) + '</a>', 'Reported by, ' + esc(r.when)) + U.fact('message-square', esc(r.where), 'Where it was said') + U.fact('sticky-note', esc(r.note), 'Their note');
    var status = closed ? U.flash('success', 'Closed by you.', st.out === '' ? null : 'Talked to Ryan. Sending is off until the board meets.') : '';
    var acts = '<div class="ms-ract">' + (closed ? U.btn('Reopen', { size: sz, act: R + 'closed=' }) : U.btn('Close report', { v: 'primary', size: sz, act: R + 'overlay=close' })) + (st.group ? '' : st.removed ? '' : U.btn('Remove the message', { v: 'danger-outline', icon: 'trash-2', size: sz, act: R + 'overlay=remove' })) + U.btn(off ? 'Turn on sending' : 'Turn off sending', { v: off ? 'default' : 'danger-outline', icon: off ? null : 'ban', size: sz, act: R + 'overlay=' + (off ? 'on' : 'off') }) + '</div>';
    var side = U.box({ title: 'About this report', body: facts }) + U.box({ title: 'What you can do', body: '<div class="ms-rside">' + (off ? '<p class="ms-off">' + I('ban', 16) + '<span>Sending is off for Ryan since today. Ryan can still read messages and use the rest of HQ.</span></p>' : '') + acts + (st.removed ? '<p class="ms-off">' + I('trash-2', 16) + '<span>You removed this message from the chat today.</span></p>' : '') + (off ? '' : '<p class="row-meta">Turning off sending stops Ryan from writing, reacting or starting chats until someone turns it back on.</p>') + '</div>' });
    var main = (status ? status + '<div style="height:16px"></div>' : '') + U.box({ title: 'The message and the 10 before it', body: '<div class="ms-rt">' + th + '</div>' }) + '<p class="ms-fine">Only the executive board and admins can open this, and the audit log records each time someone does. HQ deletes it on Mar 15, 2028.</p>';
    if (st.group) { // a report about a group's name, photo or description
      var set = function (label, v, when) { return '<div class="ms-rl"><div class="row-main"><div class="ms-rh"><b>' + label + '</b><span>Set by Ryan Cooper · ' + when + '</span></div><div>' + v + '</div></div></div>'; };
      main = U.box({ title: 'What was reported', body: '<div class="ms-rt">' + set('Name', 'Placeholder for a hurtful name', 'Today, 12:58 PM') + set('Photo', '<div class="ms-rhide"><span>1 photo, hidden until you choose to see it.</span>' + U.btn('Show photo', { size: isD(ctx) ? 'sm' : 'lg' }) + '</div>', 'Today, 12:58 PM') + set('Description', 'Placeholder for a description', 'Mon, Mar 8') + '</div>' }) + '<p class="ms-fine">Only the executive board and admins can open this, and the audit log records each time someone does. HQ deletes it on Mar 15, 2028.</p>';
      side = side.replace('Chat with one person', '6 people').replace('Where it was said', 'In the group').replace('>Turn off sending<', '>Turn off sending for Ryan<');
    }
    var ov = st.overlay, cc = U.btn('Cancel', { size: sz, act: R + 'overlay=' }), o2 = '';
    if (ov === 'off') o2 = two(ctx, { title: 'Turn off sending for Ryan Cooper?', body: '<p>Ryan can’t write messages, react or start chats until someone turns it back on. Ryan sees that sending is off and is asked to talk to the executive board.</p><p style="margin-top:12px">Ryan can still read messages and use the rest of HQ.</p>', main: U.btn('Turn off sending', { v: 'danger', size: sz, act: R + 'overlay=|off=1' }), cancel: cc });
    if (ov === 'remove') o2 = two(ctx, { title: 'Remove this message?', body: '<p>Everyone in the chat sees “Message removed” in its place. This report keeps its copy. Ryan sees that it was removed, and may guess that someone reported it.</p><p style="margin-top:12px">The audit log records that you removed it, not what it said.</p>', main: U.btn('Remove message', { v: 'danger', size: sz, act: R + 'overlay=|removed=1|toast=Message removed.' }), cancel: cc });
    if (ov === 'on') o2 = two(ctx, { title: 'Turn on sending for Ryan Cooper?', body: '<p>Ryan can write messages again right away.</p>', main: U.btn('Turn on sending', { v: 'primary', size: sz, act: R + 'overlay=|off=' }), cancel: cc });
    if (ov === 'close') o2 = two(ctx, { title: 'Close this report?', body: U.field({ label: 'What was done', opt: true, hint: 'Only the people who can open reports see this.', input: '<textarea class="ta" rows="3" aria-label="What was done"></textarea>' }) + '<p style="margin-top:12px">Zoe is told that someone looked at the report, not what was done.</p>', main: U.btn('Close report', { v: 'primary', size: sz, act: R + 'overlay=|closed=1' }), cancel: cc });
    return { nav: 'msg-reports', back: 'Message reports', body: '<h1 class="t-page">' + (st.group ? 'Report about the group Spring formal' : 'Report about Ryan Cooper') + '</h1><div class="ms-rpage"><div class="ms-rmain">' + main + '</div><div class="ms-raside">' + side + '</div></div>', overlay: o2, toast: st.toast ? U.toast(st.toast) : null };
  };

  /* ---------- Settings › Privacy: the Messages box ---------- */
  // st.msgs: off (Seen turned off; the frame also shows nobody blocked) | loading
  function privacyBox(ctx, st) {
    if (st.msgs === 'loading') return U.box({ title: 'Messages', body: U.skelRows(2) });
    var on = st.msgs !== 'off', bl = !on ? [] : ['sr', 'lr'], line = function (inner) { return '<div class="row" style="display:block">' + inner + '</div>'; };
    return U.box({ title: 'Messages', body: line(U.switchRow('Show when I’ve seen a message or I’m typing', on, 'rsm:set-privacy:msgs=' + (on ? 'off' : '')) + '<p class="row-meta" style="margin-top:4px">Groups of more than 20 people never show who has seen a message. ' + (on ? 'If you turn this off, you don’t see it for other people either.' : 'Nobody sees when you’ve read a message or are typing, and you don’t see it for them.') + '</p>') + line(U.switchRow('Show when I’m online', st.msgs !== 'nodots', 'rsm:set-privacy:msgs=' + (st.msgs === 'nodots' ? '' : 'nodots')) + '<p class="row-meta" style="margin-top:4px">' + (st.msgs === 'nodots' ? 'Nobody sees when you have HQ open, and you don’t see it for them.' : 'People you can message see a green dot while you have HQ open. If you turn this off, you don’t see it for other people either.') + '</p>') + line(U.switchRow('Join an event’s chat when I sign up', !!st.auto, 'rsm:set-privacy:auto=' + (st.auto ? '' : 1)) + '<p class="row-meta" style="margin-top:4px">' + (st.auto ? 'You’re added when you sign up. You can leave any time.' : 'You choose Join chat on each event.') + '</p>') + (isD(ctx) ? line(U.switchRow('Show the Messages bar on every page', !st.nobar, 'rsm:set-privacy:nobar=' + (st.nobar ? '' : 1)) + '<p class="row-meta" style="margin-top:4px">' + (st.nobar ? 'The menu doesn’t count your unread chats either. Open Messages to see them.' : 'The bar at the bottom right on computers. If you turn it off, the menu stops counting your unread chats too.') + '</p>') : '') }) +
      '<div style="margin-top:16px">' + U.box({ title: 'People you blocked', body: bl.length ? bl.map(function (b) { return '<div class="row">' + U.av(b, 32) + '<div class="row-main"><div class="row-title">' + esc(nm(b)) + '</div></div>' + U.btn('Unblock', { size: bsz(ctx) === 'md' ? 'sm' : 'lg', aria: 'Unblock ' + nm(b), act: 'toast:Unblocked.' }) + '</div>'; }).join('') : U.emptyRow('You haven’t blocked anyone. You can block someone from your chat with them.') }) + '</div>';
  }

  /* ---------- The demo ---------- */
  // msg:dock:<1 or nothing> opens or closes the small window; msg:with:<member> opens a chat with someone, from their profile.
  function act(Sx, v, o) {
    var i = v.indexOf(':'), k = i < 0 ? v : v.slice(0, i), val = i < 0 ? '' : v.slice(i + 1);
    if (k === 'dock') { Sx.dock = val ? { open: true, s: Sx.dock && Sx.dock.s } : { s: Sx.dock && Sx.dock.s }; o.render(); return true; }
    if (k === 'perms') { Sx.rs.messages = { id: '', s: 'st:boss~info~tab:2~perms' }; o.go('messages'); return true; }
    if (k === 'with') { if (Sx.size === 'desktop') { Sx.dock = { open: true, s: 'person:' + val }; o.render(); } else o.go('messages:' + val); return true; }
    return false;
  }
  // What the working screens tell the demo: a link that leaves Messages, the small window closing, how many chats are unread.
  // Only a number and places the demo knows are taken from it, each looked up here, never used as sent.
  var PLACES = ['home', 'events', 'event', 'tasks', 'owe', 'notifications', 'settings', 'set-privacy', 'set-notifications', 'profile', 'messages'];
  function known(list, x) { return list.filter(function (y) { return y === x; })[0]; }
  function heard(d, Sx, o) {
    if (typeof d.unread === 'number') UNREAD = Math.max(0, Math.min(999, Math.floor(d.unread)));
    if (d.shut) { Sx.dock = { s: Sx.dock && Sx.dock.s }; o.render(); }
    var to = String(d.go || '').split(':'), page = known(PLACES, to[0]);
    if (!page) return;
    var id = page === 'event' ? 'e1' : known(D.members.map(function (m) { return m.id; }).concat(CHATS), to[1]);
    if (page === 'messages') Sx.dock = {};
    o.go(page + (id ? ':' + id : ''));
  }
  window.MSGS = { act: act, heard: heard, unread: unread, dock: dock, privacyBox: privacyBox };
})();
