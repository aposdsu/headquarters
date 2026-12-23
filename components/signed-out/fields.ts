import { flushSync } from "react-dom";
import {
  hash,
  isSecretField,
  type KeptField,
  type KeptForm,
} from "@/lib/kept-forms";
import { plainText, samePlain as same } from "@/lib/plain-text";

// Reads what's typed in the page's forms and types it back, whichever form it
// is. Text fields, checkboxes, radio groups and switches are read and set on
// the page itself; HQ's own pickers say how through useKeptControl. Setting a
// field goes through its own change handler, as typing does, so the form's
// state follows.

export type Control = {
  /** Its name, when the page doesn't label the element itself. */
  label?: string;
  /**
   * A choice, unlike something typed or picked, may save as soon as it
   * changes when it isn't in a form with a Save button, so it's only kept
   * inside one.
   */
  choice?: boolean;
  get: () => unknown;
  set: (value: unknown) => void;
  /** Hears that what was sent, as `get` gave it, is what's saved now. */
  onSaved?: (sent: unknown) => void;
};

type Field = Control & { name: string; about?: string; element: Element };

const MARK = "data-kept-control";
/**
 * A field that only shows once something else has been chosen carries this
 * with what that is. What was typed comes back whenever it shows for the same
 * thing, and never for another.
 */
const ABOUT = "data-kept-about";
const controls = new WeakMap<Element, Control>();

/** Says how to read and set a picker the page's elements can't. */
export function registerControl(element: Element, control: Control) {
  controls.set(element, control);
  element.setAttribute(MARK, "");
}

const FIELDS = [
  `[${MARK}]`,
  "input",
  "textarea",
  "select",
  "[role=checkbox]",
  "[role=switch]",
  "[role=radiogroup]",
].join(",");

const SCOPES = "form, [role=dialog], [data-kept-scope]";

const NOT_TYPED = new Set([
  "hidden",
  "file",
  "submit",
  "button",
  "reset",
  "image",
  "search",
  "radio",
]);

const textOf = (element: Element | null) =>
  element?.textContent?.replace(/\s+/g, " ").trim() ?? "";

function labelledBy(element: Element): string {
  return (element.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => textOf(document.getElementById(id)))
    .join(" ");
}

function nameOf(element: Element): string {
  const label =
    element.id &&
    document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
  return (
    element.getAttribute("aria-label") ||
    labelledBy(element) ||
    (label && textOf(label)) ||
    textOf(element.closest("label")) ||
    element.getAttribute("placeholder") ||
    element.id
  );
}

/** Sets a native field as typing does: React hears the event it listens for. */
function type(
  field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: unknown,
) {
  // React replaces `value` on the element, so the browser's own setter is used.
  Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field) as object,
    "value",
  )?.set?.call(field, String(value));
  const event = field instanceof HTMLSelectElement ? "change" : "input";
  field.dispatchEvent(new Event(event, { bubbles: true }));
}

function controlOf(element: Element): Control | null {
  // A list's own rows, a picker's search box, and the hidden fields Radix adds
  // for a form.
  if (element.parentElement?.closest(`[${MARK}]`)) return null;
  const registered = controls.get(element);
  if (registered) return registered;
  if (element.getAttribute("aria-hidden") === "true") return null;

  const role = element.getAttribute("role");
  if (role === "checkbox" || role === "switch") {
    const get = () => element.getAttribute("aria-checked") === "true";
    return {
      choice: true,
      get,
      set: (value) => {
        if (get() !== value) (element as HTMLElement).click();
      },
    };
  }
  if (role === "radiogroup") {
    const radios = () => [
      ...element.querySelectorAll<HTMLButtonElement>("button[role=radio]"),
    ];
    return {
      choice: true,
      get: () =>
        radios().find((r) => r.getAttribute("aria-checked") === "true")
          ?.value ?? null,
      set: (value) =>
        radios()
          .find((r) => r.value === value)
          ?.click(),
    };
  }
  if (role === "combobox") return null;
  if (element instanceof HTMLSelectElement) {
    return {
      choice: true,
      get: () => element.value,
      set: (value) => type(element, value),
    };
  }
  if (element instanceof HTMLInputElement && element.type === "checkbox") {
    return {
      choice: true,
      get: () => element.checked,
      set: (value) => {
        if (element.checked !== value) element.click();
      },
    };
  }
  if (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !NOT_TYPED.has(element.type))
  ) {
    return {
      get: () => element.value,
      set: (value) => type(element, value),
    };
  }
  return null;
}

/** The form, or the dialog without one, that a field belongs to. */
export const scopeOf = (element: Element) =>
  element.closest<HTMLElement>(SCOPES);

const scopes = () => [...document.querySelectorAll<HTMLElement>(SCOPES)];

/**
 * A form's fields, named by their labels: "Name", then "Name 2" for a second.
 * Outside a form, the choices are left out, or are all there is with `choices`.
 */
