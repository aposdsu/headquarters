// Which words the blog's editor opens with: the post's, or newer ones this tab knows.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BlogFields } from "../../lib/blog.ts";
import {
  forgetWords,
  keepWords,
  newerWords,
  wordsLanded,
} from "../../lib/blog-words.ts";

const words = (title: string) => ({ title }) as BlogFields;
const at = (seconds: number) =>
  new Date(Date.UTC(2027, 1, 12, 17, 0, seconds)).toISOString();
const ms = (seconds: number) => Date.parse(at(seconds));

const left = (title: string, typed: number, after: number, late = false) =>
  keepWords("me", "post", {
    fields: words(title),
    typedAt: ms(typed),
    landed: null,
    after: at(after),
    late,
  });
const landed = (title: string, typed: number, when: number) =>
  wordsLanded("me", "post", {
    fields: words(title),
    typedAt: ms(typed),
    landed: at(when),
  });
/** The title the editor takes over a post saved at `savedAt`, if any. */
const taken = (savedAt: number, member = "me", post = "post") =>
  newerWords(member, post, at(savedAt))?.fields.title;

beforeEach(() => {
  vi.stubGlobal(
    "sessionStorage",
    Object.defineProperties({} as Record<string, string>, {
      getItem: {
        value(this: Record<string, string>, k: string) {
          return this[k] ?? null;
        },
      },
      setItem: {
        value(this: Record<string, string>, k: string, v: string) {
          this[k] = v;
        },
      },
      removeItem: {
        value(this: Record<string, string>, k: string) {
          delete this[k];
        },
      },
    }),
  );
});

describe("words whose save wasn't answered", () => {
  it("win over the post as it was, and stay until something newer", () => {
    left("mine", 5, 1);
    expect(taken(1)).toBe("mine");
    expect(taken(1)).toBe("mine");
    expect(taken(1, "someone else")).toBeUndefined();
    expect(taken(1, "me", "another post")).toBeUndefined();
  });

  it("give way to any newer save, soon or much later", () => {
    left("mine", 5, 1);
    left("mine", 5, 1);
    expect(taken(6)).toBeUndefined();
    expect(taken(50)).toBeUndefined();
  });

  it("win over this tab's own earlier save that landed late, but not over one well after", () => {
    left("mine", 5, 1, true);
    expect(taken(6)).toBe("mine");
    expect(taken(50)).toBeUndefined();
  });

  it("aren't replaced when an earlier save is answered late", () => {
    left("mine", 5, 1);
    landed("earlier", 3, 6);
    expect(taken(6)).toBe("mine");
    expect(taken(7)).toBeUndefined();
  });
});

describe("words the server has", () => {
  it("win over a page read or built from before them, and no other", () => {
    left("mine", 5, 1);
    landed("mine", 5, 6);
    expect(taken(1)).toBe("mine");
    expect(taken(6)).toBeUndefined();
    expect(taken(9)).toBeUndefined();
  });

  it("aren't replaced by an older answer", () => {
    landed("newer", 5, 6);
    landed("older", 3, 4);
    expect(taken(1)).toBe("newer");
  });
});

it("nothing stays after signing out", () => {
  sessionStorage.setItem("other", "kept");
  left("mine", 5, 1);
  forgetWords();
  expect(taken(1)).toBeUndefined();
  expect(sessionStorage.getItem("other")).toBe("kept");
});

it("a browser without storage is fine", () => {
  vi.stubGlobal("sessionStorage", undefined);
  left("mine", 5, 1);
  forgetWords();
  expect(taken(1)).toBeUndefined();
});
