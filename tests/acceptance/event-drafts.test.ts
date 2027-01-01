/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for event drafts, server side. Vitest + PGlite and the fake
// R2. The screens (the form, the Drafts drawer, the Events pages) are in
// event-drafts.spec.ts (Playwright).
//
// The surface these tests build to:
//   table event_drafts (schema.ts: eventDrafts): id (the id the event will
//     have), member_id, form (jsonb), created_at, updated_at. A draft is never
//     a row of events.
//   server/event-drafts.ts
//     getEventDraft(db, memberId, id) -> { id, form, updatedAt } | null
//       (null for anyone but the maker)
//     listEventDrafts(db, memberId) -> the member's own drafts, newest saved first
//     usedByEventDraft() -> SQL condition over stored_files for the daily clean-up
//   server/actions/event-drafts.ts
//     saveEventDraft(db, actor, { id, form }): makes the draft on the first
//       save, replaces the form after; { ok: true }
//     discardEventDraft(db, actor, { id }): deletes the draft and its pictures
//       and files; { ok: false } for anyone but the maker
//   server/actions/events.ts: createEvent with `id` set to a draft's id makes
//     the event, removes the draft and keeps the draft's uploaded files on the
//     event (`files` as for any new event).
//   Uploads for a draft are made with requestUpload / confirmUpload from
//   server/actions/files.ts (kind "event-file", belongsToType "event",
//   belongsToId the draft's id), as they are for an event.
//
// Dates: "today" is pinned to 2027-02-10 (20:00 UTC); the event is on 2027-03-02.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteQueuedObjects } from "../support/stored-objects.ts";
import { createFakeR2 } from "./support/fake-r2.ts";

vi.setConfig({ testTimeout: 120_000 });

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const PINNED = new Date("2027-02-10T20:00:00Z");
const KB = 1024;
const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = "a-long-made-up-password-for-tests";

const open: { close: () => Promise<void> }[] = [];
let savedSwitches: string | undefined;
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/storage/client.ts")).resetStorage();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

async function world() {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const fake = createFakeR2({ now: () => clock.now() });
  (await load("@root/server/storage/client.ts")).setStorage(fake.storage);

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { createAccount } = await load("@root/server/accounts.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  for (const name of ["requirements", "events", "remove-members"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  let n = 0;
  const grantedOnly = async (...permissions: string[]) => {
    const email = `person${++n}@example.test`;
    const { id: accountId } = await createAccount(db, {
      email,
      password: PASSWORD,
      name: `Test Person${n}`,
    });
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email,
      accountId,
    });
    if (permissions.length) {
      const role = await insert(s.roles, { name: `Role ${m.id}` });
      for (const permission of permissions) {
        await insert(s.rolePermissions, { roleId: role.id, permission });
      }
      await insert(s.grants, {
        roleId: role.id,
        termId: term.id,
        memberId: m.id,
      });
    }
    return { memberId: m.id };
  };

  const setter = await grantedOnly("set-requirements");
  const service = (
    await (
      await load("@root/server/actions/requirements.ts")
    ).createRequirement(db, setter, { name: "Service", kind: "hours" })
  ).data.id as string;

  const events = await load("@root/server/actions/events.ts");
  const drafts = await load("@root/server/actions/event-drafts.ts");
  const lib = await load("@root/server/event-drafts.ts");
  const files = await load("@root/server/actions/files.ts");

  const maker = await grantedOnly("edit-all-calendars");
  const base = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });

  const save = (
    actor: unknown,
    id: string,
    form: Record<string, unknown> = { title: "Beach cleanup" },
  ) => drafts.saveEventDraft(db, actor, { id, form });
  const discard = (actor: unknown, id: string) =>
    drafts.discardEventDraft(db, actor, { id });

  /** What the browser does: a link, a PUT of the bytes, then the confirmation. */
  const upload = async (
    actor: { memberId: string },
    belongsToId: string,
    confirm = true,
  ) => {
    const size = 820 * KB;
    const r = await files.requestUpload(db, actor, {
      kind: "event-file",
      contentType: "image/png",
      size,
      belongsToType: "event",
      belongsToId,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const put = await fake.storage.fetch(r.data.url, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array(size).fill(7),
    });
    expect(put.status).toBe(200);
    if (confirm) {
      const c = await files.confirmUpload(db, actor, { fileId: r.data.fileId });
      expect(c.ok, JSON.stringify(c)).toBe(true);
    }
    return r.data.fileId as string;
  };
  const fileRow = async (id: string) =>
    ((await db.select().from(s.storedFiles)) as any[]).find(
      (f) => f.id === id,
    )!;
  const eventRows = async (id: string) =>
    ((await db.select().from(s.events)) as any[]).filter((e) => e.id === id);
  /** Every table that holds the id anywhere in a row, by name. */
  const tablesMentioning = async (id: string) => {
    const names = (
      await db.$client.query(
        `select table_name from information_schema.tables
         where table_schema = 'public' and table_type = 'BASE TABLE'`,
      )
    ).rows.map((r: any) => r.table_name as string);
    const found: string[] = [];
    for (const name of names) {
      const r = await db.$client.query(
        `select count(*)::int as n from "${name}" t where t::text like $1`,
        [`%${id}%`],
      );
      if (r.rows[0].n > 0) found.push(name);
    }
    return found.sort();
  };

  return {
    db,
    s,
    clock,
    fake,
    term,
    insert,
    events,
    lib,
    grantedOnly,
    maker,
    base,
    save,
    discard,
    upload,
    fileRow,
    eventRows,
    tablesMentioning,
    service,
  };
}

