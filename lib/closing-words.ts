import type { Kind } from "../server/requirements.ts";
import { formatDuration } from "./duration.ts";

// How the closing list writes credit, the same on the server and in the
// browser as the closer changes it.

export type CreditFor = { requirementId: string; amount: number };
export type RequirementWords = { id: string; name: string; kind: Kind };

/** An amount in its requirement's unit, as labels write it: "3h", "1". */
export function amountWords(kind: Kind, amount: number): string {
  return kind === "hours" ? formatDuration(amount) : String(amount);
}

/**
 * An extra under a person's name: "Chair · +1h" on the main requirement,
 * naming any other ("Chair · +1h, Fellowship +1"). Null when it gives
 * nothing.
 */
export function extraLine(
  label: string,
  rows: CreditFor[],
  mainRequirementId: string | null,
  requirements: RequirementWords[],
): string | null {
  const parts = rows.flatMap((r) => {
    const req = requirements.find((q) => q.id === r.requirementId);
    if (!req || r.amount <= 0) return [];
    const amount = `+${amountWords(req.kind, r.amount)}`;
    return r.requirementId === mainRequirementId
      ? amount
      : `${req.name} ${amount}`;
  });
  return parts.length ? `${label} · ${parts.join(", ")}` : null;
}

/** Who loses which credit: each requirement with what each member loses of it. */
function lostCredit(
  given: (CreditFor & { memberId: string })[],
  requirements: RequirementWords[],
) {
  const lost = requirements.flatMap((req) => {
    const amounts = new Map<string, number>();
    for (const g of given) {
      if (g.requirementId !== req.id || g.amount <= 0) continue;
      amounts.set(g.memberId, (amounts.get(g.memberId) ?? 0) + g.amount);
    }
    return amounts.size ? { req, amounts } : [];
  });
  if (!lost.length) return null;
  const members = new Set(lost.flatMap((l) => [...l.amounts.keys()]));
  const same = lost.every(
    ({ amounts }) =>
      amounts.size === members.size && new Set(amounts.values()).size === 1,
  );
  return { lost, members: members.size, same };
}

/**
 * Who loses which credit when an event is cancelled: "9 members lose Service 3h
 * and Fellowship 1.", or the requirements alone when they don't all lose the
 * same. Null when nobody has any to lose.
 */
export function lostCreditWords(
  given: (CreditFor & { memberId: string })[],
  requirements: RequirementWords[],
): string | null {
  const found = lostCredit(given, requirements);
  if (!found) return null;
  const { lost, members, same } = found;
  const words = new Intl.ListFormat("en", { type: "conjunction" }).format(
    lost.map(({ req, amounts }) =>
      same
        ? `${req.name} ${amountWords(req.kind, [...amounts.values()][0]!)}`
        : req.name,
    ),
  );
  return `${members === 1 ? "1 member loses" : `${members} members lose`} ${words}${same ? "" : " credit"}.`;
}

/**
 * What deleting a closed event takes back: how many members lose credit, and
 * under it "Service 3h, Fellowship 1" (the requirements alone when they don't
 * all lose the same). Null when nobody has any to lose.
 */
export function lostCreditRow(
  given: (CreditFor & { memberId: string })[],
  requirements: RequirementWords[],
): { members: number; words: string } | null {
  const found = lostCredit(given, requirements);
  if (!found) return null;
  return {
    members: found.members,
    words: found.lost
      .map(({ req, amounts }) =>
        found.same
          ? `${req.name} ${amountWords(req.kind, [...amounts.values()][0]!)}`
          : req.name,
      )
      .join(", "),
  };
}

/** Credit in words for a list of amounts: "Service 3h, Fellowship 1". */
export function creditWords(
  rows: CreditFor[],
  requirements: RequirementWords[],
): string {
  return rows
    .flatMap((r) => {
      const req = requirements.find((q) => q.id === r.requirementId);
      return req ? `${req.name} ${amountWords(req.kind, r.amount)}` : [];
    })
    .join(", ");
}

/** "You got Service 3h and Fellowship 1." */
export function gotWords(
  rows: CreditFor[],
  requirements: RequirementWords[],
): string {
  const words = rows.flatMap((r) => creditWords([r], requirements) || []);
  return `You got ${new Intl.ListFormat("en", { type: "conjunction" }).format(words)}.`;
}
