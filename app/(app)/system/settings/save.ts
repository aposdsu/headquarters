import { toast } from "sonner";
import { couldnt, within15s } from "@/lib/utils";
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
  } catch (error) {
    // The form keeps what was typed either way.
    toast.error(couldnt("save", error));
    return { ok: false, errors: {} };
  }
  toast.error("Couldn't save. Try again.");
  return { ok: false, errors: {} };
}
