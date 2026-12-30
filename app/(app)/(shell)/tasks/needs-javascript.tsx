// Ticking tasks off, the task form, Sort and Who's done need JavaScript, so
// say so instead of letting a tick or a save do nothing.
export function NeedsJavaScript() {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        This page needs JavaScript. Turn it on in your browser.
      </p>
    </noscript>
  );
}
