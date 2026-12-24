/* Settings (DESIGN.md › Layout › Settings, Kingsley 2026-12-07): one page whose You group is the member's own settings
   and whose Chapter group is the admins' (admin.js draws those). This file draws the list of groups and the You groups: Account (email, password, Google sign-in, two-step sign-in), Notifications,
   Google Calendar (the Google Calendar settings page, in this frame), Privacy, and the unsubscribe page. Placeholder data throughout. */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  var GROUPS = [['account', 'Account', 'shield'], ['notifications', 'Notifications', 'bell'], ['gcal', 'Google Calendar', 'calendar'], ['privacy', 'Privacy', 'eye']];
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var ME = function () { return D.member(D.me); };
  var NEW_EMAIL = 'alex.kim@gmail.com', GOOGLE = 'alex.kim@gmail.com', GSIGN = 'alex.kim@example.edu'; // GOOGLE: the connected Google Calendar; GSIGN: Google sign-in, always the sign-in email
  var ic = function (name) { return '<span class="set-ic">' + I(name, 16) + '</span>'; };
  var go = function (key) { return key === 'gcal' ? 'gcal' : 'set-' + key; };

  function summary(key, st) {
    if (key === 'account') return esc(ME().email) + (st.tf === 'off' ? '' : '<br>Two-step sign-in on');
    if (key === 'notifications') return st.push === 'on' ? 'Push is on for this device' : 'Push is off for this device';
    if (key === 'gcal') return st.gc === false ? 'Not connected' : 'Connected as ' + GOOGLE;
    return st.rec === false ? 'Recording your visits is off' : 'Recording your visits is on';
  }
  function profileLine() { return '<p class="set-prof">Your name, pronouns and photo are on your profile. <a href="#" data-go="profile-edit">Edit profile</a></p>'; }

  // One frame for every group. Phone: a page with the back button. Tablet and desktop: "Settings", the sub-navigation and the group
  // (tablets save in the sticky action bar; desktop under the form).
  // o: { back, bar (sticky action bar), deskFoot (desktop buttons under the form), overlay, toast, flash }
  function frame(ctx, key, title, body, o) {
    o = o || {};
    var fl = o.flash ? o.flash + '<div class="set-gap"></div>' : '';
    if (ctx.size !== 'phone') {
      var sub = SCR.setSub(ctx, go(key));
      return { nav: '', yours: true, body: '<h1 class="t-page set-h1">Settings</h1><div class="set-cols">' + sub + '<div class="set-main"><h2 class="t-section set-h2">' + esc(title) + '</h2>' + fl + body + (isD(ctx) ? o.deskFoot || '' : '') + '</div></div>', actionBar: isD(ctx) ? null : o.bar, overlay: o.overlay, toast: o.toast };
    }
    return { nav: 'more', yours: true, back: o.back || 'Settings', width: 'form', body: '<h1 class="t-page set-h1">' + esc(title) + '</h1>' + fl + body, actionBar: o.bar, overlay: o.overlay, toast: o.toast };
  }
  window.SETTINGS_FRAME = frame;

  // A confirmation (phone: a sheet with stacked buttons; tablet and desktop: a 480px dialog), optionally with the password field.
  function confirmIt(ctx, o) {
    var body = (o.text ? '<p>' + o.text + '</p>' : '') + (o.pw ? pwField(o.pw) : '');
    var danger = U.btn(o.loading ? o.loadingText : o.danger, { v: o.primary ? 'primary' : 'danger', size: ctx.size === 'phone' ? 'lg' : 'md', act: o.act, loading: o.loading, loadingText: o.loadingText });
    if (ctx.size !== 'phone') return SCR.dialog(ctx, { title: o.title, body: body, foot: U.btn('Cancel', { act: 'close-overlay', size: ctx.size === 'tablet' ? 'lg' : 'md', attrs: o.pw ? null : { 'data-autofocus': '' } }) + danger });
    return SCR.sheet(ctx, { title: o.title, body: body, foot: danger + U.btn('Cancel', { act: 'close-overlay', size: 'lg' }), stack: true });
  }
  function pwField(state) {
    var err = state === 'wrong' ? 'That’s not your password.' : state === 'many' ? 'Too many tries. Try again in a few minutes.' : null;
    return '<div style="margin-top:16px">' + U.field({ label: 'Password', inp: { value: state === 'typed' ? '••••••••••' : '', state: err ? 'error' : 'focus', live: false }, err: err }) + '</div>';
  }

  /* ---------- /settings (phone and tablet) ---------- */
  S.settingsHome = function (ctx, st) {
    st = st || {};
    if (ctx.size !== 'phone') return S.setAccount(ctx, st);
    var skel = function (i) { return '<span class="skel" style="width:' + [70, 55, 65, 50][i % 4] + '%;margin-top:4px"></span>'; };
    var rows = GROUPS.map(function (g, i) {
      return U.row({ lead: ic(g[2]), title: g[1], meta: st.loading ? skel(i) : (g[0] === 'account' ? summary(g[0], st) : esc(summary(g[0], st))), link: true, go: go(g[0]) });
    }).join('');
    // The Chapter group, for anyone who can open at least one chapter group (st.only: just those groups).
    var ch = (window.CH_GROUPS || []).filter(function (g) { return !st.only || st.only.indexOf(g[1]) >= 0; }), sums = window.CH_SUM || {};
    var chRows = ch.map(function (g, i) {
      var sm = g[0] === 'google' && st.gbroken ? '<span class="ad-bad">Sending account disconnected</span>' : g[0] === 'positions' && st.noTreasurer ? '<span class="set-warn">No Treasurer chosen</span>' : g[0] === 'calendars' && st.calCant ? '<span class="set-warn">Gamma Omicron can’t be read</span>' : esc(sums[g[0]] || '');
      return U.row({ lead: ic(g[2]), title: g[1], meta: st.loading ? skel(i) : sm, link: true, go: g[3] });
    }).join('');
    var showCh = SCR.canChapter(ctx) && !st.youOnly && chRows;
    return { nav: 'more', yours: true, width: 'form', body: '<h1 class="t-page set-h1">Settings</h1><div class="set-gh">You</div>' + U.box({ body: rows }) + profileLine() +
      (showCh ? '<div class="set-gh">Chapter</div>' + U.box({ body: chRows }) : ''), toast: st.toast };
  };

  /* ---------- Account ---------- */
  // st.google: none | connected | nopass | connecting ; st.tf: required | optional | low | off (Optional, not set up) | sysoff (the system admin's setting is Off) ; st.emailCodes ; st.bounce
  // st.flash: cancelled | taken | mismatch | failed | pending | expired ; st.overlay: gdisc | tfchange | tfsetup | tfcodes | tfoff ; st.pw: wrong | many | typed
  // st.changed: the member opened the confirm link, so the Email row shows the new address (with the toast "Email changed.")
  S.setAccount = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), me = ME(), bsz = d ? 'md' : 'lg';
    var g = st.google || 'none', tf = st.tf || 'required', email = st.changed ? NEW_EMAIL : me.email;
    var flashes = {
      cancelled: U.flash('attention', 'Google wasn’t connected. Connect it when you’re ready.'),
      taken: U.flash('danger', 'That Google account is connected to another HQ account. Choose a different one.'),
      failed: U.flash('danger', 'Couldn’t connect to Google. Try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz, act: 'set-gconnect' }) + '</div>' }),
      pending: U.flash('info', 'Confirm your new email address.', 'We sent a link to ' + NEW_EMAIL + '. Until you open it, you sign in with ' + esc(me.email) + '.', { extra: '<div class="set-links t-small"><a href="#" data-act="toast:Link sent.">Send it again</a><a href="#" data-act="set-cancelemail">Cancel the change</a></div>' }),
      expired: U.flash('danger', 'That link has expired. Change your email again to get a new one.'),
      mismatch: U.flash('danger', 'That Google account uses sam.kim@gmail.com.', 'Choose the Google account for ' + esc(me.email) + ', or change your email to sam.kim@gmail.com first.')
    };
    if (st.loading) {
      var sk = function (t, n) { return U.box({ title: t, body: U.skelRows(n) }); };
      return frame(ctx, 'account', 'Account', '<div class="stack">' + sk('Email and password', 2) + sk('Sign in with Google', 1) + sk('Two-step sign-in', 2) + '</div>', { toast: st.toast });
    }
    if (st.failed) return frame(ctx, 'account', 'Account', U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz }) + '</div>' }));

    // 1. Email and password
    // With Google sign-in connected, the email can't change (the Google account has to match it), so the row isn't a link.
    var emailRow = g === 'connected' || g === 'nopass'
      ? '<div class="row">' + ic('mail') + '<div class="row-main"><div class="row-title">Email</div><div class="row-meta">' + esc(email) + '</div><div class="row-meta">To change it, disconnect Google sign-in first.</div></div>' + (st.bounce ? '<div style="flex:none;align-self:center">' + U.lbl('danger', 'Email bounces') + '</div>' : '') + '</div>'
      : U.row({ lead: ic('mail'), title: 'Email', meta: st.flash === 'pending' ? 'Changing to ' + NEW_EMAIL + ', waiting for you to confirm' : esc(email), link: true, go: 'set-email', right: st.bounce ? U.lbl('danger', 'Email bounces') : '' });
    var pwRow = U.row({ lead: ic('rectangle-ellipsis'), title: 'Password', meta: 'Changed Feb 3', link: true, go: 'set-password' });
    // Signing in only with Google, there's no password yet: no Password row (the Google row's "Set a password" link sets one).
    var box1 = U.box({ title: 'Email and password', body: emailRow + (g === 'nopass' ? '' : pwRow) });

    // 2. Sign in with Google
    var gRow, gIc = '<span class="set-ic set-g">' + window.GOOGLE_G + '</span>';
    if (g === 'none-nopass') gRow = '<div class="row"><span class="set-ic set-ic-blank" aria-hidden="true"></span><div class="row-main"><div class="row-title">Not connected</div><div class="row-meta">Set a password first. Then you can connect Google. <a href="#" data-go="set-password:set">Set a password</a></div></div></div>';
    else if (g === 'none' || g === 'connecting') {
      var gBtn = '<button type="button" class="btn ' + (d ? 'md' : 'lg full') + '" data-act="set-gconnect"' + (g === 'connecting' ? ' disabled aria-busy="true"' : '') + '>' + (g === 'connecting' ? I('loader-circle', 16, 'spin') : window.GOOGLE_G) + '<span class="lt">' + (g === 'connecting' ? 'Connecting…' : 'Continue with Google') + '</span></button>';
      // Not connected: the button carries Google's G, so the row keeps the icon's space empty (no second G) and its text lines up with the other rows.
      gRow = '<div class="row"><span class="set-ic set-ic-blank" aria-hidden="true"></span><div class="row-main"><div class="row-title">Not connected</div><div class="row-meta">Connect your Google account to sign in with it instead of your password.</div><div style="margin-top:8px">' + gBtn + '</div></div></div>';
    } else {
      gRow = '<div class="row">' + gIc + '<div class="row-main"><div class="row-title">' + GSIGN + '</div><div class="row-meta">Connected Mon, Mar 15' + (g === 'nopass' ? '. Set a password before you disconnect it, so you can still sign in. <a href="#" data-go="set-password:set">Set a password</a>' : '') + '</div></div>' +
        (g === 'nopass' ? '' : '<div style="flex:none;align-self:center">' + U.btn('Disconnect…', { v: 'danger-outline', size: bsz, act: 'set-gdisc' }) + '</div>') + '</div>';
    }
    var box2 = st.noGoogle ? '' : U.box({ title: 'Sign in with Google', body: gRow });

    // 3. Two-step sign-in
    var on = tf !== 'off' && tf !== 'sysoff';
    var rows = on
      ? U.row({ lead: ic('smartphone'), title: 'Authenticator app', meta: 'Set up Mar 2', right: U.btn('Change', { size: bsz, act: 'set-tfchange' }) }) +
        (st.emailCodes ? U.row({ lead: ic('mail'), title: 'Codes by email', meta: 'Sent to a•••••••@' + (st.changed ? 'gmail.com' : 'example.edu') + ' when you ask for one at sign-in' }) : '') +
        U.row({ lead: ic('key-round'), title: 'Backup codes', meta: tf === 'low' ? '<span class="set-low">2 of 10 left</span>' : '8 of 10 left', right: U.btn('Make new codes…', { size: bsz, act: 'set-tfcodes' }) })
      : '<div class="row"><div class="row-main"><div class="row-meta">Add a second step when you sign in, so a stolen password isn’t enough.</div><div style="margin-top:8px">' + U.btn('Set up two-step sign-in', { size: bsz, act: 'set-tfsetup' }) + '</div></div></div>';
    var box3 = tf === 'sysoff' ? '' : U.box({ head: '<h2 class="t-section">Two-step sign-in</h2>', aside: on ? U.lbl('success', 'On') : U.lbl('', 'Off'), body: rows });
    var after3 = tf === 'required' || tf === 'low' ? '<p class="set-note">Your chapter requires two-step sign-in, so it can’t be turned off.</p>'
      : tf === 'optional' ? '<div style="margin-top:16px">' + U.btn('Turn off two-step sign-in…', { v: 'danger-outline', size: bsz, act: 'set-tfoff' }) + '</div>' : '';

    var overlay = '';
    // Connecting asks for the password first, as Change authenticator app does.
    if (st.overlay === 'gconn') overlay = confirmIt(ctx, { title: 'Connect Google sign-in', text: 'Enter your password, then choose your Google account.', pw: st.pw || 'empty', danger: 'Continue', primary: true, act: 'set-gdoconnect', loading: st.busy, loadingText: 'Connecting…' });
    if (st.overlay === 'gdisc') overlay = confirmIt(ctx, { title: 'Disconnect Google sign-in?', text: 'You’ll sign in with your email and password. Google Calendar stays connected.', danger: 'Disconnect', act: 'set-gdodisc', loading: st.busy, loadingText: 'Disconnecting…' });
    if (st.overlay === 'tfcodes') overlay = confirmIt(ctx, { title: 'Make new backup codes?', text: 'Your ' + (tf === 'low' ? 2 : 8) + ' unused codes stop working.', pw: st.pw || 'empty', danger: 'Make new codes', act: 'set-tfdocodes', loading: st.busy, loadingText: 'Making codes…' });
    if (st.overlay === 'tfoff') overlay = confirmIt(ctx, { title: 'Turn off two-step sign-in?', text: 'You’ll sign in with only your password or Google. Your authenticator app and backup codes stop working.', pw: st.pw || 'empty', danger: 'Turn off', act: 'set-tfdooff', loading: st.busy, loadingText: 'Turning off…' });
    // Set up opens the same steps as Change, password first, titled "Set up two-step sign-in" (DESIGN.md › Member settings › Account).
    if (st.overlay === 'tfsetup') overlay = confirmIt(ctx, { title: 'Set up two-step sign-in', pw: st.pw || 'empty', danger: 'Continue', primary: true, act: 'set-tfdosetup', loading: st.busy, loadingText: 'Checking…' });
    if (st.overlay === 'tfchange') overlay = confirmIt(ctx, { title: 'Change authenticator app', text: 'Your current app keeps working until you’ve set up the new one.', pw: st.pw || 'empty', danger: 'Continue', primary: true, act: 'set-tfdochange', loading: st.busy, loadingText: 'Checking…' });

    var body = '<div class="stack">' + box1 + box2 + (box3 ? '<div>' + box3 + after3 + '</div>' : '') + '</div>';
    return frame(ctx, 'account', 'Account', body, { flash: flashes[st.flash], overlay: overlay, toast: st.toast || (st.changed ? U.toast('Email changed.') : undefined) });
  };

  /* ---------- Change password (and Set a password) ---------- */
  // st.mode: change | set ; st.errors: {cur, neu, conf} ; st.many ; st.filled ; st.saving
  S.setPassword = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), set = st.mode === 'set', e = st.errors || {};
    var keys = Object.keys(e), n = keys.length;
    var labels = { cur: 'Current password', neu: 'New password', conf: 'Confirm new password' };
    var top = st.many ? U.flash('danger', 'Too many tries. Try again in a few minutes.')
      : n >= 2 ? U.flash('danger', 'Fix ' + n + ' problems before saving.', null, { extra: '<ul class="t-small">' + keys.map(function (k) { return '<li><a href="#">' + labels[k] + ': ' + esc(e[k].charAt(0).toLowerCase() + e[k].slice(1)) + '</a></li>'; }).join('') + '</ul>' }) : '';
    var val = function (k, dots) { return e[k] ? '' : st.filled || n ? dots : ''; };
    var form = '<p class="set-lead">' + (set ? 'Then you can sign in with your email and this password, as well as with Google.' : 'Changing it signs you out of HQ on your other devices.') + '</p>' + (top ? top + '<div class="set-gap"></div>' : '') +
      (set ? '' : U.field({ label: 'Current password', right: '<a href="#" data-act="rsm:forgot:state=ask">Forgot password?</a>', inp: { value: val('cur', '••••••••••'), state: e.cur ? 'error' : '' }, err: e.cur })) +
      U.field({ label: 'New password', hint: 'At least 8 characters.', inp: { value: val('neu', '••••••••••••'), state: e.neu ? 'error' : '' }, err: e.neu }) +
      U.field({ label: 'Confirm new password', inp: { value: val('conf', '••••••••••••'), state: e.conf ? 'error' : '' }, err: e.conf });
    var label = set ? 'Set password' : 'Change password', busy = set ? 'Setting…' : 'Changing…';
    var green = function (size, cls) { return U.btn(label, { v: 'primary', size: size, cls: cls, act: 'set-pwsave', loading: st.saving, loadingText: busy }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'set-account' }); };
    return frame(ctx, 'account', set ? 'Set a password' : 'Change password', '<div class="form">' + form + '</div>', {
      back: 'Account', bar: green('bar', 'grow') + cancel('bar'), deskFoot: '<div class="btn-row" style="margin-top:24px">' + green('md') + cancel('md') + '</div>', toast: st.toast });
  };

  /* ---------- Change email ---------- */
  // st.err: format | same | taken | password ; st.saving
  S.setEmail = function (ctx, st) {
    st = st || {};
    var msgs = { format: ['email', 'Enter an email address, like name@example.com.', 'alex.kim@gmail'], same: ['email', 'That’s already your email.', ME().email], taken: ['email', 'Another HQ account uses that address.', 'hana.park@example.edu'], password: ['pw', 'That’s not your password.', NEW_EMAIL] };
    var m = msgs[st.err];
    var form = '<p class="set-lead">You sign in with this address. It changes once you open the link we send to the new one.</p>' +
      U.field({ label: 'New email', inp: { value: m ? m[2] : st.filled ? NEW_EMAIL : '', state: m && m[0] === 'email' ? 'error' : '' }, err: m && m[0] === 'email' ? m[1] : null }) +
      U.field({ label: 'Password', inp: { value: st.filled && !(m && m[0] === 'pw') ? '••••••••••' : '', state: m && m[0] === 'pw' ? 'error' : '' }, err: m && m[0] === 'pw' ? m[1] : null });
    var green = function (size, cls) { return U.btn('Send link', { v: 'primary', size: size, cls: cls, act: 'set-emailsave', loading: st.saving, loadingText: 'Sending…' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'set-account' }); };
    return frame(ctx, 'account', 'Change email', '<div class="form">' + form + '</div>', { back: 'Account', bar: green('bar', 'grow') + cancel('bar'), deskFoot: '<div class="btn-row" style="margin-top:24px">' + green('md') + cancel('md') + '</div>', toast: st.toast });
  };

  /* ---------- Change authenticator app (setup steps from Your settings) ---------- */
  S.setTfSetup = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    // Step 1 (DESIGN.md › Two-step sign-in setup): below 1024px lead with "Add to authenticator app" and the key, the QR code behind a disclosure.
    var s1 = {}; for (var k in st) s1[k] = st[k]; s1.route = s1.route || 'set-tfsetup';
    var inner = SCR.S.tfStep1(ctx, s1) +
      '<div class="set-div"></div><p style="margin-bottom:16px"><b>2.</b> Enter the 6-digit code the app shows.</p>' +
      U.field({ label: 'Code', inp: { value: st.wrong ? '482 913' : '', mono: true, state: st.wrong ? 'error' : '' }, err: st.wrong ? 'That code didn’t work. Try the newest code in the app.' : null });
    var green = function (size, cls) { return U.btn('Verify', { v: 'primary', size: size, cls: cls, act: 'set-tfverify' }); };
    var cancel = function (size) { return U.btn('Cancel', { v: 'invisible', size: size, go: 'set-account' }); };
    return frame(ctx, 'account', st.fresh ? 'Set up two-step sign-in' : 'Change authenticator app', U.box({ cls: 'set-pad', body: inner }), { back: 'Account', bar: green('bar', 'grow') + cancel('bar'), deskFoot: '<div class="btn-row" style="margin-top:24px">' + green('md') + cancel('md') + '</div>' });
  };

  /* ---------- New backup codes ---------- */
  S.setCodes = function (ctx, st) {
    st = st || {};
    var codes = '<div class="box"><div class="codes t-mono">' + D.backupCodes.map(function (c) { return '<span>' + c + '</span>'; }).join('') + '</div></div>';
    var inner = '<p style="margin-bottom:16px">If you lose your phone, each code signs you in once. Keep them somewhere safe, like a password manager.</p>' + codes +
      '<div style="display:flex;gap:8px;margin-top:8px">' + U.btn('Copy', { icon: 'copy', attrs: ctx.size === 'phone' ? { style: 'flex:1' } : null, act: 'toast:Copied.' }) + U.btn('Download', { icon: 'download', attrs: ctx.size === 'phone' ? { style: 'flex:1' } : null, act: 'toast:Saved apo-hq-backup-codes.txt.' }) + '</div>' +
      '<div style="margin-top:8px">' + U.check(!!st.ticked, 'I’ve saved my backup codes', null, 'set-tick') + '</div>';
    var done = function (size, cls) { return U.btn('Done', { v: 'primary', size: size, cls: cls, disabled: !st.ticked, act: 'set-codesdone' }); };
    return frame(ctx, 'account', 'Save your new backup codes', U.box({ cls: 'set-pad', body: inner }), { back: 'Account', bar: done('bar', 'grow'), deskFoot: '<div class="btn-row" style="margin-top:24px">' + done('md') + '</div>' });
  };

  /* ---------- Notifications ---------- */
  // [group, [[kind, second line, [push, email]]]] : 1 on, 0 off. Every kind always shows in HQ, so there's no In app column.
  var KINDS = [
    ['Events', [['An event you signed up for is moved or changed', '', [1, 1]], ['An event you signed up for is cancelled', '', [1, 1]], ['An event you signed up for is deleted', '', [1, 1]], ['Your sign-up is confirmed, or a spot opens for you', '', [1, 0]], ['An event you signed up for is coming up', '', [1, 1]], // its reminder (Kingsley, 2026-12-17)
      // This week's events (decided 2026-12-06): the Sunday email, email only (null: no Push checkbox, a muted dash), on to start.
      ['This week’s events', 'Every Sunday at 6:00 PM, your events in the coming week and others you can sign up for.', [null, 1]]]],
    ['Progress', [['Attendance or credit changes', 'Approved, rejected, added or removed', [0, 0]], ['You’re falling behind on a requirement', '', [1, 1]]]],
    ['Tasks and forms', [['A task is added for you', '', [1, 0]], ['A task is coming due or is overdue', '', [1, 1]], ['A form you sent is approved or sent back', 'Or reopened after it was approved', [1, 0]]]],
    ['Money', [['Dues are coming due, or a late fee is added', '', [1, 1]], ['A store order is marked paid', '', [0, 1]]]],
    // Only while Messages is switched on (msgsOn). Messages have their own count in the menu and no row on the notifications page.
    ['Messages', [['Someone messages you', 'The email comes at most once a day, in the morning, if you haven’t opened it by then.', [1, 0]]], 'msgsOn'],
    ['Chapter news', [['An announcement is posted', 'Urgent banners always come as push.', [0, 0]], ['A blog post is published', '', [0, 0]], ['Your blog post is published or sent back', '', [1, 1]], ['Meeting minutes are posted or updated', '', [0, 0]], ['A file is added to shared files', '', [0, 0]], ['A file you shared stopped opening', '', [1, 1]]]],
    ['For officers', [['A member reports a message', '', [1, 1], 'msgsOn'], ['An event is waiting for you to close it', '', [1, 0]], ['A form is waiting for your approval', '', [1, 0]],
      // Only while closing needs a second approval (Kingsley, 2026-12-17; st.closeApproval): a fourth item names the state that shows the row.
      ['A closed event is waiting for your approval', '', [1, 0], 'closeApproval'],
      // For people with Manage calendars, only while subscribed calendars are switched on (st.subCals).
      ['A new term needs you', 'To review before it starts, started without a review, or missing after the last one', [1, 1]],
      ['A chapter calendar goes missing in Google', '', [1, 0]], ['A subscribed calendar can’t be read', '', [1, 0], 'subCals']]]
  ];
  var CH = ['Push', 'Email'];
  window.SETTINGS_KINDS = KINDS;
  function cbCell(kind, v, ci, key, over) {
    if (v === null) return '<td class="c"><span class="xc-dash" aria-label="' + esc(CH[ci] + ': not sent this way') + '">–</span></td>';
    var val = over && over[key] != null ? over[key] : v;
    return '<td class="c"><label class="ncb" data-act="set-ntoggle:' + key + '"><span class="cb' + (val ? ' on' : '') + '" role="checkbox" aria-checked="' + (val ? 'true' : 'false') + '" aria-label="' + esc(CH[ci] + ': ' + kind) + '">' + (val ? I('check', 16) : '') + '</span></label></td>';
  }
  // st.push: off | blocked | ios | on ; st.loading ; st.failed ; st.member (no officer kinds) ; st.over (changed values, from the demo)
  S.setNotifications = function (ctx, st) {
    st = st || {}; if (ctx.msgs) st.msgsOn = true;
    var d = isD(ctx), push = st.push || 'off';
    var fl = { off: U.flash('info', 'Push goes to devices where you turn it on.', null, { extra: '<div style="margin-top:8px">' + U.btn('Turn on push for this device', { size: d ? 'md' : 'lg', act: 'set-pushon' }) + '</div>' }),
      blocked: U.flash('attention', 'This browser blocks notifications from HQ.', 'Allow them in the browser’s site settings to get push here.'),
      // This device was set up with a key HQ no longer uses (DESIGN.md › Stopped work › Push notifications)
      old: U.flash('attention', 'Push stopped on this device.', 'HQ’s setup for push changed. Turn it on again to keep getting it here.', { extra: '<div style="margin-top:8px">' + U.btn('Turn on push for this device', { size: d ? 'md' : 'lg', act: 'set-pushon' }) + '</div>' }),
      none: U.flash('info', 'This browser can’t get push.', 'Your choices still count on your other devices.'),
      ios: U.flash('info', 'To get push on an iPhone or iPad, add HQ to your Home Screen and open it from there.', '<a href="#" data-go="help">How to add HQ</a>') }[push] || '';
    var head = '<thead><tr><th><span class="sr-only">Notification</span></th>' + CH.map(function (c) { return '<th class="c">' + c + '</th>'; }).join('') + '</tr></thead>';
    var rows;
    if (st.loading) {
      rows = ''; for (var i = 0; i < 5; i++) rows += '<tr><td><span class="skel" style="width:' + [70, 55, 80, 60, 50][i] + '%"></span></td><td class="c"><span class="skel blk sk16"></span></td><td class="c"><span class="skel blk sk16"></span></td></tr>';
    } else {
      rows = KINDS.filter(function (g) { return !(st.member && g[0] === 'For officers') && !(g[2] && !st[g[2]]); }).map(function (g) {
        var gi = KINDS.indexOf(g);
        return '<tr class="grp"><td colspan="3">' + g[0] + '</td></tr>' + g[1].map(function (k, ki) {
          if (k[3] && !st[k[3]] || st.member && k[0] === 'A file you shared stopped opening') return ''; // only people who add shared files can get that one
          return '<tr><td class="kind"><div>' + esc(k[0]) + '</div>' + (k[1] ? '<div class="row-meta">' + esc(k[1]) + '</div>' : '') + '</td>' + k[2].map(function (v, ci) { return cbCell(k[0], v, ci, gi + '.' + ki + '.' + ci, st.over); }).join('') + '</tr>';
        }).join('');
      }).join('');
    }
    var table = st.failed ? U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: d ? 'md' : 'lg' }) + '</div>' })
      : '<p class="set-note" style="margin:0 0 8px">Everything shows in HQ. Choose where else it reaches you.</p><div class="box"><div class="tbl-wrap"><table class="tbl ntbl' + (st.offline ? ' off' : '') + '">' + head + '<tbody>' + rows + '</tbody></table></div></div>' +
        (push === 'on' && !st.loading ? '<p class="set-note">Push is on for this device. <a href="#" data-act="set-pushoff">Turn it off</a></p>' : '');
    var r = frame(ctx, 'notifications', 'Notifications', table, { flash: st.failed || st.loading ? '' : fl, toast: st.toast });
    if (st.offline) r.gflash = U.flash('attention', 'You’re offline. Changes won’t save until you reconnect.', null, { cls: 'global-flash' });
    return r;
  };

  /* ---------- Privacy ---------- */
  S.setPrivacy = function (ctx, st) {
    st = st || {};
    var on = st.rec !== false;
    var text = on ? 'HQ records how members use it, so bugs and confusing screens get fixed. Names, numbers and everything you type show as blank blocks, and HQ never tells the recording service who you are. Recordings are kept for up to 30 days.'
      : 'Your visits aren’t recorded. When something breaks, HQ still sends an error report, without your name or anything you typed.';
    var body = st.loading ? U.box({ title: 'Recordings', body: U.skelRows(1) })
      : U.box({ title: 'Recordings', body: '<div class="row" style="display:block">' + U.switchRow('Record my visits', on, 'set-rec') + '<p class="row-meta" style="margin-top:4px">' + text + ' <a href="#" data-go="privacy">Privacy notice</a></p></div>' });
    if (ctx.msgs && window.MSGS) body += '<div style="margin-top:16px">' + MSGS.privacyBox(ctx, st) + '</div>'; // while Messages is on
    return frame(ctx, 'privacy', 'Privacy', body, { toast: st.toast });
  };

  /* ---------- The unsubscribe page (from an email) ---------- */
  // st.state: off | undone | bad
  S.unsubscribe = function (ctx, st) {
    st = st || {};
    var s = st.state || 'off';
    var head = { off: 'Emails turned off', undone: 'Emails turned back on', bad: 'This link doesn’t work anymore' }[s];
    var text = { off: 'You won’t get emails about meeting minutes anymore. You’ll still see them in HQ.', undone: 'You’ll get emails about meeting minutes again.', bad: 'Turn emails on or off in your notification settings.' }[s];
    // From the Sunday email's "Turn off these emails" (st.kind 'week').
    if (st.kind === 'week' && s !== 'bad') text = s === 'off' ? 'You won’t get the Sunday email of this week’s events anymore. Every event is still on Events in HQ.' : 'You’ll get the Sunday email of this week’s events again.';
    var body = '<div class="auth">' + U.mark(48) + '<h1>' + head + '</h1><p class="set-unsub">' + text + '</p>' +
      (s === 'off' ? '<div style="width:100%;margin-top:16px">' + U.btn('Undo', { full: true, size: 'lg', act: 'set-unsubundo' }) + '</div>' : '') +
      '<div class="auth-foot" style="margin-top:16px"><a href="#" data-go="set-notifications">Notification settings</a></div></div>';
    return { bare: true, body: body };
  };

  var NAMES = { settings: 'settingsHome', 'set-account': 'setAccount', 'set-password': 'setPassword', 'set-email': 'setEmail', 'set-tfsetup': 'setTfSetup', 'set-codes': 'setCodes', 'set-notifications': 'setNotifications', 'set-privacy': 'setPrivacy', unsubscribe: 'unsubscribe' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
})();
