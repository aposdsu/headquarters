// Acceptance tests for the system admin's Stored files page, server side:
// what the page lists and what deleting does. Vitest + PGlite and the fake R2
// (support/fake-r2.ts). The screens are in stored-files.spec.ts (Playwright).
//
// The surface these tests build to (written before any code):
//   server/storage/listing.ts
//     listStoredFiles(db, { deleted?: boolean }) ->
//       { usedBytes: number;
//         byKind: { kind: string; label: string; count: number; bytes: number | null }[];
//         files: StoredFileRow[] }
//     StoredFileRow = { id; name; kind; kindLabel;
//       belongsTo: { label: string; href: string | null } | null;
//       size: number | null; uploadedAt: Date | null; uploadedBy: string | null;
//       status: "in-use" | "not-in-use" | "no-record" | "deleted";
//       locked: null | "profile-photo" | "logo" | "backup";
//       deletedAt: Date | null; deletedBy: string | null }
//     id is the stored file's id, "unrecorded:<key>" for a key in
//     unrecorded_files, "backup:<key>" for a row of the backups table (size null).
//     By-kind labels in this order: Profile photos, Announcement images, Images
//     in descriptions, Event files, Check-in photos, Task uploads, Store photos,
//     Logo, Shared file pictures, Blog images, Public blog files, Link pictures,
//     Backups. kindLabel is the singular ("Event file", "Shared file picture"):
//     the picture HQ draws of a PDF's first page.
//     deletedBy reads "the system admin" for a deletion made on this page, the
//     member's name for one a member made, and "HQ" for a timed rule.
//   server/actions/stored-files.ts
//     deleteStoredFiles(db, { fileIds: string[]; keys: string[] })
//       a system action (no actor) -> ActionResult<{ count: number; bytes: number }>
//       refuses with invalid-input, deleting nothing, when an id is a profile
//       photo in use, the current logo, a backup, or not a stored file; else
//       deletes each object from R2 and marks the record deleted (deletedAt set,
//       deletedBy null, deleteReason "Deleted by the system admin to save
//       space"), removes each key's object and its unrecorded_files row, and
//       writes one audit entry per file: actor "system-admin", summary "Deleted
//       a stored file to save space", recordName the row's name.
//   server/event-files.ts listEventFiles: a file whose stored file was deleted
//     stays in `files` with removedOn: Date (null for files still there).
//
// Dates: "today" is pinned to 2027-03-15 (20:00 UTC). The events are on Saturday
// 2027-03-20, in the chapter's time zone.
import { afterEach, describe, expect, it } from "vitest";
import { createFakeR2 } from "./support/fake-r2.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/storage/client.ts")).resetStorage();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-03-15T20:00:00Z");
const EVENT_DAY = new Date("2027-03-20T19:00:00Z");
const KB = 1024;
const REASON = "Deleted by the system admin to save space";

