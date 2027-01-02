import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  cancelEvent,
  createEvent,
  signUpForEvent,
} from "@/server/actions/events.ts";
import {
  importPeople,
  previewPeopleImport,
} from "@/server/actions/import-people.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import * as s from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// The first try went through and its answer never came. Something is changed
// and it's sent again. (Things made one at a time are in first-try.test.ts.)

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;
let admin: { memberId: string };
beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db.insert(s.terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const [member] = await t.db
    .insert(s.members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(s.admins).values({ memberId: member!.id });
  admin = { memberId: member!.id };
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});
const audited = async (action: string) =>
  (await t.db.select().from(s.auditLog))
    .filter((a) => a.action === action)
    .map((a) => a.summary);

describe("an import", () => {
  let active: string;
  let alumni: string;
  beforeEach(async () => {
    const types = await t.db
      .insert(s.accountTypes)
      .values([{ name: "Active" }, { name: "Alumni" }])
      .returning();
    [active, alumni] = types.map((a) => a.id) as [string, string];
  });

  const person = (first: string, type: string) => ({
    id: randomUUID(),
    name: "",
    email: "",
    apoonline: {
      "First Name": first,
      "Last Name": "Import",
      "Login Email": `${first.toLowerCase()}@example.test`,
      "Account Type": type,
    } as Record<string, string>,
  });
  type Rows = ReturnType<typeof person>[];
  type Kinds = Record<string, string | null>;
  // A new preview gives each try an id of its own.
  const send = async (rows: Rows, kinds: Kinds, who = admin) => {
    const r = await importPeople(t.db, who, { id: randomUUID(), rows, kinds });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r;
  };
  const typeOf = async (id: string) =>
    (
      await t.db
        .select()
        .from(s.memberAccountTypes)
        .where(eq(s.memberAccountTypes.memberId, id))
    ).map((a) => a.accountTypeId);

  it("says the first was kept when a match was changed, and not for the same again", async () => {
    const rows = [person("Ana", "Active"), person("Ben", "Associate")];
    const kinds = { Active: active, Associate: active };
    const first = await send(rows, kinds);
    expect(first.data).toMatchObject({ imported: 2 });
    expect(first.data.keptAsMade).toBeUndefined();

    const same = await send(rows, kinds);
    expect(same.data).toMatchObject({ madeBefore: 2 });
    expect(same.data.keptAsMade).toBeUndefined();
    expect(same.keptFirst).toBeUndefined();

    const changed = await send(rows, { Active: active, Associate: alumni });
    expect(changed.keptFirst).toBe(true);
    expect(changed.data).toMatchObject({
      imported: 0,
      madeBefore: 2,
      keptAsMade: 1,
    });
    expect(await typeOf(rows[1]!.id)).toEqual([active]);
    expect(await audited("invitations.import")).toHaveLength(1);
  });

  it("counts people it's now told not to import, and ones whose details were matched differently", async () => {
    const rows = [person("Ana", "Active"), person("Ben", "Associate")];
    await send(rows, { Active: active, Associate: active });
    const [ana, ben] = rows as [Rows[0], Rows[0]];
    const renamed = {
      ...ana!,
      apoonline: { ...ana!.apoonline, "First Name": "Anna" },
    };
    const changed = await send([renamed, ben!], {
      Active: active,
      Associate: null,
    });
    expect(changed.data).toMatchObject({ imported: 0, keptAsMade: 2 });
  });

  it("adds the people it can now, holds their invitations, and counts only the ones it kept", async () => {
    const rows = [
      person("Ana", "Active"),
      person("Ben", "Associate"),
      person("Cal", "Alumnus"),
    ];
    await send(rows, { Active: active, Associate: active, Alumnus: null });
    const held = async (id: string) =>
      (
        await t.db
          .select({ reason: s.invitations.notSentReason })
          .from(s.invitations)
          .where(eq(s.invitations.memberId, id))
      ).map((i) => i.reason);
    expect(await held(rows[2]!.id)).toEqual([]);

    const changed = await send(rows, {
      Active: active,
      Associate: alumni,
      Alumnus: alumni,
    });
    // Part of what was changed was saved, so it isn't all the first try's.
    expect(changed.keptFirst).toBeUndefined();
    expect(changed.data).toMatchObject({
      imported: 1,
      madeBefore: 2,
      keptAsMade: 1,
    });
    expect(await typeOf(rows[2]!.id)).toEqual([alumni]);
    // Invited like the others, held until someone sends them.
    expect(await held(rows[2]!.id)).toEqual(["held"]);
  });

  it("has nothing to say when the change was only about people it adds now", async () => {
    const rows = [person("Ana", "Active"), person("Cal", "Alumnus")];
    await send(rows, { Active: active, Alumnus: null });
    const changed = await send(rows, { Active: active, Alumnus: alumni });
    expect(changed.data.imported).toBe(1);
    expect(changed.data.keptAsMade).toBeUndefined();
  });

  it("doesn't take a member's own change since for the officer's", async () => {
    const rows = [person("Ana", "Active")];
    await send(rows, { Active: active });
    await t.db
      .update(s.members)
      .set({ preferredFirstName: "Annie", phone: "(619) 555-0134" })
      .where(eq(s.members.id, rows[0]!.id));
    const again = await send(rows, { Active: active });
    expect(again.data.keptAsMade).toBeUndefined();
  });

  it("shows whoever the first try made as already in HQ, even matched to Don't import", async () => {
    const rows = [person("Ana", "Active"), person("Cal", "Alumnus")];
    await send(rows, { Active: active, Alumnus: null });
    const preview = await previewPeopleImport(t.db, admin, {
      rows,
      kinds: { Active: null, Alumnus: alumni },
    });
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.data).toMatchObject({
      ready: 1,
      existing: 1,
      // Apart from members who were in HQ before this file.
      fromFirstTry: 1,
      wontImport: 0,
      rows: [{ result: "existing", toCheck: false }, { result: "ready" }],
    });
  });

  it("still calls a second row with the same email a duplicate, and fills nothing in from it", async () => {
    const first = person("Ana", "Active");
    const twin = {
      ...person("Ana", "Active"),
      apoonline: { ...first.apoonline, "Phone Number": "(619) 555-0134" },
    };
    const kinds = { Active: active };
    const results = async () => {
      const r = await previewPeopleImport(t.db, admin, {
        rows: [first, twin],
        kinds,
      });
      if (!r.ok) throw new Error(JSON.stringify(r));
      return r.data;
    };
    expect((await results()).rows.map((r) => r.result)).toEqual([
      "ready",
      "duplicate",
    ]);
    await send([first, twin], kinds);

    const after = await results();
    expect(after.rows.map((r) => r.result)).toEqual(["existing", "duplicate"]);
    expect(after).toMatchObject({ ready: 0, existing: 1, fromFirstTry: 1 });
    const again = await send([first, twin], kinds);
    expect(again.data).toMatchObject({ imported: 0, skipped: 1 });
    const [ana] = await t.db
      .select({ phone: s.members.phone })
      .from(s.members)
      .where(eq(s.members.id, first.id));
    expect(ana).toEqual({ phone: null });
  });
});

