/* Component specimens: every component in DESIGN.md's Components section with its states.
   Each specimen is function(ctx) -> HTML, rendered inside an .app-ui root at phone, tablet and desktop width. */
window.SPEC = (function () {
  var D = window.DATA, U = window.U, I = window.I, esc = U.esc, SCR = window.SCR;
  var isD = function (ctx) { return ctx.size === 'desktop'; };
  // cell(caption, html, width): one labelled state on a component sheet
  function cell(cap, html, w) { return '<div class="cell" style="--w:' + (w || 320) + 'px"><div class="cap">' + cap + '</div>' + html + '</div>'; }
  function grid(cells) { return '<div class="spec-grid">' + cells.join('') + '</div>'; }
  function sub(t) { return '<h3 class="spec-sub">' + t + '</h3>'; }
  var me = function () { return D.member(D.me); };

  var C = {};

  C.buttons = function (ctx) {
    var variants = [['Primary', 'primary', 'Sign up'], ['Default', 'default', 'Add a note'], ['Danger', 'danger', 'Delete event'], ['Danger outline', 'danger-outline', 'Delete event…'], ['Invisible', 'invisible', 'Share'], ['Link', 'link', 'See all']];
    var states = [['Default', {}], ['Hover', { state: 'hover' }], ['Focus', { state: 'focus' }], ['Disabled', { disabled: true }], ['Loading', { loading: true, loadingText: 'Signing up…' }], ['Loading, with keyboard focus', { loading: true, loadingText: 'Signing up…', state: 'focus' }]];
    var rows = variants.map(function (v) {
      return '<div class="spec-row"><div class="spec-k">' + v[0] + '</div><div class="spec-v">' + states.map(function (s) {
        var o = { v: v[1] }; for (var k in s[1]) o[k] = s[1][k];
        if (v[1] === 'invisible') o.icon = 'share';
        if (s[1].loading && v[1] !== 'primary') o.loadingText = v[1] === 'danger' ? 'Deleting…' : 'Saving…';
        return '<div class="spec-state"><span class="cap">' + s[0] + '</span>' + U.btn(v[2], o) + '</div>';
      }).join('') + '</div></div>';
    }).join('');
    var sizes = [['Small, 28px', 'sm'], ['Medium, 32px', 'md'], [ctx.size === 'phone' ? 'Large, 36px on phones' : 'Large, 40px', 'lg'], ['Action bar, 44px', 'bar']].map(function (s) { return cell(s[0], '<div class="btn-row">' + U.btn('Save changes', { v: 'primary', size: s[1] }) + U.btn('Cancel', { size: s[1] }) + '</div>', 300); });
    var icons = cell('Icon buttons (with aria-label), default and hover', '<div class="btn-row">' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close' }) + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More', state: 'hover' }) + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy', state: 'focus' }) + '</div>', 300) +
      cell('With an icon', '<div class="btn-row">' + U.btn('Download CSV', { icon: 'download' }) + U.btn('Filter', { icon: 'sliders-horizontal' }) + '</div>', 360);
    return sub('Variants and states') + '<div class="spec-table">' + rows + '</div>' + sub('Sizes') + grid(sizes) + sub('Icon buttons') + grid([icons]) +
      '<p class="spec-note">' + (isD(ctx) ? 'Desktop default is Medium (32px), page headers included. Large is only for a button alone on its row, like the sign-in panel’s.' : (ctx.size === 'tablet' ? 'Tablet default is Large (40px).' : 'Phone default is Large, drawn 36px with 12px side padding.') + ' Sticky bars use the 44px action bar size. Every button keeps a 44 × 44px tap area.') + '</p>';
  };

  C.labels = function (ctx) {
    var words = [['success', ['On pace', 'Approved', 'Paid', 'Sent', 'Accepted', 'On', 'Within budget', 'Checked in', 'Ready']], ['danger', ['Behind', 'Can’t meet', 'Overdue', 'Sent back', 'Cancelled', 'No longer available', 'Disconnected', 'Wrong account', 'Not working', 'Over budget', 'Limit reached', 'Bad email', 'Bad status', 'Bad phone', 'Bad choice', 'Bad date', 'Missing name', 'Duplicate', 'Email bounces']], ['attention', ['Waiting for approval', 'Due soon', 'Waiting list', 'Proposed', 'Sending', 'Expired', 'Paused', 'Not paid', 'To review', 'Clash', 'Missing fields', 'Important']], ['done', ['Met', 'Done', 'Closed', 'Picked up', 'Attended']], ['accent', ['Signed up', 'You', 'Current', 'Public', 'Featured']], ['requirement', ['Service 3h', 'Fellowship 1', 'Leadership 1', 'Chapter meetings 1']], ['', ['Treasurer', 'Guest', 'Excused', 'Didn’t attend', 'Full', 'Sign-ups locked', 'No credit', 'Testing', 'Waiting', 'Removed', 'Account deleted', 'Private', 'Required', 'No change', 'This event', 'Not yet due', 'Hand entry off', 'Not connected', 'Off', 'Executive board', 'Built in', 'Admin', 'Next term', 'Not started', 'In progress', 'Hidden', 'No email', 'Couldn’t read', 'Exec board', 'Pinned', 'Scheduled', 'Members only', 'Draft']]];
    return sub('Status label variants and their words') + words.map(function (w) {
      return '<div class="spec-row"><div class="spec-k">' + (w[0] || 'default') + '</div><div class="spec-v labels">' + w[1].map(function (t) { return w[0] === 'requirement' ? U.reqLbl(t) : U.lbl(w[0], t, t === 'Met' ? 'check' : null); }).join('') + '</div></div>';
    }).join('') + sub('Counter') + grid([cell('In a box header', U.box({ title: 'My tasks', counter: 3, body: U.emptyRow('…') }), 300), cell('Values', '<div class="labels">' + U.counter(0) + U.counter(3) + U.counter(52) + U.counter(531) + '</div>', 240)]);
  };

  C.tabs = function (ctx) {
    var base = [{ t: 'Actives', n: 52, cur: true }, { t: 'PNMs', n: 18 }, { t: 'Alumni', n: 531 }];
    var hover = [{ t: 'Actives', n: 52, cur: true }, { t: 'PNMs', n: 18, state: 'hover' }, { t: 'Alumni', n: 531 }];
    var focus = [{ t: 'Actives', n: 52, cur: true }, { t: 'PNMs', n: 18 }, { t: 'Alumni', n: 531, state: 'focus' }];
    var many = [{ t: 'All', n: 200 }, { t: 'Ready', n: 197, cur: true }, { t: 'Won’t import', n: 3 }, { t: 'Duplicates', n: 1 }, { t: 'No email', n: 12 }];
    return grid([cell('Current and default', U.tabs(base), 420), cell('Hover', U.tabs(hover), 420), cell('Keyboard focus', U.tabs(focus), 420),
      cell(ctx.size === 'phone' ? 'Too many to fit: the row scrolls sideways, no scrollbar' : 'Too many to fit: the rest go into “More”, never a sideways scroll', '<div style="max-width:340px">' + U.tabs(many) + '</div>', 420)]);
  };

  C.segmented = function (ctx) {
    var o = [['Approved', 'check', 'ok'], ['Rejected', 'x', 'no'], ['Excused', null, '']];
    return grid([cell('Nothing chosen yet', U.segs(o, -1), 340), cell('Approved', U.segs(o, 0), 340), cell('Rejected', U.segs(o, 1), 340), cell('Excused (neutral selected)', U.segs(o, 2), 340),
      cell('Icon only: the view switch', U.segs([['List', 'list'], ['Large icons', 'layout-grid']], 1, { icons: true }), 200)]);
  };

  C.avatar = function (ctx) {
    var mm = me();
    return grid([cell('Sizes: 24, 32, 40, 96, 128', '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">' + [24, 32, 40, 96, 128].map(function (s) { return U.av(mm, s); }).join('') + '</div>', 360),
      cell('Not a person: account type, group, position, email', '<div style="display:flex;gap:12px;align-items:center">' + U.av(null, 32, { icon: 'users' }) + U.av(null, 32, { icon: 'users' }) + U.av(null, 32, { icon: 'briefcase' }) + U.av(null, 32, { icon: 'mail' }) + '</div>', 300),
      cell('Photo', '<p class="t-small muted">No photography exists yet (PRODUCT.md), so every avatar here shows initials, which is also the loading and failed-photo state.</p>', 300)]);
  };

  C.mark = function (ctx) {
    return grid([cell('Placeholder mark: 28 (app bar), 32 (sidebar), 48 (sign-in)', '<div style="display:flex;gap:16px;align-items:center">' + U.mark(28) + U.mark(32) + U.mark(48) + '</div>', 340),
      cell('App icon (512 and 192), shown at 25%', '<div style="display:flex;gap:16px;align-items:flex-end"><span class="mark" style="--s:128px;border-radius:0;font-size:51px">HQ</span><span class="mark" style="--s:48px;border-radius:0;font-size:19px">HQ</span></div><p class="t-small muted" style="margin-top:8px">Letters at 40%, inside the part every phone’s icon shape keeps. The chapter’s own logo replaces it in Chapter settings › General.</p>', 340),
      cell('Logo upload field', '<div style="display:flex;gap:16px;align-items:center"><span class="logo-prev">' + U.mark(48) + '</span><div>' + U.btn('Upload logo', { icon: 'upload' }) + '<div class="t-small muted" style="margin-top:8px">Using the letter mark</div></div></div>', 340)]);
  };

  C.box = function (ctx) {
    var rows = U.row({ title: 'Beach cleanup at Mission Bay', meta: 'Thu, Mar 18 · 2:00–5:00 PM · 6 spots left', link: true }) + U.row({ title: 'Trivia night', meta: 'Fri, Mar 19 · 7:00–8:30 PM · 1 spot left', link: true, cls: 'is-hover' });
    return grid([cell('Header with counter and aside; link rows (second row hovered)', U.box({ title: 'My upcoming events', counter: 2, aside: '<a href="#">See all</a>', body: rows }), 420),
      cell('Loading: header shows, rows are skeleton bars', U.box({ title: 'My tasks', body: U.skelRows(3) }), 420),
      cell('Empty', U.box({ title: 'My tasks', counter: 0, body: U.emptyRow('No tasks right now.') }), 420),
      cell('One box failed', U.box({ title: 'My tasks', body: '<div style="padding:12px 16px">' + U.flash('danger', 'Couldn’t load your tasks.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: 'md' }) + '</div>' }) + '</div>' }), 420),
      cell('Row with focus', U.box({ body: U.row({ title: 'Pay Spring 2027 dues', meta: 'Due Fri, Mar 19 · Ticks off when your dues are paid', link: true, cls: 'is-focus', right: U.lbl('attention', 'Due soon') }) }), 420)]);
  };

  // The hand-over task's row (DESIGN.md › Requirements, credit and tasks › The hand-over task's row): no checkbox,
  // the list-checks lead, and a metadata line saying what's next for the person looking.
  C.handoverRow = function (ctx) {
    var row = function (meta, st) { return U.box({ body: window.TASKROW({ id: 't-hand', how: 'handover', title: 'Hand over Treasurer', meta: meta, st: st || 'none', go: 'handover' }) }); };
    return grid([cell('Incoming, not started', row('Due Fri, May 14 · Start with the account steps'), 420),
      cell('Incoming, part done, in the last 7 days', row('Due Fri, May 14 · 2 of 4 account steps done', 'due'), 420),
      cell('Outgoing from the start; incoming once the steps are done (or with no account)', row('Due Fri, May 14 · Tick off your part'), 420),
      cell('Outgoing, ticked off: waiting for the other side', row('Due Fri, May 14 · Waiting for Grace Liu'), 420),
      cell('Incoming, ticked off: either outgoing holder can tick', row('Due Fri, May 14 · Waiting for Maya Chen or Sam Rivera'), 420),
      cell('Holds it in both terms: never ticks it off', row('Due Fri, May 14 · You keep Treasurer in both terms'), 420),
      cell('Done, for everyone in it', row('Done Fri, Mar 12', 'done'), 420),
      cell('The term ended first', row('Closed Fri, May 14', 'closed'), 420)]);
  };

  C.progress = function (ctx) {
    var list = D.progress.concat(D.progressOther);
    var so = { name: 'Chapter meetings', status: 'pace', pct: 75, done: '3 of 4 so far (75%)', need: '3 needed by now', aria: '75%, on pace' };
    return grid([cell('On pace, Behind (the member’s own)', U.box({ title: 'My progress', aside: '3 on pace · <span class="danger-text strong">1 behind</span>', body: D.progress.map(U.progRow).join('') }), 440),
      cell('Met, Can’t meet, excused events, no target', U.box({ title: 'Progress', body: D.progressOther.map(U.progRow).join('') }), 440),
      cell('“The so far view” changes only the left figure', U.box({ body: U.progRow(so) }), 440),
      cell('A requirement set to 0 (the member’s account type overrides it): Met, nothing done, credit anyway, a percentage', U.box({ title: 'Progress', body: [D.progressZero.none, D.progressZero.credit, D.progressZero.pct].map(U.progRow).join('') }), 440)]);
  };

  // Each meter's description, as the System page shows it (System page › Under each meter's name).
  var WHAT = { 'Database hours': 'How long the database has been awake this month. It wakes whenever someone uses the app. At 100 hours the app stops for everyone until the 1st.', 'Data transfer': 'What the database has sent out this month. At 5 GB the app stops for everyone until the 1st.' };
  var described = function (mt) { return Object.assign({ what: WHAT[mt.name] }, mt); };
  C.meter = function (ctx) {
    var m = D.meters[0].items, h = D.meters[1].items;
    return grid([cell('Within the limit; running out early', U.box({ title: 'Database', aside: 'Neon free plan', body: U.meterRow(m[1]) + U.meterRow(m[0]) }), 440),
      cell('Couldn’t read', U.box({ title: 'Hosting', aside: 'Vercel Hobby plan', body: U.meterRow(h[1]) }), 440),
      cell('Loading: each meter reads on its own', U.box({ title: 'Database', aside: 'Neon free plan', body: U.meterRow(m[0], true) + U.meterRow(m[1]) }), 440),
      cell('With a description: 4px under the name, the bar 10px under it; it shows while loading too', U.box({ title: 'Limits', body: U.meterRow(described(m[0])) + U.meterRow(described(m[1]), true) }), 440)]);
  };

  C.facts = function (ctx) {
    var e = D.events[1];
    var facts = U.fact('calendar', e.date + ', ' + e.time) + '<a class="fact row-link" href="#">' + I('map-pin', 16) + '<div class="fv"><div>' + esc(e.place) + '</div><div class="f2">' + esc(e.address) + '</div></div>' + I('external-link', 16, 'chev') + '</a>' + U.fact('users', '14 of 20 signed up', 'Sign-ups lock ' + e.lock) + U.fact('link-2', 'Part 1 of 3 linked events', 'Credit comes after you attend all 3', { link: true }) + U.fact('car', 'Carpools', e.carpools, { link: true });
    var labelled = '<div class="fact-l"><span class="k">Major</span><span>Mechanical engineering</span></div><div class="fact-l"><span class="k">PNM class</span><span>Fall 2025</span></div><div class="fact-l"><span class="k">Hometown</span><span>Chula Vista</span></div>';
    return grid([cell('Icon rows, link rows with chevrons', U.box({ body: facts }), 400), cell('Labelled version (desktop forms and admin pages)', U.box({ title: 'About', body: labelled }), 400),
      cell('Backups: overdue', U.box({ title: 'Backups', body: U.fact('archive', 'Last backup Sat, Mar 13, 3:12&nbsp;AM', '54 hours ago', { bad: true, tail: U.lbl('danger', 'Overdue') }) }), 400)]);
  };

  C.table = function (ctx) {
    var ppl = D.members.slice(0, 4);
    var sc = isD(ctx) ? '' : ' class="sticky-col"';
    var trs = ppl.map(function (x, i) { return '<tr class="link' + (i === 1 ? ' is-hover' : '') + '"><td' + sc + '><span class="who">' + U.av(x, 24) + '<b>' + esc(U.name(x)) + '</b> <span class="muted t-small">' + esc(x.pronouns) + '</span></span></td><td>' + (x.pos ? U.lbl('', x.pos) : '') + '</td><td class="nw">' + esc(x.cls) + '</td><td class="r">' + ['12h 30m', '25h 00m', '8h 15m', '19h 45m'][i] + '</td></tr>'; }).join('');
    var table = '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th' + sc + '><button class="sort on" type="button">Name ' + I('arrow-up', 16) + '</button></th><th>Position</th><th><button class="sort" type="button">PNM class ' + I('arrow-up-down', 16) + '</button></th><th class="r"><button class="sort" type="button">Service ' + I('arrow-up-down', 16) + '</button></th></tr></thead><tbody>' + trs + '<tr class="total"><td' + sc + '>Total</td><td></td><td></td><td class="r">65h 30m</td></tr></tbody></table>' + (isD(ctx) ? '' : '<span class="fade-edge"></span>') + '</div>';
    var sel = '<div class="bulk-bar">' + U.check(true, '') + '<b>3 selected</b><span style="flex:1"></span>' + U.btn('Copy emails', { size: 'sm' }) + U.btn('Add to group', { size: 'sm' }) + '</div><div class="tbl-wrap"><table class="tbl"><tbody>' + ppl.slice(0, 3).map(function (x) { return '<tr><td style="width:40px"><span class="cb on" role="checkbox" aria-checked="true" aria-label="Select ' + esc(U.name(x)) + '">' + I('check', 16) + '</span></td><td><a href="#" class="strong">' + esc(U.name(x)) + '</a></td><td class="nw">' + esc(x.cls) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    var scroll = '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th class="sticky-col">Member</th><th class="r">Service</th><th class="r">Fellowship</th><th class="r">Meetings</th><th class="r">Leadership</th></tr></thead><tbody>' + ppl.map(function (x) { return '<tr><td class="sticky-col nw"><b>' + esc(U.name(x)) + '</b></td><td class="r">12h 30m</td><td class="r">3</td><td class="r">5</td><td class="r">1</td></tr>'; }).join('') + '</tbody></table><span class="fade-edge"></span></div>';
    var loading = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Position</th><th>PNM class</th></tr></thead></table></div>' + U.skelRows(5);
    return grid([cell(isD(ctx) ? 'Sortable headers, a hovered row, numbers right-aligned, totals row' : 'Wider than its box: scrolls sideways, sticky first column, fade on the right; the pager restacks on phones', U.box({ body: table }) + U.pager({ total: 212 }), 560),
      cell('Selected rows: a bar replaces the header', U.box({ body: sel }), 460), cell('Phone, 4+ columns: scrolls sideways, sticky first column, fade on the right', U.box({ body: scroll }), 360),
      cell('Loading: header row plus 5 skeleton rows', U.box({ body: loading }), 460)]);
  };

  C.editable = function (ctx) {
    var d = isD(ctx), ph = ctx.size === 'phone';
    var tr = function (cells) { return '<tr>' + cells + '</tr>'; };
    var nameC = function (n, lbl) { return '<td class="sticky-col"><a href="#" class="strong">' + n + '</a>' + (lbl ? '<div style="margin-top:4px">' + lbl + '</div>' : '') + '</td>'; };
    var t = ph
      // Phones don't edit inside the table: cells show values, and tapping a row opens its sheet.
      ? '<div class="tbl-wrap" style="position:relative"><table class="tbl"><thead><tr><th class="sticky-col">Name</th><th>Email</th><th>Phone</th></tr></thead><tbody>' +
        tr(nameC('Noah Williams', U.lbl('attention', 'Missing fields')) + '<td class="nw">noah.williams@example.edu</td><td class="nw">(619) 555-0186</td>') +
        tr(nameC('Grace Liu', U.lbl('danger', 'Email bounces')) + '<td class="nw">grace.liu@example</td><td class="nw">(619) 555-0177</td>') +
        tr(nameC('Maya Chen') + '<td class="nw">maya.chen@example.edu</td><td class="nw">(619) 555-0131</td>') + '</tbody></table><span class="fade-edge"></span></div>'
      : '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Phone</th></tr></thead><tbody>' +
        tr('<td><a href="#" class="strong">Noah Williams</a><div style="margin-top:4px">' + U.lbl('attention', 'Missing fields') + '</div></td><td class="edit">' + U.input({ value: 'noah.williams@example.edu' }) + '</td><td class="edit">' + U.input({ value: '(619) 555-0186', state: 'changed' }) + '</td>') +
        tr('<td><a href="#" class="strong">Grace Liu</a><div style="margin-top:4px">' + U.lbl('danger', 'Email bounces') + '</div></td><td class="edit">' + U.input({ value: 'grace.liu@example', state: 'error changed' }) + '<div class="f-err">' + I('circle-alert', 16) + '<span>Enter an email address, like name@example.com.</span></div></td><td class="edit">' + U.input({ value: '(619) 555-0177' }) + '</td>') +
        tr('<td><a href="#" class="strong">Maya Chen</a></td><td class="edit">' + U.input({ value: 'maya.chen@example.edu', state: 'focus' }) + '</td><td class="edit">' + U.input({ value: '(619) 555-0131' }) + '</td>') + '</tbody></table></div>';
    var bar = '<div class="actionbar" style="border:1px solid var(--border-default);border-radius:6px">' + U.btn('Discard', { size: 'bar' }) + U.btn('Save 2 changes', { v: 'primary', size: 'bar' }) + '</div>';
    var sheet = '<div class="sheet-static"><div class="grab"></div><div class="dlg-h"><h2 class="t-section">Noah Williams</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close' }) + '</div><div class="dlg-b">' + U.field({ label: 'Email', inp: { value: 'noah.williams@example.edu' } }) + U.field({ label: 'Phone', inp: { value: '(619) 555-0186', state: 'changed' } }) + '</div><div class="dlg-f stack-btns" style="flex-direction:column">' + U.btn('Save changes', { v: 'primary', size: 'lg', full: true }) + U.btn('Cancel', { size: 'lg', full: true }) + '</div></div>';
    if (ph) return grid([cell('Phone: values only; tapping a row opens its sheet', U.box({ body: t }), 360), cell('The row’s sheet: its fields stacked, its own Save', sheet, 360)]);
    var head = d ? '<h2 class="t-section">2 unsaved changes</h2>' : '<h2 class="t-section">615 members</h2><span class="t-small muted" style="margin-left:auto">2 unsaved changes</span>';
    return grid([cell(d ? 'Default, changed (not saved), wrong, focus. Saving in the box header' : 'Tablet: the header only counts changes; saving is in the sticky bar', U.box({ head: head, aside: d ? U.btn('Discard', { size: 'md' }) + U.btn('Save changes', { v: 'primary', size: 'md' }) : '', body: t }), 620),
      cell('When some rows fail', U.flash('danger', '1 row wasn’t saved. Everything else was.', '<a href="#">Grace Liu: Enter an email address, like name@example.com.</a>'), 460),
      d ? '' : cell('Tablet: the sticky bar while there are changes', bar, 420)]);
  };

  C.tiles = function (ctx) {
    var tiles = '<div class="grid-tiles" style="grid-template-columns:repeat(' + (isD(ctx) ? 4 : ctx.size === 'tablet' ? 3 : 2) + ',minmax(0,1fr))">' + D.files.slice(0, isD(ctx) ? 4 : ctx.size === 'tablet' ? 3 : 2).map(function (f, i) {
      return '<div class="tile' + (i === 1 ? ' is-hover' : '') + '"><div class="tile-prev">' + I(f.kind, 32) + '</div><div class="tile-foot"><div style="flex:1;min-width:0"><div class="nm">' + esc(f.name) + '</div><div class="t-small muted">' + esc(f.updated) + '</div></div>' + U.btn('', { v: 'icon', icon: 'ellipsis', aria: 'More', size: 'md' }) + '</div></div>';
    }).join('') + '</div>';
    var sortMenu = '<div class="menu">' + ['Name', 'Date added', 'Last updated'].map(function (s, i) { return '<div class="menu-item">' + '<span class="rb' + (i === 2 ? ' on' : '') + '"></span>' + s + '</div>'; }).join('') + '</div>';
    return grid([cell('Large-icon view (second tile hovered). ' + (isD(ctx) ? '4 columns on desktop' : ctx.size === 'tablet' ? '3 columns on tablets' : '2 columns on phones'), U.box({ head: '<h2 class="t-section">Files</h2>' + U.counter(6), aside: '<span>Last updated</span>' + U.segs([['List', 'list'], ['Large icons', 'layout-grid']], 1, { icons: true }), body: tiles }), isD(ctx) ? 760 : 600),
      cell('Sort menu', sortMenu, 220)]);
  };

  C.chosen = function (ctx) {
    var inc = U.atInclude('pnm'), incNote = 'To leave a type out, choose groups or members instead.';
    var list = U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: 'PNMs', meta: 'Account type · ' + U.atMembers(U.atCount('pnm')), meta2: 'Includes ' + U.atNames(inc, 3) }) + U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: 'Actives', meta: 'Account type · ' + U.atMembers(U.atCount('act')), meta2: 'Included with PNMs' }) + U.chosen({ lead: U.av(null, 32, { icon: 'users' }), name: 'Service committee', meta: 'Group · 6 members' }) + U.chosen({ lead: U.av(D.member('pr'), 32), name: 'Priya Raman', meta: 'Member' });
    var emails = U.chosen({ lead: U.av(null, 32, { icon: 'mail' }), name: 'advisor@example.edu', meta: 'Email' }) + '<div class="chosen"><span class="av sq s32" style="background:var(--danger-muted);color:var(--danger-fg)">' + I('circle-alert', 16) + '</span><div class="row-main"><div class="row-title">jordan.lee@example</div><div class="f-err" style="margin-top:0">Not an email address.</div></div>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Remove jordan.lee@example' }) + '</div>';
    return grid([cell('Chosen list with audience count', U.input({ icon: 'search', ph: 'Search people, groups and positions' }) + '<div class="box" style="margin-top:8px">' + list + '</div><div class="t-small muted" style="margin-top:8px">Covers ' + U.atCovers(['pnm']) + ' members. ' + incNote + '</div>', 420),
      cell('Long list: after 10 rows', '<div class="box">' + list + '<a href="#" class="row row-link"><div class="row-main" style="color:var(--link)">Show 4 more</div></a></div>', 420),
      cell('Several email addresses, with a wrong one', '<div class="field"><div class="f-label">Share with</div><div style="display:flex;gap:8px">' + U.input({ ph: 'name@example.com' }) + U.btn('Add') + '</div></div><div class="box" style="margin-top:8px">' + emails + '</div>', 420),
      cell('Empty: no box, only the field', U.input({ icon: 'search', ph: 'Search members' }), 420)]);
  };

  C.picker = function (ctx) {
    var d = isD(ctx), sz = d ? 24 : 32;
    var r = function (lead, nm, meta, chk, lock) { return '<div class="pick-row' + (lock ? ' locked' : '') + '" role="option"' + (lock ? ' aria-disabled="true"' : '') + '>' + (chk != null ? '<span class="cb' + (chk ? ' on' : '') + '">' + (chk ? I('check', 16) : '') + '</span>' : '') + lead + '<div style="min-width:0">' + (d ? '<span class="nm">' + nm + '</span> <span class="t-small muted">' + meta + '</span>' : '<div class="nm">' + nm + '</div><div class="t-small muted">' + meta + '</div>') + '</div></div>'; };
    var results = '<div class="pick-h">Saved filters</div>' + r(U.av(null, sz, { icon: 'bookmark' }), 'Behind on service', '9 members', false) + '<div class="pick-h">Account types</div>' + r(U.av(null, sz, { icon: 'users' }), 'PNMs', U.atMembers(U.atCount('pnm')) + ' · includes ' + U.atInclude('pnm')[0][2] + ' and ' + (U.atInclude('pnm').length - 1) + ' more', true) + r(U.av(null, sz, { icon: 'users' }), 'Actives', 'Included with PNMs', true, true) + r(U.av(null, sz, { icon: 'users' }), 'Alumni', U.atMembers(U.atCount('alu')), false) +
      '<div class="pick-h">Groups</div>' + r(U.av(null, sz, { icon: 'users' }), 'Service committee', '6 members', true) + '<div class="pick-h">Positions</div>' + r(U.av(null, sz, { icon: 'briefcase' }), 'VP Service', 'Executive board · 1 holder', false) +
      '<div class="pick-h">Members</div>' + r(U.av(D.member('pr'), sz), 'Priya Raman <span class="t-small muted" style="font-weight:400">she/her</span>', 'Active', true) + r(U.av(D.member('lp'), sz), 'Liam Patel <span class="t-small muted" style="font-weight:400">he/him</span>', 'Potential New Member · Spring 2027', false);
    var tab = ctx.size === 'tablet';
    var shell = d || tab ? '<div class="menu" style="padding:0;overflow:hidden">' + results + '</div>' : '<div class="sheet-static">' + '<div class="grab"></div><div style="padding:16px 16px 8px">' + U.input({ icon: 'search', value: 'p', state: 'focus' }) + '</div>' + results + '<div class="dlg-f" style="align-items:center"><span class="muted" style="margin-right:auto">3 chosen</span>' + U.btn('Done', { v: 'primary', size: 'lg' }) + '</div></div>';
    var states = U.box({ body: '<div class="pick-h">Members</div>' + U.skelRows(3) }) + '<div class="box" style="margin-top:8px"><div class="row-empty">No one matches “xq”.</div></div>' + '<div class="box" style="margin-top:8px"><div class="row-empty">Keep typing to narrow it down.</div></div>';
    var one = U.field({ label: 'Event chair', input: '<div class="inp"><span class="v" style="gap:8px">' + U.av(D.member('jl'), 24) + '<span>Jordan Lee</span></span>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Clear', size: 'md' }) + '</div>' });
    return grid([cell(d ? 'Choosing several: popover under the field, grouped results' : tab ? 'Tablet: the desktop’s popover under the field, with the phone’s 56px rows' : 'Choosing several: sheet at 90% with search at the top', (d || tab ? U.input({ icon: 'search', value: 'p', state: 'focus' }) + '<div style="height:4px"></div>' : '') + shell, d ? 380 : 360),
      cell('Choosing one: the field shows the choice', one, 360), cell('Loading, no matches, more than 50', states, 360)]);
  };

  C.fields = function (ctx) {
    var tf = function (cap, o, err) { return cell(cap, U.field({ label: 'Email', inp: o, err: err }), 300); };
    return sub('Text field') + grid([tf('Placeholder', { ph: 'name@example.com' }), tf('Filled', { value: 'alex.kim@example.edu' }), tf('Focus', { value: 'alex.kim@example.edu', state: 'focus' }), tf('Error', { value: 'alex.kim@', state: 'error' }, 'Enter an email address, like name@example.com.'), tf('Disabled', { value: 'alex.kim@example.edu', state: 'disabled' })]) +
      sub('Labels, hints, search, select, textarea, date') + grid([
        cell('Optional and hint', U.field({ label: 'Preferred first name', opt: true, hint: 'Shown everywhere in APO App.', inp: { value: 'Alex' } }), 300),
        cell('Search, empty and with text', U.input({ icon: 'search', ph: 'Search members' }) + '<div style="height:8px"></div>' + U.input({ icon: 'search', value: 'Priya', clear: true }), 300),
        cell('Select', U.field({ label: 'Account type', inp: { value: 'Active', select: true } }), 300),
        cell('Textarea (3 lines, grows to 12)', U.field({ label: 'About', input: '<div class="ta">We’ll meet at the north lot at 1:45 PM.</div>' }), 300),
        cell('Date and time, chapter timezone named', U.field({ label: 'Date', input: U.input({ value: 'Sat, Mar 27, 2027', icon: 'calendar' }) + '<div class="t-small muted" style="margin-top:4px">Times are Pacific</div>' }), 300),
        cell('Code (mono)', U.field({ label: 'Code', inp: { value: '482 913', mono: true } }), 300)]) +
      sub('Checkbox, radio, switch') + grid([
        cell('Checkbox: off, on, focus', U.check(false, 'Missing required fields') + U.check(true, 'Email bounces') + '<label class="check-row"><span class="cb is-focus"></span><span>All day</span></label>', 300),
        cell('Radio group', '<div class="radios">' + U.radio(true, 'Move me in at once', 'You get the spot and a notification.') + U.radio(false, 'Ask me first', 'HQ holds the spot for you for 3 hours, counting only 8 AM to 10 PM.') + '</div>', 340),
        cell('Switch: off, on (saves at once, confirms with a toast)', U.switchRow('Show the leaderboards', false) + U.switchRow('Let members connect Google Calendar', true), 340)]);
  };

  C.forms = function (ctx) {
    return grid([cell('One error: message under the field, focus moves there', U.field({ label: 'Ends', inp: { value: '1:00 PM', state: 'error focus' }, err: 'Enter an end time after the start time.' }), 340),
      cell('Two or more errors: a flash at the top', U.flash('danger', 'Fix 2 problems before saving.', null, { extra: '<ul style="margin-top:4px;list-style:disc;padding-left:20px"><li><a href="#">Enter an end time after the start time.</a></li><li><a href="#">Enter an email address, like name@example.com.</a></li></ul>' }), 420),
      cell('Saved', U.toast('Saved.', 'ok'), 300),
      cell(isD(ctx) ? 'Desktop: buttons at the bottom, submit then Cancel' : 'Phone: the sticky save bar', isD(ctx) ? '<div class="btn-row">' + U.btn('Save changes', { v: 'primary' }) + U.btn('Cancel', { v: 'invisible' }) + '</div>' : '<div class="actionbar" style="border:1px solid var(--border-default);border-radius:6px">' + U.btn('Save changes', { v: 'primary', size: 'bar', cls: 'grow' }) + U.btn('Cancel', { v: 'invisible', size: 'bar' }) + '</div>', 360)]);
  };

  C.upload = function (ctx) {
    var d = isD(ctx);
    var field = d ? '<div class="drop">' + I('upload', 24) + '<div class="lead">Drag files here or <a href="#">choose files</a></div><div class="t-small">Flyers and photos (PNG or JPG), or PDFs up to 10 MB.</div></div>' : '<div class="f-hint">Flyers and photos (PNG or JPG), or PDFs up to 10 MB.</div>' + U.btn('Choose files', { icon: 'upload', full: ctx.size === 'phone', size: 'lg' });
    var over = '<div class="drop over">' + I('upload', 24) + '<div class="lead">Drop to upload</div></div>';
    var files = U.box({ body: U.fileRow({ name: 'Flyer.png', meta: 'PNG · 820 KB', icon: 'image', saved: true }) + U.fileRow({ name: 'Sign-in sheet.pdf', meta: 'PDF · 1.4 MB', icon: 'file-text', saved: true }) + U.fileRow({ name: 'Group photo.jpg', uploading: '1.2 of 3.4 MB', pct: 35, icon: 'image' }) });
    var errs = U.box({ body: U.fileRow({ name: 'Notes.docx', bad: 'The app can’t use this kind of file. Choose a PNG, JPG or PDF.' }) + U.fileRow({ name: 'Car wash.mp4', bad: 'The app can’t use videos. Choose a PNG, JPG or PDF.' }) + U.fileRow({ name: 'Slideshow.pdf', bad: 'This file is over 10 MB. Choose a smaller one.' }) + U.fileRow({ name: 'Poster.png', bad: '<span>Couldn’t upload.<span style="display:block;margin-top:8px">' + U.btn('Try again', { size: 'sm' }) + '</span></span>' }) });
    var errsImg = U.box({ body: U.fileRow({ name: 'Flyer.pdf', bad: 'The app can’t use this kind of file. Choose a PNG or JPG.' }) + U.fileRow({ name: 'Car wash.mp4', bad: 'The app can’t use videos. Choose a PNG or JPG.' }) });
    var one = U.box({ body: U.fileRow({ name: 'apoonline-members.csv', meta: 'CSV · 48 KB', icon: 'file-spreadsheet', one: true }) });
    return grid([cell(d ? 'Desktop drop area' : ctx.size === 'tablet' ? 'Tablet: the button at its natural width' : 'Phone: a full-width button', '<div class="f-label">Files</div>' + field, 400), d ? cell('A file dragged over it', over, 400) : '', cell('Uploaded, uploading', files, 420), cell('Errors', errs, 420), cell('Errors where only images fit', errsImg, 420), cell('One file only: Replace beside Remove', one, 420),
      cell('While anything uploads', U.btn('Uploading…', { v: 'primary', disabled: true }), 200)]);
  };

  C.photo = function (ctx) {
    var mm = me();
    var edit = '<div style="display:flex;gap:16px;align-items:center">' + U.av(mm, 96) + '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start">' + U.btn('Change photo') + U.btn('Remove photo', { v: 'danger-outline' }) + '</div></div>';
    var stage = '<div class="stage" style="max-width:448px"><div class="photo">' + I('image', 32) + '</div><div class="dim"><div class="circ"></div></div></div><div class="slider" style="max-width:448px">' + U.btn('', { v: 'icon', icon: 'zoom-out', aria: 'Zoom out', size: 'md' }) + '<div class="trk"><i style="width:40%"></i><span class="knob" style="left:40%"></span></div>' + U.btn('', { v: 'icon', icon: 'zoom-in', aria: 'Zoom in', size: 'md' }) + '</div>';
    var color = '<div style="display:flex;gap:8px;align-items:center"><button type="button" class="swatch" style="background:#003087" aria-label="Choose a color"></button>' + U.input({ value: '#003087', style: 'width:136px' }) + '</div><div class="strip" style="margin-top:12px">' + U.mark(28) + '<span class="appname">APO App</span><span class="t-small muted" style="margin-left:auto">Preview</span></div>';
    var colorBad = '<div style="display:flex;gap:8px;align-items:center"><button type="button" class="swatch" style="background:#003087" aria-label="Choose a color"></button>' + U.input({ value: '#00308', state: 'error', style: 'width:136px' }) + '</div><div class="f-err">' + I('circle-alert', 16) + '<span>Enter a color like #003087.</span></div>';
    return grid([cell('On the edit profile form', edit, 340), cell('Crop stage and zoom slider (photo is a placeholder)', stage, 460), cell('Chapter color field and preview', color, 400), cell('Wrong color value', colorBad, 340)]);
  };

  C.steps = function (ctx) {
    return grid([cell('Step 2 of 4', U.steps(2, 4) + '<h1 class="t-page">Match columns</h1>', 400), cell('First and last', U.steps(1, 3) + '<h1 class="t-page">About you</h1><div style="height:16px"></div>' + U.steps(4, 4) + '<h1 class="t-page">Done</h1>', 400)]);
  };

  C.codes = function (ctx) {
    return grid([cell('A code to copy', '<div class="codebox"><span class="t-mono">' + esc(D.authKey) + '</span>' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy key', size: 'lg' }) + '</div>', 360),
      cell('Backup codes', '<div class="box"><div class="codes t-mono">' + D.backupCodes.map(function (c) { return '<span>' + c + '</span>'; }).join('') + '</div></div><div style="display:flex;gap:8px;margin-top:8px">' + U.btn('Copy', { icon: 'copy', attrs: ctx.size === 'phone' ? { style: 'flex:1' } : null }) + U.btn('Download', { icon: 'download', attrs: ctx.size === 'phone' ? { style: 'flex:1' } : null }) + '</div>', 360),
      cell('QR code (placeholder pattern, not scannable)', U.qr(), 220)]);
  };

  C.filters = function (ctx) {
    var d = !(ctx.size === 'phone'), ph = ctx.size === 'phone';
    var btnF = '<button type="button" class="btn">' + I('sliders-horizontal', 16) + '<span>Filter</span>' + U.counter(2) + '</button>';
    var chips = '<div class="chips" style="margin:0"><button type="button" class="chip">PNM class <b>Fall 2025</b>' + I('x', 16) + '</button><button type="button" class="chip">Family <b>Phoenix</b>' + I('x', 16) + '</button><a href="#">Clear filters</a></div>';
    var panel = U.field({ label: 'PNM class', inp: { value: 'Fall 2025', select: true } }) + U.field({ label: 'Position', inp: { value: 'Any position', select: true } }) + U.field({ label: 'Family', inp: { value: 'Phoenix', select: true } });
    var shellP = d ? '<div class="menu" style="width:360px;padding:16px">' + panel + '<div style="margin-top:16px"><a href="#">Clear all</a></div></div>' : '<div class="sheet-static"><div class="grab"></div><div class="dlg-h"><h2 class="t-section">Filter actives</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close' }) + '</div><div class="dlg-b">' + panel + '</div><div class="dlg-f">' + U.btn('Clear all', { v: 'invisible', size: 'lg' }) + U.btn('Show 14 members', { v: 'primary', size: 'lg', attrs: { style: 'flex:1' } }) + '</div></div>';
    var copy = d ? U.box({ head: '<h2 class="t-section">14 members</h2>', aside: U.btn('Copy emails', { size: 'sm', icon: 'copy' }) + U.btn('Copy phones', { size: 'sm', icon: 'copy' }), body: U.emptyRow('…') }) : U.box({ body: '<div class="row" style="gap:8px">' + U.btn('Copy emails', { full: true, icon: 'copy' }) + U.btn('Copy phones', { full: true, icon: 'copy' }) + '</div>' + U.emptyRow('…') });
    var save = ph ? '<div class="sheet-static"><div class="grab"></div><div class="dlg-h"><h2 class="t-section">Save this filter</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close' }) + '</div><div class="dlg-b">' + U.field({ label: 'Name', inp: { value: 'Behind on service' } }) + '</div><div class="dlg-f stack-btns" style="flex-direction:column">' + U.btn('Save filter', { v: 'primary', size: 'lg', full: true }) + U.btn('Cancel', { size: 'lg', full: true }) + '</div></div>'
      : '<div class="dialog-static">' + '<div class="dlg-h"><h2 class="t-section">Save this filter</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', size: 'md' }) + '</div><div class="dlg-b">' + U.field({ label: 'Name', inp: { value: 'Behind on service' } }) + '</div><div class="dlg-f">' + U.btn('Cancel', { size: isD(ctx) ? null : 'lg' }) + U.btn('Save filter', { v: 'primary', size: isD(ctx) ? null : 'lg' }) + '</div></div>';
    return grid([cell('Filter button with a counter, and chips', '<div class="searchrow" style="margin:0 0 16px">' + U.input({ icon: 'search', ph: 'Search members' }) + btnF + '</div>' + chips, 460),
      cell(d ? 'The panel: a 360px popover under the button' + (isD(ctx) ? '' : ' (tablet: 40px fields)') : 'The panel: a sheet (its footer is the one that doesn’t stack)', shellP, 380), cell('Copying contacts (Reports; Balances has emails only)', copy, 420), cell('Save this filter (Membership’s officer table)', save, 400)]);
  };

  C.flash = function (ctx) {
    return grid([cell('Info', U.flash('info', 'Sign-ups for April events open Mon, Mar 22.'), 420),
      cell('Attention, with a second line', U.flash('attention', 'Clashes with CS 210 lab, 4:00–5:50 PM', 'From your Google Calendar'), 420),
      cell('Danger', U.flash('danger', 'Incorrect email or password.'), 420),
      cell('Success (rare; prefer a toast)', U.flash('success', 'Your calendar is connected.'), 420),
      cell('Dismissable', U.flash('info', 'Your profile is missing a phone number.', null, { dismiss: true }), 420),
      cell('Not a flash: an admin-wide warning is a banner, full width under the page header, with no x', U.banner('attention', '<b>The app can’t send email.</b> Google ended its access to the sending account. 37 emails are waiting. Ask the system admin to fix it. The System page tells them how.'), 520)]);
  };

  C.toast = function (ctx) {
    return grid([cell('Success', U.toast('Signed up.', 'ok'), 300), cell('With Undo (8 seconds)', U.toast('Removed from the list.', 'ok', 'Undo'), 340), cell('With Undo, when the last thing pressed was a key', U.toast('Removed from the list.', 'ok', 'Undo', true), 380), cell('The same, on a Mac', U.toast('Removed from the list.', 'ok', 'Undo', 'mac'), 380), cell('Error (stays until dismissed)', U.toast('Couldn’t sign you up. Try again.', 'error'), 380),
      cell('Tooltip and its info button', '<div style="display:flex;gap:8px;align-items:center">' + U.btn('', { v: 'icon', icon: 'copy', aria: 'Copy email', size: 'md', state: 'hover' }) + '<span class="tip">Copy email</span></div><div style="display:flex;gap:8px;align-items:center;margin-top:12px"><span>Credit</span>' + U.btn('', { v: 'icon', icon: 'info', aria: 'What is credit?', size: 'md' }) + '<span class="tip">What a member gets for an event, counted toward a requirement.</span></div>', 420)]);
  };

  C.overlays = function (ctx) {
    var d = isD(ctx);
    var dlg = '<div class="dialog-static"><div class="dlg-h"><h2 class="t-section">Delete this event?</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close', size: 'md' }) + '</div><div class="dlg-b"><p>This can’t be undone. HQ deletes its sign-up list, files and check-ins. Members signed up get a notification.</p><div class="box" style="margin-top:16px">' + U.fact('users', '14 members and 2 guests lose their spot') + U.fact('paperclip', '2 files and 4 photos are deleted') + '</div></div><div class="dlg-f">' + U.btn('Cancel') + U.btn('Delete event', { v: 'danger' }) + '</div></div>';
    var sh = '<div class="sheet-static"><div class="grab"></div><div class="dlg-h"><h2 class="t-section">Delete this event?</h2>' + U.btn('', { v: 'icon', icon: 'x', aria: 'Close' }) + '</div><div class="dlg-b"><p>This can’t be undone. HQ deletes its sign-up list, files and check-ins. Members signed up get a notification.</p></div><div class="dlg-f stack-btns" style="flex-direction:column">' + U.btn('Delete event', { v: 'danger', size: 'lg', full: true }) + U.btn('Cancel', { size: 'lg', full: true }) + '</div></div>';
    var menu = '<div class="menu" style="width:220px"><div class="menu-item">' + I('pencil', 16) + 'Rename</div><div class="menu-item is-hover">' + I('copy', 16) + 'Copy link</div><div class="menu-div"></div><div class="menu-item danger">' + I('trash-2', 16) + 'Remove</div></div>';
    return grid([cell(d ? 'Desktop dialog, 480px (confirmation)' : 'Tablet and desktop dialog, 480px (confirmation; 40px buttons on tablets)', dlg, 480), cell('Phone sheet (confirmation, buttons stacked)', sh, 360), cell('Menu: item, hovered item, divider, destructive', menu, 240),
      cell('Backdrop', '<div style="height:80px;border-radius:6px;background:var(--backdrop)"></div>', 200)]);
  };

  // The bell opens the notifications page (no menu). Rows as the page draws them (screens.js).
  C.bell = function (ctx) {
    var d = isD(ctx), list = SCR.ntList({}), by = {};
    list.forEach(function (n) { by[n.id] = n; });
    var acted = {}; for (var k in by['n-overdue']) acted[k] = by['n-overdue'][k]; acted.done = 'done'; acted.unread = false;
    var t = { touch: !d };
    var rows = '<div class="nt-day">Today</div>' + SCR.ntRow(by['n-spot'], { green: true, touch: !d }) + SCR.ntRow(by['n-ann']) + SCR.ntRow(by['n-task'], t) +
      '<div class="nt-day">Yesterday</div>' + SCR.ntRow(by['n-signed']) + '<div class="nt-day">Older</div>' + SCR.ntRow(acted);
    return grid([cell('Bell: 3 new, 99+, nothing new (an invisible 32px button, its count over the corner)', '<div class="sb-tools" style="gap:16px">' + U.bell(3) + U.bell(120) + U.bell(0) + '</div>', 260),
      cell('Rows: unread (dot, accent-muted) with a held spot’s buttons, unread, a task to mark done, read, and a row after acting', '<div class="box nt-box">' + rows + '</div>', d ? 560 : 360)]);
  };

  C.images = function (ctx) {
    var a = D.announcements;
    var r = function (x) { var mm = D.member(x.who); return '<div class="row ann-row"><div class="ann-h">' + U.av(mm, 32) + '<div class="ann-who"><div class="row-title">' + esc(U.name(mm)) + '</div><div class="row-meta">' + esc(x.when + ' · ' + x.aud) + '</div></div>' + (x.imp ? U.lbl('attention', 'Important') : '') + '</div><div class="ann-b"><p style="margin-top:8px">' + esc(x.text) + '</p>' + (x.img ? '<div class="ann-img" style="height:' + x.h + 'px">' + I('image', 24) + '<span class="t-small">Placeholder image' + (x.tall ? ', taller than 320px, fitted' : '') + '</span></div>' : '') + '</div></div>'; };
    return grid([cell('Important, no image', U.box({ body: r({ who: a[0].who, when: a[0].when, aud: a[0].aud, text: a[0].text, imp: 1 }) }), 440), cell('With an image', U.box({ body: r({ who: 'hp', when: 'Yesterday', aud: 'Everyone', text: a[1].text, img: 1, h: 200 }) }), 440),
      cell('A tall image is fitted in a 320px area', U.box({ body: r({ who: 'mc', when: 'Mon, Mar 8', aud: 'Actives', text: 'The new PNM handbook pages.', img: 1, h: 320, tall: 1 }) }), 440)]);
  };

  C.actionbar = function (ctx) {
    var b = function (h) { return '<div class="actionbar" style="border:1px solid var(--border-default);border-radius:6px">' + h + '</div>'; };
    var W = ctx.size === 'tablet' ? 624 : 360, icon = ctx.size !== 'tablet'; // desktops have no sticky bar, so their sheet shows the phone's
    return '<p class="spec-note">' + (ctx.size === 'tablet' ? 'Tablet: at the bottom of the content column; the label on the left, buttons at their natural width on the right, the primary last.' : 'Phone and tablet. Fixed above the tab bar; the page gets matching bottom padding.') + '</p>' + grid([
      cell('Open', b(U.btn('Sign up', { v: 'primary', size: 'bar', cls: 'grow' }) + U.btn('Add a note', { size: 'bar' })), W),
      cell('Signing up', b(U.btn('Sign up', { v: 'primary', size: 'bar', cls: 'grow', loading: true, loadingText: 'Signing up…' }) + U.btn('Add a note', { size: 'bar', disabled: true })), W),
      cell(icon ? 'Already signed up: Edit note is an icon button, so it fits 320px' : 'Already signed up', b(SCR.myStatus('circle-check', 'success', 'You’re signed up') + '<span class="grow"></span>' + (icon ? U.btn('', { v: 'icon', icon: 'sticky-note', aria: 'Edit note', size: 'lg' }) : U.btn('Edit note', { size: 'bar' })) + U.btn('Cancel sign-up', { size: 'bar' })), W),
      cell('Full', b(U.btn('Join waiting list', { size: 'bar', cls: 'grow' })), W),
      cell('On the waiting list', b(SCR.myStatus('clock', 'attention', 'You’re 4th in line') + '<span class="grow"></span>' + U.btn('Leave waiting list', { size: 'bar' })), W),
      cell('A spot held for you', b(U.btn('Accept spot', { v: 'primary', size: 'bar', cls: 'grow' }) + U.btn('Decline', { size: 'bar' })), W),
      cell('After sign-ups lock', b(SCR.myStatus('lock', 'muted', 'Sign-ups are locked')), W)]);
  };

  C.empty = function (ctx) {
    // The table in DESIGN.md › Empty state › Copy, row for row.
    var copy = [
      ['My tasks', 'No tasks right now.', ''],
      ['My upcoming events', 'You’re not signed up for anything.', 'Browse events'],
      ['Events you can sign up for', 'No events open for sign-up.', ''],
      ['Members search', 'No members match “{search}”.', 'Clear search'],
      ['Filters with no results', 'Nothing matches these filters.', 'Clear filters'],
      ['Notifications', 'No notifications yet. HQ tells you here when an event, task or payment needs you.', ''],
      ['Notifications, filtered', 'No notifications match these filters.', 'Clear filters'],
      ['Shared files', 'No shared files yet. Files your officers share show up here.', 'None: adding is on Manage shared files'],
      ['Manage shared files', 'No shared files yet. Add the files the chapter needs, like schedules and handbooks.', 'None: the header’s Add file'],
      ['Shared files search', 'No files match “{search}”.', 'Clear search'],
      ['Group email', 'No group emails yet. Emails you send to members show up here.', 'None: the page’s own New email'],
      ['Closing queue', 'No events waiting to be closed.', ''],
      ['Audit log', 'Nothing has been recorded yet.', ''],
      ['Announcements', 'No announcements.', 'None: posting is on Manage announcements'],
      ['Manage announcements', 'No announcements yet.', 'None: the header’s New announcement'],
      ['Blog (built in milestone 4)', 'No posts yet. Recaps, spotlights and stories from the chapter show up here.', 'Write a post'],
      ['Blog search', 'No posts match “{search}”.', 'Clear search'],
      ['Blog, Your drafts', 'No drafts.', ''],
      ['Blog, Waiting for approval', 'Nothing is waiting for approval.', ''],
      ['Announcements, Scheduled', 'Nothing scheduled.', ''],
      ['Announcements search', 'No announcements match “{search}”.', 'Clear search'],
      ['A post’s comments', 'No comments yet. Be the first.', ''],
      ['What I owe', 'You don’t owe anything.', ''],
      ['Carpools', 'No one’s driving yet.', 'Offer to drive (signed-up members)'],
      ['Calendar list', 'No events in March.', 'Show all calendars (when some are hidden)'],
      ['Events, Show Your sign-ups', 'You’re not signed up for anything in March.', 'Show all events'],
      ['Events, Show Fits your free time', 'Nothing fits your free time in March.', 'Show all events'],
      ['Your sign-ups box', 'You’re not signed up for anything coming up.', ''],
      ['Calendar, calendars hidden', 'No events in the calendars you’re showing.', 'Show all calendars'],
      ['Calendar month, week or day', 'No events in March. (this week, on Thu, Mar 18)', ''],
      ['Google Calendar settings', 'Google Calendar isn’t connected', 'Connect Google Calendar'],
      ['Picker search', 'No one matches “{search}”.', ''],
      ['Fits your free time, not connected', 'Connect Google Calendar to see events that fit your free time.', 'Connect Google Calendar'],
      ['Fits your free time, nothing fits', 'No open events fit your free time right now.', ''],
      ['Event files', 'No files yet.', 'None: the upload field is right there'],
      ['Closing list', 'Nobody signed up or checked in.', ''],
      ['Reports, Overview, no requirements', 'No requirements yet', 'Set requirements (with that permission)'],
      ['Reports, Members behind', 'No one is behind.', ''],
      ['Reports, Member progress, no requirements', 'No requirements yet', ''],
      ['Reports, Missing fields', 'Every profile has the fields your chapter asks for.', ''],
      ['Reports, Email bounces', 'No emails are bouncing.', ''],
      ['Reports, Attendance across events, no closed events this term', 'No closed events this term', ''],
      ['Officer table, Email bounces filter', 'No emails are bouncing.', 'Clear filters']
    ];
    var tbl = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Where</th><th>Text</th><th>Action</th></tr></thead><tbody>' + copy.map(function (c) { return '<tr><td class="strong">' + esc(c[0]) + '</td><td>' + esc(c[1]) + '</td><td class="muted">' + esc(c[2] || 'none') + '</td></tr>'; }).join('') + '</tbody></table></div>';
    return grid([cell('Inside a box: one muted row', U.box({ title: 'My tasks', counter: 0, body: U.emptyRow('No tasks right now.') }), 380),
      cell('A whole page with nothing yet', U.box({ body: U.empty({ icon: 'newspaper', title: 'No posts yet', text: 'Recaps, spotlights and stories from the chapter show up here.', btn: U.btn('Write a post', { size: isD(ctx) ? 'md' : 'lg', go: 'blog-editor' }) }) }), 420),
      cell('Every empty-state line in DESIGN.md', U.box({ body: tbl }), isD(ctx) ? 900 : 700)]);
  };

  C.loading = function (ctx) {
    return grid([cell('Box list: 3 skeleton rows', U.box({ title: 'My upcoming events', body: U.skelRows(3) }), 380), cell('Image: a block of its size', '<span class="skel blk" style="height:160px"></span>', 300),
      cell('Over 10 seconds', U.box({ title: 'Members', body: U.skelRows(3) }) + '<p class="t-small muted" style="margin-top:8px">Still loading…</p>', 380),
      cell('Button loading', U.btn('Save changes', { v: 'primary', loading: true, loadingText: 'Saving…' }), 200)]);
  };

  C.errors = function (ctx) {
    var sz = isD(ctx) ? 'md' : 'lg';
    return grid([cell('Page failed to load', U.flash('danger', 'HQ couldn’t load this page. Check your connection and try again.', null, { extra: '<div style="margin-top:8px">' + U.btn('Try again', { size: sz }) + '</div>' }), 420),
      cell('No permission', U.box({ body: U.empty({ icon: 'lock', title: 'You don’t have permission to see this.', text: 'Ask an admin if you think you should.' }) }), 400),
      cell('Not found', U.box({ body: U.empty({ icon: 'search', title: 'This event doesn’t exist or was deleted.', btn: U.btn('Back to Events', { size: sz }) }) }), 400),
      cell('Offline flash', U.flash('attention', 'You’re offline. Changes won’t save until you reconnect.'), 420),
      cell('Offline page (installed app)', U.box({ body: U.empty({ icon: 'wifi-off', title: 'You’re offline', text: 'The app needs a connection to load this page.', btn: U.btn('Try again', { size: sz }) }) }), 400),
      cell('An action failed', U.toast('Couldn’t sign you up. Try again.', 'error'), 380)]);
  };

  C.navparts = function (ctx) {
    var sh = function (inner, w) { return '<div class="app-mini" style="max-width:' + w + 'px">' + inner + '</div>'; };
    var bar = '<header class="appbar phone"><button type="button" class="ibtn ab-menu" aria-label="Open menu">' + I('panel-left', 20) + '</button><a class="ab-mark" href="#" aria-label="APO App, home">' + U.mark(28) + '</a><div class="end">' + U.bell(3) + U.av(D.member(D.me), 32) + '</div></header>';
    var back = '<header class="appbar phone"><a class="back" href="#">' + I('chevron-left', 20) + '<span>Events</span></a><div class="end">' + U.bell(3) + U.av(D.member(D.me), 32) + '</div></header>';
    var tb = '<div class="app-ui sz-phone" style="position:relative;height:72px"><nav class="tabbar four">' + [['Home', 'house', 1], ['Events', 'calendar-days'], ['Requirements', 'list-checks'], ['What I owe', 'wallet']].map(function (t) { return '<a class="tb-item' + (t[2] ? ' cur' : '') + '" title="' + t[0] + '">' + I(t[1], 24) + '<span class="tb-lbl">' + t[0] + '</span></a>'; }).join('') + '</nav></div>';
    var rail = '<nav class="rail" style="height:auto">' + [['Home', 'house'], ['Events', 'calendar-days', 1], ['Requirements', 'list-checks'], ['What I owe', 'wallet'], ['More', 'menu']].map(function (t) { return '<a class="rail-item' + (t[2] ? ' cur' : '') + '">' + I(t[1], 24) + '<span>' + t[0] + '</span></a>'; }).join('') + '</nav>';
    var nav = '<div style="width:280px;border:1px solid var(--border-default);border-radius:6px;padding:8px">' + '<a class="nav-item cur">' + I('house', 16) + 'Home</a><a class="nav-item is-hover">' + I('calendar-days', 16) + 'Events</a><a class="nav-item">' + I('users', 16) + 'Members</a><div class="sb-group"><div class="gh">Officer</div><a class="nav-item">' + I('inbox', 16) + 'Closing queue</a></div></div>';
    return grid([cell('Phone app bar: the menu button, the mark (home), the bell and the avatar', sh(bar, 390), 390), cell('App bar: back to the parent', sh(back, 390), 390), cell('Bottom tab bar, Home current', sh(tb, 390), 390),
      cell('Tablet rail, 96px, Events current', sh(rail, 98), 120), cell('Sidebar items: current, hover, default, group heading', nav, 280),
      cell('Desktop sidebar, top row: logo and app name, then Search, the bell, Settings and Collapse (32px invisible icon buttons, 4px apart; the bell’s badge over its corner)', '<div style="width:280px;border:1px solid var(--border-default);border-radius:6px"><div class="sb-top"><span class="sb-home">' + U.mark(32) + '<span class="appname">APO App</span></span><div class="sb-tools">' + '<button type="button" class="ibtn" aria-label="Search">' + I('search', 16) + '</button>' + U.bell(3) + '<button type="button" class="ibtn" aria-label="Settings">' + I('settings', 16) + '</button>' + '<button type="button" class="ibtn" aria-label="Collapse sidebar">' + I('panel-left-close', 16) + '</button>' + '</div></div></div>', 312),
      cell('Desktop sidebar, bottom: Help, Report a bug, a divider, the account button (default and hover)', '<div style="width:280px;border:1px solid var(--border-default);border-radius:6px;padding:8px 16px 16px"><a class="nav-item">' + I('circle-help', 16) + 'Help</a><a class="nav-item">' + I('bug', 16) + 'Report a bug</a><div class="sb-div"></div><button type="button" class="acct-btn">' + U.av(D.member(D.me), 24) + '<span class="acct-name">' + esc(U.name(D.member(D.me))) + '</span>' + I('chevrons-up-down', 16) + '</button><button type="button" class="acct-btn is-hover" style="margin-top:8px">' + U.av(D.member(D.me), 24) + '<span class="acct-name">' + esc(U.name(D.member(D.me))) + '</span>' + I('chevrons-up-down', 16) + '</button></div>', 312)]);
  };

  return { C: C, cell: cell, grid: grid };
})();
