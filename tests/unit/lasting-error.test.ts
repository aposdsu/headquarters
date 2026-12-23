import { expect, it, vi } from "vitest";
import { lastingError } from "../../lib/lasting-error";

const screen = vi.hoisted(() => ({ next: 0, messages: new Map() }));
vi.mock("sonner", () => ({
  toast: {
    error: (message: string) => {
      screen.messages.set(++screen.next, message);
      return screen.next;
    },
    dismiss: (id?: number) => {
      if (id === undefined) screen.messages.clear();
      else screen.messages.delete(id);
    },
  },
}));

it("clears its own message when the next try starts, and raises a new one if that fails", () => {
  screen.messages.set("other", "Something else");
  const failed = lastingError("Couldn't save. Try again.");
  // Nothing of its own yet, so nothing goes.
  failed.clear();
  expect([...screen.messages.keys()]).toEqual(["other"]);

  failed.show();
  expect([...screen.messages.keys()]).toEqual(["other", 1]);
  failed.clear();
  expect([...screen.messages.keys()]).toEqual(["other"]);
  failed.show();
  expect([...screen.messages.keys()]).toEqual(["other", 2]);
});
