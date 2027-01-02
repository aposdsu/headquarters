// Acceptance tests for linked events, server side. Vitest + PGlite. The form section and
// the event page's facts row and sheet are in linked-events.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts     a "linked-events" entry with no pages (paths []): its parts sit
//                               on the event form and the event page
//   server/actions/events.ts    (feature switch "linked-events"; every action answers
//                               { ok: true, data } or { ok: false, error }, "not-found" or
//                               "forbidden" while the switch is off)
//     linkEvents(db, actor, { eventIds, name, linkId? })
//         makes a set of the events (two or more), or, with `linkId`, adds the events to that
//         set; sets events.link_id. Needs `canEditEvent` on every part (in the test world the organiser has it, as the chapter setting
//         chairsCanEditEvents is on; anyone else:
//         not ok, nothing changes). Refused (not ok, nothing changes) once any part of the
//         set, old or new, is closed.
//     unlinkEvent(db, actor, { eventId })
//         takes the part out of its set (events.link_id null); the same permission, and
//         refused once any part of the set is closed.
//   server/closing.ts           recomputeLinkedCredit(tx, linkId): see the next paragraph.
//     closeEvent, approveClose, reopenEvent, cancelEvent and deleteEvent on a part, and
//     linkEvents and unlinkEvent, all keep the linked credit right through it.
// Linked credit: rows in `credits` with source "linked" (event_id the part it came from).
// It is worked out from scratch each time: when every part that isn't cancelled is closed
// and approved, each member who attended every such part (decision approved, or excused,
// which counts as attended) gets one row per credit row of each part they were approved for.
// An excused part gives that member no credit of its own. A part's own attendance credit
// isn't given separately: no source "event" rows for a part of a set.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Opened = { db: any; close: () => Promise<void> };

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const DAY = "2027-03-02";
const NEXT_DAY = "2027-03-03";
const H = 60;

