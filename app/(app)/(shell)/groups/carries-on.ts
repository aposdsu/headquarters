/** Who has a position next term when nobody is named for it, so nobody fills it by mistake. */
export function carriesOnLine(names: string[]): string {
  if (!names.length) return "Nobody carries on. It starts empty.";
  const [last, ...rest] = names.toReversed();
  return rest.length
    ? `${rest.reverse().join(", ")} and ${last} carry on unless you name someone.`
    : `${last} carries on unless you name someone.`;
}
