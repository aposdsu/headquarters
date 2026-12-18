// Acceptance tests for the member timeline, server side: the notes' actions,
// who the timeline read gives notes to, and the feature switch. Vitest +
// PGlite. The screen is in member-timeline.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/actions/timeline.ts
//     memberTimeline      a read; { memberId }. Any signed-in member; notes are
//                         in its data only for someone with "manage-the-roster".
//     addTimelineNote     { memberId, date: "yyyy-mm-dd", note }, needs
//                         "manage-the-roster"; data has the new note's { id }.
//     deleteTimelineNote  { noteId }; only for the officer who wrote it.
//     All three behind the `member-timeline` switch.
//
// The switched-off server of the end-to-end run has the roster off too, so the
// profile itself is gone there and can't show what this switch alone does.
// That is checked here: with only this switch off, the read the profile draws
// its timeline from and both actions answer not found.
//
// Terms (the chapter's time zone is America/Los_Angeles):
//   last term    2026-08-24 .. 2026-12-18
//   current term 2027-01-19 .. 2027-05-14
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("@root/server/clock.ts")).unpinClock();
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  while (open.length) await open.pop()!.close();
});

const NOTE = "Asked about transferring to another chapter";

async function world() {
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-10T20:00:00Z"),
  );
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const last = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const current = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  const grantedOnly = async (permission: string, termId = current.id) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${++n}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, { roleId: role.id, termId, memberId: m.id });
    return m;
  };
  const officer = () => grantedOnly("manage-the-roster");

  const actions = await load("@root/server/actions/timeline.ts");
  const add = (actorId: string, memberId: string, extra = {}) =>
    actions.addTimelineNote(
      db,
      { memberId: actorId },
      { memberId, date: "2027-02-01", note: NOTE, ...extra },
    );
  const read = (actorId: string, memberId: string) =>
    actions.memberTimeline(db, { memberId: actorId }, { memberId });
  const remove = (actorId: string, noteId: string) =>
    actions.deleteTimelineNote(db, { memberId: actorId }, { noteId });
  const audit = async () =>
    (await db.select().from(s.auditLog)) as Record<string, unknown>[];
  /** True when the reader's timeline for the member holds the text. */
  const sees = async (
    readerId: string,
    memberId: string,
    text: string = NOTE,
  ) => {
    const result = await read(readerId, memberId);
    expect(result.ok).toBe(true);
    return JSON.stringify(result.data).includes(text);
  };
  const switchOff = async () => {
    await insert(s.featureSwitches, { name: "member-timeline", state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  return {
    db,
    actions,
    last,
    member,
    admin,
    grantedOnly,
    officer,
    add,
    read,
    remove,
    audit,
    sees,
    switchOff,
  };
}

describe("Timeline notes", () => {
  it("Confirm a note an officer with Manage the roster adds is read only by people who manage the roster", async () => {
    const w = await world();
    const officer = await w.officer();
    const other = await w.officer();
    const admin = await w.admin();
    const subject = await w.member();
    const plain = await w.member();
    const otherPermission = await w.grantedOnly("edit-all-calendars");
    const former = await w.grantedOnly("manage-the-roster", w.last.id);

    expect((await w.add(officer.id, subject.id)).ok).toBe(true);

    for (const who of [officer, other, admin]) {
      expect(await w.sees(who.id, subject.id)).toBe(true);
    }
    // The member the note is about included.
    for (const who of [subject, plain, otherPermission, former]) {
      expect(await w.sees(who.id, subject.id)).toBe(false);
    }

    const entries = await w.audit();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorMemberId: officer.id });
    expect(JSON.stringify(entries[0])).not.toContain(NOTE);
  });

  it("Confirm adding a note is refused without Manage the roster, signed out, or with no text or no real date", async () => {
    const w = await world();
    const officer = await w.officer();
    const subject = await w.member();
    const otherPermission = await w.grantedOnly("edit-all-calendars");
    const former = await w.grantedOnly("manage-the-roster", w.last.id);

    for (const who of [subject, otherPermission, former]) {
      expect(await w.add(who.id, subject.id)).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(
      await w.actions.addTimelineNote(w.db, null, {
        memberId: subject.id,
        date: "2027-02-01",
        note: NOTE,
      }),
    ).toEqual({ ok: false, error: "not-signed-in" });
    for (const bad of [{ note: "   " }, { date: "" }, { date: "2027-02-30" }]) {
      expect(
        await w.add(officer.id, subject.id, bad),
        JSON.stringify(bad),
      ).toMatchObject({ ok: false, error: "invalid-input" });
    }

    expect(await w.sees(officer.id, subject.id)).toBe(false);
    expect(await w.audit()).toEqual([]);
  });

  it("Confirm only the officer who wrote a note can delete it, not even an admin", async () => {
    const w = await world();
    const author = await w.officer();
    const other = await w.officer();
    const admin = await w.admin();
    const subject = await w.member();
    const added = await w.add(author.id, subject.id);
    expect(added.ok).toBe(true);

    for (const who of [other, admin, subject]) {
      expect(await w.remove(who.id, added.data.id)).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.sees(author.id, subject.id)).toBe(true);

    expect((await w.remove(author.id, added.data.id)).ok).toBe(true);
    expect(await w.sees(author.id, subject.id)).toBe(false);
    const entries = await w.audit();
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.actorMemberId)).toEqual([author.id, author.id]);
    expect(JSON.stringify(entries)).not.toContain(NOTE);
  });
});

describe("The member timeline switch", () => {
  it("Confirm the member-timeline feature switch is in the fixed list", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    expect(FEATURES.map((f: { name: string }) => f.name)).toContain(
      "member-timeline",
    );
  });

  it("Confirm the timeline and its notes answer not found while the member timeline switch is off", async () => {
    const w = await world();
    const author = await w.officer();
    const subject = await w.member();
    const added = await w.add(author.id, subject.id);
    expect(added.ok).toBe(true);
    await w.switchOff();

    const notFound = { ok: false, error: "not-found" };
    expect(await w.read(author.id, subject.id)).toEqual(notFound);
    expect(await w.read(subject.id, subject.id)).toEqual(notFound);
    expect(await w.add(author.id, subject.id)).toEqual(notFound);
    expect(await w.remove(author.id, added.data.id)).toEqual(notFound);
    expect(await w.audit()).toHaveLength(1);
  });
});
