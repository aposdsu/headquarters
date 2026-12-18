import { can, type Access } from "./permissions/check.ts";

// Who can close an event, and who can approve a close when the chapter asks
// for a second approval. Everything about closing asks these two.

/** The organiser, the event's chairs and anyone who can close events. */
export function canCloseEvent(
  access: Access,
  event: { organiserId: string | null; chairIds: string[] },
): boolean {
  return (
    event.organiserId === access.memberId ||
    event.chairIds.includes(access.memberId) ||
    can(access, "close-events")
  );
}

/**
 * The organiser and anyone who can close events, but never whoever closed it,
 * so a second person always looks. A chair can close an event but not
 * approve the close.
 */
export function canApproveClose(
  access: Access,
  event: { organiserId: string | null; closedById: string | null },
): boolean {
  if (event.closedById === access.memberId) return false;
  return event.organiserId === access.memberId || can(access, "close-events");
}
