/** "Overdue", "Due soon" (7 days or fewer) or nothing, for a due date. */
export function dueLabel(
  dueOn: string | null,
  today: string,
): "Overdue" | "Due soon" | null {
  if (!dueOn) return null;
  if (dueOn < today) return "Overdue";
  const days =
    (Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
    86_400_000;
  return days <= 7 ? "Due soon" : null;
}

type Due = { dueOn: string | null; addedOn: string };

/** The day a charge is due: a fee with no due date is due the day it's added. */
export const dueDay = (c: Due) => c.dueOn ?? c.addedOn;

/** Whether it's a fee with no due date, on the day it's added. */
export const dueNow = (c: Due, today: string) => !c.dueOn && c.addedOn >= today;

/** A charge's due label. A late fee is overdue from the day it's added. */
export const chargeLabel = (c: Due & { kind: string }, today: string) =>
  c.kind === "late-fee" ? "Overdue" : dueLabel(dueDay(c), today);