type Row = {
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  belongsTo: { label: string; href: string | null } | null;
  size: number | null;
  status: string;
  locked: string | null;
  deletedAt: Date | null;
  deletedBy: string | null;
};

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const fake = createFakeR2({ now: () => clock.now() });
  (await load("@root/server/storage/client.ts")).setStorage(fake.storage);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const listing = await load("@root/server/storage/listing.ts");
  const actions = await load("@root/server/actions/stored-files.ts");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };
  let n = 0;
  const member = (firstName = "Alex", lastName = "Kim") =>
    insert(s.members, {
      firstName,
      lastName,
      email: `stored-${++n}@example.test`,
    });
  const event = (title = "Beach cleanup at Mission Bay", description = "") =>
    insert(s.events, {
      title,
      startsAt: EVENT_DAY,
      endsAt: new Date(EVENT_DAY.getTime() + 2 * 3600_000),
      description,
    });

  /** A stored file with its object in the fake R2. */
  const stored = async (
    kind: string,
    over: Record<string, unknown> = {},
  ): Promise<{ id: string; key: string }> => {
    const key = (over.key as string) ?? `files/${kind}-${++n}`;
    const size = (over.size as number) ?? 10 * KB;
    fake.put(key, new Uint8Array(size).fill(7));
    const row = await insert(s.storedFiles, {
      key,
      bucket: fake.storage.bucket,
      kind,
      size,
      contentType: "image/png",
      confirmedAt: PINNED,
      belongsToType: "event",
      belongsToId: "none",
      ...over,
    });
    return { id: row.id, key };
  };
  const eventFile = async (
    eventId: string,
    name: string,
    over: Record<string, unknown> = {},
  ) => {
    const f = await stored("event-file", {
      belongsToId: eventId,
      contentType: "application/pdf",
      ...over,
    });
    await insert(s.eventFiles, {
      eventId,
      storedFileId: f.id,
      name,
    });
    return f;
  };
  const photo = (memberId: string, over: Record<string, unknown> = {}) =>
    stored("profile-photo", {
      belongsToType: "member-photo-512",
      belongsToId: memberId,
      ...over,
    });
  const setLogo = async (key: string) => {
    await db
      .insert(s.chapterSettings)
      .values({ name: "logoFileKey", value: key });
  };
  const logo = (over: Record<string, unknown> = {}) =>
    stored("logo", {
      belongsToType: "chapter-settings",
      belongsToId: "chapter",
      ...over,
    });

  const list = async (opts: { deleted?: boolean } = {}) => {
    const r = await listing.listStoredFiles(db, opts);
    return r as {
      usedBytes: number;
      byKind: {
        kind: string;
        label: string;
        count: number;
        bytes: number | null;
      }[];
      files: Row[];
    };
  };
  const row = async (id: string, opts: { deleted?: boolean } = {}) =>
    (await list(opts)).files.find((f) => f.id === id);
  const remove = (fileIds: string[], keys: string[] = []) =>
    actions.deleteStoredFiles(db, { fileIds, keys });
  const audits = async () =>
    (await db.select().from(s.auditLog)) as {
      actorKind: string | null;
      summary: string;
      recordName: string;
    }[];
  const record = async (id: string) =>
    (
      (await db.select().from(s.storedFiles)) as {
        id: string;
        deletedAt: Date | null;
        deletedBy: string | null;
        deleteReason: string | null;
      }[]
    ).find((f) => f.id === id)!;

  return {
    db,
    s,
    fake,
    insert,
    member,
    event,
    stored,
    eventFile,
    photo,
    logo,
    setLogo,
    list,
    row,
    remove,
    audits,
    record,
  };
}

