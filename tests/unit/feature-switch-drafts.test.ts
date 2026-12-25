import { describe, expect, it } from "vitest";
import {
  differs,
  fromTo,
  saveLabel,
  stillToSave,
  withDraft,
  type SavedSwitch,
} from "@/app/(app)/system/feature-switches/board-words.ts";

const blog: SavedSwitch = {
  name: "blog",
  label: "Blog",
  state: "some",
  chosen: ["group:a", "member:b"],
};

describe("a change not saved yet", () => {
  it("differs only when it would change who sees the feature", () => {
    expect(
      differs(blog, { state: "some", chosen: ["member:b", "group:a"] }),
    ).toBe(false);
    expect(differs(blog, { state: "some", chosen: ["group:a"] })).toBe(true);
    expect(differs(blog, { state: "everyone", chosen: blog.chosen })).toBe(
      true,
    );
    const off = { ...blog, state: "off" as const };
    // Who's chosen doesn't matter while it stays off.
    expect(differs(off, { state: "off", chosen: [] })).toBe(false);
  });

  it("is dropped once it's set back to what's saved", () => {
    const changed = withDraft({}, blog, { state: "off", chosen: blog.chosen });
    expect(Object.keys(changed)).toEqual(["blog"]);
    expect(
      withDraft(changed, blog, { state: "some", chosen: blog.chosen }),
    ).toEqual({});
  });

  it("says what it changes from and to", () => {
    expect(fromTo(blog, { state: "everyone", chosen: [] })).toBe(
      "Some people to Everyone",
    );
  });

  it("counts what's left to save", () => {
    expect(saveLabel(1)).toBe("Save change");
    expect(saveLabel(3)).toBe("Save 3 changes");
    expect(stillToSave(0)).toBe("Nothing to save.");
    expect(stillToSave(2)).toBe("2 changes not saved.");
  });
});
