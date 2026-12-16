import { toast } from "sonner";
import { within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";

/** Saves a settings form: the toast, and the fields' errors when refused. */
export async function saveSettings(
  action: Promise<ActionResult<void>>,
): Promise<{ ok: boolean; errors: Record<string, string> }> {
  try {
    const result = await within15s(action);
    if (result.ok) {
      toast.success("Saved.");
      return { ok: true, errors: {} };
    }
    if (result.error === "invalid-input") {
      return {
        ok: false,
        errors: Object.fromEntries(
          Object.entries(result.fieldErrors).map(([field, [message]]) => [
            field,
            message,
          ]),
        ),
      };
    }
  } catch {
    // Falls through to the toast; the form keeps what was typed.
  }
  // Placeholder copy, not yet worded by the designer.
  toast.error("Couldn't save. Try again.");
  return { ok: false, errors: {} };
}
