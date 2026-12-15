// Manage requirements' forms and Term select need JavaScript, so say so
// instead of letting a save or a term change do nothing (agency:system-design).
// Placeholder copy, after Settings' notice.
export function NeedsJavaScript() {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        Manage requirements needs JavaScript. Turn it on in your browser to
        change terms or make changes.
      </p>
    </noscript>
  );
}
