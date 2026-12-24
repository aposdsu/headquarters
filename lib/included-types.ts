import { namesLine } from "./announcements.ts";

// Choosing an account type for an audience always brings the types that build
// on it. How a form, a picker and a row say so.

/** An account type and what it builds on. */
export type OfferedType = {
  id: string;
  plural: string;
  /** The types it builds on, nearest first. */
  chain: string[];
  /** Deleted since: it names an audience it was chosen for, and is never brought. */
  deleted?: boolean;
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

/**
 * Whether these are every type of current member: all there are but `former`,
 * each chosen or brought by one that was, and `former` neither. Never while HQ
 * can't tell which type is former members'.
 */
export function everyCurrentType(
  types: readonly OfferedType[],
  chosen: readonly string[],
  former: string | null,
): boolean {
  const live = types.filter((t) => !t.deleted);
  const isIn = (t: OfferedType) =>
    chosen.includes(t.id) || includedWith(types, chosen, t).length > 0;
  return (
    former !== null &&
    live.some((t) => t.id !== former) &&
    live.every((t) => isIn(t) === (t.id !== former))
  );
}

/** "84 members", then the types it brings, up to three by name. */
export const covering = (names: readonly string[], line: string) =>
  names.length ? `${line} · includes ${listed(names)}` : line;

/** What a picker says about each type: its lines, and what already brings it. */
export function pickedTypes<P extends { id: string; detail: string }>(
  options: readonly P[],
  types: readonly (OfferedType & { count: number })[],
  chosen: readonly string[],
): (P & { found?: string; note?: string; included?: string })[] {
  return options.map((option) => {
    const type = types.find((t) => t.id === option.id);
    if (!type) return option;
    const count = `${type.count} ${type.count === 1 ? "member" : "members"}`;
    const [first, ...rest] = builtOn(types, type.id);
    const with_ = includedWith(types, chosen, type);
    return {
      ...option,
      detail: `Account type · ${count}`,
      // One line that can't wrap, so only the first is named.
      found: first
        ? `${count} · includes ${first}${rest.length ? ` and ${rest.length} more` : ""}`
        : count,
      note: first && `Includes ${listed([first, ...rest])}`,
      included: with_.length ? `Included with ${listed(with_)}` : undefined,
    };
  });
}

/** Whether a chosen type brings others with it. */
export const bringsOthers = (
  types: readonly OfferedType[],
  chosen: readonly string[],
): boolean => types.some((t) => t.chain.some((id) => chosen.includes(id)));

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
 * Who an audience reaches, by name: the chosen types, then whatever else was
 * chosen, then the types those bring with them. One that another chosen type
 * brings counts as brought. Types are in `types`' order.
 */
export function reachedLine(
  types: readonly OfferedType[],
  chosen: readonly string[],
  others: readonly string[] = [],
): string {
  const brought = (t: OfferedType) =>
    !t.deleted && t.chain.some((id) => chosen.includes(id));
  return namesLine([
    ...types
      .filter((t) => chosen.includes(t.id) && !brought(t))
      .map((t) => t.plural),
    ...others,
    ...types.filter(brought).map((t) => t.plural),
  ]);
}
