// Acceptance tests for disabling, enabling and deleting a position, server
// side. A disabled position gives nothing and takes nobody, but its history
// stays; only a position nobody has ever held can be deleted.
//
// The interface these tests build to, beyond what's there already:
//   server/actions/position-changes.ts
//     disablePosition { positionId, holderIds?: who the question named }
//     enablePosition { positionId, name?, groupId? }
//     undoPositionChange { positionId }
//   server/actions/groups.ts
//     createPosition { separate?: boolean }, deletePosition,
//     deleteGroup { groupId, holderIds? }
//   server/position-history.ts  positionHistory, disabledPositions
//   server/position-impact.ts   disableImpact, deleteGroupImpact
// Refusals are "invalid-input"; "" is the key for one about the whole change.
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DISABLED_POSITION } from "@/lib/position-changes.ts";
import { createChapterChat } from "@/server/actions/chapter-chats.ts";
import {
  addHolders,
  createPosition,
  deleteGroup,
  deletePosition,
  removeEndedHolding,
  removeHolder,
  setPositionHolders,
  updateGroup,
} from "@/server/actions/groups.ts";
import { completeTransition } from "@/server/actions/transitions.ts";
import { canSeeCalendar } from "@/server/audience.ts";
import {
  isForEveryone,
  loadCalendarAudiences,
  whoCanSeeCalendar,
} from "@/server/calendars.ts";
import { pinClock } from "@/server/clock.ts";
import {
  admins,
  calendarAudiences,
  calendarEditors,
  calendars,
  chapterSettings,
  chatMembers,
  featureSwitchAudience,
  featureSwitches,
  grants,
  groups,
  positionOverrides,
  positions,
  positionTransitions,
} from "@/server/db/schema.ts";
import { emptyPositions, listGroups } from "@/server/groups.ts";
import { loadTimeline } from "@/server/members/timeline.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { listEndedHoldings } from "@/server/position-holdings.ts";
import { TREASURER_ROW } from "@/server/setup.ts";
import { listOwnTasks } from "@/server/tasks.ts";
import {
  changes,
  history,
  impact,
  IN_SPRING,
  refused,
  saved,
  startChapter,
  type Chapter,
} from "./position-records-helpers.ts";

const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

vi.setConfig({ testTimeout: 60_000, hookTimeout: 90_000 });

let w: Chapter;
beforeEach(async () => {
  w = await startChapter();
});
afterEach(async () => {
  await settled();
  await w.close();
});

const disable = async (
  positionId: string,
  holderIds?: string[],
  actor = w.ada,
) => (await changes()).disablePosition(w.db, actor, { positionId, holderIds });
const enable = async (
  positionId: string,
  to: { name?: string; groupId?: string } = {},
  actor = w.ada,
) => (await changes()).enablePosition(w.db, actor, { positionId, ...to });
const undo = async (positionId: string, actor = w.ada) =>
  (await changes()).undoPositionChange(w.db, actor, { positionId });
const add = (positionId: string, memberId: string, termId = w.spring) =>
  addHolders(w.db, w.ada, { positionId, termId, memberIds: [memberId] });

const listedIds = async (termId = w.spring) =>
  (await listGroups(w.db, termId)).flatMap((g) => g.positions.map((p) => p.id));
const disabled = async () =>
  (await (await history()).disabledPositions(w.db)).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
const isDisabled = async (positionId: string) =>
  Boolean((await w.row(positionId)).disabledAt);
const leader = async (groupId: string) =>
  (await w.db.select().from(groups).where(eq(groups.id, groupId)))[0]!
    .ledByPositionId;
const lead = async (groupId: string, positionId: string) =>
  saved(updateGroup(w.db, w.ada, { groupId, ledByPositionId: positionId }));

/** A calendar only this position sees and edits. */
async function calendarFor(positionId: string) {
  const [calendar] = await w.db
    .insert(calendars)
    .values({ name: "Officers only", color: "blue" })
    .returning();
  await w.db
    .insert(calendarAudiences)
    .values({ calendarId: calendar!.id, positionId });
  await w.db
    .insert(calendarEditors)
    .values({ calendarId: calendar!.id, positionId });
  return calendar!.id;
}

