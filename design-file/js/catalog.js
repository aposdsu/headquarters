/* The design file's pages and frames. Screen frames come from SCR, component frames from SPEC. */
window.CATALOG = (function () {
  var U = window.U, I = window.I, esc = U.esc, SCR = window.SCR, SPEC = window.SPEC;
  var WIDTHS = [['phone', 390, 'Phone 390'], ['tablet', 768, 'Tablet 768'], ['desktop', 1280, 'Desktop 1280']];

  /* ---------- Tokens (from DESIGN.md's frontmatter) ---------- */
  var COLORS = [
    ['canvas', '#FFFFFF', '#0D1117', 'The page and the inside of boxes'], ['canvas-subtle', '#F6F8FA', '#151B23', 'Box headers, app bar, default buttons, table headers, sign-in panel'],
    ['control-hover', '#EFF2F5', '#262C36', 'Hover and pressed; the selected sidebar item'], ['border-default', '#D1D9E0', '#3D444D', 'Around boxes, app bar, tab bar'],
    ['border-muted', '#DEE3E8', '#2F353D', 'Between rows inside a box'], ['border-field', '#818B98', '#656C76', 'Fields, checkboxes, radios (3:1)'],
    ['fg-default', '#1F2328', '#F0F6FC', 'Titles and body text'], ['fg-muted', '#59636E', '#9198A1', 'Metadata, hints, placeholders'],
    ['link', '#0969DA', '#4493F8', 'Links'], ['accent-emphasis', '#0969DA', '#1F6FEB', 'Bell badge, selected checkboxes, meters, step indicator'],
    ['focus-ring', '#0969DA', '#1F6FEB', 'Keyboard focus ring'], ['button-primary', '#1F883D', '#238636', 'The one green button'],
    ['button-primary-hover', '#1C8139', '#29903B', 'Green button hover'], ['button-danger', '#CF222E', '#DA3633', 'The final button of a confirmation'],
    ['button-default', '#F6F8FA', '#212830', 'Default buttons'], ['button-default-fg', '#25292E', '#F0F6FC', 'Default button text'],
    ['on-emphasis', '#FFFFFF', '#FFFFFF', 'Text on green, red and blue fills'], ['success-fg', '#1A7F37', '#3FB950', 'On pace, approved, saved'],
    ['attention-fg', '#9A6700', '#D29922', 'Waiting, due soon, clashes'], ['danger-fg', '#D1242F', '#F85149', 'Behind, overdue, errors'],
    ['done-fg', '#8250DF', '#AB7DF8', 'Met, done, closed'], ['attention-subtle-fg', '#7D4E00', '(attention-fg)', 'Attention text on attention-muted (light)'],
    ['accent-muted', '#DDF4FF', '#121D2F', 'Info flash, drop target'], ['success-muted', '#DAFBE1', '#12261E', 'Success flash, approved segment'],
    ['attention-muted', '#FFF8C5', '#272115', 'Attention flash, changed cell'], ['danger-muted', '#FFEBE9', '#25171C', 'Danger flash, rejected segment, file errors'],
    ['counter-bg', '#EFF1F3', '#1F232A', 'Counters'], ['avatar-bg', '#EBEEF1', '#212830', 'Initials avatars and squares'],
    ['progress-track', '#E1E5EA', '#262C36', 'Bar, meter and step tracks'], ['progress-fill', '#1F883D', '#2EA043', 'On-pace bars'],
    ['progress-fill-danger', '#D1242F', '#F85149', 'Behind bars, meters that run out early'], ['tab-indicator', '#E16F24', '#F78166', 'The 2px current-tab marker'],
    ['chapter', '#003087', '#003087', 'Logo mark, app icon, splash only (placeholder APO blue)'], ['on-chapter', '#FFFFFF', '#FFFFFF', 'Letters on the chapter color']
  ];
  var hex = {}; COLORS.forEach(function (c) { hex[c[0]] = [c[1], c[2] === '(attention-fg)' ? '#D29922' : c[2]]; });
  function lum(h) {
    var n = parseInt(h.slice(1, 7), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    var f = function (c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }
  function ratio(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // [label, fgToken (light,dark), bgToken, DESIGN.md light, DESIGN.md dark]
  var PAIRS = [
    ['Default text on canvas', 'fg-default', 'canvas', 15.80, 17.39], ['Default text on subtle canvas', 'fg-default', 'canvas-subtle', 14.84, 15.91], ['Default text on control hover', 'fg-default', 'control-hover', 14.06, 12.90],
    ['Muted text on canvas', 'fg-muted', 'canvas', 6.11, 6.50], ['Muted text on subtle canvas', 'fg-muted', 'canvas-subtle', 5.74, 5.94], ['Muted text on control hover', 'fg-muted', 'control-hover', 5.44, 4.82],
    ['Link on canvas', 'link', 'canvas', 5.19, 6.11], ['Link on subtle canvas', 'link', 'canvas-subtle', 4.88, 5.59], ['Link on accent muted', 'link', 'accent-muted', 4.56, 5.45],
    ['Success text on canvas', 'success-fg', 'canvas', 5.08, 7.45], ['Success text on subtle canvas', 'success-fg', 'canvas-subtle', 4.77, 6.82], ['Success text on success muted', 'success-fg', 'success-muted', 4.56, 6.25],
    ['Attention text on canvas', 'attention-fg', 'canvas', 4.87, 7.50], ['Attention text on subtle canvas', 'attention-fg', 'canvas-subtle', 4.57, 6.86], ['Attention text on attention muted', ['attention-subtle-fg', 'attention-fg'], 'attention-muted', 6.58, 6.33],
    ['Danger text on canvas', 'danger-fg', 'canvas', 5.24, 5.65], ['Danger text on subtle canvas', 'danger-fg', 'canvas-subtle', 4.93, 5.16], ['Danger text on danger muted', 'danger-fg', 'danger-muted', 4.57, 5.14],
    ['Done text on canvas', 'done-fg', 'canvas', 5.05, 6.33], ['Done text on subtle canvas', 'done-fg', 'canvas-subtle', 4.74, 5.79],
    ['Default text on accent muted', 'fg-default', 'accent-muted', 13.89, 15.53], ['Default text on success muted', 'fg-default', 'success-muted', 14.19, 14.60], ['Default text on attention muted', 'fg-default', 'attention-muted', 14.66, 14.68], ['Default text on danger muted', 'fg-default', 'danger-muted', 13.78, 15.84],
    ['Muted text on accent muted', 'fg-muted', 'accent-muted', 5.37, 5.80], ['White on primary button', 'on-emphasis', 'button-primary', 4.52, 4.63], ['White on danger button', 'on-emphasis', 'button-danger', 5.36, 4.61],
    ['White on accent emphasis (bell badge)', 'on-emphasis', 'accent-emphasis', 5.19, 4.63], ['Default button text on default button', 'button-default-fg', 'button-default', 13.74, 13.67], ['Default text on counter', 'fg-default', 'counter-bg', 13.95, 14.48],
    ['Muted text (initials) on avatar', 'fg-muted', 'avatar-bg', 5.25, 5.11], ['White on chapter color', 'on-chapter', 'chapter', 11.85, 11.85], ['Field border on canvas (UI)', 'border-field', 'canvas', 3.45, 3.57],
    ['Tab indicator on canvas (UI)', 'tab-indicator', 'canvas', 3.23, 7.47], ['Tab indicator on subtle canvas (UI)', 'tab-indicator', 'canvas-subtle', 3.03, null], ['Progress fill on track (UI)', 'progress-fill', 'progress-track', 3.57, 4.16],
    ['Progress fill danger on track (UI)', 'progress-fill-danger', 'progress-track', 4.14, 4.19], ['Focus ring on canvas (UI)', 'focus-ring', 'canvas', 5.19, 4.08],
    ['Meter, upload and step fill on track (UI) · PR #159', 'accent-emphasis', 'progress-track', 4.10, 3.03], ['Selected segment border on control hover (UI) · PR #159', ['border-field', 'fg-muted'], 'control-hover', 3.07, 4.82],
    ['Approved segment border on control hover (UI) · PR #159', 'success-fg', 'control-hover', 4.52, 5.53], ['Rejected segment border on control hover (UI) · PR #159', 'danger-fg', 'control-hover', 4.67, 4.19]
  ];
  function contrastTable() {
    var cell = function (fg, bg, doc) {
      if (doc == null) return '<td class="r muted">n/a</td><td></td>';
      var r = ratio(fg, bg), ok = Math.abs(r - doc) < 0.015;
      return '<td class="r"><span class="cswatch" style="background:' + bg + ';color:' + fg + '">Aa</span> ' + doc.toFixed(2) + '</td><td class="r ' + (ok ? 'muted' : 'danger-text') + '">' + r.toFixed(2) + (ok ? '' : ' (differs)') + '</td>';
    };
    var tokFg = function (t, i) { return hex[Array.isArray(t) ? t[i] : t][i]; };
    return '<div class="box"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Pair</th><th class="r">Light, DESIGN.md</th><th class="r">Light, measured here</th><th class="r">Dark, DESIGN.md</th><th class="r">Dark, measured here</th></tr></thead><tbody>' + PAIRS.map(function (p) {
      return '<tr><td>' + esc(p[0]) + '</td>' + cell(tokFg(p[1], 0), hex[p[2]][0], p[3]) + cell(tokFg(p[1], 1), hex[p[2]][1], p[4]) + '</tr>';
    }).join('') + '</tbody></table></div></div>';
  }
  function colorsDoc(theme) {
    var sw = function (h) { return '<span class="swatch-lg" style="background:' + h + '"></span><code>' + h + '</code>'; };
    var rows = COLORS.map(function (c) { return '<tr><td><code class="strong">' + c[0] + '</code><div class="t-small muted">' + esc(c[3]) + '</div></td><td>' + sw(c[1]) + '</td><td>' + (c[2] === '(attention-fg)' ? '<span class="muted">uses attention-fg in dark</span>' : sw(c[2])) + '</td></tr>'; }).join('');
    var alpha = [['Overlay shadow', '0 8px 24px rgba(140,149,159,0.2)', '0 8px 24px rgba(1,4,9,0.6)'], ['Backdrop', 'rgba(31,35,40,0.5)', 'rgba(1,4,9,0.8)'], ['Logo and avatar inner outline', 'rgba(31,35,40,0.15)', 'rgba(255,255,255,0.15)'], ['Primary button border', 'rgba(31,35,40,0.15)', 'rgba(240,246,252,0.1)'], ['Scrolling table fade', 'rgba(31,35,40,0.08)', 'rgba(1,4,9,0.5)'], ['Info flash border', '#54AEFF66', '#388BFD66'], ['Attention flash border', '#D4A72C66', '#BB800966'], ['Danger flash border', '#FF818266', '#F8514966'], ['Success flash border', '#4AC26B66', '#2EA04366'], ['Crop dim (both modes)', 'rgba(1,4,9,0.6)', 'rgba(1,4,9,0.6)'], ['Crop circle (both modes)', 'rgba(255,255,255,0.6)', 'rgba(255,255,255,0.6)'], ['Slider knob shadow', '0 1px 3px rgba(31,35,40,0.2)', 'same'], ['QR code (both modes)', '#1F2328 on #FFFFFF', 'same'], ['Crop stage (both modes)', 'canvas-dark #0D1117', 'same']];
    return '<div class="doc"><h1 class="doc-h1">Colors</h1><p class="doc-lead">Every color token in DESIGN.md’s frontmatter, light and dark. Nothing here is added.</p>' +
      '<div class="box"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Token and role</th><th>Light</th><th>Dark</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
      '<h2 class="doc-h2">Requirement and calendar colors (PR #163)</h2><p class="doc-lead">Eight colors, each with a strong value (dots, borders, swatches), a muted value (fills) and a text value (a filled requirement label’s words).</p><div class="box"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Color</th><th>Strong</th><th>Muted</th><th>Text</th></tr></thead><tbody>' + window.DATA.colorOrder.map(function (k) { var s = getComputedStyle(document.documentElement); var v = function (n) { var el = document.createElement('div'); el.className = 'hq t-' + theme; el.style.display = 'none'; document.body.appendChild(el); var x = getComputedStyle(el).getPropertyValue('--cal-' + k + n).trim(); el.remove(); return x; }; return '<tr><td><span class="lbl req c-' + k + '"><span class="lt">' + k[0].toUpperCase() + k.slice(1) + '</span></span></td><td>' + sw(v('')) + '</td><td>' + sw(v('-muted')) + '</td><td>' + sw(v('-text')) + '</td></tr>'; }).join('') + '</tbody></table></div></div>' +
      '<h2 class="doc-h2">Other values named in DESIGN.md</h2><div class="box"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Use</th><th>Light</th><th>Dark</th></tr></thead><tbody>' + alpha.map(function (a) { return '<tr><td>' + a[0] + '</td><td><code>' + a[1] + '</code></td><td><code>' + a[2] + '</code></td></tr>'; }).join('') + '</tbody></table></div></div>' +
      '<h2 class="doc-h2">Contrast</h2><p class="doc-lead">DESIGN.md’s measured values beside the same WCAG formula run here, live, on the token values. Body text needs 4.5:1; large text and UI parts 3:1. Box and row borders are below 3:1 on purpose (DESIGN.md explains why).</p>' + contrastTable() + '</div>';
  }
  var TYPE = [['Page title', 'page-title', '20/28, 600', '24/32, 600', 'Roster', 't-page'], ['Section title', 'section-title', '16/24, 600', '16/24, 600', 'My progress', 't-section'], ['Item title', 'item-title', '15/22, 600', '14/20, 600', 'Beach cleanup at Mission Bay', 't-item'], ['Body', 'body', '15/22, 400', '14/20, 400', 'We’ll pick up litter along the shore. Gloves and bags are provided.', 't-body'], ['Small', 'small', '14/20, 400', '12/18, 400', 'Thu, Mar 18 · 2:00–5:00 PM · 14 of 20 spots', 't-small'], ['Label', 'label', '13/20, 500', '12/18, 500', 'Waiting list', 't-label'], ['Input', 'input', '16/24, 400', '14/20, 400', 'alex.kim@example.edu', 't-input'], ['Mono', 'mono', '13/20', '12/18', '4f7k-29qd  m3x8-p2vt', 't-mono']];
  function typeDoc() {
    var col = function (sz) {
      return '<div class="hq sz-' + sz + '" style="background:transparent">' + TYPE.map(function (t) { return '<div class="type-row"><div class="t-small muted">' + t[0] + ' · ' + (sz === 'desktop' ? t[3] : t[2]) + '</div><div class="' + t[5] + '">' + esc(t[4]) + '</div></div>'; }).join('') + '</div>';
    };
    return '<div class="doc"><h1 class="doc-h1">Typography</h1><p class="doc-lead">The device’s system font. No web fonts. Phone sizes apply below 1024px (so tablets use them too), desktop sizes from 1024px. Figures that line up use tabular numbers, and everything is sentence case.</p>' +
      '<div class="two"><div><h2 class="doc-h2">Phone and tablet</h2>' + col('phone') + '</div><div><h2 class="doc-h2">Desktop</h2>' + col('desktop') + '</div></div>' +
      '<h2 class="doc-h2">Reading pages (/about, /privacy, help)</h2><div class="reading" style="padding:0;margin:0"><h1>Reading h1, 32/40, 600</h1><h2>Reading h2, 24/30, 600</h2><h3>Reading h3, 20/25, 600</h3><p>Reading body, 16/24, 400, stopping at 70 characters a line. <a href="#">Links in running text are underlined.</a></p></div>' +
      '<h2 class="doc-h2">Font stacks</h2><p><code>-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif</code></p><p style="margin-top:8px"><code>ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace</code></p></div>';
  }
  function spaceDoc() {
    var sp = [['xs', 4], ['sm', 8], ['md', 12], ['lg', 16], ['xl', 24], ['2xl', 32], ['3xl', 48]];
    var rad = [['sm', '3px', 'Checkboxes'], ['md', '6px', 'Boxes, buttons, inputs, flashes, nav items, logo mark'], ['lg', '12px', 'Dialogs, sheets (top corners on phone), menus'], ['full', '9999px', 'Labels, counters, avatars, badge, switches, radios']];
    return '<div class="doc"><h1 class="doc-h1">Spacing, shape and depth</h1>' +
      '<h2 class="doc-h2">Spacing scale</h2>' + sp.map(function (s) { return '<div class="sp-row"><code>' + s[0] + '</code><span class="sp-bar" style="width:' + s[1] + 'px"></span><span class="muted">' + s[1] + 'px</span></div>'; }).join('') +
      '<div class="box" style="margin-top:16px"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Where</th><th>Phone</th><th>Tablet</th><th>Desktop</th></tr></thead><tbody>' +
      [['Page padding', '16px', '24px', '32px'], ['Between boxes', '16px', '16px', '24px'], ['Rows inside a box', '12px 16px', '12px 16px', '12px 16px'], ['Above / below a section title', '24px / 8px', '24px / 8px', '24px / 8px'], ['Between fields', '16px', '16px', '16px'], ['Above a form section', '32px', '32px', '32px'], ['Content width', 'full', '720px', '1012px (tables 1280, forms 640, reading 720)'], ['Navigation', 'tab bar 64px', 'rail 72px', 'sidebar 248px, top bar 56px']].map(function (r) { return '<tr><td class="strong">' + r[0] + '</td><td>' + r[1] + '</td><td>' + r[2] + '</td><td>' + r[3] + '</td></tr>'; }).join('') + '</tbody></table></div></div>' +
      '<h2 class="doc-h2">Radius</h2><div class="rad-row">' + rad.map(function (r) { return '<div class="rad-cell"><span class="rad" style="border-radius:' + r[1] + '"></span><code>' + r[0] + ' · ' + r[1] + '</code><div class="t-small muted">' + r[2] + '</div></div>'; }).join('') + '</div>' +
      '<p class="t-small muted" style="margin-top:8px">Borders are always 1px. The only 2px lines are the current-tab marker and the focus ring.</p>' +
      '<h2 class="doc-h2">Elevation</h2><p class="doc-lead">Flat by default. Only things that float get a shadow.</p><div class="rad-row">' +
      '<div class="rad-cell"><div class="box" style="padding:16px">Box: no shadow</div></div><div class="rad-cell"><div class="menu" style="padding:16px">Overlay: menus, popovers, dialogs, sheets, toasts</div></div>' +
      '<div class="rad-cell"><div class="box" style="position:relative;padding:16px;overflow:hidden">Scrolling table edge<span class="fade-edge"></span></div></div><div class="rad-cell"><div style="height:56px;border-radius:6px;background:var(--backdrop)"></div><div class="t-small muted" style="margin-top:4px">Backdrop</div></div></div>' +
      '<h2 class="doc-h2">Motion</h2><div class="box"><div class="tbl-wrap"><table class="tbl"><tbody><tr><td class="strong">Hover and selection</td><td>80ms</td></tr><tr><td class="strong">Sheets, dialogs, menus open</td><td>200ms, cubic-bezier(0.16, 1, 0.3, 1)</td></tr><tr><td class="strong">Closing</td><td>150ms</td></tr><tr><td class="strong">Skeleton pulse</td><td>1.5s, kept under reduce motion</td></tr><tr><td class="strong">Reduce motion</td><td>Everything changes instantly</td></tr></tbody></table></div></div></div>';
  }
  var ICON_SET = [
    ['Named in DESIGN.md', ['house', 'map-pin', 'calendar-days', 'users', 'menu', 'bell', 'chevron-left', 'chevron-right', 'sliders-horizontal', 'calendar', 'share', 'circle-alert', 'info', 'check', 'x', 'search', 'arrow-up-down', 'arrow-up', 'arrow-down', 'gauge', 'shield', 'settings', 'archive', 'link-2', 'clock', 'pencil', 'copy', 'briefcase', 'mail', 'upload', 'file-text', 'file-spreadsheet', 'trash-2', 'calendar-x', 'calendar-check', 'calendar-plus', 'external-link', 'palette', 'list', 'layout-grid', 'bookmark', 'download', 'lock', 'plus', 'zoom-in', 'zoom-out']],
    ['Chosen for this mock (not named in DESIGN.md, see Gaps)', ['list-checks', 'wallet', 'folder', 'megaphone', 'inbox', 'clipboard-list', 'banknote', 'chart-column', 'user-plus', 'network', 'key-round', 'toggle-right', 'scroll-text', 'circle-help', 'bug', 'log-out', 'user', 'car', 'image', 'phone', 'ellipsis', 'loader-circle', 'sticky-note', 'wifi-off', 'chevron-down']]
  ];
  function iconsDoc() {
    return '<div class="doc"><h1 class="doc-h1">Icons</h1><p class="doc-lead">Lucide, stroke width 1.75: 16px inline, 20px in the app bar, 24px in the tab bar. Lucide has since renamed three of DESIGN.md’s names: circle-alert is now circle-exclamation-point, link-2 is link-horizontal, and trash-2 is trash.</p>' +
      ICON_SET.map(function (g) { return '<h2 class="doc-h2">' + g[0] + '</h2><div class="icon-grid">' + g[1].map(function (n) { return '<div class="icon-cell">' + I(n, 24) + I(n, 20) + I(n, 16) + '<code>' + n + '</code></div>'; }).join('') + '</div>'; }).join('') + '</div>';
  }

  /* ---------- Start, gaps, not designed ---------- */
  function startDoc() {
    return '<div class="doc"><h1 class="doc-h1">HQ design file</h1><p class="doc-lead">Everything in DESIGN.md, drawn: the tokens, every component with its states, and every designed screen at phone (390), tablet (768) and desktop (1280) widths, in light and dark. Use the switch at the top for light, dark or both side by side.</p>' +
      '<div class="box"><div class="fact-l"><span class="k">Built from</span><span><code>DESIGN.md</code> and <code>PRODUCT.md</code> on main (22744a0), plus PR #159’s branch <code>design/missing-components</code> (20eb255), which isn’t merged yet.</span></div>' +
      '<div class="fact-l"><span class="k">Placeholder data</span><span>Every name, number, date, place, price and image is a placeholder. There’s no real member data, logo file or photography yet. Frames carry a “Placeholder data” tag.</span></div>' +
      '<div class="fact-l"><span class="k">Nothing invented</span><span>Colors, sizes and spacing come only from DESIGN.md. Where DESIGN.md doesn’t say, the mock makes the smallest choice it can and lists it on the Gaps page.</span></div>' +
      '<div class="fact-l"><span class="k">Not designed yet</span><span>Screens DESIGN.md lists as not designed appear as empty, labelled frames.</span></div>' +
      '<div class="fact-l"><span class="k">Moving around</span><span>Drag to pan. Scroll to pan, Ctrl or ⌘ + scroll (or pinch) to zoom. Keys: + and − zoom, 0 is 100%, 1 fits the page. Click a frame to open it larger.</span></div>' +
      '<div class="fact-l"><span class="k">Clickable demo</span><span>“Open demo” at the top runs HQ with placeholder data: Home, Events, an event page (sign up, waiting list, held spot), Calendar, Roster, a profile, Tasks, the More sheet and the officer screens.</span></div></div></div>';
  }
  var GAPS = [
    ['Layout', 'Tablet: settled in PR #159. The sticky action bar sits at the bottom of the content column with natural-width buttons, and overlays are centred dialogs, not bottom sheets. (Until #159 merges, DESIGN.md on main still says the bar is phone only.)'],
    ['Layout', 'Tablet: the width of the More sheet that opens from the left. The mock uses 320px.'],
    ['Layout', 'Which bottom tab is current on pages reached from More (Tasks, Announcements, officer pages). The mock marks More.'],
    ['Layout', 'The Members and invitations page, and where Roster check and Import start from (DESIGN.md says only that Import starts from the Invitations page). The demo links to them from a note.'],
    ['Layout', 'The What I owe block’s rows and the What I owe page.'],
    ['Layout', 'The Tasks page and the task row. DESIGN.md says “Rows are task items” but doesn’t draw one. The mock uses a box row: title, a metadata line and a status label.'],
    ['Layout', 'Desktop Events list and desktop Notifications page aren’t drawn separately. The mock uses the list page pattern.'],
    ['Layout', 'Chapter settings: the names of the setting groups. The mock’s group names are placeholders.'],
    ['Screens', 'Onboarding’s green button on steps 1 and 2 (only the last, “Go to HQ”, is named). The mock uses “Add contact details” and “Add chapter details”.'],
    ['Screens', 'The invitation page’s password rules hint.'],
    ['Screens', 'Step 1 of a steps flow has no “Back”. The mock offers an invisible “Cancel”.'],
    ['Screens', 'System admin: the Admins and Settings pages.'],
    ['Components', 'A confirmation that isn’t destructive (closing an event): its button color. The mock uses green.'],
    ['Components', 'Icons for every nav item except the five main ones (Tasks, Shared files, Announcements, What I owe, the Officer and Admin items, Links, Help, Report a bug, Sign out), and for phone and the photo placeholder (Add a note is sticky-note and Carpools is car, settled in PR “Design: events”). The Icons page lists the ones the mock chose.'],
    ['Components', 'Sheet header: DESIGN.md specifies the dialog’s header, not the sheet’s. The mock reuses the dialog’s (16px padding, section title, an x).'],
    ['Components', 'Group headings in the More sheet. The mock reuses the sidebar’s (small, 600, muted).'],
    ['Components', 'Default button side padding: the frontmatter’s button-default says 12px at 40px tall; the Buttons table says Large is 16px. The mock follows the table.'],
    ['Components', 'The danger button has no hover color. The mock keeps it unchanged.'],
    ['Components', 'Info flash icon: “the variant’s -fg”, but there’s no info or accent foreground token. The mock uses link.'],
    ['Measurements', 'Not given, so the mock uses a value from the 4px scale: icon-to-label gap in buttons (8px), space between labels in a label line (8px) and above it (8px), the check icon in a label (12px), avatar initials sizes, checkbox check (12px), radio dot, switch knob (16px with a field-border edge), bell spacing with a badge, sidebar padding (16px) and top height (56px), rail inset (4px), tab hover height (32px), logo-to-name gap (8px), sheet handle position (8px from the top), facts icon gap (12px), hint and error spacing, sign-in panel border, textarea padding (8px), picker row spacing, tile footer padding, the desktop right column’s spacing (16px), and the spinner speed.'],
    ['Measurements', 'Spacing DESIGN.md doesn’t give, where the mock uses the 4px scale: the unread notification row’s 24px inset for its dot; the pager’s 16px; the back link’s 4px icon gap; the page header (16px below it, 4px above its sub line, 16px under the term line, 16px around the search row); 8px between an empty state’s parts; the sign-in page’s 4px under the heading and 16px around the panel and the or divider; 32px reading-page padding on tablets (only phone 16px and desktop 32px are given); 4px between an icon and its text in labels, segments and chips;  the filter chips’ margins (4px tighter above, 16px below); and the event page’s vertical rhythm (4px under the title, 12px above the credit row, 16px between blocks, 24px above the sign-up list and 16px above Show more).'],
    ['Motion', 'Skeleton pulse “1.5s; still under reduce motion” can mean it keeps pulsing or that it holds still. The mock keeps it pulsing.'],
    ['Measurements', 'Toast position on tablets (no tab bar). The mock puts it 8px above the bottom or the action bar.'],
    ['Content', 'The QR code is a drawn, non-scannable pattern. The real one comes from the approved qrcode package.'],
    ['Content', 'Chart colors (--chart-1 to --chart-5) aren’t set yet; they come with the chart package.']
  ];
  function gapsDoc() {
    var groups = {}; GAPS.forEach(function (g) { (groups[g[0]] = groups[g[0]] || []).push(g[1]); });
    return '<div class="doc"><h1 class="doc-h1">Gaps</h1><p class="doc-lead">What DESIGN.md (with PR #159) doesn’t say, which this mock needed. Each is a choice the mock made, not a decision, and needs a line in DESIGN.md before engineers build it.</p>' +
      Object.keys(groups).map(function (k) { return '<h2 class="doc-h2">' + k + '</h2><div class="box">' + groups[k].map(function (t, i) { return '<div class="row"><span class="counter" style="flex:none">' + (i + 1) + '</span><div class="row-main">' + esc(t) + '</div></div>'; }).join('') + '</div>'; }).join('') + '</div>';
  }
  var NOT_DESIGNED = [['Free-time heat map', '#114, #118 (designed in PR #161)'], ['Family tree', '#74 (designed in PR #161)'], ['Setup checklist', '#81 (designed in PR #161)'], ['App icon artwork beyond the placeholder', '#52 (designed in PR #161)']];

  /* ---------- Frame helpers ---------- */
  function hqRoot(theme, size, inner, pad) { return '<div class="hq t-' + theme + ' sz-' + size + ' spec-root" style="padding:' + (pad == null ? 24 : pad) + 'px">' + inner + '</div>'; }
  function docFrame(name, fn, w) { return { name: name, w: w || 1280, kind: 'doc', render: function (theme) { return hqRoot(theme, 'desktop', fn(theme), 48); } }; }
  function screenFrames(id, st, o) {
    o = o || {};
    return WIDTHS.map(function (w) {
      return { name: w[2], size: w[0], w: w[1], viewport: !!o.viewport, placeholder: true, render: function (theme) { var c = { size: w[0], theme: theme, viewport: !!o.viewport, role: 'officer' }; for (var k in o.ctx || {}) c[k] = o.ctx[k]; return SCR.render(c, id, st); } };
    });
  }
  function specFrames(key) {
    return WIDTHS.map(function (w) { return { name: w[2], size: w[0], w: w[1], placeholder: true, render: function (theme) { return hqRoot(theme, w[0], SPEC.C[key]({ size: w[0], theme: theme }), w[0] === 'phone' ? 16 : 24); } }; });
  }
  function ndFrames(title, tickets) {
    return WIDTHS.map(function (w) { return { name: w[2], size: w[0], w: w[1], h: { phone: 844, tablet: 1024, desktop: 800 }[w[0]], nd: true, render: function (theme) { return '<div class="nd-frame hq t-' + theme + '"><div><div class="nd-t">' + esc(title) + '</div><div class="nd-s"><span class="lbl"><span class="lt">Not designed yet</span></span><span>' + esc(tickets) + ' · ' + w[2] + '</span></div></div></div>'; } }; });
  }
  // A group is one component or screen: rows of states, each a set of frames.
  function g(title, ref, rows, note) { return { title: title, ref: ref, note: note, rows: rows }; }
  function r(name, frames) { return { name: name, frames: frames }; }
  function sr(name, id, st, o) { return r(name, screenFrames(id, st, o)); }
  function cr(name, key) { return r(name, specFrames(key)); }

  var PAGES = [
    { id: 'start', title: 'Start here', icon: 'info', groups: [g('Read me', 'Sources and how to use this file', [r('Start here', [docFrame('Start here', startDoc, 960)])])] },
    { id: 'colors', title: 'Colors', icon: 'frame', groups: [g('Colors', 'DESIGN.md › Colors', [r('All color tokens and contrast', [docFrame('Colors', colorsDoc)])])] },
    { id: 'type', title: 'Typography', icon: 'frame', groups: [g('Typography', 'DESIGN.md › Typography', [r('Type scale', [docFrame('Typography', typeDoc)])])] },
    { id: 'space', title: 'Spacing, shape, depth', icon: 'frame', groups: [g('Spacing, shape and depth', 'DESIGN.md › Layout, Shapes, Elevation & Depth, Components (motion)', [r('Scale', [docFrame('Spacing, shape and depth', spaceDoc)])])] },
    { id: 'icons', title: 'Icons', icon: 'frame', groups: [g('Icons', 'DESIGN.md › Components (lucide)', [r('Icon set', [docFrame('Icons', iconsDoc)])])] },
    { id: 'c-actions', title: 'Actions and status', icon: 'layers', groups: [
      g('Buttons', 'Components › Buttons', [cr('Variants, states, sizes', 'buttons')]),
      g('Status label and counter', 'Components › Status label, Counter', [cr('Variants and words', 'labels')]),
      g('Underline tabs', 'Components › Underline tabs', [cr('States', 'tabs')]),
      g('Segmented control', 'Components › Segmented control (PR #159)', [cr('States', 'segmented')]),
      g('Avatar', 'Components › Avatar', [cr('Sizes and kinds', 'avatar')]),
      g('Logo mark', 'Components › Logo mark, Logo and color fields', [cr('Sizes, app icon, upload', 'mark')]),
      g('Navigation parts', 'Layout › The shell', [cr('App bar, tab bar, rail, sidebar items', 'navparts')])] },
    { id: 'c-boxes', title: 'Boxes, lists, tables', icon: 'layers', groups: [
      g('Box', 'Components › Box', [cr('States', 'box')]),
      g('Progress row', 'Components › Progress row', [cr('Statuses', 'progress')]),
      g('Meter', 'Components › Meter (PR #159)', [cr('Statuses', 'meter')]),
      g('Facts list', 'Components › Facts list', [cr('Kinds', 'facts')]),
      g('Table', 'Components › Table', [cr('States', 'table')]),
      g('Editable cells', 'Components › Table › Editable cells (PR #159)', [cr('States', 'editable')]),
      g('Large-icon view', 'Components › Large-icon view (PR #159)', [cr('Grid and sort', 'tiles')]),
      g('Chosen list and several emails', 'Components › Chosen list, Several email addresses (PR #159)', [cr('States', 'chosen')]),
      g('Empty state', 'Components › Empty state', [cr('Kinds and copy', 'empty')]),
      g('Loading', 'Components › Loading', [cr('Kinds', 'loading')])] },
    { id: 'c-fields', title: 'Fields and forms', icon: 'layers', groups: [
      g('Fields', 'Components › Fields', [cr('States', 'fields')]),
      g('Forms', 'Components › Forms', [cr('Errors and saving', 'forms')]),
      g('Picker', 'Components › Picker (PR #159)', [cr('States', 'picker')]),
      g('File upload field', 'Components › File upload field (PR #159)', [cr('States', 'upload')]),
      g('Profile photo, logo and color', 'Components › Profile photo, Logo and color fields (PR #159)', [cr('States', 'photo')]),
      g('Step indicator', 'Components › Step indicator (PR #159)', [cr('States', 'steps')]),
      g('Codes', 'Components › Codes (PR #159)', [cr('Kinds', 'codes')]),
      g('Filter panel, chips, saved filters', 'Components › Filter panel (PR #159)', [cr('Parts', 'filters')])] },
    { id: 'c-feedback', title: 'Feedback and overlays', icon: 'layers', groups: [
      g('Flash', 'Components › Flash', [cr('Variants', 'flash')]),
      g('Toast and tooltip', 'Components › Toast, Tooltip', [cr('Kinds', 'toast')]),
      g('Dialog, sheet, menu', 'Components › Dialog and sheet, Menu and popover', [cr('Kinds', 'overlays')]),
      g('Bell and notifications', 'Components › Bell and notifications', [cr('States', 'bell')]),
      g('Sticky action bar', 'Components › Sticky action bar', [cr('Event page states', 'actionbar')]),
      g('Images in announcements', 'Components › Images in announcements (PR #159)', [cr('Kinds', 'images')]),
      g('Error states', 'Components › Error states', [cr('Kinds', 'errors')])] },
    { id: 'shell', title: 'Shell and navigation', icon: 'panel-left', groups: [
      g('The shell', 'Layout › The shell', [sr('Member home in the shell (phone: app bar and tab bar; tablet: rail; desktop: sidebar and top bar)', 'home', {})]),
      g('More', 'Layout › The shell › More', [sr('More sheet (desktop shows everything in the sidebar)', 'overlay', { kind: 'more' }, { viewport: true })]),
      g('Bell menu and account menu', 'Components › Bell and notifications; Layout › app bar', [sr('Bell menu', 'overlay', { kind: 'bell' }, { viewport: true }), sr('Account menu: your name and email, Your profile, Settings, Sign out (PR #166)', 'overlay', { kind: 'account' }, { viewport: true })]),
      g('System admin login', 'Layout › The system admin login (PR #159)', [sr('Its own short navigation: System, Admins, Settings', 'system', {})]),
      g('Admin-wide warning and offline', 'Components › Flash, Error states', [sr('Google disconnected, full width under the bar', 'errors', { kind: 'google' }), sr('Offline flash', 'offline', {})])] },
    { id: 's-home', title: 'Home and events', icon: 'smartphone', groups: [
      g('Member home', 'Layout › Screens designed so far › Member home; Page patterns › Home', [sr('Default', 'home', {}), sr('Loading', 'home', { loading: true }), sr('One box failed', 'home', { taskFail: true }), sr('Nothing yet (empty states)', 'home', { empty: true })]),
      g('Events list', 'Layout › Events list (PR #159)', [sr('Upcoming, with Fits your free time', 'events', {}), sr('Not connected to Google Calendar', 'events', { notConnected: true }), sr('Past', 'events', { tab: 'past' })]),
      g('Event page', 'Layout › Event page (phone, desktop), waiting list, held spot, linked events (PR #159)', [
        sr('Open, with a calendar clash', 'event', { id: 'e1', my: 'none' }), sr('Signing up', 'event', { id: 'e1', my: 'loading' }, { viewport: true }), sr('Signed up, with toast', 'toastDemo', {}, { viewport: true }), sr('Already signed up', 'event', { id: 'e4', my: 'signed' }),
        sr('Full', 'event', { id: 'e2' }), sr('Joining the waiting list', 'event', { id: 'e2', overlay: 'waitsheet' }, { viewport: true }), sr('On the waiting list', 'event', { id: 'e5' }),
        sr('A spot held for the member', 'event', { id: 'e3' }), sr('After sign-ups lock', 'event', { id: 'e7' }), sr('A linked event', 'event', { id: 'e6' }), sr('Linked events sheet, part 1 attended', 'event', { id: 'e6', overlay: 'linked', attended: true }, { viewport: true }),
        sr('Action failed toast', 'toastDemo', { error: true }, { viewport: true }), sr('Not found', 'errors', { kind: 'notfound' })])] },
    { id: 's-people', title: 'Roster, profile and more', icon: 'smartphone', groups: [
      g('Roster', 'Layout › Roster (phone, desktop); Filter panel (PR #159)', [sr('Actives', 'roster', {}), sr('Search with no match', 'roster', { q: 'zq' }), sr('Filter panel open', 'roster', { overlay: 'filter' }, { viewport: true }), sr('Filtered, with chips and copy buttons', 'roster', { filtered: true })]),
      g('Member profile', 'Layout › Member profile (PR #159)', [sr('Own profile', 'profile', { id: 'ak' }), sr('Another member (Met, Can’t meet, counter)', 'profile', { id: 'hp' }), sr('Edit profile', 'profile-edit', {}), sr('Crop your photo', 'profile-edit', { overlay: 'crop' }, { viewport: true })]),
      g('Tasks', 'Not drawn in DESIGN.md: list page pattern (see Gaps)', [sr('My tasks', 'tasks', {})]),
      g('Announcements', 'Layout › Announcements; Images in announcements (PR #159)', [sr('List', 'announcements', {}), sr('Image opened', 'announcements', { overlay: 'image' }, { viewport: true }), sr('New announcement form', 'announcement-form', {}), sr('Form, image not chosen yet', 'announcement-form', { noFile: true })]),
      g('Notifications page', 'Components › Bell and notifications', [sr('Unread', 'notifications', {}), sr('All', 'notifications', { tab: 'all' })]),
      g('Shared files', 'Components › Large-icon view (PR #159); list page pattern', [sr('Large icons', 'files', {}), sr('List', 'files', { view: 'list' }), sr('Empty', 'files', { empty: true })]),
      g('No permission and page failed', 'Components › Error states', [sr('No permission', 'errors', { kind: 'permission', title: 'Money', nav: 'money' }), sr('Page failed to load', 'errors', { kind: 'failed', title: 'Roster', nav: 'roster' }), sr('Offline page', 'offline', { page: true })])] },
    { id: 's-officer', title: 'Officer screens', icon: 'monitor', groups: [
      g('Closing queue', 'List page pattern; Empty state copy', [sr('Waiting to be closed', 'closing', {}), sr('Empty', 'closing', { empty: true })]),
      g('Closing an event', 'Layout › Closing an event (PR #159)', [sr('Attendance to decide', 'close', {}), sr('Row menu', 'close', { overlay: 'menu' }, { viewport: true }), sr('Change credit', 'close', { overlay: 'credit' }, { viewport: true }), sr('Confirm closing', 'close', { overlay: 'confirm' }, { viewport: true }),
        sr('A past event waiting to close (event page)', 'event', { id: 'p1' }), sr('A closed event', 'event', { id: 'p2' }), sr('Reopen confirmation', 'event', { id: 'p2', overlay: 'reopen' }, { viewport: true })]),
      g('Roster check', 'Layout › Roster check; Table › Editable cells (PR #159)', [sr('All', 'roster-check', {}), sr('Unsaved changes', 'roster-check', { mode: 'unsaved' }), sr('Some rows failed', 'roster-check', { mode: 'errors' }), sr('Leave without saving?', 'roster-check', { mode: 'unsaved', overlay: 'leave' }, { viewport: true }), sr('Email bounces tab, empty', 'roster-check', { tab: 'bounce', emptyTab: true })]),
      g('Import a spreadsheet', 'Layout › Import a spreadsheet; Page patterns › Steps (PR #159)', [sr('1. Choose a file', 'import', { step: 1 }), sr('1. Drag over (desktop)', 'import', { step: 1, file: 'over' }), sr('1. Uploading', 'import', { step: 1, file: 'uploading' }), sr('1. Wrong kind of file', 'import', { step: 1, file: 'wrong' }), sr('1. File chosen', 'import', { step: 1, file: 'chosen' }),
        sr('2. Match columns', 'import', { step: 2 }), sr('2. Name not matched', 'import', { step: 2, err: true }), sr('3. Check the preview', 'import', { step: 3 }), sr('4. Done', 'import', { step: 4 })])] },
    { id: 's-forms', title: 'Forms, settings, system', icon: 'monitor', groups: [
      g('Linked events on the event form', 'Layout › Linked events on the event form (PR #159)', [sr('Shares add up', 'event-form', {}), sr('Shares don’t add up', 'event-form', { err: true }), sr('Event picker open', 'event-form', { overlay: 'picker' }, { viewport: true })]),
      g('Chapter settings', 'Page patterns › Settings; Logo and color fields (PR #159)', [sr('Settings (phone: groups; desktop: sub-navigation and form)', 'chapter', {}), sr('A group’s form (phone)', 'chapter', { group: true }), sr('Wrong colour value', 'chapter', { group: true, badColor: true })]),
      g('Confirmation', 'Page patterns › Confirmation', [sr('Delete this event?', 'confirm', {}, { viewport: true })]),
      g('System page', 'Layout › System page; Meter (PR #159)', [sr('Default', 'system', {}), sr('Reading', 'system', { loading: true }), sr('Backup overdue', 'system', { overdue: true })])] },
    { id: 's-account', title: 'Sign-in and account', icon: 'lock', groups: [
      g('Sign-in page', 'Layout › Sign-in page', [sr('Default', 'signin', {}), sr('Incorrect email or password', 'signin', { error: true }), sr('Signing in', 'signin', { filled: true, loading: true })]),
      g('Two-step sign-in', 'Layout › Sign-in page › Two-step step; Backup codes (PR #159)', [sr('Code', 'twostep', {}), sr('Wrong code', 'twostep', { wrong: true }), sr('Backup code', 'twostep', { backup: true }), sr('Used backup code', 'twostep', { backup: true, used: true })]),
      g('Two-step setup', 'Layout › Two-step sign-in setup (PR #159)', [sr('Scan the code', 'setup-2fa', {}), sr('Wrong code', 'setup-2fa', { wrong: true }), sr('Email codes only', 'setup-2fa', { email: true })]),
      g('Backup codes', 'Layout › Backup codes (PR #159)', [sr('Not ticked yet', 'backup-codes', {}), sr('Ticked', 'backup-codes', { ticked: true })]),
      g('Invitation', 'Layout › Invitation and onboarding (PR #159)', [sr('Join', 'invite', {}), sr('Expired', 'invite', { expired: true }), sr('Already used', 'invite', { used: true })]),
      g('Onboarding', 'Layout › Invitation and onboarding; Page patterns › Steps (PR #159)', [sr('1. About you', 'onboarding', { step: 1 }), sr('1. Something else chosen', 'onboarding', { step: 1, other: true }), sr('2. Contact', 'onboarding', { step: 2 }), sr('3. Chapter details', 'onboarding', { step: 3 })])] },
    { id: 's-reading', title: 'Reading pages', icon: 'file-text', groups: [
      g('About', 'Layout › Reading pages; content/about-page.md', [sr('/about', 'about', {})]),
      g('Privacy notice', 'Layout › Reading pages; content/privacy-notice.md', [sr('/privacy', 'privacy', {})])] },
    { id: 'calendar', title: 'Calendar (PR #163)', icon: 'calendar-days', groups: [
      g('Month', 'Proposed in #163: Calendar, Calendar month grid, Calendar entry (#119)', [sr('March: signed-up events (also in your Google Calendar), a clash, a cancelled event, Google events, and a Google copy shown once as the chapter event (Mar 17). Phone: Mar 18 selected', 'calendar', { view: 'month', sel: 18 }), sr('Event popover (phones open the event page instead)', 'calendar', { view: 'month', pop: '18:BeachcleanupatMissionBay' }, { viewport: true }), sr('Day popover from “1 more”', 'calendar', { view: 'month', dayPop: 18 }, { viewport: true }), sr('Calendars: show or hide', 'calendar', { view: 'month', overlay: 'cals', hidden: ['Socials'] }, { viewport: true }), sr('Two calendars hidden', 'calendar', { view: 'month', hidden: ['Socials', 'Holidays in United States'] }), sr('Loading', 'calendar', { view: 'month', loading: true }), sr('No events in March', 'calendar', { view: 'month', emptyPeriod: true }), sr('Google Calendar failed', 'calendar', { view: 'month', gfail: true }), sr('Google access ended', 'calendar', { view: 'month', gend: true }), sr('Calendar failed to load', 'calendar', { view: 'month', failed: true })]),
      g('Week', 'Proposed in #163: Calendar time grid', [sr('Mar 14 – 20, opened at 7 AM, with the now line', 'calendar', { view: 'week' }), sr('Event popover', 'calendar', { view: 'week', pop: '18:BeachcleanupatMissionBay' }, { viewport: true })]),
      g('Day', 'Proposed in #163: Calendar time grid', [sr('Thu, Mar 18: CS 210 lab steps in over the beach cleanup it clashes with', 'calendar', { view: 'day' })]),
      g('List', 'Proposed in #163: Calendar list', [sr('Upcoming', 'calendar', { view: 'list' }), sr('Nothing in the calendars shown', 'calendar', { view: 'list', hidden: ['Service', 'Fellowship', 'Leadership', 'Chapter meetings', 'Socials', 'Pledge program', 'Personal', 'CS classes', 'Holidays in United States'] }), sr('Loading', 'calendar', { view: 'list', loading: true })]),
      g('Milestone 1: your Google events only (#113)', 'Proposed in #163: Calendar › Before the month calendar is built', [sr('Not connected', 'calendar-m1', { gc: false }), sr('Connected', 'calendar-m1', {}), sr('Calendars: Google only', 'calendar-m1', { overlay: 'cals' }, { viewport: true })]),
      g('Google Calendar settings (#113)', 'Proposed in #163: Google Calendar settings', [sr('Not connected', 'gcal', { state: 'none' }), sr('Connected, with the catch-up offer', 'gcal', { state: 'catchup' }), sr('Adding the events', 'gcal', { state: 'adding' }), sr('Adding switched off', 'gcal', { state: 'connected', auto: false }), sr('Disconnect?', 'gcal', { state: 'connected', overlay: 'disconnect' }, { viewport: true }), sr('Cancelled on Google’s screen', 'gcal', { state: 'cancelled' }), sr('Google refused', 'gcal', { state: 'failed' })]),
      g('Event page: signing up and Google Calendar', 'Proposed in #163: Event page (no “Add to my calendar”)', [sr('Before signing up: Sign up is the only way onto the calendar', 'event', { id: 'e1', my: 'none', calPR: true }), sr('Signed up, in your Google Calendar', 'event', { id: 'e4', my: 'signed', calPR: true, gcal: 'auto' }), sr('Signed up, adding switched off', 'event', { id: 'e4', my: 'signed', calPR: true, gcal: 'manual' }), sr('Signed up, Google Calendar not connected: Add to calendar', 'event', { id: 'e4', my: 'signed', calPR: true, gcal: 'none' }), sr('The Add to calendar menu', 'event', { id: 'e4', my: 'signed', calPR: true, gcal: 'none', overlay: 'addcal' }, { viewport: true })]),
      g('Requirement and calendar colors', 'Proposed in #163: Requirement and calendar colors, Calendar color menu, Status label (requirement)', [sr('Calendars popover with a color button on each chapter calendar (people who can set colors)', 'calendar', { view: 'month', overlay: 'cals' }, { viewport: true }), sr('Calendar color menu for Socials', 'calendar', { view: 'month', overlay: 'color', colorCal: 'Socials' }, { viewport: true }), sr('The requirement form’s Color field', 'reqColor', {})]),
      g('Navigation with the calendar switched off', 'Proposed in #163: Calendar › Switches', [sr('Four tabs, no Calendar in the rail or sidebar', 'home', {}, { ctx: { noCal: true } })])] },
    { id: 'settings', title: 'Settings (PR #166)', icon: 'settings', groups: [
      g('Getting there', 'Proposed in #166: Member settings › Getting there', [sr('Account menu: Your profile, Settings, Sign out', 'overlay', { kind: 'account' }, { viewport: true }), sr('More sheet, a member: Settings before Help (desktop has no More; it uses the account menu)', 'overlay', { kind: 'more' }, { viewport: true, ctx: { role: 'member' } }), sr('More sheet, an officer: Settings at the end, after the Officer, Admin and Links groups', 'overlay', { kind: 'more' }, { viewport: true }), sr('Notifications page: Notification settings in the header', 'notifications', {})]),
      g('Settings', 'Proposed in #166: Member settings › Groups, Layout', [sr('Phone and tablet: the groups and the profile line. Desktop: /settings opens Account, with the sub-navigation', 'settings', {}), sr('Loading', 'settings', { loading: true })]),
      g('Account', 'Proposed in #166: Member settings › Account (#42, #46, #47)', [
        sr('Google connected; two-step required for admins', 'set-account', { google: 'connected', tf: 'required' }),
        sr('Google not connected; two-step not required but left on, with email codes allowed', 'set-account', { google: 'none', tf: 'optional', emailCodes: true }),
        sr('Two-step off; Google connected with no password set', 'set-account', { google: 'nopass', tf: 'off' }),
        sr('Backup codes running low; emails to the address bounce', 'set-account', { google: 'connected', tf: 'low', bounce: true }),
        sr('Until changing the email has a ticket: no chevron, “Ask an officer to change it.”', 'set-account', { google: 'connected', noTicket: true }),
        sr('Loading', 'set-account', { loading: true }),
        sr('Connecting to Google', 'set-account', { google: 'connecting' }),
        sr('Back from Google: cancelled on Google’s screen', 'set-account', { google: 'none', flash: 'cancelled' }),
        sr('Back from Google: another member’s Google account', 'set-account', { google: 'none', flash: 'taken' }),
        sr('Back from Google: refused or failed', 'set-account', { google: 'none', flash: 'failed' }),
        sr('New email waiting to be confirmed', 'set-account', { google: 'connected', flash: 'pending', toast: window.U.toast('Link sent.') }),
        sr('Email link expired', 'set-account', { google: 'connected', flash: 'expired' }),
        sr('Disconnect Google sign-in?', 'set-account', { google: 'connected', overlay: 'gdisc' }, { viewport: true }),
        sr('Change authenticator app: password first', 'set-account', { google: 'connected', overlay: 'tfchange' }, { viewport: true }),
        sr('Make new backup codes? Wrong password', 'set-account', { google: 'connected', overlay: 'tfcodes', pw: 'wrong' }, { viewport: true }),
        sr('Turn off two-step sign-in? (only when it isn’t required)', 'set-account', { google: 'connected', tf: 'optional', overlay: 'tfoff', pw: 'typed' }, { viewport: true }),
        sr('Turned off', 'set-account', { google: 'connected', tf: 'off', toast: window.U.toast('Two-step sign-in turned off.') }, { viewport: true })]),
      g('Change password', 'Proposed in #166: Member settings › Change password (#42)', [sr('Empty', 'set-password', {}), sr('Wrong current password', 'set-password', { errors: { cur: 'That’s not your current password.' } }), sr('Two problems', 'set-password', { errors: { neu: 'Use at least 8 characters.', conf: 'The new passwords don’t match.' } }), sr('Too many tries', 'set-password', { many: true }), sr('Changing', 'set-password', { filled: true, saving: true }, { viewport: true }), sr('Saved: back to Account', 'set-account', { google: 'connected', toast: window.U.toast('Password changed. You’re signed out on your other devices.') }, { viewport: true }), sr('Set a password (opened from “Set a password” when none is set)', 'set-password', { mode: 'set' })]),
      g('Change email', 'Proposed in #166: Member settings › Change email (needs a ticket)', [sr('Filled in', 'set-email', { filled: true }), sr('Not an email address', 'set-email', { err: 'format' }), sr('Another account uses it', 'set-email', { err: 'taken' }), sr('Wrong password', 'set-email', { err: 'password' }), sr('Sending', 'set-email', { filled: true, saving: true }, { viewport: true })]),
      g('Two-step sign-in from Settings', 'Proposed in #166: Member settings › Account › Change, Make new codes (#47), using PR #159’s steps', [sr('Change authenticator app', 'set-tfsetup', {}), sr('Wrong code', 'set-tfsetup', { wrong: true }), sr('New backup codes, not ticked yet', 'set-codes', {}), sr('Ticked', 'set-codes', { ticked: true })]),
      g('Notifications', 'Proposed in #166: Member settings › Notifications (#132)', [
        sr('Push not on for this device (officer: with For officers)', 'set-notifications', { push: 'off' }),
        sr('Push on for this device; a member without officer permissions', 'set-notifications', { push: 'on', member: true }),
        sr('This browser blocks notifications', 'set-notifications', { push: 'blocked', member: true }),
        sr('iPhone without HQ on the Home Screen', 'set-notifications', { push: 'ios', member: true }),
        sr('Saved', 'set-notifications', { push: 'on', member: true, over: { '0.2.2': 1 }, toast: window.U.toast('Saved.') }, { viewport: true }),
        sr('Couldn’t save', 'set-notifications', { push: 'on', member: true, toast: window.U.toast('Couldn’t save. Try again.', 'error') }, { viewport: true }),
        sr('Offline: nothing that saves can be used', 'set-notifications', { push: 'on', member: true, offline: true }, { viewport: true }),
        sr('Loading', 'set-notifications', { loading: true }),
        sr('Failed to load', 'set-notifications', { failed: true })]),
      g('The unsubscribe page', 'Proposed in #166: Member settings › The unsubscribe page (#132)', [sr('Emails turned off', 'unsubscribe', {}), sr('Undone', 'unsubscribe', { state: 'undone' }), sr('A link that doesn’t work', 'unsubscribe', { state: 'bad' })]),
      g('Google Calendar', 'PR #163’s Google Calendar settings, in this frame (#113, #117)', [sr('Connected', 'gcal', { state: 'connected' }), sr('Not connected', 'gcal', { state: 'none' }), sr('Loading', 'gcal', { state: 'loading' })]),
      g('Privacy', 'Proposed in #166: Member settings › Privacy (#132, ADR 0015)', [sr('Record my visits: on', 'set-privacy', {}), sr('Turned off', 'set-privacy', { rec: false, toast: window.U.toast('Saved.') }, { viewport: true }), sr('Loading', 'set-privacy', { loading: true })])] },
    { id: 'remaining', title: 'Check-in, forms, store, reports (PR #167)', icon: 'qr-code', groups: [
      g('Check-in: the organiser', 'Proposed in #167: Check-in › The organiser’s side (#106, #107)', [sr('Event page while check-in is open: Open check-in', 'event', { id: 'e1', my: 'organiser-live' }), sr('The check-in screen', 'checkin-screen', {}), sr('At an online event: the code to type', 'checkin-screen', { mode: 'online' }), sr('Full screen, for a projector or a phone held up', 'checkin-screen', { mode: 'full' }, { viewport: true }), sr('Check-in closed', 'checkin-screen', { mode: 'closed' })]),
      g('Check-in: the member', 'Proposed in #167: Check-in › The member’s side', [sr('Event page: Check in', 'event', { id: 'e4', my: 'checkin' }), sr('The Check in sheet', 'event', { id: 'e4', my: 'checkin', overlay: 'ci-sheet' }, { viewport: true }), sr('At an online event: type the code', 'event', { id: 'e4', my: 'checkin', overlay: 'ci-sheet', online: true }, { viewport: true }), sr('Checked in', 'event', { id: 'e4', my: 'checkedin' }),
        sr('The page the code opens: share your location', 'checkin-page', { state: 'ask' }), sr('Checking', 'checkin-page', { state: 'checking' }), sr('Checked in', 'checkin-page', { state: 'ok' }), sr('Too far away', 'checkin-page', { state: 'far' }), sr('No location', 'checkin-page', { state: 'noloc' }), sr('Old code', 'checkin-page', { state: 'old' }), sr('Not signed up (walk-ins off)', 'checkin-page', { state: 'notsigned' }), sr('Walk-in added and checked in', 'checkin-page', { state: 'walkin' }), sr('Check-in closed', 'checkin-page', { state: 'closed' }),
        sr('Typing the code', 'checkin-page', { state: 'code' }), sr('A code that expired', 'checkin-page', { state: 'codebad' }), sr('Send a photo', 'checkin-page', { state: 'photo' }), sr('Photo chosen', 'checkin-page', { state: 'photochosen' }), sr('Photo sent', 'checkin-page', { state: 'photosent' })]),
      g('Check-in and Venmo settings', 'Proposed in #167: Check-in › Settings; The chapter store › Venmo account', [sr('Chapter settings: Check-in', 'chapter-group', { group: 'Check-in' }), sr('Chapter settings: Money (Venmo account)', 'chapter-group', { group: 'Money' })]),
      g('Form editor', 'Proposed in #167: Forms for tasks › The form editor (#147, #148, #150)', [sr('One question open (multiple choice)', 'form-editor', {}), sr('A file upload question, and when files are deleted', 'form-editor', { mode: 'file' }), sr('Sections and going to a section by answer', 'form-editor', { mode: 'sections' }), sr('A question with no title', 'form-editor', { mode: 'errors' }), sr('A section that loops back', 'form-editor', { mode: 'loop' }), sr('Members have already answered', 'form-editor', { mode: 'answered' })]),
      g('Filling in a form', 'Proposed in #167: Forms for tasks › Filling it in', [sr('The task, not started', 'task-form', {}), sr('Section 1 of 3', 'form-answer', { section: 1 }), sr('Required questions left empty', 'form-answer', { section: 1, errors: true }), sr('Section 2: the file upload', 'form-answer', { section: 2 }), sr('File chosen', 'form-answer', { section: 2, file: true }), sr('Last section: Send answers', 'form-answer', { section: 3 }),
        sr('Sent: waiting for approval', 'task-form', { state: 'sent' }), sr('Sent back', 'task-form', { state: 'sentback' }), sr('Approved: the file deleted after approval', 'task-form', { state: 'approved' }), sr('Task closed', 'task-form', { state: 'closed' })]),
      g('Approving a form', 'Proposed in #167: Forms for tasks › Approving', [sr('A submission', 'submission', {}), sr('Send back', 'submission', { overlay: 'sendback' }, { viewport: true }), sr('Approved', 'submission', { toast: window.U.toast('Approved. Jordan Lee’s files were deleted.') }, { viewport: true })]),
      g('The store: members', 'Proposed in #167: The chapter store (#131)', [sr('The store, with your orders', 'store', {}), sr('Empty', 'store', { empty: true }), sr('An item: choose a size', 'store-item', {}), sr('No size chosen', 'store-item', { err: true }), sr('Size and quantity chosen', 'store-item', { size: 1, qty: 2 }), sr('Order placed: pay on Venmo', 'store-order', {}), sr('Paid', 'store-order', { paid: true })]),
      g('The store: the Treasurer', 'Proposed in #167: The chapter store › Orders, the item form', [sr('Items, with a hidden one', 'store', { role: 'treasurer' }), sr('Orders not paid', 'store-orders', {}), sr('Three selected', 'store-orders', { selected: true }), sr('Marked paid', 'store-orders', { toast: window.U.toast('Marked paid. Alex Kim was notified.', 'ok', 'Undo') }, { viewport: true }), sr('The item form', 'store-item-form', {})]),
      g('Reports', 'Proposed in #167: Reports (#154, #155)', [sr('The reports page', 'reports', {}), sr('A report as a table', 'report', {}), sr('Columns', 'report', { overlay: 'columns' }, { viewport: true }), sr('Bar chart', 'report', { view: 'bar' }), sr('Line chart', 'report', { view: 'line' }), sr('Line chart, tapping a week', 'report', { view: 'line', tip: 5 }), sr('No number column: no charts', 'report', { nonum: true, fresh: true }), sr('Loading', 'report', { loading: true }), sr('Nothing matches', 'report', { empty: true }), sr('Save report', 'report', { overlay: 'save', fresh: true }, { viewport: true })])] },
    { id: 'events', title: 'Events (PR Design: events)', icon: 'map-pin', groups: [
      g('The event form', 'Proposed: The event form (#93, #94, #104, #105, #109)', [sr('New event, every field', 'event-form', {}), sr('Only some people can see and sign up', 'event-form', { see: 'some', signup: 'some' }), sr('Online, repeating weekly', 'event-form', { where: 'online', repeat: 'weekly' }), sr('Custom repeat', 'event-form', { repeat: 'custom', overlay: 'custom' }, { viewport: true }),
        sr('Two problems', 'event-form', { errors: true }), sr('A file uploading', 'event-form', { uploading: true }), sr('Edit event: loading', 'event-form', { mode: 'edit', loading: true }), sr('Editing one event of a series', 'event-form', { mode: 'edit', repeat: 'weekly', overlay: 'series' }, { viewport: true }),
        sr('People on the list leave the audience', 'event-form', { mode: 'edit', signup: 'some', overlay: 'audience' }, { viewport: true }), sr('Leave without saving', 'event-form', { overlay: 'leave' }, { viewport: true })]),
      g('The event page for organisers', 'Proposed: The event page for organisers (#93, #108, #109, #121)', [sr('Files, photos, guests and notes', 'ev-org', {}), sr('More actions', 'ev-org', { overlay: 'more' }, { viewport: true }), sr('A guest’s menu', 'ev-org', { overlay: 'guestmenu' }), sr('Repeating, online, no files yet', 'ev-org', { repeat: true, online: true, files: 'none', guests: false }),
        sr('Add guests by email', 'ev-org', { overlay: 'guests' }, { viewport: true }), sr('Add guests by name only', 'ev-org', { overlay: 'guests', guestMode: 'name' }, { viewport: true }), sr('Add guests: the event is full', 'ev-org', { overlay: 'guests', guestsFull: true }, { viewport: true }), sr('Remove a guest', 'ev-org', { overlay: 'removeguest' }, { viewport: true }), sr('Remove a file', 'ev-org', { overlay: 'fileremove' }, { viewport: true }),
        sr('Share event: the organiser’s links', 'ev-org', { overlay: 'share' }, { viewport: true }), sr('Cancel event', 'ev-org', { overlay: 'cancel' }, { viewport: true }), sr('Cancel one event of a series', 'ev-org', { overlay: 'cancel', repeat: true }, { viewport: true }), sr('A cancelled event (organiser)', 'ev-org', { cancelled: true }), sr('A cancelled event (member)', 'event', { id: 'e1', cancelled: true, calPR: true }),
        sr('Delete event', 'ev-org', { overlay: 'delete' }, { viewport: true }), sr('Ended: Close event is the primary action', 'ev-org', { id: 'p1', files: null, guests: false }), sr('Delete a closed event', 'ev-org', { id: 'p2', overlay: 'delete', files: null, guests: false }, { viewport: true })]),
      g('Notes and attendance', 'Proposed: Notes, attendance and the closing queue (#96)', [sr('Sign up with a note', 'event', { id: 'e1', my: 'none', overlay: 'note', clash: false, calPR: true }, { viewport: true }), sr('Edit note', 'event', { id: 'e4', my: 'signed', overlay: 'note', calPR: true, gcal: 'auto' }, { viewport: true }), sr('Share event: a member’s link', 'event', { id: 'e1', my: 'none', overlay: 'share', clash: false, calPR: true }, { viewport: true }),
        sr('Ended: Submit attendance', 'ev-member', {}), sr('Submit attendance: a summary', 'ev-member', { overlay: 'attend' }, { viewport: true }), sr('Submit attendance: times', 'ev-member', { overlay: 'attend', attendMode: 'times' }, { viewport: true }), sr('The event closed meanwhile', 'ev-member', { overlay: 'attend', attendClosed: true }, { viewport: true }), sr('Sent: waiting for approval', 'ev-member', { my: 'sent' }), sr('Linked events sheet', 'event', { id: 'e6', overlay: 'linked', attended: true, calPR: true }, { viewport: true })]),
      g('Closing', 'Proposed: Notes, attendance and the closing queue (#101, #97)', [sr('Closing queue: all', 'closing', {}), sr('Mine', 'closing', { tab: 'mine' }), sr('An organiser’s own events (no tabs)', 'closing', { only: true }), sr('Empty', 'closing', { empty: true }), sr('Loading', 'closing', { loading: true }), sr('Failed to load', 'closing', { failed: true }),
        sr('Close event names the event on desktop', 'close', {}), sr('Change credit', 'close', { overlay: 'credit' }, { viewport: true })]),
      g('Carpools', 'Proposed: Carpools (#112)', [sr('Signed up, in no car', 'carpools', {}), sr('Riding', 'carpools', { state: 'riding' }), sr('Driving, with its menu', 'carpools', { state: 'driving', overlay: 'drivermenu' }), sr('Offer to drive', 'carpools', { overlay: 'offer' }, { viewport: true }), sr('Too few seats', 'carpools', { state: 'driving', overlay: 'change', seatErr: true }, { viewport: true }),
        sr('Stop driving', 'carpools', { state: 'driving', overlay: 'stop' }, { viewport: true }), sr('A driver stopped', 'carpools', { state: 'stopped' }), sr('Not signed up', 'carpools', { state: 'notsigned' }), sr('No one’s driving yet', 'carpools', { state: 'empty' }), sr('Loading', 'carpools', { state: 'loading' })]),
      g('Sharing calendars', 'Proposed: Sharing calendars and events (#120)', [sr('Calendars: a Share button on each calendar', 'calendar', { view: 'month', overlay: 'cals' }, { viewport: true }), sr('Share Service calendar (with permission)', 'cal-share', { typed: true }, { viewport: true }), sr('Subscribe only (members)', 'cal-share', { canShare: false }, { viewport: true }),
        sr('Not adding events: no warning', 'cal-share', { canShare: false, adding: false }, { viewport: true }), sr('Google didn’t share it', 'cal-share', { failed: true, typed: true }, { viewport: true })])] },
    { id: 'permissions', title: 'Groups, positions, permissions (PR #168)', icon: 'key-round', groups: [
      g('Groups and positions', 'Proposed in #168: Groups, positions and permissions › Groups and positions (#75)', [sr('The groups, holders this term', 'groups', {}), sr('No executive board marked yet', 'groups', { noExec: true }), sr('No groups yet', 'groups', { empty: true }), sr('Loading', 'groups', { loading: true }), sr('Failed to load', 'groups', { failed: true }), sr('New group', 'groups', { overlay: 'group-form' }, { viewport: true })]),
      g('A group', 'Proposed in #168: … › A group’s page (#75)', [sr('The executive board', 'group', { id: 'exec' }), sr('A committee', 'group', { id: 'service' }), sr('New position', 'group', { id: 'exec', overlay: 'new-position' }, { viewport: true }), sr('Edit group: ticking “This is the executive board”', 'group', { id: 'service', overlay: 'edit', execOn: true }, { viewport: true }), sr('Changing the executive board: who’s affected', 'group', { id: 'service', overlay: 'exec' }, { viewport: true }), sr('Delete a committee', 'group', { id: 'service', overlay: 'delete' }, { viewport: true })]),
      g('A position', 'Proposed in #168: … › A position’s page (#75, #83, #86, #92)', [sr('Admin view: holders both terms, hand-over, account, roles and overrides', 'position', {}), sr('A holder’s view (read only)', 'position', { view: 'holder' }), sr('No one next term, no account, no overrides', 'position', { next: 'none', account: 'none', overrides: 'none' }), sr('Transitions switched off: next term’s holders start on Aug 24', 'position', { transitions: 'off' }), sr('Next term isn’t set up yet', 'position', { next: 'noterm', handover: 'none' }),
        sr('Add holders (picker)', 'position', { overlay: 'picker-next' }, { viewport: true }), sr('Remove a holder', 'position', { overlay: 'remove-holder' }, { viewport: true }), sr('Delete position: what changes', 'position', { overlay: 'delete' }, { viewport: true }),
        sr('Position account', 'position', { overlay: 'account' }, { viewport: true }), sr('Position account outside the Workspace', 'position', { overlay: 'account-err' }, { viewport: true }),
        sr('Add an override', 'position', { overlay: 'override-chosen' }, { viewport: true }), sr('Override with nothing chosen', 'position', { overlay: 'override-err' }, { viewport: true }), sr('Override refused: last person who can change permissions', 'position', { overlay: 'override-last' }, { viewport: true })]),
      g('Permissions: roles, grants, admins', 'Proposed in #168: … › Permissions (#77, #78)', [sr('Roles', 'permissions', { tab: 'roles' }), sr('Grants', 'permissions', { tab: 'grants' }), sr('Grants: a term with none', 'permissions', { tab: 'grants', term: 'Fall 2027' }), sr('A grant (phone sheet)', 'permissions', { tab: 'grants', overlay: 'grant' }, { viewport: true }), sr('Remove a grant', 'permissions', { tab: 'grants', overlay: 'remove-grant' }, { viewport: true }),
        sr('Admins', 'permissions', { tab: 'admins' }), sr('The only admin', 'permissions', { tab: 'admins', only: true }), sr('Add an admin', 'permissions', { tab: 'admins', overlay: 'add-admin' }, { viewport: true }), sr('Add an admin: chosen', 'permissions', { tab: 'admins', overlay: 'add-admin', chosen: true }, { viewport: true }), sr('Remove an admin', 'permissions', { tab: 'admins', overlay: 'remove-admin' }, { viewport: true }), sr('Refused anywhere else too: removing the only admin from the chapter (#79)', 'permissions', { tab: 'admins', only: true, overlay: 'lastadmin' }, { viewport: true })]),
      g('A role and granting it', 'Proposed in #168: … › A role’s page, Grant a role (#77)', [sr('Event organiser (starter role)', 'role', { id: 'organiser' }), sr('New role with errors', 'role', { id: 'new', errors: true }), sr('Save: who it reaches', 'role', { id: 'organiser', overlay: 'save' }, { viewport: true }), sr('Delete role', 'role', { id: 'organiser', overlay: 'delete' }, { viewport: true }), sr('The admin role', 'role', { id: 'admin' }),
        sr('Grant a role', 'grant-form', {}), sr('Needs approval, with an approver', 'grant-form', { approval: true }), sr('Errors', 'grant-form', { approval: true, errors: true }), sr('Already granted', 'grant-form', { dup: true })]),
      g('Where permissions come from', 'Proposed in #168: … › Where someone’s permissions come from (#84)', [sr('Your permissions', 'my-permissions', {}), sr('An admin looking at Alex Kim', 'my-permissions', { own: false }), sr('Nothing beyond every member', 'my-permissions', { own: false, empty: true }), sr('No match', 'my-permissions', { q: 'refund' })]),
      g('Approvals and proposals', 'Proposed in #168: … › Approvals, A proposal’s page, Taking an action that needs approval (#85)', [sr('Waiting for you', 'approvals', {}), sr('Your proposals', 'approvals', { tab: 'mine' }), sr('Nothing waiting', 'approvals', { empty: true }), sr('Someone who only proposes: no tabs', 'approvals', { onlyMine: true }), sr('More (phones): Approvals with its counter', 'overlay', { kind: 'more' }, { viewport: true }),
        sr('A proposal: the approver', 'proposal', { view: 'approver' }), sr('A change: Now and Proposed', 'proposal', { view: 'approver', kind: 'edit' }), sr('Approving', 'proposal', { view: 'approving' }), sr('Approved', 'proposal', { view: 'approved', justNow: true }), sr('Reject with a note', 'proposal', { view: 'approver', overlay: 'reject' }, { viewport: true }), sr('Rejected, with the note', 'proposal', { view: 'rejected' }),
        sr('The record was deleted', 'proposal', { view: 'gone' }), sr('The proposer', 'proposal', { view: 'proposer' }), sr('A proposer who is also an approver', 'proposal', { view: 'self' }), sr('Taking an action that needs approval', 'proposal-form', {}), sr('Sent for approval', 'proposal-form', { toast: 'sent' }, { viewport: true })]),
      g('The hand-over task', 'Proposed in #168: … › The hand-over task (#92)', [sr('Incoming: account steps half done, can’t tick yet', 'handover', { who: 'incoming', steps: 2 }), sr('Incoming: steps done, outgoing ticked', 'handover', { who: 'incoming', steps: 4, out: true }), sr('Outgoing: ticked, waiting', 'handover', { who: 'outgoing', mine: true }), sr('Admin: complete it for them', 'handover', { who: 'admin' }), sr('Complete it for them: confirm', 'handover', { who: 'admin', overlay: 'complete' }, { viewport: true }), sr('Done', 'handover', { who: 'incoming', done: true }), sr('The term ended first', 'handover', { who: 'outgoing', ended: true }), sr('A position with no account', 'handover', { who: 'incoming', noAccount: true })])] },
    { id: 'patterns', title: 'Page patterns', icon: 'layout-grid', groups: [
      g('1. Home', 'Page patterns › Home', [sr('Blocks: one column, then 2/3 + 1/3 on desktop', 'home', {})]),
      g('2. List page', 'Page patterns › List page', [sr('Roster', 'roster', {})]),
      g('3. Detail page', 'Page patterns › Detail page', [sr('Event page', 'event', { id: 'e1', my: 'none', clash: false })]),
      g('4. Form page', 'Page patterns › Form page', [sr('Edit profile', 'profile-edit', {})]),
      g('5. Table page', 'Page patterns › Table page', [sr('Roster check', 'roster-check', {})]),
      g('6. Settings', 'Page patterns › Settings', [sr('Chapter settings', 'chapter', {}), sr('The member’s own Settings (PR #166)', 'set-account', { google: 'connected' })]),
      g('7. Confirmation', 'Page patterns › Confirmation', [sr('Delete this event?', 'confirm', {}, { viewport: true })]),
      g('8. Steps', 'Page patterns › Steps (PR #159)', [sr('Import, step 2', 'import', { step: 2 })])] },
    { id: 'not-designed', title: 'Not designed yet', icon: 'frame', groups: NOT_DESIGNED.map(function (n) { return g(n[0], 'Layout › Not designed yet', [r('Empty until designed', ndFrames(n[0], n[1]))]); }) },
    { id: 'gaps', title: 'Gaps', icon: 'circle-alert', groups: [g('Gaps', 'What DESIGN.md doesn’t say yet', [r('List', [docFrame('Gaps', gapsDoc, 960)])])] }
  ];
  return { PAGES: PAGES, WIDTHS: WIDTHS, GAPS: GAPS, NOT_DESIGNED: NOT_DESIGNED };
})();
