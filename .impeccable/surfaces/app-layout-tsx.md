---
version: 1
slug: "app-layout-tsx"
primary_target: "app/layout.tsx"
related_targets: []
---

# Surface brief: HQ app shell and member screens

Scope: the signed-in app (shell, navigation, member home, event page, roster) and every screen built from DESIGN.md's page patterns. Mode: Operate.

Audience and job: members on phones checking progress, signing up and checking in; officers on laptops running events, closing them and keeping records. Equal priority (PRODUCT.md).

Constraints: shadcn/ui on Tailwind 4; plain styling in the spirit of GitHub; WCAG 2.2 AA; light and dark following the device; chapter color and logo from settings.

Chosen direction: GitHub-style, the category standard played straight, chosen on 2026-12-03 over Standings, Degree Audit, Trolley Lines and Module Grid. The bar is GitHub's own web and mobile app.

Unresolved: the chapter's real logo file; screens not yet designed (month calendar, QR check-in, report builder and charts, form builder, store). The family tree, free-time heat map, setup checklist and app icon were designed on 2026-12-04 inside this direction; their rules are in DESIGN.md.

## Direction contract

THESIS: HQ looks and behaves like GitHub, executed at GitHub's own finish: bordered boxes with header rows, divided rows, underline tabs with gray counters, outline status labels, green primary buttons, blue links. It refuses a dashboard of cards, hero numbers and brand decoration.

OWN-WORLD: Primer neutrals (white canvas, #F6F8FA subtle, #D1D9E0 borders; #0D1117 / #151B23 / #3D444D in dark), fg #1F2328 / #F0F6FC, blue links, green primary, red/amber/purple status, system fonts, 6px corners, flat surfaces. Chapter color only in the logo mark and app icon.

STORY: a member opens HQ and reads, in the first box, whether they're on pace or behind on each requirement and what they need; below it, their tasks and events. An officer finds every list as a box or a table, with the same controls everywhere.

FIRST VIEWPORT: phone: 56px app bar (logo mark, app name, bell, avatar), term line, the "My progress" box (header with "3 on pace · 1 behind", one row per requirement: name + status label, 8px bar, figures and the needs line), then "My tasks" box; bottom tab bar Home, Events, Calendar, Roster, More. Primary actions on detail pages sit in a sticky bar above the tab bar.

FORM: canon (the category standard, GitHub's Primer conventions), the roll's standing exit, chosen 2026-12-03. seed:dfcfc05feb89ad6b

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
