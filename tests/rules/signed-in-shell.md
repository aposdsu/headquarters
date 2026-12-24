# Signed in shell

- Signed-in shell: the tests use the menu names "Requirements" (route `/tasks`), "Manage requirements" and "Membership", and there is no More tab on phones (the app bar's "Open menu" opens the drawer). Shared helpers are in `acceptance/shell-helpers.ts`.
- Wide tables: a table too wide for its box scrolls inside it, and the page around it never scrolls sideways, words only screen readers hear included. A new page with a wide table is added to the list in `acceptance/shell-wide-tables.spec.ts`.
- Keyboard focus: no fixed or sticky bar may cover a focused control (`acceptance/shell-keyboard-focus.spec.ts` measures what is painted), since a keyboard user would lose their place; a new bar or sticky row on a long page gets a case there.
- Keyboard focus: a list that opens under a field and closes when the field loses focus is never a Tab stop of its own (Chrome makes a scrolling one a stop), or focus lands nowhere.
- Keyboard focus: moving among a bar's own controls never scrolls the page (the room kept clear for the bars must not apply to what is inside them), or the reader loses their place.
- Keyboard focus: a control reached by keyboard in something that scrolls sideways is wholly in sight, at both edges, because the browser leaves one cut off once a small part of it shows; a click never scrolls it, or what's under the pointer moves.
- Errors in dialogs: an error raised while a dialog or sheet is open is looked for in it (`dialog.getByRole("alert")`), not in the toasts, because a dialog shows its own errors so no toast comes up over its buttons; it goes when the dialog is closed or a button is pressed, so there's nothing to dismiss. An error whose work closes the dialog, and every success and info message, is still a toast.
