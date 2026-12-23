// Acceptance tests for files attached to events, server side. Vitest + PGlite,
// the fake R2 (support/fake-r2.ts) and the example web (link-test-pages.ts).
// The screens and the download route are in event-files.spec.ts (Playwright).
//
// The surface these tests build to (written before any code):
//   table event_files (schema.ts: eventFiles): one row per file on an event, an
//     uploaded stored file or a link.
//   server/event-files.ts
//     listEventFiles(db, eventId) -> { files: EventFile[]; photos: EventFile[] }
//       EventFile = { id, type: "upload" | "link", name, detail, href, thumbnail: string | null }
//       detail: "PNG · 820 KB", "PDF · 1.2 MB", "Web page · news.test"
//       href: uploads "/events/{eventId}/files/{id}", links the link itself
//       photos: images added once the event has started; every other image is a
//       flyer and PDFs are files, both in `files`.
//   server/actions/event-files.ts (behind the "events" switch, for whoever may
//   edit the event: its organiser, its chairs and anyone with Edit all calendars)
//     checkEventFileLink(db, actor, { url })
//       -> data { opens: "public" | "sign-in" | "not-found" | "unreachable" | "not-a-link",
//                 name, site, thumbnail }   (name, site, thumbnail null when nothing was read)
//     addEventFiles(db, actor, { eventId, files })
//       files: ({ type: "upload"; fileId; name } | { type: "link"; url })[]
//       one audit entry per file added
//     removeEventFile(db, actor, { eventId, id })
//   server/actions/events.ts: createEvent and updateEvent take an optional
//     `files` array of the same shape, added in the event's own transaction.
//   Uploads are made with requestUpload and confirmUpload from
//   server/actions/files.ts (kind "event-file", belongsToType "event",
//   belongsToId the event's id).
//
// Dates: "today" is pinned to 2027-02-10 (20:00 UTC); the event is on 2027-03-02.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { deleteQueuedObjects, failSaves } from "../support/stored-objects.ts";
import { createFakeR2 } from "./support/fake-r2.ts";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const PINNED = new Date("2027-02-10T20:00:00Z");
const AFTER_START = new Date("2027-03-03T12:00:00Z");
const KB = 1024;
// Files added in one request share the pinned clock, so find them by name, not place.
const byName = (list: Record<string, unknown>[], name: string) =>
  list.find((f) => f.name === name)!;

let pages: LinkPages;
const open: { close: () => Promise<void> }[] = [];
let savedSwitches: string | undefined;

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
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  delete process.env.APP_TEST_PAGES;
  delete process.env.LINK_TEST_ADDRESS;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/storage/client.ts")).resetStorage();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

let tagNumber = 0;
const article = () => `http://news.test/article?t=${Date.now()}-${++tagNumber}`;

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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = async () => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
    return { memberId: m.id };
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return { memberId: m.id };
  };
  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });
  await insert(s.featureSwitches, { name: "events", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const setter = await grantedOnly("set-requirements");
  const service = (
    await (
      await load("@root/server/actions/requirements.ts")
    ).createRequirement(db, setter, { name: "Service", kind: "hours" })
  ).data.id as string;

  const events = await load("@root/server/actions/events.ts");
  const eventActions = await load("@root/server/actions/event-files.ts");
  const files = await load("@root/server/actions/files.ts");
  const lib = await load("@root/server/event-files.ts");

  const organiser = await grantedOnly("edit-all-calendars");
  const base = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });
  const makeEvent = async (over: Record<string, unknown> = {}) => {
    const r = await events.createEvent(db, organiser, base(over));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };

  /** What the browser does: a link, a PUT of the bytes, then the confirmation. */
  const stored = async (
    actor: { memberId: string },
    eventId: string,
    over: Record<string, unknown> = {},
    confirm = true,
  ) => {
    const size = (over.size as number | undefined) ?? 820 * KB;
    const contentType = (over.contentType as string) ?? "image/png";
    const r = await files.requestUpload(db, actor, {
      kind: "event-file",
      contentType,
      size,
      belongsToType: "event",
      belongsToId: eventId,
      ...over,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const put = await fake.storage.fetch(r.data.url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: new Uint8Array(size).fill(7),
    });
    expect(put.status).toBe(200);
    if (confirm) {
      const c = await files.confirmUpload(db, actor, { fileId: r.data.fileId });
      expect(c.ok, JSON.stringify(c)).toBe(true);
    }
    return r.data.fileId as string;
  };

  const add = (
    actor: unknown,
    eventId: string,
    list: Record<string, unknown>[],
  ) => eventActions.addEventFiles(db, actor, { eventId, files: list });
  const list = async (eventId: string) =>
    (await lib.listEventFiles(db, eventId)) as {
      files: Record<string, unknown>[];
      photos: Record<string, unknown>[];
    };
  const audits = async () =>
    ((await db.select().from(s.auditLog)) as unknown[]).length;
  const storedRow = async (id: string) =>
    (
      (await db.select().from(s.storedFiles)) as {
        id: string;
        key: string;
        deletedAt: Date | null;
      }[]
    ).find((f) => f.id === id)!;

  return {
    db,
    s,
    fake,
    clock,
    events,
    eventActions,
    member,
    grantedOnly,
    organiser,
    base,
    makeEvent,
    stored,
    add,
    list,
    audits,
    storedRow,
    check: (actor: unknown, url: string) =>
      eventActions.checkEventFileLink(db, actor, { url }),
    remove: (actor: unknown, eventId: string, id: string) =>
      eventActions.removeEventFile(db, actor, { eventId, id }),
  };
}