/** Whether this member sees the calendar by being named for it. */
async function sees(memberId: string, calendarId: string) {
  return canSeeCalendar(await loadAccess(w.db, memberId), {
    audience: whoCanSeeCalendar(await loadCalendarAudiences(w.db), calendarId),
  });
}

/** A chat for the Fellowship Committee and one position, run by its host. */
async function chatWith(positionId: string) {
  const host = await w.member("Hal");
  await w.hold(w.host, host);
  const id = randomUUID();
  await saved(
    createChapterChat(w.db, w.ada, {
      id,
      name: "Chat",
      accountTypeIds: [],
      groupIds: [w.fellowship],
      positionIds: [positionId],
      adminMemberId: host,
    }),
  );
  await settled();
  return async () =>
    (
      await w.db
        .select()
        .from(chatMembers)
        .where(and(eq(chatMembers.chatId, id), isNull(chatMembers.leftAt)))
    ).map((m) => m.memberId);
}

describe("disabling a position someone holds", () => {
  it("Confirm the question names who loses what, then this term's holder comes off and next term's is removed, with nothing left for them to do", async () => {
    const ben = await w.member("Ben");
    await saved(add(w.vpService, ben, w.next));
    await w.grant("Service money", ["manage-the-ledger"], {
      positionId: w.vpService,
    });
    await lead(w.service, w.vpService);
    await w.db.insert(chapterSettings).values({
      name: TREASURER_ROW,
      value: w.vpService,
    });
    const todo = async () =>
      (
        await listOwnTasks(w.db, w.ann, {
          termId: w.spring,
          transitions: true,
        })
      ).todo;
    expect(await todo(), "the hand-over is on Ann's list").toHaveLength(1);

    const { disableImpact } = await impact();
    const asked = await disableImpact(w.db, w.vpService);
    expect(asked).toMatchObject({
      people: [
        {
          id: w.ann,
          name: "Ann Lee",
          officer: "stops",
          loses: ["Service money"],
        },
      ],
      later: [{ id: ben, name: "Ben Lee", termName: "Fall 2027" }],
      groups: ["Service Committee"],
      treasurer: true,
      president: false,
    });
    expect([...asked.holderIds].sort()).toEqual([w.ann, ben].sort());

    const result = await saved(disable(w.vpService, asked.holderIds));

    // They were asked first, so there's no Undo.
    expect(result.data.undoUntil).toBeNull();
    expect(await w.holders(w.vpService)).toEqual([]);
    expect(await w.holders(w.vpService, w.next)).toEqual([]);
    expect(await w.holders(w.vpService, w.fall)).toEqual([w.ann]);
    expect(can(await loadAccess(w.db, w.ann), "manage-the-ledger")).toBe(false);
    expect(await leader(w.service)).toBeNull();
    const [treasurer] = await w.db
      .select()
      .from(chapterSettings)
      .where(eq(chapterSettings.name, TREASURER_ROW));
    expect(treasurer?.value || null).toBeNull();
    expect(await w.db.select().from(positionTransitions)).toEqual([]);
    expect(await todo()).toEqual([]);
    expect(await listedIds()).not.toContain(w.vpService);
    expect(
      (await emptyPositions(w.db, w.spring)).map((p) => p.id),
    ).not.toContain(w.vpService);
    expect(await disabled()).toEqual([
      {
        id: w.vpService,
        name: "VP Service",
        groupId: w.board,
        groupName: "Executive Board",
        groupDeleted: false,
        lastHeld: "Spring 2027",
      },
    ]);
    const entry = (await w.audit()).find((e) =>
      e.summary.startsWith("Disabled VP Service"),
    );
    expect(JSON.stringify(entry)).toContain("Ann Lee");
  });

  it("Confirm that it was held, with the dates, shows in the history and on the profile even while positions members were taken off are hidden", async () => {
    await w.db
      .insert(chapterSettings)
      .values({ name: "showEndedPositions", value: "false" });
    const dee = await w.member("Dee");
    await saved(add(w.vpService, dee));
    await saved(
      removeHolder(w.db, w.ada, {
        positionId: w.vpService,
        termId: w.spring,
        memberId: dee,
      }),
    );
    const ben = await w.member("Ben");
    await saved(add(w.vpService, ben, w.next));

    await saved(disable(w.vpService, [w.ann, ben]));

    const { positionHistory } = await history();
    const found = (await positionHistory(w.db, w.vpService))!;
    expect(found.disabledAt).not.toBeNull();
    expect(found.everHeld).toBe(true);
    // Next term's holder never held it, so there's no line for next term.
    expect(found.terms.map((t) => t.termName)).toEqual([
      "Spring 2027",
      "Fall 2026",
      "Spring 2026",
    ]);
    expect(found.terms[0]!.ended).toMatchObject([
      { id: w.ann, name: "Ann Lee", until: "2027-02-10", disabled: true },
    ]);
    expect(found.terms[0]!.ended).toHaveLength(1);
    expect(
      (await listEndedHoldings(w.db, w.vpService, w.spring)).map(
        (h) => h.memberId,
      ),
    ).toEqual([w.ann]);
    const timeline = await loadTimeline(w.db, w.ann, {
      memberId: w.ada.memberId,
      managesRoster: false,
    });
    expect(
      timeline!.find((t) => t.term === "Spring 2027")!.entries,
    ).toContainEqual(
      expect.objectContaining({
        kind: "position",
        name: "VP Service",
        held: expect.objectContaining({ until: "2027-02-10" }),
      }),
    );
  });

  it("Confirm next term's holder whose hand-over had finished keeps a record of having held it", async () => {
    const ben = await w.member("Ben");
    await saved(add(w.vpService, ben, w.next));
    const [handOver] = await w.db.select().from(positionTransitions);
    await saved(
      completeTransition(w.db, w.ada, { transitionId: handOver!.id }),
    );

    await saved(disable(w.vpService, [w.ann, ben]));

    expect(
      (await w.termOf(w.vpService, w.spring))!.ended.map((h) => h.id),
    ).toContain(ben);
  });

  it("Confirm the position's own roles, permission changes, switches, calendars and chats go, and a calendar or list left empty never opens to everyone", async () => {
    await w.grant("Scribe role", ["post-announcements"], {
      positionId: w.chair,
    });
    await w.db.insert(positionOverrides).values({
      positionId: w.chair,
      permission: "manage-the-ledger",
      effect: "add",
    });
    await w.db.insert(featureSwitches).values({ name: "blog", state: "off" });
    await w.db
      .insert(featureSwitchAudience)
      .values({ switchName: "blog", positionId: w.chair });
    const calendar = await calendarFor(w.chair);
    const dee = await w.member("Dee");
    await w.hold(w.chair, dee);
    const inChat = await chatWith(w.chair);
    expect(await inChat()).toContain(dee);
    const outsider = await w.member("Oz");

    await saved(disable(w.chair, [dee]));
    await settled();

    for (const table of [positionOverrides, featureSwitchAudience]) {
      expect(await w.db.select().from(table)).toEqual([]);
    }
    expect(
      await w.db.select().from(grants).where(eq(grants.positionId, w.chair)),
    ).toEqual([]);
    expect(await w.db.select().from(calendarEditors)).toEqual([]);
    const access = await loadAccess(w.db, dee);
    expect(can(access, "post-announcements")).toBe(false);
    expect([...access.editsCalendarIds]).not.toContain(calendar);
    expect(await inChat()).not.toContain(dee);
    expect(await isForEveryone(w.db, calendar), "not public in Google").toBe(
      false,
    );
    expect(await sees(dee, calendar)).toBe(false);
    expect(await sees(outsider, calendar)).toBe(false);
  });

  it("Confirm the position account stays with the position and the question names it", async () => {
    await w.db.update(positions).set({ accountEmail: "service@example.test" });
    const { disableImpact } = await impact();
    expect((await disableImpact(w.db, w.vpService)).accountEmail).toBe(
      "service@example.test",
    );
    await saved(disable(w.vpService, [w.ann]));
    expect((await w.row(w.vpService)).accountEmail).toBe(
      "service@example.test",
    );
  });
});