describe("What the Stored files page lists", () => {
  it("Confirm the by-kind totals come in the page's order with counts and sizes, and the used bytes match the live files", async () => {
    const w = await world();
    const e = await w.event();
    await w.eventFile(e.id, "flyer.pdf", { size: 40 * KB });
    await w.eventFile(e.id, "agenda.pdf", { size: 60 * KB });
    await w.stored("task-upload", { size: 5 * KB });
    // Deleted and unfinished files don't count toward what is used.
    await w.stored("event-file", {
      size: 7 * KB,
      deletedAt: PINNED,
      deleteReason: "x",
    });
    await w.stored("event-file", { size: 9 * KB, confirmedAt: null });

    const r = await w.list();
    expect(r.byKind.map((k) => k.label)).toEqual([
      "Profile photos",
      "Announcement images",
      "Images in descriptions",
      "Event files",
      "Check-in photos",
      "Task uploads",
      "Store photos",
      "Logo",
      "Shared file pictures",
      "Blog images",
      "Public blog files",
      "Link pictures",
      "Backups",
    ]);
    const kind = (label: string) => r.byKind.find((k) => k.label === label)!;
    expect(kind("Event files")).toMatchObject({
      kind: "event-file",
      count: 3,
      bytes: 109 * KB,
    });
    expect(kind("Task uploads")).toMatchObject({ count: 1, bytes: 5 * KB });
    expect(kind("Logo")).toMatchObject({ count: 0 });
    expect(r.usedBytes).toBe(105 * KB);
  });

  it("Confirm an event file shows its name, kind, its event with the date as a link, and that it is in use and can be deleted", async () => {
    const w = await world();
    const e = await w.event("Beach cleanup at Mission Bay");
    const f = await w.eventFile(e.id, "Beach cleanup flyer.png", {
      size: 820 * KB,
    });
    const r = await w.row(f.id);
    expect(r).toMatchObject({
      name: "Beach cleanup flyer.png",
      kind: "event-file",
      kindLabel: "Event file",
      size: 820 * KB,
      status: "in-use",
      locked: null,
      belongsTo: {
        label: "Beach cleanup at Mission Bay, Sat, Mar 20",
        href: `/events/${e.id}`,
      },
    });
  });

  it("Confirm a file whose event is gone, or whose upload never finished, reads Not in use with Nothing it belongs to", async () => {
    const w = await world();
    const e = await w.event();
    const gone = await w.eventFile(e.id, "old.pdf");
    await w.db
      .delete(w.s.events)
      .where((await load("drizzle-orm")).eq(w.s.events.id, e.id));
    const goneRow = await w.row(gone.id);
    expect(goneRow).toMatchObject({ status: "not-in-use", belongsTo: null });

    const e2 = await w.event();
    const unfinished = await w.stored("event-file", {
      belongsToId: e2.id,
      confirmedAt: null,
    });
    expect(await w.row(unfinished.id)).toMatchObject({
      status: "not-in-use",
      name: "Event file",
    });
  });

  it("Confirm an image in a description is in use only while the description still holds it", async () => {
    const w = await world();
    const e = await w.event();
    const held = await w.stored("description-image", { belongsToId: e.id });
    const dropped = await w.stored("description-image", {
      belongsToId: e.id,
    });
    await w.db
      .update(w.s.events)
      .set({
        description: `<p>Hi</p><img data-file-id="${held.id}" alt="">`,
      })
      .where((await load("drizzle-orm")).eq(w.s.events.id, e.id));

    expect(await w.row(held.id)).toMatchObject({
      status: "in-use",
      locked: null,
      name: "Image in a description",
      belongsTo: {
        label: "Beach cleanup at Mission Bay, Sat, Mar 20",
        href: `/events/${e.id}`,
      },
    });
    expect(await w.row(dropped.id)).toMatchObject({ status: "not-in-use" });
  });

  it("Confirm a profile photo in use names the member's profile and is locked, while a replaced or unconfirmed one is not in use and not locked", async () => {
    const w = await world();
    const m = await w.member("Alex", "Kim");
    const current = await w.photo(m.id);
    const unfinished = await w.photo(m.id, { confirmedAt: null });
    const r = await w.row(current.id);
    expect(r).toMatchObject({
      status: "in-use",
      locked: "profile-photo",
      belongsTo: { label: "Alex Kim's profile", href: `/members/${m.id}` },
    });
    expect(await w.row(unfinished.id)).toMatchObject({
      status: "not-in-use",
      locked: null,
    });

    // A photo of a member who is gone isn't in use and belongs to Nothing.
    const gone = await w.member("Pat", "Lee");
    const orphan = await w.photo(gone.id);
    await w.db
      .delete(w.s.members)
      .where((await load("drizzle-orm")).eq(w.s.members.id, gone.id));
    expect(await w.row(orphan.id)).toMatchObject({
      status: "not-in-use",
      locked: null,
      belongsTo: null,
    });
  });

  it("Confirm the 128-pixel copy of a profile photo in use is locked too", async () => {
    const w = await world();
    const m = await w.member();
    const small = await w.photo(m.id, { belongsToType: "member-photo-128" });
    expect(await w.row(small.id)).toMatchObject({
      status: "in-use",
      locked: "profile-photo",
      belongsTo: { href: `/members/${m.id}` },
    });
  });

  it("Confirm only the current logo is locked and links to Settings; an earlier logo is not in use", async () => {
    const w = await world();
    const current = await w.logo();
    const earlier = await w.logo();
    await w.setLogo(current.key);
    expect(await w.row(current.id)).toMatchObject({
      status: "in-use",
      locked: "logo",
      kindLabel: "Logo",
      belongsTo: {
        label: "Settings",
        href: "/settings/chapter/general",
      },
    });
    expect(await w.row(earlier.id)).toMatchObject({
      status: "not-in-use",
      locked: null,
    });
  });

  it("Confirm a key the daily check found with no record is listed as No record named by its key, and a backup is locked and has no size", async () => {
    const w = await world();
    await w.db.insert(w.s.unrecordedFiles).values({
      key: "stray/old-upload.png",
      bucket: w.fake.storage.bucket,
    });
    await w.db
      .insert(w.s.backups)
      .values({ objectKey: "backup-2027-03-14.sql.gpg" });
    const r = await w.list();
    expect(
      r.files.find((f) => f.id === "unrecorded:stray/old-upload.png"),
    ).toMatchObject({
      status: "no-record",
      name: "stray/old-upload.png",
      locked: null,
    });
    const backup = r.files.find(
      (f) => f.id === "backup:backup-2027-03-14.sql.gpg",
    );
    expect(backup).toMatchObject({
      status: "in-use",
      locked: "backup",
      kindLabel: "Backup",
      size: null,
    });
    expect(r.byKind.find((k) => k.label === "Backups")).toMatchObject({
      count: 1,
      bytes: null,
    });
  });

  it("Confirm deleted files are listed only when asked for, with when and who: the system admin, the member, or HQ", async () => {
    const w = await world();
    const m = await w.member("Jordan", "Lee");
    const e = await w.event();
    const byAdmin = await w.eventFile(e.id, "a.pdf", {
      deletedAt: PINNED,
      deleteReason: REASON,
    });
    const byMember = await w.eventFile(e.id, "b.pdf", {
      deletedAt: PINNED,
      deletedBy: m.id,
      deleteReason: "Removed by a member",
    });
    const byRule = await w.stored("task-upload", {
      deletedAt: PINNED,
      deleteReason: "Task closed",
    });
    // Both have no member; the reason tells this page's deletion from a timed rule.
    expect(await w.row(byAdmin.id)).toBeUndefined();
    const r = await w.list({ deleted: true });
    const find = (id: string) => r.files.find((f) => f.id === id);
    expect(find(byAdmin.id)).toMatchObject({
      status: "deleted",
      deletedAt: PINNED,
      deletedBy: "the system admin",
    });
    expect(find(byMember.id)).toMatchObject({
      status: "deleted",
      deletedBy: "Jordan Lee",
    });
    expect(find(byRule.id)).toMatchObject({
      status: "deleted",
      deletedBy: expect.stringMatching(/^the app$/i),
    });
  });
});

