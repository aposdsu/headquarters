import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { removeAdmin } from "@/server/actions/admins.ts";
import { changeChapterSettings } from "@/server/actions/chapter-settings.ts";
import type { ActionResult } from "@/server/actions/define.ts";
import { addHolders } from "@/server/actions/groups.ts";
import { importPeople } from "@/server/actions/import-people.ts";
import { changeInvitationEmail } from "@/server/actions/invitations.ts";
import { changeMemberEmail, removeMember } from "@/server/actions/members.ts";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import { grantRole, removeGrant } from "@/server/actions/roles.ts";
import {
  changeTermDates,
  createTerm,
  updateTerm,
} from "@/server/actions/terms.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  grants,
  groups,
  invitations,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { invitationExpiry, newInvitationToken } from "@/server/invitations.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// Two requests at the same time, on a real Postgres: what someone may do is
// what they may do once it's their turn, not when they asked.

const TURN = {
  text: "select pg_advisory_xact_lock(hashtext('last-admin'))",
};
const IMPORT = {
  text: "select pg_advisory_xact_lock(hashtext('people-import'))",
};

describeOnPostgres("Overlapping requests", () => {
  let t: Awaited<ReturnType<typeof createPostgresDb>>;
  let w: Awaited<ReturnType<typeof world>>;
  let saved: string | undefined;
  beforeEach(async () => {
    saved = process.env.APP_SWITCHES;
    process.env.APP_SWITCHES = "on";
    clearSwitchCache();
    pinClock(new Date("2027-02-10T20:00:00Z"));
    t = await createPostgresDb();
    w = await world();
  });
  afterEach(async () => {
    unpinClock();
    clearSwitchCache();
    if (saved === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = saved;
    await t.close();
  });

  async function role(name: string, permissions: string[]) {
    const [row] = await t.db.insert(roles).values({ name }).returning();
    await t.db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: row!.id, permission })),
      );
    return row!.id;
  }

  async function member(firstName: string, email: string | null = null) {
    const [row] = await t.db
      .insert(members)
      .values({ firstName, lastName: "Lee", email })
      .returning();
    return row!.id;
  }

  /** An admin, a second one who's an officer too, and an officer who's no admin. */
  async function world() {
    const { db } = t;
    const [spring] = await db
      .insert(terms)
      .values({
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      })
      .returning();
    const [group] = await db
      .insert(groups)
      .values({ name: "Board" })
      .returning();
    const [head] = await db
      .insert(positions)
      .values({ groupId: group!.id, name: "Head" })
      .returning();
    const [steward] = await db
      .insert(accountTypes)
      .values({ name: "Steward", pluralName: "Stewards", sortOrder: 50 })
      .returning();
    const giving = await role("Gives permissions", ["change-permissions"]);
    await db.insert(grants).values([
      { roleId: giving, termId: spring!.id, positionId: head!.id },
      { roleId: giving, termId: spring!.id, accountTypeId: steward!.id },
    ]);
    const officers = await role("Runs the roster", [
      "change-a-members-status",
      "change-chapter-settings",
      "change-term-dates",
      "edit-member-details",
      "invite-and-import-members",
      "manage-groups-and-positions",
      "manage-the-roster",
    ]);
    const ada = await member("Ada");
    const ben = await member("Ben");
    const olive = await member("Olive");
    await db.insert(admins).values([{ memberId: ada }, { memberId: ben }]);
    const [, olives] = await db
      .insert(grants)
      .values(
        [ben, olive].map((memberId) => ({
          roleId: officers,
          termId: spring!.id,
          memberId,
        })),
      )
      .returning();
    return {
      ada: { memberId: ada },
      ben: { memberId: ben },
      olive: { memberId: olive },
      olives: olives!.id,
      pat: await member("Pat", "pat@example.test"),
      spring: spring!.id,
      head: head!.id,
      steward: steward!.id,
    };
  }

  /** Starts both while the lock is held, the first ahead of the second. */
  async function inTurn<A, B>(
    first: () => Promise<A>,
    second: () => Promise<B>,
  ): Promise<[A, B]> {
    const release = await t.hold(TURN);
    const a = first();
    await t.heldUp(1);
    const b = second();
    await t.heldUp(2);
    await release();
    return Promise.all([a, b]);
  }

  const people = (accountTypeId: string) => ({
    id: randomUUID(),
    accountTypeId,
    rows: [{ id: randomUUID(), name: "New Person", email: "" }],
  });

  it("goes by who's an admin once it's their turn", async () => {
    const asBen: [string, () => Promise<ActionResult<unknown>>][] = [
      [
        "a position",
        () =>
          addHolders(t.db, w.ben, {
            positionId: w.head,
            termId: w.spring,
            memberIds: [w.pat],
          }),
      ],
      ["an import", () => importPeople(t.db, w.ben, people(w.steward))],
    ];
    for (const [what, act] of asBen) {
      const [removed, refused] = await inTurn(
        () => removeAdmin(t.db, w.ada, w.ben),
        act,
      );
      expect(removed, what).toMatchObject({ ok: true });
      expect(refused, what).toMatchObject({
        ok: false,
        fieldErrors: {
          "": [
            expect.stringContaining(
              "Only someone who can change permissions can do this",
            ),
          ],
        },
      });
      await t.db.insert(admins).values(w.ben);
    }
    expect(await t.db.select().from(positionHolders)).toEqual([]);
    expect(await t.db.select().from(members)).toHaveLength(4);
  });

  it("refuses someone removed from the chapter while they waited", async () => {
    const [removed, refused] = await inTurn(
      () => removeMember(t.db, w.ada, w.ben),
      () =>
        addHolders(t.db, w.ben, {
          positionId: w.head,
          termId: w.spring,
          memberIds: [w.pat],
        }),
    );
    expect(removed).toMatchObject({ ok: true });
    expect(refused).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("corrects no address for someone removed, or without the permission, once it's their turn", async () => {
    const { tokenHash } = newInvitationToken();
    await t.db.insert(invitations).values({
      memberId: w.pat,
      tokenHash,
      sentAt: now(),
      expiresAt: invitationExpiry(now()),
    });
    const input = { memberId: w.pat, email: "other@example.test" };
    const onList = () => changeInvitationEmail(t.db, w.olive, input);
    const forbidden = { ok: false, error: "forbidden" };
    const [mine] = await t.db
      .select()
      .from(grants)
      .where(eq(grants.id, w.olives));

    const [taken, without] = await inTurn(
      () => removeGrant(t.db, w.ada, { grantId: w.olives }),
      onList,
    );
    expect(taken).toMatchObject({ ok: true });
    expect(without).toEqual(forbidden);
    await t.db.insert(grants).values(mine!);

    const saves: [string, () => Promise<unknown>, unknown][] = [
      ["a member's", () => changeMemberEmail(t.db, w.olive, input), forbidden],
      ["on the invitation list", onList, forbidden],
      [
        "in the Membership table",
        () => saveMemberRows(t.db, w.olive, [input]),
        null,
      ],
    ];
    for (const [where, save, refused] of saves) {
      const [removed, result] = await inTurn(
        () => removeMember(t.db, w.ada, w.olive),
        save,
      );
      expect(removed, where).toMatchObject({ ok: true });
      expect(result, where).toEqual(refused);
      await t.db
        .update(members)
        .set({ removedAt: null })
        .where(eq(members.id, w.olive.memberId));
    }
    const [pat] = await t.db
      .select()
      .from(members)
      .where(eq(members.id, w.pat));
    expect(pat!.email).toBe("pat@example.test");
  });

  it("lets an import that waited long for its turn wait for the rest of its work", async () => {
    const releaseTurn = await t.hold(IMPORT);
    const releaseStatus = await t.hold({
      text: "select 1 from account_types where id = $1 for update",
      values: [w.steward],
    });
    const imported = importPeople(t.db, w.ada, people(w.steward));
    await t.heldUp(1);
    pinClock(new Date(now().getTime() + 11_900));
    await releaseTurn();
    // Longer than was left of its wait for the turn.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await releaseStatus();
    expect(await imported).toMatchObject({ ok: true });
  });

  it("goes by the permission they still have once it's their turn", async () => {
    const [mine] = await t.db
      .select()
      .from(grants)
      .where(eq(grants.id, w.olives));
    const [plain] = await t.db
      .insert(accountTypes)
      .values({ name: "Plain", pluralName: "Plains", sortOrder: 51 })
      .returning();
    const asOlive: [string, () => Promise<unknown>, unknown][] = [
      [
        "a term's dates",
        () =>
          changeTermDates(t.db, w.olive, {
            termId: w.spring,
            startsOn: "2027-01-19",
            endsOn: "2027-05-21",
          }),
        { ok: false, error: "forbidden" },
      ],
      [
        "the time zone",
        () =>
          changeChapterSettings(t.db, w.olive, {
            timeZone: "America/Los_Angeles",
          }),
        { ok: false, error: "forbidden" },
      ],
      [
        "an import",
        () => importPeople(t.db, w.olive, people(plain!.id)),
        { ok: false, error: "forbidden" },
      ],
      [
        "the Membership table",
        () =>
          saveMemberRows(t.db, w.olive, [
            { memberId: w.pat, status: plain!.id },
          ]),
        null,
      ],
    ];
    for (const [what, act, refused] of asOlive) {
      const [removed, result] = await inTurn(
        () => removeGrant(t.db, w.ada, { grantId: w.olives }),
        act,
      );
      expect(removed, what).toMatchObject({ ok: true });
      if (refused === null) expect(result, what).toBeNull();
      else expect(result, what).toMatchObject(refused as object);
      await t.db.insert(grants).values(mine!);
    }
    const [term] = await t.db.select().from(terms);
    expect(term!.endsOn).toBe("2027-05-14");
  });

  it("doesn't correct an address between checking it and letting its owner change permissions", async () => {
    // Holds the admin's save up at its last step, after the address is checked.
    const release = await t.hold({
      text: "select 1 from members where id = $1 for update",
      values: [w.ada.memberId],
    });
    const given = addHolders(
      t.db,
      w.ada,
      { positionId: w.head, termId: w.spring, memberIds: [w.pat] },
      { askFirst: true },
    );
    await t.heldUp(1);
    const corrected = changeMemberEmail(t.db, w.olive, {
      memberId: w.pat,
      email: "other@example.test",
    });
    // It waits for the save, or it's done already.
    await Promise.race([t.heldUp(2), corrected]);
    await release();
    expect(await given).toMatchObject({ ok: true });
    expect(await corrected).toMatchObject({
      ok: false,
      fieldErrors: {
        email: [
          "Only someone who can change permissions can change Pat's email, because Pat will be able to change them. Ask an admin to do it.",
        ],
      },
    });
  });

  it("asks about an address that was corrected first", async () => {
    const [corrected, given] = await inTurn(
      () =>
        changeMemberEmail(t.db, w.olive, {
          memberId: w.pat,
          email: "other@example.test",
        }),
      () =>
        addHolders(
          t.db,
          w.ada,
          { positionId: w.head, termId: w.spring, memberIds: [w.pat] },
          { askFirst: true },
        ),
    );
    expect(corrected).toMatchObject({ ok: true });
    expect(given).toMatchObject({
      ok: false,
      check: [{ email: "other@example.test", correctedBy: "Olive Lee" }],
    });
  });

  it("asks again when the address was corrected after it was checked", async () => {
    await t.db
      .update(members)
      .set({ emailCorrectedByMemberId: w.olive.memberId })
      .where(eq(members.id, w.pat));
    const give = (email: string) =>
      addHolders(
        t.db,
        w.ada,
        { positionId: w.head, termId: w.spring, memberIds: [w.pat] },
        { askFirst: true, checked: [{ memberId: w.pat, email }] },
      );
    const [corrected, given] = await inTurn(
      () =>
        changeMemberEmail(t.db, w.olive, {
          memberId: w.pat,
          email: "other@example.test",
        }),
      () => give("pat@example.test"),
    );
    expect(corrected).toMatchObject({ ok: true });
    expect(given).toMatchObject({
      ok: false,
      check: [{ email: "other@example.test" }],
    });
    expect(await t.db.select().from(positionHolders)).toEqual([]);
    expect(await give("other@example.test")).toMatchObject({ ok: true });
  });

  it("makes no term current for someone removed, or without the permission, once it's their turn", async () => {
    const next = {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-14",
    };
    const [later] = await t.db
      .insert(terms)
      .values({
        name: "Spring 2028",
        startsOn: "2028-01-18",
        endsOn: "2028-05-12",
      })
      .returning();
    const current = { isCurrent: true, replaces: w.spring };
    const saves: [string, () => Promise<unknown>][] = [
      ["a new term", () => createTerm(t.db, w.olive, { ...next, ...current })],
      [
        "one already there",
        () => updateTerm(t.db, w.olive, { termId: later!.id, ...current }),
      ],
    ];
    const [mine] = await t.db
      .select()
      .from(grants)
      .where(eq(grants.id, w.olives));
    for (const [what, save] of saves) {
      const [taken, without] = await inTurn(
        () => removeGrant(t.db, w.ada, { grantId: w.olives }),
        save,
      );
      expect(taken, what).toMatchObject({ ok: true });
      expect(without, what).toEqual({ ok: false, error: "forbidden" });
      await t.db.insert(grants).values(mine!);

      const [removed, refused] = await inTurn(
        () => removeMember(t.db, w.ada, w.olive),
        save,
      );
      expect(removed, what).toMatchObject({ ok: true });
      expect(refused, what).toEqual({ ok: false, error: "forbidden" });
      await t.db
        .update(members)
        .set({ removedAt: null })
        .where(eq(members.id, w.olive.memberId));
    }
    const all = await t.db.select().from(terms);
    expect(all.filter((term) => term.isCurrent).map((term) => term.id)).toEqual(
      [w.spring],
    );
    expect(all).toHaveLength(2);
  });

  it("goes by who a term lets change permissions once it's their turn", async () => {
    const [past] = await t.db
      .insert(terms)
      .values({
        name: "Fall 2026",
        startsOn: "2026-08-24",
        endsOn: "2026-12-14",
      })
      .returning();
    const [grant] = await t.db.select().from(grants);
    // Held while it ran: one added once it's over is only on its record.
    await t.db
      .insert(positionHolders)
      .values({ positionId: w.head, memberId: w.pat, termId: past!.id });
    const [added, moved] = await inTurn(
      () =>
        grantRole(t.db, w.ada, {
          roleId: grant!.roleId,
          termId: past!.id,
          positionId: w.head,
        }),
      () =>
        changeTermDates(t.db, w.olive, {
          termId: past!.id,
          startsOn: "2027-08-23",
          endsOn: "2027-12-14",
        }),
    );
    expect(added).toMatchObject({ ok: true });
    expect(moved).toMatchObject({
      ok: false,
      fieldErrors: {
        "": [
          expect.stringContaining(
            "Only someone who can change permissions can save these dates",
          ),
        ],
      },
    });
  });

  it("says an import is still saving, whichever of its locks is held", async () => {
    // The page stops waiting for an answer at 15 seconds.
    for (const held of [[IMPORT, TURN], [TURN]]) {
      const release = await t.hold(...held);
      const started = Date.now();
      const result = await Promise.race([
        importPeople(t.db, w.ada, people(w.steward)),
        new Promise((resolve) => setTimeout(resolve, 14_500, "no answer")),
      ]);
      expect(result).toMatchObject({
        ok: false,
        fieldErrors: {
          saving: ["An import is still saving. Try again in a minute."],
        },
      });
      expect(Date.now() - started).toBeLessThan(14_500);
      await release();
    }
  }, 45_000);
});