describe("disabling against other changes", () => {
  it("Confirm someone added since the question was asked stops the disable, and nothing is saved", async () => {
    const ben = await w.member("Ben");
    await saved(add(w.vpService, ben));
    for (const holderIds of [[w.ann], undefined]) {
      expect(await disable(w.vpService, holderIds)).toEqual(
        refused(
          "Someone was added to VP Service. Check it, then disable it again.",
        ),
      );
    }
    expect(await isDisabled(w.vpService)).toBe(false);
    expect(await w.holders(w.vpService)).toEqual([w.ann, ben].sort());
  });

  it("Confirm nobody can be assigned to a disabled position this term or later", async () => {
    await saved(disable(w.vpService, [w.ann]));
    const ben = await w.member("Ben");
    for (const term of [w.spring, w.next]) {
      expect(await add(w.vpService, ben, term)).toEqual(
        refused("VP Service was disabled, so Ben Lee wasn't added."),
      );
      expect(
        await setPositionHolders(w.db, w.ada, {
          termId: term,
          positions: [{ positionId: w.vpService, memberIds: [ben] }],
        }),
      ).toEqual(refused("VP Service was disabled."));
      expect(await w.holders(w.vpService, term)).toEqual([]);
    }
  });

  it("Confirm a disabled position's past terms can still be corrected, as a record only", async () => {
    await saved(disable(w.vpService, [w.ann]));
    const ben = await w.member("Ben");

    await saved(add(w.vpService, ben, w.fall));
    expect(await w.holders(w.vpService, w.fall)).toEqual([w.ann, ben].sort());
    await saved(
      removeHolder(w.db, w.ada, {
        positionId: w.vpService,
        termId: w.fall,
        memberId: ben,
      }),
    );
    expect(await w.holders(w.vpService, w.fall)).toEqual([w.ann]);

    // Once the term it was disabled in is over, its record can be taken out.
    pinClock(new Date("2027-06-01T20:00:00Z"));
    await saved(
      removeEndedHolding(w.db, w.ada, {
        positionId: w.vpService,
        termId: w.spring,
        memberId: w.ann,
        until: "2027-02-10",
      }),
    );
    expect((await w.termOf(w.vpService, w.spring))?.ended ?? []).toEqual([]);
    expect(await isDisabled(w.vpService)).toBe(true);
  });

  it("Confirm disabling is refused when it would leave nobody who can change permissions, or for someone who can't change them", async () => {
    await w.grant("Keeps permissions", ["change-permissions"], {
      positionId: w.vpService,
    });
    const byOfficer = await disable(w.vpService, [w.ann], w.olive);
    expect(byOfficer).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(byOfficer)).toContain(
      "Only someone who can change permissions can do this",
    );

    await w.grant("Runs groups too", ["manage-groups-and-positions"], {
      memberId: w.ann,
    });
    await w.db.delete(admins);
    expect(await disable(w.vpService, [w.ann], { memberId: w.ann })).toEqual(
      refused(
        "HQ can't do this. Ann Lee is the only person who can change permissions.\nMake someone else an admin first.",
      ),
    );
    expect(await isDisabled(w.vpService)).toBe(false);
    expect(await w.holders(w.vpService)).toEqual([w.ann]);
  });
});

