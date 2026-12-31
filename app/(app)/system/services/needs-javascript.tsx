// The numbers are read from the browser, and the account's Edit opens a
// dialog, so without JavaScript both stand still. Say so instead of leaving
// "Checking now." up for good.
export function NeedsJavaScript() {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        This page needs JavaScript. Turn it on in your browser.
      </p>
    </noscript>
  );
}
