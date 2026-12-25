import { POPUPS_SHOWN_KEY } from "./announcements";
import { dropDrafts, dropOwnDrafts, SYSTEM_ADMIN_OWNER } from "./drafts";
import { dropKept } from "./kept-forms";
import { forgetTyped as forgetTypedMessages } from "./messages/drafts";
import { forgetSkinTone } from "./messages/skin-tone";
import { forgetWindow } from "./messages/window";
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
// Each login has its own, so signing out of one leaves the other's tabs alone.
const SIGNED_OUT_KEY = "hq:signed-out";
const SYSTEM_SIGNED_OUT_KEY = "hq:system-signed-out";

export type Login = "member" | "system";

/**
 * Leaves nothing of the member's in this browser: what they typed and didn't
 * send, their email kept for a page about passwords, their live connection to
 * messages, the skin tone they chose for emoji, the ID that joins their visits,
 * and its push subscription. None can fail in a way that stops the others. Call it once a sign-out has worked, then
 * load a page in full: Next keeps recent pages in the document with what was
 * typed in them, and Back would show it.
 */
export async function forgetMember() {
  // First, in case the tab is closed while the browser lets go of push.
  forgetTyped();
  await dropPushSubscription();
  // Again, for a draft that a form still open here stored meanwhile.
  forgetTyped();
}

/**
 * What `forgetMember` does for a system admin: deletes what they typed and
 * didn't send, and tells HQ's other tabs. A member's drafts, push and visits
 * in this browser stay, since the member may still be signed in.
 */
export function forgetSystemAdmin() {
  forgetSystemTyped();
  tell(SYSTEM_SIGNED_OUT_KEY);
}

function forgetSystemTyped() {
  try {
    dropOwnDrafts(localStorage, SYSTEM_ADMIN_OWNER);
    dropOwnDrafts(sessionStorage, SYSTEM_ADMIN_OWNER);
    dropKept(sessionStorage);
  } catch {
    // Storage is turned off, so nothing was kept.
  }
}

/** Deletes what was typed, and tells HQ's other tabs. */
function forgetTyped() {
  forget();
  tell(SIGNED_OUT_KEY);
}

function tell(key: string) {
  try {
    localStorage.setItem(key, String(Date.now()));
    localStorage.removeItem(key);
  } catch {
    // Storage is full or turned off: other tabs find out on their next save.
  }
}

/**
 * Runs `leave` when whoever this page is for signs out in another tab: the
 * member, or for a system admin's page, a system admin. A form still open here
 * would show what they typed, and store its draft again on an edit. Signing
 * out of the other login leaves this page as it is.
 */
export function onSignOutElsewhere(
  leave: () => void,
  login: Login = "member",
): () => void {
  const key = login === "system" ? SYSTEM_SIGNED_OUT_KEY : SIGNED_OUT_KEY;
  const listen = (event: StorageEvent) => {
    if (event.key !== key || event.newValue === null) return;
    // This tab's own sessionStorage, and a draft stored since.
    if (login === "system") forgetSystemTyped();
    else forget();
    leaveFor(leave);
  };
  window.addEventListener("storage", listen);
  return () => window.removeEventListener("storage", listen);
}

const isSignOut = (event: StorageEvent) =>
  event.key === SIGNED_OUT_KEY && event.newValue !== null;

const stops = new Set<() => void>();

/**
 * Runs `stop` as soon as the member signs out, in this tab or another of this
 * browser's, for what mustn't go on until the next page loads, such as a live
 * connection. It can run more than once.
 */
export function onSignOut(stop: () => void): () => void {
  const listen = (event: StorageEvent) => {
    // Deletes what this tab kept, and runs `stop` with the others.
    if (isSignOut(event)) forget();
  };
  stops.add(stop);
  window.addEventListener("storage", listen);
  return () => {
    stops.delete(stop);
    window.removeEventListener("storage", listen);
  };
}

let forgotten = false;

/**
 * Whether the member signed out while this page was open. A page saves its
 * last words as it closes, and must not store them again after that.
 */
export const hasSignedOut = () => forgotten;

function forget() {
  forgotten = true;
  // First, so nothing that arrives or is saved now is kept after this.
  for (const stop of [...stops]) {
    try {
      stop();
    } catch (error) {
      // What was typed still has to go.
      window.reportError(error);
    }
  }
  try {
    // A system admin's are theirs to sign out of.
    dropDrafts(localStorage, SYSTEM_ADMIN_OWNER);
    forgetSkinTone(localStorage);
    dropDrafts(sessionStorage, SYSTEM_ADMIN_OWNER);
    dropKept(sessionStorage);
    forgetTypedMessages(sessionStorage);
    forgetWindow(sessionStorage);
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
