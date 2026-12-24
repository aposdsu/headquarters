"use client";

import { toast } from "sonner";
import { Flash } from "@/components/ui/flash";

// Why an action refused a change as a whole, not one field of it: that it
// would leave nobody who can change permissions, say. Trying again can't work,
// so every screen shows the reason in place of "Couldn't … Try again.": a flash
// in a dialog, a toast after a button on a page.

type Result = { ok: boolean; fieldErrors?: Record<string, string[]> };

/** The reason, or null when the action gave none for the whole change. */
export const refusalOf = (result: Result): string | null =>
  result.fieldErrors?.[""]?.[0] ?? null;

/**
 * Why nothing more of this can be done today, or null: a limit for one day was
 * reached. The dialog shows it at the top and turns its button off.
 */
export const dayLimitOf = (result: Result): string | null =>
  result.fieldErrors?.today?.[0] ?? null;

/** The reason on its own lines in an error toast, or `failed` without one. */
export function toastRefusal(result: Result, failed: string) {
  toast.error(
    <span className="whitespace-pre-line">{refusalOf(result) ?? failed}</span>,
  );
}

/**
 * The reason in a dialog, above its buttons, or at the top of a form; nothing
 * while there's none. With an `id`, focus can be moved to it.
 */
export function RefusalFlash({
  children,
  className = "",
  id,
}: {
  children: string | null;
  className?: string;
  id?: string;
}) {
  return children ? (
    <Flash
      id={id}
      tabIndex={id ? -1 : undefined}
      variant="danger"
      className={`whitespace-pre-line ${className}`}
    >
      {children}
    </Flash>
  ) : null;
}
