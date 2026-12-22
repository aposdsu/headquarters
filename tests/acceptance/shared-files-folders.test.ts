// Acceptance tests for folders in Shared files, server side. Vitest + PGlite. The
// screens are in shared-files-folders.spec.ts (Playwright).
//
// Folders are HQ's own grouping: nothing done to one changes anything in Drive or
// notifies anyone.
//
// The interface these tests build to (written before any code):
//   server/actions/shared-files.ts   (permission "manage-shared-files", feature switch "shared-files")
//     createSharedFolder(db, actor, { id?, parentId?, name })  -> data { id, slug, name }
//     renameSharedFolder(db, actor, { folderId, name })
//     moveSharedItem(db, actor, { fileId? | folderId?, toFolderId? })  exactly one of fileId and
//         folderId; no toFolderId moves it to the top level
//     removeSharedFolder(db, actor, { folderId })
//     addSharedFile takes folderId?
//   All four are audited under the id of the folder or file they act on. A second folder of the same
//   name in the same place, ignoring case, is refused with "There's already a folder called <name> here."
//   server/shared-files/list.ts
//     listSharedFiles(db, query)   query takes folderId: left out, every file wherever it is (other
//         pages read the list this way); null, the top level; an id, that folder. With a search or a
//         filter, null and an id also cover every folder inside. Each row has folderName (null at the
//         top level).
//     listSharedFolders(db, { folderId, sort, dir })   the folders directly in folderId (null: top
//         level), in the sort's order: { id, slug, name, fileCount, folderCount, updatedOn }. The counts
//         are what's directly in it; updatedOn ("Mar 14") is the newest change to anything in it,
//         however deep.
//     folderBySlug(db, slug)   { id, slug, name, path: [{ slug, name }, ...] } with path running from
//         the top-level folder down to this one, or null.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createFakeR2 } from "./support/fake-r2.ts";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
let pages: LinkPages;
beforeAll(async () => {
  pages = await startLinkPages();
});
afterAll(async () => {
  await pages.close();
});
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  process.env.APP_TEST_PAGES = "1";
  process.env.LINK_TEST_ADDRESS = pages.address;
});
const open: Opened[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  delete process.env.APP_TEST_PAGES;
  delete process.env.LINK_TEST_ADDRESS;
  try {
    (await load("@root/server/storage/client.ts")).resetStorage();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const NOBODY = "00000000-0000-4000-8000-000000000000";
const ANY = {
  q: "",
  kind: "",
  by: "",
  status: "",
  sort: "name",
  dir: "asc",
};

type Result = {
  ok: boolean;
  error?: string;
  fieldErrors?: Record<string, string[]>;
  data?: { id: string; slug: string; name: string };
};
type FolderRow = {
  id: string;
  slug: string;
  name: string;
  fileCount: number;
  folderCount: number;
  updatedOn: string | null;
};
type FileRow = { id: string; name: string; folderName: string | null };

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const { eq } = await load("drizzle-orm");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  // Grants count only in the term that includes today.
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const term = await insert(s.terms, {
    name: "This term",
    startsOn: day(-90),
    endsOn: day(90),
    isCurrent: true,
  });
  let n = 0;
  const member = async () => {
    n += 1;
    return insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
    });
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  await insert(s.featureSwitches, { name: "shared-files", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const fake = createFakeR2();
  (await load("@root/server/storage/client.ts")).setStorage(fake.storage);

  const officer = await grantedOnly("manage-shared-files");
  const who = { memberId: officer.id };
  const actions = await load("@root/server/actions/shared-files.ts");
  const list = await load("@root/server/shared-files/list.ts");

  const create = (input: object, as: object | null = who): Promise<Result> =>
    actions.createSharedFolder(db, as, input);
  const rename = (input: object, as: object | null = who): Promise<Result> =>
    actions.renameSharedFolder(db, as, input);
  const move = (input: object, as: object | null = who): Promise<Result> =>
    actions.moveSharedItem(db, as, input);
  const remove = (input: object, as: object | null = who): Promise<Result> =>
    actions.removeSharedFolder(db, as, input);

  /** A folder made through the action, which the test needs to work. */
  const folder = async (name: string, parentId?: string) => {
    const r = await create({ name, ...(parentId ? { parentId } : {}) });
    expect(r.ok, `make the folder ${name}: ${JSON.stringify(r)}`).toBe(true);
    return r.data!;
  };
  let fileNumber = 0;
  /** A file in the list, put there directly. */
  const file = async (name: string, over: Record<string, unknown> = {}) => {
    fileNumber += 1;
    return insert(s.sharedFiles, {
      key: `drive:file${fileNumber}`,
      url: `https://docs.google.com/document/d/file${fileNumber}/edit`,
      driveFileId: `file${fileNumber}`,
      name,
      title: name,
      kind: "doc",
      site: "docs.google.com",
      addedByMemberId: officer.id,
      addedAt: new Date("2026-02-01T20:00:00Z"),
      slug: `file-${fileNumber}`,
      ...over,
    });
  };

  const folderRows = async () =>
    (await db.select().from(s.sharedFileFolders)) as {
      id: string;
      name: string;
      parentId: string | null;
      slug: string;
    }[];
  const folderRow = async (id: string) =>
    (await folderRows()).find((f) => f.id === id);
  const fileRow = async (id: string) =>
    (
      await db.select().from(s.sharedFiles).where(eq(s.sharedFiles.id, id))
    )[0] as { id: string; folderId: string | null } | undefined;
  const audits = async () =>
    (await db.select().from(s.auditLog)) as {
      recordId: string;
      summary: string;
    }[];
  const notifications = async () =>
    ((await db.select().from(s.notifications)) as unknown[]).length;

  const files = async (query: object = {}) =>
    (await list.listSharedFiles(db, { ...ANY, ...query })) as FileRow[];
  const fileNames = async (query: object = {}) =>
    (await files(query)).map((f) => f.name);
  const folders = async (folderId: string | null, over: object = {}) =>
    (await list.listSharedFolders(db, {
      folderId,
      sort: "name",
      dir: "asc",
      ...over,
    })) as FolderRow[];

  return {
    db,
    s,
    eq,
    insert,
    member,
    grantedOnly,
    fake,
    officer,
    who,
    actions,
    list,
    create,
    rename,
    move,
    remove,
    folder,
    file,
    folderRows,
    folderRow,
    fileRow,
    audits,
    notifications,
    files,
    fileNames,
    folders,
  };
}

/** The refusal of a second folder of one name in one place, naming it. */
function expectTaken(r: Result, name: string) {
  expect(r.ok, JSON.stringify(r)).toBe(false);
  expect(r.error).toBe("invalid-input");
  expect(
    Object.values(r.fieldErrors!).flat().join(" ").toLowerCase(),
  ).toContain(`there's already a folder called ${name.toLowerCase()} here.`);
}

/** Every request to Google made from here on. A folder change must make none. */
function watchGoogle() {
  const spy = vi.spyOn(globalThis, "fetch");
  return () =>
    spy.mock.calls
      .map((call) => String((call[0] as Request).url ?? call[0]))
      .filter((url) => /google/i.test(url));
}

describe("Who may change folders in Shared files", () => {
  it("Confirm only 'manage shared files' may make, rename, move or remove a folder or move a file, and a refusal changes nothing", async () => {
    const w = await world();
    const a = await w.folder("Rush week");
    const b = await w.folder("Flyers");
    const f = await w.file("Schedule");
    const plain = await w.member();
    const other = await w.grantedOnly("post-announcements");
    const audits = (await w.audits()).length;
    for (const [as, error] of [
      [{ memberId: plain.id }, "forbidden"],
      [{ memberId: other.id }, "forbidden"],
      [null, "not-signed-in"],
    ] as const) {
      for (const r of [
        await w.create({ name: "Sneaky" }, as),
        await w.rename({ folderId: a.id, name: "Sneaky" }, as),
        await w.move({ folderId: b.id, toFolderId: a.id }, as),
        await w.move({ fileId: f.id, toFolderId: a.id }, as),
        await w.remove({ folderId: a.id }, as),
      ]) {
        expect(r.error).toBe(error);
      }
    }
    expect((await w.folderRows()).map((r) => r.name).sort()).toEqual([
      "Flyers",
      "Rush week",
    ]);
    expect((await w.folderRow(b.id))!.parentId).toBeNull();
    expect((await w.fileRow(f.id))!.folderId).toBeNull();
    expect((await w.audits()).length).toBe(audits);
  });

  it("Confirm the folder actions answer not found while the shared files switch is off, even for an admin", async () => {
    const w = await world();
    const a = await w.folder("Rush week");
    const f = await w.file("Schedule");
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(w.eq(w.s.featureSwitches.name, "shared-files"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    const as = { memberId: admin.id };
    for (const r of [
      await w.create({ name: "Nope" }, as),
      await w.rename({ folderId: a.id, name: "Nope" }, as),
      await w.move({ fileId: f.id, toFolderId: a.id }, as),
      await w.remove({ folderId: a.id }, as),
    ]) {
      expect(r.error).toBe("not-found");
    }
    expect((await w.folderRows()).map((r) => r.name)).toEqual(["Rush week"]);
  });
});

describe("Making a folder", () => {
  it("Confirm a folder is made at the top level or inside another, with its name trimmed, its name as its address and one audit entry", async () => {
    const w = await world();
    const before = (await w.audits()).length;
    const top = await w.folder("  Rush week  ");
    expect(top.name).toBe("Rush week");
    expect(top.slug).toBe("rush-week");
    expect((await w.folderRow(top.id))!.parentId).toBeNull();
    const entries = (await w.audits()).slice(before);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.recordId).toBe(top.id);

    const inside = await w.folder("Flyers", top.id);
    expect((await w.folderRow(inside.id))!.parentId).toBe(top.id);
    expect((await w.folders(null)).map((f) => f.name)).toEqual(["Rush week"]);
    expect((await w.folders(top.id)).map((f) => f.name)).toEqual(["Flyers"]);
  });

  it("Confirm a second folder of the same name in the same place is refused whatever its capitals, and the name is free anywhere else, with an address of its own", async () => {
    const w = await world();
    const top = await w.folder("Flyers");
    const rush = await w.folder("Rush week");
    for (const name of ["Flyers", "flyers", "  FLYERS "]) {
      expectTaken(await w.create({ name }), "Flyers");
    }
    const inside = await w.folder("Flyers", rush.id);
    expect(inside.slug).not.toBe(top.slug);
    expectTaken(
      await w.create({ name: "fLyErS", parentId: rush.id }),
      "Flyers",
    );
    const deeper = await w.folder("Flyers", inside.id);
    expect(new Set([top.slug, inside.slug, deeper.slug]).size).toBe(3);
    expect(await w.folderRows()).toHaveLength(4);
  });

  it("Confirm a folder named Manage doesn't take the address of Manage shared files", async () => {
    const w = await world();
    const folder = await w.folder("Manage");
    expect(folder.slug).not.toBe("manage");
  });

  it("Confirm a folder with an empty or too long name is refused with 'Give the folder a name.' for an empty one, a missing parent answers not found, and a form sent twice makes one folder", async () => {
    const w = await world();
    for (const name of ["", "   "]) {
      const r = await w.create({ name });
      expect(r.error, JSON.stringify(name)).toBe("invalid-input");
      expect(r.fieldErrors!.name).toContain("Give the folder a name.");
    }
    expect((await w.create({ name: "x".repeat(1000) })).error).toBe(
      "invalid-input",
    );
    expect((await w.create({ name: "Lost", parentId: NOBODY })).error).toBe(
      "not-found",
    );
    const id = "11111111-1111-4111-8111-111111111111";
    expect((await w.create({ id, name: "Once" })).ok).toBe(true);
    const again = await w.create({ id, name: "Once" });
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect((await w.folderRows()).map((r) => r.name)).toEqual(["Once"]);
  });
});

describe("Moving files and folders", () => {
  it("Confirm a file and a folder move into a folder and back to the top level, each with one audit entry and no call to Google or notification", async () => {
    const w = await world();
    const rush = await w.folder("Rush week");
    const flyers = await w.folder("Flyers");
    const f = await w.file("Schedule");
    const inFlyers = await w.file("Poster", { folderId: flyers.id });
    const notifications = await w.notifications();
    const google = watchGoogle();

    for (const [input, id] of [
      [{ fileId: f.id }, f.id],
      [{ folderId: flyers.id }, flyers.id],
    ] as const) {
      const before = (await w.audits()).length;
      const r = await w.move({ ...input, toFolderId: rush.id });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const entries = (await w.audits()).slice(before);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.recordId).toBe(id);
    }
    expect((await w.fileRow(f.id))!.folderId).toBe(rush.id);
    expect((await w.folderRow(flyers.id))!.parentId).toBe(rush.id);
    // What a moved folder holds goes with it.
    expect((await w.fileRow(inFlyers.id))!.folderId).toBe(flyers.id);
    expect(await w.fileNames({ folderId: null })).toEqual([]);
    expect(await w.fileNames({ folderId: rush.id })).toEqual(["Schedule"]);

    expect((await w.move({ fileId: f.id })).ok).toBe(true);
    expect((await w.move({ folderId: flyers.id })).ok).toBe(true);
    expect((await w.fileRow(f.id))!.folderId).toBeNull();
    expect((await w.folderRow(flyers.id))!.parentId).toBeNull();
    expect(google()).toEqual([]);
    expect(await w.notifications()).toBe(notifications);
  });

  it("Confirm a folder can't move into itself or into a folder inside it, however deep, and nothing changes", async () => {
    const w = await world();
    const a = await w.folder("Rush week");
    const b = await w.folder("Flyers", a.id);
    const c = await w.folder("Drafts", b.id);
    const before = (await w.audits()).length;
    for (const toFolderId of [a.id, b.id, c.id]) {
      const r = await w.move({ folderId: a.id, toFolderId });
      expect(r.error, JSON.stringify(r)).toBe("invalid-input");
    }
    expect((await w.folderRow(a.id))!.parentId).toBeNull();
    expect((await w.folderRow(b.id))!.parentId).toBe(a.id);
    expect((await w.folderRow(c.id))!.parentId).toBe(b.id);
    expect((await w.audits()).length).toBe(before);
    // Up is fine.
    expect((await w.move({ folderId: c.id, toFolderId: a.id })).ok).toBe(true);
    expect((await w.folderRow(c.id))!.parentId).toBe(a.id);
  });

  it("Confirm a folder can't move where a folder of its name already is, a move needs exactly one thing to move, and a missing file or folder answers not found", async () => {
    const w = await world();
    const rush = await w.folder("Rush week");
    await w.folder("Flyers", rush.id);
    const top = await w.folder("flyers");
    const f = await w.file("Schedule");
    expectTaken(
      await w.move({ folderId: top.id, toFolderId: rush.id }),
      "Flyers",
    );
    expect((await w.folderRow(top.id))!.parentId).toBeNull();

    for (const input of [
      { toFolderId: rush.id },
      { fileId: f.id, folderId: top.id, toFolderId: rush.id },
    ]) {
      expect((await w.move(input)).error, JSON.stringify(input)).toBe(
        "invalid-input",
      );
    }
    for (const input of [
      { fileId: NOBODY, toFolderId: rush.id },
      { folderId: NOBODY, toFolderId: rush.id },
      { fileId: f.id, toFolderId: NOBODY },
    ]) {
      expect((await w.move(input)).error, JSON.stringify(input)).toBe(
        "not-found",
      );
    }
    expect((await w.fileRow(f.id))!.folderId).toBeNull();
  });
});

describe("Renaming and removing a folder", () => {
  it("Confirm renaming a folder changes its name with one audit entry, refuses an empty name or one taken in that place, and calls Google and notifies nobody", async () => {
    const w = await world();
    const rush = await w.folder("Rush week");
    await w.folder("Flyers");
    const notifications = await w.notifications();
    const google = watchGoogle();
    const before = (await w.audits()).length;

    expectTaken(
      await w.rename({ folderId: rush.id, name: "FLYERS" }),
      "Flyers",
    );
    const empty = await w.rename({ folderId: rush.id, name: "  " });
    expect(empty.fieldErrors!.name).toContain("Give the folder a name.");
    expect((await w.rename({ folderId: NOBODY, name: "Gone" })).error).toBe(
      "not-found",
    );
    expect((await w.audits()).length).toBe(before);

    // Its own name in other capitals is not a second folder.
    expect((await w.rename({ folderId: rush.id, name: "Rush Week" })).ok).toBe(
      true,
    );
    const r = await w.rename({ folderId: rush.id, name: "  Spring rush " });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.folderRow(rush.id))!.name).toBe("Spring rush");
    const entries = (await w.audits()).slice(before);
    expect(entries.map((e) => e.recordId)).toEqual([rush.id, rush.id]);
    expect(google()).toEqual([]);
    expect(await w.notifications()).toBe(notifications);
  });

  it("Confirm removing a folder takes its files and every folder and file inside out of Shared files, with their pictures, and calls Google and notifies nobody", async () => {
    const w = await world();
    const rush = await w.folder("Rush week");
    const flyers = await w.folder("Flyers", rush.id);
    const drafts = await w.folder("Drafts", flyers.id);
    const keptFolder = await w.folder("Handbooks");
    const inRush = await w.file("Schedule", { folderId: rush.id });
    const deep = await w.file("Poster draft", { folderId: drafts.id });
    const kept = await w.file("Handbook", { folderId: keptFolder.id });
    const loose = await w.file("Loose");
    const key = `file-thumbnail/${deep.id}.png`;
    w.fake.put(key, new Uint8Array([137, 80, 78, 71]), "image/png");
    const picture = await w.insert(w.s.storedFiles, {
      key,
      bucket: w.fake.storage.bucket,
      kind: "file-thumbnail",
      size: 4,
      contentType: "image/png",
      confirmedAt: new Date(),
      belongsToType: "shared-file",
      belongsToId: deep.id,
    });
    await w.db
      .update(w.s.sharedFiles)
      .set({ thumbnailFileId: picture.id })
      .where(w.eq(w.s.sharedFiles.id, deep.id));
    const notifications = await w.notifications();
    const before = (await w.audits()).length;
    const google = watchGoogle();

    const r = await w.remove({ folderId: rush.id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.folderRows()).map((f) => f.name)).toEqual(["Handbooks"]);
    expect(await w.fileRow(inRush.id)).toBeUndefined();
    expect(await w.fileRow(deep.id)).toBeUndefined();
    expect((await w.fileRow(kept.id))!.folderId).toBe(keptFolder.id);
    expect(await w.fileRow(loose.id)).toBeDefined();
    expect(google()).toEqual([]);
    expect(await w.notifications()).toBe(notifications);
    const entries = (await w.audits()).slice(before);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.recordId).toBe(rush.id);

    const { handlers } = await load("@root/server/jobs/handlers.ts");
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    await processOutbox(w.db, handlers);
    expect(w.fake.has(key), "its picture is deleted too").toBe(false);
    expect((await w.remove({ folderId: rush.id })).error).toBe("not-found");
  });
});

