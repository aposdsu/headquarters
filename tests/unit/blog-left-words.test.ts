// Which words the editor opens with after someone left it before a save landed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetLeftWords,
  keepLeftWords,
  leftWordsLanded,
  takeLeftWords,
} from "../../app/(app)/(shell)/blog/editor/left-words.ts";
import type { BlogFields } from "../../lib/blog.ts";

const fields = { title: "Newer words" } as BlogFields;
const T1 = "2027-02-12T17:00:00.000Z";
const T2 = "2027-02-12T17:00:05.000Z";
const T3 = "2027-02-12T17:00:09.000Z";

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

describe("words left in the editor", () => {
  it("come back once when the post was read before their save landed", () => {
    keepLeftWords("a", { fields, after: T1, landed: null });
    expect(takeLeftWords("b", T1)).toBeNull();
    expect(takeLeftWords("a", T1)).toEqual(fields);
    expect(takeLeftWords("a", T1)).toBeNull();
  });

  it("come back when the save landed only after the post was read", () => {
    keepLeftWords("a", { fields, after: T1, landed: null });
    leftWordsLanded("a", JSON.stringify(fields), T2);
    expect(takeLeftWords("a", T1)).toEqual(fields);
  });

  it("give way to the post once it has them, or something newer", () => {
    keepLeftWords("a", { fields, after: T1, landed: null });
    expect(takeLeftWords("a", T2)).toBeNull();
    keepLeftWords("a", { fields, after: null, landed: null });
    leftWordsLanded("a", JSON.stringify(fields), T2);
    expect(takeLeftWords("a", T3)).toBeNull();
  });

  it("come back when an earlier save may have landed without an answer", () => {
    keepLeftWords("a", { fields, after: null, landed: null });
    leftWordsLanded("a", '{"title":"Earlier words"}', T2);
    expect(takeLeftWords("a", T2)).toEqual(fields);
  });

  it("are dropped once forgotten, and a browser without storage is fine", () => {
    keepLeftWords("a", { fields, after: T1, landed: null });
    forgetLeftWords("a");
    expect(takeLeftWords("a", T1)).toBeNull();
    vi.stubGlobal("sessionStorage", undefined);
    keepLeftWords("a", { fields, after: T1, landed: null });
    expect(takeLeftWords("a", T1)).toBeNull();
  });
});
