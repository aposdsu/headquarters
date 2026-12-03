# Designer checklist

Impeccable decides how directions are found. This list is what every design hand-off must also have.

## Before showing directions
- Each comp is screenshotted and looked at before it's posted: nothing overflows, nothing is half empty, text is readable at phone width.
- Placeholder content (names, prices, schedules, scores, copy) is labeled as placeholder in the PR.
- Every direction's honest risk names a real downside.

## DESIGN.md must include
- A color table with the measured contrast of every text and background pairing (`python3 scripts/agency/contrast.py <fg> <bg>`). Body text at least 4.5:1, large text and UI parts at least 3:1. Leave margin when a texture or image sits behind text.
- Phone and desktop rules for navigation, the main layout and every repeated component, so engineers never have to choose a breakpoint, gap or wrap.
- The logo: the client's file, or a placeholder spec until it arrives.
- Type sizes for phone and desktop, and which fonts are self-hosted from which packages (fonts are dependencies the client approves).
- Loading, empty, error and success states for every view and component that loads or submits data, including the copy for each.
- What not to do.

## When an engineer is blocked on a design gap
Answer in `DESIGN.md` in its own commit (`design: ...`), then tell the engineer. Engineers never edit `DESIGN.md`.
