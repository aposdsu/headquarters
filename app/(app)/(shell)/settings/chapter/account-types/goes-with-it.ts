import type { GivenToType } from "@/server/account-types";

/** Up to this many are named. */
const NAMED = 3;

function row(one: string, names: string[]): string[] {
  if (!names.length) return [];
  const more = names.length - NAMED;
  return [
    `${names.length} ${one}${names.length === 1 ? "" : one.endsWith("ch") ? "es" : "s"}: ${names.slice(0, NAMED).join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
  ];
}

/** What goes with an account type when it's deleted: "2 roles: Host, Blog writer". */
export const goesWithIt = (given: GivenToType | undefined): string[] =>
  given
    ? [...row("role", given.roles), ...row("feature switch", given.switches)]
    : [];
