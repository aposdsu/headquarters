// The tree and its forms need JavaScript, so say so instead of letting a tap or
// a save do nothing. Placeholder copy, after Settings' notice.
export function NeedsJavaScript() {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        The family tree needs JavaScript. Turn it on in your browser to move
        around the tree or make changes.
      </p>
    </noscript>
  );
}
