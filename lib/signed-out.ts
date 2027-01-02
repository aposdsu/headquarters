// Actions answer "not-signed-in" when the session ended while a page was
// open. Every save goes through within15s (lib/within-15s.ts), which tells the page
// here, so no form has to recognise that answer itself.

/** What was refused: a file, a copy to the clipboard, a code, or anything else. */
export type Refused = "download" | "copy" | "check" | "save";

type Listener = {
  /** A request was refused because nobody is signed in. */
  signedOut?: (refused: Refused) => void;
  /** Something was saved. */
  saved?: () => void;
};

const listeners = new Set<Listener>();

/** Hears about every save's answer; returns a function that stops listening. */
export function onSaveAnswers(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Tells the page nobody is signed in any more. */
export function reportSignedOut(refused: Refused = "save") {
  for (const listener of [...listeners]) listener.signedOut?.(refused);
}

/** Whether an action refused because nobody is signed in. */
export function isSignedOut(answer: unknown): boolean {
  return (
    typeof answer === "object" &&
    answer !== null &&
    "error" in answer &&
    answer.error === "not-signed-in"
  );
}

/** What a request is for, when it doesn't save the form. */
export type RequestKind = {
  /** It only reads something, or saves something other than the form. */
  read?: boolean;
  /** It makes a file for the member to download. */
  download?: boolean;
  /** It fetches what a button copies to the clipboard. */
  copy?: boolean;
};

/** Tells the page what a request answered. */
export function reportAnswer(
  answer: unknown,
  { read = false, download = false, copy = false }: RequestKind = {},
) {
  if (isSignedOut(answer)) {
    return reportSignedOut(download ? "download" : copy ? "copy" : "save");
  }
  if (
    !read &&
    !download &&
    !copy &&
    typeof answer === "object" &&
    answer !== null &&
    "ok" in answer &&
    answer.ok === true
  ) {
    for (const listener of [...listeners]) listener.saved?.();
  }
}
