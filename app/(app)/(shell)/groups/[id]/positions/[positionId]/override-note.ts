const listed = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Up to this many admins are named. */
const NAMED = 3;

/**
 * What an override would change, before it's added. Taking a permission away
 * beats every other way a holder has it, except being an admin.
 */
export function overrideNote({
  position,
  holderCount,
  admins,
  permission,
  effect,
  givenBy,
}: {
  position: string;
  holderCount: number;
  /** The holders who are admins, by name. */
  admins: string[];
  /** Its label, such as "Suggest events (they're approved first)". */
  permission: string;
  effect: "add" | "take-away";
  /** Whose role gives it to the position now, if any. */
  givenBy?: string;
}): string {
  const words = permission.replace(/\s*\([^)]*\)/g, "");
  const action = words.charAt(0).toLowerCase() + words.slice(1);
  const next = `This stays for whoever holds ${position} next, until someone removes it.`;
  const holders = `${position}'s ${holderCount} ${holderCount === 1 ? "holder" : "holders"}`;
  const says = (what: string) => `${what} ${next}`;
  if (holderCount === 0) {
    return says(`Nobody holds ${position} now, so nothing changes yet.`);
  }
  if (effect === "add") return says(`${holders} will be able to ${action}.`);
  if (admins.length === holderCount) {
    return says(
      `${holders} ${holderCount === 1 ? "is an admin" : "are admins"}, so they can still ${action}.`,
    );
  }
  const losing = holderCount - admins.length;
  const cannot = `${admins.length ? `${losing} of ` : ""}${holders} won't be able to ${action}${
    givenBy ? `, even though ${givenBy}'s role gives it` : ""
  }.`;
  if (!admins.length) return says(cannot);
  const who = admins.length > NAMED ? `${admins.length}` : listed(admins);
  return says(
    `${cannot} ${who} still can, as ${admins.length === 1 ? "an admin" : "admins"}.`,
  );
}
