// Ticking tasks off, the task form, Sort and Who's done need JavaScript, so
// say so instead of letting a tick or a save do nothing.
// Placeholder copy, after Manage requirements' notice.
export function NeedsJavaScript() {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        Tasks need JavaScript. Turn it on in your browser to tick off tasks or
        make changes.
      </p>
    </noscript>
  );
}
