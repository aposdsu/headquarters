/* Component builders. Each returns an HTML string styled by css/hq.css. */
window.U = (function () {
  var D = window.DATA, I = window.I;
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
  function reqLbl(text) { var c = colorOf(text); return c ? '<span class="lbl req c-' + c + '"><span class="lt">' + esc(text) + '</span></span>' : lbl('', text); }
  function calDot(name, big) { var c = colorOf(name); return c ? '<i class="cdot c-' + c + (big ? ' d10' : '') + '" aria-hidden="true"></i>' : ''; }
  function swatches(name, o) {
    o = o || {}; var cur = o.cur || colorOf(name); // o.cur: a color just chosen
    return '<div class="csws' + (o.row8 ? ' row8' : '') + '" role="radiogroup" aria-label="Color for ' + esc(name) + '">' + window.DATA.colorOrder.map(function (k) {
      var on = k === cur;
      return '<button type="button" role="radio" aria-checked="' + on + '" aria-label="' + k[0].toUpperCase() + k.slice(1) + '" class="csw c-' + k + (on ? ' on' : '') + '"' + (o.act ? ' data-act="' + o.act + ':' + k + '"' : '') + '>' + (on ? I('check', 16) : '') + '</button>';
    }).join('') + '</div>';
  }
  function lbl(v, text, icon) { return '<span class="lbl' + (v ? ' ' + v : '') + '">' + (icon ? I(icon, 16) : '') + '<span class="lt">' + esc(text) + '</span></span>'; }
  function counter(n) { return '<span class="counter"><span class="lt">' + esc(n) + '</span></span>'; }
  // The drawn HQ monogram (DESIGN.md › Logo mark and app icon), 68% of the square at these sizes.
  var MONO = '<svg viewBox="0 0 512 512" aria-hidden="true"><g fill="currentColor" transform="translate(256 256) scale(1.36) translate(-256 -256)"><path d="M127 196H151V245H199V196H223V316H199V267H151V316H127Z"/><path fill-rule="evenodd" d="M249 256a63.5 63.5 0 1 0 127 0a63.5 63.5 0 1 0-127 0ZM274 256a38.5 38.5 0 1 0 77 0a38.5 38.5 0 1 0-77 0Z"/><path d="M334.8 271.2L382.8 319.2L365.2 336.8L317.2 288.8Z"/></g></svg>';
  function mark(size) { return '<span class="mark' + (size && size !== 28 ? ' s' + size : '') + '" aria-hidden="true">' + MONO + '</span>'; }

  // btn('Sign up', {v:'primary', size:'bar', icon:'calendar', act:'signup'})
  function btn(text, o) {
    o = o || {};
    var cls = 'btn';
    if (o.v && o.v !== 'default') cls += ' ' + (o.v === 'link' ? 'linkish' : o.v);
    if (o.size) cls += ' ' + o.size;
    if (o.full) cls += ' full';
    if (o.state) cls += ' is-' + o.state;
    if (o.cls) cls += ' ' + o.cls;
    var icon = o.loading ? I('loader-circle', 16, 'spin') : (o.icon ? I(o.icon, 16) : '');
    var label = o.loading ? (o.loadingText || text) : text;
    var a = { 'class': cls, type: 'button', 'data-act': o.act, 'data-go': o.go, 'aria-label': o.aria, disabled: o.disabled || o.loading, 'aria-busy': o.loading ? 'true' : null };
    for (var k in o.attrs || {}) a[k] = o.attrs[k];
    if (o.v === 'icon') return '<button' + attrs(a) + '>' + icon + '</button>';
    return '<button' + attrs(a) + '>' + (o.iconRight ? '' : icon) + (label ? '<span class="lt">' + esc(label) + '</span>' : '') + (o.iconRight ? I(o.iconRight, 16) : '') + '</button>';
  }

  function box(o) {
    var h = '';
    if (o.title || o.head) {
      h = '<div class="box-h">' + (o.head || '<h2 class="t-section">' + esc(o.title) + '</h2>' + (o.counter != null ? counter(o.counter) : '')) +
        (o.aside ? '<div class="aside">' + o.aside + '</div>' : '') + '</div>';
    }
    return '<section class="box' + (o.cls ? ' ' + o.cls : '') + '"' + (o.id ? ' id="' + o.id + '"' : '') + '>' + h + (o.body || '') + '</section>';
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
  function progRow(p) {
    var st = STATUS[p.status];
    var top = '<div class="prog-top"><span class="row-title">' + esc(p.name) + '</span>' + (st ? lbl(st[0], st[1], p.status === 'met' ? 'check' : null) : '') + '</div>';
    if (p.status === 'count') return '<div class="row" style="display:block">' + top + '<div class="prog-bot" style="margin-top:4px"><span>' + esc(p.done) + '</span></div></div>';
    var bad = p.status === 'behind' || p.status === 'cant';
    // The member's own progress also shows what they've signed up for (Kingsley, 2026-12-08): a hatched segment after the
    // done part, and "9h 30m of 15h done · 6h signed up" with what's left to sign up for on the right. p.signed: its width in %.
    var sg = p.signed != null && p.status !== 'met' && p.status !== 'count';
    var seg = sg && p.signed > 0 ? '<s class="pb-s" style="width:' + Math.min(p.signed, 100 - p.pct) + '%"></s>' : '';
    var left = sg ? esc(p.done) + (/attended$/.test(p.done) ? '' : ' done') + (p.signedTxt ? ' <span class="muted">· ' + esc(p.signedTxt) + ' signed up</span>' : '') : esc(p.done);
    return '<div class="row' + (p.counts ? ' prog-row-c' : '') + '" style="display:block">' + top +
      '<div class="pbar' + (bad ? ' behind' : '') + (seg ? ' has-s' : '') + '" role="progressbar" aria-valuenow="' + p.pct + '" aria-valuemin="0" aria-valuemax="100" aria-label="' + esc(p.name + ', ' + p.aria + (sg && p.signedTxt ? ', ' + p.signedTxt + ' signed up' : '')) + '"><i style="width:' + p.pct + '%"></i>' + seg + '</div>' +
      '<div class="prog-bot"><span>' + left + (p.excused ? ' <span class="muted">· ' + esc(p.excused) + '</span>' : '') + '</span><span class="need' + (bad ? ' bad' : '') + '">' + esc(sg && p.more ? p.more : p.need) + '</span></div>' +
      (p.counts ? '<div class="prog-counts">' + p.counts + '</div>' : '') + '</div>';
  }
  function meterRow(mt, loading) {
    if (loading) return '<div class="skel-row"><span class="skel" style="width:40%"></span><span class="skel" style="height:8px"></span></div>';
    if (mt.state === 'fail') return '<div class="row" style="display:block"><div class="prog-top"><span class="row-title">' + esc(mt.name) + '</span>' + lbl('', 'Couldn’t read') + '</div>' +
      '<div class="prog-note">' + esc(mt.service) + ' didn’t answer. The rest of this page still works.</div><div style="margin-top:8px">' + btn('Try again', { size: 'sm', act: 'toast:Read again.' }) + '</div></div>';
    var out = mt.state === 'out';
    return '<div class="row" style="display:block"><div class="prog-top"><span class="row-title">' + esc(mt.name) + '</span>' + (out ? lbl('danger', 'Runs out early') : lbl('success', 'Within limit')) + '</div>' +
      '<div class="pbar meter' + (out ? ' out' : '') + '" role="meter" aria-valuenow="' + mt.pct + '" aria-valuemin="0" aria-valuemax="100" aria-valuetext="' + esc(mt.aria) + '"><i style="width:' + mt.pct + '%"></i></div>' +
      '<div class="prog-bot"><span>' + esc(mt.fig) + '</span><span class="need' + (out ? ' bad' : '') + '">' + esc(mt.note) + '</span></div>' +
      (mt.cost ? '<div class="prog-note">' + esc(mt.cost) + '</div>' : '') + '</div>';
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
  function check(on, label, hint, act) {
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
  function toast(text, kind, action) {
    return '<div class="toast" role="status">' + (kind === 'error' ? I('circle-alert', 16, 'bad') : I('check', 16, 'ok')) + '<span>' + esc(text) + '</span>' + (action ? btn(action, { v: 'invisible', size: 'sm', act: 'undo', cls: 'act' }) : '') + (kind === 'error' ? btn('', { v: 'icon', icon: 'x', aria: 'Dismiss', size: 'sm', act: 'dismiss-toast' }) : '') + '</div>';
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
      return '<button type="button" role="radio" aria-checked="' + on + '" class="seg' + (on ? ' sel' + (op[2] ? ' ' + op[2] : '') : '') + '"' + (o.act ? ' data-act="' + o.act + ':' + i + '"' : '') + (o.icons ? ' aria-label="' + esc(op[0]) + '"' : '') + '>' + (op[1] && (on || o.icons || o.alwaysIcon) ? I(op[1], 16) : '') + (o.icons ? '' : '<span class="lt">' + esc(op[0]) + '</span>') + '</button>';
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
    return '<div class="chosen">' + o.lead + '<div class="row-main"><div class="row-title">' + esc(o.name) + '</div><div class="row-meta">' + esc(o.meta) + '</div>' + (o.err ? '<div class="f-err" style="margin-top:0">' + esc(o.err) + '</div>' : '') + '</div>' + btn('', { v: 'icon', icon: 'x', aria: 'Remove ' + o.name }) + '</div>';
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
      (cur[2] ? '<div class="ds-help">' + esc(cur[2]) + '</div>' : '') + '</div>';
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
      : '<div class="dur-read dur-msg">' + (r.empty ? esc(o.emptyNote || '') : esc(r.words)) + '</div>';
    return '<span class="dur-wrap">' + inp + under + '</span>';
  }

  /* Pagination (DESIGN.md › Components › Table › Pagination), desktop only; phones use "Show more".
     pager({ from, to, total, per (25 | 50 | 100), open (Rows per page list open), openAct, pickAct, prevAct, nextAct, prevDisabled, nextDisabled }) */
  // With no o.to, the page holds `per` rows. In the demo, window.HQ_PG ({ open, per }) is the current page's own choice (demo.js), so
  // every paginated table opens its Rows per page list and keeps the number chosen.
  var PER = ['25', '50', '100', 'All']; // All (Kingsley, 2026-12-08): the whole list on one page
  function pager(o) {
    o = o || {};
    var g = window.HQ_PG || {};
    var all = (o.per || g.per) === 'All', per = all ? Infinity : +(o.per || g.per || 50), fmt = function (n) { return Number(n).toLocaleString('en-US'); };
    if (o.to == null) o.to = Math.min((o.from || 1) - 1 + per, o.total || 0);
    var open = o.open != null ? o.open : !!g.open;
    var first = o.prevDisabled != null ? o.prevDisabled : (o.from || 1) <= 1, last = o.nextDisabled != null ? o.nextDisabled : (o.to || 0) >= (o.total || 0);
    return '<div class="pager pg">' +
      '<div class="pg-per"><span>Rows per page</span>' + selectBtn({ value: all ? 'All' : String(per), aria: 'Rows per page', act: o.openAct || 'pg:open', open: open, options: PER, cur: all ? 'All' : String(per), pick: o.pickAct || 'pg:per', up: true, cls: 'pg-sel' }) + '</div>' +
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

  return { esc: esc, attrs: attrs, name: name, initials: initials, av: av, lbl: lbl, counter: counter, mark: mark, btn: btn, box: box, row: row, emptyRow: emptyRow,
    progRow: progRow, meterRow: meterRow, tabs: tabs, input: input, field: field, check: check, radio: radio, switchRow: switchRow, flash: flash, banner: banner, toast: toast,
    fact: fact, empty: empty, skelRows: skelRows, segs: segs, steps: steps, bell: bell, chosen: chosen, fileRow: fileRow, qr: qr, md: md, colorOf: colorOf, reqLbl: reqLbl, calDot: calDot, swatches: swatches,
    selectBtn: selectBtn, selectItems: selectItems, pager: pager, descSelect: descSelect, duration: duration, readDuration: readDuration };
})();
