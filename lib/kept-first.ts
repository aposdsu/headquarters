import { toast } from "sonner";

/** What anyone is told when their second try differed from a first that went through. */
export const KEPT_FIRST =
  "Your first try did go through. What you changed after it wasn't saved.";

/**
 * Says so in place of the usual toast after making something new, when an
 * earlier try went through and only its answer was lost. Answers whether it
 * did. `open` is its button: "Edit" for someone who can edit it, "View" for a
 * page they aren't on already, and none otherwise.
 */
export function saidKeptFirst(
  result: { keptFirst?: true },
  open?: { label: "Edit" | "View"; onClick: () => void },
): boolean {
  if (!result.keptFirst) return false;
  toast.error(KEPT_FIRST, open && { action: open });
  return true;
}
