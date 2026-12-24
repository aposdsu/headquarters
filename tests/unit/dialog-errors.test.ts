import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  addPlace,
  clearError,
  dialogErrorIds,
  dismissError,
  noticeError,
  raiseError,
  type RaisedError,
} from "@/lib/dialog-errors.ts";

// Where an error goes: into the dialog that's open, or a toast.

let removes: (() => void)[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  for (const remove of removes) remove();
  removes = [];
  vi.useRealTimers();
});

function dialog() {
  const it = {
    open: true,
    shown: null as RaisedError | null,
    place: {
      isOpen: (): boolean => it.open,
      show: (error: RaisedError | null) => void (it.shown = error),
    },
    remove: () => {},
  };
  it.remove = addPlace(it.place);
  removes.push(it.remove);
  return it;
}
const toasts = vi.fn((message: unknown, options?: { id?: unknown }) => {
  return options?.id ?? "toast";
});
const raise = (message: string, options?: Parameters<typeof toast.error>[1]) =>
  raiseError(message, options, toasts as unknown as typeof toast.error);
beforeEach(() => toasts.mockClear());

it("is a toast at once while no dialog is open", () => {
  expect(raise("Couldn't save.")).toBe("toast");
  expect(toasts).toHaveBeenCalledWith("Couldn't save.", undefined);
});

it("shows in the dialog opened last, and only there", () => {
  const under = dialog();
  const over = dialog();
  raise("Couldn't save.");
  vi.runAllTimers();
  expect(over.shown?.message).toBe("Couldn't save.");
  expect(under.shown).toBeNull();
  expect(toasts).not.toHaveBeenCalled();
});

it("is a toast when the dialog closes with the work that raised it", () => {
  const it = dialog();
  raise("Your first try did go through.");
  it.open = false;
  vi.runAllTimers();
  expect(it.shown).toBeNull();
  expect(toasts).toHaveBeenCalledOnce();
});

it("becomes a toast, with the same id, when its dialog goes by itself, and not once they've pressed something", () => {
  const goes = dialog();
  const id = raise("The file wasn't attached.");
  vi.runAllTimers();
  expect(goes.shown?.id).toBe(id);
  goes.remove();
  expect(toasts).toHaveBeenCalledWith("The file wasn't attached.", { id });

  toasts.mockClear();
  const closed = dialog();
  raise("Couldn't save.");
  vi.runAllTimers();
  noticeError(closed.place);
  closed.remove();
  expect(toasts).not.toHaveBeenCalled();
});

it("goes when it's dismissed, shown or not yet, and when they try again", () => {
  const it = dialog();
  dismissError(raise("One"));
  vi.runAllTimers();
  expect(it.shown).toBeNull();

  const id = raise("Two");
  expect(dialogErrorIds()).toEqual([id]);
  vi.runAllTimers();
  expect(dialogErrorIds()).toEqual([id]);
  dismissError(id);
  expect(it.shown).toBeNull();

  raise("Three");
  vi.runAllTimers();
  clearError(it.place);
  expect(it.shown).toBeNull();
  expect(dialogErrorIds()).toEqual([]);
  // A second failure is a new one, so it's read out again.
  const again = raise("Three");
  vi.runAllTimers();
  expect(it.shown?.id).toBe(again);
});

it("keeps its button", () => {
  const it = dialog();
  const open = vi.fn();
  raise("Not everything was saved.", {
    action: { label: "View", onClick: open },
  });
  vi.runAllTimers();
  expect(it.shown?.action?.label).toBe("View");
  it.shown!.action!.onClick();
  expect(open).toHaveBeenCalled();
});

it("has a place in every dialog built on the library's own", () => {
  const files = execFileSync(
    "git",
    ["grep", "-l", "--untracked", "Dialog as", "--", "app", "components"],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n");
  const without = files.filter((file) => {
    const text = readFileSync(file, "utf8");
    const name = /\bDialog as (\w+)[^}]*\} from "radix-ui"/.exec(text)?.[1];
    return (
      name &&
      text.includes(`<${name}.Content`) &&
      !text.includes("<DialogError")
    );
  });
  expect(without, "add a <DialogError /> above its body").toEqual([]);
});
