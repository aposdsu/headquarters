import type { PickerSetup } from "../../lib/google-picker.ts";
import { googleUrl, mocksPlayGoogle } from "./urls.ts";

/** The mock's one script, in place of Google's two. */
const MOCK_PICKER = "/test/mocks/picker";

/** What the browser needs to open Google's picker; null where HQ has no Google project. */
export function pickerSetup(): PickerSetup | null {
  const clientId = process.env.GOOGLE_INTERNAL_CLIENT_ID;
  if (!clientId) return null;
  return mocksPlayGoogle()
    ? { clientId, apiScript: MOCK_PICKER, signInScript: MOCK_PICKER }
    : {
        clientId,
        apiScript: googleUrl("https://apis.google.com/js/api.js"),
        signInScript: googleUrl("https://accounts.google.com/gsi/client"),
      };
}