describe("Checking a link for an event", () => {
  it("Confirm a link that opens for anyone comes back as public, with the page's title, site and thumbnail", async () => {
    const w = await world();
    const r = await w.check(w.organiser, article());
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.opens).toBe("public");
    expect(r.data.name).toBe("Spring Food Drive Wrap-up");
    expect(typeof r.data.site).toBe("string");
    expect(typeof r.data.thumbnail).toBe("string");
  });

  it("Confirm a link that asks people to sign in, a missing page, an unreachable page and text that isn't a link are each told apart", async () => {
    const w = await world();
    const opens = async (url: string) => (await w.check(w.organiser, url)).data;
    expect((await opens("http://news.test/status/401")).opens).toBe("sign-in");
    expect((await opens("http://news.test/status/403")).opens).toBe("sign-in");
    expect((await opens("http://news.test/to-google")).opens).toBe("sign-in");
    expect((await opens("http://news.test/status/404")).opens).toBe(
      "not-found",
    );
    expect((await opens("http://news.test/status/500")).opens).toBe(
      "unreachable",
    );
    expect((await opens("this is not a link")).opens).toBe("not-a-link");
  });

  it("Confirm nobody signed in, and the switch being off, are refused", async () => {
    const w = await world();
    expect(await w.check(null, article())).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    await w.db.update(w.s.featureSwitches).set({ state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await w.check(w.organiser, article())).toEqual({
      ok: false,
      error: "not-found",
    });
  });
});

