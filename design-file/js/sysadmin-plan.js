/* The system admin's area as one plan: what a system admin comes to do, the page that does each job, and every page
   at desktop and phone width with realistic amounts (all 48 feature switches, four system admins, ten services, a
   long log), plus a new copy of the app. Drawn from sysadmin.js; the two proposed links and Error check are drawn
   here until they're chosen. Every name, number and date is placeholder data. */
(function () {
  if (!window.CATALOG || !window.SCR || !window.SAM) return;
  var U = window.U, I = window.I, esc = U.esc, SCR = window.SCR;
  var SIZES = window.CATALOG.WIDTHS.filter(function (w) { return w[0] !== 'tablet'; }); // a computer and a phone

  // The approved shorter words, where the area's drawings still have the longer ones.
  var WORDS = [
    ['Admins run the chapter: they can change every member’s permissions, with or without a position, until the role is removed. People who look after the app itself are on <a href="#" data-go="sam:sysadmins">System admins</a>.',
      'Admins can change every member’s permissions until the role is removed. The app itself is managed by <a href="#" data-go="sam:sysadmins">System admins</a>.'],
    ['System admins look after the app itself: its limits, features and settings. They sign in separately and aren’t members of the chapter. People who run the chapter are on <a href="#" data-go="sam:admins">Admins</a>. Keep at least two, so one can let the other back in.',
      'System admins manage the app itself and sign in separately from members. Keep at least two, so one can let the other back in.'],
    ['>the app: Version<', '>The app: Version<'],
    ['All 49 are off in a new copy', 'All 48 are off in a new copy'] // as many as the app has
  ];
  function words(h) { WORDS.forEach(function (w) { h = h.split(w[0]).join(w[1]); }); return h; }

  // Proposed: Stored files one press from Cloudflare's Files stored, and Error check one press from PostHog's links.
  function cloudflare(h) {
    return h.replace('Backups aren’t counted</div>', 'Backups aren’t counted · <a href="#" data-go="sam:files">Stored files</a></div>');
  }
  function posthog(h) {
    return h.replace(/(aria-label="PostHog guide, opens in a new tab">Guide<\/a>)/, '$1<a href="#" data-go="sam:errcheck">Send a test error</a>');
  }

  // Error check, as DESIGN.md has it: under System, with "System" as the way back. Drawn on Stored files' frame, which has that way back.
  // st: done (a test error sent), causing (one waits for the server), failed, nojs (JavaScript off), page (the page that fails on purpose).
  function errorCheck(st) {
    return function (h, size) {
      var phone = size === 'phone', sz = phone ? 'lg' : 'md';
      var btns = ['Cause a browser error', 'Cause a page error', 'Cause a form action error', 'Cause a route handler error', 'Cause a background error']
        .map(function (b, i) { return '<div>' + U.btn(b, { size: sz, loading: st === 'causing' && i === 0, loadingText: 'Causing…', disabled: st === 'causing' && i > 0 }) + '</div>'; }).join('<div style="height:16px"></div>');
      var sub = st === 'page' ? '' : 'Each button sends a test error to PostHog. Errors arrive within a few minutes, only from the live site.';
      var top = phone ? '<div class="ph ph-line"><div style="flex:1;min-width:0"><h1 class="t-page">Error check</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div></div>'
        : '<div class="ph-wrap"><div class="ph row1"><a class="desk-back" href="#" data-act="back">' + I('chevron-left', 16) + '<span>System</span></a><h1 class="t-page">Error check</h1><span class="ph-gap"></span></div></div>' + (sub ? '<div class="ph-sub ph-line">' + sub + '</div>' : '<div class="ph-line"></div>');
      var gap16 = '<div style="height:16px"></div>', mid;
      if (st === 'page') mid = U.flash('danger', 'This page failed on purpose. In PostHog, look for “Error check: page”.') + gap16 + U.btn('Back to Error check', { size: sz });
      else mid = (st === 'done' ? U.flash('info', 'Error caused. In PostHog, look for “Error check: browser”.') + gap16 : '') +
        (st === 'failed' ? U.flash('danger', 'Couldn’t cause the error. Check your connection and that you’re still signed in, then try again.') + gap16 : '') +
        (st === 'nojs' ? '<div style="background:var(--canvas-subtle);border:1px solid var(--border-default);border-radius:6px;padding:8px 12px">This page needs JavaScript. Turn it on in your browser.</div>' + gap16 : '') + btns;
      var body = '<div class="content"><div class="form-w">' + top + mid + '</div></div>';
      var a = h.indexOf('<div class="content'), b = h.indexOf('</main>');
      return a < 0 || b < 0 ? h : h.slice(0, a) + body + h.slice(b);
    };
  }

  // The system admin's own signed-out pages that sysadmin.js doesn't draw: Set a new password, and the page a new email's link opens.
  // Drawn in the sign-in layout of "Your name", keeping its mark and footer.
  function authPage(inner) {
    return function (h) {
      var a = h.indexOf('<h1>'), b = h.indexOf('<div class="auth-foot muted-links">');
      return a < 0 || b < 0 ? h : h.slice(0, a) + inner + h.slice(b);
    };
  }
  function pw(label, hint) { return U.field({ label: label, hint: hint, inp: { live: true, type: 'password', aria: label, autocomplete: 'new-password' } }); }
  var RESET = authPage('<h1>Set a new password</h1><div class="panel">' + pw('New password', 'At least 8 characters.') + pw('Confirm new password') + U.btn('Set password', { v: 'primary', full: true, size: 'lg' }) + '</div>');
  var RESET_GONE = authPage('<h1>This link has expired</h1><div class="sub">Links to set a new password work for 1 hour, and only once.</div><div class="panel">' + U.btn('Send a new link', { v: 'primary', full: true, size: 'lg' }) + '</div>');
  var SIGNED_AGAIN = function (h) { return h.replace('<div class="panel">', U.flash('success', 'Your password is set. Sign in with it now.') + '<div class="panel">'); };
  var EMAIL_DONE = authPage('<h1>Email changed</h1><div class="sub">You now sign in with morgan.ellis@example.com.</div><div class="panel">' + U.btn('Continue to Your account', { v: 'primary', full: true, size: 'lg' }) + '</div>');
  var EMAIL_GONE = authPage('<h1>This link has expired</h1><div class="sub">Your email hasn’t changed. Links to a new email work once, for 24 hours. To try again, use Change email in Your account.</div><div class="panel"><a href="#">Back to sign in</a></div>');

  // A frame for each size; post changes the drawn page (a proposal, or a page drawn here).
  function frames(st, o) {
    o = o || {};
    return SIZES.filter(function (w) { return !o.only || o.only.indexOf(w[0]) >= 0; }).map(function (w) {
      return { name: w[2], size: w[0], w: w[1], viewport: !!o.viewport, placeholder: true, render: function (theme) {
        var c = { size: w[0], theme: theme, viewport: !!o.viewport, role: 'officer' };
        var h = words(SCR.render(c, 'sam', st));
        return o.post ? o.post(h, w[0]) : h;
      } };
    });
  }
  function row(name, st, o) { return { name: name, frames: frames(st, o) }; }
  function grp(title, ref, rows) { return { title: title, ref: ref, rows: rows }; }

  /* ---------- The plan, as a page to read ---------- */
  var JOBS = [
    ['Check the app is healthy', 'System', 'Opens first. Problems come first, worst first, each with who it affects and what to do. Then the limits, closest first, open errors and the latest changes.'],
    ['Find which service is the trouble', 'Services, then the service’s page', 'Every service’s status, usage and account in one table, so nobody signs in to ten dashboards to find out.'],
    ['Fix a problem', 'The problem’s own steps on System, then the service’s page', 'The steps are on System. A service’s page links to its dashboard, status page and guide, and says which account opens it. A full storage goes to Stored files; one broken feature goes to Feature switches.'],
    ['Turn features on or off', 'Feature switches', 'All 48 on one page, by area. Tick several and change them together; nothing changes for members until Save changes.'],
    ['Give or take away access', 'Admins, and System admins', 'Admins: the chapter’s admins and permission managers. System admins: the people who run the app. Who must use two-step sign-in is in Settings.'],
    ['Find out what went wrong, or what changed', 'Logs', 'Changes, errors, sign-ins, emails and jobs in one table, so a new version at 4:58 and the first error at 5:02 line up.'],
    ['Change a setting', 'Settings', 'Name and logo, Alerts, Uploads, Two-step sign-in, and Messages while it’s on. One subject a page, one Save.'],
    ['Fix their own login', 'Your account, or Forgot password', 'Signed in: their name, email, password, two-step sign-in and backup codes, from their name in the menu. Signed out: Forgot password, or another system admin resets them.'],
    ['Set up a new copy, or hand the app over', 'Get started on System, and Help', 'A new copy’s System page says what to do first. Help’s “Handing the app over” lists the steps; each service’s page records its account.'],
    ['Look up how to do one of these', 'Help', 'The jobs above in a sentence or two each, then the documents for when something breaks.'],
    ['Check that errors reach PostHog', 'Error check', 'Rare: after setting the app up, or when errors seem to be missing.']
  ];
  var PAGES = [
    ['System', 'gauge', 'Is anything wrong, and what do I do?', 'Bar'],
    ['Services', 'server', 'Which service is it, and how do I get into it? Each service has its own page under it.', 'Bar'],
    ['Feature switches', 'toggle-right', 'Who has each feature?', 'Bar'],
    ['Admins', 'shield', 'Who runs the chapter?', 'Drawer'],
    ['System admins', 'key-round', 'Who runs the app?', 'Drawer'],
    ['Logs', 'scroll-text', 'What happened, and when?', 'Bar'],
    ['Settings', 'settings', 'How the app is named, warns, takes uploads, signs people in and limits messages.', 'Bar'],
    ['Help', 'circle-help', 'How do I do each job?', 'Drawer'],
    ['Your account (your name)', 'user', 'Your own name and sign-in. Only you.', 'Avatar']
  ];
  var OFF_MENU = [
    ['Stored files', 'Free up space.', 'From Files stored on System, and (proposed) from Cloudflare’s page.'],
    ['Error check', 'Send a test error to PostHog.', 'Its address only today; proposed: from PostHog’s page.'],
    ['Sign in, Forgot password, Set a new password', 'Get in.', 'Signed out, from the system admin sign-in page.'],
    ['Set up your account', 'Start as a new system admin.', 'From the setup link another system admin sends.'],
    ['Your name, and Confirm a new email', 'Answer once; confirm a change.', 'Asked once after signing in; opened from the email.']
  ];
  function table(head, rows) {
    return '<section class="box"><div class="tbl-wrap"><table class="tbl"><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + r.map(function (c, i) { return '<td' + (i === 0 ? ' style="font-weight:600;white-space:nowrap"' : '') + '>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div></section>';
  }
  function planDoc() {
    return '<div class="doc"><h1 class="doc-h1">System admin: the plan</h1>' +
      '<p class="doc-lead">A system admin keeps the app running for the chapter. They come rarely, often because something is wrong, and may have taken over from someone who left. The pages start from what they come to do, in the order they come to do it. Every page here is drawn below at desktop and phone width, with as many features, people, services and log entries as a busy copy has, and as a new copy with no members.</p>' +
      '<h2 class="doc-h2">What a system admin comes to do</h2>' + table(['Job', 'Where', 'How'], JOBS) +
      '<h2 class="doc-h2">The pages, one job each</h2><p class="doc-lead">The menu, in this order. Help and your name sit at the foot. On a phone, the five most needed away from a computer are in the bar, and the drawer has them all.</p>' +
      table(['Page', 'Its one job', 'Phone'], PAGES.map(function (p) { return [I(p[1], 16) + ' ' + p[0], p[2], p[3]]; })) +
      '<p class="doc-lead" style="margin-top:24px !important">Pages with no menu item, because they’re reached from where the need comes up:</p>' +
      table(['Page', 'Its one job', 'Reached from'], OFF_MENU) +
      '<h2 class="doc-h2">Admins and System admins: two pages</h2><ul class="doc-lead" style="padding-left:20px">' +
      '<li><b>Different people.</b> Admins are members of the chapter, chosen from the members or invited. System admins sign in separately, by email and a setup link.</li>' +
      '<li><b>Different risk.</b> A system admin can lock everyone out of the app, so adding, resetting or removing one asks for a code first and emails every other system admin. On one page those rules would hold for some rows and not others.</li>' +
      '<li><b>One main button a page.</b> Each page’s green button is its own Add. One page would need two, or a menu to choose which.</li>' +
      '<li><b>Admins already holds two lists,</b> admins and permission managers. One page would hold three lists of different people.</li>' +
      '<li><b>What one page would fix,</b> two names that are easy to mix up, the line under each title already does: it says what each is.</li></ul>' +
      '<h2 class="doc-h2">Proposed: two links</h2><ul class="doc-lead" style="padding-left:20px">' +
      '<li><b>Stored files from Cloudflare’s page,</b> after “Backups aren’t counted” under Files stored. Someone there because storage is high is one press from freeing it.</li>' +
      '<li><b>Send a test error on PostHog’s page,</b> after Guide, opening Error check. Today it opens only from its address, so whoever takes over can’t find it, and checking PostHog is its only use.</li></ul></div>';
  }
  function planFrame() {
    return { name: 'The plan', w: 1280, kind: 'doc', render: function (theme) { return '<div class="app-ui t-' + theme + ' sz-desktop spec-root" style="padding:48px">' + planDoc() + '</div>'; } };
  }

  var page = { id: 'sam-plan', title: 'System admin: the plan', icon: 'gauge', groups: [
    grp('The plan', 'What a system admin comes to do, and the page for each job', [{ name: 'Jobs, pages and the menu', frames: [planFrame()] }]),
    grp('1. System', 'Is anything wrong, and what do I do?', [
      row('A problem, the limits closest first, open errors and recent changes', { page: 'system' }),
      row('A new copy of the app: Get started tells them what to do first', { page: 'system', fresh: true })]),
    grp('2. Services', 'Which service is it, and how do I get into it?', [
      row('All ten services: a table on a computer, boxes on a phone', { page: 'services' }),
      row('A service near its limit: Neon', { page: 'svc.neon' }),
      row('Proposed: Cloudflare links to Stored files under Files stored', { page: 'svc.cloudflare' }, { post: cloudflare }),
      row('Proposed: PostHog links to Error check, “Send a test error”', { page: 'svc.posthog' }, { post: posthog })]),
    grp('3. Feature switches', 'Who has each feature?', [
      row('All 48 features, by area', { page: 'switches' }),
      row('Two changes not saved yet', { page: 'switches', chg: { blog: 'all', messages: 'some' } }, { viewport: true }),
      row('A feature chosen: who has it and its history in the summary column', { page: 'switches', panel: 'blog' }, { only: ['desktop'] }),
      row('A feature’s own page on a phone', { page: 'sw.blog' }, { only: ['phone'] }),
      row('A new copy: every feature off', { page: 'switches', fresh: true })]),
    grp('4. Admins', 'Who runs the chapter?', [
      row('Three admins and two permission managers', { page: 'admins' }),
      row('A new copy: Invite the first admin', { page: 'admins', fresh: true })]),
    grp('5. System admins', 'Who runs the app?', [
      row('Four system admins, one not set up yet', { page: 'sysadmins' }),
      row('Confirm your identity before changing another system admin', { page: 'sysadmins', overlay: 'sudo', who: 'so', sudoNext: 'sreset' }, { viewport: true }),
      row('A new copy: you’re the only one', { page: 'sysadmins', fresh: true })]),
    grp('6. Logs', 'What happened, and when?', [
      row('All 5,082 entries, newest first', { page: 'log' }),
      row('Errors', { page: 'log', rs: { audit: { tab: 'errors' } } })]),
    grp('7. Settings', 'How the app is named, warns, takes uploads, signs people in and limits messages', [
      row('Settings: the list on a phone, Name and logo on a computer', { page: 'settings' }),
      row('Name and logo', { page: 'set.name' }, { only: ['phone'] }),
      row('Alerts: always on; the only choice is who gets them', { page: 'set.alerts' }),
      row('Uploads: the document size and the shared files folder; no photo setting', { page: 'set.uploads' }),
      row('Two-step sign-in', { page: 'set.tsrules' }),
      row('Messages (while it’s on)', { page: 'set.messages' })]),
    grp('Help', 'How do I do each job?', [row('Common jobs, then the documentation', { page: 'help' })]),
    grp('Your account', 'Your own name and sign-in, from your name in the menu', [
      row('Your name, email, password, two-step sign-in and backup codes', { page: 'set.account' }),
      row('Change email (after Confirm your identity)', { page: 'set.account', overlay: 'myemail', sudoOk: true }, { viewport: true }),
      row('Change password', { page: 'set.password' }),
      row('Set up two-step sign-in again: your password first', { page: 'set.tf' }),
      row('New backup codes: your password and a code first', { page: 'set.codes' }),
      row('Save your new backup codes', { page: 'set.codes', tfPw: true })]),
    grp('Stored files', 'Free up space (from System’s Files stored)', [row('Every stored file, largest first', { page: 'files' })]),
    grp('Error check', 'Send a test error to PostHog (proposed: from PostHog’s page)', [
      row('A test error sent', { page: 'files' }, { post: errorCheck('done') }),
      row('Causing… while one waits', { page: 'files' }, { post: errorCheck('causing') }),
      row('Couldn’t cause the error', { page: 'files' }, { post: errorCheck('failed') }),
      row('JavaScript off', { page: 'files' }, { post: errorCheck('nojs') }),
      row('The page that fails on purpose', { page: 'files' }, { post: errorCheck('page') })]),
    grp('Signed out', 'Signing in, and setting up from a link', [
      row('Sign in', { page: 'signin' }),
      row('Forgot password', { page: 'signin', forgot: 'ask' }),
      row('Forgot password: the link is on its way', { page: 'signin', forgot: 'sent' }),
      row('Set a new password, from the emailed link', { page: 'askname' }, { post: RESET }),
      row('Set a new password: the link has expired', { page: 'askname' }, { post: RESET_GONE }),
      row('Back at sign in, the password set', { page: 'signin' }, { post: SIGNED_AGAIN }),
      row('Set up your account from a setup link', { page: 'setup' }),
      row('Asked for their name once', { page: 'askname' }),
      row('A new email confirmed, from its link', { page: 'askname' }, { post: EMAIL_DONE }),
      row('A new email’s link has expired', { page: 'askname' }, { post: EMAIL_GONE })])
  ] };

  // Right after Start here, so it's the first thing seen.
  var P = window.CATALOG.PAGES, at = 0;
  for (var i = 0; i < P.length; i++) if (P[i].id === 'start') { at = i + 1; break; }
  P.splice(at, 0, page);
})();