function fieldsIn(scope: HTMLElement, choices = false): Field[] {
  const inForm = scope instanceof HTMLFormElement;
  const seen = new Map<string, number>();
  const fields: Field[] = [];
  for (const element of scope.querySelectorAll(FIELDS)) {
    if (scopeOf(element) !== scope) continue;
    // What it sets is kept with the page's own state.
    if (element.closest("[data-kept-with-page]")) continue;
    const control = controlOf(element);
    if (!control || (!!control.choice && !inForm) !== choices) continue;
    const label = control.label ?? nameOf(element);
    const secret = isSecretField({
      type: element.getAttribute("type") ?? "",
      autocomplete: element.getAttribute("autocomplete") ?? "",
      name: label,
      neverKept: element.hasAttribute("data-never-kept"),
    });
    if (secret) continue;
    const nth = (seen.get(label) ?? 0) + 1;
    seen.set(label, nth);
    fields.push({
      ...control,
      name: nth === 1 ? label : `${label} ${nth}`,
      about: element.getAttribute(ABOUT) ?? undefined,
      element,
    });
  }
  return fields;
}

const dialogOf = (scope: HTMLElement) => scope.closest("[role=dialog]");

/** What tells a form apart from the page's others. */
function idOf(scope: HTMLElement): string {
  const dialog = dialogOf(scope);
  return [
    dialog ? `dialog ${labelledBy(dialog)}` : "page",
    // React's and Radix's own ids differ from one visit to the next.
    /^(radix-|_r_|_R_|:)/.test(scope.id) ? "" : scope.id,
    scope.getAttribute("aria-label") ?? "",
  ].join("|");
}

/** The form's id, with its place among those that share it. */
function placedId(scope: HTMLElement): string {
  const id = idOf(scope);
  return `${id}|${scopes()
    .filter((s) => idOf(s) === id)
    .indexOf(scope)}`;
}

/** What a form held before the member changed anything. */
type Start = {
  values: Map<string, unknown>;
  /** Choices outside a form, which aren't kept but can be lost with a dialog. */
  choices: Map<string, unknown>;
  opened: string;
};
const starts = new WeakMap<HTMLElement, Start>();

/**
 * Kept fields a restored form hasn't shown yet: one that shows only once what
 * it's about is chosen again, or one in a part of the page that isn't ready.
 */
const late = new WeakMap<HTMLElement, KeptField[]>();

/** The last form sent, which may leave the page for an "Are you sure?" step. */
let sent: {
  scope: HTMLElement;
  start: Start;
  values: string;
  changes: KeptForm | null;
} | null = null;

const valuesOf = (scope: HTMLElement) =>
  plainText(fieldsIn(scope).map((f) => [f.name, f.get()]));

const opening = (scope: HTMLElement) =>
  starts.get(scope)?.opened ?? hash(valuesOf(scope));

/**
 * Notes a form's values as the member first reaches it, and those of fields
 * that appeared since, so only what they change is ever kept.
 */
export function noteStart(scope: HTMLElement) {
  let start = starts.get(scope);
  if (!start) {
    // Back from the "Are you sure?" step, the form still holds what was typed.
    start =
      sent && !sent.scope.isConnected && sent.values === valuesOf(scope)
        ? sent.start
        : { values: new Map(), choices: new Map(), opened: opening(scope) };
    starts.set(scope, start);
  }
  for (const field of fieldsIn(scope)) {
    if (!start.values.has(field.name)) {
      start.values.set(field.name, field.get());
    }
  }
  for (const field of fieldsIn(scope, true)) {
    if (!start.choices.has(field.name)) {
      start.choices.set(field.name, field.get());
    }
  }
}

/** Says what a field held before it was changed, such as after a save. */
export function setStart(scope: HTMLElement, name: string, value: unknown) {
  noteStart(scope);
  starts.get(scope)!.values.set(name, value);
}

function changesIn(scope: HTMLElement): KeptForm | null {
  const start = starts.get(scope);
  if (!start) return null;
  const fields = fieldsIn(scope)
    .map(({ name, about, get }): KeptField => ({ name, about, value: get() }))
    .filter(
      ({ name, value }) =>
        start.values.has(name) && !same(start.values.get(name), value),
    )
    .concat(late.get(scope) ?? []);
  if (fields.length === 0) return null;
  return {
    id: placedId(scope),
    opened: dialogOf(scope) ? start.opened : null,
    fields,
  };
}

/** Whether the form differs from how it was before anything was typed. */
export const isChanged = (scope: HTMLElement) => changesIn(scope) !== null;

/** Whether anything typed or chosen in this dialog differs from how it opened. */
export function isDialogChanged(dialog: HTMLElement) {
  const before = starts.get(dialog)?.choices;
  return (
    [dialog, ...dialog.querySelectorAll("form")].some(isChanged) ||
    fieldsIn(dialog, true).some(
      ({ name, get }) => before?.has(name) && !same(before.get(name), get()),
    )
  );
}

/** Remembers a form as it's sent, in memory only. */
export function noteSent(scope: HTMLElement) {
  noteStart(scope);
  sent = {
    scope,
    start: starts.get(scope)!,
    values: valuesOf(scope),
    changes: changesIn(scope),
  };
}

