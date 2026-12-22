// Stars in Shared files, server side. Vitest + PGlite. The screens are in
// shared-files-stars.spec.ts and shared-files-stars.alone.spec.ts (Playwright).
//
// A member's own star is theirs alone. A star for everyone is set by someone with
// "manage shared files" and shows to every member. Neither tells anyone.
//
// The interface these tests build to:
//   server/actions/shared-files.ts   (feature switch "shared-files")
//     starSharedItem(db, actor, { fileId? | folderId?, on })   "shared-files.star", any member,
//         their own star
//     starSharedItemForEveryone(db, actor, same input)   "shared-files.star-for-everyone",
//         permission "manage-shared-files"
//   Exactly one of fileId and folderId. Asking for what's already so succeeds and changes
//   nothing. An item that's gone answers not-found.
//   server/shared-files/list.ts
//     listSharedFiles(db, { ...query, memberId? })   each row has starred (this member's own;
//         false with no memberId) and starredForEveryone ({ by: name | null } | null)
//   server/shared-files/screen.ts   its folder rows carry the same two fields
//   server/shared-files/stars.ts
//     starredBox(db, { memberId })   [{ type: "folder" | "file", id, name, folderName,
//         starred, starredForEveryone }], what's starred for everyone first, then the member's
//         own, each group by name; one starred both ways is listed once, in the first group
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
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

