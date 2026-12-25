import { staticAppName } from "@/lib/reading-page";
import { SavedName, SavedTabTitle } from "./saved-name";

// The app's saved name on a page made in advance, such as the sign-in page.
// The page stays static and never wakes the database: it's built with the
// name from when the app was built, and the browser then reads the saved name
// from the install manifest, which comes from the look in the shared cache.

/** The saved name. */
export function SavedAppName() {
  return <SavedName fallback={staticAppName()} />;
}

/** The browser tab's title, with the saved name after `before`. */
export function SavedTitle({ before }: { before: string }) {
  return <SavedTabTitle before={before} fallback={staticAppName()} />;
}
