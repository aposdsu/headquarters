import { describe, expect, it } from "vitest";
import {
  PHONE_MOST,
  addressHref,
  filtersOn,
  parseAddress,
} from "@/server/shared-files/address";
import type { FileKind } from "@/server/shared-files/kinds";
import { pictureSrc } from "@/server/shared-files/picture-src";

const ID = "3f0c6b0e-0000-4000-8000-000000000001";

describe("the Shared files address", () => {
  it("starts on the newest added first, 50 rows, nothing filtered", () => {
    expect(parseAddress({})).toEqual({
      q: "",
      kind: "",
      by: "",
      status: "",
      sort: "added",
      dir: "desc",
      view: "",
      page: 1,
      size: 50,
      show: 50,
      file: "",
    });
  });

  it("runs names A to Z and dates newest first unless the address says otherwise", () => {
    expect(parseAddress({ sort: "name" }).dir).toBe("asc");
    expect(parseAddress({ sort: "updated" }).dir).toBe("desc");
    expect(parseAddress({ sort: "name", dir: "desc" }).dir).toBe("desc");
  });

  it("ignores what it doesn't know instead of failing", () => {
    const a = parseAddress({
      kind: "spreadsheet",
      by: "someone",
      status: "maybe",
      sort: "size",
      view: "tiles",
      page: "-4",
      size: "7",
      show: "999999",
    });
    expect(a).toMatchObject({
      kind: "",
      by: "",
      status: "",
      sort: "added",
      view: "",
      page: 1,
      size: 50,
      show: PHONE_MOST,
    });
  });

  it("writes only what differs from the start, and reads it back the same", () => {
    expect(addressHref("/files", {})).toBe("/files");
    const href = addressHref("/files", {
      q: "rush week",
      kind: "pdf",
      by: ID,
      status: "gone",
      sort: "name",
      view: "icons",
      page: 3,
      size: 25,
      file: "rush-week-schedule",
    });
    const params = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(params).toEqual({
      q: "rush week",
      kind: "pdf",
      by: ID,
      status: "gone",
      sort: "name",
      view: "icons",
      page: "3",
      size: "25",
      file: "rush-week-schedule",
    });
    expect(parseAddress(params)).toMatchObject({
      q: "rush week",
      kind: "pdf",
      by: ID,
      status: "gone",
      sort: "name",
      dir: "asc",
      view: "icons",
      page: 3,
      size: 25,
    });
  });

  it("keeps a reversed sort and a sort named without a direction apart", () => {
    expect(addressHref("/files", { sort: "name" })).toBe("/files?sort=name");
    expect(addressHref("/files", { sort: "name", dir: "desc" })).toBe(
      "/files?sort=name&dir=desc",
    );
    expect(addressHref("/files", { sort: "added", dir: "asc" })).toBe(
      "/files?dir=asc",
    );
  });

  it("counts the filters that are on", () => {
    expect(filtersOn({ kind: "", by: "", status: "" })).toBe(0);
    expect(filtersOn({ kind: "pdf", by: ID, status: "" })).toBe(2);
  });
});

describe("a shared file's picture address", () => {
  const file = {
    id: ID,
    kind: "file" as FileKind,
    driveFileId: null,
    hasPicture: false,
  };

  it("asks for a picture only where one can exist", () => {
    expect(pictureSrc({ ...file, driveFileId: "abc" }, "thumbnail")).toContain(
      `id=${ID}&size=thumbnail`,
    );
    expect(pictureSrc({ ...file, kind: "image" }, "full")).toContain(
      "size=full",
    );
    expect(pictureSrc({ ...file, kind: "page" }, "thumbnail")).not.toBeNull();
    expect(pictureSrc({ ...file, kind: "pdf" }, "thumbnail")).toBeNull();
    expect(
      pictureSrc({ ...file, kind: "pdf", hasPicture: true }, "thumbnail"),
    ).not.toBeNull();
    expect(pictureSrc(file, "thumbnail")).toBeNull();
  });
});
