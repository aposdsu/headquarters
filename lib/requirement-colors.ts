// DESIGN.md › Colors › Requirement and calendar colors: the eight colors a
// requirement (and later a calendar) can have. Their values live in
// app/globals.css as --cal-<color>, --cal-<color>-muted and --cal-<color>-text.

/** In the order a new requirement takes them. */
export const REQUIREMENT_COLORS = [
  "blue",
  "green",
  "purple",
  "orange",
  "pink",
  "yellow",
  "red",
  "gray",
] as const;

export type RequirementColor = (typeof REQUIREMENT_COLORS)[number];

/** In the order the Color field shows them: DESIGN.md's table, Primer's order. */
export const SWATCH_ORDER: readonly RequirementColor[] = [
  "gray",
  "blue",
  "green",
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
];

export const COLOR_NAMES: Record<RequirementColor, string> = {
  gray: "Gray",
  blue: "Blue",
  green: "Green",
  yellow: "Yellow",
  orange: "Orange",
  red: "Red",
  pink: "Pink",
  purple: "Purple",
};

/**
 * The first color nothing uses yet. Once all eight are used, the least used
 * one, so colors repeat as evenly as they can.
 */
export function nextRequirementColor(
  used: readonly string[],
): RequirementColor {
  const uses = (c: RequirementColor) => used.filter((u) => u === c).length;
  let best: RequirementColor = REQUIREMENT_COLORS[0];
  for (const color of REQUIREMENT_COLORS) {
    if (uses(color) < uses(best)) best = color;
  }
  return best;
}
