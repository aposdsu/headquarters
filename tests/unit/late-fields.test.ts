import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  dropLate,
  isChanged,
  noteStart,
  registerControl,
  restoreForm,
  restoreLate,
  touchForms,
} from "@/components/signed-out/fields";
import type { KeptField } from "@/lib/kept-forms";

// Just enough of a page for a form whose fields say how they're read and set:
// one can register after what was kept has been put back, as a list does when
// that part of the page takes longer to become interactive.

class FakeElement {
  id = "";
  parentElement = null;
  attributes = new Map<string, string>();
  form?: FakeForm;
  constructor(form?: FakeForm) {
    this.form = form;
  }
  getAttribute = (name: string) => this.attributes.get(name) ?? null;
  hasAttribute = (name: string) => this.attributes.has(name);
  setAttribute = (name: string, value: string) =>
    void this.attributes.set(name, value);
  closest = (selector: string): unknown =>
    selector.startsWith("form") ? (this.form ?? this) : null;
}
class FakeForm extends FakeElement {
  id = "the-form";
  isConnected = true;
  __reactProps$ = {};
  fields: FakeElement[] = [];
  querySelectorAll = () => this.fields;
  contains = (element: unknown) =>
    element === this || this.fields.includes(element as FakeElement);
}

let form: FakeForm;
beforeEach(() => {
  form = new FakeForm();
  for (const name of [
    "HTMLInputElement",
    "HTMLSelectElement",
    "HTMLTextAreaElement",
  ]) {
    vi.stubGlobal(name, class {});
  }
  vi.stubGlobal("HTMLFormElement", FakeForm);
  vi.stubGlobal("document", {
    querySelectorAll: () => [form],
    querySelector: () => null,
  });
});
afterEach(() => vi.unstubAllGlobals());

const scope = () => form as unknown as HTMLFormElement;

/** A field that's on the page and registered, holding `value`. */
function field(label: string, value: string, about?: string) {
  const element = new FakeElement(form);
  if (about) element.setAttribute("data-kept-about", about);
  const state = { value, element: element as unknown as Element };
  registerControl(state.element, {
    label,
    get: () => state.value,
    set: (kept) => void (state.value = kept as string),
  });
  form.fields.push(element);
  return state;
}

const restore = (...fields: KeptField[]) =>
  restoreForm({ id: "page|the-form||0", opened: null, fields });
const TITLE = { name: "Title", value: "Typed title" };
const LINKED = { name: "Linked events", value: "Typed list" };

it("puts back a field that registers after the rest of its form was", () => {
  const title = field("Title", "Saved title");
  expect(restore(TITLE, LINKED)).toBe(form);
  expect(title.value).toBe("Typed title");

  const linked = field("Linked events", "Saved list");
  restoreLate(scope());
  expect(linked.value).toBe("Typed list");
  expect(isChanged(scope())).toBe(true);
});

it("puts it back only once, so a later change of the member's stays", () => {
  restore(LINKED);
  const linked = field("Linked events", "Saved list");
  restoreLate(scope());
  linked.value = "Changed since";
  restoreLate(scope());
  expect(linked.value).toBe("Changed since");
});

it("puts back a field that's there by the time the member first touches the form", () => {
  const title = field("Title", "Saved title");
  restore(LINKED);
  const linked = field("Linked events", "Saved list");
  touchForms([scope()], title.element);
  expect(linked.value).toBe("Typed list");
});

it("leaves a field alone that first shows after the member touched the form", () => {
  const title = field("Title", "Saved title");
  restore(TITLE, LINKED);
  touchForms([scope()], title.element);
  // What they chose shows a field of the same name, for something else.
  const linked = field("Linked events", "Another list");
  restoreLate(scope());
  expect(linked.value).toBe("Another list");
});

it("still waits when they touch something outside the form", () => {
  restore(LINKED);
  touchForms([scope()], new FakeElement() as unknown as Element);
  const linked = field("Linked events", "Saved list");
  restoreLate(scope());
  expect(linked.value).toBe("Typed list");
});

it("puts a field that says what it's about back however late, and only for the same thing", () => {
  const name = { name: "Name", value: "Typed name", about: "a.pdf" };
  const title = field("Title", "Saved title");
  restore(name);
  touchForms([scope()], title.element);
  const same = field("Name", "a", "a.pdf");
  restoreLate(scope());
  expect(same.value).toBe("Typed name");

  form = new FakeForm();
  restore(name);
  const other = field("Name", "b", "b.pdf");
  restoreLate(scope());
  expect(other.value).toBe("b");
});

it("forgets what hasn't shown once the form is saved, dropped or left", () => {
  noteStart(scope());
  restore(LINKED, { name: "Name", value: "Typed name", about: "a.pdf" });
  expect(isChanged(scope())).toBe(true);
  dropLate([scope()]);
  expect(isChanged(scope())).toBe(false);
  const linked = field("Linked events", "Saved list");
  const name = field("Name", "a", "a.pdf");
  restoreLate(scope());
  expect([linked.value, name.value]).toEqual(["Saved list", "a"]);
});
