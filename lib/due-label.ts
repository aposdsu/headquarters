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
