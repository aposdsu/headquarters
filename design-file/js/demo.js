/* The clickable demo: HQ with placeholder data, at phone, tablet or desktop width, light or dark. */
window.DEMO = (function () {
  var D = window.DATA, U = window.U, I = window.I, SCR = window.SCR, esc = U.esc;
  var SIZES = { phone: [390, 844], tablet: [768, 1024], desktop: [1280, 800] };
  var stage, device, panel, noteEl, timer;
  var S;
  function fresh() {
    return {
      size: 'phone', theme: 'light', role: 'officer', route: 'home', params: {}, stack: [],
      overlay: null, toast: null, note: null,
      my: { e1: 'none', e2: 'none', e3: 'held', e4: 'signed', e5: 'waiting', e6: 'none', e7: 'signed', e8: 'none' },
      eventsTab: 'upcoming', rosterTab: 'Active', q: '', filtered: false, closed: false,
      decisions: D.attendance.map(function (a) { return a.d; }),
      check: { mode: '', tab: 'all', saves: 0 }, imp: { step: 1, file: 'none', tab: 'all' },
      ticked: false, signinError: false, backup: false, onb: 1, unread: 3, ntab: 'unread', fview: 1, waitAsk: false, loading: null,
      cal: { view: null, hidden: [], sel: 15, pop: null, dayPop: null }, gc: 'connected', gcAuto: true, gcState: 'connected',
      rs: {},
      set: { google: 'connected', tf: 'optional', rec: true, push: 'off', over: {}, flash: null, ticked: false, unsub: 'off' }
    };
  }
  S = fresh();
  try { var saved = JSON.parse(localStorage.getItem('hq-design-file:demo-view') || 'null'); if (saved) { S.size = saved.size || S.size; S.theme = saved.theme || S.theme; } } catch (e) { /* no storage */ }
  function remember() { try { localStorage.setItem('hq-design-file:demo-view', JSON.stringify({ size: S.size, theme: S.theme })); } catch (e) { /* no storage */ } }

  /* ---------- Routes ---------- */
  var JUMPS = [
    ['Member', [['Home', 'home'], ['Events', 'events'], ['Event: open, with a clash', 'event:e1'], ['Event: full', 'event:e2'], ['Event: a spot held for you', 'event:e3'], ['Event: on the waiting list', 'event:e5'], ['Event: linked', 'event:e6'], ['Event: sign-ups locked', 'event:e7'], ['Calendar: month', 'calview:month'], ['Calendar: week', 'calview:week'], ['Calendar: day', 'calview:day'], ['Calendar: list', 'calview:list'], ['Settings', 'settings'], ['Settings: Account', 'set-account'], ['Settings: Notifications', 'set-notifications'], ['Settings: Google Calendar', 'gcal'], ['Settings: Privacy', 'set-privacy'], ['Roster', 'roster'], ['Your profile', 'profile:ak'], ['Another member', 'profile:hp'], ['Tasks', 'tasks'], ['Announcements', 'announcements'], ['Notifications', 'notifications'], ['Shared files', 'files']]],
    ['Officer', [['Closing queue', 'closing'], ['Close event', 'close:p1'], ['Roster check', 'roster-check'], ['Import a spreadsheet', 'import'], ['Chapter settings', 'chapter']]],
    ['Events', [['New event', 'event-form'], ['Edit event', 'ev:edit-form'], ['Event: as its organiser', 'ev-org'], ['Event: ended, submit attendance', 'ev-member'], ['Carpools', 'carpools'], ['Closing queue', 'closing'], ['Share a calendar', 'cal-share']]],
    ['Sign-in and account', [['Sign in', 'signin'], ['Two-step setup', 'setup-2fa'], ['Backup codes', 'backup-codes'], ['Invitation', 'invite'], ['Onboarding', 'onboarding'], ['Unsubscribe page (from an email)', 'unsubscribe'], ['About', 'about'], ['Privacy notice', 'privacy']]],
    ['Group email, files and minutes', [['Group email', 'group-email'], ['New email', 'email-new'], ['A group email that was sent', 'email-sent'], ['Shared files', 'files'], ['Meeting minutes on an event', 'meeting']]],
    ['Free time, setup', [['Free time', 'free-time'], ['Create event: when they’re free', 'event-heat'], ['Setup checklist', 'setup'], ['Admin home during setup', 'setup-home']]],
    ['Family tree', [['Family tree', 'family-tree'], ['Manage families', 'families'], ['A family', 'family-form']]],
    ['Check-in, forms, store, reports', [['Check-in screen (organiser)', 'checkin-screen'], ['Check-in page (member)', 'checkin-page'], ['Check in with a photo', 'checkin-photo'], ['Form editor', 'form-editor'], ['A task with a form', 'task-form'], ['Fill in the form', 'form-answer'], ['Approve a submission', 'submission'], ['Store', 'store'], ['Store item', 'store-item'], ['Store orders (Treasurer)', 'store-orders'], ['Reports', 'reports'], ['A report', 'report'], ['Chapter settings: Check-in', 'chapter-group']]],
    ['Groups, positions, permissions', [['Groups and positions', 'groups'], ['A position (Treasurer)', 'position'], ['Permissions', 'permissions'], ['A role', 'role'], ['Grant a role', 'grant-form'], ['Your permissions', 'my-permissions'], ['Hand-over task', 'handover']]],
    ['Money', [['What I owe', 'owe'], ['Money: who owes what', 'money'], ['A member’s account', 'money-member'], ['Setting dues', 'money-dues-form'], ['Late fees', 'money-late-fees'], ['A budget', 'money-budget']]],
    ['Requirements, credit and tasks', [['Requirements', 'requirements'], ['New requirement', 'req-form'], ['Edit a requirement', 'req-form-edit'], ['One requirement: progress, credit, targets', 'req'], ['One member on a requirement', 'req-member'], ['Percentage targets', 'req-pct'], ['Chapter settings: Requirements', 'req-settings'], ['Tasks', 'tasks'], ['A task to tick off', 'task'], ['New task', 'task-new'], ['Who’s done (officers)', 'task-members'], ['Leaderboards', 'leaderboards']]],
    ['Members and access', [['Members and invitations', 'members'], ['A member’s profile (officer)', 'profile:jl'], ['Edit someone’s profile', 'mprofile-edit'], ['Membership stages', 'stages'], ['Profile fields', 'profile-fields'], ['A profile field', 'profile-field'], ['Set a new password (after a reset)', 'reset-page'], ['Change sign-in email: the emails', 'email-change-mail'], ['Change sign-in email: the link', 'email-changed']]],
    ['Chapter and system admin', [['Chapter settings', 'chapter'], ['Chapter settings: General', 'ch-general'], ['Chapter settings: Menu links', 'ch-links'], ['Chapter settings: Terms', 'ch-terms'], ['Chapter settings: Account types', 'ch-types'], ['Chapter settings: Google connection', 'ch-google'], ['Feature switches', 'switches'], ['Audit log', 'audit'], ['Help', 'help'], ['Report a bug', 'bug']]],
    ['System admin login', [['System page', 'sys:system'], ['Admins', 'sys:admins'], ['Settings', 'sys:sysset']]]
  ];
  var PLACEHOLDER = {
    link0: ['Chapter website', 'external-link'], link1: ['National APO site', 'external-link'], link2: ['Service hour form', 'external-link']
  };

  function eventMy(id) {
    var e = D.events.filter(function (x) { return x.id === id; })[0];
    var p = D.past.filter(function (x) { return x.id === id; })[0];
    if (p) return id === 'p1' ? (S.closed ? 'closed' : 'to-close') : 'closed';
    var my = S.my[id];
    if (S.loading === id) return 'loading';
    if (my === 'signed' || my === 'waiting' || my === 'held') return my;
    if (e.locked) return 'locked';
    if (e.signed >= e.cap) return 'full';
    return 'none';
  }
  function evMerge(st, x, keepOverlay) { for (var k in x || {}) if (keepOverlay || k !== 'overlay') st[k] = x[k]; return st; }
  function screen() {
    var r = S.route, p = S.params, ov = S.overlay;
    var ctx = { size: S.size, theme: S.theme, viewport: true, demo: true, role: S.role, unread: S.unread, vh: SIZES[S.size][1] };
    var id = r, st = {};
    if (S.role === 'sysadmin' && r === 'system') st = { member: false };
    switch (r) {
      case 'home': st = {}; break;
      case 'events': st = { tab: S.eventsTab }; break;
      case 'event': st = { id: p.id, my: eventMy(p.id), overlay: ov === 'waitsheet' || ov === 'linked' || ov === 'reopen' || ov === 'addcal' ? ov : ov && ov.indexOf('ev-') === 0 ? ov.slice(3) : null, ask: S.waitAsk, attended: false, calPR: true, gcal: S.gc === 'none' ? 'none' : S.gcAuto ? 'auto' : 'manual', gAdded: !!(S.gAdded && S.gAdded[p.id]) }; evMerge(st, S.rs['ev-' + p.id]); break;
      case 'calendar': st = { view: S.cal.view || (S.size === 'phone' ? 'list' : 'month'), hidden: S.cal.hidden, sel: S.cal.sel, pop: S.cal.pop, dayPop: S.cal.dayPop, overlay: ov === 'cals' || ov === 'color' ? ov : null, colorCal: S.cal.colorCal, gc: S.gc === 'none' ? false : true, gAuto: S.gcAuto }; break;
      case 'gcal': st = { state: S.gc === 'none' ? 'none' : S.gcState, auto: S.gcAuto, overlay: ov === 'disconnect' ? 'disconnect' : null }; break;
      case 'settings': st = { tf: S.set.tf, push: S.set.push, gc: S.gc !== 'none', rec: S.set.rec, google: S.set.google, flash: S.set.flash }; break;
      case 'set-account': st = { google: S.set.google, tf: S.set.tf, flash: S.set.flash, overlay: ['gdisc', 'tfchange', 'tfsetup', 'tfcodes', 'tfoff'].indexOf(ov) >= 0 ? ov : null }; break;
      case 'set-password': st = { mode: p.id === 'set' ? 'set' : 'change' }; break;
      case 'set-codes': st = { ticked: S.set.ticked }; break;
      case 'set-tfsetup': st = { fresh: p.id === 'new' }; break;
      case 'set-notifications': st = { push: S.set.push, over: S.set.over }; break;
      case 'set-privacy': st = { rec: S.set.rec }; break;
      case 'unsubscribe': st = { state: S.set.unsub }; break;
      case 'roster': st = { tab: S.rosterTab, q: S.q, filtered: S.filtered, overlay: ov === 'filter' ? 'filter' : null }; break;
      case 'profile': st = { id: p.id || D.me }; if (st.id !== D.me && SCR.S.memberProfile) { id = 'memberProfile'; var rp0 = S.rs.profile || {}; for (var k0 in rp0) st[k0] = rp0[k0]; st.id = p.id; } break;
      case 'profile-edit': st = { overlay: ov === 'crop' ? 'crop' : null }; break;
      case 'notifications': st = { tab: S.ntab }; break;
      case 'files': st = S.rs.files || {}; break; // comms.js draws it
      case 'closing': st = evMerge({ p1closed: S.closed }, S.rs.closing); break;
      case 'close': st = { id: 'p1', decisions: S.decisions, overlay: ov === 'confirm' || ov === 'credit' || ov === 'menu' ? ov : null }; break;
      case 'roster-check': st = { mode: S.check.mode, tab: S.check.tab, overlay: ov === 'leave' ? 'leave' : null, emptyTab: S.check.tab === 'bounce' && S.check.saves > 1 }; break;
      case 'import': st = { step: S.imp.step, file: S.imp.file, tab: S.imp.tab }; break;
      case 'event-form': st = evMerge({}, S.rs['event-form']); break;
      case 'chapter': st = {}; break;
      case 'system': st = { member: S.role !== 'sysadmin' }; break;
      case 'signin': st = { error: S.signinError, loading: S.loading === 'signin' }; break;
      case 'twostep': st = { backup: S.backup }; break;
      case 'backup-codes': st = { ticked: S.ticked }; break;
      case 'onboarding': st = { step: S.onb }; break;
      default:
        if (!PLACEHOLDER[r]) st = evMerge({}, S.rs[r], true); // screens from settings.js, remaining.js and events.js keep their state in S.rs
        if (PLACEHOLDER[r]) { id = 'placeholder'; st = { title: PLACEHOLDER[r][0], nav: r, sys: S.role === 'sysadmin', text: null }; }
    }
    if (ov && ov.indexOf('ev-') === 0 && r !== 'event') st.overlay = ov.slice(3); // events.js overlays
    var fn = SCR.S[{ 'ev-org': 'evOrg', 'ev-member': 'evMember', 'cal-share': 'calShare', 'profile-edit': 'profileEdit', 'announcement-form': 'announcementForm', closing: 'closingQueue', 'roster-check': 'rosterCheck', 'event-form': 'eventForm', 'setup-2fa': 'setup2fa', 'backup-codes': 'backupCodes', chapter: 'chapterSettings' }[id] || id] || SCR.S.placeholder;
    var page = fn(ctx, st);
    if (ov === 'more') page.overlay = SCR.moreSheet(ctx);
    if (ov === 'bell') page.overlay = SCR.bellMenu(ctx);
    if (ov === 'account') page.overlay = SCR.accountMenu(ctx);
    if (ov === 'bug' && window.ADMIN) page.overlay = window.ADMIN.bugDialog(ctx, S.rs.bug || {});
    if (S.toast) page.toast = U.toast(S.toast.text, S.toast.kind, S.toast.undo ? 'Undo' : null);
    if (S.stack.length && !page.back && S.size !== 'desktop' && ['event', 'profile', 'close', 'profile-edit', 'notifications', 'event-form', 'announcement-form', 'carpools', 'ev-org', 'ev-member'].indexOf(r) >= 0) page.back = 'Back';
    return SCR.shell(ctx, page);
  }

  /* ---------- Render ---------- */
  function fitDevice() {
    if (!device) return;
    var wh = SIZES[S.size], r = stage.getBoundingClientRect();
    var s = Math.min(1, (r.width - 48) / wh[0], (r.height - 48) / wh[1]);
    device.style.width = wh[0] + 'px'; device.style.height = wh[1] + 'px'; device.style.transform = 'translateX(-50%) scale(' + s + ')';
  }
  function render(keepScroll) {
    var sc = device.querySelector('.main-scroll'), top = keepScroll && sc ? sc.scrollTop : 0;
    var active = document.activeElement, activeId = active && active.id, caret = active && active.selectionStart;
    device.innerHTML = screen();
    fitDevice();
    var sc2 = device.querySelector('.main-scroll'); if (sc2) sc2.scrollTop = top;
    if (activeId) { var el = device.querySelector('#' + activeId); if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch (e) { /* not a text input */ } } }
    var auto = device.querySelector('[data-autofocus]'); if (auto) auto.focus();
    if (window.CAL) CAL.scroll7(device);
    if (window.REQ) REQ.tabsIntoView(device);
    var pop = device.querySelector('.cal-pop'), app = device.querySelector('.hq.app');
    if (pop && app) { var key = S.cal.pop ? 'calpop:' + S.cal.pop : 'calday:' + S.cal.dayPop; var anchor = device.querySelector('[data-act="' + key + '"]'); if (anchor) { var a = anchor.getBoundingClientRect(), b = app.getBoundingClientRect(), sc = b.width / app.offsetWidth; var left = (a.right - b.left) / sc + 8, top = (a.top - b.top) / sc; if (left + 330 > app.offsetWidth) left = (a.left - b.left) / sc - 328; pop.style.left = Math.max(8, left) + 'px'; pop.style.top = Math.max(8, Math.min(top, app.offsetHeight - pop.offsetHeight - 8)) + 'px'; } }
    renderNote();
    renderPanel();
  }
  function renderNote() {
    if (!S.note) { noteEl.innerHTML = ''; return; }
    noteEl.innerHTML = '<div class="toast" role="status" style="align-items:flex-start">' + I('info', 16) + '<div style="flex:1"><b>Demo note.</b> ' + S.note.html + '</div>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Dismiss note', act: 'demo-note-close', size: 'md' }) + '</div>';
  }
  function renderPanel() {
    var cur = S.route + (S.params.id ? ':' + S.params.id : '');
    panel.innerHTML = '<div class="gh" style="padding-top:8px">Placeholder data</div><p class="t-small muted" style="padding:0 8px">Every name, number and date is made up. Click through the app, or jump straight to a screen:</p>' +
      JUMPS.map(function (g) { return '<div class="gh">' + g[0] + '</div>' + g[1].map(function (j) { var on = j[1] === cur || (j[1] === 'sys:system' && S.role === 'sysadmin'); return '<a href="#" class="nav-item' + (on ? ' cur' : '') + '" data-act="jump:' + j[1] + '"><span>' + esc(j[0]) + '</span></a>'; }).join(''); }).join('') +
      '<div class="gh">Demo</div><a href="#" class="nav-item" data-act="demo-reset">' + I('rotate-ccw', 16) + '<span>Start over</span></a>';
  }

  /* ---------- Navigation ---------- */
  function go(target, opt) {
    opt = opt || {};
    if (S.route === 'roster-check' && (S.check.mode === 'unsaved') && target !== 'roster-check' && !opt.force) { S.pending = target; S.overlay = 'leave'; render(true); return; }
    var parts = String(target).split(':'), r = parts[0], id = parts[1];
    if (r === 'bug') { S.overlay = 'bug'; S.rs.bug = S.rs.bug || {}; render(true); return; } // Report a bug opens over the page
    if (r === 'calview') { S.cal.view = id; S.cal.pop = S.cal.dayPop = null; r = 'calendar'; id = null; }
    if (r === 'sys') { S.role = 'sysadmin'; r = id; id = null; S.stack = []; }
    else if (S.role === 'sysadmin' && ['system', 'admins', 'sysset', 'ss-alerts', 'ss-alert', 'ss-alert-off', 'ss-uploads', 'ss-twostep', 'help', 'signin'].indexOf(r) < 0) S.role = 'officer';
    if (r === 'signin') { S.role = 'officer'; }
    if (!opt.replace) S.stack.push({ route: S.route, params: S.params });
    if (S.stack.length > 30) S.stack.shift();
    if (S.route === 'set-account' && r !== 'set-account') S.set.flash = null; // a page's flash goes when the member leaves it
    S.route = r; S.params = id ? { id: id } : {};
    if (r === 'import' && !opt.keep) S.imp = { step: 1, file: 'none', tab: 'all' };
    if (r === 'onboarding' && !opt.keep) S.onb = 1;
    S.overlay = null; S.note = null;
    if (PLACEHOLDER[r]) S.note = { html: esc(PLACEHOLDER[r][0]) + ' isn’t drawn screen by screen in DESIGN.md, so the demo stops here.' };
    render(false);
  }
  function back() {
    var prev = S.stack.pop();
    if (!prev) { go('home', { replace: true }); return; }
    S.route = prev.route; S.params = prev.params; S.overlay = null; S.note = null; render(false);
  }
  function toast(text, kind, undo) {
    clearTimeout(timer);
    S.toast = { text: text, kind: kind || 'ok', undo: undo || null };
    if (kind !== 'error') timer = setTimeout(function () { S.toast = null; render(true); }, undo ? 8000 : 4000);
  }
  function note(label) { S.note = { html: '“' + esc(label) + '” isn’t designed yet. It’s listed on the Gaps page.' }; renderNote(); }

  /* ---------- Actions inside the app ---------- */
  function act(a, el) {
    var p = a.split(':'), k = p[0], v = p.slice(1).join(':');
    var id = S.params.id;
    switch (k) {
      case 'back': return back();
      case 'more': S.overlay = 'more'; break;
      case 'bell': S.overlay = S.overlay === 'bell' ? null : 'bell'; break;
      case 'account': S.overlay = S.overlay === 'account' ? null : 'account'; break;
      case 'close-overlay': if (S.rs[S.route]) S.rs[S.route].overlay = null; if (S.overlay === 'bug') S.rs.bug = {}; // rs: screens keep their overlay in S.rs
        if (S.overlay === 'leave' && el && el.textContent.trim() === 'Leave') { S.check.mode = ''; var t = S.pending; S.pending = null; S.overlay = null; go(t, { force: true }); return; } S.overlay = null; break;
      case 'toast': toast(v); if (S.rs[S.route]) S.rs[S.route].overlay = null; break;
      case 'bugsent': S.overlay = null; S.rs.bug = {}; toast('Report sent. Thanks.'); break;
      case 'addcal': S.overlay = S.overlay === 'addcal' ? null : 'addcal'; break;
      case 'calcolor': S.cal.colorCal = v; S.overlay = 'color'; break;
      case 'calsetcolor': var cc = v.split(':'); window.DATA.calColors[cc[0]] = cc[1]; S.overlay = 'cals'; toast('Saved.'); break;
      case 'addcal-done': S.overlay = null; break;
      case 'gadd': S.gAdded = S.gAdded || {}; S.gAdded[id] = true; toast('Added to Google Calendar.'); break;
      case 'note': if (v === 'Carpools') { go('carpools'); return; } if (v === 'Add a note' || v === 'Edit note') { S.overlay = 'ev-note'; break; } note(v); return;
      case 'ev': if (window.EVENTS && window.EVENTS.act(S, v, { go: go, toast: toast, render: function () { render(true); }, act: act })) return; return;
      case 'dismiss-toast': S.toast = null; break;
      case 'mark-read': S.unread = 0; S.overlay = null; toast('Marked as read.'); break;
      case 'tab': S.eventsTab = v; break;
      case 'rtab': S.rosterTab = v; S.q = ''; break;
      case 'ntab': S.ntab = v; break;
      case 'ctab': S.check.tab = v; break;
      case 'itab': S.imp.tab = v; break;
      case 'fview': S.fview = +v; break;
      case 'clear-search': S.q = ''; break;
      case 'filter': S.overlay = 'filter'; break;
      case 'apply-filter': S.filtered = true; S.overlay = null; break;
      case 'unfilter': S.filtered = false; S.overlay = null; break;
      case 'signup':
        S.loading = id; render(true);
        setTimeout(function () { S.loading = null; S.my[id] = 'signed'; toast('Signed up.', 'ok', { type: 'signup', id: id }); render(true); }, 700);
        return;
      case 'undo': var u = S.toast && S.toast.undo; S.toast = null; if (u && u.type === 'signup') S.my[u.id] = 'none'; if (u && u.type === 'cancel') S.my[u.id] = 'signed'; if (u && u.type === 'tick' && S.rs.tasks && S.rs.tasks.ticked) S.rs.tasks.ticked[u.id] = false; break;
      case 'cancel-signup': S.my[id] = 'none'; toast('Removed from the list.', 'ok', { type: 'cancel', id: id }); break;
      case 'waitsheet': S.overlay = 'waitsheet'; break;
      case 'wait-auto': S.waitAsk = false; break;
      case 'wait-ask': S.waitAsk = true; break;
      case 'join-wait': S.my[id] = 'waiting'; S.overlay = null; toast('Joined the waiting list.'); break;
      case 'leave-wait': S.my[id] = 'none'; toast('Left the waiting list.'); break;
      case 'accept-spot': S.my[id] = 'signed'; toast('Signed up.'); break;
      case 'decline-spot': S.my[id] = 'none'; toast('Declined. The spot goes to the next person.'); break;
      case 'linked': S.overlay = 'linked'; break;
      case 'reopen': S.overlay = 'reopen'; break;
      case 'do-reopen': S.closed = false; S.overlay = null; toast('Reopened.'); break;
      case 'approve-all': D.attendance.forEach(function (x, i) { if (/^Checked in/.test(x.what) && !S.decisions[i]) S.decisions[i] = 'ok'; }); break;
      case 'close-menu': S.overlay = 'menu'; break;
      case 'credit': S.overlay = 'credit'; break;
      case 'confirm-close': S.overlay = 'confirm'; break;
      case 'do-close': S.closed = true; S.overlay = null; S.route = 'event'; S.params = { id: 'p1' }; toast('Closed.'); break;
      case 'edit-cell': if (!S.check.mode) S.check.mode = 'unsaved'; break;
      case 'save-check': S.check.saves++; if (S.check.mode === 'unsaved' && S.check.saves === 1) { S.check.mode = 'errors'; } else { S.check.mode = ''; toast('Saved.'); } break;
      case 'discard': S.check.mode = ''; break;
      case 'choose-file': S.imp.file = 'uploading'; render(true); setTimeout(function () { if (S.imp.file === 'uploading') { S.imp.file = 'chosen'; render(true); } }, 900); return;
      case 'import-next': if (S.imp.step < 4) S.imp.step++; break;
      case 'import-back': if (S.imp.step > 1) S.imp.step--; break;
      case 'event-picker': S.overlay = 'picker'; break;
      case 'crop': S.overlay = 'crop'; break;
      case 'save-photo': S.overlay = null; toast('Saved.'); break;
      case 'signin': {
        var pw = device.querySelector('input[type=password]');
        if (pw && !pw.value) { S.signinError = true; break; }
        S.signinError = false; S.loading = 'signin'; render(true);
        setTimeout(function () { S.loading = null; go('twostep'); }, 600); return;
      }
      case 'verify': go('home'); return;
      case 'use-backup': S.backup = true; break;
      case 'use-app-code': S.backup = false; break;
      case 'go': go(v); return;
      case 'tick-codes': S.ticked = !S.ticked; break;
      case 'onb-next': if (S.onb < 3) S.onb++; else { go('home'); return; } break;
      case 'onb-back': if (S.onb > 1) S.onb--; break;
      case 'demo-note-close': S.note = null; renderNote(); return;
      case 'calview': S.cal.view = isNaN(+v) ? v : ['month', 'week', 'day', 'list'][+v]; S.cal.pop = S.cal.dayPop = null; break;
      case 'calprev': case 'calnext': note('Other months (the demo has March 2027 only)'); return;
      case 'caltoday': S.cal.sel = 15; S.cal.pop = S.cal.dayPop = null; break;
      case 'calcals': S.overlay = 'cals'; break;
      case 'caltoggle': var hi = S.cal.hidden.indexOf(v); if (hi >= 0) S.cal.hidden.splice(hi, 1); else S.cal.hidden.push(v); break;
      case 'calshowall': S.cal.hidden = []; break;
      case 'calsel': S.cal.sel = +v; break;
      case 'calday': S.cal.dayPop = +v; S.cal.pop = null; break;
      case 'calpop': var en = window.CAL.findEntry(v); if (!en) return; if (S.size === 'phone') { go('event:' + en.id); return; } S.cal.pop = v; S.cal.dayPop = null; break;
      case 'calsignup': var ce = window.CAL.findEntry(S.cal.pop); if (ce) { ce.k = 's'; S.my[ce.id] = 'signed'; } S.cal.pop = null; toast(S.gc !== 'none' && S.gcAuto ? 'Signed up. Added to Google Calendar.' : 'Signed up.'); break;
      case 'calconnect': S.gc = 'connected'; S.gcState = 'catchup'; go('gcal'); toast('Connected.'); render(true); return;
      case 'calauto': S.gcAuto = !S.gcAuto; if (S.gcAuto) S.gcState = 'catchup'; toast('Saved.'); break;
      case 'caladd6': S.gcState = 'adding'; render(true); setTimeout(function () { S.gcState = 'connected'; toast('Added 6 events.'); render(true); }, 800); return;
      case 'caldisconnect': S.overlay = 'disconnect'; break;
      case 'set-gconnect': S.set.google = 'connecting'; S.set.flash = null; render(true); setTimeout(function () { S.set.google = 'connected'; toast('Connected.'); render(true); }, 700); return;
      case 'set-gdisc': S.overlay = 'gdisc'; break;
      case 'set-gdodisc': S.set.google = 'none'; S.overlay = null; toast('Disconnected.'); break;
      case 'set-tfchange': S.overlay = 'tfchange'; break;
      case 'set-tfdochange': S.overlay = null; go('set-tfsetup'); return;
      case 'set-tfsetup': S.overlay = 'tfsetup'; break;
      case 'set-tfdosetup': S.overlay = null; go('set-tfsetup:new'); return;
      case 'set-tfverify': if (S.params.id === 'new') { S.set.tf = 'optional'; go('set-account', { replace: true }); return; } go('set-account', { replace: true }); toast('Authenticator app changed.'); render(true); return; // set up from Off: back to Account, the box reads On
      case 'set-tfcodes': S.overlay = 'tfcodes'; break;
      case 'set-tfdocodes': S.overlay = null; S.set.ticked = false; go('set-codes'); return;
      case 'set-tick': S.set.ticked = !S.set.ticked; break;
      case 'set-codesdone': go('set-account', { replace: true }); toast('New backup codes saved.'); render(true); return;
      case 'set-tfoff': S.overlay = 'tfoff'; break;
      case 'set-tfdooff': S.set.tf = 'off'; S.overlay = null; toast('Two-step sign-in turned off.'); break;
      case 'set-pwsave': go('set-account', { replace: true }); toast('Password changed. You’re signed out on your other devices.'); render(true); return;
      case 'set-emailsave': go('set-account', { replace: true }); S.set.flash = 'pending'; toast('Link sent.'); render(true); return;
      case 'set-cancelemail': S.set.flash = null; toast('Change cancelled.'); break;
      case 'set-ntoggle': { var nk = v.split('.'), def = window.SETTINGS_KINDS[+nk[0]][1][+nk[1]][2][+nk[2]], cur = S.set.over[v] != null ? S.set.over[v] : def; S.set.over[v] = cur ? 0 : 1; toast('Saved.'); break; }
      case 'set-pushon': S.set.push = 'on'; toast('Push is on for this device.'); break;
      case 'set-pushoff': S.set.push = 'off'; toast('Push is off for this device.'); break;
      case 'set-rec': S.set.rec = !S.set.rec; toast('Saved.'); break;
      case 'set-unsubundo': S.set.unsub = 'undone'; break;
      case 'rs': { var rp = v.split(':'), rr = rp[0], rk = rp[1], rv = rp.slice(2).join(':'); S.rs[rr] = S.rs[rr] || {}; S.rs[rr][rk] = rv === 'true' ? true : rv === 'false' ? false : rv; if (rk === 'overlay') S.overlay = null; if (S.route !== rr) { go(rr); return; } break; }
      case 'rst': { var rq = v.split('|'), rr2 = rq[0].split(':'); S.rs[rr2[0]] = S.rs[rr2[0]] || {}; S.rs[rr2[0]][rr2[1]] = rr2.slice(2).join(':'); S.overlay = null; if (rq[1]) toast(rq[1]); if (S.route !== rr2[0]) { go(rr2[0]); return; } break; }
      case 'tick': { S.rs.tasks = S.rs.tasks || {}; var tk = S.rs.tasks.ticked = S.rs.tasks.ticked || {}; tk[v] = !tk[v]; window.REQ_TICKED = tk; if (tk[v]) toast('Marked done.', 'ok', { type: 'tick', id: v }); else toast('Marked not done.'); break; }
      case 'rsx': { // members.js: rs with comma lists, then close the screen's overlay and show a toast: rsx:<route>:<keys>:<values>:<toast>
        var tp = v.split(':'), tr = tp[0], tk = tp[1], tv = tp[2], tt = tp.slice(3).join(':');
        if (S.rs[S.route]) S.rs[S.route].overlay = null;
        S.rs[tr] = S.rs[tr] || {}; var tks = tk.split(','), tvs = tv.split(','); tks.forEach(function (kk, ii) { var vv = tvs[ii]; S.rs[tr][kk] = vv === 'true' ? true : vv === 'false' ? false : vv === '' || vv == null ? null : vv; }); // keys and values may be comma lists S.rs[tr].overlay = null; S.overlay = null;
        if (tt) toast(tt);
        if (S.route !== tr) { go(tr); return; } break; }
      // rsm:<route>:k=v|k=v sets several keys at once; toast=<text> shows a toast; leaving a route closes its overlay.
      case 'rsm': { var mi = v.indexOf(':'), mr = v.slice(0, mi), mt = null; S.rs[mr] = S.rs[mr] || {}; v.slice(mi + 1).split('|').forEach(function (pair) { var q = pair.indexOf('='), mk = pair.slice(0, q), mv = pair.slice(q + 1); if (mk === 'toast') mt = mv; else S.rs[mr][mk] = mv === 'true' ? true : mv === 'false' ? false : mv; if (mk === 'overlay') S.overlay = null; }); if (mt) toast(mt); if (S.route !== mr) { if (S.rs[S.route]) S.rs[S.route].overlay = ''; go(mr); return; } break; }
      case 'ci-sheet': S.overlay = 'ci-sheet'; break;
      case 'caldodisconnect': S.gc = 'none'; S.overlay = null; toast('Disconnected.'); break;
      default:
        if (/^decide\d+$/.test(k)) { var i = +k.slice(6), j = +v; S.decisions[i] = ['ok', 'no', 'ex'][j]; break; }
        if (k === 'jump' && v === 'ev:edit-form') { S.rs['event-form'] = { mode: 'edit' }; go('event-form'); return; }
        if (k === 'jump') { if (v.indexOf('calview:') === 0) { S.cal.view = v.split(':')[1]; S.cal.pop = S.cal.dayPop = null; go('calendar'); return; } go(v); return; }
        return;
    }
    render(true);
  }

  function onClick(e) {
    var t = e.target.closest('[data-act], [data-go]');
    if ((S.cal.pop || S.cal.dayPop) && device.contains(e.target) && !e.target.closest('.cal-pop') && !(t && /^cal(pop|day):/.test(t.getAttribute('data-act') || ''))) { S.cal.pop = S.cal.dayPop = null; if (!t) { render(true); return; } }
    if (!t || !device.contains(t) && !noteEl.contains(t)) return;
    e.preventDefault();
    if (t.hasAttribute('data-act')) {
      var a = t.getAttribute('data-act');
      if (a === 'jump:roster-check' || a === 'jump:import') { go(a.split(':')[1]); return; }
      if (a === 'demo-note-close') { S.note = null; renderNote(); return; }
      if (t.disabled) return;
      act(a, t); return;
    }
    var g = t.getAttribute('data-go');
    if (g === 'signin' && S.overlay) S.overlay = null;
    go(g);
  }
  function onInput(e) {
    if (e.target.id === 'roster-q') { S.q = e.target.value; render(true); }
  }
  function onKey(e) {
    if (e.key === 'Escape' && (S.overlay || S.cal.pop || S.cal.dayPop || (S.rs[S.route] && S.rs[S.route].overlay))) { S.overlay = null; if (S.rs[S.route]) S.rs[S.route].overlay = null; S.cal.pop = S.cal.dayPop = null; render(true); }
    if (e.key === 'Enter' && e.target.closest && e.target.closest('form.panel')) { e.preventDefault(); act('signin'); }
  }

  /* ---------- Public ---------- */
  var mounted = false;
  function show() {
    if (!mounted) {
      stage = document.querySelector('#stage'); device = document.querySelector('#device'); panel = document.querySelector('#demo-left'); noteEl = document.querySelector('#demo-note');
      device.addEventListener('click', onClick); noteEl.addEventListener('click', onClick);
      device.addEventListener('input', onInput); device.addEventListener('keydown', onKey);
      panel.addEventListener('click', function (e) { var t = e.target.closest('[data-act]'); if (!t) return; e.preventDefault(); var a = t.getAttribute('data-act'); if (a === 'demo-reset') { var keep = { size: S.size, theme: S.theme }; S = fresh(); S.size = keep.size; S.theme = keep.theme; render(false); return; } if (a === 'jump:ev:edit-form') { S.rs['event-form'] = { mode: 'edit' }; document.querySelector('#vw').classList.remove('left-open'); go('event-form'); return; } if (a === 'jump:event-form') S.rs['event-form'] = {}; if (a.indexOf('jump:') === 0) { document.querySelector('#vw').classList.remove('left-open'); go(a.slice(5)); } });
      window.addEventListener('resize', fitDevice);
      if (window.ResizeObserver) new ResizeObserver(fitDevice).observe(stage);
      mounted = true;
    }
    render(true);
  }
  function toolbar() {
    return U.segs([['Phone', 'smartphone'], ['Tablet', 'tablet'], ['Desktop', 'monitor']], ['phone', 'tablet', 'desktop'].indexOf(S.size), { act: 'demo-size', aria: 'Width', alwaysIcon: true });
  }
  function chromeAct(a) {
    if (a.indexOf('demo-size:') === 0) { S.size = ['phone', 'tablet', 'desktop'][+a.split(':')[1]]; S.overlay = null; remember(); render(true); window.VIEWER.topBar('demo'); }
  }
  return { show: show, toolbar: toolbar, chromeAct: chromeAct, theme: function () { return S.theme; }, setTheme: function (t) { S.theme = t; remember(); if (mounted) render(true); } };
})();
