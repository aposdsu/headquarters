// Acceptance tests for a position's record by term, server side. A position
// keeps its identity when its name or group changes: each term that's over
// keeps the name, the group's name and whether its holders were officers, and
// the record of a past term can be corrected without changing anything today.
//
// The interface these tests build to, beyond what's there already:
//   server/actions/groups.ts
//     renamePosition, renameGroup, updateGroup { alsoPastTerms?: boolean }
//     addHolders { heldFrom?: "yyyy-mm-dd" }, only for a term that's over
//   server/actions/position-changes.ts
//     movePosition { positionId, groupId }; correctPositionTerm
//     { positionId, termIds, name, groupName, officers };
//     undoPositionChange { positionId }
//   server/position-history.ts  positionHistory(db, positionId)
//   server/position-impact.ts   moveImpact(db, positionId, groupId)
// Refusals are "invalid-input"; "" is the key for one about the whole change.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addHolders,
  createGroup,
  removeHolder,
  renameGroup,
  renamePosition,
  updateGroup,
} from "@/server/actions/groups.ts";
import { chooseLeaders } from "@/server/actions/setup.ts";
import { heldThroughBreaks, reachedMembers } from "@/server/audience.ts";
import { listBudgets } from "@/server/budgets.ts";
import { pinClock } from "@/server/clock.ts";
import {
  admins,
  budgets,
  featureSwitches,
  positionHolders,
  positionTransitions,
  terms,
  termStarts,
} from "@/server/db/schema.ts";
import { listGroups, officerIds } from "@/server/groups.ts";
import { loadTimeline } from "@/server/members/timeline.ts";
import { can, loadAccess, loadTermAccess } from "@/server/permissions/check.ts";
import { startDueTerms } from "@/server/term-start.ts";
import { createFakeQstash } from "./fake-qstash.ts";
import {
  changes,
  history,
  impact,
  IN_SPRING,
  IN_SUMMER,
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

vi.setConfig({ testTimeout: 60_000, hookTimeout: 90_000 });

let w: Chapter;
beforeEach(async () => {
  w = await startChapter();
});
afterEach(async () => {
  while (background.length) await Promise.all(background.splice(0));
  await w.close();
});

const rename = async (name: string, alsoPastTerms?: boolean) =>
  saved(
    renamePosition(w.db, w.ada, {
      positionId: w.vpService,
      name,
      alsoPastTerms,
    }),
  );
const move = async (positionId: string, groupId: string, actor = w.ada) =>
  (await changes()).movePosition(w.db, actor, { positionId, groupId });

/** The name, group and officers a term shows for a position. */
async function shown(termId: string, positionId = w.vpService) {
  const found = await w.termOf(positionId, termId);
  return (
    found && {
      name: found.name,
      groupName: found.groupName,
      officers: found.officers,
    }
  );
}
const AS_IT_WAS = {
  name: "VP Service",
  groupName: "Executive Board",
  officers: true,
};

/** The positions a member's profile lists, by term. */
async function profile(memberId: string) {
  const timeline = await loadTimeline(w.db, memberId, {
    memberId: w.ada.memberId,
    managesRoster: false,
  });
  return Object.fromEntries(
    timeline!.map((t) => [
      t.term,
      t.entries.flatMap((e) =>
        e.kind === "position" ? [`${e.name}, ${e.group}`] : [],
      ),
    ]),
  );
}

describe("names, groups and officers by term", () => {
  it("Confirm a rename shows for the whole current term and next term, and past terms keep the old name in the history and on profiles", async () => {
    await rename("VP Community");

    expect((await w.row(w.vpService)).name).toBe("VP Community");
    for (const term of [w.spring, w.next]) {
      expect(await shown(term)).toMatchObject({ name: "VP Community" });
    }
    for (const term of [w.fall, w.lastSpring]) {
      expect(await shown(term)).toEqual(AS_IT_WAS);
    }
    const seen = await profile(w.ann);
    expect(seen["Spring 2027"]).toEqual(["VP Community, Executive Board"]);
    expect(seen["Fall 2026"]).toEqual(["VP Service, Executive Board"]);
    expect(await w.said()).toContain("Renamed VP Service to VP Community");

    // Renamed back and forth, it stays one position with one history.
    await rename("VP Service");
    const { positionHistory } = await history();
    const found = (await positionHistory(w.db, w.vpService))!;
    expect(found.terms.map((t) => t.termName)).toEqual([
      "Fall 2027",
      "Spring 2027",
      "Fall 2026",
      "Spring 2026",
    ]);
    expect(found.terms.map((t) => t.over)).toEqual([false, false, true, true]);
  });

  it("Confirm 'Also change past terms' gives the new name only to the past terms that had the old one", async () => {
    await saved(
      (await changes()).correctPositionTerm(w.db, w.ada, {
        positionId: w.vpService,
        termIds: [w.lastSpring],
        name: "Service Director",
        groupName: "Executive Board",
        officers: true,
      }),
    );

    await rename("VP Community", true);

    expect(await shown(w.fall)).toMatchObject({ name: "VP Community" });
    expect(await shown(w.lastSpring)).toMatchObject({
      name: "Service Director",
    });
  });

  it("Confirm renaming a group keeps the old group name on past terms, unless past terms are changed too", async () => {
    await saved(
      renameGroup(w.db, w.ada, { groupId: w.board, name: "Officers" }),
    );
    expect(await shown(w.spring)).toMatchObject({ groupName: "Officers" });
    expect(await shown(w.fall)).toEqual(AS_IT_WAS);
    expect((await profile(w.ann))["Fall 2026"]).toEqual([
      "VP Service, Executive Board",
    ]);

    await saved(
      updateGroup(w.db, w.ada, {
        groupId: w.board,
        name: "Council",
        alsoPastTerms: true,
      }),
    );
    // Only the terms that had the name it just had, which none past did.
    expect(await shown(w.fall)).toEqual(AS_IT_WAS);

    await saved(
      renameGroup(w.db, w.ada, { groupId: w.service, name: "Service Team" }),
    );
    await w.hold(w.chair, w.ann, w.fall);
    await saved(
      updateGroup(w.db, w.ada, {
        groupId: w.service,
        name: "Outreach Team",
        alsoPastTerms: true,
      }),
    );
    expect(await shown(w.fall, w.chair)).toMatchObject({
      groupName: "Service Committee",
    });
    await saved(
      renameGroup(w.db, w.ada, {
        groupId: w.board,
        name: "Executive Board",
        alsoPastTerms: true,
      }),
    );
    expect(await shown(w.spring)).toMatchObject({
      groupName: "Executive Board",
    });
  });

  const otherBoard = {
    "marking another group as the executive board": () =>
      updateGroup(w.db, w.ada, {
        groupId: w.service,
        isExecutiveBoard: true,
      }),
    "making a new group the executive board": () =>
      createGroup(w.db, w.ada, { name: "New Board", isExecutiveBoard: true }),
    "choosing another board in setup": () =>
      chooseLeaders(w.db, w.ada, { groupId: w.service, positionId: w.chair }),
  };

  it.each(Object.keys(otherBoard) as (keyof typeof otherBoard)[])(
    "Confirm %s leaves who was an officer in past terms as it was",
    async (how) => {
      await w.hold(w.chair, w.cal, w.fall);
      await saved<{ ok: boolean }>(otherBoard[how]());

      expect((await officerIds(w.db, w.fall)).sort()).toEqual(
        [w.ann, w.cal].sort(),
      );
      expect(await officerIds(w.db, w.spring)).not.toContain(w.ann);
      expect(await shown(w.fall)).toEqual(AS_IT_WAS);
      expect(await shown(w.fall, w.chair)).toMatchObject({ officers: false });
      expect(await shown(w.spring)).toMatchObject({ officers: false });
    },
  );

  it("Confirm a change made between terms starts with the next one, and the term that just ended keeps what it had", async () => {
    pinClock(IN_SUMMER);
    await rename("VP Community");
    await saved(move(w.vpService, w.fellowship));

    expect(await shown(w.spring)).toEqual(AS_IT_WAS);
    expect(await shown(w.next)).toEqual({
      name: "VP Community",
      groupName: "Fellowship Committee",
      officers: false,
    });
    expect((await officerIds(w.db, w.spring)).sort()).toEqual(
      [w.ann, w.cal].sort(),
    );
  });
});

describe("moving a position", () => {
  it("Confirm moving a position off the executive board ends its holders being officers, clears the groups it leads and keeps past terms", async () => {
    await saved(
      updateGroup(w.db, w.ada, {
        groupId: w.service,
        ledByPositionId: w.vpService,
      }),
    );
    await w.grant("Executive board", ["post-announcements"], {
      groupId: w.board,
    });
    const { moveImpact } = await impact();
    expect(await moveImpact(w.db, w.vpService, w.fellowship)).toMatchObject({
      people: [
        {
          id: w.ann,
          name: "Ann Lee",
          officer: "stops",
          loses: ["Executive board"],
        },
      ],
      groups: ["Service Committee"],
    });

    const result = await saved(move(w.vpService, w.fellowship));

    expect(result.data.undoUntil).toBeInstanceOf(Date);
    expect((await w.row(w.vpService)).groupId).toBe(w.fellowship);
    const listed = (await listGroups(w.db, w.spring)).find(
      (g) => g.id === w.fellowship,
    )!;
    expect(listed.positions.map((p) => p.id).at(-1), "at the end").toBe(
      w.vpService,
    );
    expect(await officerIds(w.db, w.spring)).toEqual([w.cal]);
    expect(can(await loadAccess(w.db, w.ann), "post-announcements")).toBe(
      false,
    );
    expect(await w.leader(w.service)).toBeNull();
    expect(await shown(w.fall)).toEqual(AS_IT_WAS);
    expect((await officerIds(w.db, w.fall)).sort()).toEqual(
      [w.ann, w.cal].sort(),
    );
    expect(await w.said()).toContain(
      "Moved VP Service to Fellowship Committee",
    );
  });

  it("Confirm moving a position to a group that has one with its name is refused and nothing moves", async () => {
    await saved(
      renamePosition(w.db, w.ada, { positionId: w.host, name: "Scribe" }),
    );
    expect(await move(w.scribe, w.fellowship)).toEqual(
      refused("Fellowship Committee already has Scribe.", "groupId"),
    );
    expect((await w.row(w.scribe)).groupId).toBe(w.service);
  });

  it("Confirm Undo puts a moved position back with the group it led, unless another leader was chosen meanwhile", async () => {
    const { undoPositionChange } = await changes();
    for (const groupId of [w.service, w.fellowship]) {
      await saved(
        updateGroup(w.db, w.ada, { groupId, ledByPositionId: w.vpService }),
      );
    }
    await saved(move(w.vpService, w.service));
    await saved(
      updateGroup(w.db, w.ada, {
        groupId: w.fellowship,
        ledByPositionId: w.vpFellowship,
      }),
    );

    await saved(undoPositionChange(w.db, w.ada, { positionId: w.vpService }));

    expect((await w.row(w.vpService)).groupId).toBe(w.board);
    expect(await w.leader(w.service)).toBe(w.vpService);
    expect(await w.leader(w.fellowship)).toBe(w.vpFellowship);
    expect((await officerIds(w.db, w.spring)).sort()).toEqual(
      [w.ann, w.cal].sort(),
    );
  });

  it("Confirm a move or board change that would leave nobody who can change permissions, or by someone who can't change them, is refused", async () => {
    // Only leading the committee gives it, so a move off the board and a
    // change of board both take it away.
    await saved(
      updateGroup(w.db, w.ada, {
        groupId: w.service,
        ledByPositionId: w.vpService,
      }),
    );
    await w.grant("Keeps permissions", ["change-permissions"], {
      groupId: w.service,
    });
    const byOfficer = await move(w.vpService, w.fellowship, w.olive);
    expect(byOfficer).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(byOfficer)).toContain(
      "Only someone who can change permissions can do this",
    );
    expect((await w.row(w.vpService)).groupId).toBe(w.board);

    // Ann is now the only person who can change permissions.
    await saved(
      removeHolder(w.db, w.ada, {
        positionId: w.vpFellowship,
        termId: w.spring,
        memberId: w.cal,
      }),
    );
    await w.grant("Runs groups too", ["manage-groups-and-positions"], {
      memberId: w.ann,
    });
    await w.db.delete(admins);
    const ann = { memberId: w.ann };
    const LAST = refused(
      "The app can't do this. Ann Lee is the only person who can change permissions.\nMake someone else an admin first.",
    );
    expect(await move(w.vpService, w.fellowship, ann)).toEqual(LAST);
    expect(
      await updateGroup(w.db, ann, {
        groupId: w.fellowship,
        isExecutiveBoard: true,
      }),
    ).toEqual(LAST);
    expect((await w.row(w.vpService)).groupId).toBe(w.board);
    expect(await w.leader(w.service)).toBe(w.vpService);
    expect(await officerIds(w.db, w.spring)).toEqual([w.ann]);
  });
});

