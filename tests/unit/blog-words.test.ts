// The latest words a tab keeps for each post, while their saves are answered.
import { beforeEach, expect, it, vi } from "vitest";
import type { BlogFields } from "../../lib/blog.ts";
import { dropDrafts } from "../../lib/drafts.ts";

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

// Signing out is remembered until the page closes, so each test opens afresh.
let dropNewPost: typeof import("../../lib/blog-words.ts").dropNewPost;
let finishPost: typeof import("../../lib/blog-words.ts").finishPost;
let isFinished: typeof import("../../lib/blog-words.ts").isFinished;
let keepNewPost: typeof import("../../lib/blog-words.ts").keepNewPost;
let keepWords: typeof import("../../lib/blog-words.ts").keepWords;
let readWords: typeof import("../../lib/blog-words.ts").readWords;
let takeNewPost: typeof import("../../lib/blog-words.ts").takeNewPost;
let wordsLanded: typeof import("../../lib/blog-words.ts").wordsLanded;
let forgetMember: typeof import("../../lib/leave.ts").forgetMember;
beforeEach(async () => {
  vi.resetModules();
  ({
    dropNewPost,
    finishPost,
    isFinished,
    keepNewPost,
    keepWords,
    readWords,
    takeNewPost,
    wordsLanded,
  } = await import("../../lib/blog-words.ts"));
  ({ forgetMember } = await import("../../lib/leave.ts"));
  const hidden = (value: unknown) => ({ value });
  type Store = Record<string, string>;
  const store = () =>
    Object.defineProperties({} as Store, {
      length: {
        get(this: Store) {
          return Object.keys(this).length;
        },
      },
      key: hidden(function (this: Store, i: number) {
        return Object.keys(this)[i] ?? null;
      }),
      getItem: hidden(function (this: Store, k: string) {
        return this[k] ?? null;
      }),
      setItem: hidden(function (this: Store, k: string, v: string) {
        this[k] = v;
      }),
      removeItem: hidden(function (this: Store, k: string) {
        delete this[k];
      }),
    });
  vi.stubGlobal("localStorage", store());
  vi.stubGlobal("sessionStorage", store());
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

it("another member or post has its own", () => {
  leave("mine", "a");
  expect(readWords("you", "post")).toBeNull();
  expect(readWords("me", "another")).toBeNull();
});

it("someone else signing in clears a member's words, and signing out clears them all for good", async () => {
  sessionStorage.setItem("other", "kept");
  leave("mine", "a");
  keepNewPost("me", "post");
  dropDrafts(sessionStorage, "me");
  expect(title()).toBe("mine");
  dropDrafts(sessionStorage, "you");
  expect(title()).toBeUndefined();
  expect(takeNewPost("me")).toBeNull();

  leave("mine", "a");
  keepNewPost("me", "post");
  await forgetMember();
  // The editor saves once more as its page closes.
  leave("mine", "b");
  land("mine", "b", "2027-02-12T17:00:05.000Z");
  keepNewPost("me", "post");
  expect(title()).toBeUndefined();
  expect(takeNewPost("me")).toBeNull();
  expect(sessionStorage.getItem("other")).toBe("kept");
});

it("the next new post only takes up one that's still being written", () => {
  keepNewPost("me", "post");
  dropNewPost("me", "another");
  expect(takeNewPost("me")).toBe("post");

  keepNewPost("me", "post");
  leave("mine", "a");
  finishPost("me", "post");
  expect(takeNewPost("me")).toBeNull();
  expect(isFinished("me", "post")).toBe(true);
  expect(isFinished("me", "another")).toBe(false);
  expect(title()).toBe("mine");
  finishPost("me", "post", true);
  expect(title()).toBeUndefined();
});

it("a browser without storage is fine", () => {
  vi.stubGlobal("sessionStorage", undefined);
  leave("mine", "a");
  expect(title()).toBeUndefined();
});
