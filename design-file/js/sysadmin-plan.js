/* The system admin's area as one plan: what a system admin comes to do, the page that does each job, and every page
   at desktop and phone width with realistic amounts (all 48 feature switches, four system admins, ten services, a
   long log), plus a new copy of the app. Its one chapter screen is Admins, a backstop, and its Logs has only the app's
   own record. Drawn from sysadmin.js with frames' own state (backstop, logRows); the links from each service's
   page, Help's words and the signed-out pages it doesn't draw are drawn here. Every name, number and date is placeholder data. */
(function () {
  if (!window.CATALOG || !window.SCR || !window.SAM) return;
  var U = window.U, I = window.I, esc = U.esc, SCR = window.SCR;
  var SIZES = window.CATALOG.WIDTHS.filter(function (w) { return w[0] !== 'tablet'; }); // a computer and a phone

  // The approved shorter words, where the area's drawings still have the longer ones.
  var WORDS = [
    ['Admins run the chapter: they can change every member’s permissions, with or without a position, until the role is removed. People who look after the app itself are on <a href="#" data-go="sam:sysadmins">System admins</a>.',
      'Admins can change every member’s permissions until the role is removed. They’re normally chosen in the app, by anyone with Assign roles. Use this page for a new copy’s first admin, or when nobody in the chapter can give roles.'],
    ['System admins look after the app itself: its limits, features and settings. They sign in separately and aren’t members of the chapter. People who run the chapter are on <a href="#" data-go="sam:admins">Admins</a>. Keep at least two, so one can let the other back in.',
      'System admins manage the app itself and sign in separately from members. Keep at least two, so one can let the other back in.'],
    ['>the app: Version<', '>The app: Version<'],
    ['All 49 are off in a new copy', 'All 48 are off in a new copy'] // as many as the app has
  ];
  function words(h) { WORDS.forEach(function (w) { h = h.split(w[0]).join(w[1]); }); return h; }

  // Each service's page links to what that service holds or runs in this area, for reference.
  var HOLDS = {
    Vercel: [['New versions, in Logs', 'sam:log']],
    Neon: [['Database hours and data transfer, on System', 'sam:system']],
    'Upstash QStash': [['Jobs run today, on System', 'sam:system'], ['Backups and alerts, in Logs', 'sam:log']],
    'aposdsu.org': [['Its email addresses, on Google Workspace', 'sam:svc.workspace']],
    Cloudflare: [['Stored files', 'sam:files'], ['Files stored, on System', 'sam:system'], ['Backups, in Logs', 'sam:log'], ['Private messages', 'sam:sw.messages'], ['Messages, in Settings', 'sam:set.messages']],
    'Google Workspace': [['Emails sent today, on System', 'sam:system'], ['Alerts, sent from its email account', 'sam:set.alerts'], ['The shared files folder, in Uploads', 'sam:set.uploads']],
    'Google Cloud': [['Google sign-in', 'sam:sw.google-sign-in'], ['Adding events to Google Calendar', 'sam:sw.calendar-adding'], ['Shared files', 'sam:sw.shared-files'], ['Emails sent today, on System', 'sam:system']],
    'Google Search Console': [],
    GitHub: [['Backups, in Logs', 'sam:log']],
    PostHog: [['Errors, in Logs', 'sam:log']]
  };
  function holds(name) {
    return function (h) {
      var l = HOLDS[name];
      var r = '<div class="row" style="display:block"><div class="row-meta">In the system area</div>' + (l.length ? '<div class="sam-svcl t-small" style="margin-top:4px">' + l.map(function (x) { return '<a href="#" data-go="' + x[1] + '">' + x[0] + '</a>'; }).join('') + '</div>' : '<div style="margin-top:4px">Nothing here: it only proves the web address is the chapter’s.</div>') + '</div>';
      return h.replace('<div class="row"><div class="sam-svcl t-small" style="margin-top:0">', r + '<div class="row"><div class="sam-svcl t-small" style="margin-top:0">');
    };
  }

  // Help, for an area without chapter screens: admins are members, so they're helped in the app.
  var HELP = [
    ['For system admins: keeping the app running, letting the right people in, and handing it over.', 'For system admins: keeping the app running, its system admins, and handing it over.'],
    [/<div class="row"><div class="row-main"><h3 class="row-title">An admin can’t sign in<\/h3><p[^>]*>[\s\S]*?<\/p><\/div><\/div>/, '<div class="row"><div class="row-main"><h3 class="row-title">A member or admin can’t sign in</h3><p class="t-small" style="margin-top:4px">Admins are members, so they’re helped in the app, by someone in the chapter who can reset sign-ins. Nothing here changes a member’s sign-in.</p></div></div>'],
    [/has every change, with who made it and when, beside the errors, emails and jobs from the same time\./, 'has every change to the app itself, with who made it and when, beside the errors from the same time. Changes in the chapter are in the app’s Audit log.']
  ];
  function helpWords(h) { HELP.forEach(function (w) { h = h.replace(w[0], w[1]); }); return h; }

  // Logs: only the app's own record. Chapter changes, emails and jobs are the app's Audit log's.
  var LOG_TABS = [['all', 'All', 'entries', 'entry', 789], ['changes', 'Changes', 'changes', 'change', 318], ['errors', 'Errors', 'errors', 'error', 23], ['signins', 'Sign-ins', 'sign-ins', 'sign-in', 46], ['jobs', 'Backups and alerts', 'entries', 'entry', 402]];
  var LOG_ABOUT = {
    all: 'Everything about the app itself: its changes, errors, sign-ins, backups and alerts. What happens in the chapter is in the app’s Audit log.',
    changes: 'Changes to the app itself: feature switches, settings, service accounts, system admins and new versions. Kept for good.',
    errors: 'What went wrong in the app. The same error is one line, counted. Kept for 90 days after it was last seen.',
    signins: 'System admins’ sign-ins, and the tries that failed. Kept for 12 months.',
    jobs: 'Each backup, and each alert email about a limit. Kept for 90 days.'
  };
  var LOG_ROWS = [
    ['sys:Morgan Ellis', 'changed the largest document from 25 MB to 10 MB.', 'Uploads', 'Setting', 'Mar 15, 9:12 AM', 0, 0, 'sam:set.uploads'],
    ['app', '', 'Backup', '', 'Mar 15, 3:04 AM', 0, 0, '', { k: 'jobs', s: 'Done', p: ['Ran', '182 MB saved'], n: 1, id: 'jb_7731', facts: [['Took', '4 minutes']] }],
    ['sys:Morgan Ellis', '', '', '', 'Mar 15, 9:05 AM', 0, 0, '', { k: 'signins', s: 'Succeeded', p: ['Signed in', 'Chrome on a Mac'], id: 'si_0146' }],
    ['', '', 'Event page', '', 'Mar 15, 8:51 AM', 0, 0, '', { k: 'errors', s: 'Open', p: ['', 'The sign-up list didn’t load'], n: 12, first: 'Mar 14, 5:02 PM', id: 'er_0231', facts: [['App version', 'Mar 14, 4:58 PM'], ['Page', '/events/[id]']] }],
    ['dev', 'updated the app to a new version.', 'The app', 'App version', 'Mar 14, 4:58 PM', 0, 0, ''],
    ['sys:Sam Okafor', 'turned on {r} for Testers and Diego Flores.', 'Blog', 'Feature switch', 'Mar 14, 4:10 PM', 0, 0, 'sam:sw.blog'],
    ['sys:Sam Okafor', '', '', '', 'Mar 14, 4:07 PM', 0, 0, '', { k: 'signins', s: 'Succeeded', p: ['Signed in', 'Safari on an iPhone'], id: 'si_0145' }],
    ['sys:Sam Okafor', '', '', '', 'Mar 14, 4:06 PM', 0, 0, '', { k: 'signins', s: 'Failed', p: ['Wrong code', 'Safari on an iPhone'], id: 'si_0144' }],
    ['', '', 'Shared files', '', 'Mar 14, 9:18 PM', 0, 0, '', { k: 'errors', s: 'Open', p: ['', 'Google Drive took too long to answer'], n: 3, first: 'Mar 14, 9:11 PM', id: 'er_0230', facts: [['App version', 'Mar 14, 4:58 PM'], ['Page', '/files']] }],
    ['app', '', 'Backup', '', 'Mar 14, 3:04 AM', 0, 0, '', { k: 'jobs', s: 'Done', p: ['Ran', '181 MB saved'], n: 1, id: 'jb_7720', facts: [['Took', '4 minutes']] }],
    ['sys:Morgan Ellis', 'added Priya Raman to the alerts.', 'Alerts', 'Setting', 'Mar 13, 10:03 AM', 0, 0, 'sam:set.alerts'],
    ['sys:Morgan Ellis', 'added {r} as a system admin.', 'jamie.ross@example.org', 'System admin', 'Mar 13, 9:20 AM', 0, 0, 'sam:sysadmins', 0, ['Added', 'System admin', '', '']],
    ['app', '', 'Alert: database hours at 50%', '', 'Mar 13, 6:00 AM', 0, 0, '', { k: 'jobs', s: 'Sent', p: ['Emailed', 'To 4 system admins and Priya Raman'], n: 1, id: 'jb_7712' }],
    ['sys:Sam Okafor', 'changed the app’s name from Rho Rho App to APO App.', 'Name and logo', 'Setting', 'Mar 12, 2:05 PM', 0, 0, 'sam:set.name'],
    ['sys:Sam Okafor', 'changed the account for {r}.', 'Neon', 'Service', 'Mar 12, 10:40 AM', 0, 0, 'sam:svc.neon', 0, ['Changed', 'Account', 'morgan.ellis@example.com', 'services@app.aposdsu.org']],
    ['sys:Sam Okafor', 'changed two-step sign-in for admins from Optional to Off.', 'Two-step sign-in', 'Setting', 'Mar 11, 11:30 AM', 0, 0, 'sam:set.tsrules'],
    ['sys:Morgan Ellis', 'reset the password and two-step sign-in of {r}.', 'Rachel Tan', 'System admin', 'Mar 10, 3:47 PM', 0, 0, 'sam:sysadmins'],
    ['sys:Rachel Tan', '', '', '', 'Mar 10, 3:31 PM', 0, 0, '', { k: 'signins', s: 'Locked out', p: ['Wrong password', 'Edge on Windows'], id: 'si_0139', facts: [['Lasted', '10 minutes']] }],
    ['sys:Morgan Ellis', 'deleted {r} from stored files (4.2 MB).', 'beach-flyer-old.png', 'File', 'Mar 9, 1:22 PM', 0, true, 'sam:files'],
    ['', '', 'Member progress', '', 'Mar 9, 2:40 PM', 0, 0, '', { k: 'errors', s: 'Fixed', p: ['', 'The report ran out of time'], n: 7, first: 'Mar 8, 7:25 PM', id: 'er_0228', facts: [['Marked as fixed', 'Sam Okafor, Mar 10, 9:05 AM'], ['Page', '/reports/member-progress']] }],
    ['sys:Rachel Tan', 'changed their password.', 'Rachel Tan', 'System admin', 'Mar 8, 6:15 PM', 0, 0, 'sam:sysadmins'],
    ['dev', 'turned off {r}.', 'Private messages', 'Feature switch', 'Mar 7, 9:02 AM', 0, 0, 'sam:sw.messages']
  ];
  var LOG = { logRows: LOG_ROWS, logTabs: LOG_TABS, logAbout: LOG_ABOUT };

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
        var own = { backstop: true }; for (var k in st) own[k] = st[k]; for (var k2 in LOG) if (own[k2] == null) own[k2] = LOG[k2];
        var h = words(SCR.render(c, 'sam', own));
        return o.post ? o.post(h, w[0]) : h;
      } };
    });
  }
  function row(name, st, o) { return { name: name, frames: frames(st, o) }; }
  function grp(title, ref, rows) { return { title: title, ref: ref, rows: rows }; }

  /* ---------- The plan, as a page to read ---------- */
  var JOBS = [
    ['Check the app is healthy', 'System', 'Opens first. Problems come first, worst first, each with who it affects and what to do. Then the limits, closest first, open errors and the latest changes to the app.'],
    ['Find which service is the trouble', 'Services, then the service’s page', 'Every service’s status, usage and account in one table, so nobody signs in to ten dashboards to find out.'],
    ['Fix a problem', 'The problem’s own steps on System, then the service’s page', 'The steps are on System. A service’s page links to its dashboard, status page and guide, says which account opens it, and links to everything it holds or runs here, such as Stored files from Cloudflare’s page.'],
    ['Turn features on or off', 'Feature switches', 'All 48 on one page, by area. Tick several and change them together; nothing changes for members until Save changes.'],
    ['Let system admins in or out', 'System admins', 'Add, reset or remove a system admin, after a code from your own authenticator app.'],
    ['Make or remove an admin when the chapter can’t', 'Admins, also from Get started on System', 'A backstop: a new copy’s first admin, or when nobody in the chapter can give roles. Admins are normally chosen in the app, by anyone with Assign roles.'],
    ['Find out what went wrong, or what changed in the app', 'Logs', 'Changes to the app itself, errors, system admins’ sign-ins, backups and alerts, in one table, so a new version at 4:58 and the first error at 5:02 line up. What happens in the chapter is in the app’s Audit log.'],
    ['Change a setting', 'Settings', 'Name and logo, Alerts, Uploads, Two-step sign-in, and Messages while it’s on. One subject a page, one Save.'],
    ['Fix their own login', 'Your account, or Forgot password', 'Signed in: their name, email, password, two-step sign-in and backup codes, from their name in the menu. Signed out: Forgot password, or another system admin resets them.'],
    ['Set up a new copy, or hand the app over', 'Get started on System, and Help', 'A new copy’s System page says what to do first. Help’s “Handing the app over” lists the steps; each service’s page records its account.'],
    ['Look up how to do one of these', 'Help', 'The jobs above in a sentence or two each, then the documents for when something breaks.']
  ];
  var PAGES = [
    ['System', 'gauge', 'Is anything wrong, and what do I do?', 'Bar'],
    ['Services', 'server', 'Which service is it, and how do I get into it? Each service has its own page under it.', 'Bar'],
    ['Feature switches', 'toggle-right', 'Who has each feature?', 'Bar'],
    ['Admins', 'shield', 'Who are the chapter’s admins, when the chapter can’t choose them?', 'Drawer'],
    ['System admins', 'key-round', 'Who runs the app?', 'Drawer'],
    ['Logs', 'scroll-text', 'What happened to the app, and when?', 'Bar'],
    ['Settings', 'settings', 'How the app is named, warns, takes uploads, signs people in and limits messages.', 'Bar'],
    ['Help', 'circle-help', 'How do I do each job?', 'Drawer'],
    ['Your account (your name)', 'user', 'Your own name and sign-in. Only you.', 'Avatar']
  ];
  var OFF_MENU = [
    ['Stored files', 'Free up space.', 'Files stored on System, and Cloudflare’s page.'],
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
      '<p class="doc-lead">A system admin keeps the app itself running: its services, features, settings, logs, backups, alerts and system admins. Admin is a member role, chosen in the app by anyone with Assign roles. The system area’s one chapter screen is Admins, a backstop for a new copy’s first admin and for when nobody in the chapter can give roles; it does nothing else in the chapter. Every page is drawn below at desktop and phone width, with as many features, people, services and log entries as a busy copy has, and as a new copy with no members.</p>' +
      '<h2 class="doc-h2">What a system admin comes to do</h2>' + table(['Job', 'Where', 'How'], JOBS) +
      '<h2 class="doc-h2">The pages, one job each</h2><p class="doc-lead">The menu, in this order. Help and your name sit at the foot. On a phone, the five most needed away from a computer are in the bar, and the drawer has all seven.</p>' +
      table(['Page', 'Its one job', 'Phone'], PAGES.map(function (p) { return [I(p[1], 16) + ' ' + p[0], p[2], p[3]]; })) +
      '<p class="doc-lead" style="margin-top:24px !important">Pages with no menu item, because they’re reached from where the need comes up:</p>' +
      table(['Page', 'Its one job', 'Reached from'], OFF_MENU) +
      '<h2 class="doc-h2">Two logs</h2><ul class="doc-lead" style="padding-left:20px">' +
      '<li><b>Logs, here,</b> records only the app itself: feature switches, settings, service accounts, new versions, backups, alerts, errors, and system admins signing in or being added, reset or removed.</li>' +
      '<li><b>The Audit log, in the app,</b> records every change in the chapter, for people with “See the audit log”. Nothing of the chapter’s is in Logs.</li></ul></div>';
  }
  function planFrame() {
    return { name: 'The plan', w: 1280, kind: 'doc', render: function (theme) { return '<div class="app-ui t-' + theme + ' sz-desktop spec-root" style="padding:48px">' + planDoc() + '</div>'; } };
  }

  var page = { id: 'sam-plan', title: 'System admin: the plan', icon: 'gauge', groups: [
    grp('The plan', 'What a system admin comes to do, and the page for each job', [{ name: 'Jobs, pages and the menu', frames: [planFrame()] }]),
    grp('1. System', 'Is anything wrong, and what do I do?', [
      row('A problem, the limits closest first, open errors and the latest changes to the app', { page: 'system' }),
      row('A new copy of the app: Get started tells them what to do first', { page: 'system', fresh: true }),
      row('A new copy, features on: Get started’s third step opens Admins', { page: 'system', fresh: true, featuresOn: true })]),
    grp('2. Services', 'Which service is it, and how do I get into it? Each links to what it holds or runs here', [
      row('All ten services: a table on a computer, boxes on a phone', { page: 'services' }),
      row('Vercel: new versions in Logs', { page: 'svc.vercel' }, { post: holds('Vercel') }),
      row('Neon, near its limit: the database’s numbers on System', { page: 'svc.neon' }, { post: holds('Neon') }),
      row('Upstash QStash: jobs on System, backups and alerts in Logs', { page: 'svc.qstash' }, { post: holds('Upstash QStash') }),
      row('aposdsu.org: its email addresses on Google Workspace', { page: 'svc.domain' }, { post: holds('aposdsu.org') }),
      row('Cloudflare: Stored files, backups and messages', { page: 'svc.cloudflare' }, { post: holds('Cloudflare') }),
      row('Google Workspace: emails, Alerts and the shared files folder', { page: 'svc.workspace' }, { post: holds('Google Workspace') }),
      row('Google Cloud: the Google features it lets the app use', { page: 'svc.gcloud' }, { post: holds('Google Cloud') }),
      row('Google Search Console: nothing here', { page: 'svc.console' }, { post: holds('Google Search Console') }),
      row('GitHub: backups in Logs', { page: 'svc.github' }, { post: holds('GitHub') }),
      row('PostHog: errors in Logs', { page: 'svc.posthog' }, { post: holds('PostHog') })]),
    grp('3. Feature switches', 'Who has each feature?', [
      row('All 48 features, by area', { page: 'switches' }),
      row('Two changes not saved yet', { page: 'switches', chg: { blog: 'all', messages: 'some' } }, { viewport: true }),
      row('A feature chosen: who has it and its history in the summary column', { page: 'switches', panel: 'blog' }, { only: ['desktop'] }),
      row('A feature’s own page on a phone', { page: 'sw.blog' }, { only: ['phone'] }),
      row('A new copy: every feature off', { page: 'switches', fresh: true })]),
    grp('4. Admins', 'Who are the chapter’s admins, when the chapter can’t choose them?', [
      row('Three admins: see, invite and remove; nothing else in the chapter', { page: 'admins' }),
      row('An admin’s menu: only Remove admin role', { page: 'admins', overlay: 'amenu', who: 'df' }, { viewport: true }),
      row('A new copy: Invite the first admin', { page: 'admins', fresh: true }),
      row('Invite the first admin', { page: 'admins', fresh: true, overlay: 'first' }, { viewport: true })]),
    grp('5. System admins', 'Who runs the app?', [
      row('Four system admins, one not set up yet', { page: 'sysadmins' }),
      row('Confirm your identity before changing another system admin', { page: 'sysadmins', overlay: 'sudo', who: 'so', sudoNext: 'sreset' }, { viewport: true }),
      row('A new copy: you’re the only one', { page: 'sysadmins', fresh: true })]),
    grp('6. Logs', 'What happened to the app, and when? Only the app’s own record', [
      row('All 789 entries, newest first', { page: 'log' }),
      row('Changes to the app', { page: 'log', rs: { audit: { tab: 'changes' } } }),
      row('Errors', { page: 'log', rs: { audit: { tab: 'errors' } } }),
      row('System admins’ sign-ins', { page: 'log', rs: { audit: { tab: 'signins' } } }),
      row('Backups and alerts', { page: 'log', rs: { audit: { tab: 'jobs' } } })]),
    grp('7. Settings', 'How the app is named, warns, takes uploads, signs people in and limits messages', [
      row('Settings: the list on a phone, Name and logo on a computer', { page: 'settings' }),
      row('Name and logo', { page: 'set.name' }, { only: ['phone'] }),
      row('Alerts: always on; the only choice is who gets them', { page: 'set.alerts' }),
      row('Uploads: the document size and the shared files folder; no photo setting', { page: 'set.uploads' }),
      row('Two-step sign-in', { page: 'set.tsrules' }),
      row('Messages (while it’s on)', { page: 'set.messages' })]),
    grp('Help', 'How do I do each job?', [row('Common jobs, then the documentation', { page: 'help' }, { post: helpWords })]),
    grp('Your account', 'Your own name and sign-in, from your name in the menu', [
      row('Your name, email, password, two-step sign-in and backup codes', { page: 'set.account' }),
      row('Change email (after Confirm your identity)', { page: 'set.account', overlay: 'myemail', sudoOk: true }, { viewport: true }),
      row('Change password', { page: 'set.password' }),
      row('Set up two-step sign-in again: your password first', { page: 'set.tf' }),
      row('New backup codes: your password and a code first', { page: 'set.codes' }),
      row('Save your new backup codes', { page: 'set.codes', tfPw: true })]),
    grp('Stored files', 'Free up space (from System’s Files stored)', [row('Every stored file, largest first', { page: 'files' })]),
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
