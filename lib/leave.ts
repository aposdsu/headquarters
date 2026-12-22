import { POPUPS_SHOWN_KEY } from "./announcements";
import { dropDrafts } from "./drafts";
import { dropKept } from "./kept-forms";

/** Opens another page without a form's "unsaved changes" question first. */
export function leaveFor(go: () => void) {
  window.addEventListener(
    "beforeunload",
    (event) => event.stopImmediatePropagation(),
    { capture: true, once: true },
  );
  go();
}

/**
 * Deletes what a member typed and didn't send from this browser. Call it once
 * a sign-out has worked, then load a page in full: Next keeps recent pages in
 * the document with what was typed in them, and Back would show it.
 */
export function forgetTyped() {
  try {
    dropDrafts(localStorage);
    dropKept(sessionStorage);
    // The next sign-in is a new visit, so the news window may open again.
    sessionStorage.removeItem(POPUPS_SHOWN_KEY);
  } catch {
    // Storage is turned off, so nothing was kept.
  }
}
