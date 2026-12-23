import { POPUPS_SHOWN_KEY } from "./announcements";
import { dropDrafts } from "./drafts";
import { dropKept } from "./kept-forms";
import { forgetVisitor } from "./posthog";
import { dropPushSubscription } from "./push-device";
import { FORGOT_EMAIL_KEY, RESET_REQUIRED_EMAIL_KEY } from "./sign-in";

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
 * Leaves nothing of the member's in this browser: what they typed and didn't
 * send, their email kept for a page about passwords, the ID that joins their visits, and its push subscription. Neither can fail in a way that stops the
 * other. Call it once a sign-out has worked, then load a page in full: Next
 * keeps recent pages in the document with what was typed in them, and Back
 * would show it.
 */
export async function forgetMember() {
  // First, in case the tab is closed while the browser lets go of push.
  forgetTyped();
  await dropPushSubscription();
  // Again, for a draft that a form still open here stored meanwhile.
  forgetTyped();
}

/** Deletes what was typed, and tells HQ's other tabs. */
function forgetTyped() {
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
    sessionStorage.removeItem(FORGOT_EMAIL_KEY);
    sessionStorage.removeItem(RESET_REQUIRED_EMAIL_KEY);
  } catch {
    // Storage is turned off, so nothing was kept.
  }
  try {
    forgetVisitor();
  } catch {
    // The same. Signing out goes on without it.
  }
}