async function world() {
  (await load("server/clock.ts")).pinClock(new Date(`${DAY}T20:00:00Z`));
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t: Opened = await createTestDb();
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
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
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
  for (const name of ["events", "requirements", "linked-events"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("server/features/check.ts")).clearSwitchCache();

  const requirement = async (name: string) => {
    const r = await insert(s.requirements, {
      name,
      color: "blue",
      kind: "hours",
    });
    await db
      .insert(s.requirementTerms)
      .values({ requirementId: r.id, termId: term.id });
    return r;
  };
  const service = await requirement("Service");
  const fellowship = await requirement("Fellowship");

  // The organiser can edit their events only while this chapter setting is on.
  await insert(s.chapterSettings, {
    name: "chairsCanEditEvents",
    value: "true",
  });
  const organiser = await member();
  const holder = await grantedOnly("close-events");
  const holder2 = await grantedOnly("close-events");
  const outsider = await member();
  const [a1, a2, a3] = [await member(), await member(), await member()];
  const everyone = [a1, a2, a3];

  /**
   * A part: ended and ready to close by default, or (`future`) starting tomorrow so it can
   * still be cancelled. Each credit is [requirement, minutes]; everyone is signed up.
   */
  const part = async (
    title: string,
    opts: { future?: boolean; credit?: [any, number][] } = {},
  ) => {
    const day = opts.future ? NEXT_DAY : DAY;
    const event = await insert(s.events, {
      title,
      startsAt: new Date(`${day}T14:00:00Z`),
      endsAt: new Date(`${day}T16:00:00Z`),
      organiserMemberId: organiser.id,
    });
    const credit = opts.credit ?? [[service, H]];
    await db.insert(s.eventCredits).values(
      credit.map(([r, amount], position) => ({
        eventId: event.id,
        kind: "attending",
        position,
        requirementId: r.id,
        amount,
      })),
    );
    for (const m of everyone) {
      await db
        .insert(s.eventSignUps)
        .values({ eventId: event.id, memberId: m.id });
    }
    return event;
  };

  const actions = await load("server/actions/closing.ts");
  const eventActions = await load("server/actions/events.ts");
  const as = (m: { id: string }) => ({ memberId: m.id });
  const decide = async (
    ev: { id: string },
    decisions: Record<string, string>, // member id -> decision
  ) => {
    const r = await actions.saveDecisions(db, as(holder), {
      eventId: ev.id,
      decisions: Object.entries(decisions).map(([memberId, decision]) => ({
        memberId,
        decision,
        drove: false,
      })),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const everyoneApproved = (ev: { id: string }) =>
    decide(ev, Object.fromEntries(everyone.map((m) => [m.id, "approved"])));
  const close = (ev: { id: string }, who = holder) =>
    actions.closeEvent(db, as(who), { eventId: ev.id });
  const reopen = (ev: { id: string }, who = holder) =>
    actions.reopenEvent(db, as(who), { eventId: ev.id });
  const link = (
    events: { id: string }[],
    who: { id: string } = organiser,
    linkId?: string,
  ) =>
    eventActions.linkEvents(db, as(who), {
      eventIds: events.map((e) => e.id),
      name: "Blood drive weekend",
      ...(linkId ? { linkId } : {}),
    });
  const unlink = (ev: { id: string }, who: { id: string } = organiser) =>
    eventActions.unlinkEvent(db, as(who), { eventId: ev.id });
  const cancel = (ev: { id: string }) =>
    eventActions.cancelEvent(db, as(organiser), {
      id: ev.id,
      message: "Rain.",
    });
  const remove = (ev: { id: string }) =>
    eventActions.deleteEvent(db, as(organiser), { id: ev.id });
  const linkOf = async (ev: { id: string }) =>
    (
      (await db.select().from(s.events).where(eq(s.events.id, ev.id))) as any[]
    )[0].linkId as string | null;
  const setOf = async (...events: { id: string }[]) => {
    const r = await link(events);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return (await linkOf(events[0]!))!;
  };
  const credits = async () => (await db.select().from(s.credits)) as any[];
  const linkedFor = async (m: { id: string }) =>
    (await credits()).filter(
      (c) => c.memberId === m.id && c.source === "linked",
    );
  const minutes = (rows: any[]) => rows.reduce((sum, c) => sum + c.amount, 0);
  const hand = (m: { id: string }, amount: number) =>
    insert(s.credits, {
      memberId: m.id,
      termId: term.id,
      requirementId: service.id,
      amount,
      source: "hand",
    });
  return {
    ...t,
    s,
    insert,
    service,
    fellowship,
    organiser,
    holder,
    holder2,
    outsider,
    a1,
    a2,
    a3,
    part,
    decide,
    everyoneApproved,
    close,
    reopen,
    link,
    unlink,
    cancel,
    remove,
    linkOf,
    setOf,
    credits,
    linkedFor,
    minutes,
    hand,
    as,
    member,
    grantedOnly,
    eventActions,
  };
}

describe("Linked events: giving the credit", () => {
  it("Confirm a member who attended all three parts gets the linked credit when the last part closes, a member who attended two gets nothing, and the parts give no credit of their own", async () => {
    const w = await world();
    const [p1, p2, p3] = [
      await w.part("Part one"),
      await w.part("Part two"),
      await w.part("Part three"),
    ];
    await w.setOf(p1, p2, p3);
    await w.decide(p1, { [w.a1.id]: "approved", [w.a2.id]: "approved" });
    await w.decide(p2, { [w.a1.id]: "approved", [w.a2.id]: "approved" });
    await w.decide(p3, { [w.a1.id]: "approved", [w.a2.id]: "rejected" });
    for (const p of [p1, p2]) {
      expect((await w.close(p)).ok).toBe(true);
      // Nothing yet: a part is still open.
      expect(await w.credits()).toEqual([]);
    }
    expect((await w.close(p3)).ok).toBe(true);
    // a1 attended all three: one linked row for each part's credit.
    const rows = await w.linkedFor(w.a1);
    expect(rows).toHaveLength(3);
    expect(w.minutes(rows)).toBe(3 * H);
    expect(rows.map((r) => r.eventId).sort()).toEqual(
      [p1.id, p2.id, p3.id].sort(),
    );
    // a2 attended two: nothing from any part. a3 was never decided: nothing.
    expect(await w.linkedFor(w.a2)).toEqual([]);
    expect(await w.linkedFor(w.a3)).toEqual([]);
    expect((await w.credits()).filter((c) => c.source === "event")).toEqual([]);
  });

  it("Confirm each part gives its own credit, so unequal parts add up to the full credit", async () => {
    const w = await world();
    const p1 = await w.part("Short part", { credit: [[w.service, 30]] });
    const p2 = await w.part("Middle part", {
      credit: [
        [w.service, 60],
        [w.fellowship, 15],
      ],
    });
    const p3 = await w.part("Long part", { credit: [[w.service, 90]] });
    await w.setOf(p1, p2, p3);
    for (const p of [p1, p2, p3]) await w.everyoneApproved(p);
    for (const p of [p1, p2, p3]) await w.close(p);
    const rows = await w.linkedFor(w.a1);
    const of = (p: { id: string }, requirementId: string) =>
      rows
        .filter((r) => r.eventId === p.id && r.requirementId === requirementId)
        .reduce((sum, r) => sum + r.amount, 0);
    expect(of(p1, w.service.id)).toBe(30);
    expect(of(p2, w.service.id)).toBe(60);
    expect(of(p2, w.fellowship.id)).toBe(15);
    expect(of(p3, w.service.id)).toBe(90);
    expect(
      w.minutes(rows.filter((r) => r.requirementId === w.service.id)),
    ).toBe(180);
    expect(rows).toHaveLength(4);
  });

  it("Confirm a member excused from one part gets the linked credit for the parts they attended, and none for the excused one", async () => {
    const w = await world();
    const [p1, p2, p3] = [
      await w.part("One"),
      await w.part("Two"),
      await w.part("Three"),
    ];
    await w.setOf(p1, p2, p3);
    await w.decide(p1, { [w.a1.id]: "approved", [w.a2.id]: "approved" });
    await w.decide(p2, { [w.a1.id]: "excused", [w.a2.id]: "rejected" });
    await w.decide(p3, { [w.a1.id]: "approved", [w.a2.id]: "approved" });
    for (const p of [p1, p2, p3]) await w.close(p);
    const rows = await w.linkedFor(w.a1);
    expect(rows.map((r) => r.eventId).sort()).toEqual([p1.id, p3.id].sort());
    expect(w.minutes(rows)).toBe(2 * H);
    // Rejected from one part is not attended: nothing from any part.
    expect(await w.linkedFor(w.a2)).toEqual([]);
  });

  it("Confirm two closers closing the last two parts at the same moment give the linked credit once", async () => {
    const w = await world();
    const [p1, p2, p3] = [
      await w.part("One"),
      await w.part("Two"),
      await w.part("Three"),
    ];
    await w.setOf(p1, p2, p3);
    for (const p of [p1, p2, p3]) await w.everyoneApproved(p);
    expect((await w.close(p1)).ok).toBe(true);
    const results = await Promise.all([
      w.close(p2, w.holder),
      w.close(p3, w.holder2),
    ]);
    expect(results.map((r: any) => r.ok)).toEqual([true, true]);
    for (const m of [w.a1, w.a2, w.a3]) {
      const rows = await w.linkedFor(m);
      expect(rows, "one row per part, no repeats").toHaveLength(3);
      expect(w.minutes(rows)).toBe(3 * H);
    }
  });

  it("Confirm with closing needing a second approval, the linked credit comes when the last part is approved, not when it is closed", async () => {
    const w = await world();
    const settings = await load("server/actions/chapter-settings.ts");
    const officer = await w.grantedOnly("change-chapter-settings");
    const on = await settings.changeChapterSettings(w.db, w.as(officer), {
      closeNeedsApproval: true,
    });
    expect(on.ok, JSON.stringify(on)).toBe(true);
    const [p1, p2] = [await w.part("One"), await w.part("Two")];
    await w.setOf(p1, p2);
    for (const p of [p1, p2]) await w.everyoneApproved(p);
    // The organiser closes both; a closing-permission holder approves.
    const closing = await load("server/actions/closing.ts");
    for (const p of [p1, p2]) {
      expect((await w.close(p, w.organiser)).ok).toBe(true);
    }
    const first = await closing.approveClose(w.db, w.as(w.holder), {
      eventId: p1.id,
    });
    expect(first.ok, JSON.stringify(first)).toBe(true);
    expect(await w.linkedFor(w.a1)).toEqual([]);
    const second = await closing.approveClose(w.db, w.as(w.holder), {
      eventId: p2.id,
    });
    expect(second.ok, JSON.stringify(second)).toBe(true);
    expect(w.minutes(await w.linkedFor(w.a1))).toBe(2 * H);
  });
});

describe("Linked events: a set that shrinks", () => {
  it("Confirm cancelling the one part that hasn't closed gives the linked credit for the two that remain, to those who attended both", async () => {
    const w = await world();
    const p1 = await w.part("One");
    const p2 = await w.part("Two");
    const p3 = await w.part("Three", { future: true });
    await w.setOf(p1, p2, p3);
    await w.decide(p1, { [w.a1.id]: "approved", [w.a2.id]: "approved" });
    await w.decide(p2, { [w.a1.id]: "approved", [w.a2.id]: "rejected" });
    await w.close(p1);
    await w.close(p2);
    expect(await w.credits()).toEqual([]);
    const r = await w.cancel(p3);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const rows = await w.linkedFor(w.a1);
    expect(rows.map((c) => c.eventId).sort()).toEqual([p1.id, p2.id].sort());
    expect(await w.linkedFor(w.a2)).toEqual([]);
    expect(await w.linkedFor(w.a3)).toEqual([]);
  });

  it("Confirm cancelling a part gives nothing while another remaining part is still open, and closing that part then gives the credit", async () => {
    const w = await world();
    const p1 = await w.part("One");
    const p2 = await w.part("Two");
    const p3 = await w.part("Three", { future: true });
    await w.setOf(p1, p2, p3);
    await w.everyoneApproved(p1);
    await w.everyoneApproved(p2);
    await w.close(p1);
    expect((await w.cancel(p3)).ok).toBe(true);
    expect(await w.credits()).toEqual([]);
    await w.close(p2);
    const rows = await w.linkedFor(w.a1);
    expect(rows.map((c) => c.eventId).sort()).toEqual([p1.id, p2.id].sort());
  });

  it("Confirm deleting the one part that hasn't closed gives the linked credit for the two that remain", async () => {
    const w = await world();
    const p1 = await w.part("One");
    const p2 = await w.part("Two");
    const p3 = await w.part("Three", { future: true });
    await w.setOf(p1, p2, p3);
    await w.everyoneApproved(p1);
    await w.everyoneApproved(p2);
    await w.close(p1);
    await w.close(p2);
    expect(await w.credits()).toEqual([]);
    // A part with participants is cancelled before it can be deleted.
    const c = await w.cancel(p3);
    expect(c.ok, JSON.stringify(c)).toBe(true);
    await w.credits();
    const r = await w.remove(p3);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    for (const m of [w.a1, w.a2, w.a3]) {
      const rows = await w.linkedFor(m);
      expect(rows.map((c) => c.eventId).sort()).toEqual([p1.id, p2.id].sort());
    }
  });
});

describe("Linked events: reopening", () => {
  it("Confirm reopening a part removes exactly the set's linked credit and leaves hand credit and other events' credit alone, and closing again gives it once", async () => {
    const w = await world();
    const [p1, p2] = [await w.part("One"), await w.part("Two")];
    await w.setOf(p1, p2);
    // An event outside the set, closed on its own: it gives its own credit.
    const solo = await w.part("Solo");
    for (const p of [p1, p2, solo]) await w.everyoneApproved(p);
    await w.close(solo);
    await w.hand(w.a1, 45);
    await w.close(p1);
    await w.close(p2);
    expect(await w.linkedFor(w.a1)).toHaveLength(2);

    const r = await w.reopen(p2);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    for (const m of [w.a1, w.a2, w.a3])
      expect(await w.linkedFor(m)).toEqual([]);
    const left = (await w.credits()).filter((c) => c.memberId === w.a1.id);
    expect(left.map((c) => c.source).sort()).toEqual(["event", "hand"]);
    expect(left.find((c) => c.source === "event").eventId).toBe(solo.id);
    expect(left.find((c) => c.source === "hand").amount).toBe(45);

    // Closing the part again gives the credit again, once.
    await w.close(p2);
    for (const m of [w.a1, w.a2, w.a3]) {
      expect(w.minutes(await w.linkedFor(m))).toBe(2 * H);
    }
  });

  it("Confirm reopening the first part of a closed set takes the linked credit back from everyone", async () => {
    const w = await world();
    const [p1, p2, p3] = [
      await w.part("One"),
      await w.part("Two"),
      await w.part("Three"),
    ];
    await w.setOf(p1, p2, p3);
    for (const p of [p1, p2, p3]) await w.everyoneApproved(p);
    for (const p of [p1, p2, p3]) await w.close(p);
    expect((await w.credits()).length).toBe(9);
    expect((await w.reopen(p1)).ok).toBe(true);
    expect(await w.credits()).toEqual([]);
  });
});

describe("Linked events: making and changing a set", () => {
  it("Confirm the organiser can link events into a set and add another part to it, and unlink one", async () => {
    const w = await world();
    const [p1, p2, p3] = [
      await w.part("One", { future: true }),
      await w.part("Two", { future: true }),
      await w.part("Three", { future: true }),
    ];
    const linkId = await w.setOf(p1, p2);
    expect(await w.linkOf(p2)).toBe(linkId);
    const added = await w.link([p3], w.organiser, linkId);
    expect(added.ok, JSON.stringify(added)).toBe(true);
    expect(await w.linkOf(p3)).toBe(linkId);
    const out = await w.unlink(p3);
    expect(out.ok, JSON.stringify(out)).toBe(true);
    expect(await w.linkOf(p3)).toBeNull();
    expect(await w.linkOf(p1)).toBe(linkId);
    const sets = await w.db.select().from(w.s.eventLinks);
    expect(sets).toHaveLength(1);
    expect(sets[0].name).toBe("Blood drive weekend");
    expect(sets[0].createdByMemberId).toBe(w.organiser.id);
  });

  it("Confirm adding a part to a set grows it, so the linked credit waits for the new part", async () => {
    const w = await world();
    const [p1, p2, p3] = [
      await w.part("One"),
      await w.part("Two"),
      await w.part("Three"),
    ];
    const linkId = await w.setOf(p1, p2);
    expect((await w.link([p3], w.organiser, linkId)).ok).toBe(true);
    for (const p of [p1, p2, p3]) await w.everyoneApproved(p);
    await w.close(p1);
    await w.close(p2);
    expect(await w.credits(), "the added part is still open").toEqual([]);
    await w.close(p3);
    expect(w.minutes(await w.linkedFor(w.a1))).toBe(3 * H);
  });

  it("Confirm someone who can't edit one of the events can't link or unlink, and nothing changes", async () => {
    const w = await world();
    const [p1, p2] = [
      await w.part("One", { future: true }),
      await w.part("Two", { future: true }),
    ];
    const denied = await w.link([p1, p2], w.outsider);
    expect(denied.ok).toBe(false);
    expect(await w.linkOf(p1)).toBeNull();
    await w.setOf(p1, p2);
    const stranger = await w.unlink(p1, w.outsider);
    expect(stranger.ok).toBe(false);
    expect(await w.linkOf(p1)).not.toBeNull();
  });

  it("Confirm linking and unlinking are refused once a part of the set is closed", async () => {
    const w = await world();
    const [p1, p2] = [await w.part("One"), await w.part("Two")];
    const p3 = await w.part("Three", { future: true });
    const linkId = await w.setOf(p1, p2);
    await w.everyoneApproved(p1);
    await w.close(p1);
    expect((await w.link([p3], w.organiser, linkId)).ok).toBe(false);
    expect((await w.unlink(p2)).ok).toBe(false);
    expect((await w.unlink(p1)).ok).toBe(false);
    expect(await w.linkOf(p1)).toBe(linkId);
    expect(await w.linkOf(p2)).toBe(linkId);
    expect(await w.linkOf(p3)).toBeNull();
  });
});

describe("The linked-events switch", () => {
  it("Confirm the linked events section has a switch named linked-events with no pages of its own", async () => {
    const { FEATURES } = await load("server/features/list.ts");
    const entry = FEATURES.find(
      (f: { name: string }) => f.name === "linked-events",
    );
    expect(entry).toBeTruthy();
    expect(entry.paths).toEqual([]);
  });

  it("Confirm linking and unlinking answer not found while the linked-events switch is off, and nothing changes", async () => {
    const w = await world();
    const [p1, p2, p3] = [
      await w.part("One", { future: true }),
      await w.part("Two", { future: true }),
      await w.part("Three", { future: true }),
    ];
    const linkId = await w.setOf(p1, p2);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "linked-events"));
    (await load("server/features/check.ts")).clearSwitchCache();
    const results = [
      await w.link([p3], w.organiser, linkId),
      await w.link([p3, p1], w.organiser),
      await w.unlink(p1),
    ];
    for (const r of results) {
      expect(r.ok).toBe(false);
      expect(["not-found", "forbidden"]).toContain(r.error);
    }
    expect(await w.linkOf(p1)).toBe(linkId);
    expect(await w.linkOf(p2)).toBe(linkId);
    expect(await w.linkOf(p3)).toBeNull();
    const all = await w.db
      .select()
      .from(w.s.events)
      .where(and(eq(w.s.events.id, p3.id)));
    expect(all).toHaveLength(1);
  });
});