export function forgetSent() {
  sent = null;
}

/** What a form held as its save was sent. */
export type Sending = { scope: HTMLElement; values: Map<string, unknown> };

/** The form that was just submitted, as it's being saved. */
export function sendingNow(): Sending | null {
  if (!sent?.scope.isConnected) return null;
  const { scope } = sent;
  return {
    scope,
    values: new Map(fieldsIn(scope).map((f) => [f.name, f.get()])),
  };
}

/**
 * Its save worked, so what was sent is what the form starts from now: a field
 * put back as it was before the save is a change again. Only for a save that
 * said it worked. One that was refused saved nothing, and one with no answer
 * may not have. `waiting` has the ids of fields that weren't saved, or of what's
 * around them.
 */
export function startFromSent({ scope, values }: Sending, waiting: string[]) {
  noteStart(scope);
  const start = starts.get(scope)!;
  const fields = fieldsIn(scope);
  const unsaved = new Set(
    fields
      .filter((f) =>
        waiting.some((id) => f.element.closest(`#${CSS.escape(id)}`)),
      )
      .map((f) => f.name),
  );
  for (const [name, value] of values) {
    if (!unsaved.has(name)) start.values.set(name, value);
  }
  for (const { name, onSaved } of fields) {
    if (values.has(name) && !unsaved.has(name)) onSaved?.(values.get(name));
  }
}

/** What the member changed in each of the page's forms. */
export function changedForms(): KeptForm[] {
  const forms = scopes()
    .map(changesIn)
    .filter((form) => form !== null);
  if (sent?.changes && !sent.scope.isConnected) forms.push(sent.changes);
  return forms;
}

/** React has taken over this element, so it hears the events set on it. */
const isLive = (element: Element) =>
  Object.keys(element).some((key) => key.startsWith("__reactProps$"));

/**
 * Types a kept form's values back once it's on the page; null while it isn't,
 * or while the dialog that's open is for another record.
 */
export function restoreForm(form: KeptForm): HTMLElement | null {
  const scope = scopes().find((s) => placedId(s) === form.id);
  if (!scope || !isLive(scope)) return null;
  if (form.opened !== null && opening(scope) !== form.opened) return null;
  noteStart(scope);
  // One field can show or change another, so later passes set what an earlier
  // one couldn't.
  for (let pass = 0; pass < 3; pass++) {
    let settled = true;
    for (const { name, about, value } of form.fields) {
      const field = fieldsIn(scope).find(
        (f) => f.name === name && f.about === about,
      );
      if (field && same(field.get(), value)) continue;
      settled = false;
      if (!field) continue;
      flushSync(() => field.set(value));
      noteStart(scope);
    }
    if (settled) break;
  }
  const shown = new Set(fieldsIn(scope).map((f) => f.name));
  late.set(
    scope,
    form.fields.filter((f) => !shown.has(f.name)),
  );
  return scope;
}

/**
 * Types back what a restored form had in fields that have shown since, each
 * once. One that shows for something else is forgotten.
 */
export function restoreLate(scope: HTMLElement) {
  const waiting = late.get(scope);
  if (!waiting?.length) return;
  const shown = new Set(fieldsIn(scope).map((f) => f.name));
  const found = waiting.filter((kept) => shown.has(kept.name));
  if (!found.length) return;
  late.set(
    scope,
    waiting.filter((kept) => !shown.has(kept.name)),
  );
  // What it opened with, so what's typed back counts as a change.
  noteStart(scope);
  for (const { name, about, value } of found) {
    // Looked up again each time: a date and its time are parts of one value,
    // and a field found before the other was set would put the old one back.
    const field = fieldsIn(scope).find(
      (f) => f.name === name && f.about === about,
    );
    if (field) flushSync(() => field.set(value));
  }
}

/** Whether an event means the member did something there, not only passed by. */
export function isTouch(event: Event): boolean {
  // Typing a form back sends events too.
  if (!event.isTrusted) return false;
  const { type } = event;
  // A finger or pen going down may be scrolling, which never comes up.
  if (type === "pointerdown" || type === "pointerup") {
    const mouse = (event as PointerEvent).pointerType === "mouse";
    return mouse === (type === "pointerdown");
  }
  if (type === "keydown") {
    return !["Tab", "Shift"].includes((event as KeyboardEvent).key);
  }
  return true;
}

/**
 * The member has touched the page at `target`, so from now on a field can show
 * because of what they chose, for something else. In a restored form that's
 * around it, what's ready by now is typed back first. After that only a field
 * that says what it's about still can be.
 */
export function touchForms(restored: HTMLElement[], target: Element) {
  for (const scope of restored) {
    if (!(dialogOf(scope) ?? scope).contains(target)) continue;
    restoreLate(scope);
    const waiting = late.get(scope)?.filter((f) => f.about !== undefined);
    if (waiting) late.set(scope, waiting);
  }
}

/** Forgets what restored forms haven't shown, once they're saved or left. */
export function dropLate(restored: HTMLElement[]) {
  for (const scope of restored) late.delete(scope);
}