describe("Adding files to an event", () => {
  it("Confirm an uploaded flyer and PDF are listed as files with their kind and size, opening through the event's own link", async () => {
    const w = await world();
    const id = await w.makeEvent();
    const flyer = await w.stored(w.organiser, id, {
      contentType: "image/png",
      size: 820 * KB,
    });
    const pdf = await w.stored(w.organiser, id, {
      contentType: "application/pdf",
      size: Math.round(1.2 * 1024 * KB),
    });
    const r = await w.add(w.organiser, id, [
      { type: "upload", fileId: flyer, name: "Flyer.png" },
      { type: "upload", fileId: pdf, name: "Waiver.pdf" },
    ]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const { files, photos } = await w.list(id);
    expect(photos).toEqual([]);
    expect(files).toHaveLength(2);
    expect(byName(files, "Flyer.png")).toMatchObject({
      type: "upload",
      name: "Flyer.png",
      detail: "PNG · 820 KB",
    });
    expect(byName(files, "Waiver.pdf")).toMatchObject({
      type: "upload",
      name: "Waiver.pdf",
      detail: "PDF · 1.2 MB",
    });
    for (const f of files) {
      expect(f.href).toBe(`/events/${id}/files/${f.id}`);
    }
  });

  it("Confirm an image added after the event has started is a photo, and a PDF added then is still a file", async () => {
    const w = await world();
    const id = await w.makeEvent();
    w.clock.pinClock(AFTER_START);
    const photo = await w.stored(w.organiser, id, { contentType: "image/png" });
    const pdf = await w.stored(w.organiser, id, {
      contentType: "application/pdf",
    });
    await w.add(w.organiser, id, [
      { type: "upload", fileId: photo, name: "Cleanup crew.png" },
      { type: "upload", fileId: pdf, name: "Sign-in sheet.pdf" },
    ]);
    const { files, photos } = await w.list(id);
    expect(photos.map((p) => p.name)).toEqual(["Cleanup crew.png"]);
    expect(files.map((f) => f.name)).toEqual(["Sign-in sheet.pdf"]);
  });

  it("Confirm a link keeps only its address and what HQ read: the page's title, else the host", async () => {
    const w = await world();
    const id = await w.makeEvent();
    const titled = article();
    const untitled = `http://news.test/notitle?t=${Date.now()}`;
    const r = await w.add(w.organiser, id, [
      { type: "link", url: titled },
      { type: "link", url: untitled },
    ]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const { files } = await w.list(id);
    const first = byName(files, "Spring Food Drive Wrap-up");
    expect(first).toMatchObject({
      type: "link",
      name: "Spring Food Drive Wrap-up",
      detail: "Web page · news.test",
      href: titled,
    });
    expect(typeof first.thumbnail).toBe("string");
    expect(byName(files, "news.test")).toMatchObject({
      type: "link",
      name: "news.test",
      detail: "Web page · news.test",
      href: untitled,
    });
  });

  it("Confirm a link that doesn't open for anyone is refused, and nothing in the same request is added", async () => {
    const w = await world();
    const id = await w.makeEvent();
    for (const bad of [
      "http://news.test/status/401",
      "http://news.test/status/404",
      "http://news.test/status/500",
      "not a link",
    ]) {
      const r = await w.add(w.organiser, id, [
        { type: "link", url: article() },
        { type: "link", url: bad },
      ]);
      expect(r.ok, bad).toBe(false);
    }
    expect((await w.list(id)).files).toEqual([]);
  });

  it("Confirm each file added makes its own audit entry", async () => {
    const w = await world();
    const id = await w.makeEvent();
    const flyer = await w.stored(w.organiser, id);
    const before = await w.audits();
    const r = await w.add(w.organiser, id, [
      { type: "upload", fileId: flyer, name: "Flyer.png" },
      { type: "link", url: article() },
      { type: "link", url: article() },
    ]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.audits()) - before).toBe(3);
  });

  it("Confirm an upload that isn't the actor's own confirmed event file for this event is refused", async () => {
    const w = await world();
    const id = await w.makeEvent();
    const other = await w.makeEvent({ title: "Another event" });
    const mine = await w.stored(w.organiser, id);
    const unconfirmed = await w.stored(w.organiser, id, {}, false);
    const forOther = await w.stored(w.organiser, other);
    const someoneElses = await w.stored(
      await w.grantedOnly("edit-all-calendars"),
      id,
    );
    const wrongKind = await (async () => {
      const r = await (
        await load("@root/server/actions/files.ts")
      ).requestUpload(w.db, w.organiser, {
        kind: "announcement-image",
        contentType: "image/png",
        size: 1000,
        belongsToType: "announcement",
        belongsToId: id,
      });
      await w.fake.storage.fetch(r.data.url, {
        method: "PUT",
        headers: { "Content-Type": "image/png" },
        body: new Uint8Array(1000).fill(7),
      });
      await (
        await load("@root/server/actions/files.ts")
      ).confirmUpload(w.db, w.organiser, { fileId: r.data.fileId });
      return r.data.fileId as string;
    })();
    for (const fileId of [unconfirmed, forOther, someoneElses, wrongKind]) {
      const r = await w.add(w.organiser, id, [
        { type: "upload", fileId, name: "Nope.png" },
      ]);
      expect(r.ok, fileId).toBe(false);
    }
    expect((await w.list(id)).files).toEqual([]);
    // The same file can't be added twice to different events either.
    const ok = await w.add(w.organiser, id, [
      { type: "upload", fileId: mine, name: "Mine.png" },
    ]);
    expect(ok.ok).toBe(true);
    const again = await w.add(w.organiser, other, [
      { type: "upload", fileId: mine, name: "Mine.png" },
    ]);
    expect(again.ok).toBe(false);
  });

  it("Confirm only whoever may edit the event can add or remove files, and nobody signed in can", async () => {
    const w = await world();
    const id = await w.makeEvent();
    const plain = await w.member();
    const added = await w.add(w.organiser, id, [
      { type: "link", url: article() },
    ]);
    expect(added.ok).toBe(true);
    const [file] = (await w.list(id)).files;

    expect(await w.add(null, id, [{ type: "link", url: article() }])).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.add(plain, id, [{ type: "link", url: article() }])).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await w.remove(plain, id, file!.id as string)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await w.list(id)).files).toHaveLength(1);

    // An event's chair may.
    const chair = await w.member();
    const chaired = await w.makeEvent({ chairIds: [chair.memberId] });
    const r = await w.add(chair, chaired, [{ type: "link", url: article() }]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("Confirm the actions answer not found while the events switch is off", async () => {
    const w = await world();
    const id = await w.makeEvent();
    await w.db.update(w.s.featureSwitches).set({ state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(
      await w.add(w.organiser, id, [{ type: "link", url: article() }]),
    ).toEqual({ ok: false, error: "not-found" });
  });
});

describe("Removing a file from an event", () => {
  it("Confirm removing an uploaded file deletes its stored file and its object, and the audit log records it", async () => {
    const w = await world();
    const id = await w.makeEvent();
    const fileId = await w.stored(w.organiser, id);
    await w.add(w.organiser, id, [
      { type: "upload", fileId, name: "Flyer.png" },
    ]);
    const key = (await w.storedRow(fileId)).key;
    expect(w.fake.keys()).toContain(key);
    const [file] = (await w.list(id)).files;
    const before = await w.audits();

    const r = await w.remove(w.organiser, id, file!.id as string);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.list(id)).files).toEqual([]);
    expect((await w.storedRow(fileId)).deletedAt).not.toBeNull();
    await deleteQueuedObjects(w.db);
    expect(w.fake.keys()).not.toContain(key);
    expect((await w.audits()) - before).toBeGreaterThanOrEqual(1);
  });

  it("Confirm an uploaded file whose removal couldn't be saved is still on the event and still stored", async () => {
    const w = await world();
    const id = await w.makeEvent();
    const fileId = await w.stored(w.organiser, id);
    await w.add(w.organiser, id, [
      { type: "upload", fileId, name: "Flyer.png" },
    ]);
    const { key } = await w.storedRow(fileId);
    const [file] = (await w.list(id)).files;

    await failSaves(w.db);
    await expect(
      w.remove(w.organiser, id, file!.id as string),
    ).rejects.toThrow();
    await deleteQueuedObjects(w.db);
    expect((await w.list(id)).files).toHaveLength(1);
    expect((await w.storedRow(fileId)).deletedAt).toBeNull();
    expect(w.fake.keys()).toContain(key);
  });

  it("Confirm removing a link just takes it off the event", async () => {
    const w = await world();
    const id = await w.makeEvent();
    await w.add(w.organiser, id, [{ type: "link", url: article() }]);
    const [file] = (await w.list(id)).files;
    const r = await w.remove(w.organiser, id, file!.id as string);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.list(id)).files).toEqual([]);
  });

  it("Confirm a file can't be removed through a different event", async () => {
    const w = await world();
    const id = await w.makeEvent();
    const other = await w.makeEvent({ title: "Another event" });
    await w.add(w.organiser, id, [{ type: "link", url: article() }]);
    const [file] = (await w.list(id)).files;
    const r = await w.remove(w.organiser, other, file!.id as string);
    expect(r.ok).toBe(false);
    expect((await w.list(id)).files).toHaveLength(1);
  });
});