describe("Saving a draft", () => {
  it("Confirm the first save makes a draft that is not an event, and later saves replace its form", async () => {
    const w = await world();
    const id = randomUUID();
    expect(await w.lib.getEventDraft(w.db, w.maker.memberId, id)).toBeNull();

    const first = await w.save(w.maker, id, { title: "Bea" });
    expect(first.ok, JSON.stringify(first)).toBe(true);
    const second = await w.save(w.maker, id, { title: "Beach cleanup" });
    expect(second.ok, JSON.stringify(second)).toBe(true);

    const draft = await w.lib.getEventDraft(w.db, w.maker.memberId, id);
    expect(draft.form.title).toBe("Beach cleanup");
    const mine = await w.lib.listEventDrafts(w.db, w.maker.memberId);
    expect(mine.map((d: any) => d.id)).toEqual([id]);
    expect(await w.eventRows(id)).toHaveLength(0);
  });

  it("Confirm drafts are listed newest saved first, and only for their maker", async () => {
    const w = await world();
    const other = await w.grantedOnly("edit-all-calendars");
    const older = randomUUID();
    const newer = randomUUID();
    const theirs = randomUUID();
    await w.save(w.maker, older, { title: "Older" });
    w.clock.pinClock(new Date(PINNED.getTime() + 60_000));
    await w.save(w.maker, newer, { title: "Newer" });
    await w.save(other, theirs, { title: "Theirs" });

    const mine = await w.lib.listEventDrafts(w.db, w.maker.memberId);
    expect(mine.map((d: any) => d.id)).toEqual([newer, older]);
    const others = await w.lib.listEventDrafts(w.db, other.memberId);
    expect(others.map((d: any) => d.id)).toEqual([theirs]);
    expect(await w.lib.getEventDraft(w.db, other.memberId, older)).toBeNull();
  });

  it("Confirm someone else cannot overwrite, read or discard a draft, and it is left as it was", async () => {
    const w = await world();
    const calendarEditor = await w.grantedOnly("edit-all-calendars");
    const id = randomUUID();
    await w.save(w.maker, id, { title: "Mine" });

    const overwrite = await w.save(calendarEditor, id, { title: "Taken" });
    expect(overwrite.ok).toBe(false);
    const thrown = await w.discard(calendarEditor, id);
    expect(thrown.ok).toBe(false);

    const draft = await w.lib.getEventDraft(w.db, w.maker.memberId, id);
    expect(draft.form.title).toBe("Mine");
  });

  it("Confirm a member who may not add or suggest events cannot keep a draft", async () => {
    const w = await world();
    const plain = await w.grantedOnly();
    const id = randomUUID();
    const r = await w.save(plain, id);
    expect(r.ok).toBe(false);
    expect(await w.lib.listEventDrafts(w.db, plain.memberId)).toHaveLength(0);
  });
});

describe("A draft is private", () => {
  it("Confirm a draft leaves no trace anywhere but its own table: no event, notice, sign-up or Google Calendar entry", async () => {
    const w = await world();
    const id = randomUUID();
    await w.save(w.maker, id, { title: "Secret plans" });
    await w.save(w.maker, id, { title: "Secret plans, edited" });
    expect(await w.tablesMentioning(id)).toEqual(["event_drafts"]);
  });

  it("Confirm a draft's pictures and files appear in no event's files", async () => {
    const w = await world();
    const id = randomUUID();
    await w.save(w.maker, id);
    await w.upload(w.maker, id);
    const links = (await w.db.select().from(w.s.eventFiles)) as any[];
    expect(links.filter((l) => l.eventId === id)).toHaveLength(0);
    expect(await w.eventRows(id)).toHaveLength(0);
  });
});

