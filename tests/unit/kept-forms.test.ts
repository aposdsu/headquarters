import { describe, expect, it } from "vitest";
import {
  dropExpired,
  dropKept,
  hash,
  isSecretField,
  KEPT_FOR_MS,
  keepForms,
  readKept,
  type KeptForm,
} from "@/lib/kept-forms";

/** The browser's sessionStorage, as far as kept forms use it. */
function storage() {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const forms: KeptForm[] = [
  {
    id: "page|general|0",
    opened: null,
    fields: [{ name: "Name", value: "Psi" }],
  },
];

describe("a kept copy", () => {
  it("comes back on its own page, for the member who typed it", () => {
    const store = storage();
    keepForms(store, "/settings?tab=a", "alex", forms);
    expect(readKept(store, "/settings?tab=a", "alex")).toEqual(forms);
    // Still there for a reload, until the form is saved or left.
    expect(readKept(store, "/settings?tab=a", "alex")).toEqual(forms);
  });

  it("is dropped, not shown, when someone else signs in", () => {
    const store = storage();
    keepForms(store, "/settings", "alex", forms);
    expect(readKept(store, "/settings", "sam")).toEqual([]);
    expect(store.length).toBe(0);
  });

  it("is dropped after half an hour", () => {
    const store = storage();
    keepForms(store, "/settings", "alex", forms, 0);
    expect(readKept(store, "/settings", "alex", KEPT_FOR_MS - 1)).toEqual(
      forms,
    );
    expect(readKept(store, "/settings", "alex", KEPT_FOR_MS)).toEqual([]);
    expect(store.length).toBe(0);
  });

  it("replaces an earlier one, and nothing typed keeps nothing", () => {
    const store = storage();
    keepForms(store, "/settings", "alex", forms);
    keepForms(store, "/events/new", "alex", forms);
    expect(store.length).toBe(1);
    keepForms(store, "/events/new", "alex", []);
    expect(store.length).toBe(0);
  });

  it("is dropped when it can't be read", () => {
    const store = storage();
    keepForms(store, "/settings", "alex", forms);
    store.setItem(store.key(0)!, "{");
    expect(readKept(store, "/settings", "alex")).toEqual([]);
    expect(store.length).toBe(0);
  });
});

describe("dropKept", () => {
  it("leaves the page signing in goes back to, and other storage", () => {
    const store = storage();
    store.setItem("hq:other", "1");
    keepForms(store, "/settings", "alex", forms);
    dropKept(store, "/settings");
    expect(store.length).toBe(2);
    dropKept(store, "/");
    expect(store.key(0)).toBe("hq:other");
    expect(store.length).toBe(1);
  });

  it("drops that page's copy too once it's too old", () => {
    const store = storage();
    keepForms(store, "/settings", "alex", forms, 0);
    dropKept(store, "/settings", KEPT_FOR_MS);
    expect(store.length).toBe(0);
  });
});

describe("dropExpired", () => {
  it("drops a copy that's too old, and says when the next one will be", () => {
    const store = storage();
    store.setItem("hq:other", "1");
    keepForms(store, "/settings", "alex", forms, 0);
    expect(dropExpired(store, 1000)).toBe(KEPT_FOR_MS - 1000);
    expect(store.length).toBe(2);
    expect(dropExpired(store, KEPT_FOR_MS)).toBeNull();
    expect(store.key(0)).toBe("hq:other");
    expect(store.length).toBe(1);
  });

  it("drops one it can't read", () => {
    const store = storage();
    keepForms(store, "/settings", "alex", forms);
    store.setItem(store.key(0)!, "{");
    expect(dropExpired(store)).toBeNull();
    expect(store.length).toBe(0);
  });
});

describe("isSecretField", () => {
  const field = {
    type: "text",
    autocomplete: "",
    name: "Name",
    neverKept: false,
  };

  it.each([
    ["a password", { type: "password" }],
    ["a password being shown", { autocomplete: "new-password" }],
    ["a password known by its label", { name: "Current password" }],
    ["a sign-in code", { autocomplete: "one-time-code" }],
    ["a card number", { autocomplete: "billing cc-number" }],
    ["a backup code", { name: "Backup code" }],
    ["a field that says so", { neverKept: true }],
  ])("is true for %s", (_, change) => {
    expect(isSecretField({ ...field, ...change })).toBe(true);
  });

  it("is false for other fields, a check-in code included", () => {
    expect(isSecretField(field)).toBe(false);
    expect(isSecretField({ ...field, autocomplete: "off", name: "Code" })).toBe(
      false,
    );
  });
});

it("hashes the same text the same way, and other text differently", () => {
  expect(hash("Service hours")).toBe(hash("Service hours"));
  expect(hash("Service hours")).not.toBe(hash("Service hour"));
});
