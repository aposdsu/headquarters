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
