// The latest words a tab keeps for each post, while their saves are answered.
import { beforeEach, expect, it, vi } from "vitest";
import type { BlogFields } from "../../lib/blog.ts";
import {
  forgetWords,
  keepWords,
  readWords,
  wordsLanded,
} from "../../lib/blog-words.ts";

const words = (title: string, saveId: string, saves: string[] = []) => ({
  fields: { title } as BlogFields,
  base: { savedAt: null, saves },
  saveId,
});
const leave = (title: string, saveId: string) =>
  keepWords("me", "post", { ...words(title, saveId), landed: null });
const land = (
  title: string,
  saveId: string,
  landed: string,
  saves?: string[],
) =>
  wordsLanded("me", "post", {
    ...words(title, saveId, saves),
    landed,
  });
const title = () => readWords("me", "post")?.fields.title;

beforeEach(() => {
  const hidden = (value: unknown) => ({ value });
  type Store = Record<string, string>;
  vi.stubGlobal(
    "sessionStorage",
    Object.defineProperties({} as Store, {
      getItem: hidden(function (this: Store, k: string) {
        return this[k] ?? null;
      }),
      setItem: hidden(function (this: Store, k: string, v: string) {
        this[k] = v;
      }),
      removeItem: hidden(function (this: Store, k: string) {
        delete this[k];
      }),
    }),
  );
});

it("words left unsaved stay when an earlier save is answered late", () => {
  leave("mine", "b");
  land("earlier", "a", "2027-02-12T17:00:05.000Z");
  expect(title()).toBe("mine");
  expect(readWords("me", "post")?.landed).toBeNull();
});

it("their own answer, or a later save's, replaces them", () => {
  leave("mine", "b");
  land("mine", "b", "2027-02-12T17:00:05.000Z");
  expect(readWords("me", "post")?.landed).toBe("2027-02-12T17:00:05.000Z");
  leave("next", "c");
  land("after that", "d", "2027-02-12T17:00:09.000Z", ["c", "d"]);
  expect(title()).toBe("after that");
});

it("an older answer never replaces a newer one", () => {
  land("newer", "b", "2027-02-12T17:00:09.000Z");
  land("older", "a", "2027-02-12T17:00:05.000Z");
  expect(title()).toBe("newer");
});

it("another member or post has its own, and signing out clears them all", () => {
  sessionStorage.setItem("other", "kept");
  leave("mine", "a");
  expect(readWords("you", "post")).toBeNull();
  expect(readWords("me", "another")).toBeNull();
  forgetWords();
  expect(title()).toBeUndefined();
  expect(sessionStorage.getItem("other")).toBe("kept");
});

it("a browser without storage is fine", () => {
  vi.stubGlobal("sessionStorage", undefined);
  leave("mine", "a");
  forgetWords();
  expect(title()).toBeUndefined();
});
