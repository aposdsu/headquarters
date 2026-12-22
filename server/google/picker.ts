import type { PickerSetup } from "../../lib/google-picker.ts";
import { googleUrl } from "./urls.ts";

/** What the browser needs to open Google's picker; null where HQ has no Google project. */
export function pickerSetup(): PickerSetup | null {
  const clientId = process.env.GOOGLE_INTERNAL_CLIENT_ID;
  return clientId
    ? {
        clientId,
        apiScript: googleUrl("https://apis.google.com/js/api.js"),
        signInScript: googleUrl("https://accounts.google.com/gsi/client"),
      }
    : null;
}
