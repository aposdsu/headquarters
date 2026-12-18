import type { EditedBudget } from "./budget-dialog";

/** "Chair, executive board and 2 more". */
export function seenBy(b: EditedBudget): string {
  const people = b.groupIds.length + b.memberIds.length;
  const parts = [
    b.holdersCanSee &&
      (b.kind === "group" ? "the chair" : `whoever holds ${b.name}`),
    b.execBoardCanSee && "the executive board",
    people > 0 && `${people} more`,
  ].filter(Boolean) as string[];
  // Placeholder copy, not yet worded by the designer.
  if (!parts.length) return "nobody else";
  return parts.length === 1
    ? parts[0]!
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