async function newEvent(more: object = {}) {
  const requirement = await createRequirement(t.db, admin, {
    name: "Service",
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const event = await createEvent(t.db, admin, {
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: requirement.data.id, credit: "2h" }],
    ...more,
  });
  if (!event.ok) throw new Error(JSON.stringify(event));
  return event.data.id;
}

describe("cancelling an event", () => {
  const cancel = async (input: object) => {
    const r = await cancelEvent(t.db, admin, input);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r;
  };
  const messages = async () =>
    (await t.db.select().from(s.events).orderBy(s.events.startsAt)).map(
      (e) => e.cancelMessage,
    );

  it("says the first was kept when the message was changed, and not for the same again", async () => {
    const id = await newEvent();
    const input = { id, applyTo: "this", message: "It's raining." };
    expect((await cancel(input)).keptFirst).toBeUndefined();
    expect((await cancel(input)).keptFirst).toBeUndefined();
    const changed = await cancel({ ...input, message: "The beach is closed." });
    expect(changed.keptFirst).toBe(true);
    expect(changed.data).toMatchObject({ cancelled: 0, before: null });
    expect(await messages()).toEqual(["It's raining."]);
    expect(await audited("events.cancel")).toHaveLength(1);
  });

  it("says this date's people have the first message when the second try cancels more dates", async () => {
    const id = await newEvent({
      repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 4 } },
    });
    await cancel({ id, applyTo: "this", message: "It's raining." });
    const dates = (await messages()).length;
    expect(dates).toBeGreaterThan(1);
    const all = await cancel({
      id,
      applyTo: "all",
      message: "The beach is closed.",
    });
    expect(all.keptFirst).toBeUndefined();
    expect(all.data).toMatchObject({
      cancelled: dates - 1,
      before: { isOwn: true, dates: 1, day: "Tue, Mar 2" },
    });
    expect(await messages()).toEqual([
      "It's raining.",
      ...Array<string>(dates - 1).fill("The beach is closed."),
    ]);
  });
});

