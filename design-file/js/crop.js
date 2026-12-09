/* Cropping a profile photo (DESIGN.md › Components › Profile photo). A circle the size of the stage less 24px each side;
   the photo always covers it. Drag (or the arrow keys) moves it, the slider, the zoom buttons, pinching, the wheel or
   + and - zoom it, and "Save photo" draws exactly what's in the circle into a 512px square. In the demo nothing leaves
   the browser: a chosen photo is read with an object URL and the saved one is kept in this page only. */
window.CROP = (function () {
  // A placeholder portrait, so the stage has something to crop before a photo is chosen.
  var SAMPLE = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9ec5e8"/><stop offset="1" stop-color="#3b6e9e"/></linearGradient></defs>' +
    '<rect width="1200" height="900" fill="url(#g)"/><rect y="640" width="1200" height="260" fill="#2d4f3a"/>' +
    '<circle cx="640" cy="360" r="120" fill="#e9c4a0"/><path d="M470 760c20-150 110-230 170-230s150 80 170 230z" fill="#c0392b"/>' +
    '<path d="M528 330c0-90 60-140 112-140s112 50 112 140c-30-40-70-60-112-60s-82 20-112 60z" fill="#3a2a20"/></svg>');
  var TYPES = /^image\/(jpeg|png|webp|heic|heif|gif)$/i, MAX = 20 * 1024 * 1024, ZMAX = 4;
  var st = null; // { stage, img, ring, range, w, h, d, cover, z, x, y }

  function src() { return window.HQ_CROP_SRC || SAMPLE; }

  // The stage, the slider and the hint (screens.js puts them in the "Crop your photo" dialog or sheet).
  function body() {
    var err = window.HQ_CROP_ERR;
    return '<input type="file" id="crop-file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden>' +
      (err ? '<div class="flash danger crop-err" role="alert" style="margin-bottom:12px"><div class="flash-b">' + err + '</div></div>' : '') +
      '<div class="stage crop-stage" tabindex="0" role="group" aria-label="Photo. Drag or use the arrow keys to move it; plus and minus zoom.">' +
      '<img class="crop-img" alt="" draggable="false" src="' + src().replace(/"/g, '&quot;') + '"><div class="crop-ring" aria-hidden="true"></div></div>' +
      '<div class="slider crop-slider">' +
      '<button type="button" class="btn icon md" aria-label="Zoom out" data-act="crop-zoom:-1"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3M8 11h6"/></svg></button>' +
      '<input type="range" class="crop-range" min="100" max="' + (ZMAX * 100) + '" step="1" value="100" aria-label="Zoom">' +
      '<button type="button" class="btn icon md" aria-label="Zoom in" data-act="crop-zoom:1"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/></svg></button></div>' +
      '<p class="t-small muted" style="margin-top:12px">Drag to move your photo and zoom until you fit the circle. Members see what’s inside it.</p>';
  }

  function clamp() {
    var s = st.cover * st.z, iw = st.w * s, ih = st.h * s, mx = Math.max(0, (iw - st.d) / 2), my = Math.max(0, (ih - st.d) / 2);
    st.x = Math.max(-mx, Math.min(mx, st.x)); st.y = Math.max(-my, Math.min(my, st.y));
  }
  function draw() {
    clamp();
    var s = st.cover * st.z, size = st.stage.clientWidth;
    st.img.style.width = (st.w * s) + 'px'; st.img.style.height = (st.h * s) + 'px';
    st.img.style.left = (size / 2 + st.x - st.w * s / 2) + 'px'; st.img.style.top = (size / 2 + st.y - st.h * s / 2) + 'px';
    if (st.range) { st.range.value = Math.round(st.z * 100); st.range.style.setProperty('--fill', ((st.z - 1) / (ZMAX - 1) * 100) + '%'); }
  }
  // Zoom to z, keeping the point (px, py) of the stage (its centre by default) where it is.
  function zoomTo(z, px, py) {
    z = Math.max(1, Math.min(ZMAX, z));
    var size = st.stage.clientWidth, cx = (px == null ? size / 2 : px) - size / 2, cy = (py == null ? size / 2 : py) - size / 2, k = z / st.z;
    st.x = cx - (cx - st.x) * k; st.y = cy - (cy - st.y) * k; st.z = z; draw();
  }
  function reset() {
    var size = st.stage.clientWidth;
    st.d = size - 48; st.w = st.img.naturalWidth || 1200; st.h = st.img.naturalHeight || 900;
    st.cover = st.d / Math.min(st.w, st.h); st.z = 1; st.x = 0; st.y = 0; draw();
  }

  function init(root) {
    var stage = root.querySelector('.crop-stage'); if (!stage) { st = null; return; }
    var img = stage.querySelector('.crop-img');
    st = { stage: stage, img: img, range: root.querySelector('.crop-range'), z: 1, x: 0, y: 0 };
    var me = st;
    if (img.complete && img.naturalWidth) reset(); else img.addEventListener('load', function () { if (st === me) reset(); });
    // Dragging and pinching (pointer events; two pointers pinch).
    var pts = {}, last = null, pinch = null;
    stage.addEventListener('pointerdown', function (e) { stage.setPointerCapture(e.pointerId); pts[e.pointerId] = { x: e.clientX, y: e.clientY }; last = { x: e.clientX, y: e.clientY }; pinch = null; stage.classList.add('dragging'); });
    stage.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts);
      if (ids.length >= 2) {
        var a = pts[ids[0]], b = pts[ids[1]], dist = Math.hypot(a.x - b.x, a.y - b.y), r = stage.getBoundingClientRect();
        if (pinch) zoomTo(st.z * dist / pinch, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        pinch = dist; return;
      }
      if (last) { st.x += e.clientX - last.x; st.y += e.clientY - last.y; draw(); }
      last = { x: e.clientX, y: e.clientY };
    });
    function up(e) { delete pts[e.pointerId]; last = null; pinch = null; if (!Object.keys(pts).length) stage.classList.remove('dragging'); }
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', function (e) { e.preventDefault(); var r = stage.getBoundingClientRect(); zoomTo(st.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    stage.addEventListener('keydown', function (e) {
      var k = e.key, m = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] }[k];
      if (m) { e.preventDefault(); st.x += m[0]; st.y += m[1]; draw(); }
      else if (k === '+' || k === '=') { e.preventDefault(); zoomTo(st.z + 0.25); }
      else if (k === '-' || k === '_') { e.preventDefault(); zoomTo(st.z - 0.25); }
    });
    if (st.range) st.range.addEventListener('input', function () { zoomTo(+st.range.value / 100); });
    // A photo chosen from the device: checked, then read in the browser only.
    var file = root.querySelector('#crop-file');
    if (file) file.addEventListener('change', function () {
      var f = file.files && file.files[0]; if (!f) return;
      if (!TYPES.test(f.type)) { window.HQ_CROP_ERR = 'Choose a photo: a JPG, PNG, HEIC or WebP file.'; }
      else if (f.size > MAX) { window.HQ_CROP_ERR = 'That photo is ' + Math.round(f.size / 1048576) + ' MB. Choose one up to 20 MB.'; }
      else { window.HQ_CROP_ERR = null; if (window.HQ_CROP_SRC && /^blob:/.test(window.HQ_CROP_SRC)) URL.revokeObjectURL(window.HQ_CROP_SRC); window.HQ_CROP_SRC = URL.createObjectURL(f); }
      if (window.DEMO && DEMO.refresh) DEMO.refresh();
    });
  }

  function step(dir) { if (st) zoomTo(st.z + dir * 0.25); }
  function pick(root) { var f = (root || document).querySelector('#crop-file'); if (f) f.click(); }

  // What's inside the circle, as a 512px square (the 128px copy is made the same way when HQ saves it).
  function save() {
    if (!st) return null;
    var s = st.cover * st.z, size = st.stage.clientWidth, c = document.createElement('canvas');
    c.width = c.height = 512;
    var left = size / 2 + st.x - st.w * s / 2, top = size / 2 + st.y - st.h * s / 2;
    var sx = (24 - left) / s, sy = (24 - top) / s, sd = st.d / s;
    var g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 512, 512);
    try { g.drawImage(st.img, sx, sy, sd, sd, 0, 0, 512, 512); return c.toDataURL('image/jpeg', 0.92); } catch (e) { return null; }
  }
  function clear() { window.HQ_CROP_ERR = null; }

  return { body: body, init: init, step: step, pick: pick, save: save, clear: clear, sample: SAMPLE };
})();
