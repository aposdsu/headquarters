// /design/live: the design file's clickable demo, full screen.
//
// Built at request time from design-file/index.html, so it loads exactly the
// scripts and styles the design file does and can't drift from it. Two changes:
// the viewer (js/viewer.js, the canvas and its toolbar) is swapped for a small
// starter that opens the demo on its own, and a style block stretches the app
// over the whole window instead of a scaled device frame. The width picks the
// phone, tablet or desktop layout, and the device's light or dark setting picks
// the theme.

import { rewriteIndexLinks } from "./design-access.ts";

const VIEWER_SCRIPT = '<script src="/design/js/viewer.js"></script>';

const STYLE = `<style>
/* /design/live: the demo alone, filling the window. */
.vw-top, #canvas-view, #demo-left { display: none !important; }
.vw-stage { background: var(--canvas); }
#device { position: fixed !important; inset: 0; width: 100% !important; height: 100% !important; transform: none !important; border: 0; border-radius: 0; box-shadow: none; }
#device > .app-ui.app, #device > .app-ui.app.viewport { height: 100% !important; }
</style>`;

const STARTER = `<script>
(function () {
  var root = document.getElementById('vw');
  document.getElementById('canvas-view').hidden = true;
  document.getElementById('demo-view').hidden = false;
  // demo.js tells the viewer about size changes; there's no viewer here.
  window.VIEWER = { topBar: function () {}, setChromeTheme: function () {} };
  var dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function theme() {
    var t = dark && dark.matches ? 'dark' : 'light';
    root.classList.remove('t-light', 't-dark');
    root.classList.add('t-' + t);
    DEMO.setTheme(t);
  }
  // 0 phone, 1 tablet, 2 desktop, the order demo.js lists them in.
  function layout() { var w = window.innerWidth; return w < 768 ? 0 : w < 1024 ? 1 : 2; }
  var current = -1;
  function fit() { var l = layout(); if (l !== current) { current = l; DEMO.chromeAct('demo-size:' + l); } }
  theme();
  DEMO.show();
  fit();
  window.addEventListener('resize', fit);
  if (dark && dark.addEventListener) dark.addEventListener('change', theme);
})();
</script>`;

/** The full-screen demo page, made from design-file/index.html. */
export function liveDemoHtml(indexHtml: string): string {
  const html = rewriteIndexLinks(indexHtml);
  if (!html.includes(VIEWER_SCRIPT) || !html.includes("</head>")) {
    throw new Error(
      "design-file/index.html no longer loads js/viewer.js the way /design/live expects",
    );
  }
  return html
    .replace(/<title>[^<]*<\/title>/, "<title>App demo</title>")
    .replace("</head>", `${STYLE}\n</head>`)
    .replace(VIEWER_SCRIPT, STARTER);
}
