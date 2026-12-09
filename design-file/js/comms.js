/* Group email, shared files and meeting minutes
   (DESIGN.md › Layout › Group email, Shared files, Meeting minutes).
   Every name, address, date and file is placeholder data. In the demo, buttons marked rs:<route>:<key>:<value>
   change that screen's state (demo.js). Google's own sign-in and file picker are never drawn: a labelled
   placeholder stands where Google's screen opens. */
(function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, S = SCR.S;
  // Lucide icons this file adds (ISC licence, copied from github.com/lucide-icons/lucide icons/*.svg on main, 2026-12-04).
  var ADD = {
    send: '<path d="M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z" /><path d="M20.7 3.3 9.34 14.66" />',
    reply: '<path d="M20 18v-2a4 4 0 0 0-4-4H4" /><path d="m9 17-5-5 5-5" />',
    file: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /><path d="M14 2v5a1 1 0 0 0 1 1h5" />',
    presentation: '<path d="M2 3h20" /><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3" /><path d="m7 21 5-5 5 5" />',
    braces: '<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" /><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />'
  };
  for (var ic in ADD) if (!window.ICONS[ic]) window.ICONS[ic] = ADD[ic];

  if (!SCR.OFFICER_NAV.some(function (t) { return t[0] === 'group-email'; })) SCR.OFFICER_NAV.splice(SCR.OFFICER_NAV.map(function (t) { return t[0]; }).indexOf('reports') + 1, 0, ['group-email', 'Group email', 'mail']); // after Reports, before the people pages
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  var bsz = function (ctx) { return isD(ctx) ? 'md' : 'lg'; };
  var ME = function () { return D.member(D.me); };
  var who = function (id) { return esc(U.name(D.member(id))); };
  function head(ctx, title, sub, action) {
    return '<div class="ph' + (sub ? '' : ' c') + '"><div style="flex:1;min-width:0"><h1 class="t-page">' + esc(title) + '</h1>' + (sub ? '<div class="ph-sub">' + sub + '</div>' : '') + '</div>' + (action || '') + '</div>';
  }
  // Two buttons in a modal footer: desktop and tablet right-aligned (Cancel first), phones stacked (primary first).
  // SCR.modal turns a sheet into a dialog on tablets and reverses its footer there, so phones and tablets pass the sheet's order.
  function foot(ctx, primary, cancel) { return isD(ctx) ? cancel + primary : primary + cancel; }
  function fbtn(ctx, text, o) { o = o || {}; o.size = isD(ctx) ? 'md' : 'lg'; return U.btn(text, o); }
  // A menu anchored under its trigger (tablet and desktop): right-aligned for triggers on the right. A box holding one shows it (cm-open).
  function pop(items, o) { o = o || {}; return '<div class="popover menu open-in' + (o.right ? ' cm-r' : '') + '" role="menu" style="width:' + (o.w || 208) + 'px">' + items + '</div>'; }
  function anchor(trigger, popHtml, o) { o = o || {}; return '<span class="menu-anchor' + (o.block ? ' cm-block-a' : '') + '">' + trigger + popHtml + '</span>'; }
  function noClose(html) { return html.replace(/<button[^>]*aria-label="Close"[^>]*>[\s\S]*?<\/button>/, '').replace('class="backdrop" data-act="close-overlay"', 'class="backdrop"'); }
  function confirm(ctx, o) {
    var body = (o.flash ? '<div style="margin-bottom:16px">' + o.flash + '</div>' : '') + '<p>' + o.text + '</p>' + (o.affected ? '<div style="margin-top:16px">' + o.affected + '</div>' : '');
    var cancel = fbtn(ctx, 'Cancel', { act: o.cancelAct || 'close-overlay', disabled: o.busy, attrs: { 'data-autofocus': '' } });
    var h = ctx.size !== 'phone' ? SCR.dialog(ctx, { title: o.title, body: body, foot: cancel + o.btn }) : SCR.sheet(ctx, { title: o.title, body: body, foot: o.btn + cancel, stack: true });
    return o.busy ? noClose(h) : h;
  }

  /* ================= Group email ================= */
  var SENDER = { name: 'Alex Kim', email: 'alex.kim@example.edu' };
  var EMAILS = [
    { s: 'Sunday’s meeting moves to Room 220', to: 'Actives, PNMs, Behind on Service', by: 'ak', when: 'Mon, Mar 15', time: '4:12 PM', sent: 68, of: 70, skipped: 2 },
    { s: 'You’re behind on service hours', to: 'Behind on Service', by: 'pr', when: 'Fri, Mar 12', time: '10:03 AM', sent: 14, of: 14 },
    { s: 'Spring dues are due Fri, Mar 19', to: 'Actives', by: 'mc', when: 'Mon, Mar 8', time: '9:30 AM', sent: 51, of: 52, skipped: 1 },
    { s: 'Potential New Member retreat packing list', to: 'PNMs, Potential New Member educator', by: 'am', when: 'Thu, Mar 4', time: '7:45 PM', sent: 20, of: 20 },
    { s: 'Exec board meeting moved to Tuesday', to: 'Executive board', by: 'df', when: 'Tue, Mar 2', time: '8:10 PM', sent: 9, of: 9 }
  ];
  var MESSAGE = 'Hi {first name},\n\nSunday’s chapter meeting moves to Room 220 in the Aztec Student Union. Same time, 6:00 PM.\n\nWe’re voting on the spring retreat budget, so please come. If you can’t make it, reply to this email and let me know.\n\nAlex';
  function msgHtml(text, name) {
    return esc(name ? text.replace('{first name}', name) : text).split('\n\n').map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join('');
  }

  // st.empty, st.loading, st.sending (the newest email still going out), st.failed
  S.groupEmail = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    // List page pattern: tablet and desktop, the green text action on the title line. Phones: the page exists to write an email,
    // so "New email" fills the sticky action bar instead of a header icon. Both stay in every state.
    var phone = ctx.size === 'phone';
    var action = phone ? '' : U.btn('New email', { v: 'primary', size: 'lg', go: 'email-new' });
    var bar = phone ? U.btn('New email', { v: 'primary', size: 'bar', cls: 'grow', icon: 'plus', go: 'email-new' }) : null;
    var COLS = '<colgroup><col><col class="cm-c-to"><col><col><col></colgroup>', TH = '<thead><tr><th>Subject</th><th>To</th><th>Sent by</th><th>Sent</th><th class="r">Delivered</th></tr></thead>';
    var list = EMAILS.map(function (e, i) { var o = {}; for (var k in e) o[k] = e[k]; if (i === 0 && st.sending) { o.sending = true; o.sent = 40; } return o; });
    var body;
    if (st.failed) body = U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' });
    else if (st.empty) body = U.box({ body: U.empty({ icon: 'mail', title: 'No group emails yet', text: 'Emails you send to members show up here.' }) });
    else if (st.loading) {
      // The loaded table's columns, one bar per cell, so nothing jumps when it loads (Components › Loading).
      var sk = function (w) { return '<span class="skel" style="display:block;width:' + w + '"></span>'; };
      var skr = ''; for (var si = 0; si < 5; si++) skr += '<tr><td>' + sk(['70%', '55%', '80%', '60%', '50%'][si]) + '</td><td>' + sk(['80%', '50%', '40%', '90%', '60%'][si]) + '</td><td class="nw">' + sk('128px') + '</td><td class="nw">' + sk('128px') + '</td><td class="r">' + sk('56px') + '</td></tr>';
      body = U.box({ head: '<h2 class="t-section">Sent</h2>', body: d ? '<div class="tbl-wrap"><table class="tbl cm-etbl">' + COLS + TH + '<tbody>' + skr + '</tbody></table></div>' : U.skelRows(3) });
    }
    else if (d) {
      var tr = list.map(function (e) {
        return '<tr class="link" data-go="email-sent"><td><a href="#" class="strong" data-go="email-sent">' + (e.sending ? esc(e.s.replace(/ \S+$/, '')) + ' <span class="nw">' + esc(e.s.match(/\S+$/)[0]) + ' ' + U.lbl('attention', 'Sending') + '</span>' : esc(e.s)) + '</a>' + '</td><td>' + esc(e.to) + '</td><td class="nw"><span class="who">' + U.av(D.member(e.by), 24) + who(e.by) + '</span></td><td class="nw tnum">' + esc(e.when) + ', ' + esc(e.time) + '</td><td class="r">' + e.sent + ' of ' + e.of + '</td></tr>';
      }).join('');
      body = U.box({ title: 'Sent', counter: list.length, body: '<div class="tbl-wrap"><table class="tbl cm-etbl">' + COLS + TH + '<tbody>' + tr + '</tbody></table></div>' }) +
        U.pager({ total: 5 });
    } else {
      var rows = list.map(function (e) {
        // The Sending label sits beside the subject's first line only; who, when and the figures come first, the audience last on one line.
        return '<a class="row row-link" href="#" data-go="email-sent"><div class="row-main"><div class="cm-etitle"><div class="row-title cm-2l">' + esc(e.s) + '</div>' + (e.sending ? U.lbl('attention', 'Sending') : '') + '</div>' +
          '<div class="row-meta">' + who(e.by) + ' · ' + esc(e.when) + ' · ' + (e.sending ? e.sent + ' of ' + (e.of - (e.skipped || 0)) + ' sent' : e.sent + ' sent') + (e.skipped ? ' · <span class="cm-bad">' + e.skipped + ' skipped</span>' : '') + '</div><div class="row-meta cm-1l">To ' + esc(e.to) + '</div></div>' +
          I('chevron-right', 16, 'chev') + '</a>';
      }).join('');
      body = U.box({ title: 'Sent', counter: list.length, body: rows });
    }
    return { nav: 'group-email', width: d ? 'wide' : '', body: head(ctx, 'Group email', null, action) + body, actionBar: bar, toast: st.toast };
  };

  var AUD = [
    { n: 'Actives', kind: 'Account type', size: '52 members', icon: 'users' },
    { n: 'PNMs', kind: 'Account type', size: '18 members', icon: 'users' },
    { n: 'Behind on Service', kind: 'Saved filter', size: '14 members now', icon: 'bookmark' }
  ];
  function audBox(ctx) {
    return U.box({ body: AUD.map(function (a) { return U.chosen({ lead: U.av(null, ctx.size === 'phone' ? 32 : 24, { icon: a.icon }), name: a.n, meta: a.kind + ' · ' + a.size }); }).join('') });
  }
  function audPicker(ctx) {
    var groups = [
      ['Your saved filters', [['Behind on Service', '14 members', 'bookmark', 1], ['Missing required fields', '6 members', 'bookmark', 0]]],
      ['Account types', [['Actives', '52 members', 'users', 1], ['PNMs', '18 members', 'users', 1], ['Alumni', '531 members', 'users', 0]]],
      ['Groups', [['Executive board', '9 members', 'users', 0], ['Service committee', '6 members', 'users', 0]]],
      ['Positions', [['VP Service', '1 holder', 'briefcase', 0], ['Potential New Member educator', '2 holders', 'briefcase', 0]]]
    ];
    var d = isD(ctx), sz = d ? 24 : 32, phone = ctx.size === 'phone';
    var rows = groups.map(function (g) {
      return '<div class="pick-h">' + esc(g[0]) + '</div>' + g[1].map(function (x) {
        var cb = '<span class="cb' + (x[3] ? ' on' : '') + '" role="checkbox" aria-checked="' + (x[3] ? 'true' : 'false') + '">' + (x[3] ? I('check', 16) : '') + '</span>';
        return '<div class="pick-row" role="option" aria-selected="' + (x[3] ? 'true' : 'false') + '">' + cb + U.av(null, sz, { icon: x[2] }) + '<div style="min-width:0">' + (d ? '<span class="nm">' + esc(x[0]) + '</span> <span class="t-small muted">' + esc(x[1]) + '</span>' : '<div class="nm">' + esc(x[0]) + '</div><div class="t-small muted">' + esc(x[1]) + '</div>') + '</div></div>';
      }).join('');
    }).join('');
    var ph = 'Search saved filters, account types, groups and positions';
    // Tablet and desktop (Dialog and sheet › Which overlay a tablet uses): a popover under the field, tablets with the phone's 56px rows.
    // It covers the chosen list it changes, so its pinned last line says how the audience adds up.
    if (!phone) return '<div class="popover menu open-in cm-pick' + (d ? ' pick-pop' : '') + '" role="listbox" aria-multiselectable="true"><div class="cm-pick-l">' + rows + '</div><div class="cm-pick-f" aria-live="polite">3 chosen · Covers 70 members</div></div>';
    var chosenN = '<span class="muted" style="align-self:center">3 chosen</span>', sp = '<span class="grow" style="flex:1"></span>', done = U.btn('Done', { v: 'primary', size: 'lg', act: 'rs:email-new:overlay:' });
    return SCR.sheet(ctx, { title: null, body: U.input({ icon: 'search', ph: ph, state: 'focus' }) + '<div style="margin:12px -16px 0">' + rows + '</div>', cls: 'tall', foot: chosenN + sp + done });
  }
  function emailPreview(ctx, st) {
    // "Show another member" moves to the next member in the audience.
    var AS = [['Jordan', 'Jordan Lee', 'jordan.lee@example.edu'], ['Hannah', 'Hannah Park', 'hannah.park@example.edu'], ['Maya', 'Maya Chen', 'maya.chen@example.edu']], as = AS[(+st.pv || 0) % AS.length];
    var d = ctx.size !== 'phone', none = !!st.blank, name = none ? 'Alex' : as[0];
    var kv = function (k, v) { return d ? '<div class="fact-l"><div class="k">' + k + '</div><div>' + v + '</div></div>' : '<div class="cm-kv"><div class="k t-small muted">' + k + '</div><div>' + v + '</div></div>'; };
    var mail = '<section class="box cm-mail">' + kv('From', 'APO HQ &lt;notifications@hq.aposdsu.org&gt;') + kv('Reply to', esc(SENDER.name) + ' &lt;' + esc(SENDER.email) + '&gt;') + kv('To', none ? '<span class="muted">(nobody chosen yet)</span>' : esc(as[1]) + ' &lt;' + esc(as[2]) + '&gt;') + kv('Subject', none ? '<span class="muted">(no subject yet)</span>' : esc(EMAILS[0].s)) +
      '<div class="cm-mail-b">' + msgHtml(none ? 'Hi {first name},' : MESSAGE, name) + '<div class="cm-mail-f">' + esc(SENDER.name) + (none ? ' sent this through APO HQ.' : ' sent this to Actives, PNMs and Behind on Service through APO HQ.') + ' Reply to reach Alex.</div></div></section>';
    var body = '<p class="t-small muted" style="margin-bottom:12px">' + (none ? 'Nobody is chosen yet, so this shows your own name.' : 'As ' + esc(as[1]) + ' will get it. <a href="#" class="ul" data-act="rs:email-new:pv:' + ((+st.pv || 0) + 1) + '">Show another member</a>') + '</p>' + mail;
    // Phones: as tall as its content (up to 90%), Close full width as every sheet footer.
    return SCR.modal(ctx, { title: 'Preview', body: body, cls: ctx.size === 'phone' ? (none ? '' : 'tall') : 'wide', foot: fbtn(ctx, 'Close', { act: 'rs:email-new:overlay:' }), stack: true });
  }
  function sendConfirm(ctx, st) {
    var rows = [['Actives', '52 members'], ['PNMs', '18 members'], ['Behind on Service', 'Saved filter · 14 members']];
    var aud = U.box({ body: rows.map(function (r) { return U.row({ title: esc(r[0]), meta: esc(r[1]) }); }).join('') }) + '<p class="t-small muted" style="margin-top:8px">Members in more than one are emailed once.</p>';
    var skipped = '<div style="margin-top:12px">' + U.box({ body: '<div class="row"><span class="thumb bad">' + I('circle-alert', 16) + '</span><div class="row-main"><div class="row-title">2 skipped</div><div class="row-meta">Their email bounces: Grace Liu, Noah Williams.</div></div></div>' }) + '</div>';
    var sending = st.overlay === 'sending';
    return confirm(ctx, { title: 'Send this email to 70 members?', flash: st.sendErr ? U.flash('danger', 'Couldn’t send. Try again.') : null, text: 'Each member gets their own copy with their first name filled in. Replies go to ' + esc(SENDER.email) + '.', affected: aud + skipped,
      btn: fbtn(ctx, 'Send email', { v: 'primary', act: 'rsm:email-sent:state=sending|toast=Sending to 70 members.', loading: sending, loadingText: 'Sending…' }), cancelAct: 'rs:email-new:overlay:', busy: sending });
  }
  // st.blank, st.errors, st.draft, st.discarded (just after Discard draft, with Undo), st.sendErr, st.overlay: picker | preview | confirm | sending
  S.emailNew = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), blank = !!st.blank || !!st.errors || !!st.discarded;
    var sendAct = blank ? 'rs:email-new:errors:true' : 'rs:email-new:overlay:confirm';
    var errs = st.errors ? ['Choose who gets this email.', 'Add a subject.'] : [];
    // The draft flash: a small default "Discard draft" on its right. It empties the form at once; the toast offers Undo.
    var discard = U.btn('Discard draft', { size: 'sm', cls: 'cm-fbtn', act: 'rsm:email-new:discarded=true|draft=' });
    var flashes = (st.draft ? '<div class="flash info cm-draft" role="status">' + I('info', 16) + '<div class="f-main"><div>Picking up where you left off.</div></div>' + discard + '</div><div style="height:16px"></div>' : '') +
      (errs.length > 1 ? U.flash('danger', 'Fix ' + errs.length + ' problems before sending.', '<a href="#" class="ul">Choose who gets this email.</a><br><a href="#" class="ul">Add a subject.</a>') + '<div style="height:16px"></div>' : '');
    var to = '<div class="field"><div class="f-label"><span>To</span></div><div class="f-hint">Saved filters are counted again when you send.</div><div class="cm-to" data-act="rs:email-new:overlay:' + (st.overlay === 'picker' ? '' : 'picker') + '">' +
      U.input({ icon: 'search', ph: 'Search saved filters, account types, groups and positions', state: st.overlay === 'picker' ? 'focus' : (st.errors ? 'error' : '') }) + (st.overlay === 'picker' && ctx.size !== 'phone' ? audPicker(ctx) : '') + '</div>' +
      (st.errors ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose who gets this email.</span></div>' : '') +
      (blank ? '' : '<div style="margin-top:8px">' + audBox(ctx) + '</div><p class="t-small muted" style="margin-top:8px">Covers 70 members. 2 will be skipped because their email bounces.</p>') + '</div>';
    var subject = U.field({ label: 'Subject', inp: { value: blank ? '' : EMAILS[0].s, state: st.errors ? 'error' : '' }, err: st.errors ? 'Add a subject.' : null });
    // The field's toolbar ends the field, so "Insert first name" sits under the line being written (above the keyboard on phones).
    // It puts {first name} where the cursor is: the demo's cursor rests at the end of the message.
    var tb = '<div class="cm-tb">' + U.btn('Insert first name', { size: 'sm', icon: 'braces', act: 'rs:email-new:ins:' + ((+st.ins || 0) + 1) }) + '</div>';
    var insd = new Array((+st.ins || 0) + 1).join(' {first name}');
    var message = '<div class="field"><div class="f-label"><span>Message</span></div><div class="f-hint">Plain text. A blank line starts a paragraph. {first name} becomes each member’s first name.</div>' +
      '<div class="cm-msgbox' + (st.braceErr ? ' error' : '') + '"><div class="ta cm-ta">' + esc((blank ? 'Hi {first name},\n\n' : st.braceErr ? MESSAGE.replace('\n\nAlex', '\n\nThanks, {name}') : MESSAGE) + insd) + '</div>' + tb + '</div>' + (st.braceErr ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>HQ only fills in {first name}. Change or remove {name}.</span></div>' : '') + '</div>';
    var from = '<div style="margin-top:16px">' + U.box({ body: U.fact('mail', 'From APO HQ', 'notifications@hq.aposdsu.org') + U.fact('reply', 'Replies go to you', esc(SENDER.email), { second2: '<a href="#" class="ul" data-go="profile-edit">Change it in your profile</a>' }) }) + '</div>';
    var buttons = d ? '<div class="btn-row" style="margin-top:32px">' + U.btn('Send', { v: 'primary', act: sendAct }) + U.btn('Preview', { icon: 'eye', act: 'rs:email-new:overlay:preview' }) + U.btn('Cancel', { v: 'invisible', go: 'group-email' }) + '</div>' : '';
    var overlay = st.overlay === 'picker' && !d ? audPicker(ctx) : st.overlay === 'preview' ? emailPreview(ctx, st) : st.overlay === 'confirm' || st.overlay === 'sending' ? sendConfirm(ctx, st) : '';
    return { nav: 'group-email', back: 'Group email', width: 'form', body: head(ctx, 'New email') + flashes + '<div class="form">' + to + subject + message + from + buttons + '</div>',
      actionBar: U.btn('Send', { v: 'primary', size: 'bar', cls: 'grow', act: sendAct }) + U.btn('Preview', { size: 'bar', icon: 'eye', act: 'rs:email-new:overlay:preview' }), overlay: overlay,
      toast: st.discarded ? U.toast('Draft discarded.', 'ok', 'Undo') : st.toast };
  };

  // st.state: sent | sending | limit | nogmail ; st.noskip ; st.loading
  S.emailSent = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), two = ctx.size !== 'phone', s = st.state || 'sent', sending = s !== 'sent', e = EMAILS[0];
    var sub = '<div class="t-small muted" style="margin-top:4px">Sent by <b style="color:var(--fg-default)">' + esc(SENDER.name) + '</b> · Mon, Mar 15 at 4:12 PM</div>';
    var lbl = '<div class="labels" style="margin-top:8px">' + (sending ? U.lbl('attention', 'Sending') : U.lbl('success', 'Sent')) + '</div>';
    var flash = s === 'limit' ? U.flash('attention', 'Gmail’s daily limit was reached.', 'HQ sends the other 28 tomorrow from 8:00 AM. Nobody gets a second copy.')
      : s === 'nogmail' ? U.flash('attention', 'HQ can’t reach Gmail right now.', 'It keeps trying and sends the rest once the Google connection works again. Admins see this on the System page.') : '';
    var sentFact = sending
      ? '<div class="fact">' + I('send', 16) + '<div class="fv"><div class="tnum">40 of 68 sent</div><div class="pbar thin" role="progressbar" aria-label="40 of 68 sent" aria-valuenow="40" aria-valuemin="0" aria-valuemax="68"><i style="width:59%"></i></div><div class="f2" style="margin-top:8px">You can leave this page. Sending carries on.</div></div></div>'
      : U.fact('send', st.noskip ? '70 sent' : '68 sent', st.noskip ? null : '2 skipped', { bad: true });
    var facts = U.box({ body: U.fact('users', 'To ' + esc(e.to), '70 members') + sentFact + U.fact('reply', 'Replies go to ' + esc(SENDER.email)) }) +
      '<p class="t-small muted" style="margin-top:8px">Addresses that bounce after sending are marked in Members and invitations within the hour.</p>';
    var msg = '<h2 class="t-section section-h">Message</h2>' + U.box({ body: '<div class="cm-msg">' + esc(MESSAGE) + '</div>' });
    var skipped = st.noskip ? '' : '<div style="margin-top:24px">' + U.box({ title: 'Skipped', counter: 2, body: '<div class="row t-small muted" style="display:block">Their email bounces, so HQ didn’t send to them. Once their address is corrected, email them yourself.</div>' +
      // The label shares the name's line; the address gets the row's full width under it and breaks anywhere rather than being cut.
      ['gl', 'nw'].map(function (id) { var m = D.member(id); return '<div class="row">' + U.av(m, d ? 32 : 40) + '<div class="row-main"><div class="cm-etitle"><div class="row-title">' + esc(U.name(m)) + '</div>' + U.lbl('danger', 'Email bounces') + '</div><div class="row-meta cm-addr">' + esc(m.email.replace('.edu', id === 'gl' ? '' : '.ed')) + '</div></div></div>'; }).join('') +
      '<a class="row row-link" href="#" data-act="rsm:members:tab=members|qBounce=true|qMissing=false|qNever=false|q2fa=false|frows="><div class="row-main"><div class="row-title" style="font-weight:400;color:var(--link)">Correct them in Members and invitations</div></div>' + I('chevron-right', 16, 'chev') + '</a>' }) + '</div>';
    var title = '<h1 class="t-page">' + esc(e.s) + '</h1>';
    var body;
    if (st.loading) {
      var skMain = '<span class="skel" style="display:block;width:70%;height:20px"></span><div style="margin-top:16px">' + U.box({ body: U.skelRows(3) }) + '</div>';
      // Tablet and desktop: the loaded page's two columns, a facts skeleton on the right, so nothing narrows when it loads.
      body = two ? '<div class="detail"><div>' + skMain + '<div style="margin-top:24px">' + U.box({ body: U.skelRows(3) }) + '</div></div><div class="side">' + U.box({ body: U.skelRows(3) }) + '</div></div>' : skMain;
    }
    else if (two) body = '<div class="detail"><div>' + title + sub + lbl + (flash ? '<div style="margin-top:16px">' + flash + '</div>' : '') + msg + skipped + '</div><div class="side">' + facts + '</div></div>';
    else body = title + sub + lbl + (flash ? '<div style="margin-top:16px">' + flash + '</div>' : '') + '<div style="margin-top:16px">' + facts + '</div>' + msg + skipped;
    var toast = st.toast === 'sending' ? U.toast('Sending to 70 members.') : st.toast;
    return { nav: 'group-email', back: 'Group email', body: body, toast: toast };
  };

  /* ================= Shared files ================= */
  var KIND = { doc: ['Google Doc', 'file-text'], sheet: ['Google Sheet', 'file-spreadsheet'], slides: ['Google Slides', 'presentation'], pdf: ['PDF', 'file'], image: ['Image', 'image'], other: ['File', 'file'] };
  var FILES = [
    { id: 'f1', name: 'Rush week schedule', drive: 'Rush_schedule_FINAL_v3', kind: 'doc', added: 'Mar 12', by: 'pr', updated: 'Mar 14' },
    { id: 'f2', name: 'Spring 2027 budget', kind: 'sheet', added: 'Mar 9', by: 'mc', updated: 'Mar 13' },
    { id: 'f7', name: 'Rush week poster', kind: 'image', added: 'Mar 5', by: 'hp', updated: 'Mar 5' },
    { id: 'f4', name: 'Chapter retreat slides', kind: 'slides', added: 'Feb 20', by: 'df', updated: 'Mar 1' },
    { id: 'f3', name: 'Potential New Member handbook', kind: 'pdf', added: 'Feb 2', by: 'am', updated: 'Jan 28' },
    { id: 'f5', name: 'Service partner contacts', kind: 'sheet', added: 'Jan 30', by: 'ak', updated: 'Mar 10', gone: true },
    { id: 'f6', name: 'Bylaws', kind: 'pdf', added: 'Jan 18', by: 'df', updated: 'Jan 18' }
  ];
  // Opening a file opens it in Google, in a new tab (Shared files › Opening a file); the demo says so instead.
  var DRIVE = ' data-act="toast:Opens in Google Drive."';
  var GONE_LINE = 'Google can’t open it anymore. Fix its sharing in Drive, or remove it.';
  function sq(kind, size, bad) { return '<span class="thumb' + (bad ? ' bad' : '') + '"' + (size === 32 ? ' style="width:32px;height:32px"' : '') + '>' + I(bad ? 'circle-alert' : KIND[kind][1], 16) + '</span>'; }
  // A file uploaded through HQ (Shared files › Uploading a file). st.uploaded: true (just now) | 'earlier' (Mar 5, for the new-version frames)
  function upFile(st) { var early = st.uploaded === 'earlier'; return { id: 'fu', name: 'Spring formal flyer', kind: 'pdf', added: early ? 'Mar 5' : 'Mar 15', by: D.me, updated: early && !st.newver ? 'Mar 5' : 'Mar 15', uploaded: true }; }
  var OPEN = null; // the files menu open while S.files draws (tablet and desktop draw it under its trigger)
  function menuOpen(ctx, f) { return ctx.size !== 'phone' && ((OPEN === 'rowmenu' && f.name === 'Rush week schedule') || (OPEN === 'gonemenu' && f.gone) || (OPEN === 'upmenu' && f.uploaded)); }
  function more(ctx, f, act) {
    var b = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + f.name, size: isD(ctx) ? 'md' : 'lg', act: act || (f.uploaded ? 'rs:files:overlay:upmenu' : 'rs:files:overlay:rowmenu'), cls: 'cm-more' });
    return menuOpen(ctx, f) ? anchor(b, rowMenu(ctx, !!f.gone, !!f.uploaded), { cls: 'cm-more' }) : b;
  }
  function fileRow(ctx, f, manage, hl) {
    var meta = f.gone ? '<div class="row-meta cm-gone">' + U.lbl('danger', 'No longer available') + '<span>Added by ' + who(f.by) + ', ' + esc(f.added) + '</span></div>' + (manage ? '<div class="row-meta">' + GONE_LINE + '</div>' : '')
      : '<div class="row-meta">' + KIND[f.kind][0] + ' · Updated ' + esc(f.updated) + '</div><div class="row-meta">Added by ' + who(f.by) + ', ' + esc(f.added) + '</div>';
    var tag = f.gone || menuOpen(ctx, f) ? 'div' : 'a'; // no link inside a link while its menu is open
    // With a "…" the row ends with it alone: the external-link glyph goes, and the accessible name still says it opens in Drive.
    return '<' + tag + ' class="row' + (f.gone ? '' : ' row-link') + (hl ? ' is-hover' : '') + '"' + (f.gone ? '' : ' href="#" aria-label="' + esc(f.name) + ', ' + KIND[f.kind][0] + ', opens in Google Drive"' + DRIVE) + '>' + sq(f.kind, 40, f.gone) +
      '<div class="row-main"><div class="row-title cm-2l">' + esc(f.name) + '</div>' + meta + '</div>' + (f.gone || manage ? '' : I('external-link', 16, 'chev')) + (manage ? more(ctx, f, f.gone ? 'rs:files:overlay:gonemenu' : null) : '') + '</' + tag + '>';
  }
  function fileTable(ctx, files, manage) {
    var th = '<thead><tr><th><button class="sort" type="button">Name ' + I('arrow-up-down', 16) + '</button></th><th>Kind</th><th>Added by</th><th><button class="sort on" type="button">Added ' + I('arrow-down', 16) + '</button></th><th><button class="sort" type="button">Last updated ' + I('arrow-up-down', 16) + '</button></th>' + (manage ? '<th style="width:44px"><span class="sr-only">Actions</span></th>' : '') + '</tr></thead>';
    var tr = files.map(function (f) {
      return '<tr><td><span class="who cm-name">' + I(f.gone ? 'circle-alert' : KIND[f.kind][1], 16, f.gone ? 'cm-bad' : 'muted') + (f.gone ? '<span>' + esc(f.name) + '</span>' : '<a href="#" class="strong"' + DRIVE + '>' + esc(f.name) + '<span class="sr-only">, opens in Google Drive</span></a>') + '</span></td><td class="nw">' + KIND[f.kind][0] + '</td><td class="nw"><span class="who">' + U.av(D.member(f.by), 24) + who(f.by) + '</span></td><td class="nw tnum">' + esc(f.added) + '</td><td class="nw">' + (f.gone ? U.lbl('danger', 'No longer available') : '<span class="tnum">' + esc(f.updated) + '</span>') + '</td>' + (manage ? '<td style="padding:6px 8px">' + more(ctx, f, f.gone ? 'rs:files:overlay:gonemenu' : null) + '</td>' : '') + '</tr>';
    }).join('');
    return '<div class="tbl-wrap"><table class="tbl">' + th + '<tbody>' + tr + '</tbody></table></div>';
  }
  function fileTiles(ctx, files, manage) {
    return '<div class="grid-tiles">' + files.map(function (f) {
      return '<div class="tile" tabindex="0"' + (f.gone ? '' : ' role="link" aria-label="' + esc(f.name) + ', ' + KIND[f.kind][0] + ', opens in Google Drive"' + DRIVE) + '><div class="tile-prev' + (f.gone ? ' cm-tile-bad' : '') + '">' + I(f.gone ? 'circle-alert' : KIND[f.kind][1], 32) + '</div><div class="tile-foot"><div style="flex:1;min-width:0"><div class="nm">' + esc(f.name) + '</div>' +
        (f.gone ? '<div style="margin-top:4px">' + U.lbl('danger', 'No longer available') + '</div>' : '<div class="t-small muted">Updated ' + esc(f.updated) + '</div>') + '</div>' + (manage ? more(ctx, f, f.gone ? 'rs:files:overlay:gonemenu' : null) : '') + '</div></div>';
    }).join('') + '</div>';
  }
  function skelTiles() { var s = ''; for (var i = 0; i < 4; i++) s += '<div class="tile"><div class="tile-prev"></div><div style="padding:8px"><span class="skel" style="display:block;width:80%"></span><span class="skel" style="display:block;width:45%;margin-top:8px"></span></div></div>'; return '<div class="grid-tiles">' + s + '</div>'; }

  // The dialog HQ shows after Google's picker: the file, then the checks. Used by shared files and minutes.
  function checkRow(c) {
    var ic = c[0] === 'ok' ? I('check', 16, 'cm-ok') : c[0] === 'bad' ? I('circle-alert', 16, 'cm-bad') : '';
    return '<div class="cm-check">' + ic + '<div><div>' + c[1] + '</div>' + (c[2] ? '<div class="t-small muted">' + c[2] + '</div>' : '') + '</div></div>';
  }
  function checkDialog(ctx, o) {
    var fileR = '<div class="cm-file">' + sq(o.kind, 40) + '<div class="row-main"><div class="row-title cm-2l">' + esc(o.name) + '</div><div class="row-meta">' + KIND[o.kind][0] + '</div></div></div>';
    var mid;
    if (o.flash) mid = o.flash;
    else if (o.checking) mid = '<div class="cm-checks" aria-busy="true"><div class="cm-check"><span class="skel" style="width:16px;height:16px;border-radius:50%"></span><span class="skel" style="width:70%"></span></div><div class="cm-check"><span class="skel" style="width:16px;height:16px;border-radius:50%"></span><span class="skel" style="width:55%"></span></div><div class="cm-check"><span class="skel" style="width:16px;height:16px;border-radius:50%"></span><span class="skel" style="width:62%"></span></div></div>';
    else mid = '<div class="cm-checks">' + o.checks.map(checkRow).join('') + '</div>';
    var body = fileR + '<div style="margin-top:16px">' + mid + '</div>' + (o.extra || '');
    var primary = o.primary ? fbtn(ctx, o.primary, { v: o.primaryV || 'primary', act: o.primaryAct, disabled: o.checking, loading: o.saving, loadingText: o.savingText }) : '';
    var cancel = fbtn(ctx, o.cancel || 'Cancel', { act: o.cancelAct || 'close-overlay' });
    var other = o.other ? fbtn(ctx, o.other, { act: o.otherAct }) : '';
    // Link sharing is fixed in Drive, so its button comes first on phones and last (rightmost) on tablet and desktop.
    var drive = o.drive ? fbtn(ctx, 'Open in Google Drive', { icon: 'external-link', act: 'toast:Opens in Google Drive.' }) : '';
    var buttons = isD(ctx) ? cancel + other + drive + primary : primary + drive + other + cancel;
    return SCR.modal(ctx, { title: o.title, body: body, foot: buttons, stack: true });
  }
  var ACCOUNT_OK = ['ok', 'From leadership@aposdsu.org, a position account you hold'];
  var OWNER_OK = ['ok', 'Owned by aposdsu.org'];
  var LINK_OK = ['ok', 'Anyone with the link can open it'];
  var LINK_ON = ['ok', 'Anyone with the link can open it', 'Turned on by HQ.'];
  function TURN_ON(r) { return r === 'files' ? 'seq:rs:files:check:linking~900~rs:files:check:linked' : 'seq:rs:meeting:mcheck:turning~900~rs:meeting:mcheck:turned'; }
  var FAILS = {
    accountmulti: [['bad', 'Picked as treasurer@aposdsu.org', 'That isn’t the account of a position you hold. Pick again, signed in to Google as secretary@aposdsu.org or service@aposdsu.org.']],
    account: [['bad', 'Picked as treasurer@aposdsu.org', 'That isn’t the account of a position you hold. Pick again, signed in to Google as leadership@aposdsu.org.']],
    owner: [ACCOUNT_OK, ['bad', 'Owned by marcus.brown@gmail.com, outside aposdsu.org', 'Shared files must live in the chapter’s Drive. Move it to a chapter shared drive, or make a copy in leadership@aposdsu.org’s Drive, then pick that.']],
    link: [ACCOUNT_OK, OWNER_OK, ['bad', 'Only people given access can open it', 'HQ can turn it on for you, or you can do it in Google Drive.']],
    cantread: [ACCOUNT_OK, OWNER_OK, ['bad', 'You can’t see who this file is shared with', 'Ask its owner, Marcus Brown, to set General access to “Anyone with the link”.']],
    trash: [ACCOUNT_OK, ['bad', 'This file is in the trash', 'Restore it in Google Drive, then pick it again.']]
  };
  function addDialog(ctx, st) {
    var c = st.check || 'ok', o = { title: 'Add to shared files', name: 'Rush week schedule', kind: 'doc' };
    if (c === 'checking') { o.checking = true; o.primary = 'Add file'; }
    else if (c === 'link' || c === 'linking') {
      // Link sharing: HQ turns it on itself (Kingsley, 2026-12-08). "Turning on…", then the check turns green.
      o.checks = FAILS.link; o.primary = 'Turn on link sharing'; o.primaryAct = TURN_ON('files'); o.saving = c === 'linking'; o.savingText = 'Turning on…';
      o.other = 'Pick another file'; o.otherAct = 'rs:files:overlay:google';
    } else if (c === 'ok' || c === 'adding' || c === 'linked') {
      o.checks = [ACCOUNT_OK, OWNER_OK, c === 'linked' ? LINK_ON : LINK_OK];
      // Phones start focus on the sheet's title, so the keyboard doesn't cover the checks.
      o.extra = '<div style="margin-top:16px">' + U.field({ label: 'Name in HQ', hint: 'Only changes the name in HQ. The file in Drive keeps its name.', inp: { value: 'Rush week schedule', state: ctx.size === 'phone' ? '' : 'focus' } }) + '</div><p class="t-small muted" style="margin-top:16px">Every member gets a notification.</p>';
      o.primary = 'Add file'; o.primaryAct = 'rsm:files:overlay=|added=true|toast=Added Rush week schedule. Members were notified.'; o.saving = c === 'adding'; o.savingText = 'Adding…';
    } else if (c === 'already') {
      o.flash = U.flash('info', 'Rush week schedule is already in shared files.', 'Added by Priya Raman on Mar 12. <a href="#" class="ul" data-act="rs:files:overlay:">Show it</a>');
      o.other = 'Pick another file'; o.otherAct = 'rs:files:overlay:google';
    } else if (c === 'gdown') {
      o.flash = U.flash('danger', 'Google didn’t answer. Try again in a minute.'); o.other = 'Try again'; o.otherAct = 'rs:files:check:checking';
    } else if (c === 'refused') {
      o.flash = U.flash('danger', 'You can’t add files right now.', 'Ask an admin if you think you should.'); o.cancel = 'Close';
    } else { o.checks = FAILS[c]; o.other = 'Pick another file'; o.otherAct = 'rs:files:overlay:google'; }
    return checkDialog(ctx, o);
  }
  // Google's own screen stands here. Not drawn: DESIGN.md › Shared files › Don't.
  // The demo can pick a file that passes every check, or one only people given access can open (HQ turns link sharing on).
  function googleStandIn(ctx, title, r) {
    var m = r === 'meeting', pick = function (c) { return m ? 'rsm:meeting:overlay=mcheck|mcheck=' + c : 'rsm:files:overlay=check|check=' + c; };
    return '<div class="backdrop"></div><div class="cm-google open-in" role="img" aria-label="Google’s own screen opens here"><div class="nd"><div class="t-section" style="color:var(--fg-default)">Google’s file picker</div><p style="margin-top:8px">Google’s own screen opens here, titled “' + esc(title) + '”. HQ draws nothing of its own while it’s open.</p><div class="btn-row" style="justify-content:center;margin-top:16px">' +
      U.btn('Demo: pick a file', { act: pick('ok') }) + U.btn('Demo: pick one only some can open', { act: pick('link') }) + U.btn('Demo: close it', { act: m ? 'rs:meeting:overlay:' : 'rs:files:overlay:' }) + '</div></div></div>';
  }
  function rowMenu(ctx, gone, up) {
    // An uploaded file's menu starts with "Upload a new version…": the file chooser (the demo skips it), then the upload dialog.
    var items = (gone ? '<a href="#" class="menu-item"' + DRIVE + '>' + I('external-link', 16) + 'Open in Google Drive</a><div class="menu-div"></div>' : '') +
      (up ? '<a href="#" class="menu-item" data-act="fup:ver">' + I('upload', 16) + 'Upload a new version…</a>' : '') +
      '<a href="#" class="menu-item" data-act="rs:files:overlay:' + (up ? 'renameup' : 'rename') + '">' + I('pencil', 16) + 'Rename…</a><div class="menu-div"></div><a href="#" class="menu-item danger" data-act="rs:files:overlay:' + (up ? 'removeup' : 'remove') + '">' + I('trash-2', 16) + 'Remove…</a>';
    var name = gone ? 'Service partner contacts' : up ? 'Spring formal flyer' : 'Rush week schedule';
    if (ctx.size === 'phone') return SCR.sheet(ctx, { title: name, body: '<div class="more-list">' + items + '</div>' });
    return pop(items, { right: true });
  }
  function addAsMenu(ctx) {
    var items = [['Secretary', 'secretary@aposdsu.org'], ['VP Service', 'service@aposdsu.org']].map(function (x) { return '<a href="#" class="menu-item cm-2line" data-act="rs:files:overlay:google"><div><div>' + x[0] + '</div><div class="t-small muted">' + x[1] + '</div></div></a>'; }).join('');
    if (ctx.size === 'phone') return SCR.sheet(ctx, { title: 'Add from Google Drive', body: '<p class="t-small muted" style="margin-bottom:8px">Sign in to Google as the position’s account.</p><div class="more-list">' + items + '</div>' });
    return pop(items, { right: true, w: 264 });
  }
  function filterSheet(ctx) {
    var body = U.field({ label: 'Kind', inp: { value: 'Any kind', select: true } }) + U.field({ label: 'Added by', inp: { value: 'Anyone', select: true } }) + '<div style="margin-top:16px">' + U.check(true, 'Only files that no longer open') + '</div>';
    // Tablets: the 360px popover under the button; filters apply as they change, and "Clear all" is a link at its bottom.
    if (ctx.size !== 'phone') return '<div class="popover open-in cm-r cm-fpop" role="dialog" aria-label="Filter files">' + body + '<div class="cm-fpop-f"><a href="#" data-act="rsm:files:filter=|overlay=">Clear all</a></div></div>';
    var clear = U.btn('Clear all', { v: 'invisible', size: 'lg', act: 'rs:files:filter:' }), show = U.btn('Show 1 file', { v: 'primary', size: 'lg', act: 'rsm:files:filter=true|overlay=' });
    return SCR.sheet(ctx, { title: 'Filter files', body: body, foot: ctx.size === 'phone' ? clear + '<span style="flex:1"></span>' + show : show + clear });
  }
  function sortMenu(ctx) {
    // Choosing the checked item again reverses it; the arrow after it says which way it runs.
    var items = [['Name', 0], ['Date added', 1], ['Last updated', 0]].map(function (x) { return '<a href="#" class="menu-item" role="menuitemradio" aria-checked="' + !!x[1] + '" data-act="rs:files:overlay:"' + (x[1] ? ' aria-label="Date added, newest first"' : '') + '><span style="width:16px;display:inline-flex">' + (x[1] ? I('check', 16) : '') + '</span>' + x[0] + (x[1] ? I('arrow-down', 16, 'cm-dir') : '') + '</a>'; }).join('');
    if (ctx.size === 'phone') return SCR.sheet(ctx, { title: 'Sort files', body: '<div class="more-list">' + items + '</div>' });
    return pop(items, { right: true });
  }
  // st.role: manager | multi | noaccount | member ; st.view: list | grid (or 0/1) ; st.empty ; st.loading ; st.failed ; st.q ; st.filter ; st.nomatch
  // st.overlay: addas | google | check | rowmenu | gonemenu | rename | remove | filter | sort ; st.check: checking | ok | adding | account | owner | link | cantread | trash | already | gdown | refused
  // st.opening ; st.added ; st.blocked
  S.files = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), role = st.role || 'manager', canAdd = role === 'manager' || role === 'multi', manage = role !== 'member';
    var view = st.view === 'grid' || st.view === 1 || st.view === '1' ? 'grid' : 'list';
    var addAct = role === 'multi' ? 'rs:files:overlay:addas' : 'rs:files:overlay:google';
    var inl = ctx.size !== 'phone';
    // Tablet and desktop: "Add from Google Drive" (default) then the green "Upload file", 8px apart, on the title line.
    // Phones: the two share one row under the title as default buttons, "Upload" and "From Google Drive".
    // Without a position account, only "Upload file" (full width on phones), and no line asking for one.
    // Phones drop the icons: half of a 390px phone holds "From Google Drive" only as text.
    var addBtn = canAdd ? U.btn(inl ? 'Add from Google Drive' : 'From Google Drive', { size: 'lg', icon: inl ? 'plus' : null, act: addAct, loading: !!st.opening, loadingText: inl ? 'Opening Google Drive…' : 'Opening…' }) : '';
    var upBtn = manage ? U.btn(inl || !canAdd ? 'Upload file' : 'Upload', { v: inl ? 'primary' : null, size: 'lg', icon: inl || !canAdd ? 'upload' : null, full: !inl && !canAdd, act: 'fup:' }) : '';
    OPEN = st.overlay;
    if (addBtn && inl && st.overlay === 'addas') addBtn = anchor(addBtn, addAsMenu(ctx));
    var acts = manage ? '<div class="ph-acts">' + addBtn + upBtn + '</div>' : '';
    var header = head(ctx, 'Shared files', null, inl ? acts : '') + (!inl && manage ? '<div style="margin:-4px 0 16px">' + (canAdd ? '<div class="cm-hrow">' + upBtn + addBtn + '</div>' : upBtn) + '</div>' : '');
    var DD = { fkind: ['Any kind', 'Google Docs', 'Google Sheets', 'Google Slides', 'PDFs', 'Images', 'Other files'], fby: ['Anyone'].concat(FILES.map(function (f) { return U.name(D.member(f.by)); }).filter(function (n, i, a) { return a.indexOf(n) === i; })), fst: ['Any', 'Opens', 'No longer available'] };
    var KIND_AT = ['', 'doc', 'sheet', 'slides', 'pdf', 'image', 'other'];
    var ddAt = function (k) { return k === 'fst' && st.filter ? 2 : +String(st[k] || '0').replace(':', '') || 0; };
    var stAt = ddAt('fst'), stGone = stAt === 2, fk = ddAt('fkind'), fb = ddAt('fby');
    var files = FILES.filter(function (f) { return (!stAt || stGone === !!f.gone) && (!fk || f.kind === KIND_AT[fk]) && (!fb || U.name(D.member(f.by)) === DD.fby[fb]); });
    var fEmpty = !!st.filterEmpty || !files.length; // the catalogue's frame, or filters that leave nothing
    if (st.added) files = [{ id: 'fn', name: 'Rush week schedule', kind: 'doc', added: 'Mar 15', by: D.me, updated: 'Mar 14' }].concat(FILES.slice(1));
    if (st.uploaded && !stGone && (!fk || fk === 4) && (!fb || DD.fby[fb] === U.name(ME()))) files = [upFile(st)].concat(files); // newest first
    // Desktop: Kind, Added by and Status are menus of choices under their buttons; a choice filters the table and adds its chip.
    var dd = function (t, k) {
      var open = st.dd === k, cur = ddAt(k), on = cur > 0;
      var b = '<button type="button" class="btn" aria-haspopup="listbox" aria-expanded="' + open + '" data-act="rs:files:dd:' + (open ? '' : k) + '"><span class="lt">' + esc(t) + '</span>' + (on ? U.counter(1) : '') + I('chevron-down', 16) + '</button>';
      return '<span class="sel-anchor">' + b + (open ? '<div class="popover menu open-in sel-menu" role="listbox" aria-label="' + esc(t) + '">' + U.selectItems({ options: DD[k], cur: DD[k][cur], pick: 'rsm:files:dd=|' + (k === 'fst' ? 'filter=false|fst=' : k + '=') }) + '</div>' : '') + '</span>';
    };
    var search = U.input({ icon: 'search', ph: 'Search files', value: st.q || '', clear: !!st.q });
    var row = '<div class="searchrow' + (d ? ' cm-sr' : '') + '">' + search + (d ? dd('Kind', 'fkind') + dd('Added by', 'fby') + dd('Status', 'fst') : '') + (function () { var ph = ctx.size === 'phone', sb = U.btn(ph ? '' : 'Sort', { icon: 'arrow-up-down', v: ph ? 'icon' : null, aria: ph ? 'Sort' : null, size: d ? null : 'lg', cls: ph ? 'cm-ib' : '', act: 'rs:files:overlay:sort' }); return inl && st.overlay === 'sort' ? anchor(sb, sortMenu(ctx)) : sb; })() +
      (d ? '' : (function () { var fb = '<button type="button" class="btn lg" data-act="rs:files:overlay:filter">' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (st.filter ? U.counter(1) : '') + '</button>'; return inl && st.overlay === 'filter' ? anchor(fb, filterSheet(ctx)) : fb; })()) + '</div>';
    var CLEAR = 'rsm:files:filter=false|filterEmpty=false|fst=|fkind=|fby=|dd=';
    var chip = function (k, label, val, act) { return '<button type="button" class="chip" aria-label="Remove filter: ' + label + ' is ' + esc(val) + '" data-act="' + act + '">' + label + ' <b>' + esc(val) + '</b>' + I('x', 16) + '</button>'; };
    var chipL = (fk ? chip('fkind', 'Kind', DD.fkind[fk], 'rsm:files:fkind=|filterEmpty=false') : '') + (fb ? chip('fby', 'Added by', DD.fby[fb], 'rsm:files:fby=|filterEmpty=false') : '') + (stAt || st.filterEmpty ? chip('fst', 'Status', DD.fst[stAt || 2], 'rsm:files:filter=false|fst=|filterEmpty=false') : '');
    var chips = chipL ? '<div class="chips">' + chipL + '<a href="#" data-act="' + CLEAR + '">Clear filters</a></div>' : '';
    var sw = U.segs([['List', 'list'], ['Large icons', 'layout-grid']], view === 'grid' ? 1 : 0, { icons: true, aria: 'View', act: 'rs:files:view' });
    var inner;
    if (st.failed) return { nav: 'files', body: header + U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' }) };
    if (st.empty) {
      inner = U.empty({ icon: 'folder', title: 'No shared files yet', text: canAdd ? 'Files the chapter needs, like schedules and handbooks, live here.' : 'Files your officers share show up here.' }); // the header's button is right above
      return { nav: 'files', width: d ? 'wide' : '', body: header + U.box({ body: inner }), overlay: overlayFor(ctx, st), toast: st.toast };
    }
    if (st.loading) inner = view === 'grid' ? skelTiles() : d ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Kind</th><th>Added by</th><th>Added</th><th>Last updated</th></tr></thead></table></div>' + U.skelRows(5) : U.skelRows(3);
    else if (fEmpty) inner = U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: bsz(ctx), act: CLEAR }) });
    else if (st.nomatch) inner = U.empty({ icon: 'search', title: 'No files match “' + esc(st.q || 'minutes') + '”.', btn: U.btn('Clear search', { size: bsz(ctx), act: 'rs:files:nomatch:false' }) });
    else if (view === 'grid') inner = fileTiles(ctx, files, manage);
    else if (d) inner = fileTable(ctx, files, manage);
    else inner = files.map(function (f, i) { return fileRow(ctx, f, manage, false); }).join('');
    var box = U.box({ cls: inl && (st.overlay === 'rowmenu' || st.overlay === 'gonemenu' || st.overlay === 'upmenu') ? 'cm-open' : '', head: '<h2 class="t-section">Files</h2>' + U.counter(st.loading ? '–' : st.nomatch || fEmpty ? 0 : files.length), aside: '<span>Date added</span>' + sw, body: inner });
    var toast = st.addedToast ? U.toast('Added Rush week schedule. Members were notified.') : st.upToast ? U.toast(st.upToast === 'updated' ? 'Updated. The link stays the same.' : 'Added Spring formal flyer. Members were notified.') : st.blocked ? U.toast('Your browser blocked Google’s sign-in window. Allow pop-ups for this site, then try again.', 'error') : st.toast;
    return { nav: 'files', width: d ? 'wide' : '', body: header + row + chips + box, overlay: overlayFor(ctx, st), toast: toast };
  };
  // Renaming is the whole task, so its phone sheet keeps focus in the field: drawn with the keyboard up (Dialog and sheet › With the keyboard up).
  function kbd(ctx, html) { return ctx.size === 'phone' ? html + '<div class="cm-kb" aria-hidden="true">Keyboard</div>' : html; }
  function renameDialog(ctx, st, name, drive) {
    return kbd(ctx, SCR.modal(ctx, { cls: ctx.size === 'phone' ? 'cm-kbd' : '', title: 'Rename file', body: U.field({ label: 'Name in HQ', inp: { value: st.renameErr ? '' : name, state: st.renameErr ? 'error' : 'focus' }, err: st.renameErr ? 'Give the file a name.' : null }) + '<p class="t-small muted" style="margin-top:8px">Name in Drive: ' + esc(drive) + '</p>', foot: foot(ctx, fbtn(ctx, 'Save', { v: 'primary', act: 'rsm:files:overlay=|toast=Renamed.' }), fbtn(ctx, 'Cancel', { act: 'rs:files:overlay:' })), stack: true }));
  }
  // "Upload to shared files" (Shared files › Uploading a file): 480px on tablet and desktop, a sheet on phones. The demo skips the
  // device's file chooser and opens this at once. st.up: progress | done | adding | big | kind | stopped | gdown | nosetup ; st.pct ; st.ver (a new version)
  function uploadDialog(ctx, st) {
    var u = st.up || 'progress', ver = !!st.ver, pct = st.pct == null || st.pct === '' ? (u === 'progress' ? 45 : 100) : Math.max(0, Math.min(100, +st.pct));
    var file = u === 'big' ? ['pdf', 'Spring_formal_flyer.pdf', 'PDF · 64 MB'] : u === 'kind' ? ['other', 'Spring_formal_flyer.key', 'File · 3.1 MB'] : ['pdf', 'Spring_formal_flyer.pdf', 'PDF · 2.4 MB'];
    var fileR = '<div class="cm-file">' + sq(file[0], 40) + '<div class="row-main"><div class="row-title cm-2l">' + esc(file[1]) + '</div><div class="row-meta">' + esc(file[2]) + '</div></div></div>';
    var again = 'fup:' + (ver ? 'ver' : ''), close = 'rsm:files:overlay=|up=|pct=';
    var PROB = {
      big: ['Spring_formal_flyer.pdf is 64 MB. Files can be up to 50 MB.', 'Choose another file', again],
      kind: ['HQ takes PDFs, images, and Word, Excel and PowerPoint files.', 'Choose another file', again],
      stopped: ['The upload stopped. Try again.', 'Try again', 'fup:resume'],
      gdown: ['Google didn’t answer. Try again in a minute.', 'Try again', again],
      nosetup: ['Uploads aren’t set up yet. Ask the system admin to choose where HQ keeps them.', null, null]
    };
    var p = PROB[u], body, buttons;
    if (p) {
      // A problem: a danger flash in place of the progress bar, and only its own buttons.
      body = fileR + '<div style="margin-top:16px">' + U.flash('danger', p[0]) + '</div>';
      var cancel = fbtn(ctx, p[1] ? 'Cancel' : 'Close', { act: close }), other = p[1] ? fbtn(ctx, p[1], { act: p[2] }) : '';
      buttons = isD(ctx) ? cancel + other : other + cancel;
    } else {
      var done = u !== 'progress';
      var status = done ? '<div class="cm-check">' + I('check', 16, 'cm-ok') + '<div>Uploaded to the chapter’s Drive</div></div>'
        : '<div class="pbar meter cm-upbar" role="progressbar" aria-label="Uploading Spring_formal_flyer.pdf" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + pct + '%"></i></div><div class="t-small muted tnum" aria-live="polite">Uploading… ' + pct + '%</div>';
      body = fileR + '<div style="margin-top:16px">' + status + '</div>' +
        (ver ? '' : '<div style="margin-top:16px">' + U.field({ label: 'Name in HQ', hint: 'This is also its name in Drive.', inp: { value: 'Spring formal flyer' } }) + '</div>' +
          '<p class="t-small muted" style="margin-top:16px">HQ keeps it in HQ shared files, in the chapter’s Drive, where anyone with the link can open it. Every member gets a notification.</p>');
      var addAct = ver ? 'seq:rs:files:up:adding~600~rsm:files:overlay=|up=|pct=|ver=false|uploaded=' + (st.uploaded === true ? 'true' : 'earlier') + '|newver=true|toast=Updated. The link stays the same.'
        : 'seq:rs:files:up:adding~600~rsm:files:overlay=|up=|pct=|uploaded=true|toast=Added Spring formal flyer. Members were notified.';
      var primary = fbtn(ctx, ver ? 'Update file' : 'Add file', { v: 'primary', act: addAct, disabled: !done, loading: u === 'adding', loadingText: ver ? 'Updating…' : 'Adding…' });
      // Cancel stops the upload; HQ deletes the half-made file.
      var cancel2 = fbtn(ctx, 'Cancel', { act: close });
      buttons = isD(ctx) ? cancel2 + primary : primary + cancel2;
    }
    return SCR.modal(ctx, { title: ver ? 'New version of Spring formal flyer' : 'Upload to shared files', body: body, foot: buttons, stack: true });
  }
  function overlayFor(ctx, st) {
    switch (st.overlay) {
      case 'addas': return ctx.size === 'phone' ? addAsMenu(ctx) : '';
      case 'google': return googleStandIn(ctx, 'Choose a file to share with the chapter');
      case 'check': return addDialog(ctx, st);
      case 'rowmenu': return ctx.size === 'phone' ? rowMenu(ctx, false) : '';
      case 'upmenu': return ctx.size === 'phone' ? rowMenu(ctx, false, true) : '';
      case 'upload': return uploadDialog(ctx, st);
      case 'renameup': return renameDialog(ctx, st, 'Spring formal flyer', 'Spring formal flyer.pdf');
      case 'removeup': return confirm(ctx, { title: 'Remove Spring formal flyer?', text: 'Members won’t see it in HQ anymore. The file stays in HQ shared files in the chapter’s Drive, and nobody is notified.', btn: fbtn(ctx, 'Remove file', { v: 'danger', act: 'rsm:files:overlay=|uploaded=false|newver=false|toast=Removed from the list.' }), cancelAct: 'rs:files:overlay:' });
      case 'gonemenu': return ctx.size === 'phone' ? rowMenu(ctx, true) : '';
      case 'rename': return renameDialog(ctx, st, 'Rush week schedule', 'Rush_schedule_FINAL_v3');
      case 'remove': return confirm(ctx, { title: 'Remove Rush week schedule?', text: 'Members won’t see it in HQ anymore. The file stays in Google Drive, and nobody is notified.', btn: fbtn(ctx, 'Remove file', { v: 'danger', act: 'rsm:files:overlay=|toast=Removed from the list.' }), cancelAct: 'rs:files:overlay:' });
      case 'filter': return ctx.size === 'phone' ? filterSheet(ctx) : '';
      case 'sort': return ctx.size === 'phone' ? sortMenu(ctx) : '';
    }
    return '';
  }

  // The home page's "Recently shared files" block, drawn alone. st.empty
  S.filesBlock = function (ctx, st) {
    st = st || {};
    var rows = st.empty ? U.emptyRow('No shared files yet.') : FILES.slice(0, 3).map(function (f) {
      return '<a class="row row-link" href="#" aria-label="' + esc(f.name) + ', opens in Google Drive"' + DRIVE + '>' + sq(f.kind, 32) + '<div class="row-main"><div class="row-title">' + esc(f.name) + '</div><div class="row-meta">Added ' + esc(f.added) + ' by ' + who(f.by) + '</div></div>' + I('external-link', 16, 'chev') + '</a>';
    }).join('');
    var block = U.box({ title: 'Recently shared files', aside: '<a href="#" data-go="files">All files</a>', body: rows });
    return { nav: 'home', width: 'form', body: '<div class="cm-block">' + block + '</div>' };
  };

  /* ================= Meeting minutes ================= */
  // A past chapter meeting for the minutes frames. Added to DATA.past only while its page is drawn, so other frames' lists don't change.
  var MEETING = { id: 'm1', title: 'Chapter meeting', date: 'Sun, Mar 14', time: '6:00–7:30 PM', credit: ['Chapter meetings 1'], signed: 52, cap: 80, lock: 'Sun, Mar 14 at 12:00 PM', locked: true, state: 'closed', org: 'df', chair: 'ak', place: 'Aztec Student Union, Room 220', address: '6075 Aztec Walk, San Diego', cal: 'Chapter meetings calendar',
    about: 'The weekly chapter meeting: committee reports, the spring retreat budget vote and announcements.' };
  function minutesBox(ctx, st) {
    var m = st.minutes, linker = /linker/.test(m), gone = /gone/.test(m), d = isD(ctx);
    var inner;
    if (m === 'loading') inner = U.skelRows(1);
    else if (m === 'failed') inner = '<div style="padding:12px 16px">' + U.flash('danger', 'Couldn’t load the minutes.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: d ? 'sm' : 'md' }) + '</div>' }) + '</div>';
    else {
      var meta = gone ? '<div class="row-meta cm-gone">' + U.lbl('danger', 'No longer available') + '</div>' + (linker ? '<div class="row-meta">Google can’t open it anymore. Fix its sharing in Drive, or change the minutes.</div>' : '')
        : '<div class="row-meta">Google Doc · Updated ' + (ctx.size === 'phone' ? '<span class="nw">Mar 15</span>' : '<span class="nw">Mon, Mar 15</span> at <span class="nw">9:40 AM</span>') + '</div><div class="row-meta">Linked by ' + who('ak') + '</div>';
      var tag = gone || (st.moverlay === 'mmenu' && ctx.size !== 'phone') ? 'div' : 'a';
      inner = '<' + tag + ' class="row' + (gone ? '' : ' row-link') + '"' + (gone ? '' : ' href="#" aria-label="Chapter meeting minutes, Mar 14, Google Doc, opens in Google Drive"' + DRIVE) + '>' + (gone ? '<span class="thumb bad"' + (d ? ' style="width:32px;height:32px"' : '') + '>' + I('circle-alert', 16) + '</span>' : sq('doc', d ? 32 : 40)) +
        '<div class="row-main"><div class="row-title cm-2l">Chapter meeting minutes, <span class="nw">Mar 14</span></div>' + meta + '</div>' + (gone || linker ? '' : I('external-link', 16, 'chev')) +
        (linker ? (function () { var b = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for the minutes', size: d ? 'md' : 'lg', act: 'rs:meeting:overlay:mmenu', cls: 'cm-more' }); return st.moverlay === 'mmenu' && ctx.size !== 'phone' ? anchor(b, minutesMenu(ctx)) : b; })() : '') + '</' + tag + '>';
    }
    return U.box({ title: 'Minutes', cls: st.moverlay === 'mmenu' && ctx.size !== 'phone' ? 'cm-open' : '', body: inner });
  }
  function minutesMenu(ctx) {
    var items = '<a href="#" class="menu-item" data-act="rs:meeting:overlay:mgoogle">' + I('file-text', 16) + 'Change minutes…</a><div class="menu-div"></div><a href="#" class="menu-item danger" data-act="rs:meeting:overlay:munlink">' + I('trash-2', 16) + 'Unlink…</a>';
    if (ctx.size === 'phone') return SCR.sheet(ctx, { title: 'Minutes', body: '<div class="more-list">' + items + '</div>' });
    return pop(items, { right: true });
  }
  function linkDialog(ctx, st) {
    var c = st.mcheck || 'ok', change = !!st.change;
    var o = { title: change ? 'Change minutes' : 'Link minutes', name: change ? 'Chapter meeting minutes, Mar 14 (corrected)' : 'Chapter meeting minutes, Mar 14', kind: 'doc' };
    var DOC_OK = ['ok', 'A Google Doc'], line = (change ? '<p class="t-small muted" style="margin-top:16px">Replaces Chapter meeting minutes, Mar 14.</p>' : '') + '<p class="t-small muted" style="margin-top:' + (change ? 8 : 16) + 'px">52 members who can see this event get a notification.</p>';
    if (c === 'checking') { o.checking = true; o.primary = change ? 'Link these minutes' : 'Link minutes'; }
    else if (c === 'ok' || c === 'linking' || c === 'turned') { o.checks = [DOC_OK, OWNER_OK, c === 'turned' ? LINK_ON : LINK_OK]; o.extra = line; o.primary = change ? 'Link these minutes' : 'Link minutes'; o.primaryAct = 'rsm:meeting:overlay=|minutes=linked-linker|toast=' + (change ? 'Minutes changed. 52 members were notified.' : 'Minutes linked. 52 members were notified.'); o.saving = c === 'linking'; o.savingText = 'Linking…'; }
    else if (c === 'doc') { o.kind = 'pdf'; o.name = 'Minutes Mar 14.pdf'; o.checks = [['bad', 'Minutes have to be a Google Doc.', 'Pick a Doc, or make one from this file in Google Drive.']]; o.other = 'Pick another file'; o.otherAct = 'rs:meeting:overlay:mgoogle'; }
    else { o.checks = [DOC_OK, OWNER_OK, FAILS.link[2]]; o.primary = 'Turn on link sharing'; o.primaryAct = TURN_ON('meeting'); o.saving = c === 'turning'; o.savingText = 'Turning on…'; o.other = 'Pick another file'; o.otherAct = 'rs:meeting:overlay:mgoogle'; } // link | turning: as for shared files
    o.cancelAct = 'rs:meeting:overlay:';
    return checkDialog(ctx, o);
  }
  // Wrap the event page: the Minutes box before About, and "Link minutes" after Share. st.minutes: none-linker | linked | linked-linker | gone | gone-linker | loading | failed
  var baseEvent = S.event;
  S.event = function (ctx, st) {
    var p = baseEvent(ctx, st);
    if (!st || !st.minutes) return p;
    var d = isD(ctx), aboutMark = '<h2 class="t-section section-h">About</h2>';
    if (st.minutes !== 'none-linker' && p.body.indexOf(aboutMark) >= 0) p.body = p.body.replace(aboutMark, (d ? '<div style="margin-top:24px">' : '<div style="margin-top:16px">') + minutesBox(ctx, st) + '</div>' + aboutMark);
    if (st.minutes === 'none-linker') {
      var link = d ? U.btn('Link minutes', { v: 'invisible', icon: 'file-text', act: 'rs:meeting:overlay:mgoogle' }) : U.btn('Link minutes', { icon: 'file-text', act: 'rs:meeting:overlay:mgoogle' });
      // After the first Share button (events.js may have given it a data-act).
      p.body = p.body.replace(/(<button class="btn( invisible)?" type="button"[^>]*>(<svg[\s\S]*?<\/svg>)?<span class="lt">Share<\/span><\/button>)/, function (m) { return m + link; });
    }
    if (st.moverlay === 'mgoogle') p.overlay = googleStandIn(ctx, 'Choose the minutes', 'meeting');
    else if (st.moverlay === 'mcheck') p.overlay = linkDialog(ctx, st);
    else if (st.moverlay === 'mmenu' && ctx.size === 'phone') p.overlay = minutesMenu(ctx);
    else if (st.moverlay === 'munlink') p.overlay = confirm(ctx, { title: 'Unlink the minutes?', text: 'They leave this event’s page. The Doc stays in Google Drive, and nobody is notified.', btn: fbtn(ctx, 'Unlink', { v: 'danger', act: 'rsm:meeting:overlay=|minutes=none-linker|toast=Minutes unlinked.' }), cancelAct: 'rs:meeting:overlay:' });
    if (st.mtoast) p.toast = U.toast(st.mtoast);
    return p;
  };
  // The meeting route (demo and frames): the event page for the past chapter meeting, its state in S.rs.meeting.
  // st.minutes (as above) ; st.overlay: mgoogle | mcheck | mmenu | munlink ; st.mcheck: checking | ok | linking | doc | link | turning | turned ; st.change ; st.toastText
  S.meeting = function (ctx, st) {
    st = st || {};
    var minutes = st.minutes || 'none-linker';
    D.past.push(MEETING);
    try {
      var p = S.event(ctx, { id: 'm1', my: 'locked', minutes: minutes, moverlay: st.overlay, mcheck: st.mcheck, change: st.change || (st.overlay === 'mcheck' && minutes === 'linked-linker'), mtoast: st.toastText });
    } finally { D.past.pop(); }
    p.nav = 'events'; p.back = 'Events';
    return p;
  };

  // The four notification kinds this area adds, on the notifications page (the bell opens the page; there's no bell menu).
  var NOTIFS = [
    { icon: 'folder', html: '<b>Priya Raman</b> added <b>Rush week schedule</b> to shared files.', when: '2h ago', unread: true },
    { icon: 'file-text', html: 'Minutes for <b>Chapter meeting</b> on Sun, Mar 14 are posted.', when: '5h ago', unread: true },
    { icon: 'circle-alert', html: '<b>Service partner contacts</b> stopped opening. Fix its sharing in Drive, or remove it.', when: 'Yesterday', unread: true },
    { icon: 'file-text', html: 'Minutes for <b>Chapter meeting</b> on Sun, Mar 7 were updated.', when: 'Mon, Mar 8', unread: false }
  ];
  S.commsNotifs = function (ctx, st) {
    st = st || {};
    var keep = D.notifications; D.notifications = NOTIFS;
    try { var p = S.notifications(ctx, { tab: st.tab }); } finally { D.notifications = keep; }
    return p;
  };

  /* ================= This week's events: the Sunday email (decided 2026-12-06) ================= */
  // From APO HQ, every Sunday at 6:00 PM, to members who keep it on. The group email's HTML rules: one line per event by day,
  // the title a link to the event, the member's own sign-ups marked "Signed up" first. Never in HQ's notifications list.
  var WEEK = [
    ['Tue, Mar 16', '3:00 PM', 'Library book sale setup', '8 of 10 spots', 'e7', true],
    ['Thu, Mar 18', '2:00 PM', 'Beach cleanup at Mission Bay', '14 of 20 spots', 'e1'],
    ['Fri, Mar 19', '7:00 PM', 'Trivia night', '11 of 12 spots', 'e3'],
    ['Sat, Mar 20', '9:00 AM', 'Food bank sorting shift', 'Full · 3 waiting', 'e2'],
    ['Sun, Mar 21', '6:00 PM', 'Chapter meeting', '41 of 80 spots', 'e4', true]
  ];
  S.weekEmail = function (ctx, st) {
    var kv = function (k, v) { return '<div class="cm-kv"><div class="k t-small muted">' + k + '</div><div>' + v + '</div></div>'; };
    var lines = '<ul class="xc-week">' + WEEK.map(function (w) {
      return '<li>' + (w[5] ? '<b>Signed up</b> · ' : '') + esc(w[0]) + ' · ' + esc(w[1]) + ' · <a href="#" data-go="event:' + w[4] + '">' + esc(w[2]) + '</a> · ' + esc(w[3]) + '</li>';
    }).join('') + '</ul>';
    var body = '<p>Hi Alex,</p><p>Here’s what you can sign up for this week.</p>' + lines + '<p><a href="#" data-go="events">See every event in HQ</a></p>' +
      '<div class="cm-mail-f">You get this every Sunday from APO HQ. <a href="#" data-act="week-unsub">Turn off these emails</a></div>';
    var mail = '<section class="box cm-mail">' + kv('From', 'APO HQ &lt;notifications@hq.aposdsu.org&gt;') + kv('To', 'Alex Kim &lt;alex.kim@example.edu&gt;') +
      kv('Subject', 'This week: 5 events you can sign up for') + '<div class="cm-mail-b">' + body + '</div></section>';
    return { bare: true, body: '<div class="mb-mailpage"><p class="t-small muted">Sent Sun, Mar 14 at 6:00 PM. No events that week means no email.</p>' + mail + '</div>' };
  };

  var NAMES = { 'week-email': 'weekEmail', 'comms-notifs': 'commsNotifs', 'group-email': 'groupEmail', 'email-new': 'emailNew', 'email-sent': 'emailSent', 'files-block': 'filesBlock' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
  window.COMMS = { FILES: FILES, KIND: KIND, EMAILS: EMAILS };
})();
