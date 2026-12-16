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

## Where the design lives
Use the design tool `docs/agents/environment.md` names. With none, as now, the design lives in the repo: `DESIGN.md` for the rules and tokens, and `design-file/`, a self-contained HTML design file that shows the tokens, components and screens and opens in any browser. Keep the two in step on every design PR. Never ask the client to get a design tool.

## The design stands on its own
The code and the tickets are built from the design, never the other way round. So `DESIGN.md`, `PRODUCT.md` and the design file never mention pull requests or ticket numbers: no "(PR #159)", "Proposed in #166" or "Family tree (#74)". A PR merges and a ticket closes, and after that the number only points at history.
- To point at something defined elsewhere in the design, name its section: "the filter panel (see Components › Filter panel)".
- When several design PRs are open at once and one uses a part from another, say so in the PR description, not in the design.
- Tickets link to the design by section name ("`DESIGN.md` › Layout › Member settings"), never the reverse.
- Before opening a design PR, search `DESIGN.md` and `design-file/` for `PR #` and `#` followed by digits. Anything found is removed in the same PR.

## When an engineer is blocked on a design gap
Answer in `DESIGN.md` in its own commit (`design: ...`), then tell the engineer. Engineers never edit `DESIGN.md`.