describe("undoing a disable", () => {
  /** What a vacant position was given, as rows to compare. */
  async function given() {
    return {
      grants: (
        await w.db.select().from(grants).where(eq(grants.positionId, w.scribe))
      ).map((g) => [g.roleId, g.termId]),
      overrides: (await w.db.select().from(positionOverrides)).map((o) => [
        o.positionId,
        o.permission,
        o.effect,
      ]),
      switches: (await w.db.select().from(featureSwitchAudience)).map((s) => [
        s.switchName,
        s.positionId,
      ]),
      audiences: (await w.db.select().from(calendarAudiences)).map((a) => [
        a.calendarId,
        a.positionId,
      ]),
      editors: (await w.db.select().from(calendarEditors)).map((e) => [
        e.calendarId,
        e.positionId,
      ]),
      leads: await leader(w.fellowship),
      treasurer:
        (
          await w.db
            .select()
            .from(chapterSettings)
            .where(eq(chapterSettings.name, TREASURER_ROW))
        )[0]?.value || null,
    };
  }

  it("Confirm Undo puts back everything disabling a position nobody is in removed", async () => {
    await w.grant("Scribe role", ["post-announcements"], {
      positionId: w.scribe,
    });
    await w.db.insert(positionOverrides).values({
      positionId: w.scribe,
      permission: "manage-the-ledger",
      effect: "add",
    });
    await w.db.insert(featureSwitches).values({ name: "blog", state: "off" });
    await w.db
      .insert(featureSwitchAudience)
      .values({ switchName: "blog", positionId: w.scribe });
    const calendar = await calendarFor(w.scribe);
    // Only a position on the board can lead.
    await saved(
      (await changes()).movePosition(w.db, w.ada, {
        positionId: w.scribe,
        groupId: w.board,
      }),
    );
    await lead(w.fellowship, w.scribe);
    await w.db
      .insert(chapterSettings)
      .values({ name: TREASURER_ROW, value: w.scribe });
    const inChat = await chatWith(w.scribe);
    const before = await given();

    const result = await saved(disable(w.scribe));
    expect(result.data.undoUntil).toEqual(
      new Date(IN_SPRING.getTime() + 60_000),
    );
    expect(await given()).not.toEqual(before);

    await saved(undo(w.scribe));
    await settled();

    expect(await given()).toEqual(before);
    expect(await isDisabled(w.scribe)).toBe(false);
    expect(await listedIds()).toContain(w.scribe);
    // What the rows give reaches whoever is added now.
    const dee = await w.member("Dee");
    await saved(add(w.scribe, dee));
    await settled();
    expect(await sees(dee, calendar)).toBe(true);
    expect(await inChat()).toContain(dee);
  });

  it("Confirm only whoever disabled it can undo, once, while the message shows, and a leader chosen meanwhile stays", async () => {
    await saved(
      (await changes()).movePosition(w.db, w.ada, {
        positionId: w.scribe,
        groupId: w.board,
      }),
    );
    await lead(w.fellowship, w.scribe);
    await saved(disable(w.scribe, [], w.olive));
    const notAllowed = { ok: false, error: "invalid-input" };
    expect(await undo(w.scribe, w.ada)).toMatchObject(notAllowed);
    expect(await isDisabled(w.scribe)).toBe(true);

    await lead(w.fellowship, w.vpService);
    await saved(undo(w.scribe, w.olive));
    expect(await leader(w.fellowship)).toBe(w.vpService);
    const again = await undo(w.scribe, w.olive);
    expect(again).toMatchObject(notAllowed);
    expect(again).toHaveProperty(["fieldErrors", ""]);

    await saved(disable(w.scribe));
    pinClock(new Date(IN_SPRING.getTime() + 61_000));
    expect(await undo(w.scribe)).toMatchObject(notAllowed);
    expect(await isDisabled(w.scribe)).toBe(true);
  });
});

