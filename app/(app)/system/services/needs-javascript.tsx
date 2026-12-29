// The numbers are read from the browser, and the account's Edit opens a
// dialog, so without JavaScript both stand still. Say so instead of leaving
// "Checking now." up for good. Placeholder words for the designer.
export function NeedsJavaScript({ editing = false }: { editing?: boolean }) {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        {editing
          ? "Reading a service and changing its account need JavaScript. Turn it on in your browser to see its numbers or change the account."
          : "Reading the services needs JavaScript. Turn it on in your browser to see their numbers."}
      </p>
    </noscript>
  );
}