describe("Files made with the event itself", () => {
  it("Confirm creating an event with link files adds them in the same transaction, and one that can't be added leaves no event", async () => {
    const w = await world();
    const r = await w.events.createEvent(
      w.db,
      w.organiser,
      w.base({ files: [{ type: "link", url: article() }] }),
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.list(r.data.id)).files).toHaveLength(1);

    const events = async () =>
      ((await w.db.select().from(w.s.events)) as unknown[]).length;
    const before = await events();
    const bad = await w.events.createEvent(
      w.db,
      w.organiser,
      w.base({
        title: "Never made",
        files: [{ type: "link", url: "http://news.test/status/404" }],
      }),
    );
    expect(bad.ok).toBe(false);
    expect(await events()).toBe(before);
  });

  it("Confirm saving an event with new files adds them next to the saved ones, and one that can't be added keeps the other changes out", async () => {
    const w = await world();
    const id = await w.makeEvent();
    await w.add(w.organiser, id, [{ type: "link", url: article() }]);
    const fileId = await w.stored(w.organiser, id);
    const r = await w.events.updateEvent(w.db, w.organiser, {
      id,
      ...w.base({
        title: "Renamed",
        files: [
          { type: "upload", fileId, name: "Flyer.png" },
          { type: "link", url: article() },
        ],
      }),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.list(id)).files).toHaveLength(3);

    const bad = await w.events.updateEvent(w.db, w.organiser, {
      id,
      ...w.base({
        title: "Renamed again",
        files: [{ type: "link", url: "http://news.test/status/404" }],
      }),
    });
    expect(bad.ok).toBe(false);
    const [row] = (await w.db.select().from(w.s.events)) as { title: string }[];
    expect(row!.title).toBe("Renamed");
    expect((await w.list(id)).files).toHaveLength(3);
  });
});