describe("enabling a position", () => {
  it("Confirm it comes back last in its group with its history and nothing it gave, also when disabled and enabled between terms", async () => {
    await w.grant("Service money", ["manage-the-ledger"], {
      positionId: w.vpService,
    });
    await lead(w.service, w.vpService);
    // Over the summer, with nobody named for next term.
    pinClock(new Date("2027-06-01T20:00:00Z"));
    await saved(disable(w.vpService));
    await saved(enable(w.vpService));
    pinClock(new Date("2027-08-23T20:00:00Z"));

    expect(await isDisabled(w.vpService)).toBe(false);
    const board = (await listGroups(w.db, w.next)).find(
      (g) => g.id === w.board,
    )!;
    expect(board.positions.map((p) => p.id).at(-1)).toBe(w.vpService);
    expect(board.positions.at(-1)!.holderIds).toEqual([]);
    expect(await leader(w.service)).toBeNull();
    expect(
      await w.db
        .select()
        .from(grants)
        .where(eq(grants.positionId, w.vpService)),
    ).toEqual([]);
    expect(await w.holders(w.vpService)).toEqual([w.ann]);
    expect(await w.holders(w.vpService, w.fall)).toEqual([w.ann]);
    await saved(add(w.vpService, await w.member("Ben"), w.next));
    expect(await w.said()).toContain("Enabled VP Service");
  });

  it("Confirm enabling asks for a new name when its old one is taken, and for a group when its own was deleted", async () => {
    await w.hold(w.host, w.cal, w.fall);
    await w.hold(w.scribe, w.ann, w.fall);
    await saved(disable(w.scribe));
    await saved(
      createPosition(w.db, w.ada, {
        groupId: w.service,
        name: "Scribe",
        separate: true,
      }),
    );
    expect(await enable(w.scribe)).toEqual(
      refused("Service Committee already has Scribe.", "name"),
    );
    expect(await isDisabled(w.scribe)).toBe(true);
    await saved(enable(w.scribe, { name: "Recorder" }));
    expect(await w.row(w.scribe)).toMatchObject({ name: "Recorder" });

    await saved(deleteGroup(w.db, w.ada, { groupId: w.fellowship }));
    expect(await enable(w.host)).toEqual(
      refused("Fellowship Committee was deleted.", "groupId"),
    );
    await saved(enable(w.host, { groupId: w.service }));
    expect(await w.row(w.host)).toMatchObject({ groupId: w.service });
    expect(await listedIds()).toContain(w.host);
  });

  it("Confirm someone who can't change permissions can't enable a position into a group whose roles let its people change them", async () => {
    await saved(disable(w.scribe));
    await w.grant("Keeps permissions", ["change-permissions"], {
      groupId: w.service,
    });
    const result = await enable(w.scribe, {}, w.olive);
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(result)).toContain(
      "Only someone who can change permissions can do this",
    );
    expect(await isDisabled(w.scribe)).toBe(true);
  });

  it("Confirm a new position with a disabled one's name offers enabling it, and adding again makes a separate one", async () => {
    await saved(disable(w.scribe));
    const create = (separate?: boolean) =>
      createPosition(w.db, w.ada, {
        groupId: w.service,
        name: "Scribe",
        separate,
      });
    expect(await create()).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        name: ["Scribe is disabled."],
        [DISABLED_POSITION]: [w.scribe],
      },
    });

    const made = await saved(create(true));
    expect(made.data.id).not.toBe(w.scribe);
    expect(await isDisabled(w.scribe)).toBe(true);
  });
});