describe("Listing folders", () => {
  it("Confirm a folder shows how many files and folders are directly in it and the newest change to anything inside, however deep", async () => {
    const w = await world();
    const old = new Date("2026-01-05T20:00:00Z");
    const make = (name: string, slug: string, parentId: string | null) =>
      w.insert(w.s.sharedFileFolders, {
        name,
        slug,
        parentId,
        createdAt: old,
        createdByMemberId: w.officer.id,
      });
    const rush = await make("Rush week", "rush-week", null);
    const flyers = await make("Flyers", "flyers", rush.id);
    const drafts = await make("Drafts", "drafts", flyers.id);
    await make("Empty one", "empty-one", null);
    await w.file("Schedule", { folderId: rush.id });
    await w.file("Budget", { folderId: rush.id });
    await w.file("Poster", {
      folderId: drafts.id,
      fileModifiedAt: new Date("2026-03-14T20:00:00Z"),
    });

    const [empty, top] = await w.folders(null);
    expect(empty).toMatchObject({
      name: "Empty one",
      fileCount: 0,
      folderCount: 0,
    });
    expect(top).toMatchObject({
      id: rush.id,
      slug: "rush-week",
      name: "Rush week",
      fileCount: 2,
      folderCount: 1,
      updatedOn: "Mar 14",
    });
  });

  it("Confirm folders are sorted by the same choice as the files", async () => {
    const w = await world();
    const apple = await w.folder("apple");
    const banana = await w.folder("Banana");
    await w.file("Old", {
      folderId: banana.id,
      fileModifiedAt: new Date("2099-01-01T20:00:00Z"),
    });
    await w.file("Older", {
      folderId: apple.id,
      fileModifiedAt: new Date("2098-01-01T20:00:00Z"),
    });
    const names = async (over: object) =>
      (await w.folders(null, over)).map((f) => f.name);
    expect(await names({ sort: "name", dir: "asc" })).toEqual([
      "apple",
      "Banana",
    ]);
    expect(await names({ sort: "name", dir: "desc" })).toEqual([
      "Banana",
      "apple",
    ]);
    expect(await names({ sort: "updated", dir: "desc" })).toEqual([
      "Banana",
      "apple",
    ]);
  });

  it("Confirm a folder's list holds only its own files, and a search or filter covers every folder inside it and names each file's folder", async () => {
    const w = await world();
    const rush = await w.folder("Rush week");
    const flyers = await w.folder("Flyers", rush.id);
    const drafts = await w.folder("Drafts", flyers.id);
    const other = await w.folder("Handbooks");
    const adder = await w.member();
    await w.file("Plan A", { folderId: rush.id });
    await w.file("Plan B", {
      folderId: flyers.id,
      kind: "pdf",
      unavailableAt: new Date(),
    });
    await w.file("Plan C", {
      folderId: drafts.id,
      addedByMemberId: adder.id,
    });
    await w.file("Plan D", { folderId: other.id });
    await w.file("Plan E");

    expect(await w.fileNames({ folderId: null })).toEqual(["Plan E"]);
    expect(await w.fileNames({ folderId: rush.id })).toEqual(["Plan A"]);
    expect(await w.fileNames({ folderId: flyers.id })).toEqual(["Plan B"]);

    const found = await w.files({ folderId: rush.id, q: "plan" });
    expect(found.map((f) => [f.name, f.folderName])).toEqual([
      ["Plan A", "Rush week"],
      ["Plan B", "Flyers"],
      ["Plan C", "Drafts"],
    ]);
    expect(await w.fileNames({ folderId: rush.id, kind: "pdf" })).toEqual([
      "Plan B",
    ]);
    expect(await w.fileNames({ folderId: rush.id, status: "gone" })).toEqual([
      "Plan B",
    ]);
    expect(await w.fileNames({ folderId: rush.id, by: adder.id })).toEqual([
      "Plan C",
    ]);
    // At the top level a search looks everywhere.
    const all = await w.files({ folderId: null, q: "plan" });
    expect(all.map((f) => [f.name, f.folderName])).toEqual([
      ["Plan A", "Rush week"],
      ["Plan B", "Flyers"],
      ["Plan C", "Drafts"],
      ["Plan D", "Handbooks"],
      ["Plan E", null],
    ]);
    // With no folder named, the list is every file, as other pages read it.
    expect(await w.fileNames()).toEqual([
      "Plan A",
      "Plan B",
      "Plan C",
      "Plan D",
      "Plan E",
    ]);
  });

  it("Confirm a folder is found by its address with the path down to it, and an unknown address finds nothing", async () => {
    const w = await world();
    const rush = await w.folder("Rush week");
    const flyers = await w.folder("Flyers", rush.id);
    const found = await w.list.folderBySlug(w.db, flyers.slug);
    expect(found).toMatchObject({
      id: flyers.id,
      slug: flyers.slug,
      name: "Flyers",
    });
    expect(
      found.path.map((p: { slug: string; name: string }) => [p.slug, p.name]),
    ).toEqual([
      [rush.slug, "Rush week"],
      [flyers.slug, "Flyers"],
    ]);
    expect(await w.list.folderBySlug(w.db, "nothing-here")).toBeNull();
  });
});

describe("Adding a file inside a folder", () => {
  let linkNumber = 0;
  const article = () =>
    `http://news.test/article?folder=${Date.now()}-${++linkNumber}`;

  it("Confirm a file added with a folder lands in that folder, one added without lands at the top level, and a missing folder adds nothing", async () => {
    const w = await world();
    const rush = await w.folder("Rush week");
    const add = (name: string, over: object = {}): Promise<Result> =>
      w.actions.addSharedFile(w.db, w.who, { url: article(), name, ...over });

    const inside = await add("Inside", { folderId: rush.id });
    expect(inside.ok, JSON.stringify(inside)).toBe(true);
    expect((await w.fileRow(inside.data!.id))!.folderId).toBe(rush.id);
    const top = await add("Top");
    expect(top.ok, JSON.stringify(top)).toBe(true);
    expect((await w.fileRow(top.data!.id))!.folderId).toBeNull();

    const notifications = await w.notifications();
    const lost = await add("Lost", { folderId: NOBODY });
    expect(["not-found", "invalid-input"]).toContain(lost.error);
    expect(await w.fileNames()).toEqual(["Inside", "Top"]);
    expect(await w.notifications()).toBe(notifications);
  });
});