describe("Deleting stored files", () => {
  it("Confirm deleting files removes each object from R2, keeps the record marked deleted, and says how many and how much was freed", async () => {
    const w = await world();
    const e = await w.event();
    const a = await w.eventFile(e.id, "a.pdf", { size: 30 * KB });
    const b = await w.stored("task-upload", { size: 12 * KB });
    const keep = await w.stored("task-upload", { size: 3 * KB });

    const r = await w.remove([a.id, b.id]);
    expect(r).toMatchObject({ ok: true, data: { count: 2, bytes: 42 * KB } });
    expect(w.fake.has(a.key)).toBe(false);
    expect(w.fake.has(b.key)).toBe(false);
    expect(w.fake.has(keep.key)).toBe(true);
    for (const f of [a, b]) {
      expect(await w.record(f.id)).toMatchObject({
        deletedBy: null,
        deleteReason: REASON,
      });
      expect((await w.record(f.id)).deletedAt).toEqual(PINNED);
    }
    expect((await w.record(keep.id)).deletedAt).toBeNull();
    expect(await w.row(a.id)).toBeUndefined();
    expect(await w.row(a.id, { deleted: true })).toMatchObject({
      status: "deleted",
      deletedBy: "the system admin",
    });
  });

  it("Confirm each deleted file gets one audit entry by the system admin, named after the file", async () => {
    const w = await world();
    const e = await w.event();
    const a = await w.eventFile(e.id, "Beach cleanup flyer.png");
    const b = await w.stored("task-upload");
    await w.remove([a.id, b.id]);
    const entries = await w.audits();
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        actorKind: "system-admin",
        summary: "Deleted a stored file to save space",
      });
    }
    expect(entries.map((x) => x.recordName).sort()).toEqual([
      "Beach cleanup flyer.png",
      "Task upload",
    ]);
  });

  it("Confirm a key the daily check found is deleted from R2 and leaves the list of files with no record", async () => {
    const w = await world();
    const key = "stray/unfinished.png";
    w.fake.put(key, new Uint8Array(4 * KB));
    await w.db
      .insert(w.s.unrecordedFiles)
      .values({ key, bucket: w.fake.storage.bucket });
    const r = await w.remove([], [key]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(w.fake.has(key)).toBe(false);
    expect(await w.db.select().from(w.s.unrecordedFiles)).toHaveLength(0);
    expect((await w.audits()).length).toBe(1);
  });

  it("Confirm a profile photo in use or the current logo is refused, and nothing else in the same request is deleted", async () => {
    const w = await world();
    const m = await w.member();
    const photo = await w.photo(m.id);
    const logo = await w.logo();
    await w.setLogo(logo.key);
    const other = await w.stored("task-upload");

    for (const locked of [photo, logo]) {
      const r = await w.remove([other.id, locked.id]);
      expect(r).toMatchObject({ ok: false, error: "invalid-input" });
      expect(w.fake.has(locked.key)).toBe(true);
      expect(w.fake.has(other.key)).toBe(true);
      expect((await w.record(locked.id)).deletedAt).toBeNull();
      expect((await w.record(other.id)).deletedAt).toBeNull();
    }
    // The refusal says where the logo is changed.
    expect((await w.remove([logo.id])).fieldErrors.fileIds).toEqual([
      "Change it in Settings.",
    ]);
    expect(await w.audits()).toHaveLength(0);
  });

  it("Confirm a backup, an id that isn't a stored file and a made-up id are refused, deleting nothing", async () => {
    const w = await world();
    const other = await w.stored("task-upload");
    await w.db
      .insert(w.s.backups)
      .values({ objectKey: "backup-2027-03-14.sql.gpg" });
    w.fake.put("backup-2027-03-14.sql.gpg", "x");
    for (const id of [
      "backup:backup-2027-03-14.sql.gpg",
      "unrecorded:nothing",
      "0b5b1d8e-0000-4000-8000-000000000000",
      "not an id",
    ]) {
      const r = await w.remove([other.id, id]);
      expect(r, id).toMatchObject({ ok: false, error: "invalid-input" });
      expect(w.fake.has(other.key)).toBe(true);
      expect(w.fake.has("backup-2027-03-14.sql.gpg")).toBe(true);
    }
    expect((await w.record(other.id)).deletedAt).toBeNull();
  });

  it("Confirm a request with stored files and a key that has no unrecorded_files row is refused with invalid-input, and the stored files' records stay undeleted and their objects stay in R2", async () => {
    const w = await world();
    const a = await w.stored("task-upload");
    const b = await w.stored("task-upload");
    const r = await w.remove([a.id, b.id], ["stray/already-deleted.png"]);
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    for (const f of [a, b]) {
      expect(w.fake.has(f.key)).toBe(true);
      expect((await w.record(f.id)).deletedAt).toBeNull();
    }
    expect(await w.audits()).toHaveLength(0);
  });

  it("Confirm a request for more than 200 files, ids and keys together, is refused with invalid-input and deletes nothing", async () => {
    const w = await world();
    const keep = await w.stored("task-upload");
    const keys = Array.from({ length: 200 }, (_, i) => `stray/many-${i}.png`);
    const r = await w.remove([keep.id], keys);
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(w.fake.has(keep.key)).toBe(true);
    expect((await w.record(keep.id)).deletedAt).toBeNull();
  });

  it("Confirm a profile photo that was replaced (no longer in use) can be deleted", async () => {
    const w = await world();
    const m = await w.member();
    const unconfirmed = await w.photo(m.id, { confirmedAt: null });
    const r = await w.remove([unconfirmed.id]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(w.fake.has(unconfirmed.key)).toBe(false);
  });
});

describe("An event that lost a file", () => {
  it("Confirm the event keeps the file's row, marked with the day it was removed, while files still there show no such day", async () => {
    const w = await world();
    const e = await w.event();
    const gone = await w.eventFile(e.id, "gone.pdf");
    const kept = await w.eventFile(e.id, "kept.pdf");
    const r = await w.remove([gone.id]);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const events = await load("@root/server/event-files.ts");
    const { files } = (await events.listEventFiles(w.db, e.id)) as {
      files: { name: string; removedOn: Date | null }[];
    };
    const goneRow = files.find((f) => f.name === "gone.pdf")!;
    expect(goneRow.removedOn).toBeInstanceOf(Date);
    expect(goneRow.removedOn!.getTime()).toBe(PINNED.getTime());
    expect(files.find((f) => f.name === "kept.pdf")!.removedOn).toBeNull();
    expect(
      (await w.db.select().from(w.s.eventFiles))
        .map((f: { name: string }) => f.name)
        .sort(),
    ).toEqual(["gone.pdf", "kept.pdf"]);
    void kept;
  });
});