describe("deleting", () => {
  it("Confirm a position anyone is on record in, in any term, can't be deleted", async () => {
    const past = w.chair;
    const later = w.scribe;
    await w.hold(past, w.cal, w.lastSpring);
    await w.hold(later, w.cal, w.next);
    await saved(add(w.host, w.cal));
    await saved(
      removeHolder(w.db, w.ada, {
        positionId: w.host,
        termId: w.spring,
        memberId: w.cal,
      }),
    );
    for (const [positionId, name] of [
      [past, "Service Chair"],
      [later, "Scribe"],
      [w.host, "Host"],
    ] as const) {
      expect(await deletePosition(w.db, w.ada, { positionId })).toEqual(
        refused(`${name} has holders on record. Disable it instead.`),
      );
      expect((await w.row(positionId)).deletedAt).toBeNull();
    }
  });

  it("Confirm a position nobody has held is deleted completely, not disabled", async () => {
    await saved(deletePosition(w.db, w.ada, { positionId: w.scribe }));

    expect(await w.row(w.scribe)).toMatchObject({ disabledAt: null });
    expect((await w.row(w.scribe)).deletedAt).not.toBeNull();
    expect(await listedIds()).not.toContain(w.scribe);
    expect(await disabled()).toEqual([]);
    expect(await (await history()).positionHistory(w.db, w.scribe)).toBeNull();
    expect(await w.said()).toContain("Deleted Scribe");
  });

  it("Confirm deleting a group disables its positions anyone has held, keeping the group's name, and deletes the rest", async () => {
    await w.hold(w.chair, w.cal, w.fall);
    const { deleteGroupImpact } = await impact();
    expect(await deleteGroupImpact(w.db, w.service)).toMatchObject({
      disabled: [{ id: w.chair, name: "Service Chair" }],
      deleted: [{ id: w.scribe, name: "Scribe" }],
    });

    await saved(deleteGroup(w.db, w.ada, { groupId: w.service }));

    expect(await disabled()).toMatchObject([
      {
        id: w.chair,
        groupName: "Service Committee",
        groupDeleted: true,
        lastHeld: "Fall 2026",
      },
    ]);
    expect((await w.row(w.scribe)).deletedAt).not.toBeNull();
    expect((await w.row(w.scribe)).disabledAt).toBeNull();
    expect(await w.holders(w.chair, w.fall)).toEqual([w.cal]);
    expect(await w.termOf(w.chair, w.fall)).toMatchObject({
      name: "Service Chair",
      groupName: "Service Committee",
    });
  });
});