describe("cancelling the rest of a series after a first try", () => {
  const cancel = async (id: string, applyTo: string, message?: string) => {
    const r = await cancelEvent(t.db, admin, { id, applyTo, message });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.data;
  };
  const series = async () => {
    await newEvent({
      repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 4 } },
    });
    const dates = await t.db
      .select({ id: s.events.id })
      .from(s.events)
      .orderBy(s.events.startsAt);
    return dates.map((d) => d.id);
  };

  it("counts every date the first try cancelled, and none someone cancelled before it", async () => {
    const [, second, third, last] = (await series()) as string[];
    await cancel(last!, "this", "The hall is closed.");
    pinClock(new Date("2027-02-11T20:00:00Z"));
    expect(await cancel(second!, "following", "It's raining.")).toMatchObject({
      cancelled: 2,
      before: null,
    });
    expect(third).toBeDefined();
    expect(await cancel(second!, "all", "The beach is closed.")).toMatchObject({
      cancelled: 1,
      before: { isOwn: true, dates: 2, day: "Tue, Mar 9" },
    });
  });

  it("counts them when the message was taken out", async () => {
    const [first] = (await series()) as string[];
    await cancel(first!, "this", "It's raining.");
    expect(await cancel(first!, "all")).toMatchObject({
      before: { isOwn: true, dates: 1 },
    });
  });

  it("says who had cancelled it when another officer was first, and keeps their message", async () => {
    const [first] = (await series()) as string[];
    const [other] = await t.db
      .insert(s.members)
      .values({ firstName: "Priya", lastName: "Raman" })
      .returning();
    await t.db.insert(s.admins).values({ memberId: other!.id });
    const theirs = await cancelEvent(
      t.db,
      { memberId: other!.id },
      { id: first, applyTo: "this", message: "The hall is closed." },
    );
    expect(theirs).toMatchObject({ ok: true, data: { before: null } });

    const mine = await cancelEvent(t.db, admin, {
      id: first,
      applyTo: "this",
      message: "It's raining.",
    });
    expect(mine).toMatchObject({
      ok: true,
      data: {
        cancelled: 0,
        before: { isOwn: false, by: "Priya Raman", dates: 1 },
      },
    });
    expect(mine).not.toHaveProperty("keptFirst");
    // The rest of the series is still theirs to cancel, with their own words.
    expect(await cancel(first!, "all", "It's raining.")).toMatchObject({
      cancelled: 3,
      before: { isOwn: false, by: "Priya Raman", dates: 1 },
    });
    const said = await t.db
      .select({ message: s.events.cancelMessage })
      .from(s.events)
      .orderBy(s.events.startsAt);
    expect(said.map((e) => e.message)).toEqual([
      "The hall is closed.",
      ...Array<string>(3).fill("It's raining."),
    ]);
  });

  it("starts at the other officer's first date, and doesn't name a former member", async () => {
    const [, , third] = (await series()) as string[];
    const [other] = await t.db
      .insert(s.members)
      .values({ firstName: "Priya", lastName: "Raman" })
      .returning();
    await t.db.insert(s.admins).values({ memberId: other!.id });
    await cancelEvent(
      t.db,
      { memberId: other!.id },
      { id: third, applyTo: "all", message: "Rain." },
    );
    await t.db
      .update(s.members)
      .set({ removedAt: new Date(), deletedAt: new Date() })
      .where(eq(s.members.id, other!.id));
    expect(await cancel(third!, "all", "It's raining.")).toMatchObject({
      cancelled: 0,
      before: { isOwn: false, by: null, dates: 4, day: "Tue, Mar 2" },
    });
  });

  it("has nothing to say when only the dates changed", async () => {
    const [first] = (await series()) as string[];
    await cancel(first!, "this", "It's raining.");
    expect(await cancel(first!, "all", "It's raining.")).toMatchObject({
      cancelled: 3,
      before: null,
    });
  });
});

describe("a sign-up", () => {
  let id: string;
  beforeEach(async () => {
    id = await newEvent();
  });
  const signUp = async (note?: string, noteForEveryone?: boolean) => {
    const r = await signUpForEvent(t.db, admin, { id, note, noteForEveryone });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.data;
  };
  const saved = async () =>
    (
      await t.db
        .select()
        .from(s.eventSignUps)
        .where(eq(s.eventSignUps.eventId, id))
    ).map(({ note, noteForEveryone }) => ({ note, noteForEveryone }));

  it("saves the note as it was changed, once, and who sees it", async () => {
    await signUp("I'll be late.", false);
    expect(await signUp("I'll be 15 minutes late.", true)).toMatchObject({
      added: false,
      noteChanged: true,
    });
    expect(await saved()).toEqual([
      { note: "I'll be 15 minutes late.", noteForEveryone: true },
    ]);
    expect(await signUp("I'll be 15 minutes late.", true)).toMatchObject({
      noteChanged: false,
    });
    expect((await audited("events.sign-up")).sort()).toEqual([
      "Changed a sign-up note",
      "Signed up for an event",
    ]);
  });

  it("takes a note away when it was cleared, and leaves it alone when none was sent", async () => {
    await signUp("I'll be late.", false);
    await signUp();
    expect(await saved()).toEqual([
      { note: "I'll be late.", noteForEveryone: false },
    ]);
    await signUp("", false);
    expect(await saved()).toEqual([{ note: null, noteForEveryone: false }]);
  });
});
