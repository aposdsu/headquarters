import { POPUPS_SHOWN_KEY } from "./announcements";
import { dropDrafts } from "./drafts";
import { dropKept } from "./kept-forms";

let leaving = false;

// Browsers run these listeners in the order they were added, capturing or not,
// so this one is added as the page loads, ahead of any form's.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (event) => {
    if (leaving) event.stopImmediatePropagation();
    leaving = false;
  });
}

/** Opens another page without a form's "unsaved changes" question first. */
export function leaveFor(go: () => void) {
  leaving = true;
  go();
}

// Written and removed at once: only the event it causes in other tabs matters.
const SIGNED_OUT_KEY = "hq:signed-out";

/**
 * Deletes what a member typed and didn't send from this browser, and tells
 * HQ's other tabs. Call it once a sign-out has worked, then load a page in
 * full: Next keeps recent pages in the document with what was typed in them,
 * and Back would show it.
 */
export function forgetTyped() {
  forget();
  try {
    localStorage.setItem(SIGNED_OUT_KEY, String(Date.now()));
    localStorage.removeItem(SIGNED_OUT_KEY);
  } catch {
    // Storage is full or turned off: other tabs find out on their next save.
  }
}

/**
 * Runs `leave` when the member signs out in another tab. A form still open
 * here would show what they typed, and store its draft again on an edit.
 */
export function onSignOutElsewhere(leave: () => void): () => void {
  const listen = (event: StorageEvent) => {
    if (event.key !== SIGNED_OUT_KEY || event.newValue === null) return;
    // This tab's own sessionStorage, and a draft stored since.
    forget();
    leaveFor(leave);
  };
  window.addEventListener("storage", listen);
  return () => window.removeEventListener("storage", listen);
}

let forgotten = false;

/**
 * Whether the member signed out while this page was open. A page saves its
 * last words as it closes, and must not store them again after that.
 */
export const hasSignedOut = () => forgotten;

function forget() {
  forgotten = true;
  try {
    dropDrafts(localStorage);
    dropDrafts(sessionStorage);
    dropKept(sessionStorage);
    // The next sign-in is a new visit, so the news window may open again.
    sessionStorage.removeItem(POPUPS_SHOWN_KEY);
  } catch {
    // Storage is turned off, so nothing was kept.
  }
}