describe("Creating the event from a draft", () => {
  it("Confirm creating from a draft makes an ordinary event with the draft's id, removes the draft and keeps its files", async () => {
    const w = await world();
    const id = randomUUID();
    await w.save(w.maker, id, { title: "Beach cleanup" });
    const fileId = await w.upload(w.maker, id);

    const made = await w.events.createEvent(
      w.db,
      w.maker,
      w.base({
        id,
        files: [{ type: "upload", fileId, name: "flyer.png" }],
      }),
    );
    expect(made.ok, JSON.stringify(made)).toBe(true);
    expect(made.data.id).toBe(id);

    expect(await w.eventRows(id)).toHaveLength(1);
    expect(await w.lib.getEventDraft(w.db, w.maker.memberId, id)).toBeNull();
    expect(await w.lib.listEventDrafts(w.db, w.maker.memberId)).toHaveLength(0);
    const links = ((await w.db.select().from(w.s.eventFiles)) as any[]).filter(
      (l) => l.eventId === id,
    );
    expect(links.map((l) => l.storedFileId)).toEqual([fileId]);
    expect((await w.fileRow(fileId)).deletedAt).toBeNull();
  });

  it("Confirm saving a draft after its event was made does not bring the draft back", async () => {
    const w = await world();
    const id = randomUUID();
    await w.save(w.maker, id);
    const made = await w.events.createEvent(w.db, w.maker, w.base({ id }));
    expect(made.ok, JSON.stringify(made)).toBe(true);

    await w.save(w.maker, id, { title: "Late save from a closing tab" });
    expect(await w.lib.listEventDrafts(w.db, w.maker.memberId)).toHaveLength(0);
  });
});

describe("What a draft's files do", () => {
  it("Confirm discarding a draft deletes it with its pictures and files", async () => {
    const w = await world();
    const id = randomUUID();
    await w.save(w.maker, id);
    const a = await w.upload(w.maker, id);
    const b = await w.upload(w.maker, id);

    const r = await w.discard(w.maker, id);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await deleteQueuedObjects(w.db);

    expect(await w.lib.getEventDraft(w.db, w.maker.memberId, id)).toBeNull();
    expect((await w.fileRow(a)).deletedAt).toBeTruthy();
    expect((await w.fileRow(b)).deletedAt).toBeTruthy();
  });

  it("Confirm deleting an event deletes its pictures and files", async () => {
    const w = await world();
    const id = randomUUID();
    await w.save(w.maker, id);
    const fileId = await w.upload(w.maker, id);
    const made = await w.events.createEvent(
      w.db,
      w.maker,
      w.base({ id, files: [{ type: "upload", fileId, name: "flyer.png" }] }),
    );
    expect(made.ok, JSON.stringify(made)).toBe(true);

    const gone = await w.events.deleteEvent(w.db, w.maker, {
      id,
      applyTo: "this",
    });
    expect(gone.ok, JSON.stringify(gone)).toBe(true);
    await deleteQueuedObjects(w.db);
    expect((await w.fileRow(fileId)).deletedAt).toBeTruthy();
  });

  it("Confirm the daily clean-up leaves a draft and its finished upload alone, and still deletes a stray old unconfirmed upload", async () => {
    const w = await world();
    const { sweepUnconfirmedUploads } = await load(
      "@root/server/storage/sweep.ts",
    );
    const id = randomUUID();
    await w.save(w.maker, id);
    const confirmed = await w.upload(w.maker, id);
    const strayEvent = randomUUID();
    const stray = await w.upload(w.maker, strayEvent, false);

    w.clock.pinClock(new Date(PINNED.getTime() + 3 * DAY));
    await sweepUnconfirmedUploads(w.db);
    await deleteQueuedObjects(w.db);

    expect((await w.fileRow(confirmed)).deletedAt).toBeNull();
    expect(
      await w.lib.getEventDraft(w.db, w.maker.memberId, id),
    ).not.toBeNull();
    expect((await w.fileRow(stray)).deletedAt).toBeTruthy();
  });

  it("Confirm the clean-up deletes a discarded draft's old upload that was somehow left", async () => {
    const w = await world();
    const { sweepUnconfirmedUploads } = await load(
      "@root/server/storage/sweep.ts",
    );
    const id = randomUUID();
    await w.save(w.maker, id);
    const left = await w.upload(w.maker, id, false);
    await w.db.$client.query(`delete from event_drafts where id = $1`, [id]);

    w.clock.pinClock(new Date(PINNED.getTime() + 3 * DAY));
    await sweepUnconfirmedUploads(w.db);
    await deleteQueuedObjects(w.db);
    expect((await w.fileRow(left)).deletedAt).toBeTruthy();
  });
});

