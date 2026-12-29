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
    braces: '<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" /><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />',
    // 2026-12-09 (copied from lucide icons/*.svg on main): stars, folders, the two Manage pages' menu icons.
    star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z" />',
    'folder-plus': '<path d="M12 10v6" /><path d="M9 13h6" /><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />',
    'folder-input': '<path d="M2 13h8" /><path d="M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1" /><path d="m7 16 3-3-3-3" />',
    'folder-cog': '<path d="M10.3 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.98a2 2 0 0 1 1.69.9l.66 1.2A2 2 0 0 0 12 6h8a2 2 0 0 1 2 2v3.3" /><path d="m14.305 19.53.923-.382" /><path d="m15.228 16.852-.923-.383" /><path d="m16.852 15.228-.383-.923" /><path d="m16.852 20.772-.383.924" /><path d="m19.148 15.228.383-.923" /><path d="m19.53 21.696-.382-.924" /><path d="m20.772 16.852.924-.383" /><path d="m20.772 19.148.924.383" /><circle cx="18" cy="18" r="3" />',
    'square-pen': '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />'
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
    { s: 'Sunday’s meeting moves to Room 220', to: 'PNMs, Spring 2027 PNM class, Actives and 4 more', by: 'ak', when: 'Mon, Mar 15', time: '4:12 PM', sent: 82, of: 84, skipped: 2 },
    { s: 'Your first chapter meeting is Sunday', to: 'Spring 2027 PNM class', by: 'pr', when: 'Fri, Mar 12', time: '10:03 AM', sent: 18, of: 18 },
    { s: 'Spring dues are due Fri, Mar 19', to: 'Actives, Half actives, Leave of absence and 1 more', by: 'mc', when: 'Mon, Mar 8', time: '9:30 AM', sent: 62, of: 63, skipped: 1 },
    { s: 'Potential New Member retreat packing list', to: 'Spring 2027 PNM class, Potential New Member educator', by: 'am', when: 'Thu, Mar 4', time: '7:45 PM', sent: 20, of: 20 },
    { s: 'Exec board meeting moved to Tuesday', to: 'Executive board', by: 'df', when: 'Tue, Mar 2', time: '8:10 PM', sent: 9, of: 9 }
  ];
  // The Rich-text editor's toolbar (the event form's, js/events.js), for the email's Message.
  var MTOOLS = [['bold', 'Bold', 'bold'], ['italic', 'Italic', 'italic'], ['underline', 'Underline', 'underline'], '|', ['heading', 'Heading', 'heading'], ['list', 'Bulleted list', 'insertUnorderedList'], ['list-ordered', 'Numbered list', 'insertOrderedList'], '|',
    ['link', 'Link', 'link'], ['image', 'Image', 'image'], ['table', 'Table', 'table'], '|', ['remove-formatting', 'Clear formatting', 'clear']];
  var MESSAGE = 'Hi {first name},\n\nSunday’s chapter meeting moves to Room 220 in the Aztec Student Union. Same time, 6:00 PM.\n\nWe’re voting on the spring retreat budget, so please come. If you can’t make it, reply to this email and let me know.\n\nAlex';
  function msgHtml(text, name) {
    return esc(name ? text.replace('{first name}', name) : text).split('\n\n').map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join('');
  }

  // st.empty, st.loading, st.sending (the newest email still going out), st.failed
  S.groupEmail = function (ctx, st) {
    st = st || {};
    var d = isD(ctx);
    // Tablet and desktop: the green text action on the title line. Phones: a green large button at full width under the title, as on
    // Manage announcements. Both stay in every state.
    var phone = ctx.size === 'phone';
    var action = phone ? '' : U.btn('New email', { v: 'primary', size: 'lg', go: 'email-new' });
    var under = phone ? U.btn('New email', { v: 'primary', size: 'lg', full: true, icon: 'plus', go: 'email-new', attrs: { style: 'margin:-4px 0 16px' } }) : '';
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
        return '<tr class="link" data-go="email-sent"><td><a href="#" class="strong" data-go="email-sent">' + (e.sending ? esc(e.s.replace(/ \S+$/, '')) + ' <span class="nw">' + esc(e.s.match(/\S+$/)[0]) + ' ' + U.lbl('attention', 'Sending') + '</span>' : esc(e.s)) + '</a>' + '</td><td>' + esc(e.to) + '</td><td class="nw"><span class="who">' + U.av(D.member(e.by), 24) + who(e.by) + '</span></td><td class="nw tnum">' + esc(e.when) + ', ' + esc(e.time) + '</td><td class="r">' + e.sent + ' of ' + e.of + (e.skipped ? '<div class="t-small cm-bad">' + e.skipped + ' skipped</div>' : '') + '</td></tr>';
      }).join('');
      body = U.box({ title: 'Sent', counter: list.length, body: '<div class="tbl-wrap"><table class="tbl cm-etbl">' + COLS + TH + '<tbody>' + tr + '</tbody></table></div>' });
    } else {
      var rows = list.map(function (e) {
        // The Sending label sits beside the subject's first line only; who, when and the figures come first, the audience last on one line.
        return '<a class="row row-link" href="#" data-go="email-sent"><div class="row-main"><div class="cm-etitle"><div class="row-title cm-2l">' + esc(e.s) + '</div>' + (e.sending ? U.lbl('attention', 'Sending') : '') + '</div>' +
          '<div class="row-meta">' + who(e.by) + ' · ' + esc(e.when) + ' · ' + (e.sending ? e.sent + ' of ' + (e.of - (e.skipped || 0)) + ' sent' : e.sent + ' sent') + (e.skipped ? ' · <span class="cm-bad">' + e.skipped + ' skipped</span>' : '') + '</div><div class="row-meta cm-1l">To ' + esc(e.to) + '</div></div>' +
          I('chevron-right', 16, 'chev') + '</a>';
      }).join('');
      body = U.box({ title: 'Sent', counter: list.length, body: rows });
    }
    return { nav: 'group-email', width: d ? 'wide' : '', body: head(ctx, 'Group email', null, action) + under + body, toast: st.toast };
  };

  // PNMs brings the types that build on it, Actives among them (Picker › Account types include the types that build on them).
  var AUD = [
    { n: 'PNMs', kind: 'Account type', size: U.atMembers(U.atCount('pnm')), icon: 'users', meta2: 'Includes ' + U.atNames(U.atInclude('pnm'), 3) },
    { n: 'Spring 2027 PNM class', kind: 'Saved filter', size: '18 members now', icon: 'bookmark' }
  ];
  // nobody: a position nobody holds, so there's no one to write to.
  function audBox(ctx, nobody) {
    return U.box({ body: (nobody ? [{ n: 'VP Fellowship', kind: 'Position', size: 'No members', icon: 'briefcase' }] : AUD).map(function (a) { return U.chosen({ lead: U.av(null, ctx.size === 'phone' ? 32 : 24, { icon: a.icon }), name: a.n, meta: a.kind + ' · ' + a.size, meta2: a.meta2 }); }).join('') });
  }
  function audPicker(ctx) {
    var groups = [
      ['Your saved filters', [['Spring 2027 PNM class', '18 members', 'bookmark', 1], ['Missing required fields', '6 members', 'bookmark', 0]], 'One saved filter at a time.'],
      ['Account types', [['Actives', 'Included with PNMs', 'users', 2], ['PNMs', '84 members · includes Actives and 4 more', 'users', 1], ['Associates', 'Included with PNMs', 'users', 2], ['Alumni', '531 members', 'users', 0]]],
      ['Groups', [['Executive board', '9 members', 'users', 0], ['Service committee', '6 members', 'users', 0]]],
      ['Positions', [['VP Service', '1 holder', 'briefcase', 0], ['Potential New Member educator', '2 holders', 'briefcase', 0]]]
    ];
    var d = isD(ctx), sz = d ? 24 : 32, phone = ctx.size === 'phone';
    var rows = groups.map(function (g) {
      return '<div class="pick-h' + (g[2] ? ' with-n' : '') + '">' + esc(g[0]) + (g[2] ? '<span class="n">' + esc(g[2]) + '</span>' : '') + '</div>' + g[1].map(function (x) { // x[3]: 1 ticked, 2 included with another chosen type, so ticked and locked
        var cb = '<span class="cb' + (x[3] ? ' on' : '') + '" role="checkbox" aria-checked="' + (x[3] ? 'true' : 'false') + '"' + (x[3] === 2 ? ' aria-disabled="true"' : '') + '>' + (x[3] ? I('check', 16) : '') + '</span>';
        return '<div class="pick-row' + (x[3] === 2 ? ' locked' : '') + '" role="option" aria-selected="' + (x[3] ? 'true' : 'false') + '">' + cb + U.av(null, sz, { icon: x[2] }) + '<div style="min-width:0">' + (d ? '<span class="nm">' + esc(x[0]) + '</span> <span class="t-small muted">' + esc(x[1]) + '</span>' : '<div class="nm">' + esc(x[0]) + '</div><div class="t-small muted">' + esc(x[1]) + '</div>') + '</div></div>';
      }).join('');
    }).join('');
    var ph = 'Search saved filters, account types, groups and positions';
    // Tablet and desktop (Dialog and sheet › Which overlay a tablet uses): a popover under the field, tablets with the phone's 56px rows.
    // It covers the chosen list it changes, so its pinned last line says how the audience adds up.
    if (!phone) return '<div class="popover menu open-in cm-pick' + (d ? ' pick-pop' : '') + '" role="listbox" aria-multiselectable="true"><div class="cm-pick-l">' + rows + '</div><div class="cm-pick-f" aria-live="polite">2 chosen · Covers 84 members</div></div>';
    var chosenN = '<span class="muted" style="align-self:center">2 chosen</span>', sp = '<span class="grow" style="flex:1"></span>', done = U.btn('Done', { v: 'primary', size: 'lg', act: 'rs:email-new:overlay:' });
    return SCR.sheet(ctx, { title: null, body: U.input({ icon: 'search', ph: ph, state: 'focus' }) + '<div style="margin:12px -16px 0">' + rows + '</div>', cls: 'tall', foot: chosenN + sp + done });
  }
  function emailPreview(ctx, st) {
    // "Show another member" moves to the next member in the audience.
    var AS = [['Jordan', 'Jordan Lee', 'jordan.lee@example.edu'], ['Hannah', 'Hannah Park', 'hannah.park@example.edu'], ['Maya', 'Maya Chen', 'maya.chen@example.edu']], as = AS[(+st.pv || 0) % AS.length];
    var d = ctx.size !== 'phone', none = !!st.blank || !!st.nobody, name = none ? 'Alex' : as[0];
    var kv = function (k, v) { return d ? '<div class="fact-l"><div class="k">' + k + '</div><div>' + v + '</div></div>' : '<div class="cm-kv"><div class="k t-small muted">' + k + '</div><div>' + v + '</div></div>'; };
    var mail = '<section class="box cm-mail">' + kv('From', 'APO HQ &lt;notifications@app.aposdsu.org&gt;') + kv('Reply to', esc(SENDER.name) + ' &lt;' + esc(SENDER.email) + '&gt;') + kv('To', none ? '<span class="muted">' + (st.nobody ? '(nobody)' : '(nobody chosen yet)') + '</span>' : esc(as[1]) + ' &lt;' + esc(as[2]) + '&gt;') + kv('Subject', st.blank ? '<span class="muted">(no subject yet)</span>' : esc(EMAILS[0].s)) +
      '<div class="cm-mail-b">' + msgHtml(st.blank ? 'Hi {first name},' : MESSAGE, name) + '<div class="cm-mail-f">' + esc(SENDER.name) + (none ? ' sent this through APO HQ.' : ' sent this to ' + esc(EMAILS[0].to) + ' through APO HQ.') + ' Reply to reach Alex.</div></div></section>';
    var body = '<p class="t-small muted" style="margin-bottom:12px">' + (none ? (st.nobody ? 'Nobody chosen can get this email, so this shows your own name.' : 'Nobody is chosen yet, so this shows your own name.') : 'As ' + esc(as[1]) + ' will get it. <a href="#" class="ul" data-act="rs:email-new:pv:' + ((+st.pv || 0) + 1) + '">Show another member</a>') + '</p>' + mail;
    // Phones: as tall as its content (up to 90%), Close full width as every sheet footer.
    return SCR.modal(ctx, { title: 'Preview', body: body, cls: ctx.size === 'phone' ? (none ? '' : 'tall') : 'wide', foot: fbtn(ctx, 'Close', { act: 'rs:email-new:overlay:' }), stack: true });
  }
  function sendConfirm(ctx, st) {
    // The title counts the people who'll get a copy: 84 covered, less 2 whose email bounces (and, with st.noEmail, one with no email).
    var n = st.noEmail ? 81 : 82, rows = [['PNMs', '84 members · includes ' + U.atNames(U.atInclude('pnm'), 3)], ['Spring 2027 PNM class', 'Saved filter · 18 members']];
    var aud = U.box({ body: rows.map(function (r) { return U.row({ title: esc(r[0]), meta: esc(r[1]) }); }).join('') }) + '<p class="t-small muted" style="margin-top:8px">Members in more than one are emailed once.</p>';
    var skipped = '<div style="margin-top:12px">' + U.box({ body: '<div class="row"><span class="thumb bad">' + I('circle-alert', 16) + '</span><div class="row-main"><div class="row-title">' + (84 - n) + ' skipped</div><div class="row-meta">Their email bounces: Grace Liu, Noah Williams.</div>' + (st.noEmail ? '<div class="row-meta">No email: Zoe Martinez.</div>' : '') + '</div></div>' }) + '</div>';
    var sending = st.overlay === 'sending';
    return confirm(ctx, { title: 'Send this email to ' + n + ' members?', flash: st.sendErr ? U.flash('danger', 'Couldn’t send. Try again.') : null, text: 'Each member gets their own copy with their first name filled in. Replies go to ' + esc(SENDER.email) + '.', affected: aud + skipped,
      btn: fbtn(ctx, 'Send email', { v: 'primary', act: 'rsm:email-sent:state=sending|toast=Sending to ' + n + ' members.', loading: sending, loadingText: 'Sending…' }), cancelAct: 'rs:email-new:overlay:', busy: sending });
  }
  // st.nobody (nobody chosen can get it), st.noEmail (one member has no email) ;
  // st.blank, st.errors, st.draft, st.discarded (just after Discard draft, with Undo), st.sendErr, st.overlay: picker | preview | confirm | sending
  S.emailNew = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), blank = !!st.blank || !!st.errors || !!st.discarded;
    var sendAct = st.nobody ? 'rs:email-new:nobody:true' : blank ? 'rs:email-new:errors:true' : 'rs:email-new:overlay:confirm';
    var errs = st.errors ? ['Choose who gets this email.', 'Add a subject.'] : [];
    // The draft flash: a small default "Discard draft" on its right. It empties the form at once; the toast offers Undo.
    var discard = U.btn('Discard draft', { size: 'sm', act: 'rsm:email-new:discarded=true|draft=' });
    var flashes = (st.draft ? U.flash('info', 'Picking up where you left off.', null, { extra: '<div style="margin-top:8px">' + discard + '</div>' }) + '<div style="height:16px"></div>' : '') +
      (errs.length > 1 ? U.flash('danger', 'Fix ' + errs.length + ' problems before sending.', '<a href="#" class="ul">Choose who gets this email.</a><br><a href="#" class="ul">Add a subject.</a>') + '<div style="height:16px"></div>' : '');
    var to = '<div class="field"><div class="f-label"><span>To</span></div><div class="f-hint">Saved filters are counted again when you send.</div><div class="cm-to" data-act="rs:email-new:overlay:' + (st.overlay === 'picker' ? '' : 'picker') + '">' +
      U.input({ icon: 'search', ph: 'Search saved filters, account types, groups and positions', state: st.overlay === 'picker' ? 'focus' : (st.errors || st.nobody ? 'error' : '') }) + (st.overlay === 'picker' && ctx.size !== 'phone' ? audPicker(ctx) : '') + '</div>' +
      (st.errors ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Choose who gets this email.</span></div>' : '') +
      (blank ? '' : '<div style="margin-top:8px">' + audBox(ctx, st.nobody) + '</div>' + (st.nobody ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>Nobody would get this email. Choose someone else.</span></div>'
        : '<p class="t-small muted" style="margin-top:8px">Covers 84 members. 2 will be skipped because their email bounces.' + (st.noEmail ? ' 1 member has no email, so they won’t get it.' : '') + '</p>')) + '</div>';
    var subject = U.field({ label: 'Subject', inp: { value: blank ? '' : EMAILS[0].s, state: st.errors ? 'error' : '' }, err: st.errors ? 'Add a subject.' : null });
    // Message (Kingsley, 2026-12-09): the Rich-text editor (Components) with its whole toolbar; "First name" is the toolbar's last group
    // and puts {first name} at the cursor. Its buttons use data-rte-m, so the event form's description never hears them.
    var bar = '<div class="rte-bar" role="toolbar" aria-label="Formatting">' + MTOOLS.map(function (t) {
      return t === '|' ? '<span class="rte-sep" aria-hidden="true"></span>' : '<button type="button" class="btn icon ' + (d ? 'md' : 'lg') + ' rte-btn" data-rte-m="' + t[2] + '" aria-label="' + t[1] + '" title="' + t[1] + '">' + I(t[0], 16) + '</button>';
    }).join('') + '<span class="rte-sep" aria-hidden="true"></span><button type="button" class="btn invisible ' + (d ? 'md' : 'lg') + ' rte-btn cm-fn" data-rte-m="fname" aria-label="Insert first name" title="Puts {first name} where the cursor is">' + I('braces', 16) + '<span class="lt">First name</span></button></div>';
    var text = blank ? 'Hi {first name},\n\n' : st.braceErr ? MESSAGE.replace('\n\nAlex', '\n\nThanks, {name}') : MESSAGE;
    var message = '<div class="field"><div class="f-label"><span>Message</span></div><div class="f-hint">{first name} becomes each member’s first name.</div>' +
      '<div class="rte cm-rte' + (st.braceErr ? ' error' : '') + '">' + bar + '<div class="rte-b" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message">' + msgHtml(text).replace('<p></p>', '<p><br></p>') + '</div></div>' + (st.braceErr ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>HQ only fills in {first name}. Change or remove {name}.</span></div>' : '') + '</div>';
    var from = '<div style="margin-top:16px">' + U.box({ body: U.fact('mail', 'From APO HQ', 'notifications@app.aposdsu.org') + U.fact('reply', 'Replies go to you', esc(SENDER.email), { second2: '<a href="#" class="ul" data-go="profile-edit">Change it in your profile</a>' }) }) + '</div>';
    var buttons = d ? '<div class="btn-row" style="margin-top:32px">' + U.btn('Send', { v: 'primary', act: sendAct }) + U.btn('Preview', { icon: 'eye', act: 'rs:email-new:overlay:preview' }) + U.btn('Cancel', { v: 'invisible', go: 'group-email' }) + '</div>' : '';
    var overlay = st.overlay === 'picker' && !d ? audPicker(ctx) : st.overlay === 'preview' ? emailPreview(ctx, st) : st.overlay === 'confirm' || st.overlay === 'sending' ? sendConfirm(ctx, st) : '';
    return { nav: 'group-email', back: 'Group email', width: 'form', body: head(ctx, 'New email') + flashes + '<div class="form">' + to + subject + message + from + buttons + '</div>',
      form: true, actionBar: U.btn('Send', { v: 'primary', size: 'bar', cls: 'grow', act: sendAct }) + U.btn('Preview', { size: 'bar', icon: 'eye', act: 'rs:email-new:overlay:preview' }), overlay: overlay,
      toast: st.discarded ? U.toast('Draft discarded.', 'ok', 'Undo') : st.toast };
  };

  // st.state: sent | sending | limit | nogmail ; st.noskip ; st.loading ; st.already (a second try, changed, after the first had gone out) ;
  // st.later (days on: one address corrected, and someone who had no email)
  S.emailSent = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), two = ctx.size !== 'phone', s = st.state || 'sent', sending = s !== 'sent', e = EMAILS[0];
    var sub = '<div class="t-small muted" style="margin-top:4px">Sent by <b style="color:var(--fg-default)">' + esc(SENDER.name) + '</b> · Mon, Mar 15 at 4:12 PM</div>';
    var lbl = '<div class="labels" style="margin-top:8px">' + (sending ? U.lbl('attention', 'Sending') : U.lbl('success', 'Sent')) + '</div>';
    var flash = s === 'limit' ? U.flash('attention', 'Gmail isn’t taking more email from the app for now.', 'The app tries again at 3:15 PM, and sends the other 42 once Gmail takes them. Nobody gets a second copy.')
      : s === 'nogmail' ? U.flash('attention', 'The app can’t reach Gmail right now.', 'It keeps trying and sends the rest once email works again. Admins see this on the System page.')
      : st.already ? U.flash('attention', 'Your first try did go out.', 'What you changed after it wasn’t sent.') : '';
    var sentFact = sending
      ? '<div class="fact">' + I('send', 16) + '<div class="fv"><div class="tnum">40 of 82 sent</div><div class="pbar thin" role="progressbar" aria-label="40 of 82 sent" aria-valuenow="40" aria-valuemin="0" aria-valuemax="82"><i style="width:49%"></i></div>' + (s === 'sending' ? '<div class="f2" style="margin-top:8px">You can leave this page. Sending carries on.</div>' : '') + '</div></div>'
      : U.fact('send', st.noskip ? '84 sent' : st.later ? '81 sent' : '82 sent', st.noskip ? null : st.later ? '3 skipped' : '2 skipped', { bad: true });
    var facts = U.box({ body: U.fact('users', 'To ' + esc(e.to), '84 members') + sentFact + U.fact('reply', 'Replies go to ' + esc(SENDER.email)) }) +
      '<p class="t-small muted" style="margin-top:8px">Addresses that bounce after sending are marked in Membership within the hour.</p>';
    var msg = '<h2 class="t-section section-h">Message</h2>' + U.box({ body: '<div class="cm-msg">' + esc(MESSAGE) + '</div>' });
    var skipped = st.noskip ? '' : '<div style="margin-top:24px">' + U.box({ title: 'Skipped', counter: st.later ? 3 : 2, body: '<div class="row t-small muted" style="display:block">' + (st.later ? 'HQ didn’t send to these members. Once their address works, email them yourself.' : 'Their email bounces, so HQ didn’t send to them. Once their address works, email them yourself.') + '</div>' +
      // The label shares the name's line; the address gets the row's full width under it and breaks anywhere rather than being cut.
      // The list is who was skipped then: a corrected address changes the person's label, never takes them off.
      (st.later ? ['gl', 'nw', 'zm'] : ['gl', 'nw']).map(function (id) { var m = D.member(id), fixed = st.later && id === 'nw', none = id === 'zm'; return '<div class="row">' + U.av(m, d ? 32 : 40) + '<div class="row-main"><div class="cm-etitle"><div class="row-title">' + esc(U.name(m)) + '</div>' + (fixed ? U.lbl('success', 'Address works') : none ? U.lbl('', 'No email') : U.lbl('danger', 'Email bounces')) + '</div>' + (none ? '' : '<div class="row-meta cm-addr">' + esc(fixed ? m.email : m.email.replace('.edu', id === 'gl' ? '' : '.ed')) + '</div>') + '</div></div>'; }).join('') +
      '<a class="row row-link" href="#" data-act="rsm:members:tab=members|qBounce=true|fStatus=|fPos=|fCls=|fLast=|q2fa=false|frows="><div class="row-main"><div class="row-title" style="font-weight:400;color:var(--link)">Correct them in Membership</div></div>' + I('chevron-right', 16, 'chev') + '</a>' }) + '</div>';
    var title = '<h1 class="t-page">' + esc(e.s) + '</h1>';
    var body;
    if (st.loading) {
      var skMain = '<span class="skel" style="display:block;width:70%;height:20px"></span><div style="margin-top:16px">' + U.box({ body: U.skelRows(3) }) + '</div>';
      // Tablet and desktop: the loaded page's two columns, a facts skeleton on the right, so nothing narrows when it loads.
      body = two ? '<div class="detail"><div>' + skMain + '<div style="margin-top:24px">' + U.box({ body: U.skelRows(3) }) + '</div></div><div class="side">' + U.box({ body: U.skelRows(3) }) + '</div></div>' : skMain;
    }
    else if (two) body = '<div class="detail"><div>' + title + sub + lbl + (flash ? '<div style="margin-top:16px">' + flash + '</div>' : '') + msg + skipped + '</div><div class="side">' + facts + '</div></div>';
    else body = title + sub + lbl + (flash ? '<div style="margin-top:16px">' + flash + '</div>' : '') + '<div style="margin-top:16px">' + facts + '</div>' + msg + skipped;
    var toast = st.toast === 'sending' ? U.toast('Sending to 82 members.') : st.toast;
    return { nav: 'group-email', back: 'Group email', body: body, toast: toast };
  };

  /* ================= Shared files ================= */
  var KIND = { doc: ['Google Doc', 'file-text'], sheet: ['Google Sheet', 'file-spreadsheet'], slides: ['Google Slides', 'presentation'], pdf: ['PDF', 'file'], image: ['Image', 'image'], web: ['Web page', 'link'], other: ['File', 'file'] };
  // th: the thumbnail (Components › File preview › Thumbnails), drawn by THUMB below; site: a link's site (links have no Updated date).
  var FILES = [
    { id: 'f1', name: 'Rush week schedule', drive: 'Rush_schedule_FINAL_v3', kind: 'doc', added: 'Mar 12', by: 'pr', updated: 'Mar 14', th: 'doc' },
    { id: 'f2', name: 'Spring 2027 budget', kind: 'sheet', added: 'Mar 9', by: 'mc', updated: 'Mar 13', th: 'sheet' },
    { id: 'f8', name: 'Service project ideas', kind: 'web', site: 'canva.com', added: 'Mar 7', by: 'hp', th: 'web', desc: 'A Canva whiteboard of service project ideas for spring.' },
    { id: 'f7', name: 'Rush week poster', kind: 'image', added: 'Mar 5', by: 'hp', updated: 'Mar 5', th: 'poster' },
    { id: 'f4', name: 'Chapter retreat slides', kind: 'slides', added: 'Feb 20', by: 'df', updated: 'Mar 1', th: 'slides' },
    { id: 'f9', name: 'Section conference packet', kind: 'pdf', site: 'dropbox.com', added: 'Feb 11', by: 'am', th: 'pdf2' },
    { id: 'f3', name: 'Potential New Member handbook', kind: 'pdf', added: 'Feb 2', by: 'am', updated: 'Jan 28', th: 'pdf' },
    { id: 'f5', name: 'Service partner contacts', kind: 'sheet', added: 'Jan 30', by: 'ak', updated: 'Mar 10', gone: true },
    { id: 'f6', name: 'Bylaws', kind: 'pdf', added: 'Jan 18', by: 'df', updated: 'Jan 18' }
  ];
  // The list Shared files shows: a test data set's own (js/testdata.js 'files.shared'), else the files above.
  function filesAll() { return window.TD ? TD.get('files.shared', FILES) : FILES; }
  // Opening a file opens its preview (Components › File preview); the preview's button opens it in a new tab, and the demo says so.
  var DRIVE = ' data-act="toast:Opens in Google Drive."';
  var GONE_LINE = 'Google can’t open it anymore. Fix its sharing in Drive, or remove it.';
  // Placeholder pictures for thumbnails and previews: a page's top, a sheet, a slide, a poster, a page's share image.
  // They stand for Google's thumbnails and the files themselves, so they're drawn as content, in neutral greys.
  var THUMB = (function () {
    function svg(w, h, inner, bg) { return 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '"><rect width="' + w + '" height="' + h + '" fill="' + (bg || '#ffffff') + '"/>' + inner + '</svg>'); }
    function bars(x, y, ws, step, hh, c) { var s = ''; ws.forEach(function (w, i) { if (w) s += '<rect x="' + x + '" y="' + (y + i * step) + '" width="' + w + '" height="' + hh + '" rx="3" fill="' + (c || '#bdc1c6') + '"/>'; }); return s; }
    var L = [640, 610, 655, 590, 0, 640, 620, 470, 0, 650, 600, 630, 520, 0, 640, 610, 380];
    var doc = svg(850, 1100, bars(100, 100, [380], 0, 30, '#3c4043') + bars(100, 160, [220], 0, 14, '#80868b') + bars(100, 230, L, 34, 13) + bars(100, 840, [300], 0, 20, '#3c4043') + bars(100, 890, [640, 600, 520], 34, 13));
    var grid = ''; for (var gx = 0; gx <= 850; gx += 120) grid += '<rect x="' + gx + '" y="0" width="1" height="1100" fill="#dadce0"/>'; for (var gy = 0; gy <= 1100; gy += 36) grid += '<rect x="0" y="' + gy + '" width="850" height="1" fill="#dadce0"/>';
    var cells = ''; for (var r = 1; r < 18; r++) for (var c = 0; c < 6; c++) cells += '<rect x="' + (c * 120 + 12) + '" y="' + (r * 36 + 12) + '" width="' + [70, 50, 84, 40, 60, 76][(r + c) % 6] + '" height="11" rx="2" fill="#9aa0a6"/>';
    var sheet = svg(850, 1100, '<rect width="850" height="36" fill="#e8eaed"/>' + grid + cells + bars(12, 12, [60, 0], 0, 11, '#5f6368'));
    var slides = svg(1600, 900, '<rect x="0" y="0" width="1600" height="900" fill="#3c4043"/>' + bars(120, 330, [900], 0, 72, '#ffffff') + bars(120, 450, [560], 0, 34, '#bdc1c6') + '<rect x="120" y="760" width="120" height="16" rx="3" fill="#9aa0a6"/>', '#3c4043');
    var pdf = svg(850, 1100, '<rect x="345" y="120" width="160" height="160" rx="80" fill="#e8eaed"/><rect x="385" y="160" width="80" height="80" rx="8" fill="#9aa0a6"/>' + bars(185, 340, [480], 0, 34, '#3c4043') + bars(265, 400, [320], 0, 16, '#80868b') + bars(100, 500, L, 34, 13));
    var pdf2 = svg(850, 1100, '<rect width="850" height="210" fill="#5f6368"/>' + bars(100, 80, [460], 0, 34, '#ffffff') + bars(100, 136, [260], 0, 16, '#dadce0') + bars(100, 280, [200], 0, 18, '#3c4043') + bars(100, 330, L, 34, 13));
    var poster = svg(800, 1000, '<rect width="800" height="1000" fill="#2d4f3a"/><circle cx="400" cy="330" r="170" fill="#e9c46a"/><rect x="0" y="560" width="800" height="440" fill="#1f3a2a"/>' + bars(120, 640, [560], 0, 70, '#ffffff') + bars(200, 740, [400], 0, 30, '#e9c46a') + bars(240, 800, [320], 0, 20, '#dadce0'), '#2d4f3a');
    var web = svg(1200, 630, '<rect width="1200" height="630" fill="#f1f3f4"/><rect x="60" y="60" width="330" height="230" rx="16" fill="#fbbc04"/><rect x="430" y="60" width="330" height="230" rx="16" fill="#9ec5e8"/><rect x="800" y="60" width="330" height="230" rx="16" fill="#a8dab5"/><rect x="60" y="330" width="330" height="230" rx="16" fill="#f6aea9"/><rect x="430" y="330" width="330" height="230" rx="16" fill="#d7aefb"/><rect x="800" y="330" width="330" height="230" rx="16" fill="#fdd663"/>' + bars(100, 110, [200, 150], 40, 18, '#3c4043') + bars(470, 110, [220, 120], 40, 18, '#3c4043') + bars(840, 110, [180, 160], 40, 18, '#3c4043'), '#f1f3f4');
    return { doc: doc, sheet: sheet, slides: slides, pdf: pdf, pdf2: pdf2, poster: poster, web: web };
  })();
  function sq(kind, size, bad, th) {
    if (th && !bad && THUMB[th]) return '<span class="thumb fp-th"' + (size === 32 ? ' style="width:32px;height:32px"' : '') + '><img src="' + THUMB[th] + '" alt=""></span>';
    return '<span class="thumb' + (bad ? ' bad' : '') + '"' + (size === 32 ? ' style="width:32px;height:32px"' : '') + '>' + I(bad ? 'circle-alert' : KIND[kind][1], 16) + '</span>';
  }
  // A file's first metadata word(s): the kind, and for a link its site.
  function kindLine(f) { return KIND[f.kind][0] + (f.site ? ' · ' + esc(f.site) : ''); }
  // Opening a file from the list opens its preview (Shared files › Opening a file).
  function pvAct(f) { return ' data-act="rsm:files:overlay=preview|pv=' + f.id + '|pvm=|pvs=|pvx="'; }
  // A file uploaded through HQ (Shared files › Adding a file › Upload). st.uploaded: true (just now) | 'earlier' (Mar 5, for the new-version frames)
  function upFile(st) { var early = st.uploaded === 'earlier'; return { id: 'fu', name: 'Spring formal flyer', kind: 'pdf', added: early ? 'Mar 5' : 'Mar 15', by: D.me, updated: early && !st.newver ? 'Mar 5' : 'Mar 15', uploaded: true, th: 'poster' }; }
  var OPEN = null; // the files menu open while S.files draws (tablet and desktop draw it under its trigger)
  /* Folders and stars (DESIGN.md › Shared files › Folders, Stars; Kingsley, 2026-12-09). Folders are HQ's own: they group files
     in HQ and never touch Drive. FX is what the page being drawn knows; every act here names the route "files", and
     Manage shared files rewrites them to "files-manage" (S['files-manage'] below). */
  var FOLDERS = [
    { id: 'rush', name: 'Rush week', by: 'pr', added: 'Mar 1', updated: 'Mar 14' },
    { id: 'flyers', name: 'Flyers', parent: 'rush', by: 'hp', added: 'Mar 4', updated: 'Mar 5' },
    { id: 'service', name: 'Service', by: 'hp', added: 'Jan 30', updated: 'Mar 10' },
    { id: 'policies', name: 'Bylaws and handbooks', by: 'df', added: 'Jan 18', updated: 'Feb 2' }
  ];
  var IN0 = { f1: 'rush', f7: 'flyers', f3: 'policies', f6: 'policies', f8: 'service', f5: 'service' }; // which folder each file is in ('' the top level)
  var FX = { manage: false, canAll: true, mine: [], all: [], par: {}, inMap: {}, folders: FOLDERS, folder: '' };
  function fdr(id) { for (var i = 0; i < FX.folders.length; i++) if (FX.folders[i].id === id) return FX.folders[i]; return null; }
  function where(f) { return FX.inMap[f.id] != null ? FX.inMap[f.id] : FX.own ? IN0[f.id] || '' : ''; }
  function parentOf(fo) { return FX.par[fo.id] != null ? FX.par[fo.id] : fo.parent || ''; }
  function kidFolders(fid) { return FX.folders.filter(function (fo) { return parentOf(fo) === fid; }); }
  function pathTo(fid) { var out = [], fo = fdr(fid), n = 0; while (fo && n++ < 9) { out.unshift(fo); fo = fdr(parentOf(fo)); } return out; }
  function under(fid, top) { var fo = fdr(fid), n = 0; while (fo && n++ < 9) { if (fo.id === top) return true; fo = fdr(parentOf(fo)); } return false; } // fid is top or inside it
  function fMeta(fo, files) {
    var m = kidFolders(fo.id).length, n = files.filter(function (f) { return where(f) === fo.id; }).length;
    return !m && !n ? 'Empty' : (m ? m + (m === 1 ? ' folder, ' : ' folders, ') : '') + n + (n === 1 ? ' file' : ' files') + ' · Updated ' + esc(fo.updated);
  }
  function inLine(f) { var fo = fdr(where(f)); return fo ? 'In ' + esc(fo.name) : ''; }
  var starOn = function (s) { return I('star', s || 16, 'cm-staron'); }; // filled in attention-fg (css)
  function isAll(id) { return FX.all.indexOf(id) >= 0; }
  function isMine(id) { return FX.mine.indexOf(id) >= 0; }
  function allLbl(id) { return isAll(id) ? U.lbl('', 'For everyone', 'star') : ''; }
  function nameOf(id) { var fo = fdr(id); if (fo) return fo.name; var f = filesAll().filter(function (x) { return x.id === id; })[0]; return f ? f.name : ''; }
  function listWith(list, id, on) { var l = list.filter(function (x) { return x !== id; }); return (on ? l.concat([id]) : l).join(','); }
  // The star button (Stars): a plain toggle for members; for people with "manage shared files" it opens Star for you / Star for everyone.
  // Starred for everyone, for members: a plain icon they can't unstar.
  // An item can be in the Starred box and the list at once; its menu opens only where it was pressed (FX.top: drawing the Starred box).
  function starOpen(id) { return FX.starm === (FX.top ? 'top.' : '') + id; }
  function starBtn(ctx, id, name) {
    var all = isAll(id), mine = isMine(id), on = all || mine, sz = isD(ctx) ? 'md' : 'lg';
    if (all && !FX.canAll) return '<span class="cm-more cm-starfix" role="img" aria-label="Starred for everyone" title="Starred for everyone by Priya Raman">' + starOn() + '</span>';
    var open = FX.canAll && starOpen(id);
    var act = FX.canAll ? 'rsm:files:starm=' + (open ? '' : (FX.top ? 'top.' : '') + id) : 'rsm:files:mine=' + listWith(FX.mine, id, !mine);
    var b = '<button type="button" class="btn icon ' + sz + ' cm-more cm-star" aria-label="' + (mine ? 'Starred by you: ' : all ? 'Starred for everyone: ' : 'Star ') + esc(name) + '" aria-pressed="' + mine + '"' +
      (FX.canAll ? ' aria-haspopup="menu" aria-expanded="' + open + '"' : '') + ' title="' + (all ? 'Starred for everyone' : mine ? 'Starred by you' : 'Star') + '" data-act="' + act + '">' + (on ? starOn() : I('star', 16)) + '</button>';
    return open ? anchor(b, starMenu(ctx, id)) : b;
  }
  function starMenu(ctx, id) {
    var mine = isMine(id), all = isAll(id);
    var items = '<a href="#" class="menu-item" role="menuitem" data-act="rsm:files:starm=|mine=' + listWith(FX.mine, id, !mine) + '">' + I('star', 16) + (mine ? 'Unstar for you' : 'Star for you') + '</a>' +
      '<a href="#" class="menu-item" role="menuitem" data-act="rsm:files:starm=|all=' + listWith(FX.all, id, !all) + '|toast=' + (all ? 'Unstarred for everyone.' : 'Starred for everyone.') + '">' + I('users', 16) + (all ? 'Unstar for everyone' : 'Star for everyone') + '</a>';
    return pop(items, { right: true });
  }
  // Manage shared files: each row's "…" (a file's is rowMenu below; a folder's is this).
  function folderMenu(ctx, fo) {
    var all = isAll(fo.id);
    var items = '<a href="#" class="menu-item" data-act="rsm:files:fmenu=|overlay=move|mvid=' + fo.id + '|mvto=">' + I('folder-input', 16) + 'Move to…</a>' +
      '<a href="#" class="menu-item" data-act="rsm:files:fmenu=|overlay=renamef|mvid=' + fo.id + '">' + I('pencil', 16) + 'Rename…</a>' +
      '<a href="#" class="menu-item" data-act="rsm:files:fmenu=|all=' + listWith(FX.all, fo.id, !all) + '|toast=' + (all ? 'Unstarred for everyone.' : 'Starred for everyone.') + '">' + I('star', 16) + (all ? 'Unstar for everyone' : 'Star for everyone') + '</a>' +
      '<div class="menu-div"></div><a href="#" class="menu-item danger" data-act="rsm:files:fmenu=|overlay=removef|mvid=' + fo.id + '">' + I('trash-2', 16) + 'Remove folder…</a>';
    return pop(items, { right: true });
  }
  function folderMore(ctx, fo) {
    var open = FX.fmenu === fo.id;
    var b = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + fo.name, size: isD(ctx) ? 'md' : 'lg', act: 'rsm:files:fmenu=' + (open ? '' : fo.id), cls: 'cm-more' });
    return open ? anchor(b, folderMenu(ctx, fo)) : b;
  }
  function menuOpen(ctx, f) { return (FX.fmenu === f.id || (OPEN === 'rowmenu' && f.name === 'Rush week schedule') || (OPEN === 'gonemenu' && f.gone) || (OPEN === 'upmenu' && f.uploaded) || (OPEN === 'linkmenu' && f.id === 'f8')); }
  function more(ctx, f) {
    var b = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + f.name, size: isD(ctx) ? 'md' : 'lg', act: 'rsm:files:fmenu=' + (FX.fmenu === f.id ? '' : f.id), cls: 'cm-more' });
    return menuOpen(ctx, f) ? anchor(b, rowMenu(ctx, !!f.gone, !!f.uploaded, false, !!f.site, f), { cls: 'cm-more' }) : b;
  }
  // The end of a row or tile: the star (Shared files) or the "…" (Manage shared files).
  function endOf(ctx, it, folder) { return FX.manage ? (folder ? folderMore(ctx, it) : more(ctx, it)) : starBtn(ctx, it.id, it.name); }
  function dragOver(id) { return FX.over === id ? ' cm-drop' : ''; }
  function dragged(id) { return FX.drag === id ? ' cm-dragged' : ''; }
  // The chip that follows the pointer while dragging (drawn beside the folder it's over, in the demo's still frame).
  function dragChip() { var f = FX.drag && (fdr(FX.drag) || filesAll().filter(function (x) { return x.id === FX.drag; })[0]); return f ? '<span class="cm-dragchip" aria-hidden="true">' + I(f.kind ? KIND[f.kind][1] : 'folder', 16) + '<span>' + esc(f.name) + '</span></span>' : ''; }
  function folderRow(ctx, fo, files) {
    var tag = FX.fmenu === fo.id || starOpen(fo.id) ? 'div' : 'a';
    return '<' + tag + ' class="row row-link' + dragOver(fo.id) + dragged(fo.id) + '"' + (tag === 'a' ? ' href="#" data-go="files:' + fo.id + '"' : '') + ' data-fdrop="' + fo.id + '">' + '<span class="thumb">' + I('folder', 16) + '</span>' +
      '<div class="row-main"><div class="row-title cm-2l cm-tl">' + esc(fo.name) + allLbl(fo.id) + '</div><div class="row-meta">' + fMeta(fo, files) + '</div></div>' + endOf(ctx, fo, true) + (FX.over === fo.id ? dragChip() : '') + '</' + tag + '>';
  }
  function fileRow(ctx, f, flat) {
    var manage = FX.manage, wl = flat ? inLine(f) : '';
    var meta = f.gone ? '<div class="row-meta cm-gone">' + U.lbl('danger', 'No longer available') + '<span>Added by ' + who(f.by) + ', ' + esc(f.added) + '</span></div>' + (manage ? '<div class="row-meta">' + GONE_LINE + '</div>' : '')
      : '<div class="row-meta">' + kindLine(f) + (f.site ? '' : ' · Updated ' + esc(f.updated)) + '</div><div class="row-meta">Added by ' + who(f.by) + ', ' + esc(f.added) + '</div>';
    if (wl) meta += '<div class="row-meta">' + wl + '</div>';
    var tag = f.gone || menuOpen(ctx, f) || (!manage && starOpen(f.id)) ? 'div' : 'a'; // no link inside a link while a menu is open
    // The row opens the preview in HQ, so it ends with its star or "…": no external-link glyph (Shared files › List view).
    return '<' + tag + ' class="row' + (f.gone ? '' : ' row-link') + dragged(f.id) + '"' + (f.gone ? '' : ' href="#" aria-label="' + esc(f.name) + ', ' + KIND[f.kind][0] + ', opens a preview"' + pvAct(f)) + '>' + sq(f.kind, 40, f.gone, f.th) +
      '<div class="row-main"><div class="row-title cm-2l cm-tl">' + esc(f.name) + allLbl(f.id) + '</div>' + meta + '</div>' + endOf(ctx, f) + '</' + tag + '>';
  }
  function fileTable(ctx, folders, files, flat, all) {
    var grip = FX.manage && isD(ctx);
    var gripTd = function (id) { return grip ? '<td class="cm-griptd"><span class="cm-grip" draggable="true" data-drag="' + id + '" title="Drag to move" aria-hidden="true">' + I('grip-vertical', 16) + '</span></td>' : ''; };
    var th = '<thead><tr>' + (grip ? '<th style="width:32px"><span class="sr-only">Drag to move</span></th>' : '') + '<th><button class="sort" type="button">Name ' + I('arrow-up-down', 16) + '</button></th><th>Kind</th><th>Added by</th><th><button class="sort on" type="button">Added ' + I('arrow-down', 16) + '</button></th><th><button class="sort" type="button">Last updated ' + I('arrow-up-down', 16) + '</button></th><th style="width:44px"><span class="sr-only">' + (FX.manage ? 'Actions' : 'Star') + '</span></th></tr></thead>';
    var fr = folders.map(function (fo) {
      return '<tr class="' + dragOver(fo.id) + dragged(fo.id) + '" data-fdrop="' + fo.id + '">' + gripTd(fo.id) + '<td><span class="who cm-name">' + I('folder', 16, 'muted') + '<a href="#" class="strong" data-go="files:' + fo.id + '">' + esc(fo.name) + '</a>' + allLbl(fo.id) + '</span></td><td class="nw">Folder</td><td class="nw"><span class="who">' + U.av(D.member(fo.by), 24) + who(fo.by) + '</span></td><td class="nw tnum">' + esc(fo.added) + '</td><td class="nw tnum">' + esc(fo.updated) + '</td><td style="padding:6px 8px;position:relative">' + endOf(ctx, fo, true) + (FX.over === fo.id ? dragChip() : '') + '</td></tr>';
    }).join('');
    var tr = files.map(function (f) {
      var wl = flat ? inLine(f) : '';
      return '<tr class="' + dragged(f.id) + '">' + gripTd(f.id) + '<td><span class="who cm-name">' + I(f.gone ? 'circle-alert' : KIND[f.kind][1], 16, f.gone ? 'cm-bad' : 'muted') + (f.gone ? '<span>' + esc(f.name) + '</span>' : '<a href="#" class="strong"' + pvAct(f) + '>' + esc(f.name) + '<span class="sr-only">, opens a preview</span></a>') + allLbl(f.id) + '</span>' + (wl ? '<div class="t-small muted cm-in">' + wl + '</div>' : '') + '</td><td class="nw">' + kindLine(f) + '</td><td class="nw"><span class="who">' + U.av(D.member(f.by), 24) + who(f.by) + '</span></td><td class="nw tnum">' + esc(f.added) + '</td><td class="nw">' + (f.gone ? U.lbl('danger', 'No longer available') : f.site ? '<span class="muted" aria-hidden="true">–</span><span class="sr-only">Not known</span>' : '<span class="tnum">' + esc(f.updated) + '</span>') + '</td><td style="padding:6px 8px">' + endOf(ctx, f) + '</td></tr>';
    }).join('');
    return '<div class="tbl-wrap"><table class="tbl">' + th + '<tbody>' + fr + tr + '</tbody></table></div>';
  }
  function fileTiles(ctx, folders, files, flat) {
    var ft = folders.length ? '<div class="grid-tiles cm-ftiles">' + folders.map(function (fo) {
      var open = FX.fmenu === fo.id || starOpen(fo.id);
      return '<div class="cm-ftile' + (FX.hov === fo.id ? ' is-hover' : '') + dragOver(fo.id) + dragged(fo.id) + '"' + (open ? '' : ' role="link" tabindex="0" data-go="files:' + fo.id + '"') + ' data-fdrop="' + fo.id + '" aria-label="' + esc(fo.name) + ', folder">' + (FX.manage && isD(ctx) ? '<span class="cm-fic">' + I('folder', 20, 'muted') + '<span class="cm-grip" draggable="true" data-drag="' + fo.id + '" title="Drag to move" aria-hidden="true">' + I('grip-vertical', 16) + '</span></span>' : I('folder', 20, 'muted')) + '<span class="cm-fnm"><span class="nm">' + esc(fo.name) + '</span>' + allLbl(fo.id) + '</span>' + endOf(ctx, fo, true) + '</div>';
    }).join('') + '</div>' : '';
    return ft + (files.length ? '<div class="grid-tiles' + (ft ? ' cm-after' : '') + '">' + files.map(function (f) {
      var prev = f.th && !f.gone && THUMB[f.th] ? '<img class="fp-timg" src="' + THUMB[f.th] + '" alt="">' : I(f.gone ? 'circle-alert' : KIND[f.kind][1], 32);
      var line = f.gone ? '<div style="margin-top:4px">' + U.lbl('danger', 'No longer available') + '</div>' : isAll(f.id) ? '<div style="margin-top:4px">' + allLbl(f.id) + '</div>' : '<div class="t-small muted">' + (f.site ? kindLine(f) : 'Updated ' + esc(f.updated)) + '</div>';
      return '<div class="tile' + (FX.hov === f.id ? ' is-hover' : '') + dragged(f.id) + '" tabindex="0"' + (f.gone ? '' : ' role="link" aria-label="' + esc(f.name) + ', ' + KIND[f.kind][0] + ', opens a preview"' + pvAct(f)) + '><div class="tile-prev' + (f.gone ? ' cm-tile-bad' : '') + '">' + prev + (FX.manage && isD(ctx) ? '<span class="cm-grip cm-tgrip" draggable="true" data-drag="' + f.id + '" title="Drag to move" aria-hidden="true">' + I('grip-vertical', 16) + '</span>' : '') + '</div><div class="tile-foot"><div style="flex:1;min-width:0"><div class="nm">' + esc(f.name) + '</div>' +
        line + (flat && inLine(f) ? '<div class="t-small muted">' + inLine(f) + '</div>' : '') + '</div>' + endOf(ctx, f) + '</div></div>';
    }).join('') + '</div>' : '');
  }
  function skelTiles() { var s = ''; for (var i = 0; i < 4; i++) s += '<div class="tile"><div class="tile-prev"></div><div style="padding:8px"><span class="skel" style="display:block;width:80%"></span><span class="skel" style="display:block;width:45%;margin-top:8px"></span></div></div>'; return '<div class="grid-tiles">' + s + '</div>'; }

  // One line of what a link check found. Used by shared files and minutes.
  function checkRow(c) {
    var ic = c[0] === 'ok' ? I('check', 16, 'cm-ok') : c[0] === 'bad' ? I('circle-alert', 16, 'cm-bad') : '';
    return '<div class="cm-check">' + ic + '<div><div>' + c[1] + '</div>' + (c[2] ? '<div class="t-small muted">' + c[2] + '</div>' : '') + '</div></div>';
  }
  function TURN_ON(r) { return r === 'files' ? 'seq:rs:files:check:linking~900~rs:files:check:linked' : 'seq:rs:meeting:mcheck:turning~900~rs:meeting:mcheck:turned'; }
  // Google's own screen stands here. Not drawn: DESIGN.md › Shared files › Don't.
  // The demo can pick a file that passes every check, or one only people given access can open (HQ turns link sharing on).
  // o (the Add file dialog's picker): { ok, link, close } acts in place of the minutes' own.
  function googleStandIn(ctx, title, r, o) {
    var m = r === 'meeting', pick = function (c) { return m ? 'rsm:meeting:overlay=mcheck|mcheck=' + c : 'rsm:files:overlay=check|check=' + c; };
    o = o || { ok: pick('ok'), link: pick('link'), close: m ? 'rsm:meeting:overlay=mcheck|mcheck=' : 'rs:files:overlay:' };
    return '<div class="backdrop"></div><div class="cm-google open-in" role="img" aria-label="Google’s own screen opens here"><div class="nd"><div class="t-section" style="color:var(--fg-default)">Google’s file picker</div><p style="margin-top:8px">Google’s own screen opens here, titled “' + esc(title) + '”. HQ draws nothing of its own while it’s open.</p><div class="btn-row" style="justify-content:center;margin-top:16px">' +
      U.btn('Demo: pick a file', { act: o.ok }) + U.btn('Demo: pick one only some can open', { act: o.link }) + U.btn('Demo: close it', { act: o.close }) + '</div></div></div>';
  }

  /* ---------- The Add file dialog (Components › File upload field › The Add file dialog; Shared files › Adding a file) ----------
     Shared files, the event form's Files and the organiser's Add file all open it. Its state lives on the route's own state:
     afm '' (Upload, to start) | 'link'; afu (Upload) '' | progress | done | adding | big | kind | stopped | gdown | nosetup; afp (percent);
     afl (Link) '' | checking | ok | okext | signin | private | linking | linked | missing | unreach | notlink | already | adding;
     aff (what the check found: FOUND); afurl (the link); afg (Google's picker open); afas (the position accounts menu); afopen (Google's
     script loading); afno (the member can't add files anymore). The demo's af: acts (ADDFILE.act, below) move it along. */
  var FOUND = {
    doc: { name: 'Service hours guide', kind: 'doc', site: 'docs.google.com', th: 'doc', url: 'https://docs.google.com/document/d/1qR8vT/edit' },
    priv: { name: 'Spring retreat packing list', kind: 'doc', site: 'docs.google.com', th: 'doc', url: 'https://docs.google.com/document/d/1pRiv8/edit' },
    pdfx: { name: 'Regional retreat agenda', kind: 'pdf', site: 'drive.google.com', th: 'pdf2', url: 'https://drive.google.com/file/d/1Lm4Xo/view' },
    web: { name: 'Formal ticket design', kind: 'web', site: 'canva.com', th: 'web', url: 'https://www.canva.com/design/DAFq2/view' }
  };
  var TURNED = 'The app turned this on in Google Drive. It stays on if you cancel.';
  var AF_FAIL = {
    signin: ['It asks people to sign in.', 'Share it so anyone with the link can view, then paste it again.'],
    private: ['Only people given access can open it.', 'Turning on link sharing lets anyone with the link view it, in the chapter or not.'],
    missing: ['That page doesn’t exist.', 'Check the link, or ask whoever sent it for a new one.'],
    unreach: ['The app couldn’t reach it.', 'Check the link and try again.'],
    notlink: ['That isn’t a link.', 'Paste a whole address, starting with https://.'],
    already: ['It’s already in shared files.', 'Added by Priya Raman on Mar 12, in Rush week. <a href="#" class="ul" data-act="rsm:files:overlay=preview|pv=f1|afl=|afurl=">Show it</a>']
  };
  // o: { r (route), ev (event files: HQ's own storage, several files, no name field), drive (holds a position account), multi (two or more),
  //      file ([kind, name, meta] being uploaded), big/kind (their problem lines) }
  function addFileDialog(ctx, st, o) {
    var r = o.r, P = 'rsm:' + r + ':', link = st.afm === 'link', phone = ctx.size === 'phone', d = isD(ctx);
    var body = '<div class="af-sw">' + U.segs([['Upload', 'upload'], ['Link', 'link']], link ? 1 : 0, { aria: 'Add a file by', act: 'af:mode:' + r, alwaysIcon: true }) + '</div>';
    var primary, other = '', cancelText = 'Cancel', busy = false;
    if (st.afno) {
      body = U.flash('danger', 'You can’t add files right now.', 'Ask an admin if you think you should.');
      return SCR.modal(ctx, { title: 'Add file', body: body, foot: fbtn(ctx, 'Close', { act: 'close-overlay' }), stack: true, cls: 'af-dlg' });
    }
    if (!link) {
      var u = st.afu || '';
      var hint = o.ev ? 'Images (PNG or JPG) or PDFs up to 10 MB.' : 'PDFs, images, and Word, Excel and PowerPoint files, up to 50 MB.';
      if (!u) {
        // The file upload field: the drop area on tablet and desktop, a full-width button on phones.
        body += '<div class="af-side">' + (phone ? '<div class="f-hint">' + hint + '</div>' + U.btn(o.ev ? 'Choose files' : 'Choose file', { icon: 'upload', full: true, size: 'lg', act: 'af:up:' + r })
          : '<div class="drop">' + I('upload', 24) + '<div class="lead">' + (o.ev ? 'Drag files here or <a href="#" data-act="af:up:' + r + '">choose files</a>' : 'Drag a file here or <a href="#" data-act="af:up:' + r + '">choose a file</a>') + '</div><div class="t-small">' + hint + '</div></div>') + '</div>';
        primary = fbtn(ctx, 'Add file', { v: 'primary', act: 'af:add:' + r, disabled: true }); // waits for a file
      } else {
        var file = u === 'big' ? o.big[0] : u === 'kind' ? o.kind[0] : o.file;
        var fileR = '<div class="cm-file">' + sq(file[0], 40) + '<div class="row-main"><div class="row-title cm-2l">' + esc(file[1]) + '</div><div class="row-meta">' + esc(file[2]) + '</div></div></div>';
        var PROB = {
          big: [o.big[1], 'Choose another file', 'af:up:' + r],
          kind: [o.kind[1], 'Choose another file', 'af:up:' + r],
          stopped: ['The upload stopped. Try again.', 'Try again', 'af:up:' + r + ':resume'],
          gdown: ['Google didn’t answer. Try again in a minute.', 'Try again', 'af:up:' + r],
          full: ['The chapter’s Google storage is full. Ask whoever manages the chapter’s Google Workspace to make room. You can attach a link instead.', null, null],
          busy: ['Google is getting too many files from the app at once. Try again in a few minutes.', 'Try again', 'af:up:' + r],
          lost: ['The app can’t upload files right now. Ask the system admin to fix it. The System page tells them how. You can attach a link instead.', null, null],
          nosetup: ['Uploads aren’t set up yet. Ask the system admin to choose where the app keeps them. You can attach a link instead.', null, null]
        };
        var pr = PROB[u];
        if (pr) {
          body += '<div class="af-side">' + fileR + '<div style="margin-top:16px">' + U.flash('danger', pr[0]) + '</div></div>';
          if (pr[1]) other = fbtn(ctx, pr[1], { act: pr[2] }); else cancelText = 'Close';
          primary = '';
        } else {
          var done = u !== 'progress', pct = st.afp == null || st.afp === '' ? (done ? 100 : 45) : Math.max(0, Math.min(100, +st.afp));
          var status = done ? '<div class="cm-check">' + I('check', 16, 'cm-ok') + '<div>' + (o.ev ? 'Uploaded' : 'Uploaded to the chapter’s Drive') + '</div></div>'
            : '<div class="pbar meter cm-upbar" role="progressbar" aria-label="Uploading ' + esc(file[1]) + '" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + pct + '%"></i></div><div class="t-small muted tnum" aria-live="polite">Uploading… ' + pct + '%</div>';
          body += '<div class="af-side">' + fileR + '<div style="margin-top:16px">' + status + '</div>' +
            (o.ev ? '' : '<div style="margin-top:16px">' + U.field({ label: 'Name in APO App', hint: 'Only changes the name in APO App.', inp: { value: 'Spring formal flyer' } }) + '</div>' +
              '<p class="t-small muted" style="margin-top:16px">The app keeps it in HQ shared files, in the chapter’s Drive, where anyone with the link can open it. Every member gets a notification.</p>') + '</div>';
          primary = fbtn(ctx, 'Add file', { v: 'primary', act: 'af:add:' + r, disabled: !done, loading: u === 'adding', loadingText: 'Adding…' });
          busy = u === 'adding';
        }
      }
    } else {
      var l = st.afl || '', f = FOUND[st.aff] || FOUND.doc;
      // The Link field: typed or pasted, then checked on paste or when it loses focus (the demo listens below).
      var fld = '<div class="field"><div class="f-label"><label for="af-url">Link</label></div><div class="inp' + (l ? '' : ' focus') + '">' + I('link', 16) + '<input id="af-url" type="url" inputmode="url" autocomplete="off" data-r="' + r + '" value="' + esc(st.afurl || '') + '" placeholder="Paste a link to a file or page"' + (l === 'checking' || l === 'adding' || l === 'linking' ? ' aria-busy="true"' : '') + '></div></div>';
      var gb = '';
      if (o.drive) {
        gb = U.btn('Choose from Google Drive', { v: 'invisible', icon: 'folder', act: o.multi ? P + 'afas=' + (st.afas ? '' : 'true') : 'af:google:' + r, loading: !!st.afopen, loadingText: 'Opening Google Drive…', attrs: o.multi ? { 'aria-haspopup': 'menu', 'aria-expanded': st.afas ? 'true' : 'false' } : null });
        // Two or more position accounts: a 264px menu under the button, left-aligned to it, on phones too (it opens inside the sheet).
        if (o.multi && st.afas) gb = anchor(gb, '<div class="popover menu open-in af-as" role="menu" style="width:264px">' + [['Secretary', 'secretary@aposdsu.org'], ['VP Service', 'service@aposdsu.org']].map(function (x) { return '<a href="#" class="menu-item cm-2line" role="menuitem" data-act="af:google:' + r + '"><div><div>' + x[0] + '</div><div class="t-small muted">' + x[1] + '</div></div></a>'; }).join('') + '</div>');
        gb = '<div class="af-g">' + gb + '</div>';
      }
      var res = '';
      if (l === 'checking') res = '<div class="cm-check af-wait" role="status">' + I('loader-circle', 16, 'spin') + '<div>Checking the link…</div></div>';
      else if (l === 'ok' || l === 'okext' || l === 'linked' || l === 'adding') {
        var fr = '<div class="cm-file">' + sq(f.kind, 40, false, f.th) + '<div class="row-main"><div class="row-title cm-2l">' + esc(f.name) + '</div><div class="row-meta">' + KIND[f.kind][0] + ' · ' + esc(f.site) + '</div></div></div>';
        var ck = [['ok', 'Anyone can open it', l === 'linked' ? TURNED : null]];
        res = fr + '<div class="cm-checks" style="margin-top:16px">' + ck.map(checkRow).join('') + (l === 'okext' || (l === 'adding' && st.aff === 'pdfx') ? '<div class="cm-check">' + I('circle-alert', 16, 'af-warn') + '<div><div>This file isn’t in the chapter’s Drive.</div><div class="t-small muted">If its owner deletes it or stops sharing it, it stops opening.</div></div></div>' : '') + '</div>' +
          '<div style="margin-top:16px">' + U.field({ label: 'Name in APO App', hint: 'Only changes the name in APO App.', inp: { value: f.name } }) + '</div>' + (o.ev ? '' : '<p class="t-small muted" style="margin-top:16px">Every member gets a notification.</p>');
      } else if (AF_FAIL[l === 'linking' ? 'private' : l]) {
        var fl = AF_FAIL[l === 'linking' ? 'private' : l];
        res = '<div class="cm-checks" role="alert">' + checkRow(['bad', fl[0], fl[1]]) + '</div>';
      }
      if (st.blocked) body = U.flash('danger', 'Your browser blocked Google’s sign-in window. Allow pop-ups for this site, then try again.') + '<div style="height:16px"></div>' + body;
      body += '<div class="af-side">' + fld + gb + (res ? '<div class="af-res">' + res + '</div>' : '') + '</div>';
      if (l === 'private' || l === 'linking') primary = fbtn(ctx, 'Turn on link sharing', { v: 'primary', act: 'af:turnon:' + r, loading: l === 'linking', loadingText: 'Turning on…' });
      else primary = fbtn(ctx, 'Add file', { v: 'primary', act: 'af:add:' + r, disabled: !(l === 'ok' || l === 'okext' || l === 'linked'), loading: l === 'adding', loadingText: 'Adding…' });
      busy = l === 'adding';
    }
    var cancel = fbtn(ctx, cancelText, { act: 'close-overlay', disabled: busy });
    var buttons = d ? cancel + other + (primary || '') : (primary || '') + other + cancel;
    var h = SCR.modal(ctx, { title: 'Add file', body: body, foot: buttons, stack: true, cls: 'af-dlg' });
    if (busy) h = noClose(h);
    // Once open, a change inside it (the switch, an upload, a check) redraws its contents without replaying its opening.
    if (st.afm || st.afu || st.afl || st.afas || st.afopen || st.afg) h = h.replace(/class="(dialog|sheet) open-in/, 'class="$1');
    if (st.afg) h += googleStandIn(ctx, 'Choose a file to share with the chapter', r, { ok: 'af:pick:' + r + ':doc', link: 'af:pick:' + r + ':priv', close: P + 'afg=' });
    return h;
  }
  // The demo's moves through the dialog. af:<command>:<route>[:<value>]
  var afTimer = null;
  function afClassify(url, r) {
    var u = String(url || '').trim().toLowerCase();
    if (!u) return ['', ''];
    if (/\s/.test(u) || !/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$|\?|#)/.test(u)) return ['notlink', ''];
    if (/404|missing|deleted/.test(u)) return ['missing', ''];
    if (/unreach|offline|timeout/.test(u)) return ['unreach', ''];
    if ((r === 'files' || r === 'files-manage') && /rush/.test(u)) return ['already', ''];
    var g = /(drive|docs)\.google\.com/.test(u);
    if (/private|signin|login/.test(u)) return g ? ['private', 'priv'] : ['signin', ''];
    if (g) return /outside|agenda|conference/.test(u) ? ['okext', 'pdfx'] : ['ok', 'doc'];
    return ['ok', 'web'];
  }
  function afAct(S, v, api) {
    var p = v.split(':'), cmd = p[0], r = p[1], arg = p.slice(2).join(':');
    if (r !== 'files' && r !== 'files-manage' && r !== 'event-form' && r !== 'ev-org') return false;
    var isF = r === 'files' || r === 'files-manage'; // Shared files' dialog lives on Manage shared files (Kingsley, 2026-12-09)
    var s = S.rs[r] = S.rs[r] || {};
    var KEYS = ['afm', 'afu', 'afp', 'afl', 'aff', 'afurl', 'afg', 'afas', 'afopen', 'afno'];
    var reset = function () { clearInterval(afTimer); KEYS.forEach(function (k) { s[k] = ''; }); };
    var later = function (ms, fn) { setTimeout(function () { if (fn() !== false) api.render(); }, ms); };
    switch (cmd) {
      case 'open': reset(); if (isF) { s.overlay = 'add'; S.overlay = null; } else S.overlay = 'ev-addfile'; if (S.route !== r) { api.go(r); return true; } break;
      case 'mode': { var m = arg === '1' ? 'link' : ''; if ((s.afm || '') === m) return true; reset(); s.afm = m; break; } // one or the other: switching clears the other side
      case 'up': {
        // The device's file chooser is skipped; the bar runs to 100% over 1.5s (reduce motion: it jumps).
        var from = arg === 'resume' ? (+s.afp || 0) : 0; clearInterval(afTimer);
        s.afu = 'progress'; s.afp = from;
        if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { s.afu = 'done'; s.afp = 100; break; }
        var t0 = Date.now() - from * 15;
        afTimer = setInterval(function () {
          if (s.afu !== 'progress' || S.route !== r) { clearInterval(afTimer); return; }
          s.afp = Math.min(100, Math.round((Date.now() - t0) / 15));
          if (s.afp >= 100) { clearInterval(afTimer); s.afu = 'done'; api.render(); return; }
          // Only the bar and its line change between steps, so the dialog doesn't redraw (and replay its opening) each tick.
          var bar = document.querySelector('#device .af-dlg .cm-upbar'), line = bar && bar.nextElementSibling;
          if (bar) { bar.setAttribute('aria-valuenow', s.afp); bar.firstChild.style.width = s.afp + '%'; }
          if (line) line.textContent = 'Uploading… ' + s.afp + '%';
        }, 100);
        break;
      }
      case 'check': {
        if (arg === (s.afurl || '') && s.afl && s.afl !== 'checking') return true; // nothing new to check
        s.afurl = arg; s.afas = ''; var res = afClassify(arg, r);
        if (!res[0]) { s.afl = ''; break; }
        s.afl = 'checking'; s.aff = '';
        later(900, function () { if (s.afl !== 'checking' || s.afurl !== arg) return false; s.afl = res[0]; s.aff = res[1]; });
        break;
      }
      case 'google': s.afas = ''; s.afopen = 'true'; later(600, function () { if (!s.afopen) return false; s.afopen = ''; s.afg = 'true'; }); break;
      case 'pick': { var fd = FOUND[arg] || FOUND.doc; s.afg = ''; s.afurl = fd.url; s.afl = 'checking'; s.aff = ''; later(900, function () { if (s.afl !== 'checking') return false; s.afl = arg === 'priv' ? 'private' : 'ok'; s.aff = arg; }); break; }
      case 'turnon': s.afl = 'linking'; later(900, function () { if (s.afl !== 'linking') return false; s.afl = 'linked'; s.aff = s.aff || 'priv'; }); break;
      case 'add': {
        var isLink = s.afm === 'link';
        if (isLink) s.afl = 'adding'; else s.afu = 'adding';
        later(600, function () {
          var fd2 = FOUND[s.aff] || FOUND.doc;
          if (isF) {
            if (isLink) s.added = s.aff || 'doc'; else s.uploaded = true;
            s.overlay = null; api.toast('Added ' + (isLink ? fd2.name : 'Spring formal flyer') + '. Members will be notified.');
          } else {
            if (isLink) s.links = String((+s.links || 0) + 1); else s.up = String((+s.up || 0) + 1);
            S.overlay = null; if (r === 'ev-org') api.toast('Added.');
          }
          reset();
        });
        break;
      }
      // Manage shared files' new version (demo.js's fup does Shared files'): af:fup:files-manage:ver | :resume
      case 'fup': {
        var from = arg === 'resume' ? (+s.pct || 0) : 0; clearInterval(afTimer);
        if (arg !== 'resume') s.ver = arg === 'ver';
        s.overlay = 'upload'; s.up = 'progress'; s.pct = from; S.overlay = null;
        if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { s.up = 'done'; s.pct = 100; break; }
        var t1 = Date.now() - from * 15;
        afTimer = setInterval(function () {
          if (s.overlay !== 'upload' || s.up !== 'progress' || S.route !== r) { clearInterval(afTimer); return; }
          s.pct = Math.min(100, Math.round((Date.now() - t1) / 15));
          if (s.pct >= 100) { clearInterval(afTimer); s.up = 'done'; api.render(); return; }
          var bar = document.querySelector('#device .cm-upbar'), line = bar && bar.nextElementSibling;
          if (bar) { bar.setAttribute('aria-valuenow', s.pct); bar.firstChild.style.width = s.pct + '%'; }
          if (line) line.textContent = 'Uploading… ' + s.pct + '%';
        }, 100);
        break;
      }
      // Dragging on Manage shared files (desktop): af:drop:files-manage:<id>><folder>. The toast's Undo puts it back.
      case 'drop': {
        var pr = arg.split('>'), id = pr[0], to = pr[1] || '';
        if (!id || id === to) return true;
        var l = String(s.mv || '').split(',').filter(function (m) { return m && m.split('>')[0] !== id; }); l.push(id + '>' + to);
        var before = s.mv || ''; s.mv = l.join(','); s.drag = ''; s.over = '';
        var fo = fdr(to);
        api.toast('Moved ' + (nameOf(id) || 'it') + ' to ' + (fo ? fo.name : 'Shared files') + '.', 'ok', { fn: function () { s.mv = before; } });
        break;
      }
      default: return false;
    }
    api.render();
    return true;
  }
  // The Link field checks a link when it's pasted, when it loses focus, or on Enter (the demo's stand-in for HQ's check).
  function afFire(input, val) {
    var root = input.closest('.app-ui'); if (!root) return;
    var b = document.createElement('button'); b.type = 'button'; b.hidden = true; b.setAttribute('data-act', 'af:check:' + input.getAttribute('data-r') + ':' + String(val).trim()); root.appendChild(b); b.click(); if (b.parentNode) b.parentNode.removeChild(b);
  }
  document.addEventListener('paste', function (e) { var t = e.target; if (t && t.id === 'af-url') setTimeout(function () { afFire(t, t.value); }, 0); });
  document.addEventListener('change', function (e) { var t = e.target; if (t && t.id === 'af-url') afFire(t, t.value); });
  // New email's Message toolbar (data-rte-m): the same commands as the event form's; "First name" types {first name} at the cursor.
  document.addEventListener('mousedown', function (e) {
    var rb = e.target.closest && e.target.closest('[data-rte-m]'); if (!rb) return;
    e.preventDefault();
    var c = rb.getAttribute('data-rte-m'), ed = rb.closest('.rte').querySelector('.rte-b'); ed.focus();
    if (c === 'fname') document.execCommand('insertText', false, '{first name}');
    else if (c === 'heading') document.execCommand('formatBlock', false, 'h3');
    else if (c === 'link') document.execCommand('createLink', false, 'https://example.org');
    else if (c === 'image') document.execCommand('insertHTML', false, '<figure class="rte-img" contenteditable="false"><span>Image (placeholder)</span></figure><p><br></p>');
    else if (c === 'table') document.execCommand('insertHTML', false, '<table class="rte-tbl"><tr><th>What</th><th>Who</th></tr><tr><td>&nbsp;</td><td>&nbsp;</td></tr></table><p><br></p>');
    else if (c === 'clear') { document.execCommand('removeFormat'); document.execCommand('formatBlock', false, 'p'); }
    else document.execCommand(c);
  });
  // Dragging on Manage shared files (desktop, a mouse; Kingsley, 2026-12-09): the handle lifts a file or folder; a folder row or tile,
  // or a breadcrumb item, takes it. A folder never goes into itself or a folder inside it.
  var dragId = null;
  function dropOk(to) { return dragId && to !== dragId && !(fdr(dragId) && under(to, dragId)); }
  function clearDrag() { Array.prototype.forEach.call(document.querySelectorAll('#device .cm-dragged, #device .cm-drop'), function (n) { n.classList.remove('cm-dragged', 'cm-drop'); }); }
  document.addEventListener('dragstart', function (e) {
    var h = e.target.closest && e.target.closest('[data-drag]'); if (!h) return;
    dragId = h.getAttribute('data-drag'); e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', nameOf(dragId)); } catch (x) { /* older browsers */ }
    var r = h.closest('tr, .row, .tile, .cm-ftile'); if (r) setTimeout(function () { r.classList.add('cm-dragged'); }, 0);
  });
  document.addEventListener('dragend', function () { dragId = null; clearDrag(); });
  document.addEventListener('dragover', function (e) {
    if (!dragId) return; var t = e.target.closest && e.target.closest('[data-fdrop]');
    Array.prototype.forEach.call(document.querySelectorAll('#device .cm-drop'), function (n) { if (n !== t) n.classList.remove('cm-drop'); });
    if (!t || !dropOk(t.getAttribute('data-fdrop'))) { e.dataTransfer.dropEffect = 'none'; return; }
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'; t.classList.add('cm-drop');
  });
  document.addEventListener('drop', function (e) {
    var t = dragId && e.target.closest && e.target.closest('[data-fdrop]'); if (!t) return;
    var to = t.getAttribute('data-fdrop'); if (!dropOk(to)) return; e.preventDefault();
    var root = t.closest('.app-ui'), b = document.createElement('button'); b.type = 'button'; b.hidden = true;
    b.setAttribute('data-act', 'af:drop:files-manage:' + dragId + '>' + to); dragId = null; clearDrag();
    if (root) { root.appendChild(b); b.click(); if (b.parentNode) b.parentNode.removeChild(b); }
  });
  // In a file's preview, the Left and Right arrow keys move to the previous and next file (Components › File preview › Moving).
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    var t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var b = document.querySelector('#device .fp-dlg [data-pv="' + (e.key === 'ArrowLeft' ? 'prev' : 'next') + '"]');
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
  });
  window.ADDFILE = { dialog: addFileDialog, act: afAct, thumb: THUMB };

  // link: a link from outside Drive (removing it says the page at the link isn't changed, 2026-12-08).
  // Manage shared files' menu for a file (Kingsley, 2026-12-09: Move to… and Star for everyone join it). f: the file, when known.
  function rowMenu(ctx, gone, up, inPreview, link, f) {
    var id = f ? f.id : gone ? 'f5' : up ? 'fu' : link ? 'f8' : 'f1', all = isAll(id);
    // An uploaded file's menu starts with "Upload a new version…": the file chooser (the demo skips it), then the upload dialog.
    var items = (gone ? '<a href="#" class="menu-item"' + DRIVE + '>' + I('external-link', 16) + 'Open in Google Drive</a><div class="menu-div"></div>' : '') +
      (up ? '<a href="#" class="menu-item" data-act="fup:ver">' + I('upload', 16) + 'Upload a new version…</a>' : '') +
      '<a href="#" class="menu-item" data-act="rsm:files:fmenu=|pvm=|overlay=move|mvid=' + id + '|mvto=">' + I('folder-input', 16) + 'Move to…</a>' +
      '<a href="#" class="menu-item" data-act="rsm:files:fmenu=|overlay=' + (up ? 'renameup' : link ? 'renamelink' : 'rename') + '">' + I('pencil', 16) + 'Rename…</a>' +
      '<a href="#" class="menu-item" data-act="rsm:files:fmenu=|pvm=|all=' + listWith(FX.all, id, !all) + '|toast=' + (all ? 'Unstarred for everyone.' : 'Starred for everyone.') + '">' + I('star', 16) + (all ? 'Unstar for everyone' : 'Star for everyone') + '</a>' +
      '<div class="menu-div"></div><a href="#" class="menu-item danger" data-act="rsm:files:fmenu=|overlay=' + (up ? 'removeup' : link ? 'removelink' : 'remove') + '">' + I('trash-2', 16) + 'Remove…</a>';
    // A short menu, so it opens under its button at every size, phones too.
    return pop(items, { right: true });
  }
  function filterSheet(ctx, st, manage) {
    var body = U.field({ label: 'Kind', inp: { value: 'Any kind', select: true } }) + U.field({ label: 'Added by', inp: { value: 'Anyone', select: true } }) + (manage ? '<div style="margin-top:16px">' + U.check(!!st.filter, 'Only files that no longer open') + '</div>' : '');
    // Tablets: the 360px popover under the button; filters apply as they change, and "Clear all" is a link at its bottom.
    if (ctx.size !== 'phone') return '<div class="popover open-in cm-r cm-fpop" role="dialog" aria-label="Filter files">' + body + '<div class="cm-fpop-f"><a href="#" data-act="rsm:files:filter=|overlay=">Clear all</a></div></div>';
    var clear = U.btn('Clear all', { v: 'invisible', size: 'lg', act: 'rs:files:filter:' }), show = U.btn(st.filter ? 'Show 1 file' : 'Show ' + filesAll().length + ' files', { v: 'primary', size: 'lg', act: 'rsm:files:overlay=' });
    return SCR.sheet(ctx, { title: 'Filter files', body: body, foot: ctx.size === 'phone' ? clear + '<span style="flex:1"></span>' + show : show + clear });
  }
  function sortMenu(ctx) {
    // Choosing the checked item again reverses it; the arrow after it says which way it runs.
    var items = [['Name', 0], ['Date added', 1], ['Last updated', 0]].map(function (x) { return '<a href="#" class="menu-item" role="menuitemradio" aria-checked="' + !!x[1] + '" data-act="rs:files:overlay:"' + (x[1] ? ' aria-label="Date added, newest first"' : '') + '><span style="width:16px;display:inline-flex">' + (x[1] ? I('check', 16) : '') + '</span>' + x[0] + (x[1] ? I('arrow-down', 16, 'cm-dir') : '') + '</a>'; }).join('');
    if (ctx.size === 'phone') return SCR.sheet(ctx, { title: 'Sort files', body: '<div class="more-list">' + items + '</div>' });
    return pop(items, { right: true });
  }
  // st.role: manager | multi | noaccount | member ; st.view: list | grid (or 0/1) ; st.empty ; st.loading ; st.failed ; st.q ; st.filter ; st.nomatch
  // st.overlay: add (the Add file dialog; its af* keys are above) | preview (st.pv: the file's id; st.pvs: load | none; st.pvm: its "…" open) |
  //   upload (a new version: st.ver) | upmenu | rowmenu | gonemenu | rename | remove | renameup | removeup | filter | sort |
  //   move (st.mvid, st.mvto) | newfolder (st.nfErr: empty | dup) | renamef | removef (st.mvid)
  // st.added (a link just added: a FOUND key) ; st.uploaded ; st.blocked (Google's window blocked)
  // Folders and stars (Kingsley, 2026-12-09): st.folder (from the address, files:<folder>) ; st.mine, st.all (ids starred by you / for everyone,
  //   comma-separated) ; st.starm (a star's menu open) ; st.fmenu (a row's "…" open) ; st.mv (moves, id>folder, comma-separated) ;
  //   st.newf (a folder just made) ; st.rmf (folders removed) ; st.drag, st.over (a drag's still frame) ; st.manage (Manage shared files draws this)
  S.files = function (ctx, st) {
    st = st || {};
    var d = isD(ctx), role = st.role || 'manager', manage = !!st.manage;
    var view = st.view === 'grid' || st.view === 1 || st.view === '1' ? 'grid' : 'list';
    var inl = ctx.size !== 'phone';
    OPEN = st.overlay;
    var own = filesAll().some(function (f) { return f.id === 'f1'; }); // folders hold Typical's files (Edge cases adds to them); Busy's 80 and New chapter have none
    var rmf = String(st.rmf || '').split(',');
    var folders = own ? FOLDERS.concat(st.newf ? [{ id: 'nf', name: 'Spring formal', parent: st.folder === 'nf' ? '' : String(st.folder || ''), by: D.me, added: 'Mar 15', updated: 'Mar 15' }] : []).filter(function (fo) { return rmf.indexOf(fo.id) < 0; }) : [];
    var ids = function (v, dflt) { return (v == null ? (own ? dflt : '') : String(v)).split(',').filter(Boolean); };
    FX = { manage: manage, canAll: role !== 'member', folders: folders, par: {}, inMap: {}, folder: '', starm: st.starm || '', fmenu: st.fmenu || '', drag: st.drag || '', over: st.over || '', hov: st.hov || '', mine: ids(st.mine, 'f2'), all: ids(st.all, 'f1,policies') };
    FX.own = own;
    String(st.mv || '').split(',').filter(Boolean).forEach(function (m) { var p = m.split('>'); if (fdr(p[0])) FX.par[p[0]] = p[1] || ''; else FX.inMap[p[0]] = p[1] || ''; });
    var cur = fdr(st.folder) ? st.folder : '', here = fdr(cur), trail = pathTo(cur);
    FX.folder = cur;
    if (FX.inMap.fu == null) FX.inMap.fu = cur; if (FX.inMap.fn == null) FX.inMap.fn = cur; // what was just added lands in the folder it was added to
    var title = here ? here.name : manage ? 'Manage shared files' : 'Shared files';
    var back = here ? (trail.length > 1 ? trail[trail.length - 2].name : manage ? 'Manage shared files' : 'Shared files') : null;
    // Shared files has no buttons (Kingsley, 2026-12-09). Manage shared files: New folder and a green Add file, on the title line on tablet
    // and desktop; under the title on phones, side by side, Add file first.
    var add = function (full) { return U.btn('Add file', { v: 'primary', size: 'lg', icon: 'plus', cls: full ? 'grow' : '', act: 'af:open:files' }); };
    var nf = function (full) { return U.btn('New folder', { size: 'lg', icon: 'folder-plus', cls: full ? 'grow' : '', act: 'rsm:files:overlay=newfolder|nfErr=' }); };
    var header = head(ctx, title, null, manage && inl ? '<div class="ph-acts">' + nf() + add() + '</div>' : '');
    // Two or more levels down: the breadcrumb path under the header (Components › Breadcrumb path).
    // On desktop the path takes the way back's place in the header row (deskPath), so nothing is said twice.
    var deskPath = d && trail.length > 1 ? [[manage ? 'Manage shared files' : 'Shared files', 'files', '']].concat(trail.slice(0, -1).map(function (fo) { return [fo.name, 'files:' + fo.id, fo.id]; })) : null;
    if (trail.length > 1 && !d) header += '<nav class="ft-path cm-path" aria-label="Where you are in Shared files"><a href="#" data-go="files" data-fdrop="">' + (manage ? 'Manage shared files' : 'Shared files') + '</a>' + trail.slice(0, -1).map(function (fo) { return '<span class="ft-sep" aria-hidden="true">/</span><a href="#" data-go="files:' + fo.id + '" data-fdrop="' + fo.id + '">' + esc(fo.name) + '</a>'; }).join('') + '<span class="ft-sep" aria-hidden="true">/</span><span class="cur" aria-current="page">' + esc(here.name) + '</span></nav>';
    if (manage && !inl) header += '<div class="btn-row cm-fhead">' + add(true) + nf(true) + '</div>'; // phones: under the title and the path
    var DD = { fkind: ['Any kind', 'Google Docs', 'Google Sheets', 'Google Slides', 'PDFs', 'Images', 'Web pages', 'Other files'], fby: ['Anyone'].concat(filesAll().map(function (f) { return U.name(D.member(f.by)); }).filter(function (n, i, a) { return a.indexOf(n) === i; })), fst: ['Any', 'Opens', 'No longer available'] };
    var KIND_AT = ['', 'doc', 'sheet', 'slides', 'pdf', 'image', 'web', 'other'];
    var ddAt = function (k) { return k === 'fst' && st.filter ? 2 : +String(st[k] || '0').replace(':', '') || 0; };
    var stAt = ddAt('fst'), stGone = stAt === 2, fk = ddAt('fkind'), fb = ddAt('fby');
    var q = String(st.q || '').trim().toLowerCase();
    var flat = !!(stAt || fk || fb || q); // searching and filtering list matching files flat, from every folder (inside a folder: it and the folders in it)
    var files = filesAll().filter(function (f) { return (!stAt || stGone === !!f.gone) && (!fk || f.kind === KIND_AT[fk]) && (!fb || U.name(D.member(f.by)) === DD.fby[fb]); });
    // A link just added (Shared files › Adding a file › Link): at the top, with its kind and site.
    var fa = st.added ? FOUND[st.added] || FOUND.doc : null;
    if (fa && !stGone && (!fk || KIND_AT[fk] === fa.kind) && (!fb || DD.fby[fb] === U.name(ME()))) files = [{ id: 'fn', name: fa.name, kind: fa.kind, site: fa.site, th: fa.th, added: 'Mar 15', by: D.me, desc: fa.kind === 'web' ? 'Tickets for the spring formal, designed in Canva.' : null }].concat(files);
    if (st.uploaded && !stGone && (!fk || fk === 4) && (!fb || DD.fby[fb] === U.name(ME()))) { var ui = st.uploaded === 'earlier' ? files.map(function (f) { return f.id; }).indexOf('f4') : 0; files.splice(Math.max(0, ui), 0, upFile(st)); } // newest first: an earlier one keeps its place by date
    var allFiles = files;
    var shownFolders = flat ? [] : kidFolders(cur);
    if (flat) files = files.filter(function (f) { return (!q || f.name.toLowerCase().indexOf(q) >= 0) && (!cur || under(where(f), cur)); });
    else files = files.filter(function (f) { return where(f) === cur; });
    var fEmpty = !!st.filterEmpty || ((stAt || fk || fb) && !files.length); // the catalogue's frame, or filters that leave nothing
    var noMatch = !!st.nomatch || (q && !files.length && !fEmpty);
    // Desktop: Kind, Added by and Status are menus of choices under their buttons; a choice filters the table and adds its chip.
    var dd = function (t, k) {
      var open = st.dd === k, cur2 = ddAt(k), on = cur2 > 0;
      var b = '<button type="button" class="btn" aria-haspopup="listbox" aria-expanded="' + open + '" data-act="rs:files:dd:' + (open ? '' : k) + '"><span class="lt">' + esc(t) + '</span>' + (on ? U.counter(1) : '') + I('chevron-down', 16) + '</button>';
      return '<span class="sel-anchor">' + b + (open ? '<div class="popover menu open-in sel-menu" role="listbox" aria-label="' + esc(t) + '">' + U.selectItems({ options: DD[k], cur: DD[k][cur2], pick: 'rsm:files:dd=|' + (k === 'fst' ? 'filter=false|fst=' : k + '=') }) + '</div>' : '') + '</span>';
    };
    var chipN = (fk ? 1 : 0) + (fb ? 1 : 0) + (stAt ? 1 : 0);
    var search = U.input({ icon: 'search', ph: here ? 'Search ' + here.name : 'Search files', value: st.q || '', clear: !!st.q });
    var row = '<div class="searchrow' + (d ? ' cm-sr' : '') + '">' + search + (d ? dd('Kind', 'fkind') + dd('Added by', 'fby') + (manage ? dd('Status', 'fst') : '') : '') + (function () { var ph = ctx.size === 'phone', sb = U.btn(ph ? '' : 'Sort', { icon: 'arrow-up-down', v: ph ? 'icon' : null, aria: ph ? 'Sort' : null, size: d ? null : 'lg', cls: ph ? 'cm-ib' : '', act: 'rs:files:overlay:sort' }); return inl && st.overlay === 'sort' ? anchor(sb, sortMenu(ctx)) : sb; })() +
      (d ? '' : (function () { var fb2 = '<button type="button" class="btn lg" data-act="rs:files:overlay:filter">' + I('sliders-horizontal', 16) + '<span class="lt">Filter</span>' + (chipN ? U.counter(chipN) : '') + '</button>'; return inl && st.overlay === 'filter' ? anchor(fb2, filterSheet(ctx, st, manage)) : fb2; })()) + '</div>';
    var CLEAR = 'rsm:files:filter=false|filterEmpty=false|fst=|fkind=|fby=|dd=';
    var chipB = function (k, label, val, act) { return '<button type="button" class="chip" aria-label="Remove filter: ' + label + ' is ' + esc(val) + '" data-act="' + act + '">' + label + ' <b>' + esc(val) + '</b>' + I('x', 16) + '</button>'; };
    var chipL = (fk ? chipB('fkind', 'Kind', DD.fkind[fk], 'rsm:files:fkind=|filterEmpty=false') : '') + (fb ? chipB('fby', 'Added by', DD.fby[fb], 'rsm:files:fby=|filterEmpty=false') : '') + (stAt || st.filterEmpty ? chipB('fst', 'Status', DD.fst[stAt || 2], 'rsm:files:filter=false|fst=|filterEmpty=false') : '');
    var chips = chipL ? '<div class="chips">' + chipL + '<a href="#" data-act="' + CLEAR + '">Clear filters</a></div>' : '';
    var sw = U.segs([['List', 'list'], ['Large icons', 'layout-grid']], view === 'grid' ? 1 : 0, { icons: true, aria: 'View', act: 'rs:files:view' });
    var nav = manage ? 'files-manage' : 'files', width = d ? 'wide' : '';
    if (st.failed) return { nav: nav, back: back, body: header + U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: bsz(ctx) }) + '</div>' }) };
    if (st.empty || (!filesAll().length && !st.added && !st.uploaded)) { // nothing shared yet (New chapter's data too)
      var inner0 = U.empty({ icon: 'folder', title: 'No shared files yet', text: manage ? 'Add the files the chapter needs, like schedules and handbooks.' : 'Files your officers share show up here.' }); // Manage: the header's Add file is right above
      return { nav: nav, back: back, width: width, body: header + U.box({ body: inner0 }), overlay: overlayFor(ctx, st), toast: st.toast };
    }
    var listOf = function (fos, fs, fl) {
      if (view === 'grid') return fileTiles(ctx, fos, fs, fl);
      if (d) return fileTable(ctx, fos, fs, fl);
      return fos.map(function (fo) { return folderRow(ctx, fo, allFiles); }).join('') + fs.map(function (f) { return fileRow(ctx, f, fl); }).join('');
    };
    var inner;
    if (st.loading) inner = view === 'grid' ? skelTiles() : d ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Kind</th><th>Added by</th><th>Added</th><th>Last updated</th></tr></thead></table></div>' + U.skelRows(5) : U.skelRows(3);
    else if (fEmpty) inner = U.empty({ icon: 'search', title: 'Nothing matches these filters.', btn: U.btn('Clear filters', { size: bsz(ctx), act: CLEAR }) });
    else if (noMatch) inner = U.empty({ icon: 'search', title: 'No files match “' + esc(st.q || 'minutes') + '”.', btn: U.btn('Clear search', { size: bsz(ctx), act: 'rsm:files:nomatch=false|q=' }) });
    else if (!shownFolders.length && !files.length) inner = U.emptyRow(manage && d ? 'This folder is empty. Add a file, or drag one here.' : 'This folder is empty.');
    else inner = listOf(shownFolders, files, flat);
    var menuUp = (st.fmenu || st.starm || st.overlay === 'rowmenu' || st.overlay === 'gonemenu' || st.overlay === 'upmenu' || st.overlay === 'linkmenu');
    var count = st.loading ? '–' : noMatch || fEmpty ? 0 : shownFolders.length + files.length;
    var box = U.box({ cls: menuUp || FX.over ? 'cm-open' : '', head: '<h2 class="t-section">' + (here && !flat ? 'In this folder' : 'Files') + '</h2>' + U.counter(count), aside: '<span>Date added</span>' + sw, body: inner });
    // The Starred box: the top level of Shared files only, what's starred for everyone first, then the member's own (Stars).
    var starred = '', sF = [];
    if (!manage && !cur && !flat && !st.loading && !st.filterEmpty) {
      var sIds = FX.all.concat(FX.mine.filter(function (x) { return FX.all.indexOf(x) < 0; }));
      var sFo = [];
      sIds.forEach(function (id) { var fo = fdr(id); if (fo) sFo.push(fo); else { var f = allFiles.filter(function (x) { return x.id === id; })[0]; if (f) sF.push(f); } });
      FX.top = true;
      if (sFo.length + sF.length) starred = U.box({ cls: menuUp ? 'cm-open' : '', head: '<h2 class="t-section">Starred</h2>' + U.counter(sFo.length + sF.length), body: listOf(sFo, sF, true).replace(/data-fdrop="[^"]*"/g, '') }) + '<div style="height:' + (d ? 24 : 16) + 'px"></div>';
      FX.top = false;
    }
    // What Previous and Next move through: the list as shown; opened from the Starred box, the starred files; from a notification or a
    // link, the files of its own folder.
    PV_LIST = files.filter(function (f) { return !f.gone; });
    var pvf = st.pv && allFiles.filter(function (f) { return f.id === st.pv; })[0];
    if (pvf && PV_LIST.indexOf(pvf) < 0) PV_LIST = (sF.indexOf(pvf) >= 0 ? sF : allFiles.filter(function (f) { return where(f) === where(pvf); })).filter(function (f) { return !f.gone; });
    var toast = st.addedToast ? U.toast('Added ' + (fa ? fa.name : 'Service hours guide') + '. Members will be notified.') : st.upToast ? U.toast(st.upToast === 'updated' ? 'Updated. The link stays the same.' : 'Added Spring formal flyer. Members will be notified.') : st.toast;
    // A link to a file that's gone from the list, or stopped opening: the list, and why the file isn't there (Previewing a file).
    var goneLink = st.goneLink ? U.flash('attention', st.goneLink === 'broken' ? 'Rush week schedule doesn’t open anymore.' : 'This file isn’t in Shared files anymore.') + '<div style="height:16px"></div>' : '';
    return { nav: nav, back: back, deskPath: deskPath, width: width, body: header + goneLink + row + chips + starred + box, overlay: overlayFor(ctx, st), toast: toast };
  };
  // Manage shared files (Kingsley, 2026-12-09): the same page with the managing controls. Its acts name its own route.
  S['files-manage'] = function (ctx, st) {
    var o = {}; for (var k in st || {}) o[k] = st[k]; o.manage = true;
    var page = S.files(ctx, o);
    var fix = function (h) {
      return typeof h !== 'string' ? h : h.replace(/\b(rsm?):files:/g, '$1:files-manage:').replace(/\b(af:[a-z]+):files\b/g, '$1:files-manage').replace(/data-r="files"/g, 'data-r="files-manage"')
        .replace(/data-go="files(:|")/g, 'data-go="files-manage$1').replace(/data-act="fup:([a-z]*)"/g, 'data-act="af:fup:files-manage:$1"');
    };
    page.body = fix(page.body); page.overlay = fix(page.overlay);
    if (page.deskPath) page.deskPath = page.deskPath.map(function (x) { return [x[0], x[1].replace(/^files/, 'files-manage'), x[2]]; });
    return page;
  };
  // Move to… (Manage shared files): every folder as one choice, the top level first. st.mvid: what moves ; st.mvto: the chosen folder ('top' for the top level).
  function mvList(st, id, to) { var l = String(st.mv || '').split(',').filter(function (m) { return m && m.split('>')[0] !== id; }); if (to !== null) l.push(id + '>' + to); return l.join(','); }
  function moveDialog(ctx, st) {
    var id = st.mvid || 'f7', fo = fdr(id), f = fo ? null : filesAll().filter(function (x) { return x.id === id; })[0];
    var nm = fo ? fo.name : f ? f.name : 'Rush week poster', now = fo ? parentOf(fo) : f ? where(f) : '';
    var to = st.mvto == null || st.mvto === '' ? null : st.mvto === 'top' ? '' : st.mvto;
    var rows = [['', 'Shared files', 0]];
    (function walk(pid, depth) { kidFolders(pid).forEach(function (k) { if (fo && under(k.id, fo.id)) return; rows.push([k.id, k.name, depth]); walk(k.id, depth + 1); }); })('', 1);
    var list = '<div class="cm-mvlist" role="radiogroup" aria-label="Folders">' + rows.map(function (r) {
      var isNow = r[0] === now, on = to === r[0];
      return '<div class="cm-mvrow' + (on ? ' on' : '') + (isNow ? ' now' : '') + '" role="radio" aria-checked="' + on + '"' + (isNow ? ' aria-disabled="true"' : ' tabindex="' + (on ? 0 : -1) + '" data-act="rsm:files:mvto=' + (r[0] || 'top') + '"') + ' style="padding-left:' + (12 + r[2] * 24) + 'px">' + I('folder', 16, 'muted') + '<span class="nm">' + esc(r[1]) + '</span>' + (isNow ? '<span class="t-small muted">Here now</span>' : on ? I('check', 16) : '') + '</div>';
    }).join('') + '</div>';
    var dest = to === null ? '' : to ? fdr(to).name : 'Shared files';
    var primary = fbtn(ctx, 'Move here', { v: 'primary', disabled: to === null, act: 'rsm:files:overlay=|mvid=|mvto=|mv=' + mvList(st, id, to) + '|toast=Moved ' + nm + ' to ' + dest + '.' });
    return SCR.modal(ctx, { title: 'Move ' + nm, body: list, foot: foot(ctx, primary, fbtn(ctx, 'Cancel', { act: 'rsm:files:overlay=|mvid=|mvto=' })), stack: true, cls: 'cm-mvdlg' });
  }
  function newFolderDialog(ctx, st) {
    var here = fdr(FX.folder), e = st.nfErr;
    return kbd(ctx, SCR.modal(ctx, { cls: ctx.size === 'phone' ? 'cm-kbd' : '', title: 'New folder', body: U.field({ label: 'Name', hint: here ? 'It goes in ' + here.name + '.' : null, inp: { value: e === 'empty' ? '' : e === 'dup' ? 'Flyers' : 'Spring formal', state: e ? 'error' : 'focus' }, err: e === 'dup' ? 'There’s already a folder called Flyers here.' : e ? 'Give the folder a name.' : null }),
      foot: foot(ctx, fbtn(ctx, 'Create folder', { v: 'primary', act: 'rsm:files:overlay=|nfErr=|newf=true|toast=Folder created.' }), fbtn(ctx, 'Cancel', { act: 'rsm:files:overlay=|nfErr=' })), stack: true }));
  }
  function folderDialogs(ctx, st) {
    var fo = fdr(st.mvid) || FX.folders[0]; if (!fo) return '';
    if (st.overlay === 'renamef') return kbd(ctx, SCR.modal(ctx, { cls: ctx.size === 'phone' ? 'cm-kbd' : '', title: 'Rename folder', body: U.field({ label: 'Name', inp: { value: fo.name, state: 'focus' } }), foot: foot(ctx, fbtn(ctx, 'Save', { v: 'primary', act: 'rsm:files:overlay=|mvid=|toast=Renamed.' }), fbtn(ctx, 'Cancel', { act: 'rsm:files:overlay=|mvid=' })), stack: true }));
    var m = kidFolders(fo.id).length, n = filesAll().filter(function (f) { return where(f) === fo.id; }).length;
    var parts = [n ? n + (n === 1 ? ' file' : ' files') : '', m ? m + (m === 1 ? ' folder' : ' folders') : ''].filter(Boolean);
    var text = !parts.length ? 'Nothing is in it.' : 'Its ' + parts.join(' and ') + (n + m > 1 ? ' come' : ' comes') + ' out of Shared files too. The files stay where they are, and anyone with a link can still open them. Nobody is notified.';
    return confirm(ctx, { title: 'Remove the ' + fo.name + ' folder?', text: text, btn: fbtn(ctx, 'Remove folder', { v: 'danger', act: 'rsm:files:overlay=|mvid=|rmf=' + (st.rmf ? st.rmf + ',' : '') + fo.id + '|toast=Removed from the list.' }), cancelAct: 'rsm:files:overlay=|mvid=' });
  }
  // Renaming is the whole task, so its phone sheet keeps focus in the field: drawn with the keyboard up (Dialog and sheet › With the keyboard up).
  function kbd(ctx, html) { return ctx.size === 'phone' ? html + '<div class="cm-kb" aria-hidden="true">Keyboard</div>' : html; }
  function renameDialog(ctx, st, name, drive) {
    return kbd(ctx, SCR.modal(ctx, { cls: ctx.size === 'phone' ? 'cm-kbd' : '', title: 'Rename file', body: U.field({ label: 'Name in APO App', inp: { value: st.renameErr ? '' : name, state: st.renameErr ? 'error' : 'focus' }, err: st.renameErr ? 'Give the file a name.' : null }) + (drive ? '<p class="t-small muted" style="margin-top:8px;overflow-wrap:anywhere">Name in Drive: ' + esc(drive) + '</p>' : ''), foot: foot(ctx, fbtn(ctx, 'Save', { v: 'primary', act: 'rsm:files:overlay=|toast=Renamed.' }), fbtn(ctx, 'Cancel', { act: 'rs:files:overlay:' })), stack: true }));
  }
  // "New version of Spring formal flyer" (Shared files › Adding a file › Upload › A new version): 480px on tablet and desktop, a sheet on phones. The demo skips the
  // device's file chooser and opens this at once. st.up: progress | done | adding | big | kind | stopped | gdown | nosetup ; st.pct ; st.ver (a new version)
  function uploadDialog(ctx, st) {
    var u = st.up || 'progress', ver = !!st.ver, pct = st.pct == null || st.pct === '' ? (u === 'progress' ? 45 : 100) : Math.max(0, Math.min(100, +st.pct));
    var file = u === 'big' ? ['pdf', 'Spring_formal_flyer.pdf', 'PDF · 64 MB'] : u === 'kind' ? ['other', 'Spring_formal_flyer.key', 'File · 3.1 MB'] : ['pdf', 'Spring_formal_flyer.pdf', 'PDF · 2.4 MB'];
    var fileR = '<div class="cm-file">' + sq(file[0], 40) + '<div class="row-main"><div class="row-title cm-2l">' + esc(file[1]) + '</div><div class="row-meta">' + esc(file[2]) + '</div></div></div>';
    var again = 'fup:' + (ver ? 'ver' : ''), close = 'rsm:files:overlay=|up=|pct=';
    var PROB = {
      big: ['Spring_formal_flyer.pdf is 64 MB. Files can be up to 50 MB.', 'Choose another file', again],
      kind: ['The app takes PDFs, images, and Word, Excel and PowerPoint files.', 'Choose another file', again],
      stopped: ['The upload stopped. Try again.', 'Try again', 'fup:resume'],
      gdown: ['Google didn’t answer. Try again in a minute.', 'Try again', again],
      full: ['The chapter’s Google storage is full. Ask whoever manages the chapter’s Google Workspace to make room.', null, null],
      busy: ['Google is getting too many files from the app at once. Try again in a few minutes.', 'Try again', again],
      lost: ['The app can’t upload files right now. Ask the system admin to fix it. The System page tells them how.', null, null],
      nochange: ['Google won’t let the app change this file. Ask whoever manages the chapter’s shared drive to check that the app’s files account can edit it, or add this version as a new file.', null, null],
      nosetup: ['Uploads aren’t set up yet. Ask the system admin to choose where the app keeps them.', null, null]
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
        (ver ? '<p class="t-small muted" style="margin-top:16px">This replaces the file members see now. The old version stays in the file’s history in Google Drive for 30 days.</p>' : '<div style="margin-top:16px">' + U.field({ label: 'Name in APO App', hint: 'Only changes the name in APO App.', inp: { value: 'Spring formal flyer' } }) + '</div>' +
          '<p class="t-small muted" style="margin-top:16px">The app keeps it in HQ shared files, in the chapter’s Drive, where anyone with the link can open it. Every member gets a notification.</p>');
      var addAct = ver ? 'seq:rs:files:up:adding~600~rsm:files:overlay=|up=|pct=|ver=false|uploaded=' + (st.uploaded === true ? 'true' : 'earlier') + '|newver=true|toast=Updated. The link stays the same.'
        : 'seq:rs:files:up:adding~600~rsm:files:overlay=|up=|pct=|uploaded=true|toast=Added Spring formal flyer. Members will be notified.';
      var primary = fbtn(ctx, ver ? 'Update file' : 'Add file', { v: 'primary', act: addAct, disabled: !done, loading: u === 'adding', loadingText: ver ? 'Updating…' : 'Adding…' });
      // Cancel stops the upload; HQ deletes the half-made file.
      var cancel2 = fbtn(ctx, 'Cancel', { act: close });
      buttons = isD(ctx) ? cancel2 + primary : primary + cancel2;
    }
    return SCR.modal(ctx, { title: ver ? 'New version of Spring formal flyer' : 'Upload to shared files', body: body, foot: buttons, stack: true });
  }
  // The file preview (Components › File preview): desktop a 960px dialog 80% tall, tablet the tablet dialog, phones a full-screen sheet.
  // st.pv: the file's id; st.pvs: load (the spinner) | none (no preview); st.pvm: its "…" menu open.
  var PV_LIST = FILES.filter(function (f) { return !f.gone; });
  function linkCard(f) {
    // The reader's link preview card (Components › Link preview card), its image on top: a large share image.
    // Its image is the same share image the row's thumbnail shows. A page that gives no image: the text takes the full width.
    if (!f.th) return U.linkCard({ kind: 'web', site: f.site, fav: f.site.charAt(0).toUpperCase(), title: f.name, desc: f.desc, url: 'https://' + f.site + '/' });
    return U.linkCard({ kind: 'web', site: f.site, fav: f.site.charAt(0).toUpperCase(), title: f.name, desc: f.desc, img: 'top', alt: 'The page’s preview image', url: 'https://' + f.site + '/' })
      .replace(/(<span class="lp-im top"[^>]*>)<svg[\s\S]*?<\/svg>/, '$1<img class="fp-lpimg" src="' + THUMB[f.th || 'web'] + '" alt="">');
  }
  function previewDialog(ctx, st, manage) {
    var list = PV_LIST.length ? PV_LIST : filesAll().filter(function (f) { return !f.gone; });
    if (!list.length) return '';
    var i = 0; list.forEach(function (f, k) { if (f.id === st.pv) i = k; });
    var f = list[i], phone = ctx.size === 'phone', d = isD(ctx), bs = d ? 'md' : 'lg';
    var other = f.site && !/google\.com$/.test(f.site); // a link outside Drive opens as a link
    // Moving keeps the dialog in place: only its contents change, so it doesn't replay its opening (st.pvx).
    var go = function (k) { return 'rsm:files:pv=' + list[k].id + '|pvm=|pvs=|pvx=true'; };
    var prev = U.btn('', { v: phone ? null : 'invisible', icon: 'chevron-left', aria: 'Previous file', size: bs, act: go(Math.max(0, i - 1)), disabled: i === 0, attrs: { 'data-pv': 'prev' } });
    var next = U.btn('', { v: phone ? null : 'invisible', icon: 'chevron-right', aria: 'Next file', size: bs, act: go(Math.min(list.length - 1, i + 1)), disabled: i === list.length - 1, attrs: { 'data-pv': 'next' } });
    var openT = other ? 'Open link' : 'Open in Google Drive', tab = ctx.size === 'tablet'; // tablets: "Open", so the name keeps its room
    var open = U.btn(tab ? 'Open' : openT, { aria: tab ? openT : null, icon: 'external-link', size: bs, full: phone, cls: phone ? 'grow' : '', act: other ? 'toast:Opens in a new tab.' : 'toast:Opens in Google Drive.' });
    var mb = manage ? U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for ' + f.name, size: bs, act: 'rsm:files:pvm=' + (st.pvm ? '' : 'true') }) : '';
    if (mb && st.pvm) mb = anchor(mb, rowMenu(ctx, false, !!f.uploaded, true, !!f.site, f));
    var close = U.btn('', { v: 'icon', icon: 'x', aria: 'Close', size: bs, act: 'close-overlay' });
    var meta = kindLine(f) + ' · Added by ' + who(f.by) + ', ' + esc(f.added);
    var head = '<div class="fp-h"><div class="fp-h-t"><h2 class="t-section fp-name">' + esc(f.name) + '</h2><div class="t-small muted fp-meta">' + meta + '</div></div>' +
      (phone ? close : '<div class="fp-h-acts"><span class="t-small muted tnum" aria-live="polite">' + (i + 1) + ' of ' + list.length + '</span>' + prev + next + open + mb + close + '</div>') + '</div>';
    var view;
    if (st.pvs === 'load') view = '<div class="fp-state" role="status">' + I('loader-circle', 24, 'spin') + '<div class="t-small muted">Loading the preview…</div></div>';
    else if (st.pvs === 'none') view = '<div class="fp-state">' + U.empty({ icon: KIND[f.kind][1], title: 'There’s no preview of this file.', btn: U.btn(other ? 'Open link' : 'Open in Google Drive', { icon: 'external-link', size: bs, act: other ? 'toast:Opens in a new tab.' : 'toast:Opens in Google Drive.' }) }) + '</div>';
    else if (f.kind === 'image') view = '<div class="fp-img-wrap"><img class="fp-img" src="' + THUMB[f.th] + '" alt="' + esc(f.name) + ' (placeholder image)"></div>';
    else if (f.kind === 'web') view = '<div class="fp-web">' + linkCard(f) + '</div>';
    else if (THUMB[f.th]) view = '<div class="fp-viewer" role="img" aria-label="Google’s viewer shows ' + esc(f.name) + ' here (placeholder page)"><img class="fp-page' + (f.kind === 'slides' ? ' fp-slide' : '') + '" src="' + THUMB[f.th] + '" alt=""></div>';
    else view = '<div class="fp-state">' + U.empty({ icon: KIND[f.kind][1], title: 'There’s no preview of this file.', btn: open.replace(' full', '') }) + '</div>';
    var foot = phone ? '<div class="fp-f">' + prev + open + next + (mb ? mb : '') + '</div>' : '';
    var box = '<div class="' + (phone ? 'sheet full' : 'dialog') + ' fp-dlg' + (st.pvx || st.pvm ? '' : ' open-in') + '" role="dialog" aria-modal="true" aria-label="' + esc(f.name) + '">' + head + '<div class="fp-b">' + view + '</div>' + foot + '</div>';
    return '<div class="backdrop" data-act="close-overlay"></div>' + box;
  }
  function overlayFor(ctx, st) {
    switch (st.overlay) {
      case 'add': return addFileDialog(ctx, st, { r: 'files', drive: (st.role || 'manager') === 'manager' || st.role === 'multi', multi: st.role === 'multi', file: ['pdf', 'Spring_formal_flyer.pdf', 'PDF · 2.4 MB'], big: [['pdf', 'Spring_formal_flyer.pdf', 'PDF · 64 MB'], 'Spring_formal_flyer.pdf is 64 MB. Files can be up to 50 MB.'], kind: [['other', 'Spring_formal_flyer.key', 'File · 3.1 MB'], 'The app takes PDFs, images, and Word, Excel and PowerPoint files.'] });
      case 'preview': return previewDialog(ctx, st, !!st.manage); // Shared files' preview has no "…" (Kingsley, 2026-12-09)
      case 'move': return moveDialog(ctx, st);
      case 'newfolder': return newFolderDialog(ctx, st);
      case 'renamef': case 'removef': return folderDialogs(ctx, st);
      case 'upload': return uploadDialog(ctx, st);
      case 'renameup': return renameDialog(ctx, st, 'Spring formal flyer', 'Spring_formal_flyer.pdf');
      case 'removeup': return confirm(ctx, { title: 'Remove Spring formal flyer?', text: 'Members won’t see it in APO App anymore. It stays in the chapter’s Drive, where anyone with its link can still open it. Nobody is notified.', btn: fbtn(ctx, 'Remove file', { v: 'danger', act: 'rsm:files:overlay=|uploaded=false|newver=false|toast=Removed from the list.' }), cancelAct: 'rs:files:overlay:' });
      case 'rename': return renameDialog(ctx, st, st.rnName || 'Rush week schedule', st.rnName ? st.rnDrive || null : 'Rush_schedule_FINAL_v3'); // rnName: another file's (the QA page's Edge case)
      case 'renamelink': return renameDialog(ctx, st, 'Service project ideas', null); // a link has no name in Drive
      case 'remove': return confirm(ctx, { title: 'Remove Rush week schedule?', text: 'Members won’t see it in APO App anymore. It stays in Google Drive, where anyone with its link can still open it. Nobody is notified.', btn: fbtn(ctx, 'Remove file', { v: 'danger', act: 'rsm:files:overlay=|toast=Removed from the list.' }), cancelAct: 'rs:files:overlay:' });
      case 'removelink': return confirm(ctx, { title: 'Remove Service project ideas?', text: 'Members won’t see it in APO App anymore. The page or file at the link isn’t changed, and nobody is notified.', btn: fbtn(ctx, 'Remove file', { v: 'danger', act: 'rsm:files:overlay=|toast=Removed from the list.' }), cancelAct: 'rs:files:overlay:' });
      case 'filter': return ctx.size === 'phone' ? filterSheet(ctx, st, !!st.manage) : '';
      case 'sort': return ctx.size === 'phone' ? sortMenu(ctx) : '';
    }
    return '';
  }

  // The home page's "Recently shared files" block, drawn alone. st.empty
  S.filesBlock = function (ctx, st) {
    st = st || {};
    var files = window.TD ? TD.get('files.shared', FILES) : FILES; // a test data set's own (js/testdata.js)
    var rows = st.empty || !files.length ? U.emptyRow('No shared files yet.') : files.slice(0, 3).map(function (f) {
      return '<a class="row row-link" href="#" aria-label="' + esc(f.name) + ', opens a preview"' + pvAct(f) + '>' + sq(f.kind, 32, false, f.th) + '<div class="row-main"><div class="row-title">' + esc(f.name) + '</div><div class="row-meta">Added ' + esc(f.added) + ' by ' + who(f.by) + '</div></div>' + I('chevron-right', 16, 'chev') + '</a>';
    }).join('');
    var block = U.box({ title: 'Recently shared files', aside: '<a href="#" data-go="files">All files</a>', body: rows });
    return { nav: 'home', width: 'form', body: '<div class="cm-block">' + block + '</div>' };
  };

  /* ================= Meeting minutes ================= */
  // A past chapter meeting for the minutes frames. Added to DATA.past only while its page is drawn, so other frames' lists don't change.
  var MEETING = { id: 'm1', title: 'Chapter meeting', date: 'Sun, Mar 14', time: '6:00–7:30 PM', credit: ['Chapter meetings 1'], signed: 65, cap: 80, lock: 'Sun, Mar 14 at 12:00 PM', locked: true, state: 'closed', org: 'df', chair: 'jl', place: 'Aztec Student Union, Room 220', address: '6075 Aztec Walk, San Diego', cal: 'Chapter meetings calendar',
    about: 'The weekly chapter meeting: committee reports, the spring retreat budget vote and announcements.' };
  function minutesBox(ctx, st) {
    var m = st.minutes, linker = /linker/.test(m), gone = /gone/.test(m), d = isD(ctx);
    var inner;
    if (m === 'loading') inner = U.skelRows(1);
    else if (m === 'failed') inner = '<div style="padding:12px 16px">' + U.flash('danger', 'Couldn’t load the minutes.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: d ? 'sm' : 'md' }) + '</div>' }) + '</div>';
    else {
      var meta = gone ? '<div class="row-meta cm-gone">' + U.lbl('danger', 'No longer available') + '</div>' + (linker ? '<div class="row-meta">Google can’t open it anymore. Fix its sharing in Drive, or change the minutes.</div>' : '')
        : '<div class="row-meta">Google Doc · Updated ' + (ctx.size === 'phone' ? '<span class="nw">Mar 15</span>' : '<span class="nw">Mon, Mar 15</span> at <span class="nw">9:40 AM</span>') + '</div><div class="row-meta">Linked by ' + who('ak') + '</div>';
      var tag = gone || st.moverlay === 'mmenu' ? 'div' : 'a';
      inner = '<' + tag + ' class="row' + (gone ? '' : ' row-link') + '"' + (gone ? '' : ' href="#" aria-label="Chapter meeting minutes, Mar 14, Google Doc, opens in Google Drive"' + DRIVE) + '>' + (gone ? '<span class="thumb bad"' + (d ? ' style="width:32px;height:32px"' : '') + '>' + I('circle-alert', 16) + '</span>' : sq('doc', d ? 32 : 40)) +
        '<div class="row-main"><div class="row-title cm-2l">Chapter meeting minutes, <span class="nw">Mar 14</span></div>' + meta + '</div>' + (gone || linker ? '' : I('external-link', 16, 'chev')) +
        (linker ? (function () { var b = U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More for the minutes', size: d ? 'md' : 'lg', act: 'rs:meeting:overlay:mmenu', cls: 'cm-more' }); return st.moverlay === 'mmenu' ? anchor(b, minutesMenu()) : b; })() : '') + '</' + tag + '>';
    }
    return U.box({ title: 'Minutes', cls: st.moverlay === 'mmenu' ? 'cm-open' : '', body: inner });
  }
  function minutesMenu() {
    var items = '<a href="#" class="menu-item" data-act="rsm:meeting:overlay=mcheck|mcheck=">' + I('file-text', 16) + 'Change minutes…</a><div class="menu-div"></div><a href="#" class="menu-item danger" data-act="rs:meeting:overlay:munlink">' + I('trash-2', 16) + 'Unlink…</a>';
    return pop(items, { right: true });
  }
  // The Link minutes dialog: the Link field, "Choose from Google Drive" (position account holders), then what the check found.
  // st.mcheck: '' (to start) | checking | ok | linking | turned | doc | owner | same | private (pasted) | link | turning (picked)
  var MFAIL = {
    doc: ['Minutes have to be a Google Doc.', 'Paste a link to a Doc, or make one from this file in Google Drive.'],
    owner: ['This Doc isn’t in the chapter’s Drive.', 'HQ watches minutes for changes, so they have to be there. Move the Doc to a chapter shared drive, or ask someone with a chapter Google account to copy it there.'],
    same: ['These are already this event’s minutes.', 'Paste a link to a different Doc.'],
    private: AF_FAIL.signin, link: AF_FAIL.private, turning: AF_FAIL.private
  };
  function linkDialog(ctx, st) {
    var c = st.mcheck || '', change = !!st.change, ok = c === 'ok' || c === 'linking' || c === 'turned', on = c === 'link' || c === 'turning', res = '';
    var url = !c ? '' : c === 'doc' ? 'https://drive.google.com/file/d/1mNt3s/view' : 'https://docs.google.com/document/d/1mNt3s/edit';
    var fld = '<div class="field"><div class="f-label"><label for="mn-url">Link</label></div><div class="inp' + (c ? '' : ' focus') + '">' + I('link', 16) + '<input id="mn-url" type="url" inputmode="url" autocomplete="off" value="' + url + '" placeholder="Paste a link to a Google Doc"></div></div>' +
      (st.nodrive ? '' : '<div class="af-g">' + U.btn('Choose from Google Drive', { v: 'invisible', icon: 'folder', act: 'rs:meeting:overlay:mgoogle' }) + '</div>');
    if (c === 'checking') res = '<div class="cm-check af-wait" role="status">' + I('loader-circle', 16, 'spin') + '<div>Checking the link…</div></div>';
    else if (ok) res = '<div class="cm-file">' + sq('doc', 40) + '<div class="row-main"><div class="row-title cm-2l">Chapter meeting minutes, Mar 14' + (change ? ' (corrected)' : '') + '</div><div class="row-meta">Google Doc · docs.google.com</div></div></div>' +
      '<div class="cm-checks" style="margin-top:16px">' + [['ok', 'A Google Doc'], ['ok', 'In the chapter’s Drive'], ['ok', 'Anyone can open it', c === 'turned' ? TURNED : null]].map(checkRow).join('') + '</div>' +
      (change ? '<p class="t-small muted" style="margin-top:16px">Replaces Chapter meeting minutes, Mar 14.</p>' : '') + '<p class="t-small muted" style="margin-top:' + (change ? 8 : 16) + 'px">615 members who can see this event get a notification.</p>';
    else if (MFAIL[c]) res = '<div class="cm-checks" role="alert">' + checkRow(['bad', MFAIL[c][0], MFAIL[c][1]]) + '</div>';
    var green = on ? fbtn(ctx, 'Turn on link sharing', { v: 'primary', act: TURN_ON('meeting'), loading: c === 'turning', loadingText: 'Turning on…' })
      : fbtn(ctx, change ? 'Link these minutes' : 'Link minutes', { v: 'primary', disabled: !ok, loading: c === 'linking', loadingText: 'Linking…', act: 'rsm:meeting:overlay=|mcheck=|minutes=linked-linker|toast=' + (change ? 'Minutes changed. 615 members were notified.' : 'Minutes linked. 615 members were notified.') });
    var cancel = fbtn(ctx, 'Cancel', { act: 'rsm:meeting:overlay=|mcheck=', disabled: c === 'linking' });
    return SCR.modal(ctx, { title: change ? 'Change minutes' : 'Link minutes', body: fld + (res ? '<div class="af-res">' + res + '</div>' : ''), foot: isD(ctx) ? cancel + green : green + cancel, stack: true, cls: 'af-dlg' });
  }
  // Wrap the event page: the Minutes box before About, and "Link minutes" after Share. st.minutes: none-linker | linked | linked-linker | gone | gone-linker | loading | failed
  var baseEvent = S.event;
  S.event = function (ctx, st) {
    var p = baseEvent(ctx, st);
    if (!st || !st.minutes) return p;
    var d = isD(ctx), aboutMark = '<h2 class="t-section section-h">About</h2>';
    if (st.minutes !== 'none-linker' && p.body.indexOf(aboutMark) >= 0) p.body = p.body.replace(aboutMark, (d ? '<div style="margin-top:24px">' : '<div style="margin-top:16px">') + minutesBox(ctx, st) + '</div>' + aboutMark);
    if (st.minutes === 'none-linker') {
      var link = d ? U.btn('Link minutes', { v: 'invisible', icon: 'file-text', act: 'rsm:meeting:overlay=mcheck|mcheck=' }) : U.btn('Link minutes', { icon: 'file-text', act: 'rsm:meeting:overlay=mcheck|mcheck=' });
      // After the first Share button (events.js may have given it a data-act).
      p.body = p.body.replace(/(<button class="btn( invisible)?" type="button"[^>]*>(<svg[\s\S]*?<\/svg>)?<span class="lt">Share<\/span><\/button>)/, function (m) { return m + link; });
    }
    if (st.moverlay === 'mgoogle') p.overlay = googleStandIn(ctx, 'Choose the minutes', 'meeting');
    else if (st.moverlay === 'mcheck') p.overlay = linkDialog(ctx, st);
    else if (st.moverlay === 'munlink') p.overlay = confirm(ctx, { title: 'Unlink the minutes?', text: 'They leave this event’s page. The Doc stays in Google Drive, and nobody is notified.', btn: fbtn(ctx, 'Unlink', { v: 'danger', act: 'rsm:meeting:overlay=|minutes=none-linker|toast=Minutes unlinked.' }), cancelAct: 'rs:meeting:overlay:' });
    if (st.mtoast) p.toast = U.toast(st.mtoast);
    return p;
  };
  // The meeting route (demo and frames): the event page for the past chapter meeting, its state in S.rs.meeting.
  // st.minutes (as above) ; st.overlay: mgoogle | mcheck | mmenu | munlink ; st.mcheck: as in linkDialog ; st.nodrive (no position account) ; st.change ; st.toastText
  S.meeting = function (ctx, st) {
    st = st || {};
    var minutes = st.minutes || 'none-linker';
    D.past.push(MEETING);
    try {
      var p = S.event(ctx, { id: 'm1', my: 'locked', minutes: minutes, moverlay: st.overlay, mcheck: st.mcheck, nodrive: st.nodrive, change: st.change || (st.overlay === 'mcheck' && minutes === 'linked-linker'), mtoast: st.toastText });
    } finally { D.past.pop(); }
    p.nav = 'events'; p.back = 'Events';
    return p;
  };

  // The four notification kinds this area adds, on the notifications page (the bell opens the page; there's no bell menu).
  var NOTIFS = [
    { icon: 'file-text', html: 'Minutes for <b>Chapter meeting</b> on Sun, Mar 14 are posted.', when: '5h ago', unread: true },
    { icon: 'circle-alert', html: '<b>Service partner contacts</b> stopped opening. Fix its sharing in Drive, or remove it.', when: 'Sun, Mar 14', day: 'Yesterday', unread: true },
    { icon: 'folder', html: '<b>Priya Raman</b> added <b>Rush week schedule</b> to shared files.', when: 'Fri, Mar 12', unread: true },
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
    ['Tue, Mar 16', '3:00 PM', 'Library book sale setup', '', 'e7', true],
    ['Thu, Mar 18', '2:00 PM', 'Beach cleanup at Mission Bay', '6 spots left', 'e1'],
    ['Fri, Mar 19', '7:00 PM', 'Trivia night', '1 spot left', 'e3'],
    ['Sat, Mar 20', '9:00 AM', 'Food bank sorting shift', 'Full · 3 waiting', 'e2'],
    ['Sun, Mar 21', '6:00 PM', 'Chapter meeting', '', 'e4', true]
  ];
  S.weekEmail = function (ctx, st) {
    var kv = function (k, v) { return '<div class="cm-kv"><div class="k t-small muted">' + k + '</div><div>' + v + '</div></div>'; };
    var lines = '<ul class="xc-week">' + WEEK.map(function (w) {
      return '<li>' + (w[5] ? '<b>Signed up</b> · ' : '') + esc(w[0]) + ' · ' + esc(w[1]) + ' · <a href="#" data-go="event:' + w[4] + '">' + esc(w[2]) + '</a>' + (w[3] ? ' · ' + esc(w[3]) : '') + '</li>';
    }).join('') + '</ul>';
    var body = '<p>Hi Alex,</p><p>Here’s what’s on this week.</p>' + lines + '<p><a href="#" data-go="events">See every event in HQ</a></p>' +
      '<div class="cm-mail-f">You get this every Sunday from APO HQ. <a href="#" data-act="week-unsub">Turn off these emails</a></div>';
    var mail = '<section class="box cm-mail">' + kv('From', 'APO HQ &lt;notifications@app.aposdsu.org&gt;') + kv('To', 'Alex Kim &lt;alex.kim@example.edu&gt;') +
      kv('Subject', 'This week: 5 events') + '<div class="cm-mail-b">' + body + '</div></section>';
    return { bare: true, body: '<div class="mb-mailpage"><p class="t-small muted">Sent Sun, Mar 14 at 6:00 PM. No events that week means no email.</p>' + mail + '</div>' };
  };

  var NAMES = { 'week-email': 'weekEmail', 'comms-notifs': 'commsNotifs', 'group-email': 'groupEmail', 'email-new': 'emailNew', 'email-sent': 'emailSent', 'files-block': 'filesBlock' };
  for (var k in NAMES) S[k] = S[NAMES[k]];
  window.COMMS = { FILES: FILES, KIND: KIND, EMAILS: EMAILS };
})();
