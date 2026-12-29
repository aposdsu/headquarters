/* Component builders. Each returns an HTML string styled by css/app.css. */
window.U = (function () {
  var D = window.DATA, I = window.I;
  // The text of a bit of markup, read by the browser's own parser in an inert <template> (nothing runs, nothing loads),
  // so tags are removed reliably; non-breaking spaces become ordinary spaces.
  function plain(html) { var t = document.createElement('template'); t.innerHTML = String(html == null ? '' : html); return (t.content.textContent || '').replace(/\u00a0/g, ' '); }
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var attrs = function (o) { var s = ''; for (var k in o || {}) if (o[k] != null && o[k] !== false) s += ' ' + k + (o[k] === true ? '' : '="' + esc(o[k]) + '"'); return s; };
  var name = function (mm) { return mm.first + ' ' + mm.last; };
  var initials = function (mm) { return (mm.first[0] + mm.last[0]).toUpperCase(); };

  function av(x, size, opt) {
    opt = opt || {};
    size = size || 40;
    if (opt.icon) return '<span class="av sq s' + size + '" aria-hidden="true">' + I(opt.icon, 16) + '</span>';
    var mm = typeof x === 'string' ? D.member(x) : x;
    // The demo member's own photo, once they've saved one in Crop your photo (kept in this page only).
    if (mm && mm.id === D.me && window.HQ_ME_PHOTO) return '<span class="av s' + size + ' has-photo" role="img" aria-label="' + esc(name(mm)) + '"><img src="' + window.HQ_ME_PHOTO + '" alt=""></span>';
    return '<span class="av s' + size + '" role="img" aria-label="' + esc(name(mm)) + '"><span class="lt">' + initials(mm) + '</span></span>';
  }
  // The color of a requirement or calendar, found from a name that starts with it ("Service 3h", "Service calendar").
  function colorOf(name) {
    var D = window.DATA, m = null; name = String(name || '');
    Object.keys(D.calColors || {}).forEach(function (k) { if (name.indexOf(k) === 0 && (!m || k.length > m.length)) m = k; });
    return m ? D.calColors[m] : null;
  }
  // A credit of 0 (an event that counts but gives no credit) reads "No credit", a default label (Components › Label, 2026-12-08).
  function reqLbl(text) { if (/ 0$/.test(String(text))) return lbl('', 'No credit'); var c = colorOf(text); return c ? '<span class="lbl req c-' + c + '"><span class="lt">' + esc(text) + '</span></span>' : lbl('', text); }
  function calDot(name, big) { var c = colorOf(name); return c ? '<i class="cdot c-' + c + (big ? ' d10' : '') + '" aria-hidden="true"></i>' : ''; }
  function swatches(name, o) {
    o = o || {}; var cur = o.cur || colorOf(name); // o.cur: a color just chosen
    return '<div class="csws' + (o.row8 ? ' row8' : '') + '" role="radiogroup" aria-label="Color for ' + esc(name) + '">' + window.DATA.colorOrder.map(function (k) {
      var on = k === cur;
      return '<button type="button" role="radio" aria-checked="' + on + '" aria-label="' + k[0].toUpperCase() + k.slice(1) + '" class="csw c-' + k + (on ? ' on' : '') + '"' + (o.act ? ' data-act="' + o.act + ':' + k + '"' : '') + '>' + (on ? I('check', 16) : '') + '</button>';
    }).join('') + '</div>';
  }
  function lbl(v, text, icon) { return '<span class="lbl' + (v ? ' ' + v : '') + '">' + (icon ? I(icon, 16) : '') + '<span class="lt">' + esc(text) + '</span></span>'; }
  // A member's position in a list (2026-12-08): with several, the first (the chapter's position order) and a "+2" label after it
  // counting the rest; the label's tooltip has the full list (the profile lists them all). m.positions: [[position, group]].
  function posLbl(m, pos) {
    var ps = m && m.positions;
    if (ps && ps.length > 1) return '<span class="pos-lbls">' + lbl('', ps[0][0]) + '<span class="lbl pos-more" title="' + esc(ps.map(function (p) { return p[0]; }).join(', ')) + '" aria-label="' + esc((ps.length - 1) + ' more positions: ' + ps.slice(1).map(function (p) { return p[0]; }).join(', ')) + '"><span class="lt">+' + (ps.length - 1) + '</span></span></span>';
    pos = pos != null ? pos : m && m.pos;
    return pos ? lbl('', pos) : '';
  }
  function counter(n) { return '<span class="counter"><span class="lt">' + esc(n) + '</span></span>'; }
  // The letter mark (DESIGN.md › Logo mark and app icon): the app name's first letter on the chapter color, until a logo is uploaded.
  function mark(size) { var n = window.DATA && DATA.chapter && DATA.chapter.app || 'App'; return '<span class="mark' + (size && size !== 28 ? ' s' + size : '') + '" aria-hidden="true"><span class="lt">' + esc((n.trim()[0] || 'A').toUpperCase()) + '</span></span>'; }

  // btn('Sign up', {v:'primary', size:'bar', icon:'calendar', act:'signup'})
  function btn(text, o) {
    o = o || {};
    var cls = 'btn';
    if (o.v && o.v !== 'default') cls += ' ' + (o.v === 'link' ? 'linkish' : o.v);
    if (o.size) cls += ' ' + o.size;
    if (o.full) cls += ' full';
    if (o.state) cls += ' is-' + o.state;
    if (o.loading) cls += ' is-loading'; // busy, not disabled: it keeps keyboard focus
    if (o.cls) cls += ' ' + o.cls;
    var icon = o.loading ? I('loader-circle', 16, 'spin') : (o.icon ? I(o.icon, 16) : '');
    var label = o.loading ? (o.loadingText || text) : text;
    var a = { 'class': cls, type: 'button', 'data-act': o.act, 'data-go': o.go, 'aria-label': o.aria, disabled: o.disabled, 'aria-disabled': o.loading ? 'true' : null, 'aria-busy': o.loading ? 'true' : null };
    for (var k in o.attrs || {}) a[k] = o.attrs[k];
    if (o.v === 'icon') return '<button' + attrs(a) + '>' + icon + '</button>';
    return '<button' + attrs(a) + '>' + (o.iconRight ? '' : icon) + (label ? '<span class="lt">' + esc(label) + '</span>' : '') + (o.iconRight ? I(o.iconRight, 16) : '') + '</button>';
  }

  function box(o) {
    var h = '';
    if (o.title || o.head) {
      h = '<div class="box-h' + (o.headCls ? ' ' + o.headCls : '') + '">' + (o.head || '<h2 class="t-section">' + esc(o.title) + '</h2>' + (o.counter != null ? counter(o.counter) : '')) +
        (o.aside ? '<div class="aside">' + o.aside + '</div>' : '') + '</div>';
    }
    return '<section class="box' + (o.cls ? ' ' + o.cls : '') + '"' + (o.id ? ' id="' + o.id + '"' : '') + (o.label ? ' aria-label="' + esc(o.label) + '"' : '') + '>' + h + (o.body || '') + '</section>';
  }
  function row(o) {
    var tag = o.link ? 'a' : 'div';
    var a = { 'class': 'row' + (o.link ? ' row-link' : '') + (o.cls ? ' ' + o.cls : ''), href: o.link ? '#' : null, 'data-go': o.go, 'data-act': o.act };
    return '<' + tag + attrs(a) + '>' + (o.lead || '') +
      '<div class="row-main"><div class="row-title">' + o.title + '</div>' + (o.meta ? '<div class="row-meta">' + o.meta + '</div>' : '') + (o.extra || '') + '</div>' +
      (o.right ? '<div style="flex:none;align-self:center">' + o.right + '</div>' : '') +
      (o.link ? I('chevron-right', 16, 'chev') : '') + '</' + tag + '>';
  }
  function emptyRow(text) { return '<div class="row-empty">' + esc(text) + '</div>'; }

  var STATUS = {
    pace: ['success', 'On pace'], behind: ['danger', 'Behind'], met: ['done', 'Met'], cant: ['danger', 'Can’t meet']
  };
  // " · Adjusted" and its info button, on the top line so the bottom line keeps both figures on one row. p.adjTip: open; p.adjAct: what the button does.
  function adjMark(p) {
    return !p.adjusted ? '' : '<span class="muted" style="font-weight:400"> · Adjusted</span><span class="rq-adj">' + btn('', { v: 'icon', icon: 'info', aria: 'About Adjusted', size: 'sm', act: p.adjAct }) +
      (p.adjTip ? '<span class="tip rq-tip" role="tooltip">An officer changed this amount for this term.</span>' : '') + '</span>';
  }
  function progRow(p) {
    var st = STATUS[p.status];
    var top = '<div class="prog-top"><span class="row-title">' + esc(p.name) + adjMark(p) + '</span>' + (st ? lbl(st[0], st[1], p.status === 'met' ? 'check' : null) : '') + '</div>';
    // This calendar year and all time: plain totals, since a required amount is set for a term. Spelled as whole
    // phrases so a line too long for the row breaks between them.
    // The sample term is the year's first, so "This year" is the term's figure. A row with no all-time sample has only ever had this term.
    var year = p.year != null ? p.year : /attended|so far/.test(p.done) ? p.done.replace(/ so far.*| attended/, '') + ' attended' : p.done.split(/ of | this term/)[0];
    var past = '<div class="prog-past"><span>This year ' + esc(year) + '</span><span>All time ' + esc(p.all || year) + '</span></div>';
    if (p.status === 'count') return '<div class="row" style="display:block">' + top + '<div class="prog-bot" style="margin-top:4px"><span>' + esc(p.done) + '</span></div>' + past + '</div>';
    var bad = p.status === 'behind' || p.status === 'cant';
    // The member's own progress also shows what they've signed up for (Kingsley, 2026-12-08): a hatched segment after the
    // done part, and "9h 30m of 15h done · 6h signed up" with what's left to sign up for on the right. p.signed: its width in %, what's waiting to be counted included.
    var sg = p.signed != null && p.status !== 'met' && p.status !== 'count';
    var seg = sg && p.signed > 0 ? '<s class="pb-s" style="width:' + Math.min(p.signed, 100 - p.pct) + '%"></s>' : '';
    // An event that has ended and isn't closed yet stays in the segment, as "3h waiting to be counted" (p.waitTxt).
    var also = [p.waitTxt ? p.waitTxt + ' waiting to be counted' : '', p.signedTxt ? p.signedTxt + ' signed up' : ''].filter(Boolean);
    // Each part keeps its "·" at its end, so a line that wraps never starts with one.
    var parts = [esc(p.done) + (sg && p.zeroTxt == null && !/attended$/.test(p.done) ? ' done' : '')].concat((p.zeroTxt != null ? [p.zeroTxt] : sg ? also : []).concat(p.excused || []).filter(Boolean).map(function (t) { return '<span class="muted">' + esc(t) + '</span>'; }));
    var left = parts.map(function (t, i) { return '<span class="pb-pt">' + t + (i < parts.length - 1 ? '<span class="muted">&nbsp;·</span>' : '') + '</span>'; }).join(' ');
    // What's left to sign up for is the way out of Behind: it opens the events that count. Behind with enough signed up: Your sign-ups.
    var to = !(sg && p.more) ? '' : /to sign up for$/.test(p.more) ? 'events:' + p.name : bad ? 'events:your-sign-ups' : '';
    var need = esc(sg && p.more ? p.more : p.need);
    if (to) need = '<a href="#" data-go="' + esc(to) + '" aria-label="' + esc(p.more + ', ' + p.name) + '">' + need + '</a>';
    return '<div class="row' + (p.counts ? ' prog-row-c' : '') + '" style="display:block">' + top +
      '<div class="pbar' + (bad ? ' behind' : '') + (seg ? ' has-s' : '') + '" role="progressbar" aria-valuenow="' + p.pct + '" aria-valuemin="0" aria-valuemax="100" aria-label="' + esc(p.name + ', ' + p.aria + (sg ? also.map(function (t) { return ', ' + t; }).join('') : '')) + '"><i style="width:' + p.pct + '%"></i>' + seg + '</div>' +
      '<div class="prog-bot"><span>' + left + '</span><span class="need' + (bad ? ' bad' : '') + '">' + need + '</span></div>' + past +
      (p.counts ? '<div class="prog-counts">' + p.counts + '</div>' : '') + '</div>';
  }
  var meterN = 0;
  function meterRow(mt, loading) {
    // The description doesn't come from the service, so it shows while the meter is still reading (Meter › Description).
    if (loading) return '<div class="skel-row"><span class="skel" style="width:40%"></span>' + (mt.what ? '<span class="row-meta">' + esc(mt.what) + '</span>' : '') + '<span class="skel" style="height:8px"></span></div>';
    var wid = mt.what ? 'mt-what-' + (++meterN) : '';
    if (mt.state === 'fail') return '<div class="row" style="display:block"><div class="prog-top"><span class="row-title">' + esc(mt.name) + '</span>' + lbl('', 'Couldn’t read') + '</div>' +
      '<div class="prog-note">' + esc(mt.service) + ' didn’t answer. The rest of this page still works.</div><div style="margin-top:8px">' + btn('Try again', { size: 'sm', act: 'toast:Read again.' }) + '</div></div>';
    var out = mt.state === 'out', paused = mt.state === 'paused'; // paused: Gmail takes no more for now (DESIGN.md › Meter)
    return '<div class="row" style="display:block"><div class="prog-top"><span class="row-title">' + esc(mt.name) + '</span>' + (paused ? lbl('attention', 'Paused') : '') + '</div>' + (mt.what ? '<div class="row-meta mt-what" id="' + wid + '">' + esc(mt.what) + '</div>' : '') +
      '<div class="pbar meter' + (out ? ' out' : '') + '" role="meter" aria-valuenow="' + mt.pct + '" aria-valuemin="0" aria-valuemax="100" aria-valuetext="' + esc(mt.aria) + '"' + (wid ? ' aria-describedby="' + wid + '"' : '') + '><i style="width:' + mt.pct + '%"></i></div>' +
      '<div class="prog-bot"><span>' + esc(mt.fig) + '</span><span class="need' + (out ? ' bad' : '') + '"' + (paused ? ' style="color:var(--attention-fg);font-weight:600"' : '') + '>' + esc(mt.note) + '</span></div>' +
      (mt.cost ? '<div class="prog-note">' + esc(mt.cost) + '</div>' : '') + (mt.more || '') + '</div>';
  }

  function tabs(items, cls) {
    return '<nav class="tabs' + (cls ? ' ' + cls : '') + '" role="tablist">' + items.map(function (t) {
      return '<button type="button" role="tab" aria-selected="' + (t.cur ? 'true' : 'false') + '" class="tab' + (t.cur ? ' cur' : '') + (t.state ? ' is-' + t.state : '') + '"' + (t.act ? ' data-act="' + t.act + '"' : '') + '><span class="tab-in"><span class="lt">' + esc(t.t) + '</span>' + (t.n != null ? counter(t.n) : '') + '</span></button>';
    }).join('') + '</nav>';
  }

  // input({value, ph, icon, state:'focus'|'error'|'disabled'|'changed', mono, suffix, clear, select, id, live})
  function input(o) {
    o = o || {};
    var cls = 'inp' + (o.state ? ' ' + o.state : '') + (o.mono ? ' mono' : '') + (o.select ? ' select' : '') + (o.cls ? ' ' + o.cls : '');
    var inner;
    if (o.live) {
      inner = '<input type="' + (o.type || 'text') + '" value="' + esc(o.value || '') + '" placeholder="' + esc(o.ph || '') + '"' + (o.id ? ' id="' + o.id + '"' : '') + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + (o.inputmode ? ' inputmode="' + o.inputmode + '"' : '') + (o.autocomplete ? ' autocomplete="' + o.autocomplete + '"' : '') + (o.state === 'disabled' ? ' disabled' : '') + '>';
    } else {
      inner = '<span class="v">' + (o.value ? '<span class="vt">' + esc(o.value) + '</span>' : '<span class="ph-text">' + esc(o.ph || '') + '</span>') + '</span>';
    }
    return '<div class="' + cls + '"' + (o.style ? ' style="' + o.style + '"' : '') + '>' + (o.icon ? I(o.icon, 16) : '') + inner +
      (o.suffix ? '<span class="suffix">' + esc(o.suffix) + '</span>' : '') +
      (o.clear ? btn('', { v: 'icon', icon: 'x', aria: 'Clear search', act: o.clearAct || 'clear-search', size: 'md', cls: 'clear' }) : '') +
      (o.select ? I('chevron-down', 16) : '') + '</div>';
  }
  function field(o) {
    return '<div class="field"' + (o.id ? ' id="' + o.id + '"' : '') + '><div class="f-label"><span>' + esc(o.label) + '</span>' + (o.opt ? '<span class="opt">Optional</span>' : '') + (o.right ? '<span class="right">' + o.right + '</span>' : '') + '</div>' +
      (o.hint ? '<div class="f-hint">' + o.hint + '</div>' : '') + (o.input || input(o.inp)) +
      (o.err ? '<div class="f-err" role="alert">' + I('circle-alert', 16) + '<span>' + esc(o.err) + '</span></div>' : '') + '</div>';
  }
  // o.locked: ticked and disabled because another ticked item includes it; its hint says why (Picker › Account types include the types that build on them)
  function check(on, label, hint, act, o) {
    o = o || {};
    if (o.locked) return '<label class="check-row locked"><span class="cb on" role="checkbox" aria-checked="true" aria-disabled="true" aria-describedby="' + o.locked + '">' + I('check', 16) + '</span><span><span class="ck-name">' + esc(label) + '</span><div class="row-meta" id="' + o.locked + '">' + esc(hint) + '</div></span></label>';
    return '<label class="check-row"' + (act ? ' data-act="' + act + '"' : '') + '><span class="cb' + (on ? ' on' : '') + '" role="checkbox" aria-checked="' + (on ? 'true' : 'false') + '">' + (on ? I('check', 16) : '') + '</span><span><span>' + esc(label) + '</span>' + (hint ? '<div class="row-meta">' + esc(hint) + '</div>' : '') + '</span></label>';
  }
  function radio(on, label, hint, act) {
    return '<label class="check-row"' + (act ? ' data-act="' + act + '"' : '') + '><span class="rb' + (on ? ' on' : '') + '" role="radio" aria-checked="' + (on ? 'true' : 'false') + '"></span><span><span>' + esc(label) + '</span>' + (hint ? '<div class="row-meta">' + esc(hint) + '</div>' : '') + '</span></label>';
  }
  function switchRow(label, on, act) {
    return '<label class="switch-row"' + (act ? ' data-act="' + act + '"' : '') + '><span>' + esc(label) + '</span><span class="sw' + (on ? ' on' : '') + '" role="switch" aria-checked="' + (on ? 'true' : 'false') + '"></span></label>';
  }
  var FLASH_ICON = { info: 'info', attention: 'circle-alert', danger: 'circle-alert', success: 'check' };
  function flash(v, main, second, o) {
    o = o || {};
    // A button (o.extra holding one) sits on the right while the text keeps 240px, and under it otherwise: the flash's width decides, not the screen's.
    var act = /^<div style="margin-top:8px">(<button[\s\S]*<\/button>)<\/div>$/.exec(o.extra || '');
    if (act) return '<div class="flash has-act ' + v + (o.cls ? ' ' + o.cls : '') + '" role="' + (v === 'danger' ? 'alert' : 'status') + '"><div class="f-main"><div class="f-txt">' + I(o.icon || FLASH_ICON[v], 16) +
      '<div>' + main + '</div>' + (second ? '<div class="f-2nd">' + second + '</div>' : '') + '</div><div class="f-act">' + act[1] + '</div></div>' +
      (o.dismiss ? btn('', { v: 'icon', icon: 'x', aria: 'Dismiss', size: 'md', act: o.dismissAct }) : '') + '</div>';
    return '<div class="flash ' + v + (o.cls ? ' ' + o.cls : '') + '" role="' + (v === 'danger' ? 'alert' : 'status') + '">' + I(o.icon || FLASH_ICON[v], 16) +
      '<div class="f-main"><div>' + main + '</div>' + (second ? '<div class="f-2nd">' + second + '</div>' : '') + (o.extra || '') + '</div>' +
      (o.dismiss ? btn('', { v: 'icon', icon: 'x', aria: 'Dismiss', size: 'md', act: o.dismissAct }) : '') + '</div>';
  }
  // Banner (DESIGN.md › Components › Banner): a full-width strip under the page header, for an urgent announcement, an admin
  // warning or the empty-positions warning. o.dismiss draws the x; admin warnings have none, so they stay until fixed.
  function banner(v, text, o) {
    o = o || {};
    return '<div class="banner ' + v + '" role="' + (v === 'danger' ? 'alert' : 'status') + '">' + I(o.icon || FLASH_ICON[v] || 'info', 16) + '<div class="bn-t">' + text + '</div>' +
      (o.dismiss ? btn('', { v: 'icon', icon: 'x', aria: 'Dismiss', size: 'md', act: o.dismissAct || 'toast:Dismissed.' }) : '') + '</div>';
  }
  // keys: the last thing pressed was a key, so the shortcut to Undo shows ('mac' for a Mac's)
  function toast(text, kind, action, keys) {
    return '<div class="toast" role="status">' + (kind === 'error' ? I('circle-alert', 16, 'bad') : kind === 'info' ? I('info', 16, 'muted') : I('check', 16, 'ok')) + '<span>' + esc(text) + '</span>' + (action ? btn(action, { v: 'invisible', size: 'sm', act: 'undo', cls: 'act' }) + (keys ? '<kbd class="kbd" aria-hidden="true">' + (keys === 'mac' ? '⌥T' : 'Alt+T') + '</kbd><span class="sr-only">Press ' + (keys === 'mac' ? 'Option+T' : 'Alt+T') + ', then Enter, to undo.</span>' : '') : '') + (kind === 'error' || kind === 'info' ? btn('', { v: 'icon', icon: 'x', aria: 'Dismiss', size: 'sm', act: 'dismiss-toast' }) : '') + '</div>';
  }
  // When invitations just made go out, on the last step of an import or an update. mail: 'paused' (Gmail takes no more for now) | 'stopped' (HQ can't send email)
  function goOutLine(mail) {
    return mail === 'paused' ? 'Gmail isn’t taking more email from the app for now. The app sends the invitations by itself, within a day or so. You don’t need to resend any.'
      : mail === 'stopped' ? 'The app can’t send email right now. The invitations go out by themselves once an admin fixes it. You don’t need to resend any.'
      : 'Invitations go out over the next few minutes.';
  }
  function fact(icon, value, second, o) {
    o = o || {};
    var tag = o.link ? 'a' : 'div';
    return '<' + tag + ' class="fact' + (o.link ? ' row-link' : '') + '"' + (o.link ? ' href="#"' : '') + (o.act ? ' data-act="' + o.act + '"' : '') + '>' + I(icon, 16) + '<div class="fv"><div>' + value + '</div>' +
      (second ? '<div class="f2' + (o.bad ? ' danger' : '') + '">' + second + '</div>' : '') + (o.second2 ? '<div class="f2">' + o.second2 + '</div>' : '') + '</div>' + (o.tail ? '<div class="tail">' + o.tail + '</div>' : '') + (o.link ? I('chevron-right', 16, 'chev') : '') + '</' + tag + '>';
  }
  function empty(o) {
    return '<div class="empty">' + I(o.icon || 'info', 24) + '<h2 class="t-section">' + esc(o.title) + '</h2>' + (o.text ? '<p>' + esc(o.text) + '</p>' : '') + (o.btn || '') + '</div>';
  }
  function skelRows(n, widths) {
    var s = '';
    for (var i = 0; i < n; i++) s += '<div class="skel-row"><span class="skel" style="width:' + (widths ? widths[i % widths.length] : [55, 70, 45][i % 3]) + '%"></span><span class="skel" style="width:' + [35, 50, 30][i % 3] + '%"></span></div>';
    return s;
  }
  // segs([['Approved','check','ok'],['Rejected','x','no'],['Excused',null,'']], selectedIndex)
  function segs(opts, sel, o) {
    o = o || {};
    return '<div class="segs' + (o.icons ? ' icons' : '') + '" role="radiogroup"' + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + (o.style ? ' style="' + o.style + '"' : '') + '>' + opts.map(function (op, i) {
      var on = i === sel;
      return '<button type="button" role="radio" aria-checked="' + on + '" class="seg' + (on ? ' sel' + (op[2] ? ' ' + op[2] : '') : '') + '"' + (op[3] ? ' disabled' : '') + (o.act ? ' data-act="' + o.act + ':' + i + '"' : '') + (o.icons ? ' aria-label="' + esc(op[0]) + '"' : '') + '>' + (op[1] && (on || o.icons || o.alwaysIcon) ? I(op[1], 16) : '') + (o.icons ? '' : '<span class="lt">' + esc(op[0]) + '</span>') + '</button>';
    }).join('') + '</div>';
  }
  function steps(cur, total) {
    var segsH = ''; for (var i = 1; i <= total; i++) segsH += '<i' + (i <= cur ? ' class="on"' : '') + '></i>';
    return '<div class="steps-ind"><div class="t-small muted">Step ' + cur + ' of ' + total + '</div><div class="segs-line" aria-hidden="true">' + segsH + '</div></div>';
  }
  // The bell (DESIGN.md › Bell and notifications) opens the notifications page: no menu. n: what's new since the last visit.
  function bell(n) {
    return '<button type="button" class="bell' + (n ? '' : ' none') + '" aria-label="Notifications' + (n ? ', ' + (n > 99 ? '99+' : n) + ' new' : '') + '" data-go="notifications">' + I('bell', 16) + (n ? '<span class="badge"><span class="lt">' + (n > 99 ? '99+' : n) + '</span></span>' : '') + '</button>';
  }
  function chosen(o) {
    return '<div class="chosen">' + o.lead + '<div class="row-main"><div class="row-title">' + esc(o.name) + '</div><div class="row-meta">' + esc(o.meta) + '</div>' + (o.meta2 ? '<div class="row-meta">' + esc(o.meta2) + '</div>' : '') + (o.err ? '<div class="f-err" style="margin-top:0">' + esc(o.err) + '</div>' : '') + '</div>' + btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + o.name, act: o.act }) + '</div>';
  }
  function fileRow(o) {
    var thumb = o.bad ? '<span class="thumb bad">' + I('circle-alert', 16) + '</span>' : '<span class="thumb">' + I(o.icon || 'file-text', 16) + '</span>';
    var meta = o.uploading ? '<div class="row-meta tnum">' + esc(o.uploading) + '</div><div class="pbar thin" role="progressbar" aria-label="Uploading ' + esc(o.name) + '"><i style="width:' + o.pct + '%"></i></div>' :
      o.bad ? '<div class="f-err" style="margin-top:0">' + o.bad + '</div>' : '<div class="row-meta">' + esc(o.meta) + '</div>';
    var tail = o.uploading || o.bad ? btn('', { v: 'icon', icon: 'x', aria: (o.uploading ? 'Cancel ' : 'Dismiss ') + o.name }) :
      (o.one ? btn('Replace', { size: 'sm', act: o.replaceAct || 'toast:Opens the file chooser.' }) : '') + btn('', { v: 'icon', icon: 'trash-2', aria: 'Remove ' + o.name });
    return '<div class="file-row">' + thumb + '<div class="row-main"><div class="fn">' + (o.saved ? '<a href="#" data-act="toast:Opens in a new tab.">' + esc(o.name) + '</a>' : esc(o.name)) + '</div>' + meta + '</div><div style="display:flex;gap:8px;align-items:center">' + tail + '</div></div>';
  }
  function qr() {
    // A placeholder pattern drawn like a QR code (finder squares and modules). It is not scannable.
    var n = 25, s = '', seed = 7;
    var rnd = function () { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    var finder = function (x, y) { return '<rect x="' + x + '" y="' + y + '" width="7" height="7"/><rect x="' + (x + 1) + '" y="' + (y + 1) + '" width="5" height="5" fill="#FFFFFF"/><rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3"/>'; };
    var inF = function (x, y) { return (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9); };
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (!inF(x, y) && rnd() > 0.52) s += '<rect x="' + x + '" y="' + y + '" width="1" height="1"/>';
    return '<div class="qr" role="img" aria-label="Placeholder QR code"><svg viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges" fill="#1F2328">' + finder(0, 0) + finder(n - 7, 0) + finder(0, n - 7) + s + '</svg></div>';
  }

  /* A select that opens its list of choices (DESIGN.md › Don'ts: a select never steps to its next choice on a click).
     selectBtn({ value, aria, act (opens it), open, options: [label…], cur (label), pick (act prefix; a choice sends pick + ':' + its index),
     icon, cls, up (opens upward), style, note (a small muted line under the choices), disabled })
     The menu is a popover under the field, a check on the current choice. Phones show menus of more than 6 as a sheet: selectSheet. */
  function selectItems(o) {
    return (o.options || []).map(function (t, i) {
      var on = t === o.cur;
      return '<a href="#" class="menu-item sel-opt" role="option" aria-selected="' + on + '"' + (o.pick ? ' data-act="' + o.pick + ':' + i + '"' : '') + '><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t">' + esc(t) + '</span></a>';
    }).join('') + (o.note ? '<div class="sel-note">' + esc(o.note) + '</div>' : '');
  }
  function selectBtn(o) {
    o = o || {};
    var b = '<button type="button" class="inp select selbtn' + (o.cls ? ' ' + o.cls : '') + (o.disabled ? ' disabled' : '') + (o.open ? ' focus' : '') + '" aria-haspopup="listbox" aria-expanded="' + !!o.open + '"' + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + (o.act && !o.disabled ? ' data-act="' + o.act + '"' : '') + (o.disabled ? ' disabled' : '') + (o.style ? ' style="' + o.style + '"' : '') + '>' +
      (o.icon ? I(o.icon, 16) : '') + '<span class="v"><span class="vt">' + esc(o.value) + '</span></span>' + I('chevron-down', 16) + '</button>';
    var menu = o.open && !o.sheet ? '<div class="popover menu open-in sel-menu' + (o.up ? ' up' : '') + '" role="listbox"' + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + '>' + selectItems(o) + '</div>' : '';
    return '<span class="sel-anchor"' + (o.wrapStyle ? ' style="' + o.wrapStyle + '"' : '') + '>' + b + menu + '</span>';
  }

  // A select whose options each have a description (DESIGN.md › Components › Fields › Which control to use, Kingsley
  // 2026-12-08): the chosen option's description sits under the select. o = { label, hint, opt, options: [[key, name, description]],
  // cur (key), open, act (opens and closes it), pick (an action prefix; the option's key is added), id, w (the select's width) }
  function descSelect(o) {
    var cur = (o.options || []).filter(function (x) { return x[0] === o.cur; })[0] || o.options[0];
    var items = o.options.map(function (x) {
      var on = x[0] === cur[0];
      return '<a href="#" class="menu-item sel-opt ds-opt" role="option" aria-selected="' + on + '"' + (o.pick ? ' data-act="' + o.pick + x[0] + '"' : '') + '><span class="sel-ck">' + (on ? I('check', 16) : '') + '</span><span class="sel-t"><span>' + esc(x[1]) + '</span>' + (x[2] ? '<span class="ds-d">' + esc(x[2]) + '</span>' : '') + '</span></a>';
    }).join('');
    var b = '<span class="sel-anchor ds-anchor"' + (o.w ? ' style="max-width:' + o.w + 'px"' : '') + '><button type="button" class="inp select selbtn' + (o.open ? ' focus' : '') + '" aria-haspopup="listbox" aria-expanded="' + !!o.open + '" aria-label="' + esc(o.label) + ', ' + esc(cur[1]) + '"' + (o.act ? ' data-act="' + o.act + '"' : '') + (o.disabled ? ' disabled' : '') + '><span class="v"><span class="vt">' + esc(cur[1]) + '</span></span>' + I('chevron-down', 16) + '</button>' +
      (o.open ? '<div class="popover menu open-in sel-menu ds-menu" role="listbox" aria-label="' + esc(o.label) + '">' + items + '</div>' : '') + '</span>';
    return '<div class="field"' + (o.id ? ' id="' + o.id + '"' : '') + '><div class="f-label"><span>' + esc(o.label) + '</span>' + (o.opt ? '<span class="opt">Optional</span>' : '') + '</div>' + (o.hint ? '<div class="f-hint">' + o.hint + '</div>' : '') + b +
      (cur[2] ? '<div class="ds-help">' + esc(cur[2]) + '</div>' : '') + (o.after || '') + '</div>'; // o.after: what the choice shows under it (an announcement's account types)
  }
  // The duration field (DESIGN.md › Components › Duration field, Kingsley 2026-12-08): one box that reads 1:30, 1h 30m, 1.5h,
  // 90m or 1.5 (a bare number is hours). Under it, what it read; input it can't read is an error.
  function readDuration(text) {
    var t = String(text || '').trim().toLowerCase().replace(/\s+/g, ' '), m, mins = null;
    if (!t) return { empty: true };
    if ((m = /^(\d+):([0-5]\d)$/.exec(t))) mins = +m[1] * 60 + +m[2];
    else if ((m = /^(\d+(?:\.\d+)?) ?h(?:ours?|rs?)?(?: ?(\d+) ?m(?:in(?:ute)?s?)?)?$/.exec(t))) mins = Math.round(parseFloat(m[1]) * 60) + (m[2] ? +m[2] : 0);
    else if ((m = /^(\d+) ?m(?:in(?:ute)?s?)?$/.exec(t))) mins = +m[1];
    else if ((m = /^(\d+(?:\.\d+)?)$/.exec(t))) mins = Math.round(parseFloat(m[1]) * 60);
    if (mins === null) return { bad: true };
    var h = Math.floor(mins / 60), mi = mins % 60;
    var words = (h ? h + (h === 1 ? ' hour' : ' hours') : '') + (h && mi ? ' ' : '') + (mi || !h ? mi + (mi === 1 ? ' minute' : ' minutes') : '');
    return { mins: mins, words: words, short: (h ? h + 'h' : '') + (h && mi ? ' ' : '') + (mi || !h ? mi + 'm' : '') };
  }
  function duration(o) {
    o = o || {};
    var r = readDuration(o.value), bad = o.err || r.bad;
    var inp = '<span class="inp dur' + (bad ? ' error' : '') + '"' + (o.w ? ' style="width:' + o.w + 'px"' : '') + '><input type="text" inputmode="decimal" autocomplete="off" class="dur-in" value="' + esc(o.value || '') + '" placeholder="' + esc(o.ph || '1:30') + '"' + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') + '></span>';
    var under = bad ? '<div class="f-err dur-msg" role="alert">' + I('circle-alert', 16) + '<span>' + esc(o.err || 'Enter a length of time, like 1:30 or 1h 30m.') + '</span></div>'
      : '<div class="dur-read dur-msg">' + (r.empty ? esc(o.emptyNote || '') : r.mins === 0 && o.zeroNote ? esc(o.zeroNote) : esc(r.words)) + '</div>';
    return '<span class="dur-wrap"' + (o.zeroNote ? ' data-zero="' + esc(o.zeroNote) + '"' : '') + '>' + inp + under + '</span>';
  }

  /* Show more (DESIGN.md › Page patterns › How a list loads more, rule B): long lists on phones. "50 of 531" over "Show 50 more"
     ("Show the last 31" near the end), then "That's all 531." A list that fits in one go shows nothing. showMore({ shown, total, step, act }) */
  function showMore(o) {
    var f = function (n) { return Number(n).toLocaleString('en-US'); }, step = o.step || 50, left = o.total - o.shown;
    if (left <= 0) return o.total > step ? '<p class="more-end t-small muted">That’s all ' + f(o.total) + '.</p>' : '';
    return '<div class="more-row"><p class="t-small muted">' + f(o.shown) + ' of ' + f(o.total) + '</p>' + btn(left <= step ? 'Show the last ' + f(left) : 'Show ' + step + ' more', { size: 'lg', act: o.act }) + '</div>';
  }
  /* Pagination (DESIGN.md › Components › Table › Pagination), tablet and desktop tables of long lists only; phones use Show more.
     pager({ from, to, total, per (25 | 50 | 100), noAll (a list that grows every year: stops at 100), open (Rows per page list open), openAct, pickAct, prevAct, nextAct, prevDisabled, nextDisabled }) */
  // With no o.to, the page holds `per` rows. In the demo, window.HQ_PG ({ open, per }) is the current page's own choice (demo.js), so
  // every paginated table opens its Rows per page list and keeps the number chosen.
  var PER = ['25', '50', '100', 'All'], PER_LONG = ['50', '100', '250', '500']; // All (Kingsley, 2026-12-08): the whole list on one page
  function pager(o) {
    o = o || {};
    var g = window.HQ_PG || {};
    var want = o.per || g.per, all = want === 'All' && !o.noAll, per = all ? Infinity : want === 'All' ? 500 : +(want || 50), fmt = function (n) { return Number(n).toLocaleString('en-US'); };
    if (o.to == null) o.to = Math.min((o.from || 1) - 1 + per, o.total || 0);
    var open = o.open != null ? o.open : !!g.open;
    var first = o.prevDisabled != null ? o.prevDisabled : (o.from || 1) <= 1, last = o.nextDisabled != null ? o.nextDisabled : (o.to || 0) >= (o.total || 0);
    return '<div class="pager pg">' +
      '<div class="pg-per"><span>Rows per page</span>' + selectBtn({ value: all ? 'All' : String(per), aria: 'Rows per page', act: o.openAct || 'pg:open', open: open, options: o.noAll ? PER_LONG : PER, cur: all ? 'All' : String(per), pick: o.pickAct || (o.noAll ? 'pg:long' : 'pg:per'), up: true, cls: 'pg-sel' }) + '</div>' +
      '<div class="pg-nav"><span class="tnum">' + fmt(o.from || 1) + '–' + fmt(o.to) + ' of ' + fmt(o.total) + '</span><span class="pg-btns">' +
      btn('Previous', { disabled: first, act: first ? null : o.prevAct || 'pg:prev' }) + btn('Next', { disabled: last, act: last ? null : o.nextAct || 'pg:next' }) + '</span></div></div>';
  }

  // Minimal Markdown for the reading pages: headings, paragraphs, lists, tables, links, bold, HTML comments.
  function md(src) {
    var inline = function (t) {
      // In the demo a link goes where it points: HQ's own pages open in the demo, anything else says it opens in a new tab.
      var link = function (all, txt, href) {
        var to = href.charAt(0) === '#' ? 'data-act="dx-jump"' : href === '/' ? 'data-go="signin"' : /^\/privacy/.test(href) ? 'data-go="privacy"' : /^\/about/.test(href) ? 'data-go="about"' : 'data-act="toast:Opens in a new tab."';
        return '<a href="#" title="' + href + '" ' + to + '>' + txt + '</a>';
      };
      return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\(([^)]+)\)/g, link).replace(/`([^`]+)`/g, '<code>$1</code>');
    };
    // Drop HTML comments, repeating until none are left (every line is escaped below as well).
    var text = String(src), prev;
    do { prev = text; text = text.replace(/<!--[\s\S]*?-->/g, ''); } while (text !== prev);
    var lines = text.split(/\r?\n/), out = [], i = 0;
    while (i < lines.length) {
      var l = lines[i];
      if (!l.trim()) { i++; continue; }
      var h = /^(#{1,3})\s+(.*)$/.exec(l);
      if (h) { out.push('<h' + h[1].length + '>' + inline(h[2]) + '</h' + h[1].length + '>'); i++; continue; }
      if (/^\s*[-*]\s+/.test(l)) {
        var items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push('<li>' + inline(lines[i].replace(/^\s*[-*]\s+/, '')) + '</li>'); i++; }
        out.push('<ul>' + items.join('') + '</ul>'); continue;
      }
      if (/^\s*\d+\.\s+/.test(l)) {
        var oi = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { oi.push('<li>' + inline(lines[i].replace(/^\s*\d+\.\s+/, '')) + '</li>'); i++; }
        out.push('<ol>' + oi.join('') + '</ol>'); continue;
      }
      if (/^\|/.test(l)) {
        var rows = [];
        while (i < lines.length && /^\|/.test(lines[i])) { rows.push(lines[i]); i++; }
        var cells = function (r) { return r.replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); }); };
        var head = cells(rows[0]), body = rows.slice(2);
        out.push('<table><tr>' + head.map(function (c) { return '<th>' + inline(c) + '</th>'; }).join('') + '</tr>' + body.map(function (r) { return '<tr>' + cells(r).map(function (c) { return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>');
        continue;
      }
      var para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|\s*[-*]\s|\||\s*\d+\.\s)/.test(lines[i])) { para.push(lines[i]); i++; }
      out.push('<p>' + inline(para.join(' ')) + '</p>');
    }
    return out.join('');
  }

  /* ---------- Link preview card (DESIGN.md › Components › Link preview card, Kingsley 2026-12-08) ----------
     U.linkMeta(url): the placeholder preview HQ would read for a link, by its site; null when there's none (a plain link).
     U.linkCard(meta, o): the card. o.edit: in an editor (an x "Remove preview", not a link); o.loading: its skeleton;
     o.id: data-lp, so the demo can find it again. A reader's card is one link that opens the page in a new tab.
     Shared files' preview of a web link uses the same card. */
  function lpHost(url) { var m = /^(?:https?:\/\/)?([^\/?#]+)/i.exec(String(url || '').trim()); return m ? m[1].toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '') : ''; }
  function lpIsUrl(t) { t = String(t || '').trim(); return !/\s/.test(t) && /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?([\/?#]\S*)?$/i.test(t); }
  function linkMetaOf(u, h) {
    if (!h || /(^|\.)example\.(com|org)$/.test(h) || /nopreview/.test(u)) return null; // a page with no preview: the link stays plain
    if (h === 'drive.google.com') return /private/.test(u)
      ? { kind: 'drive', min: true, site: 'Google Drive', fav: 'D', title: 'Rush week sign-in sheet', priv: true } // a private file: the minimal card, for the writer only
      : { kind: 'drive', site: 'Google Drive', fav: 'D', title: /waiver/.test(u) ? 'Conservancy waiver.pdf' : 'Spring 2027 service log.pdf', desc: 'PDF', img: 'right', alt: 'The PDF’s first page' };
    if (h === 'docs.google.com') {
      if (/\/forms\//.test(u)) return { kind: 'drive', site: 'Google Forms', fav: 'F', title: 'Dues payment plan request', desc: 'Google Form', img: 'right', alt: 'The form’s header' };
      var sh = /spreadsheets/.test(u), sl = /presentation/.test(u);
      return { kind: 'drive', site: sh ? 'Google Sheets' : sl ? 'Google Slides' : 'Google Docs', fav: sh || sl ? 'S' : 'D', title: sh ? 'Carpool sign-up sheet' : sl ? 'Rush week slides' : 'Spring formal planning', desc: sh ? 'Google Sheet' : sl ? 'Google Slides' : 'Google Doc', img: 'right', alt: 'The file’s first page' };
    }
    if (h === 'x.com' || h === 'twitter.com' || h === 'mobile.twitter.com') return { kind: 'x', site: 'X', fav: 'X', author: 'SDSU Volunteer Center', handle: '@sdsuvolunteer', title: 'SDSU Volunteer Center on X', text: 'Thank you to everyone who came out to Mission Bay on Saturday. 412 pounds of litter off the shore, and the next cleanup is already on the calendar.', img: 'post', alt: 'Volunteers holding full bags on the beach' };
    if (h === 'youtube.com' || h === 'm.youtube.com' || h === 'youtu.be') return { kind: 'video', site: 'YouTube', fav: 'Y', title: 'How to sort donations at a food bank', desc: 'San Diego Food Bank · 4:12', img: 'top', alt: 'The video’s thumbnail' };
    if (h === 'missionbayconservancy.org') return { kind: 'web', site: 'Mission Bay Conservancy', fav: 'M', title: 'Volunteer at a Mission Bay cleanup', desc: 'Gloves, bags and grabbers are provided. Groups of 10 or more, tell us you’re coming so we bring enough.', img: 'right', alt: 'The shore at De Anza Cove' };
    // Any other page: its title from the address (the real card shows the page's own title, description and image).
    var seg = u.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').slice(3).pop() || '', words = seg.replace(/\.[a-z0-9]+$/i, '').replace(/[-_+]+/g, ' ').trim();
    return { kind: 'web', site: h, fav: h.charAt(0).toUpperCase(), title: (words ? words.charAt(0).toUpperCase() + words.slice(1) + ' | ' : '') + h, desc: 'The page’s own summary, as it gives it for sharing (placeholder).', img: 'right', alt: 'The page’s preview image' };
  }
  function linkMeta(url) {
    var u = /^https?:\/\//i.test(String(url || '')) ? String(url) : 'https://' + url, m = linkMetaOf(u, lpHost(u));
    if (m) m.url = u;
    return m;
  }
  function linkCard(m, o) {
    o = o || {};
    var x = o.edit ? btn('', { v: 'icon', icon: 'x', aria: 'Remove preview', act: 'rte:lp-rm', size: 'md', cls: 'lp-close', attrs: { title: 'Remove preview', 'data-lp-rm': '' } }) : '';
    var a = ' contenteditable="false" data-lp="' + esc(o.id || '') + '" data-lp-url="' + esc((m && m.url) || o.url || '') + '"';
    if (o.loading || !m) return '<div class="lp is-loading' + (o.edit ? ' lp-edit' : '') + '"' + a + ' role="status" aria-label="Loading the link’s preview"><div class="lp-in"><div class="lp-txt"><div class="lp-site"><span class="skel sk16"></span><span class="skel" style="width:30%"></span></div><span class="skel lp-sk" style="width:70%"></span><span class="skel lp-sk" style="width:90%"></span></div><span class="skel blk lp-im right"></span></div>' + x + '</div>';
    var fav = m.fav ? '<span class="lp-fav" aria-hidden="true">' + esc(m.fav) + '</span>' : I('link-2', 16, 'lp-nofav');
    var site = '<div class="lp-site">' + fav + '<span class="lp-sn">' + esc(m.site) + '</span></div>';
    var pos = m.min ? '' : m.img || '';
    var im = function (p) { return '<span class="lp-im ' + p + '" role="img" aria-label="' + esc((m.alt || 'Preview image') + ' (placeholder image)') + '">' + (m.kind === 'video' ? '<span class="lp-play" aria-hidden="true">' + I('play', 24) + '</span>' : I('image', 24)) + '</span>'; };
    var body = m.kind === 'x'
      ? site + '<div class="lp-auth"><span class="lp-an">' + esc(m.author) + '</span> <span class="lp-ah">' + esc(m.handle) + '</span></div><div class="lp-post">' + esc(m.text) + '</div>'
      : site + '<div class="lp-title">' + esc(m.title) + '</div>' + (m.desc && !m.min ? '<div class="lp-desc">' + esc(m.desc) + '</div>' : '') + (m.priv && o.edit ? '<div class="lp-warn">' + I('circle-alert', 16) + '<span>Only people given access can open this. Share it so anyone with the link can view.</span></div>' : '');
    var inner = (pos === 'top' ? im('top') : '') + '<div class="lp-txt">' + body + (pos === 'post' ? im('post') : '') + '</div>' + (pos === 'right' ? im('right') : '');
    var cls = 'lp lp-' + (m.kind || 'web') + (pos ? ' lp-i' + pos : '') + (m.min ? ' lp-min' : '') + (o.edit ? ' lp-edit' : '');
    var label = (m.kind === 'x' ? m.author + ', ' + m.handle : m.title) + ', ' + m.site + ', opens in a new tab';
    return '<div class="' + cls + '"' + a + '>' + (o.edit ? '<div class="lp-in">' + inner + '</div>'
      : '<a class="lp-in" href="' + esc(m.url) + '" target="_blank" rel="noopener" data-act="toast:Opens in a new tab." aria-label="' + esc(label) + '">' + inner + '</a>') + x + '</div>';
  }
  // A text with its links and their cards, for readers (an announcement, an event's About): parts are strings
  // (paragraphs) or { url, card: false } (a link on its own line, plain when card is false or it has no preview).
  function linkText(parts) {
    return parts.map(function (p) {
      if (typeof p === 'string') return '<p class="measure">' + esc(p) + '</p>';
      var m = p.card === false ? null : linkMeta(p.url); if (m && m.priv) m = null; // readers never see a private file's name
      return '<p class="measure lp-p"><a class="ul" href="' + esc(/^https?:/.test(p.url) ? p.url : 'https://' + p.url) + '" target="_blank" rel="noopener" data-act="toast:Opens in a new tab.">' + esc(p.url.replace(/^https?:\/\//, '')) + '</a></p>' + (m ? linkCard(m) : '');
    }).join('');
  }

  /* The demo's pasting (DESIGN.md › Link preview card): in the rich-text editor (.rte-b) and in a textarea marked
     data-lp-ta (an announcement's text, its cards drawn from window.HQ_ANN into the .lp-list beside it). A link pasted
     alone gets a skeleton, then its card (or nothing: a plain link) after a moment; Backspace straight after, or the x,
     removes the card and leaves the link; Ctrl+Z (⌘Z) straight after brings it back. Shift-paste and a link inside a
     sentence never get one; a fourth stays plain. */
  var LP = { shift: 0, fresh: null, undo: null, n: 0 };
  function lpField(el) { return el && el.closest && el.closest('#device') ? el.closest('.rte-b, textarea[data-lp-ta]') : null; }
  function lpSave(f) { if (f && f.isContentEditable) f.dispatchEvent(new Event('input', { bubbles: true })); } // the event form keeps its text (events.js FT)
  function lpAnn(f) { if (!window.HQ_ANN) window.HQ_ANN = { text: f ? f.value : '', cards: [], limit: false }; return window.HQ_ANN; }
  function lpCount(f) { return f.isContentEditable ? f.querySelectorAll('.lp').length : lpAnn(f).cards.length; }
  function lpNote(f) {
    var fl = f.closest('.field'); if (!f.isContentEditable) lpAnn(f).limit = true;
    if (fl && !fl.querySelector('.lp-note')) fl.insertAdjacentHTML('beforeend', '<div class="lp-note">Only the first 3 links get a preview.</div>');
  }
  // The announcement's cards, in the order their links appear in the text.
  function annCards(A, edit) {
    return A.cards.slice().sort(function (p, q) { return A.text.indexOf(p.text) - A.text.indexOf(q.text); }).map(function (c) {
      return c.loading ? linkCard(null, { edit: edit, loading: true, id: c.id, url: c.url }) : linkCard(linkMeta(c.url), { edit: edit, id: c.id });
    }).join('');
  }
  function lpDraw(f) { var fl = f.closest('.field'), l = fl && fl.querySelector('.lp-list'); if (l) l.innerHTML = annCards(lpAnn(f), true); }
  function lpBlock(f, n) { while (n && n.parentNode !== f) n = n.parentNode; return n; }
  function lpCaret(node, atEnd) { var r = document.createRange(), s = window.getSelection(); r.selectNodeContents(node); r.collapse(!atEnd); s.removeAllRanges(); s.addRange(r); }
  function lpFill(id, url) {
    var el = document.querySelector('#device [data-lp="' + id + '"]'), ta = document.querySelector('#device textarea[data-lp-ta]'), m = linkMeta(url);
    if (window.HQ_ANN) window.HQ_ANN.cards.forEach(function (c, i, all) { if (c.id === id) { if (m) c.loading = false; else all.splice(i, 1); } });
    if (!el) return;
    var f = el.closest('.rte-b');
    if (f) { if (m) el.outerHTML = linkCard(m, { edit: true, id: id }); else el.remove(); lpSave(f); }
    else if (ta) lpDraw(ta);
    if (!m && LP.fresh && LP.fresh.id === id) LP.fresh = null; // no preview: the skeleton goes and the link stays plain
  }
  function lpRemove(id, f) {
    LP.fresh = null;
    if (f.isContentEditable) {
      var card = f.querySelector('[data-lp="' + id + '"]'); if (!card) return;
      var prev = card.previousElementSibling, next = card.nextElementSibling;
      var dropNext = !!next && next.tagName === 'P' && !next.textContent.trim() && !next.querySelector('img, .lp'); // the empty paragraph the caret moved to
      LP.undo = { f: f, id: id, html: card.outerHTML, prev: prev, next: dropNext, url: card.getAttribute('data-lp-url'), loading: card.classList.contains('is-loading') };
      if (dropNext) next.remove();
      card.remove();
      f.focus(); if (prev) lpCaret(prev, true);
      lpSave(f);
    } else {
      var A = lpAnn(f), i = -1; A.cards.forEach(function (c, j) { if (c.id === id) i = j; }); if (i < 0) return;
      LP.undo = { f: f, id: id, card: A.cards[i], i: i };
      A.cards.splice(i, 1); lpDraw(f); f.focus();
    }
  }
  function lpRestore() {
    var u = LP.undo; LP.undo = null; if (!u) return;
    var f = u.f;
    if (f.isContentEditable) {
      if (u.prev && u.prev.parentNode === f) u.prev.insertAdjacentHTML('afterend', u.html); else f.insertAdjacentHTML('beforeend', u.html);
      var card = f.querySelector('[data-lp="' + u.id + '"]');
      if (card && u.next) { var np = document.createElement('p'); np.innerHTML = '<br>'; card.parentNode.insertBefore(np, card.nextSibling); lpCaret(np, false); }
      if (u.loading) lpFill(u.id, u.url); // it was still loading: show what it read
      lpSave(f);
    } else { var A = lpAnn(f); A.cards.splice(u.i, 0, u.card); lpDraw(f); if (u.card.loading) setTimeout(function () { lpFill(u.id, u.card.url); }, 300); }
    LP.fresh = { f: f, id: u.id };
  }
  function lpPasteRich(f, text, url, shift) {
    var sel = window.getSelection(), r = sel.rangeCount ? sel.getRangeAt(0) : null, sc = r && r.startContainer;
    var blk = !r ? null : sc === f ? (f.childNodes[r.startOffset] || f.childNodes[r.startOffset - 1] || null) : lpBlock(f, sc);
    var alone = !blk || !String(blk.textContent || '').trim();
    document.execCommand('insertHTML', false, '<a href="' + esc(url) + '" data-act="rte:link" data-lp-new="1">' + esc(text) + '</a>');
    var a = f.querySelector('a[data-lp-new]'); if (!a) { lpSave(f); return; }
    a.removeAttribute('data-lp-new');
    var b = lpBlock(f, a);
    if (b === a) { var p = document.createElement('p'); f.insertBefore(p, a); p.appendChild(a); b = p; } // a link straight in an empty editor gets its own paragraph
    if (!alone || shift || !b) { lpSave(f); return; } // inside a sentence, or Shift held: a plain link
    if (lpCount(f) >= 3) { lpNote(f); lpSave(f); return; } // a fourth stays plain
    var id = 'lp' + (++LP.n);
    b.insertAdjacentHTML('afterend', linkCard(null, { edit: true, loading: true, id: id, url: url }));
    var card = b.nextElementSibling, np = document.createElement('p'); np.innerHTML = '<br>';
    card.parentNode.insertBefore(np, card.nextSibling); lpCaret(np, false); // writing carries on under the card
    LP.fresh = { f: f, id: id }; lpSave(f);
    setTimeout(function () { lpFill(id, url); }, 900);
  }
  function lpPastePlain(f, text, url, shift) {
    var v = f.value, s = f.selectionStart, en = f.selectionEnd, ls = v.lastIndexOf('\n', s - 1) + 1, le = v.indexOf('\n', en); if (le < 0) le = v.length;
    var alone = !v.slice(ls, s).trim() && !v.slice(en, le).trim();
    f.setRangeText(text, s, en, 'end');
    var A = lpAnn(f); A.text = f.value;
    if (!alone || shift) return;
    if (A.cards.length >= 3) { lpNote(f); return; }
    var id = 'lp' + (++LP.n);
    A.cards.push({ id: id, url: url, text: text, loading: true }); lpDraw(f);
    LP.fresh = { f: f, id: id };
    setTimeout(function () { lpFill(id, url); }, 900);
  }
  if (typeof document !== 'undefined' && !window.__LP_WIRED) {
    window.__LP_WIRED = true;
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'v' || e.key === 'V')) { LP.shift = Date.now(); return; } // paste as plain text
      var f = lpField(e.target); if (!f) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z') && LP.undo && LP.undo.f === f) { e.preventDefault(); lpRestore(); return; }
      if (e.key === 'Backspace' && LP.fresh && LP.fresh.f === f && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); lpRemove(LP.fresh.id, f); return; }
      if (['Shift', 'Control', 'Meta', 'Alt', 'CapsLock'].indexOf(e.key) < 0) { LP.fresh = null; if (!e.ctrlKey && !e.metaKey) LP.undo = null; }
    }, true);
    document.addEventListener('paste', function (e) {
      var f = lpField(e.target); if (!f) return;
      var cd = e.clipboardData || window.clipboardData, text = cd ? String(cd.getData('text/plain') || cd.getData('text') || '').trim() : '';
      var shift = Date.now() - LP.shift < 1500; LP.shift = 0; LP.fresh = null; LP.undo = null;
      if (!lpIsUrl(text)) return; // not a link: the browser pastes as usual
      e.preventDefault();
      var url = /^https?:\/\//i.test(text) ? text : 'https://' + text;
      if (f.isContentEditable) lpPasteRich(f, text, url, shift); else lpPastePlain(f, text, url, shift);
    }, true);
    // The x: keeps the caret in the editor, and removes the card.
    document.addEventListener('mousedown', function (e) {
      var x = e.target.closest && e.target.closest('#device [data-lp-rm]');
      if (x) { e.preventDefault(); return; }
      if (LP.fresh && !(e.target.closest && e.target.closest('#device .lp'))) LP.fresh = null; // a click elsewhere: Backspace deletes again
    }, true);
    document.addEventListener('click', function (e) {
      var x = e.target.closest && e.target.closest('#device [data-lp-rm]'); if (!x) return;
      var card = x.closest('.lp'), fl = card && card.closest('.field'), f = card && (card.closest('.rte-b') || (fl && fl.querySelector('textarea[data-lp-ta]')));
      if (card && f) lpRemove(card.getAttribute('data-lp'), f);
    }, true);
    // Deleting a link's text from the announcement's text takes its card too.
    document.addEventListener('input', function (e) {
      var f = e.target; if (!f || !f.matches || !f.matches('#device textarea[data-lp-ta]')) return;
      var A = lpAnn(f), n = A.cards.length; A.text = f.value;
      A.cards = A.cards.filter(function (c) { return A.text.indexOf(c.text) >= 0; });
      if (A.cards.length !== n) lpDraw(f);
    });
  }

  /* Account types and what builds on what, for the audience pickers (Components › Picker › Account types include the types that build on them).
     [id, name, name for more than one, members, id it builds on]. The same placeholder types as Settings › Chapter › Account types, in the chapter's order. */
  var ATYPES = [['act', 'Active', 'Actives', 52, 'pnm'], ['pnm', 'Potential New Member', 'PNMs', 18, ''], ['asc', 'Associate', 'Associates', 3, 'pnm'], ['half', 'Half active', 'Half actives', 6, 'act'], ['leave', 'Leave of absence', 'Leave of absence', 3, 'act'], ['bad', 'Bad standing', 'Bad standing', 2, 'act'], ['alu', 'Alumni', 'Alumni', 531, '']];
  function atype(id) { return ATYPES.filter(function (t) { return t[0] === id; })[0]; }
  function atAbove(id) { var out = [], t = atype(id); while (t && t[4]) { out.push(t[4]); t = atype(t[4]); } return out; } // what it builds on, nearest first
  function atInclude(id) { return ATYPES.filter(function (t) { return atAbove(t[0]).indexOf(id) >= 0; }); } // the types that build on it, directly or through another
  function atCount(id) { return atype(id)[3] + atInclude(id).reduce(function (n, t) { return n + t[3]; }, 0); }
  function atCovers(ids) { var seen = {}; ids.forEach(function (id) { seen[id] = 1; atInclude(id).forEach(function (t) { seen[t[0]] = 1; }); }); return ATYPES.filter(function (t) { return seen[t[0]]; }).reduce(function (n, t) { return n + t[3]; }, 0); }
  function atNames(list, max) { var n = list.map(function (t) { return t[2]; }); return n.length <= max ? n.slice(0, -1).concat(n.length > 1 ? ['and ' + n[n.length - 1]] : n).join(n.length > 2 ? ', ' : ' ').replace(/, and /, ' and ') : n.slice(0, max).join(', ') + ' and ' + (n.length - max) + ' more'; }
  function atMembers(n) { return n === 0 ? 'No members' : n === 1 ? '1 member' : n + ' members'; }

  return { esc: esc, plain: plain, ATYPES: ATYPES, atype: atype, atAbove: atAbove, atInclude: atInclude, atCount: atCount, atCovers: atCovers, atNames: atNames, atMembers: atMembers, attrs: attrs, name: name, initials: initials, av: av, lbl: lbl, posLbl: posLbl, counter: counter, mark: mark, btn: btn, box: box, row: row, emptyRow: emptyRow,
    progRow: progRow, meterRow: meterRow, tabs: tabs, input: input, field: field, check: check, radio: radio, switchRow: switchRow, flash: flash, banner: banner, toast: toast,
    goOutLine: goOutLine, fact: fact, empty: empty, skelRows: skelRows, segs: segs, steps: steps, bell: bell, chosen: chosen, fileRow: fileRow, qr: qr, md: md, colorOf: colorOf, reqLbl: reqLbl, calDot: calDot, swatches: swatches,
    selectBtn: selectBtn, selectItems: selectItems, pager: pager, showMore: showMore, descSelect: descSelect, duration: duration, readDuration: readDuration, linkMeta: linkMeta, linkCard: linkCard, linkText: linkText, annCards: annCards, isUrl: lpIsUrl };
})();