describe("Deleting an account", () => {
  it("Confirm deleting an account deletes the person's drafts and their pictures and files, and nobody else's", async () => {
    const w = await world();
    const officer = await w.grantedOnly("delete-an-account");
    const other = await w.grantedOnly("edit-all-calendars");
    const mine = randomUUID();
    const theirs = randomUUID();
    await w.save(w.maker, mine);
    const myFile = await w.upload(w.maker, mine);
    await w.save(other, theirs);
    const theirFile = await w.upload(other, theirs);

    const members = await load("@root/server/actions/members.ts");
    const r = await members.deleteAccount(w.db, officer, {
      memberId: w.maker.memberId,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await deleteQueuedObjects(w.db);

    expect(await w.lib.listEventDrafts(w.db, w.maker.memberId)).toHaveLength(0);
    expect((await w.fileRow(myFile)).deletedAt).toBeTruthy();
    expect(
      await w.lib.getEventDraft(w.db, other.memberId, theirs),
    ).not.toBeNull();
    expect((await w.fileRow(theirFile)).deletedAt).toBeNull();
  });
});

describe("Editing an event that exists", () => {
  it("Confirm editing an existing event makes no draft", async () => {
    const w = await world();
    const made = await w.events.createEvent(w.db, w.maker, w.base());
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const r = await w.events.updateEvent(w.db, w.maker, {
      id: made.data.id,
      applyTo: "this",
      ...w.base({ title: "Beach cleanup, renamed" }),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.lib.listEventDrafts(w.db, w.maker.memberId)).toHaveLength(0);
  });
});

describe("A leftover draft row for an id that is now an event", () => {
  /** An event made from a draft, with a stored file, and then a draft row for the same id, as a save that landed just after Create leaves. */
  async function eventWithLeftoverDraft(w: Awaited<ReturnType<typeof world>>) {
    const id = randomUUID();
    await w.save(w.maker, id);
    const fileId = await w.upload(w.maker, id);
    const made = await w.events.createEvent(
      w.db,
      w.maker,
      w.base({ id, files: [{ type: "upload", fileId, name: "flyer.png" }] }),
    );
    expect(made.ok, JSON.stringify(made)).toBe(true);
    await w.insert(w.s.eventDrafts, {
      id,
      memberId: w.maker.memberId,
      form: { title: "Late save" },
    });
    return { id, fileId };
  }

  it("Confirm discarding a leftover draft row never deletes the existing event's pictures and files", async () => {
    const w = await world();
    const { id, fileId } = await eventWithLeftoverDraft(w);

    await w.discard(w.maker, id);
    await deleteQueuedObjects(w.db);

    expect(await w.eventRows(id)).toHaveLength(1);
    expect((await w.fileRow(fileId)).deletedAt).toBeNull();
  });

  it("Confirm deleting the maker's account never deletes the files of an event that a leftover draft row has the id of", async () => {
    const w = await world();
    const officer = await w.grantedOnly("delete-an-account");
    const { fileId } = await eventWithLeftoverDraft(w);

    const r = await (
      await load("@root/server/actions/members.ts")
    ).deleteAccount(w.db, officer, { memberId: w.maker.memberId });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await deleteQueuedObjects(w.db);

    expect((await w.fileRow(fileId)).deletedAt).toBeNull();
  });

  it("Confirm saving a draft for an id that already is an event saves nothing", async () => {
    const w = await world();
    const id = randomUUID();
    const made = await w.events.createEvent(w.db, w.maker, w.base({ id }));
    expect(made.ok, JSON.stringify(made)).toBe(true);

    await w.save(w.maker, id, { title: "Late save" });

    expect(await w.lib.listEventDrafts(w.db, w.maker.memberId)).toHaveLength(0);
    const rows = await w.db.$client.query(
      `select id from event_drafts where id = $1`,
      [id],
    );
    expect(rows.rows).toHaveLength(0);
  });

  it("Confirm creating the event while its draft is being saved never leaves a draft row for an event", async () => {
    const w = await world();
    for (let i = 0; i < 5; i++) {
      for (const draftFirst of [true, false]) {
        const id = randomUUID();
        if (draftFirst) await w.save(w.maker, id);
        await Promise.allSettled([
          w.events.createEvent(w.db, w.maker, w.base({ id })),
          w.save(w.maker, id, { title: `Racing save ${i}` }),
        ]);
        expect(await w.eventRows(id), `event ${i}`).toHaveLength(1);
        const rows = await w.db.$client.query(
          `select id from event_drafts where id = $1`,
          [id],
        );
        expect(rows.rows, `draft row ${i} ${draftFirst}`).toHaveLength(0);
      }
    }
  });
});