describe("correcting a past term", () => {
  it("Confirm correcting a past term changes its record and nothing about today, and a term that isn't over is refused", async () => {
    const { correctPositionTerm } = await changes();
    const correct = (termIds: string[]) =>
      correctPositionTerm(w.db, w.ada, {
        positionId: w.vpService,
        termIds,
        name: "Service Director",
        groupName: "Directors",
        officers: false,
      });
    for (const termId of [w.spring, w.next]) {
      const result = await correct([termId]);
      expect(result).toMatchObject({ ok: false, error: "invalid-input" });
      expect(result).toHaveProperty("fieldErrors.termIds");
    }

    await saved(correct([w.fall]));

    expect(await shown(w.fall)).toEqual({
      name: "Service Director",
      groupName: "Directors",
      officers: false,
    });
    expect(await shown(w.lastSpring)).toEqual(AS_IT_WAS);
    expect(await officerIds(w.db, w.fall)).toEqual([w.cal]);
    expect((await profile(w.ann))["Fall 2026"]).toEqual([
      "Service Director, Directors",
    ]);
    expect(await w.row(w.vpService)).toMatchObject({
      name: "VP Service",
      groupId: w.board,
    });
    expect((await officerIds(w.db, w.spring)).sort()).toEqual(
      [w.ann, w.cal].sort(),
    );
    expect(await w.said()).toContain("Changed VP Service in Fall 2026");
  });

  it("Confirm a past term added later takes what the nearest later term kept, or what the position is now", async () => {
    await rename("VP Community");
    const [older] = await w.db
      .insert(terms)
      .values({
        name: "Fall 2025",
        startsOn: "2025-08-25",
        endsOn: "2025-12-19",
      })
      .returning();
    // Nobody needs an account to be on a past term's record.
    const bo = await w.member("Bo", false);
    for (const positionId of [w.vpService, w.scribe]) {
      await saved(
        addHolders(w.db, w.ada, {
          positionId,
          termId: older!.id,
          memberIds: [bo],
        }),
      );
    }

    expect(await shown(older!.id)).toEqual(AS_IT_WAS);
    expect(await shown(older!.id, w.scribe)).toEqual({
      name: "Scribe",
      groupName: "Service Committee",
      officers: false,
    });
    expect((await w.termOf(w.vpService, older!.id))!.holders).toMatchObject([
      { id: bo, name: "Bo Lee" },
    ]);
  });

  it("Confirm someone added to a past term is on its record only, with no permission, reach over a break, budget or hand-over from it", async () => {
    // Winter break: Fall 2026 is the term marked current and has ended.
    await w.db
      .update(terms)
      .set({ isCurrent: false })
      .where(eq(terms.id, w.spring));
    await w.db
      .update(terms)
      .set({ isCurrent: true })
      .where(eq(terms.id, w.fall));
    pinClock(new Date("2027-01-05T20:00:00Z"));
    await w.hold(w.chair, w.cal, w.fall);
    await w.grant(
      "Committee money",
      ["manage-the-ledger"],
      { positionId: w.chair },
      w.fall,
    );
    const [budget] = await w.db
      .insert(budgets)
      .values({
        termId: w.fall,
        positionId: w.chair,
        name: "Chair's",
        cents: 100,
      })
      .returning();
    const dee = await w.member("Dee");

    await saved(
      addHolders(w.db, w.ada, {
        positionId: w.chair,
        termId: w.fall,
        memberIds: [dee],
        heldFrom: "2026-09-01",
      }),
    );

    expect((await w.termOf(w.chair, w.fall))!.holders.map((h) => h.id)).toEqual(
      expect.arrayContaining([w.cal, dee]),
    );
    const [row] = await w.db
      .select()
      .from(positionHolders)
      .where(
        and(
          eq(positionHolders.positionId, w.chair),
          eq(positionHolders.memberId, dee),
        ),
      );
    expect(row!.heldFrom).toBe("2026-09-01");
    expect(
      await reachedMembers(
        w.db,
        [
          {
            accountTypeId: null,
            groupId: null,
            positionId: w.chair,
            memberId: null,
          },
        ],
        ...(await heldThroughBreaks(w.db)),
      ),
    ).toEqual([w.cal]);
    const access = await loadTermAccess(w.db, [w.fall], [w.cal, dee]);
    expect(can(access(w.fall, w.cal), "manage-the-ledger")).toBe(true);
    expect(can(access(w.fall, dee), "manage-the-ledger")).toBe(false);
    const sees = async (id: string) =>
      (await listBudgets(w.db, await loadAccess(w.db, id), w.fall)).map(
        (b) => b.id,
      );
    expect(await sees(w.cal)).toEqual([budget!.id]);
    expect(await sees(dee)).toEqual([]);
    expect(await w.db.select().from(positionTransitions)).toEqual([]);

    // The day they were given it is only for a term that's over.
    pinClock(IN_SPRING);
    expect(
      await addHolders(w.db, w.ada, {
        positionId: w.chair,
        termId: w.spring,
        memberIds: [dee],
        heldFrom: "2027-01-20",
      }),
    ).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await w.holders(w.chair)).toEqual([]);
  });

  it("Confirm someone added to the term that just ended isn't carried over to the next one", async () => {
    await w.hold(w.chair, w.cal);
    await w.db
      .insert(featureSwitches)
      .values({ name: "start-a-term", state: "everyone" });
    await w.db
      .insert(termStarts)
      .values({ termId: w.next, settledAt: IN_SPRING });
    pinClock(IN_SUMMER);
    const dee = await w.member("Dee");
    await saved(
      addHolders(w.db, w.ada, {
        positionId: w.chair,
        termId: w.spring,
        memberIds: [dee],
      }),
    );

    pinClock(new Date("2027-08-23T20:00:00Z"));
    await startDueTerms({ db: w.db, qstash: createFakeQstash() });

    expect(await w.holders(w.chair, w.next)).toEqual([w.cal]);
  });
});
