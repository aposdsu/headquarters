/** Who holds a position someone else changed, under its picker. */
export function heldNow(names: string[]): string {
  if (!names.length) return "Nobody holds it now.";
  if (names.length === 1) return `${names[0]} holds it now.`;
  const shown = names.length > 3 ? names.slice(0, 2) : names.slice(0, -1);
  const last = names.length > 3 ? `${names.length - 2} more` : names.at(-1);
  return `${shown.join(", ")} and ${last} hold it now.`;
}

/** Up to this many are named at the top of the page. */
export const NAMED = 3;

type Part = string | { positionId: string; name: string };

/** What to do about the positions someone else changed, with each one's name to link. */
export function whatToCheck(
  changed: { positionId: string; name: string }[],
): Part[] {
  const kept = "What you chose is still here. Check ";
  const again = ", then save again.";
  if (changed.length > NAMED) {
    return [`${kept}the ${changed.length} positions marked below${again}`];
  }
  return [
    kept,
    ...changed.flatMap((p, i): Part[] =>
      i === 0 ? [p] : [i === changed.length - 1 ? " and " : ", ", p],
    ),
    again,
  ];
}
