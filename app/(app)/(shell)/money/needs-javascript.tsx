// Money's dialogs, menus, filters and the dues form need JavaScript, so say
// so instead of letting a save do nothing.
// Placeholder copy, after Events' notice.
export function NeedsJavaScript() {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        Money needs JavaScript. Turn it on in your browser to record payments,
        add fees or set dues.
      </p>
    </noscript>
  );
}
