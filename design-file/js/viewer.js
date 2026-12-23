/* The canvas: pages on the left, frames on a zoomable, pannable canvas, a light/dark/both switch, and a focus view. */
(function () {
  var CAT = window.CATALOG, U = window.U, I = window.I, esc = U.esc;
  var $ = function (s) { return document.querySelector(s); };
  var store = { get: function (k, d) { try { var v = localStorage.getItem('app-design-file:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: function (k, v) { try { localStorage.setItem('app-design-file:' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } } };
  var V = { page: 'start', theme: store.get('theme', 'light'), zoom: 1, x: 0, y: 0, items: [], focusIdx: -1, focusScale: 'auto' };
  var root = $('#vw'), canvas = $('#canvas'), world = $('#world'), left = $('#left'), focus = $('#focus');

  function chromeTheme() { return V.theme === 'dark' ? 'dark' : 'light'; }
  // The demo lives at #demo, and each of its screens at #demo/<screen> (js/demo.js), so Back and Forward step through them.
  function inDemo() { var h = location.hash || ''; return h === '#demo' || h.indexOf('#demo/') === 0; }
  function setChromeTheme(t) { root.classList.remove('t-light', 't-dark'); root.classList.add('t-' + t); }

  /* ---------- Top bar ---------- */
  function topBar(mode) {
    var page = CAT.PAGES.filter(function (p) { return p.id === V.page; })[0];
    var themeSeg = U.segs(mode === 'demo' ? [['Light', 'sun'], ['Dark', 'moon']] : [['Light', 'sun'], ['Dark', 'moon'], ['Both', 'layers']], mode === 'demo' ? (window.DEMO && DEMO.theme() === 'dark' ? 1 : 0) : ['light', 'dark', 'both'].indexOf(V.theme), { act: 'theme', aria: 'Theme', alwaysIcon: true });
    var mid = mode === 'demo' ? (window.DEMO ? DEMO.toolbar() : '') :
      U.btn('', { v: 'icon', icon: 'zoom-out', aria: 'Zoom out', act: 'zoom-out' }) + '<button type="button" class="btn invisible zoomv" data-act="zoom-100" title="Zoom to 100%">' + Math.round(V.zoom * 100) + '%</button>' + U.btn('', { v: 'icon', icon: 'zoom-in', aria: 'Zoom in', act: 'zoom-in' }) + U.btn('Fit width', { v: 'invisible', icon: 'maximize', act: 'fit-width' }) + U.btn('Fit all', { v: 'invisible', act: 'fit-all' });
    $('#top').innerHTML = U.btn('', { v: 'icon', icon: 'panel-left', aria: mode === 'demo' ? 'Screens' : 'Pages', act: 'toggle-left', cls: 'vw-navbtn' }) + '<div class="ttl">' + U.mark(28) + '<span class="appname">HQ design file</span><span class="crumb">/ ' + esc(mode === 'demo' ? 'Clickable demo' : page.title) + '</span></div>' +
      '<div class="mid">' + mid + '</div><div class="end">' + (mode === 'demo' && window.DEMO && DEMO.dataBar ? DEMO.dataBar() : '') + themeSeg + (mode === 'demo' ? U.btn('Back to design file', { icon: 'arrow-left', act: 'leave-demo' }) : U.btn('Open demo', { icon: 'play', act: 'open-demo' })) + '</div>';
  }

  /* ---------- Left panel ---------- */
  function leftPanel() {
    var h = '<div class="gh" style="padding-top:8px">Pages</div>';
    CAT.PAGES.forEach(function (p) {
      var cur = p.id === V.page;
      h += '<a href="#' + p.id + '" class="nav-item' + (cur ? ' cur' : '') + '"' + (cur ? ' aria-current="page"' : '') + '>' + I(p.icon, 16) + '<span>' + esc(p.title) + '</span></a>';
      if (cur && p.groups.length > 1) p.groups.forEach(function (g, gi) { h += '<a href="#" class="nav-item sub-item" data-act="goto-group:' + gi + '"><span>' + esc(g.title) + '</span></a>'; });
    });
    h += '<div class="gh">Prototype</div><a href="#demo" class="nav-item">' + I('play', 16) + '<span>Clickable demo</span></a>';
    left.innerHTML = h;
  }

  /* ---------- Canvas ---------- */
  function themesFor() { return V.theme === 'both' ? ['light', 'dark'] : [V.theme]; }
  function renderPage() {
    var page = CAT.PAGES.filter(function (p) { return p.id === V.page; })[0] || CAT.PAGES[0];
    V.page = page.id;
    V.items = [];
    var h = '';
    page.groups.forEach(function (g, gi) {
      var ph = g.rows.some(function (r) { return r.frames.some(function (f) { return f.placeholder; }); });
      h += '<section class="vw-group" data-g="' + gi + '"><div class="vw-gh"><div><div class="t">' + esc(g.title) + (ph ? '<span class="lbl"><span class="lt">Placeholder data</span></span>' : '') + '</div><div class="s">' + esc(g.ref) + '</div></div></div>';
      g.rows.forEach(function (r) {
        h += '<div class="vw-row"><div class="vw-frames">';
        r.frames.forEach(function (f) {
          var themes = f.kind === 'doc' && V.theme === 'both' ? ['light', 'dark'] : themesFor();
          themes.forEach(function (t) {
            var idx = V.items.length;
            V.items.push({ f: f, theme: t, row: r.name, group: g.title, ref: g.ref, g: gi });
            var tLabel = t === 'dark' ? 'Dark' : 'Light';
            h += '<div class="vw-frame" data-i="' + idx + '" style="--fw:' + f.w + 'px"><div class="vw-flabel"><b>' + esc(r.name) + '</b><span>' + esc(f.name) + ' · ' + tLabel + '</span>' + (f.placeholder ? '<span class="lbl"><span class="lt">Placeholder data</span></span>' : '') + (f.viewport ? '<span class="lbl"><span class="lt">Viewport height</span></span>' : '') + '</div>' +
              '<div class="vw-fbody" style="width:' + f.w + 'px' + (f.h ? ';height:' + f.h + 'px' : '') + '"' + (f.live ? ' data-live' : ' inert') + '>' + f.render(t) + '</div></div>';
          });
        });
        h += '</div></div>';
      });
      h += '</section>';
    });
    world.innerHTML = h;
    if (window.DEMO) world.querySelectorAll('.vw-fbody').forEach(DEMO.tag); // the demo's standard wiring, on every frame
    if (window.CAL) CAL.scroll7(world);
    if (window.REQ) REQ.tabsIntoView(world); // the current tab in view; tabs that don't fit go into "More", as in the demo
    leftPanel();
    topBar('canvas');
  }
  function apply() {
    world.style.transform = 'translate(' + V.x + 'px,' + V.y + 'px) scale(' + V.zoom + ')';
    world.style.setProperty('--inv', String(Math.min(3, 1 / V.zoom)));
    world.style.setProperty('--ginv', String(Math.min(5, 1 / V.zoom)));
    var zv = document.querySelector('.zoomv'); if (zv) zv.textContent = Math.round(V.zoom * 100) + '%';
  }
  function clampZoom(z) { return Math.max(0.03, Math.min(4, z)); }
  function zoomAt(z, cx, cy) {
    z = clampZoom(z);
    var r = canvas.getBoundingClientRect();
    var px = (cx == null ? r.width / 2 : cx - r.left), py = (cy == null ? r.height / 2 : cy - r.top);
    V.x = px - (px - V.x) * (z / V.zoom); V.y = py - (py - V.y) * (z / V.zoom); V.zoom = z; apply();
  }
  function fit(kind) {
    var r = canvas.getBoundingClientRect(), W = world.offsetWidth, H = world.offsetHeight;
    var z = kind === 'all' ? Math.min(r.width / W, r.height / H) : Math.min(r.width / W, 1);
    V.zoom = clampZoom(z); V.x = Math.max(0, (r.width - W * V.zoom) / 2); V.y = kind === 'all' ? Math.max(0, (r.height - H * V.zoom) / 2) : 0; apply();
  }
  function gotoEl(el) {
    var r = canvas.getBoundingClientRect();
    var ox = 0, oy = 0, n = el;
    while (n && n !== world) { ox += n.offsetLeft; oy += n.offsetTop; n = n.offsetParent; }
    var w = el.offsetWidth;
    var z = clampZoom(Math.min(1, (r.width - 96) / w));
    V.zoom = z; V.x = 48 - ox * z; V.y = 96 - oy * z; apply();
  }

  /* Pointer: drag to pan, click a frame to open it, wheel to pan, ctrl/cmd+wheel or pinch to zoom */
  var drag = null, pointers = {};
  canvas.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.target.closest && e.target.closest('[data-live] [data-act]')) return; // a live frame's controls (QA scenarios) click as usual
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(pointers);
    if (ids.length === 2) { var a = pointers[ids[0]], b = pointers[ids[1]]; drag = { pinch: Math.hypot(a.x - b.x, a.y - b.y), z: V.zoom }; return; }
    drag = { sx: e.clientX, sy: e.clientY, x: V.x, y: V.y, moved: false, target: e.target };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag) return;
    if (pointers[e.pointerId]) pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (drag.pinch) { var ids = Object.keys(pointers); if (ids.length < 2) return; var a = pointers[ids[0]], b = pointers[ids[1]]; zoomAt(drag.z * Math.hypot(a.x - b.x, a.y - b.y) / drag.pinch, (a.x + b.x) / 2, (a.y + b.y) / 2); return; }
    var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; canvas.classList.add('panning'); }
    if (drag.moved) { V.x = drag.x + dx; V.y = drag.y + dy; apply(); }
  });
  function endDrag(e) {
    delete pointers[e.pointerId];
    if (!drag) return;
    canvas.classList.remove('panning');
    if (!drag.moved && !drag.pinch) {
      var fr = drag.target.closest && drag.target.closest('.vw-frame');
      if (fr) openFocus(+fr.dataset.i);
    }
    drag = null;
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomAt(V.zoom * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
    else { V.x -= e.deltaX; V.y -= e.deltaY; apply(); }
  }, { passive: false });

  /* ---------- Focus view ---------- */
  function openFocus(i) {
    V.focusIdx = i;
    var it = V.items[i]; if (!it) return;
    document.querySelectorAll('.vw-frame.sel').forEach(function (n) { n.classList.remove('sel'); });
    var fr = world.querySelector('.vw-frame[data-i="' + i + '"]'); if (fr) fr.classList.add('sel');
    focus.hidden = false;
    focus.innerHTML = '<div class="fbar">' + U.btn('', { v: 'icon', icon: 'arrow-left', aria: 'Previous frame', act: 'f-prev' }) + U.btn('', { v: 'icon', icon: 'arrow-right', aria: 'Next frame', act: 'f-next' }) +
      '<div class="info"><div class="t-item">' + esc(it.group) + ': ' + esc(it.row) + '</div><div class="t-small muted">' + esc(it.f.name) + ' · ' + (it.theme === 'dark' ? 'Dark' : 'Light') + ' · ' + esc(it.ref) + (it.f.placeholder ? ' · Placeholder data' : '') + '</div></div>' +
      '<span class="t-small muted tnum">' + (i + 1) + ' of ' + V.items.length + '</span>' + U.segs([['Fit', null], ['100%', null]], V.focusScale === '100' ? 1 : 0, { act: 'f-scale', aria: 'Scale', style: 'width:140px' }) +
      U.btn('', { v: 'icon', icon: 'x', aria: 'Close (Esc)', act: 'f-close' }) + '</div><div class="fscroll"><div class="fwrap"><div class="fstage"><div class="vw-fbody" style="width:' + it.f.w + 'px' + (it.f.h ? ';height:' + it.f.h + 'px' : '') + '" inert>' + it.f.render(it.theme) + '</div></div></div></div>';
    if (window.DEMO) DEMO.tag(focus.querySelector('.vw-fbody'));
    layoutFocus();
    if (window.CAL) CAL.scroll7(focus);
    if (window.REQ) REQ.tabsIntoView(focus);
    focus.querySelector('[data-act="f-close"]').focus();
  }
  function layoutFocus() {
    var it = V.items[V.focusIdx]; if (!it) return;
    var sc = focus.querySelector('.fscroll'), stage = focus.querySelector('.fstage'), wrap = focus.querySelector('.fwrap');
    var avail = sc.clientWidth - 64, s = V.focusScale === '100' ? 1 : Math.min(1, avail / it.f.w);
    stage.style.transform = 'scale(' + s + ')';
    var h = stage.firstChild.offsetHeight;
    wrap.style.width = Math.ceil(it.f.w * s) + 'px'; wrap.style.height = Math.ceil(h * s) + 'px'; wrap.style.margin = '0 auto';
    stage.style.width = it.f.w + 'px';
  }
  function closeFocus() { focus.hidden = true; focus.innerHTML = ''; V.focusIdx = -1; canvas.focus(); }

  /* ---------- Actions ---------- */
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-act]');
    if (!a || !root.contains(a) || a.closest('.vw-device')) return;
    var act = a.getAttribute('data-act');
    e.preventDefault();
    if (act.indexOf('theme:') === 0) {
      var i = +act.split(':')[1];
      if (inDemo()) { DEMO.setTheme(i === 1 ? 'dark' : 'light'); setChromeTheme(DEMO.theme()); topBar('demo'); return; }
      V.theme = ['light', 'dark', 'both'][i]; store.set('theme', V.theme); setChromeTheme(chromeTheme());
      var keep = { x: V.x, y: V.y, z: V.zoom }; renderPage(); V.x = keep.x; V.y = keep.y; V.zoom = keep.z; apply(); return;
    }
    if (act === 'toggle-left') { root.classList.toggle('left-open'); return; }
    if (act === 'zoom-in') return zoomAt(V.zoom * 1.25);
    if (act === 'zoom-out') return zoomAt(V.zoom / 1.25);
    if (act === 'zoom-100') return zoomAt(1);
    if (act === 'fit-width') return fit('width');
    if (act === 'fit-all') return fit('all');
    if (act === 'open-demo') { location.hash = 'demo'; return; }
    if (act.indexOf('qa-open:') === 0 && window.QA) { var qh = QA.href(+act.split(':')[1]); if (qh) location.hash = qh.slice(1); return; } // QA scenarios: the demo at that screen, state and data set
    if (act === 'leave-demo') { location.hash = V.page; return; }
    if (act.indexOf('goto-group:') === 0) { root.classList.remove('left-open'); var gEl = world.querySelector('.vw-group[data-g="' + act.split(':')[1] + '"]'); if (gEl) gotoEl(gEl); return; }
    if (act === 'f-close') return closeFocus();
    if (act === 'f-prev') return openFocus(Math.max(0, V.focusIdx - 1));
    if (act === 'f-next') return openFocus(Math.min(V.items.length - 1, V.focusIdx + 1));
    if (act.indexOf('f-scale:') === 0) { V.focusScale = act.split(':')[1] === '1' ? '100' : 'auto'; openFocus(V.focusIdx); return; }
    if (window.DEMO && inDemo()) DEMO.chromeAct(act, a);
  });
  document.addEventListener('keydown', function (e) {
    if (inDemo()) return;
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    if (!focus.hidden) {
      if (e.key === 'Escape') closeFocus();
      else if (e.key === 'ArrowRight') openFocus(Math.min(V.items.length - 1, V.focusIdx + 1));
      else if (e.key === 'ArrowLeft') openFocus(Math.max(0, V.focusIdx - 1));
      return;
    }
    if (e.key === '+' || e.key === '=') zoomAt(V.zoom * 1.25);
    else if (e.key === '-' || e.key === '_') zoomAt(V.zoom / 1.25);
    else if (e.key === '0') zoomAt(1);
    else if (e.key === '1') fit('all');
    else if (e.key === '2') fit('width');
    else if (e.key === 'ArrowDown') { V.y -= 120; apply(); }
    else if (e.key === 'ArrowUp') { V.y += 120; apply(); }
    else if (e.key === 'ArrowLeft') { V.x += 120; apply(); }
    else if (e.key === 'ArrowRight') { V.x -= 120; apply(); }
  });
  window.addEventListener('resize', function () { if (!focus.hidden) layoutFocus(); });

  /* ---------- Routing: #<page id>, or #demo and #demo/<screen> ---------- */
  function route() {
    root.classList.remove('left-open');
    var h = (location.hash || '').slice(1);
    var isDemo = inDemo();
    $('#canvas-view').hidden = isDemo;
    $('#demo-view').hidden = !isDemo;
    if (isDemo) {
      setChromeTheme(DEMO.theme());
      DEMO.show();
      topBar('demo');
      return;
    }
    setChromeTheme(chromeTheme());
    if (window.TD && TD.active() !== 'typical') TD.apply('typical'); // the canvas always draws Typical; the demo has its own test data
    var page = CAT.PAGES.filter(function (p) { return p.id === h; })[0];
    V.page = page ? page.id : (V.page || 'start');
    if (!focus.hidden) closeFocus();
    renderPage();
    requestAnimationFrame(function () { fit('width'); });
  }
  window.VIEWER = { topBar: topBar, setChromeTheme: setChromeTheme, open: openFocus, items: function () { return V.items; } };
  window.addEventListener('hashchange', route);
  route();
})();
