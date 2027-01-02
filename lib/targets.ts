// What each account type owes for a requirement, given the amounts set on
// some of them: a type with none of its own takes the amount of the type it
// builds on, and so on up; with none anywhere up its chain it doesn't owe it.
// Read the same way on the server and in the requirement form.

import type { Kind } from "../server/requirements.ts";
import { parseDuration } from "./duration.ts";

export const HOURS_ERROR = "Enter a length of time, like 1:30 or 1h 30m.";
export const COUNT_ERROR = "Enter a whole number, like 6.";
const PERCENT_ERROR = "Enter a percentage from 0 to 100.";
const NOTHING_REQUIRED =
  "This is a counter-only requirement now, so it has no required amount. Reload the page.";
// The biggest count an amount can be; hours are bounded by parseDuration.
const MAX_COUNT = 100_000;

export type TargetRow = {
  accountTypeId: string;
  /** What was set on this type, in the kind's unit; null when nothing was. */
  own: number | null;
  /** What its members owe: its own, else the nearest type up its chain with one; null when they don't owe it. */
  amount: number | null;
  /** The type the amount came from when it isn't the type's own. */
  fromAccountTypeId: string | null;
};

/**
 * Each type's target, given what's set on each type: its own, else the
 * nearest type up its chain with one. Stops if it meets a loop.
 */
export function resolveTargets(
  types: { id: string; buildsOnId: string | null }[],
  own: Map<string, number>,
): TargetRow[] {
  const byId = new Map(types.map((t) => [t.id, t]));
  return types.map((t) => {
    const seen = new Set<string>();
    let from: string | null = null;
    for (let at: string | null = t.id; at && !seen.has(at);) {
      seen.add(at);
      if (own.has(at)) {
        from = at;
        break;
      }
      at = byId.get(at)?.buildsOnId ?? null;
    }
    return {
      accountTypeId: t.id,
      own: own.get(t.id) ?? null,
      amount: from ? own.get(from)! : null,
      fromAccountTypeId: from && from !== t.id ? from : null,
    };
  });
}

/**
 * An amount typed for a target or an override, in the kind's unit: a duration
 * for hours, a whole number for a count, 0 to 100 for a percentage.
 * `typeName` names the account type in the hours message, as the form's
 * flash does.
 */
export function readAmount(
  kind: Kind,
  typed: string,
  typeName?: string,
): number | { error: string } {
  if (kind === "hours") {
    return (
      parseDuration(typed) ?? {
        error: typeName
          ? `Enter a length of time for ${typeName}, like 1:30 or 1h 30m.`
          : HOURS_ERROR,
      }
    );
  }
  if (kind === "counter") return { error: NOTHING_REQUIRED };
  if (!/^\d+$/.test(typed)) {
    return { error: kind === "percentage" ? PERCENT_ERROR : COUNT_ERROR };
  }
  const n = Number(typed);
  if (kind === "percentage" && n > 100) {
    return { error: PERCENT_ERROR };
  }
  if (n > MAX_COUNT) return { error: COUNT_ERROR };
  return n;
}

/**
 * The credit typed for a member, in the kind's unit: above zero, and a count
 * no higher than the most a count can be. Null when it can't be read. The
 * form and the action read it the same way.
 */
export function readCredit(kind: Kind, typed: string): number | null {
  const text = typed.trim();
  if (kind === "hours") return parseDuration(text) || null;
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return n > 0 && n <= MAX_COUNT ? n : null;
}
