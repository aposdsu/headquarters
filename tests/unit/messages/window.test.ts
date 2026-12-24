import { expect, it, vi } from "vitest";
import {
  CLOSED_WINDOW,
  createWindowState,
  forgetWindow,
  stepBack,
} from "@/lib/messages/window";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

it("comes back as it was left after the page loads again, on the chat and not its page", () => {
  const store = memoryStorage();
  createWindowState("me", () => store).change({
    open: true,
    chatId: "chat-1",
    about: true,
  });
  expect(createWindowState("me", () => store).get()).toEqual({
    open: true,
    chatId: "chat-1",
    about: false,
  });
});

it("stays closed for someone else, after signing out, and for a copy it can't read", () => {
  const store = memoryStorage();
  createWindowState("me", () => store).change({ open: true, chatId: "chat-1" });
  expect(createWindowState("other", () => store).get()).toEqual(CLOSED_WINDOW);
  forgetWindow(store);
  expect(createWindowState("me", () => store).get()).toEqual(CLOSED_WINDOW);
  const broken = { ...memoryStorage(), getItem: () => "{" };
  expect(createWindowState("me", () => broken).get()).toEqual(CLOSED_WINDOW);
});

it("works without storage, answers the same state until it changes, and says when it does", () => {
  const kept = createWindowState("me", () => null);
  const tell = vi.fn();
  const stop = kept.subscribe(tell);
  expect(kept.get()).toBe(kept.get());
  kept.change({ open: true });
  expect(kept.get().open).toBe(true);
  stop();
  kept.change({ open: false });
  expect(tell).toHaveBeenCalledTimes(1);
});

it("goes back from the chat's page to the chat to the list, and then has nowhere to go", () => {
  const chat = stepBack({ chatId: "chat-1", about: true })!;
  expect(chat).toEqual({ chatId: "chat-1", about: false });
  const list = stepBack(chat)!;
  expect(list).toEqual({ chatId: null, about: false });
  expect(stepBack(list)).toBeNull();
});
