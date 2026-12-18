import { afterEach, describe, expect, it } from "vitest";
import { createTestDb } from "@/tests/support/db.ts";
import { members, sharedFiles } from "@/server/db/schema.ts";
import {
  listSharedFiles,
  sharedFileAdders,
  type FilesQuery,
} from "@/server/shared-files/list.ts";

const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (open.length) await open.pop()!();
});

const ANY: FilesQuery = {
  q: "",
  kind: "",
  by: "",
  status: "",
  sort: "added",
  dir: "desc",
};

async function world() {
  const t = await createTestDb();
  open.push(t.close);
  const person = async (first: string, last: string, preferred?: string) =>
    (
      await t.db
        .insert(members)
        .values({
          firstName: first,
          preferredFirstName: preferred ?? null,
          lastName: last,
          email: `${first}.${last}@example.test`.toLowerCase(),
        })
        .returning()
    )[0]!;
  let n = 0;
  const file = async (
    by: string,
    name: string,
    extra: Partial<typeof sharedFiles.$inferInsert> = {},
  ) => {
    n += 1;
    return (
      await t.db
        .insert(sharedFiles)
        .values({
          key: `key-${n}`,
          url: `https://example.org/${n}`,
          name,
          title: name,
          kind: "link",
          site: "example.org",
          addedByMemberId: by,
          slug: `file-${n}`,
          ...extra,
        })
        .returning()
    )[0]!;
  };
  return { db: t.db, person, file };
}

describe("sharedFileAdders", () => {
  it("lists each member who added files once, by name", async () => {
    const { db, person, file } = await world();
    const zoe = await person("Zoe", "Park");
    const ava = await person("Avalon", "Lin", "Ava");
    await person("Nobody", "Added");
    await file(zoe.id, "One");
    await file(zoe.id, "Two");
    await file(ava.id, "Three");

    expect(await sharedFileAdders(db)).toEqual([
      { id: ava.id, name: "Ava Lin" },
      { id: zoe.id, name: "Zoe Park" },
    ]);
  });
});

describe("listSharedFiles", () => {
  it("sorts by name, ignoring case, and filters by adder and status", async () => {
    const { db, person, file } = await world();
    const ava = await person("Ava", "Lin");
    const zoe = await person("Zoe", "Park");
    await file(ava.id, "banana");
    await file(zoe.id, "Apple", { unavailableAt: new Date() });
    await file(ava.id, "Cherry");

    const names = async (q: Partial<FilesQuery>) =>
      (await listSharedFiles(db, { ...ANY, ...q })).map((r) => r.name);
    expect(await names({ sort: "name", dir: "asc" })).toEqual([
      "Apple",
      "banana",
      "Cherry",
    ]);
    expect(await names({ sort: "name", dir: "desc" })).toEqual([
      "Cherry",
      "banana",
      "Apple",
    ]);
    expect(await names({ by: ava.id, sort: "name", dir: "asc" })).toEqual([
      "banana",
      "Cherry",
    ]);
    expect(await names({ status: "gone" })).toEqual(["Apple"]);
    expect(await names({ status: "opens", sort: "name", dir: "asc" })).toEqual([
      "banana",
      "Cherry",
    ]);
  });

  it("puts links after files with an update date, either way round", async () => {
    const { db, person, file } = await world();
    const ava = await person("Ava", "Lin");
    await file(ava.id, "A link");
    await file(ava.id, "Old", { fileModifiedAt: new Date("2027-01-02") });
    await file(ava.id, "New", { fileModifiedAt: new Date("2027-02-03") });

    const names = async (dir: "asc" | "desc") =>
      (await listSharedFiles(db, { ...ANY, sort: "updated", dir })).map(
        (r) => r.name,
      );
    expect(await names("desc")).toEqual(["New", "Old", "A link"]);
    expect(await names("asc")).toEqual(["Old", "New", "A link"]);
  });

  it("searches names, titles and sites without treating % or _ as wildcards", async () => {
    const { db, person, file } = await world();
    const ava = await person("Ava", "Lin");
    await file(ava.id, "100% done");
    await file(ava.id, "Rush week", {
      title: "Fall schedule",
      site: "canva.com",
    });

    const names = async (q: string) =>
      (await listSharedFiles(db, { ...ANY, q, sort: "name", dir: "asc" })).map(
        (r) => r.name,
      );
    expect(await names("%")).toEqual(["100% done"]);
    expect(await names("fall")).toEqual(["Rush week"]);
    expect(await names("canva")).toEqual(["Rush week"]);
    expect(await names("_")).toEqual([]);
  });
});
