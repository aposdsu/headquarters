// The event form, its editor and Volunteer to chair need JavaScript, so say
// so instead of letting a save do nothing or lose what was typed.
// Placeholder copy, after Manage requirements' notice.
export function NeedsJavaScript() {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        Events need JavaScript. Turn it on in your browser to create, change or
        chair an event.
      </p>
    </noscript>
  );
}
