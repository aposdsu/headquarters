/** Both import pages read the chosen file in the browser. */
export function ImportNeedsJavaScript() {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        Importing needs JavaScript. Turn it on in your browser to add or update
        members from a spreadsheet.
      </p>
    </noscript>
  );
}
