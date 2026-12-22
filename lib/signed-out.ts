// Actions answer "not-signed-in" when the session ended while a page was
// open. Every save goes through within15s (lib/utils.ts), which tells the page
// here, so no form has to recognise that answer itself.

type Listener = {
  /** A save was refused because nobody is signed in. */
  signedOut?: () => void;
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
export function reportSignedOut() {
  for (const listener of [...listeners]) listener.signedOut?.();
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

/** Tells the page what a save, or a `read` that doesn't save the form, answered. */
export function reportAnswer(
  answer: unknown,
  { read = false }: { read?: boolean } = {},
) {
  if (isSignedOut(answer)) return reportSignedOut();
  if (
    !read &&
    typeof answer === "object" &&
    answer !== null &&
    "ok" in answer &&
    answer.ok === true
  ) {
    for (const listener of [...listeners]) listener.saved?.();
  }
}
