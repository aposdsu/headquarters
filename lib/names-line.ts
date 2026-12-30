/**
 * "Ana", "Ana and Ben", "Ana, Ben and Cal", and over three "Ana, Ben, Cal and
 * 2 more".
 */
export function namesLine(names: readonly string[]): string {
  if (names.length > 3) {
    return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  }
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
