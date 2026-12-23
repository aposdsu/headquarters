/**
 * Who has a position next term when nobody is named for it, so nobody fills it
 * by mistake: naming one person replaces them all.
 */
export function carriesOnLine(names: string[]): string {
  if (!names.length) return "Nobody carries on. It starts empty.";
  if (names.length === 1) {
    return `${names[0]} carries on unless you name someone.`;
  }
  const shown = names.length > 3 ? names.slice(0, 2) : names.slice(0, -1);
  const last =
    names.length > 3 ? `${names.length - 2} more` : names[names.length - 1];
  return `${shown.join(", ")} and ${last} carry on unless you name someone, who replaces them ${names.length === 2 ? "both" : "all"}.`;
}
