// Choosing an account type for an audience always brings the types that build
// on it. How a form, a picker and a row say so.

/** An account type and what it builds on. */
export type OfferedType = {
  id: string;
  plural: string;
  /** The types it builds on, nearest first. */
  chain: string[];
};

/** "A, B and C", or "A, B, C and 2 more" past three. */
export function listed(names: readonly string[]): string {
  if (names.length > 3) {
    return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  }
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    : (names[0] ?? "");
}

/** The types that build on one, however far down, by name in `types`' order. */
export const builtOn = (types: readonly OfferedType[], id: string): string[] =>
  types.filter((t) => t.chain.includes(id)).map((t) => t.plural);

/** The chosen types that already bring this one with them, by name. */
export const includedWith = (
  types: readonly OfferedType[],
  chosen: readonly string[],
  type: OfferedType,
): string[] =>
  types
    .filter((t) => chosen.includes(t.id) && type.chain.includes(t.id))
    .map((t) => t.plural);

/** The line under a type's checkbox: how many it covers and who that includes, or what brings it. */
export function typeLine(
  types: readonly OfferedType[],
  chosen: readonly string[],
  type: OfferedType & { count: number },
): string {
  const with_ = includedWith(types, chosen, type);
  if (with_.length) return `Included with ${listed(with_)}`;
  const count = type.count
    ? `${type.count} ${type.count === 1 ? "member" : "members"}`
    : "No members";
  const builders = builtOn(types, type.id);
  return builders.length ? `${count}, includes ${listed(builders)}` : count;
}

/**
 * The chosen types' names, then those of the types they bring, both in
 * `types`' order. One that another chosen type brings counts as brought.
 */
export function reachedTypes(
  types: readonly OfferedType[],
  chosen: readonly string[],
): { chosen: string[]; brought: string[] } {
  const brings = (t: OfferedType) => t.chain.some((id) => chosen.includes(id));
  return {
    chosen: types
      .filter((t) => chosen.includes(t.id) && !brings(t))
      .map((t) => t.plural),
    brought: types.filter(brings).map((t) => t.plural),
  };
}