type Result = { ok: boolean; error?: string };
type Stars = {
  starred: boolean;
  starredForEveryone: { by: string | null } | null;
};
type FileRow = Stars & { id: string; name: string };
type BoxRow = Stars & {
  type: "folder" | "file";
  id: string;
  name: string;
  folderName: string | null;
};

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
  const member = async (firstName = "Test", lastName?: string) => {
    n += 1;
    return insert(s.members, {
      firstName,
      lastName: lastName ?? `Person${n}`,
      email: `person${n}@example.test`,
    });
  };
  const grant = async (memberId: string, permission: string) => {
    const role = await insert(s.roles, {
      name: `Role ${memberId} ${permission}`,
    });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, { roleId: role.id, termId: term.id, memberId });
  };
  await insert(s.featureSwitches, { name: "shared-files", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const officer = await member("Priya", "Raman");
  await grant(officer.id, "manage-shared-files");
  const reader = await member();
  const who = { memberId: officer.id };
  const me = { memberId: reader.id };
  const actions = await load("@root/server/actions/shared-files.ts");
  const list = await load("@root/server/shared-files/list.ts");

  const star = (input: object, as: object | null = me): Promise<Result> =>
    actions.starSharedItem(db, as, input);
  const forAll = (input: object, as: object | null = who): Promise<Result> =>
    actions.starSharedItemForEveryone(db, as, input);
  /** An action the test needs to work. */
  const done = async (result: Promise<Result>) => {
    const r = await result;
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };

  let number = 0;
  const file = async (name: string, over: Record<string, unknown> = {}) => {
    number += 1;
    return insert(s.sharedFiles, {
      key: `drive:file${number}`,
      url: `https://docs.google.com/document/d/file${number}/edit`,
      driveFileId: `file${number}`,
      name,
      title: name,
      kind: "doc",
      site: "docs.google.com",
      addedByMemberId: officer.id,
      addedAt: new Date("2026-02-01T20:00:00Z"),
      slug: `file-${number}`,
      ...over,
    });
  };
  const folder = async (name: string, parentId: string | null = null) => {
    number += 1;
    return insert(s.sharedFileFolders, {
      name,
      slug: `folder-${number}`,
      parentId,
      createdByMemberId: officer.id,
    });
  };

  const ownStars = async () =>
    (await db.select().from(s.sharedFileStars)) as {
      memberId: string;
      fileId: string | null;
      folderId: string | null;
    }[];
  const everyoneStar = async (table: unknown, id: string) => {
    const columns = table as typeof s.sharedFiles;
    const [row] = await db.select().from(columns).where(eq(columns.id, id));
    return {
      by: row.starredForEveryoneByMemberId as string | null,
      at: row.starredForEveryoneAt as Date | null,
    };
  };
  const audits = async () =>
    (await db.select().from(s.auditLog)) as {
      action: string;
      recordId: string;
    }[];
  /** Notifications and queued work, neither of which a star makes. */
  const told = async () => [
    ((await db.select().from(s.notifications)) as unknown[]).length,
    ((await db.select().from(s.outbox)) as unknown[]).length,
  ];

  const files = async (memberId?: string) =>
    (await list.listSharedFiles(db, {
      ...ANY,
      ...(memberId ? { memberId } : {}),
    })) as FileRow[];
  const box = async (memberId: string) =>
    (await (
      await load("@root/server/shared-files/stars.ts")
    ).starredBox(db, { memberId })) as BoxRow[];
  const screenFolders = async (memberId: string) => {
    const { loadFilesScreen } = await load(
      "@root/server/shared-files/screen.ts",
    );
    const { parseAddress } = await load("@root/server/shared-files/address.ts");
    return (await loadFilesScreen(db, memberId, parseAddress({})))
      .folders as (Stars & { id: string })[];
  };

  return {
    db,
    s,
    eq,
    insert,
    member,
    grant,
    officer,
    reader,
    who,
    me,
    star,
    forAll,
    done,
    file,
    folder,
    ownStars,
    everyoneStar,
    audits,
    told,
    files,
    box,
    screenFolders,
  };
}

describe("A member's own star", () => {
  it("Confirm any member stars and unstars a file and a folder for themself, telling nobody, and nobody else sees it", async () => {
    const w = await world();
    const f = await w.file("Schedule");
    const d = await w.folder("Rush week");
    const other = await w.member();
    const told = await w.told();

    await w.done(w.star({ fileId: f.id, on: true }));
    await w.done(w.star({ folderId: d.id, on: true }));
    expect(
      (await w.ownStars()).map((r) => [r.memberId, r.fileId, r.folderId]),
    ).toEqual(
      expect.arrayContaining([
        [w.reader.id, f.id, null],
        [w.reader.id, null, d.id],
      ]),
    );
    expect((await w.files(w.reader.id))[0]).toMatchObject({
      starred: true,
      starredForEveryone: null,
    });
    expect((await w.screenFolders(w.reader.id))[0]).toMatchObject({
      starred: true,
      starredForEveryone: null,
    });
    for (const memberId of [other.id, w.officer.id, undefined]) {
      expect((await w.files(memberId))[0]).toMatchObject({
        starred: false,
        starredForEveryone: null,
      });
    }
    expect((await w.screenFolders(other.id))[0]!.starred).toBe(false);
    expect(await w.box(other.id)).toEqual([]);

    // Someone else's unstar is their own: it leaves this member's star alone.
    await w.done(w.star({ fileId: f.id, on: false }, { memberId: other.id }));
    expect(await w.ownStars()).toHaveLength(2);

    await w.done(w.star({ fileId: f.id, on: false }));
    await w.done(w.star({ folderId: d.id, on: false }));
    expect(await w.ownStars()).toEqual([]);
    expect((await w.files(w.reader.id))[0]!.starred).toBe(false);
    expect((await w.screenFolders(w.reader.id))[0]!.starred).toBe(false);
    expect(await w.told()).toEqual(told);
  });

  it("Confirm asking for the star an item already has, or hasn't, succeeds and changes nothing", async () => {
    const w = await world();
    const f = await w.file("Schedule");
    const d = await w.folder("Rush week");
    for (const item of [{ fileId: f.id }, { folderId: d.id }]) {
      await w.done(w.star({ ...item, on: false }));
      await w.done(w.star({ ...item, on: true }));
      await w.done(w.star({ ...item, on: true }));
    }
    expect(await w.ownStars()).toHaveLength(2);
  });
});

describe("A star for everyone", () => {
  it("Confirm someone with 'manage shared files' stars a file and a folder for everyone and every member sees who did, then takes it off, with one audit entry each and nobody told", async () => {
    const w = await world();
    const f = await w.file("Schedule");
    const d = await w.folder("Rush week");
    const told = await w.told();

    for (const [item, id] of [
      [{ fileId: f.id }, f.id],
      [{ folderId: d.id }, d.id],
    ] as const) {
      const before = (await w.audits()).length;
      await w.done(w.forAll({ ...item, on: true }));
      const entries = (await w.audits()).slice(before);
      expect(entries.map((e) => [e.action, e.recordId])).toEqual([
        ["shared-files.star-for-everyone", id],
      ]);
    }
    const stored = await w.everyoneStar(w.s.sharedFiles, f.id);
    expect(stored.by).toBe(w.officer.id);
    expect(stored.at).toBeInstanceOf(Date);
    const shown = { starred: false, starredForEveryone: { by: "Priya Raman" } };
    for (const memberId of [w.reader.id, w.officer.id]) {
      expect((await w.files(memberId))[0]).toMatchObject(shown);
      expect((await w.screenFolders(memberId))[0]).toMatchObject(shown);
    }
    expect((await w.files())[0]).toMatchObject(shown);
    // It's no one's own star.
    expect(await w.ownStars()).toEqual([]);

    await w.done(w.forAll({ fileId: f.id, on: false }));
    await w.done(w.forAll({ folderId: d.id, on: false }));
    expect(await w.everyoneStar(w.s.sharedFiles, f.id)).toEqual({
      by: null,
      at: null,
    });
    expect(await w.everyoneStar(w.s.sharedFileFolders, d.id)).toEqual({
      by: null,
      at: null,
    });
    expect((await w.files(w.reader.id))[0]!.starredForEveryone).toBeNull();
    expect(
      (await w.screenFolders(w.reader.id))[0]!.starredForEveryone,
    ).toBeNull();
    expect(await w.told()).toEqual(told);
  });

  it("Confirm starring for everyone what already is, by another officer, keeps who first did it and writes nothing, and taking off what isn't starred succeeds", async () => {
    const w = await world();
    const f = await w.file("Schedule");
    const second = await w.member("Sam", "Okafor");
    await w.grant(second.id, "manage-shared-files");
    const as = { memberId: second.id };

    const none = (await w.audits()).length;
    await w.done(w.forAll({ fileId: f.id, on: false }));
    expect((await w.audits()).length).toBe(none);
    await w.done(w.forAll({ fileId: f.id, on: true }));
    const first = await w.everyoneStar(w.s.sharedFiles, f.id);
    const once = (await w.audits()).length;
    await w.done(w.forAll({ fileId: f.id, on: true }, as));
    expect(await w.everyoneStar(w.s.sharedFiles, f.id)).toEqual(first);
    expect((await w.audits()).length).toBe(once);
    // Anyone with the permission may take it off.
    await w.done(w.forAll({ fileId: f.id, on: false }, as));
    expect((await w.everyoneStar(w.s.sharedFiles, f.id)).at).toBeNull();
  });

  it("Confirm a member's own star and a star for everyone are kept apart, so taking one off leaves the other", async () => {
    const w = await world();
    const f = await w.file("Schedule");
    await w.done(w.star({ fileId: f.id, on: true }));
    await w.done(w.forAll({ fileId: f.id, on: true }));
    expect((await w.files(w.reader.id))[0]).toMatchObject({
      starred: true,
      starredForEveryone: { by: "Priya Raman" },
    });
    await w.done(w.forAll({ fileId: f.id, on: false }));
    expect((await w.files(w.reader.id))[0]).toMatchObject({
      starred: true,
      starredForEveryone: null,
    });
    await w.done(w.forAll({ fileId: f.id, on: true }));
    await w.done(w.star({ fileId: f.id, on: false }));
    expect((await w.files(w.reader.id))[0]).toMatchObject({
      starred: false,
      starredForEveryone: { by: "Priya Raman" },
    });
  });

  it("Confirm a star for everyone stays, with no name, once whoever set it is no longer on record", async () => {
    const w = await world();
    await w.file("Schedule", { starredForEveryoneAt: new Date() });
    expect((await w.files(w.reader.id))[0]!.starredForEveryone).toEqual({
      by: null,
    });
    expect((await w.box(w.reader.id))[0]!.starredForEveryone).toEqual({
      by: null,
    });
  });
});

describe("Who may star", () => {
  it("Confirm only 'manage shared files' may star for everyone, a visitor may star nothing, and a refusal changes nothing", async () => {
    const w = await world();
    const f = await w.file("Schedule");
    const d = await w.folder("Rush week");
    const other = await w.member();
    await w.grant(other.id, "post-announcements");
    const audits = (await w.audits()).length;
    for (const item of [{ fileId: f.id }, { folderId: d.id }]) {
      const input = { ...item, on: true };
      expect((await w.forAll(input, w.me)).error).toBe("forbidden");
      expect((await w.forAll(input, { memberId: other.id })).error).toBe(
        "forbidden",
      );
      expect((await w.forAll(input, null)).error).toBe("not-signed-in");
      expect((await w.star(input, null)).error).toBe("not-signed-in");
    }
    expect((await w.everyoneStar(w.s.sharedFiles, f.id)).at).toBeNull();
    expect((await w.everyoneStar(w.s.sharedFileFolders, d.id)).at).toBeNull();
    expect(await w.ownStars()).toEqual([]);
    expect((await w.audits()).length).toBe(audits);
  });

  it("Confirm a star needs exactly one file or folder and a yes or no, and one for something that's gone answers not found", async () => {
    const w = await world();
    const f = await w.file("Schedule");
    const d = await w.folder("Rush week");
    for (const act of [
      (input: object) => w.star(input),
      (input: object) => w.forAll(input),
    ]) {
      for (const input of [
        { on: true },
        { fileId: f.id, folderId: d.id, on: true },
        { fileId: f.id },
      ]) {
        expect((await act(input)).error, JSON.stringify(input)).toBe(
          "invalid-input",
        );
      }
      for (const input of [{ fileId: NOBODY }, { folderId: NOBODY }]) {
        for (const on of [true, false]) {
          expect(
            (await act({ ...input, on })).error,
            JSON.stringify({ ...input, on }),
          ).toBe("not-found");
        }
      }
    }
    expect(await w.ownStars()).toEqual([]);
  });

  it("Confirm the star actions answer not found while the shared files switch is off", async () => {
    const w = await world();
    const f = await w.file("Schedule");
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(w.eq(w.s.featureSwitches.name, "shared-files"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect((await w.star({ fileId: f.id, on: true })).error).toBe("not-found");
    expect((await w.forAll({ fileId: f.id, on: true })).error).toBe(
      "not-found",
    );
    expect(await w.ownStars()).toEqual([]);
  });
});

describe("The Starred box", () => {
  it("Confirm it lists what's starred for everyone first and then the member's own, each by name, with the folder each is in and nothing listed twice", async () => {
    const w = await world();
    expect(await w.box(w.reader.id)).toEqual([]);
    const rush = await w.folder("Rush week");
    // Named so that it comes first in its group by name.
    const handbooks = await w.folder("Alumni handbooks", rush.id);
    const zebra = await w.file("Zebra");
    const budget = await w.file("budget", { folderId: rush.id });
    const both = await w.file("Calendar");
    const mine = await w.file("yearbook", { folderId: handbooks.id });
    const agenda = await w.file("Agenda");
    await w.file("Unstarred");
    const theirs = await w.file("Theirs");
    const other = await w.member();

    await w.done(w.forAll({ fileId: zebra.id, on: true }));
    await w.done(w.forAll({ fileId: budget.id, on: true }));
    await w.done(w.forAll({ folderId: handbooks.id, on: true }));
    await w.done(w.forAll({ fileId: both.id, on: true }));
    await w.done(w.star({ fileId: both.id, on: true }));
    await w.done(w.star({ fileId: mine.id, on: true }));
    await w.done(w.star({ fileId: agenda.id, on: true }));
    await w.done(
      w.star({ fileId: theirs.id, on: true }, { memberId: other.id }),
    );

    const by = { by: "Priya Raman" };
    const rows = await w.box(w.reader.id);
    expect(
      rows.map((r) => [
        r.type,
        r.id,
        r.name,
        r.folderName,
        r.starred,
        r.starredForEveryone,
      ]),
    ).toEqual([
      ["folder", handbooks.id, "Alumni handbooks", "Rush week", false, by],
      ["file", budget.id, "budget", "Rush week", false, by],
      ["file", both.id, "Calendar", null, true, by],
      ["file", zebra.id, "Zebra", null, false, by],
      ["file", agenda.id, "Agenda", null, true, null],
      ["file", mine.id, "yearbook", "Alumni handbooks", true, null],
    ]);
  });

  it("Confirm a folder a member starred for themself is in their box", async () => {
    const w = await world();
    const rush = await w.folder("Rush week");
    await w.done(w.star({ folderId: rush.id, on: true }));
    expect(await w.box(w.reader.id)).toMatchObject([
      {
        type: "folder",
        id: rush.id,
        name: "Rush week",
        folderName: null,
        starred: true,
        starredForEveryone: null,
      },
    ]);
  });
});
