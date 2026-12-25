/* Flows: every process in HQ as a chain of real screens, drawn by the same code as the rest of this file.
   Each step is a screen in one state; the arrow after it names what the person taps and what happens.
   Lanes under the main path are the other conditions (full, wrong code, too far away). The orange ring marks
   the control the person taps. Also: "Views by role", the same app for a member, an officer, an admin and the
   system admin, and profiles by account type. Every name, number and date is placeholder data. */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;

  /* ---------- Screens DESIGN.md has but nothing drew yet: forgot password ---------- */
  // st.state: ask | sent | set | expired | done
  S.forgot = function (ctx, st) {
    st = st || {};
    var s = st.state || 'ask', inner;
    // st.mail: 'stopped' (HQ can't send email at all) | 'paused' (Gmail takes no more for now): the same for everyone, so it says nothing about who has an account
    var stopped = st.mail === 'stopped' ? U.flash('attention', 'HQ can’t send email right now.', 'Until it’s working again, a link may not come. Try again later, or ask an officer for help.') : '';
    if (s === 'done') {
      var r = S.signin(ctx, {});
      r.body = r.body.replace('</h1>', '</h1>' + U.flash('success', 'Your password is set. Sign in with it now.'));
      return r;
    }
    if (s === 'ask') inner = '<h1>Reset your password</h1><p class="mb-auth-line">Enter the email you sign in with. HQ emails you a link to set a new password.</p>' + stopped + '<div class="panel">' +
      U.field({ label: 'Email', inp: { value: 'alex.kim@example.edu' } }) + U.btn('Email me a link', { v: 'primary', full: true, size: 'lg', act: 'rs:forgot:state:sent' }) + '</div><div class="auth-foot"><a href="#" data-go="signin">Back to sign in</a></div>';
    if (s === 'sent') inner = (st.mail === 'stopped' ? '<h1>HQ can’t send email right now</h1><p class="mb-auth-line">If a•••••@example.edu has an APO App account, a link may still come. It works for 1 hour. If it doesn’t come, try again later, or ask an officer for help.</p>' : '<h1>Check your email</h1><p class="mb-auth-line">If a•••••@example.edu has an APO App account, a link to set a new password is on its way. It works for 1 hour.</p>') + (st.mail === 'paused' ? '<p class="t-small muted" style="margin-top:8px;text-align:center">HQ’s email is limited right now. If the link isn’t there in a few minutes, try again later.</p>' : '') +
      '<div class="auth-foot" style="display:flex;flex-direction:column;gap:8px"><span class="t-small muted">You can send it again in 45s</span><a href="#" data-go="signin">Back to sign in</a></div>';
    if (s === 'set') inner = '<h1>Set a new password</h1><p class="mb-auth-line">If you sign in with Google, a new password disconnects it. You can connect it again afterwards, in Settings, under Account.</p><div class="panel">' + U.field({ label: 'New password', hint: 'At least 8 characters.', inp: { value: '••••••••••' } }) +
      U.field({ label: 'Confirm new password', inp: { value: '••••••••••' } }) + U.btn('Set password', { v: 'primary', full: true, size: 'lg', act: 'rs:forgot:state:done' }) + '</div>';
    if (s === 'expired') inner = '<h1>This link has expired</h1><p class="mb-auth-line">Links to set a new password work for 1 hour, and only once.</p><div class="ci-act">' + U.btn('Email me a new link', { v: 'primary', full: true, size: 'lg', act: 'rs:forgot:state:ask' }) + '</div>';
    return { bare: true, body: '<div class="auth">' + U.mark(48) + inner + '</div>' };
  };

  /* ---------- States the flows need that the screen files don't draw yet (move them there when they do) ---------- */
  // Home and Events with the next chapter meeting not signed up yet, so catching up has something to sign up for. st.of: the screen.
  // (The sample data has the member signed up for it, and Home and Events draw from that; the event page itself takes my: 'none'.)
  S['flow-meeting-open'] = function (ctx, st) {
    var e = D.events.filter(function (x) { return x.id === 'e4'; })[0], keep = e.my;
    e.my = 'none';
    try { return S[st.of](ctx, st); } finally { e.my = keep; }
  };
  var T = U.toast;

  /* ---------- Drawing ---------- */
  var SCALE = { phone: 0.5, desktop: 0.3 };
  // step.full: the whole page, as tall as it is. step.scroll: px from the top of the page to show in the viewport-sized frame,
  // for a ringed control or a box further down (the page drawn full and cropped, as if scrolled).
  function frameHtml(step, theme) {
    var size = step.size || 'phone', vp = !step.full && !step.scroll;
    var ctx = { size: size, theme: theme, viewport: vp, role: step.role || 'officer' };
    return mark(SCR.render(ctx, step.s, step.st || {}), step.hit, step.hitLast, step.hitN);
  }
  // Rings the control the person taps: the first button, link or row whose own text includes the label
  // (with last set, the last one: a dialog's button, drawn after the same-named button on the page behind it;
  // with nth set, the nth one: one row's button in a table of same-named buttons).
  function mark(html, label, last, nth) {
    if (!label) return html;
    function search(re) {
      var m, hit = null, count = 0;
      while ((m = re.exec(html))) {
        var text = window.U.plain(m[3].replace(/></g, '> <')).replace(/\s+/g, ' ').trim();
        if (!text) { var al = /aria-label="([^"]*)"/.exec(m[2]); text = al ? al[1] : ''; } // an icon button: its label
        if (text.indexOf(label) >= 0 && text.length <= label.length + 160) {
          hit = m; count++;
          if (nth ? count === nth : !last) break;
        }
      }
      return hit;
    }
    // Buttons and links first; then a checkbox or radio row (a <label>) when no button or link has the text.
    var found = search(/<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/g) || search(/<(label)\b([^>]*)>([\s\S]*?)<\/\1>/g);
    if (!found) return html;
    var attrs = /class="/.test(found[2]) ? found[2].replace('class="', 'class="fl-hit ') : found[2] + ' class="fl-hit"';
    return html.slice(0, found.index) + '<' + found[1] + attrs + '>' + found[3] + '</' + found[1] + '>' + html.slice(found.index + found[0].length);
  }
  function stepHtml(step, n, theme) {
    var size = step.size || 'phone', k = SCALE[size], w = size === 'phone' ? 390 : 1280, h = SCR.VH[size];
    var shot = step.full ? '<div class="fl-shot full" style="width:' + w * k + 'px"><div class="fl-zoom" style="width:' + w + 'px;zoom:' + k + '">' + frameHtml(step, theme) + '</div></div>'
      : step.scroll ? '<div class="fl-shot" style="width:' + w * k + 'px;height:' + h * k + 'px"><div class="fl-zoom" style="width:' + w + 'px;transform:scale(' + k + ') translateY(-' + step.scroll + 'px)">' + frameHtml(step, theme) + '</div></div>'
      : '<div class="fl-shot" style="width:' + w * k + 'px;height:' + h * k + 'px"><div class="fl-zoom" style="width:' + w + 'px;height:' + h + 'px;transform:scale(' + k + ')">' + frameHtml(step, theme) + '</div></div>';
    return '<figure class="fl-step" style="width:' + w * k + 'px"><div class="fl-cap"><span class="fl-n">' + n + '</span><b>' + esc(step.t) + '</b></div>' + shot + (step.n ? '<figcaption>' + step.n + '</figcaption>' : '') + '</figure>';
  }
  function arrow(text) { return '<div class="fl-arrow"><span class="fl-act">' + (text || '') + '</span><span class="fl-line" aria-hidden="true"><i></i>' + I('chevron-right', 16) + '</span></div>'; }
  function flowHtml(flow, theme) {
    var n = 0, nums = {};
    var lanes = flow.lanes.map(function (lane, li) {
      var steps = lane.steps.map(function (st, si) { n++; if (st.id) nums[st.id] = n; return { st: st, n: n }; });
      var from = lane.from ? '<span class="fl-from">From step ' + (nums[lane.from] || '?') + '</span>' : '';
      var body = steps.map(function (x, i) { return stepHtml(x.st, x.n, theme) + (i < steps.length - 1 || x.st.next ? arrow(x.st.act) : ''); }).join('');
      var tail = steps.length && steps[steps.length - 1].st.next ? '<div class="fl-end">' + steps[steps.length - 1].st.next + '</div>' : '';
      return '<section class="fl-lane' + (li ? ' branch' : '') + '"><div class="fl-lane-h">' + from + '<span class="fl-cond">' + lane.label + '</span></div><div class="fl-steps">' + (lane.from ? arrow(lane.act) : '') + body + tail + '</div></section>';
    }).join('');
    return '<div class="app-ui t-' + theme + ' fl-root"><div class="fl-head"><h1>' + esc(flow.title) + '</h1><p>' + flow.intro + '</p><div class="fl-who">' + flow.who.map(function (w) { return '<span class="lbl"><span class="lt">' + esc(w) + '</span></span>'; }).join('') +
      (flow.ref ? '<span class="t-small muted">DESIGN.md › ' + esc(flow.ref) + '</span>' : '') + '</div></div>' + lanes + '</div>';
  }
  // The frame is as wide as its widest lane: each step's picture, plus 150px for each arrow, plus the page padding.
  function laneWidth(lane) { return lane.steps.reduce(function (w, s, i) { return w + (s.size === 'desktop' ? 1280 * SCALE.desktop : 390 * SCALE.phone) + (i < lane.steps.length - 1 ? 150 : 0); }, (lane.from ? 150 : 0) + (lane.steps.length && lane.steps[lane.steps.length - 1].next ? 150 + 8 + 220 : 0)); }
  function flowFrame(flow) { var w = Math.max(1200, 96 + Math.max.apply(null, flow.lanes.map(laneWidth))); return { name: 'Flow', w: Math.ceil(w), kind: 'doc', placeholder: true, render: function (theme) { return flowHtml(flow, theme); } }; }

  // Shorthand for a step: route, state, title, note, the action that leads on, the control to ring, options.
  function st(s, state, t, n, act, hit, o) { var x = { s: s, st: state, t: t, n: n, act: act, hit: hit }; for (var k in o || {}) x[k] = o[k]; return x; }
  var M = { role: 'member' };

  /* ---------- The flows ---------- */
  var FLOWS = [
    { page: 'Getting in', id: 'signin', title: 'Signing in', who: ['Every member'], ref: 'Layout › Sign-in page; Forgot password, setting a new one, and emailed codes',
      intro: 'app.aposdsu.org opens straight to sign-in. Two-step sign-in only appears when the system admin made it Optional (and the member turned it on) or Required.',
      lanes: [
        { label: 'Email and password, then two-step', steps: [
          st('signin', { filled: true }, 'Sign in', 'Email and password filled in.', 'Taps <b>Sign in</b>', 'Sign in', { id: 'si' }),
          st('twostep', {}, 'Two-step sign-in', 'Only when two-step is on for this member.', 'Types the code, taps <b>Verify</b>', 'Verify', { id: 'tf' }),
          st('home', {}, 'Home', 'Lands on their home page.', null, null, M)] },
        { label: 'Wrong password', from: 'si', act: 'Taps <b>Sign in</b>', steps: [st('signin', { error: true }, 'Incorrect email or password', 'The fields keep the email; the password clears.')] },
        { label: 'No authenticator handy', from: 'tf', act: 'Taps <b>Email me a code</b>', steps: [
          st('twostep', { emailed: true }, 'Code emailed', 'Works for 10 minutes.', 'Types it, taps <b>Verify</b>', 'Verify'),
          st('home', {}, 'Home', null, null, null, M)] },
        { label: 'Phone lost: a backup code', from: 'tf', act: 'Taps <b>Use a backup code</b>', steps: [st('twostep', { backup: true }, 'Backup code', 'Each code works once.', 'Types a wrong or used code, taps <b>Verify</b>', 'Verify'), st('twostep', { backup: true, used: true }, 'It’s refused', 'HQ can’t tell which it was, so it says to check it or try another.')] },
        { label: 'Forgot password', from: 'si', act: 'Taps <b>Forgot password?</b>', steps: [
          st('forgot', { state: 'ask' }, 'Reset your password', null, 'Taps <b>Email me a link</b>', 'Email me a link'),
          st('forgot', { state: 'sent' }, 'Check your email', 'Never says whether the account exists.', 'Opens the email’s link', null, { id: 'sent' }),
          st('forgot', { state: 'set' }, 'Set a new password', 'Other devices are signed out.', 'Taps <b>Set password</b>', 'Set password'),
          st('forgot', { state: 'done' }, 'Back to sign-in', 'With a success flash.')] },
        { label: 'The link is over an hour old', from: 'sent', act: 'Opens the link after an hour', steps: [st('forgot', { state: 'expired' }, 'This link has expired', null, 'Taps <b>Email me a new link</b>', 'Email me a new link'), st('forgot', { state: 'ask' }, 'Reset your password', null)] }
      ] },
    { page: 'Getting in', id: 'join', title: 'Joining: invitation to first home page', who: ['Someone invited'], ref: 'Layout › Invitation and onboarding',
      intro: 'An officer invites someone (one at a time or by import). The email links to the Join page; onboarding asks for what the chapter needs before the dashboard.',
      lanes: [
        { label: 'The usual way', steps: [
          st('invite', {}, 'Join APO App', 'From the invitation email’s link.', 'Sets a password, taps <b>Create account</b>', 'Create account', { id: 'inv' }),
          st('setup-2fa', {}, 'Two-step setup', 'Only when it’s required for them. No second sign-in: they’re already in.', 'Adds HQ to the app, types the code, taps <b>Verify</b>', 'Verify'),
          st('backup-codes', { ticked: true }, 'Save your backup codes', 'Only after two-step setup.', 'Taps <b>Continue</b>', 'Continue'),
          st('onboarding', { step: 1 }, '1. About you', 'Names, preferred first name and pronouns.', 'Taps <b>Add contact details</b>', 'Add contact details'),
          st('onboarding', { step: 2 }, '2. Contact', 'Phone. The email is the one the invitation went to, read only.', 'Taps <b>Add chapter details</b>', 'Add chapter details'),
          st('onboarding', { step: 3 }, '3. Chapter details', 'Fields the chapter marks required.', 'Taps <b>Go to HQ</b>', 'Go to HQ'),
          st('home', { newMember: true }, 'Home', 'His first home page: nothing done yet, only tasks due from now on, no events yet.', null, null, M)] },
        { label: 'The invitation is older than 7 days', from: 'inv', act: 'Opens the link', steps: [st('invite', { expired: true }, 'Expired', 'Points to the newest invitation, then to an officer.')] },
        { label: 'Already joined', from: 'inv', act: 'Opens the link again', steps: [st('invite', { used: true }, 'You already have an account', 'Points to sign-in.')] }
      ] },
    { page: 'Events', id: 'signup', title: 'Signing up for an event', who: ['Member'], ref: 'Layout › Event page; Components › waiting list and held spots',
      intro: 'Signing up is the only way onto a member’s calendar. A full event takes a waiting list; a spot that opens goes to the next person at once, or is held for them if they chose “Ask me first”.',
      lanes: [
        { label: 'Spots open', steps: [
          st('home', {}, 'Home', '“Events you can sign up for”.', 'Taps the event', 'Beach cleanup', { role: 'member', scroll: 1950 }),
          st('event', { id: 'e1', my: 'none', calPR: true }, 'Event page', 'Credit, time, place, spots. Google Calendar is connected, so the clash shows.', 'Taps <b>Sign up</b>', 'Sign up', { id: 'ev', role: 'member' }),
          st('event', { id: 'e1', my: 'loading' }, 'Signing up…', null, null, null, M),
          st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'auto' }, 'Signed up', 'Added to their Google Calendar when connected.', null, null, M)] },
        { label: 'Not connected to Google Calendar', from: 'ev', act: 'Signs up', steps: [st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'none' }, 'Add to calendar', null, 'Taps <b>Add to calendar</b>', 'Add to calendar', M), st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'none', overlay: 'addcal' }, 'Google, Apple or another app', null, null, null, M)] },
        { label: 'The event is full', from: 'ev', act: 'Opens a full event', steps: [
          st('event', { id: 'e2' }, 'Full', null, 'Taps <b>Join waiting list</b>', 'Join waiting list', M),
          st('event', { id: 'e2', overlay: 'waitsheet', choose: true, ask: true }, 'Join the waiting list', '“Ask me first” chosen, so a spot that opens is held for them.', 'Taps <b>Join waiting list</b>', 'Join waiting list', { role: 'member', hitLast: true }),
          st('event', { id: 'e2', my: 'waiting' }, 'On the waiting list', '4th in line, so 4 are waiting now.', 'Moves up the line; a spot opens and they’re notified', null, M),
          st('event', { id: 'e2', my: 'held' }, 'Spot held for them', 'The spot that opened. Held for 3 hours, until 6:15 PM Mon, Mar 15.', 'Taps <b>Accept spot</b>', 'Accept spot', M),
          st('event', { id: 'e2', my: 'signed', calPR: true, gcal: 'auto' }, 'Signed up', null, null, null, M)] },
        { label: 'Sign-ups have locked', from: 'ev', act: 'Opens it after the lock', steps: [st('event', { id: 'e1', my: 'locked' }, 'Sign-ups locked', 'After Wed, Mar 17 at 5:00 PM. No buttons.', null, null, M)] }
      ] },
    { page: 'Events', id: 'checkin', title: 'Checking in at an event', who: ['Member', 'Organiser'], ref: 'Layout › Check-in',
      intro: 'The organiser shows a code that changes every 20 seconds. Members scan it (in person, location checked once) or type it (online). A photo is the fallback.',
      lanes: [
        { label: 'The organiser opens check-in', steps: [
          st('ev-org', { my: 'organiser-live', files: null, guests: false }, 'Event page (organiser)', 'Edit, Share and More actions under the title. Check-in opens 30 min before the start by default.', 'Taps <b>Open check-in</b>', 'Open check-in'),
          st('checkin-screen', {}, 'The check-in screen', 'Code, countdown, who’s checked in.', 'Taps <b>Full screen</b>', 'Full screen'),
          st('checkin-screen', { mode: 'full' }, 'Full screen', 'For a projector or a phone held up.')] },
        { label: 'A member scans in person', steps: [
          st('event', { id: 'e1', my: 'checkin' }, 'Event page', null, 'Taps <b>Check in</b>', 'Check in', { id: 'ci', role: 'member' }),
          st('event', { id: 'e1', my: 'checkin', overlay: 'ci-sheet' }, 'Scan the code', null, 'Scans with the camera', null, { role: 'member', id: 'scan' }),
          st('checkin-page', { state: 'ask' }, 'Share location', 'Used once, not kept.', 'Taps <b>Share my location</b>', 'Share my location', { role: 'member', id: 'loc' }),
          st('checkin-page', { state: 'ok' }, 'You’re checked in', null, 'Taps <b>Back to the event</b>', 'Back to the event', M),
          st('event', { id: 'e1', my: 'checkedin' }, 'Checked in', null, null, null, M)] },
        { label: 'Too far away, or no location', from: 'loc', act: 'Taps <b>Share my location</b>', steps: [
          st('checkin-page', { state: 'far' }, 'Too far away', 'About 800 feet by default.', 'Taps <b>Send a photo instead</b>', 'Send a photo instead', M),
          st('checkin-page', { state: 'photochosen' }, 'Photo chosen', null, 'Taps <b>Send photo</b>', 'Send photo', M),
          st('checkin-page', { state: 'photosent' }, 'Photo sent', 'The organiser reviews it at closing.', null, null, M)] },
        { label: 'An online event', from: 'ci', act: 'Taps <b>Check in</b>', steps: [
          st('event', { id: 'e4', my: 'checkin', overlay: 'ci-sheet', online: true }, 'Type the code', 'From the organiser’s shared screen. Drawn on a chapter meeting held on a call.', 'Types it, taps <b>Check in</b>', 'Check in', { role: 'member', hitLast: true }),
          st('event', { id: 'e4', my: 'checkedin', online: true }, 'Checked in', null, null, null, M)] },
        { label: 'On a call, at app.aposdsu.org/check-in', steps: [
          st('checkin-page', { state: 'typed' }, 'The typed-code page', 'The address on the organiser’s screen. HQ finds the event from the code.', 'Types the code, taps <b>Check in</b>', 'Check in', { role: 'member', id: 'typed' }),
          st('checkin-page', { state: 'typedok' }, 'You’re checked in', 'The same results as the page the QR code opens, with no location check.', null, null, M)] },
        { label: 'No event has check-in open', from: 'typed', act: 'Taps <b>Check in</b>', steps: [st('checkin-page', { state: 'typednone' }, 'No open event', 'The field keeps the code.', null, null, M)] },
        { label: 'Check-in has closed', from: 'scan', act: 'Scans after check-in closed', steps: [st('checkin-page', { state: 'closed' }, 'Check-in has closed', 'The organiser can still check them in by hand.', 'Asks the organiser', null, M), st('checkin-screen', { mode: 'closed', overlay: 'manual' }, 'Organiser: check someone in', null)] }
      ] },
    { page: 'Events', id: 'create', title: 'Creating an event', who: ['Anyone who can edit a calendar'], ref: 'Layout › The event form; Free time and the create-event form',
      intro: 'One form, like Google Calendar’s own. Its Find a time tab shows when the people who can sign up are free, so the time can be picked there.',
      lanes: [
        { label: 'The usual way', steps: [
          st('events', {}, 'Events', null, 'Taps <b>New event</b>', 'New event', { size: 'desktop' }),
          st('event-form', { title: 'Food bank shift' }, 'New event', 'It starts on today and the next whole hour, open to everyone. The title is typed here; a place and the credit come next.', 'Opens <b>Find a time</b>', 'Find a time', { size: 'desktop' }),
          st('event-heat', {}, 'Find a time', 'The heat map for who can sign up, the event’s time outlined. Dragging across it picks the time, and the time line above follows.', 'Taps <b>Create event</b>', 'Create event', { size: 'desktop', id: 'cf', full: true }),
          st('ev-org', { id: 'e2', fresh: { title: 'Food bank shift', date: 'Thu, Mar 25', time: '7:00–9:00 PM', lock: 'Wed, Mar 24 at 5:00 PM' }, files: 'none', guests: false, toast: T('Event created.') }, 'The event page', 'The organiser’s view, with Edit event, Share and More actions. Nobody has signed up yet. Published to its Google calendar.', null, null, { size: 'desktop' })] },
        { label: 'Something’s missing', from: 'cf', act: 'Taps <b>Create event</b>', steps: [st('event-form', { errors: true }, 'Fix 2 problems', 'A flash lists them; each field says what to fix.', null, null, { size: 'desktop' })] },
        { label: 'Check-in window too short', from: 'cf', act: 'Sets check-in times', steps: [st('event-form', { checkErr: true }, 'At least 30 minutes', 'Check-in has to stay open for 30 minutes or more; the close time shows the error.', null, null, { size: 'desktop', scroll: 700 })] }
      ] },
    { page: 'Events', id: 'close', title: 'Closing an event', who: ['Organiser or closer'], ref: 'Layout › Closing an event; Notes, attendance and the closing queue',
      intro: 'After the event, one list of people is approved, rejected or excused. Closing gives credit once; reopening takes back exactly that credit.',
      lanes: [
        { label: 'From the closing queue', steps: [
          st('closing', {}, 'Closing queue', 'Events waiting to be closed.', 'Taps an event', 'Blood drive volunteers', { size: 'desktop' }),
          st('close', {}, 'Attendance to decide', 'Checked in, sent attendance, or neither. 4 have no decision yet.', 'Decides the other 4, taps <b>Close event</b>', 'Close event', { size: 'desktop', id: 'cl' }),
          st('close', { overlay: 'confirm', decisions: ['ok', 'ok', 'ok', 'ok', 'ok', 'ex', 'no', 'no', 'ex'] }, 'Close the event?', 'Everyone has a decision: 5 approved, 2 rejected, 2 excused. Says the credit it gives.', 'Taps <b>Close event</b>', 'Close event', { size: 'desktop', hitLast: true }),
          st('event', { id: 'p1', my: 'closed' }, 'Closed', 'The 5 approved members are notified of their credit.', null, null, { size: 'desktop', id: 'closed' })] },
        { label: 'A member who didn’t check in', steps: [
          st('ev-member', { overlay: 'attend' }, 'Submit attendance', 'Before the event closes.', 'Taps <b>Submit attendance</b>', 'Submit attendance', { role: 'member', hitLast: true }),
          st('ev-member', { my: 'sent' }, 'Waiting for approval', null, null, null, M)] },
        { label: 'Different credit for one person', from: 'cl', act: 'Opens a row’s <b>…</b>, taps <b>Change credit…</b>', steps: [st('close', { overlay: 'credit' }, 'Change credit', null, null, null, { size: 'desktop' })] },
        { label: 'A mistake after closing', from: 'closed', act: 'Taps <b>Reopen event…</b>', steps: [st('event', { id: 'p1', my: 'closed', overlay: 'reopen', approved: 5 }, 'Reopen?', 'Removes exactly the credit closing gave: the 5 approved members.', null, 'Reopen event', { size: 'desktop', hitLast: true })] }
      ] },
    { page: 'Progress, tasks, money', id: 'progress', title: 'Am I behind? Catching up', who: ['Member'], ref: 'Layout › Member home; Requirements, credit and tasks',
      intro: 'A member sees what they owe on their home page. A falling-behind notice (never in a term’s first 3 weeks) leads back to events that count.',
      lanes: [
        { label: 'The usual way', steps: [
          st('notifications', {}, 'Notifications', 'A falling-behind notice lands here, by push and by email too if they chose it.', 'Taps the notice', 'behind on Chapter meetings', M),
          st('flow-meeting-open', { of: 'home' }, 'My progress', 'Behind on Chapter meetings in red, with how many more to sign up for.', 'Taps <b>6 more to sign up for</b>', '6 more to sign up for', M),
          st('flow-meeting-open', { of: 'events', gives: 'Chapter meetings', over: { '21:Chaptermeeting': { k: 'c' } } }, 'Events', 'Only the events that give Chapter meetings credit and still take sign-ups.', 'Taps the next chapter meeting', 'Chapter meeting', { role: 'member', hitN: 2 }),
          st('event', { id: 'e4', my: 'none' }, 'Sign up', 'Each meeting attended counts toward Chapter meetings.', null, 'Sign up', M)] },
        { label: 'Owes nothing this term (alumni, usually)', steps: [st('home', { owesNothing: true }, 'Home', '“You don’t owe any requirements this term.”', null, null, M)] },
        { label: 'An officer checks who’s behind', steps: [
          st('req', { filtered: true }, 'Service: filtered to Behind', null, 'Taps <b>Add credit</b>', 'Add credit', { size: 'desktop' }),
          st('req', { overlay: 'add' }, 'Add credit', 'A note is required.', null, null, { size: 'desktop' })] }
      ] },
    { page: 'Progress, tasks, money', id: 'task', title: 'A task with a form', who: ['Member', 'Responsible exec member'], ref: 'Layout › Forms for tasks',
      intro: 'Some tasks are ticked off, some tick themselves off, and some need a form approved by the responsible exec member.',
      lanes: [
        { label: 'The member fills it in', steps: [
          st('tasks', {}, 'Requirements', null, 'Taps the task', 'Spring transcript', { role: 'member', scroll: 797 }),
          st('task-form', {}, 'The task', null, 'Taps <b>Fill in the form</b>', 'Fill in', M),
          st('form-answer', { section: 1, picked: true }, 'Section 1 of 3', null, 'Taps <b>Next</b>', 'Next', M),
          st('form-answer', { section: 2, file: true }, 'A file upload', null, 'Taps <b>Next</b>', 'Next', M),
          st('form-answer', { section: 3 }, 'Last section', null, 'Taps <b>Send answers</b>', 'Send answers', M),
          st('task-form', { state: 'sent' }, 'Waiting for approval', null, null, null, M)] },
        { label: 'The exec member reviews it', steps: [
          st('submission', {}, 'A submission', null, 'Taps <b>Approve</b>', 'Approve', { id: 'sub' }),
          st('task-form', { state: 'approved' }, 'Approved', 'The file is deleted once approved.', null, null, M)] },
        { label: 'Something’s wrong with it', from: 'sub', act: 'Taps <b>Send back…</b>', steps: [st('submission', { overlay: 'sendback' }, 'Send back, with a note', null, 'Taps <b>Send back</b>', 'Send back', { hitLast: true }), st('task-form', { state: 'sentback' }, 'Sent back', 'The member fixes it and sends again.', null, null, M)] },
        { label: 'A plain task', steps: [st('tasks', {}, 'Requirements', null, 'Ticks the box on <b>Read the chapter bylaws</b>', 'Mark as done: Read the chapter bylaws', { role: 'member', scroll: 797 }), st('tasks', { ticked: { 't-bylaws': true }, toast: T('Marked done.', 'ok', 'Undo') }, 'Done, with Undo', 'The toast “Marked done.” with Undo, for 8 seconds.', null, null, { role: 'member', scroll: 830 })] }
      ] },
    { page: 'Progress, tasks, money', id: 'money', title: 'Dues: owing, paying, changing', who: ['Member', 'Treasurer'], ref: 'Layout › Money',
      intro: 'Members pay outside HQ (Venmo, cash). The Treasurer records each payment against one charge: a term’s dues, a fee or a late fee. HQ won’t record more than is left on it. A member who asks for less dues asks outside HQ; the Treasurer changes their amount with a note only money officers see.',
      lanes: [
        { label: 'The member', steps: [st('home', {}, 'Home: What I owe', 'The box on the home page.', 'Taps <b>See all</b>', 'See all', { role: 'member', scroll: 1615, hitN: 4 }), st('owe', {}, 'What I owe', 'Due soon, part paid, a store order.', null, null, M)] },
        { label: 'The Treasurer records a payment', steps: [
          st('money', { hitRow: 'jl' }, 'Who owes what', null, 'Taps Jordan Lee’s row', null, { size: 'desktop' }),
          st('money-member', {}, 'Jordan Lee’s account', 'A $30.00 cash payment was recorded toward the dues: “$85.00 · $30.00 paid”, and it sits under them in History.', 'Taps <b>Record payment</b>', 'Record payment', { size: 'desktop', id: 'acct' }),
          st('money-member', { overlay: 'pay' }, 'Record payment', 'Two charges have something left, so nothing is chosen yet.', 'Opens <b>What it’s for</b>', 'Choose what it’s for', { size: 'desktop' }),
          st('money-member', { overlay: 'payopen' }, 'What it’s for', 'Each charge with what’s left and when it’s due.', 'Picks <b>Spring 2027 dues</b>', 'Spring 2027 dues', { size: 'desktop', hitLast: true }),
          st('money-member', { overlay: 'paydues' }, 'Spring 2027 dues chosen', '“Use $55.00” fills what’s left on it.', 'Taps <b>Record payment</b>', 'Record payment', { size: 'desktop', hitLast: true, id: 'pay' }),
          st('money-member', { paid: true }, 'Recorded', 'The dues are paid in full, so the dues task ticks itself off. Undo for 8 seconds.', null, null, { size: 'desktop' })] },
        { label: 'More than is left', from: 'pay', act: 'Types more than is left on the dues', steps: [st('money-member', { overlay: 'payover' }, 'Refused', 'The amount gets the error, naming the charge; nothing is recorded.', null, null, { size: 'desktop' })] },
        { label: 'The member asked for less', from: 'acct', act: 'Taps <b>Change dues…</b>', steps: [st('money-member', { overlay: 'change' }, 'Change dues', 'A note only money officers see.', 'Taps <b>Change dues</b>', 'Change dues', { size: 'desktop', hitLast: true }), st('money-member', { changed: true, toast: T('Changed Jordan Lee’s Spring 2027 dues to $45.00.') }, 'Changed', null, null, null, { size: 'desktop' })] }
      ] },
    { page: 'Progress, tasks, money', id: 'store', title: 'Buying from the chapter store', who: ['Member', 'Treasurer'], ref: 'Layout › The chapter store',
      intro: 'Paid outside HQ; whoever runs the store marks it paid.',
      lanes: [{ label: 'The usual way', steps: [
        st('store', { noOrders: true }, 'Store', 'Their first order, so no “Your orders” box yet.', 'Taps an item', 'Chapter hoodie $35.00', M),
        st('store-item', {}, 'Choose a size', null, 'Picks size M', null, M),
        st('store-item', { size: 1, qty: 1 }, 'Ready to order', 'One hoodie, so the button says just “Order”.', 'Taps <b>Order</b>', 'Order', M),
        st('store-order', {}, 'Order placed', 'Pay on Venmo.', 'The store marks it paid', null, M),
        st('store-order', { paid: true }, 'Paid', null, null, null, M)] }] },
    { page: 'People and admin', id: 'setup', title: 'Setting up the chapter', who: ['Admin'], ref: 'Layout › Setup checklist',
      intro: 'A new chapter’s admins work through the checklist. Finishing gives the starting permissions, once.',
      lanes: [{ label: 'The usual way', steps: [
        st('setup-home', {}, 'Admin’s home', 'The setup box comes first.', 'Taps <b>See all steps</b>', 'See all steps'),
        st('setup', {}, 'Steps, 3 of 5 done', 'The next required step has the green button.', 'Taps <b>Add groups</b>', 'Add groups'),
        st('groups', {}, 'Groups and positions', null, 'Adds them, comes back'),
        st('setup', { state: 'four' }, 'Steps, 4 of 5 done', 'Executive board and Treasurer is next. It waits until there’s a group with a position.', 'Taps <b>Choose them</b>', 'Choose them'),
        st('setup-exec', {}, 'Executive board and Treasurer', 'A group and a position, and the President if the chapter wants.', 'Taps <b>Save</b>', 'Save'),
        st('setup', { state: 'ready' }, 'All required done', null, 'Taps <b>Finish setup</b>', 'Finish setup', { full: true }),
        st('setup', { state: 'ready', overlay: 'confirm' }, 'Finish setup?', 'Lists the permissions it gives.', 'Taps <b>Finish setup</b>', 'Finish setup'),
        st('setup', { state: 'done' }, 'Finished', null)] }] },
    { page: 'People and admin', id: 'invite', title: 'Inviting members', who: ['Officer with “invite and import members”'], ref: 'Layout › Members and access; Import a spreadsheet',
      intro: 'One at a time, or a spreadsheet (including the APOonline export).',
      lanes: [
        { label: 'One person', steps: [st('members', {}, 'Membership', null, 'Taps <b>Invite someone</b>', 'Invite someone', { size: 'desktop' }), st('members', { overlay: 'invite', newPerson: true }, 'Invite someone', 'Someone not in HQ yet.', 'Taps <b>Send invitation</b>', 'Send invitation', { size: 'desktop' }), st('members', { sent: true, newPerson: true, toast: 'Invitation sent to Olivia Wong.' }, 'Sent', '“Invitation sent to Olivia Wong.” Listed first, sent Mar 15.', null, null, { size: 'desktop' })] },
        { label: 'A spreadsheet', steps: [st('import', { step: 1, file: 'chosen' }, '1. Choose a file', null, 'Taps <b>Match columns</b>', 'Match columns', { size: 'desktop' }), st('import', { step: 2 }, '2. Match columns', null, 'Taps <b>Preview import</b>', 'Preview import', { size: 'desktop' }), st('import', { step: 3 }, '3. Check the preview', null, 'Taps <b>Import 197 people</b>', 'Import 197 people', { size: 'desktop' }), st('import', { step: 4 }, '4. Done', null, null, null, { size: 'desktop' })] }
      ] },
    { page: 'People and admin', id: 'perm', title: 'Giving someone a permission', who: ['Admin'], ref: 'Layout › Groups, positions and permissions',
      intro: 'Permissions come in roles, and roles are given to a group, position, account type or one member, for a term. Nothing waits for approval.',
      lanes: [{ label: 'The usual way', steps: [
        st('permissions', { tab: 'roles' }, 'Roles', null, 'Taps <b>Event organiser</b>', 'Event organiser', { size: 'desktop' }),
        st('role', { id: 'organiser' }, 'Event organiser', 'The “Granted to” box, under its permissions.', 'Taps <b>Grant this role</b>', 'Grant this role', { size: 'desktop', scroll: 1000 }),
        st('grant-form', {}, 'Grant a role', 'The role is already chosen. Gives it to Fellowship Chair, which doesn’t have it yet, for Spring 2027.', 'Taps <b>Grant role</b>', 'Grant role', { size: 'desktop' }),
        st('permissions', { tab: 'grants', added: true, toast: T('Granted Event organiser to Fellowship Chair for Spring 2027.') }, 'Grants', 'The new grant is last in the list. It takes effect at once; nothing waits for approval.', null, null, { size: 'desktop' })] }] },
    { page: 'People and admin', id: 'family', title: 'The family tree', who: ['Member', 'Officer with “manage members”'], ref: 'Layout › Family tree',
      intro: 'A family holds several lines; a line is a big, their littles, those littles’ littles, and so on.',
      lanes: [
        { label: 'A member browses the tree', steps: [st('roster', {}, 'Members', null, 'Taps <b>Family tree</b>', 'Family tree', M), st('family-tree', { member: true }, 'The tree, centred on them', 'Drag to move around; the buttons zoom, fit the family and find you.', 'Taps <b>Priya Raman</b>', 'Priya Raman', { role: 'member', id: 'ft' }), st('family-tree', { member: true, sel: 'pr', overlay: 'person' }, 'Priya’s sheet', 'Her big and littles, and View profile.', null, null, M)] },
        { label: 'On a computer', steps: [st('family-tree', { member: true }, 'The tree and the chosen member', 'Clicking a person opens the details panel over the tree’s right side.', 'Clicks <b>Priya Raman</b>', 'Priya Raman', { role: 'member', size: 'desktop' }), st('family-tree', { member: true, sel: 'pr' }, 'Priya chosen', null, null, null, { role: 'member', size: 'desktop' })] },
        { label: 'The List view', from: 'ft', act: 'Taps <b>List</b>', steps: [st('family-tree', { member: true, mode: 'list' }, 'Their big and littles', 'One member at a time, with the path above.', 'Taps the family picker', 'Family:', M), st('family-tree', { member: true, mode: 'list', overlay: 'picker' }, 'Choose a family', null, 'Taps <b>Phoenix</b>', 'Phoenix', { role: 'member', hitLast: true }), st('family-tree', { member: true, view: 'family', mode: 'list' }, 'The family’s lines', null, null, null, M)] },
        { label: 'An officer sets a big', steps: [st('family-tree', { sel: 'ak', overlay: 'person' }, 'Alex’s sheet', null, 'Taps <b>Edit bigs</b>', 'Edit bigs', { hitLast: true }), st('family-tree', { overlay: 'loop' }, 'A loop is refused', null, null, null)] }
      ] },
    { page: 'Messages and settings', id: 'email', title: 'Sending a group email', who: ['Officer with “email members”'], ref: 'Layout › Group email',
      intro: 'Sent from the chapter’s address to each member alone, with replies to the officer.',
      lanes: [{ label: 'The usual way', steps: [
        st('email-new', {}, 'New email', 'Audience, subject, message.', 'Taps <b>Preview</b>', 'Preview', { size: 'desktop', scroll: 346 }),
        st('email-new', { overlay: 'preview' }, 'Preview', 'As one member sees it.', 'Closes the preview, taps <b>Send</b>', 'Close', { size: 'desktop', hitLast: true }),
        st('email-new', { overlay: 'confirm' }, 'Send to 82?', '2 are skipped and say why.', 'Taps <b>Send email</b>', 'Send email', { size: 'desktop' }),
        st('email-sent', {}, 'Sent', 'Delivery counts as they arrive.', null, null, { size: 'desktop' })] }] },
    { page: 'Messages and settings', id: 'settings', title: 'Changing my sign-in email', who: ['Member'], ref: 'Layout › Member settings › Account',
      intro: 'The sign-in email is also the contact email. With Google sign-in connected, it has to be disconnected first.',
      lanes: [
        { label: 'The usual way', steps: [
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true }, 'Settings › Account', null, 'Taps <b>Email</b>', 'Email', M),
          st('set-email', { filled: true }, 'Change email', 'The new address, alex.kim@gmail.com, and their password.', 'Taps <b>Send link</b>', 'Send link', M),
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true, flash: 'pending', toast: T('Link sent.') }, 'Link sent', 'Until they open the link, they sign in with alex.kim@example.edu.', 'Opens the link in the new address’s inbox', null, { role: 'member', id: 'sent' }),
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true, changed: true }, 'Email changed', 'They sign in with alex.kim@gmail.com now. HQ emails the old address to say so.', null, null, M)] },
        { label: 'The link is too old, or already used', from: 'sent', act: 'Opens the link late', steps: [st('set-account', { google: 'none', tf: 'optional', emailCodes: true, flash: 'expired' }, 'That link has expired', 'Changing the email again sends a new link.', null, null, M)] },
        { label: 'Google sign-in connected', steps: [st('set-account', { google: 'connected', tf: 'required' }, 'Email can’t change', '“To change it, disconnect Google sign-in first.”', null, null, M)] }
      ] },
    { page: 'Messages and settings', id: 'bug', title: 'Reporting a bug', who: ['Every member'], ref: 'Layout › Report a bug',
      intro: 'Every page has it. Reports are public, so HQ says so and adds only the page, the device and a link to the visit’s recording.',
      lanes: [
        { label: 'The usual way', steps: [st('bug', {}, 'Report a bug', null, 'Types what happened', null, M), st('bug', { state: 'typed' }, 'Ready', null, 'Taps <b>Send report</b>', 'Send', M), st('bug', { sent: true }, 'Sent', null, null, null, M)] },
        { label: 'Five already today', steps: [st('bug', { state: 'limit' }, 'Limit reached', null, null, null, M)] }
      ] }
  ];

  /* ---------- Views by role ---------- */
  function rf(name, size, route, state, role, viewport) {
    return { name: name, size: size, w: { phone: 390, tablet: 768, desktop: 1280 }[size], viewport: !!viewport, placeholder: true, render: function (theme) { return SCR.render({ size: size, theme: theme, viewport: !!viewport, role: role }, route, state || {}); } };
  }
  // The member rows are seen by a member with no position (Grace Liu; Alex Kim, the usual viewer, is Secretary on the
  // executive board, so an officer), or by an alum (Ben Carter): the frame swaps the viewer while it draws.
  function as(id, fr) { var draw = fr.render; fr.render = function (theme) { var keep = D.me; D.me = id; try { return draw(theme); } finally { D.me = keep; } }; return fr; }
  // A state at all three widths (Design order), drawn as viewer `who` when given.
  function three(route, state, role, who) { return ['Phone', 'Tablet', 'Desktop'].map(function (n) { var f = rf(n, n.toLowerCase(), route, state, role); return who ? as(who, f) : f; }); }
  var VIEWS = [
    ['Navigation and home by role', 'Layout › The shell: the Officer and Admin groups show only with their permissions (on tablets, in the 320px More sheet from the left). The system admin has its own short navigation.', [
      ['Member with no position: home', [as('gl', rf('Phone', 'phone', 'home', {}, 'member')), as('gl', rf('Menu drawer', 'phone', 'overlay', { kind: 'more' }, 'member', true)), as('gl', rf('Tablet: More open from the rail', 'tablet', 'overlay', { kind: 'more' }, 'member', true)), as('gl', rf('Desktop', 'desktop', 'home', {}, 'member'))]],
      ['Officer (no admin role): adds the Officer group', [rf('Menu drawer', 'phone', 'overlay', { kind: 'more' }, 'officer-only', true), rf('Tablet: More open from the rail', 'tablet', 'overlay', { kind: 'more' }, 'officer-only', true), rf('Desktop', 'desktop', 'home', {}, 'officer-only')]],
      ['Admin holding no officer position (the advisor): adds the Admin group', [rf('Menu drawer, during setup', 'phone', 'overlay', { kind: 'more', inSetup: true }, 'admin-only', true), rf('Tablet: More open, during setup', 'tablet', 'overlay', { kind: 'more', inSetup: true }, 'admin-only', true), rf('Desktop, during setup', 'desktop', 'setup-home', {}, 'admin-only')]],
      ['Officer who is also an admin: both groups', [rf('Menu drawer', 'phone', 'overlay', { kind: 'more' }, 'officer', true), rf('Tablet: More open from the rail', 'tablet', 'overlay', { kind: 'more' }, 'officer', true), rf('Desktop', 'desktop', 'home', {}, 'officer')]],
      ['System admin: a separate login with its own navigation', [rf('Phone', 'phone', 'sam', { page: 'system' }, 'sysadmin'), rf('Tablet: the five-item rail', 'tablet', 'sam', { page: 'system' }, 'sysadmin'), rf('Desktop', 'desktop', 'sam', { page: 'system' }, 'sysadmin')]],
      ['Owes nothing this term (alumni, usually): an alum’s home', [as('bc', rf('Phone', 'phone', 'home', { owesNothing: true }, 'member')), as('bc', rf('Tablet', 'tablet', 'home', { owesNothing: true }, 'member')), as('bc', rf('Desktop', 'desktop', 'home', { owesNothing: true }, 'member'))]]
    ]],
    ['Profiles by account type, and by who is looking', 'Layout › Member profile. What shows follows the account type’s requirements and the viewer’s permissions; the layout is the same.', [
      ['Active, seen by a member with no position: no Progress box, private fields, notes or “…”', three('mprofile', { id: 'jl' }, 'member', 'gl')],
      ['Active, seen by an officer who manages members: private fields, timeline notes, the “…” menu', three('mprofile', { id: 'jl' }, 'officer')],
      ['Potential New Member, seen by an officer: the Progress box shows what a PNM owes', three('mprofile', { id: 'lp' }, 'officer')],
      ['Alumni, seen by an officer: owes nothing, so no Progress box', three('mprofile', { id: 'bc' }, 'officer')],
      ['Associate (an account type the chapter added), seen by an officer: owes only what its type owes', three('mprofile', { id: 'sr' }, 'officer')],
      ['Your own profile, as a member with no position: Edit profile, your private fields', three('mprofile', { own: true }, 'member', 'gl')]
    ]]
  ];

  var PAGES = [
    ['getting-in', 'Getting in', ['signin', 'join']],
    ['events', 'Events', ['signup', 'checkin', 'cal-share-event', 'cal-carpools', 'cal-guests', 'create', 'cal-cancel', 'close']],
    ['calendar', 'Calendar and Google', ['cal-views', 'cal-show', 'cal-connect', 'cal-gsettings', 'cal-share', 'cal-free', 'cal-fail']],
    ['requirements', 'Requirements, tasks and reports', ['progress', 'off-req-pct', 'off-leaderboards', 'task', 'off-req-new', 'off-req-edit', 'off-req-adjust', 'off-credit', 'off-task-new', 'off-task-form', 'off-task-manage', 'off-reports']],
    ['members', 'Members and membership', ['family', 'invite', 'off-roster-check', 'off-stages', 'off-graduate', 'off-remove', 'off-delete', 'off-reset', 'off-signin-email']],
    ['money', 'Money and the store', ['money', 'store', 'com-dues', 'com-fees', 'com-member-money', 'com-ledger', 'com-budgets', 'com-store']],
    ['messages', 'Messages, files and settings', ['com-announce', 'com-bell', 'email', 'com-email-sent', 'com-unsub', 'com-notif', 'com-minutes', 'com-files-upload', 'com-files-add', 'com-files-preview', 'com-files-manage', 'com-settings', 'settings', 'com-google', 'com-twostep', 'com-password', 'bug', 'com-errors']],
    ['admin', 'Chapter and system admin', ['setup', 'adm-general', 'adm-links', 'adm-term-new', 'adm-term-edit', 'adm-types', 'adm-fields', 'adm-checkin-money', 'adm-google', 'adm-groups', 'adm-position', 'adm-handover', 'perm', 'adm-where', 'adm-roles', 'adm-grants', 'adm-chapter-admins', 'adm-switches', 'adm-audit', 'adm-help-bug', 'adm-system', 'adm-sys-files', 'adm-sys-admins', 'adm-sys-alerts', 'adm-sys-twostep']]
  ];

  window.FLOWS = {
    // Other files (js/flows-*.js, loaded after this one and before catalog.js) add flows with FLOWS.add([...]).
    add: function (list) { list.forEach(function (f) { FLOWS.push(f); }); },
    st: st, M: M,
    // The flow pages, by topic, in reading order. A flow's own "page" field is only a fallback, for a flow not listed here.
    PAGES: PAGES,
    pages: function (g, r) {
      var byId = {}, used = {}, pages = [];
      FLOWS.forEach(function (f) { byId[f.id] = f; });
      function page(id, title, flows) {
        return { id: id, title: title, icon: 'route', groups: flows.map(function (f) { used[f.id] = true; return g(f.title, 'Flow · ' + (f.ref || ''), [r(f.title, [flowFrame(f)])]); }) };
      }
      PAGES.forEach(function (p, i) {
        pages.push(page('flow-' + p[0], 'Flows: ' + p[1], p[2].map(function (id) { return byId[id]; }).filter(Boolean)));
        if (i === 0) pages.push({ id: 'flow-roles', title: 'Views by role', icon: 'users', groups: VIEWS.map(function (v) { return g(v[0], v[1], v[2].map(function (row) { return r(row[0], row[1]); })); }) });
      });
      var rest = FLOWS.filter(function (f) { return !used[f.id]; });
      if (rest.length) pages.push(page('flow-other', 'Flows: Other', rest));
      return pages;
    },
    list: FLOWS, markForTest: mark
  };
  var NAMES = { forgot: 'forgot' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
