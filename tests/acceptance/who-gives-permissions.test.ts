// Only someone who can change permissions changes who else can, and is asked to
// check an address someone else corrected before it lets a person do so.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addAdmin } from "@/server/actions/admins.ts";
import { graduateMembers } from "@/server/actions/graduation.ts";
import { setPositionHolders } from "@/server/actions/groups.ts";
import {
  previewMemberUpdate,
  updateMembers,
} from "@/server/actions/member-update.ts";
import {
  deleteAccount,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import {
  setMemberPositions,
  setMemberStatus,
} from "@/server/actions/officer-table.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  accountTypes,
  admins,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

const ONLY = "Only someone who can change permissions can";
const refusal = (words: string) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { "": [words] },
});
/** A refused save: what caused it, and what to do on a second line. */
const refused = (why: string) =>
  refusal(`${ONLY} do this, because ${why}.\nAsk an admin to do it.`);
/** A refused Membership table change: one line, and nothing to ask. */
const refusedRow = (words: string) => refusal(`${ONLY} ${words}.`);

let t: Awaited<ReturnType<typeof createTestDb>>;
let saved: string | undefined;
let w: Awaited<ReturnType<typeof world>>;
beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
  w = await world();
});
afterEach(async () => {
  unpinClock();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

async function member(firstName: string, email: string | null = null) {
  const [row] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Lee", email })
    .returning();
  return row!.id;
}

async function role(name: string, permissions: string[]) {
  const [row] = await t.db.insert(roles).values({ name }).returning();
  await t.db
    .insert(rolePermissions)
    .values(permissions.map((permission) => ({ roleId: row!.id, permission })));
  return row!.id;
}

/**
 * This term and the next. A position and a status that change permissions this
 * term, another status that doesn't, an admin, and an
 * officer with the permissions these actions need but not that one.
 */
async function world() {
  const db = t.db;
  const term = async (name: string, startsOn: string, endsOn: string) =>
    (
      await db
        .insert(terms)
        .values({ name, startsOn, endsOn, isCurrent: name === "Spring 2027" })
        .returning()
    )[0]!.id;
  const spring = await term("Spring 2027", "2027-01-19", "2027-05-14");
  const fall = await term("Fall 2027", "2027-08-23", "2027-12-14");
  const [group] = await db.insert(groups).values({ name: "Board" }).returning();
  const position = async (name: string) =>
    (
      await db
        .insert(positions)
        .values({ groupId: group!.id, name })
        .returning()
    )[0]!.id;
  const head = await position("Head");
  const chair = await position("Service");
  const type = async (name: string) =>
    (
      await db
        .insert(accountTypes)
        .values({ name, pluralName: `${name}s`, sortOrder: 50 })
        .returning()
    )[0]!.id;
  const steward = await type("Steward");
  const regular = await type("Regular");
  const graduate = await type("Graduate");
  const giving = await role("Gives permissions", ["change-permissions"]);
  await db.insert(grants).values([
    { roleId: giving, termId: spring, positionId: head },
    { roleId: giving, termId: spring, accountTypeId: steward },
  ]);

  const officer = await member("Olive");
  await db.insert(grants).values({
    roleId: await role("Runs the roster", [
      "change-a-members-status",
      "delete-an-account",
      "edit-member-details",
      "manage-groups-and-positions",
      "manage-the-roster",
      "remove-members",
    ]),
    termId: spring,
    memberId: officer,
  });
  const admin = await member("Ada");
  await db.insert(admins).values({ memberId: admin });
  return {
    spring,
    fall,
    head,
    chair,
    giving,
    steward,
    regular,
    graduate,
    officer: { memberId: officer },
    admin: { memberId: admin },
  };
}

async function withStatus(firstName: string, accountTypeId: string) {
  const id = await member(firstName);
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: id, termId: w.spring, accountTypeId });
  return id;
}

async function holding(firstName: string) {
  const id = await withStatus(firstName, w.regular);
  await t.db
    .insert(positionHolders)
    .values({ positionId: w.head, memberId: id, termId: w.spring });
  return id;
}

/** Someone with no account whose address the officer corrected. */
async function corrected(firstName: string) {
  const email = `${firstName.toLowerCase()}@example.test`;
  const id = await member(firstName, email);
  await t.db
    .update(members)
    .set({ emailCorrectedByMemberId: w.officer.memberId })
    .where(eq(members.id, id));
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: id, termId: w.spring, accountTypeId: w.regular });
  return {
    id,
    ask: {
      memberId: id,
      name: `${firstName} Lee`,
      firstName,
      email,
      correctedBy: "Olive Lee",
    },
  };
}

/** Everything that decides who can change permissions, to see nothing moved. */
async function decides() {
  const all = await Promise.all([
    t.db.select().from(positionHolders),
    t.db.select().from(memberAccountTypes),
    t.db.select().from(grants),
    t.db.select().from(admins),
    t.db.select({ id: members.id, gone: members.removedAt }).from(members),
  ]);
  return all.map((rows) => rows.map((r) => JSON.stringify(r)).sort());
}

describe("Who else can change permissions", () => {
  it("Confirm removing or deleting someone who can only from next term takes someone who can change permissions", async () => {
    const later = await member("Lou");
    await t.db
      .insert(grants)
      .values({ roleId: w.giving, termId: w.fall, memberId: later });
    const input = { memberId: later };
    const before = await decides();

    const why = refused("Lou Lee can change them");
    expect(await removeMember(t.db, w.officer, input)).toEqual(why);
    expect(await deleteAccount(t.db, w.officer, input)).toEqual(why);
    expect(await decides()).toEqual(before);
    expect(await removeMember(t.db, w.admin, input)).toMatchObject({
      ok: true,
    });
  });

  it("Confirm restoring someone whose status lets them change permissions takes someone who can, and restoring a former position holder doesn't", async () => {
    const sam = await withStatus("Sam", w.steward);
    const hana = await holding("Hana");
    for (const memberId of [sam, hana]) {
      expect(await removeMember(t.db, w.admin, { memberId })).toMatchObject({
        ok: true,
      });
    }

    // A status stays with someone who's removed.
    const before = await decides();
    expect(await restoreMember(t.db, w.officer, { memberId: sam })).toEqual(
      refused("Sam Lee could change them again"),
    );
    expect(await decides()).toEqual(before);
    expect(await restoreMember(t.db, w.admin, { memberId: sam })).toMatchObject(
      { ok: true },
    );

    // Removing ended the position, so restoring gives them nothing back.
    expect(
      await restoreMember(t.db, w.officer, { memberId: hana }),
    ).toMatchObject({ ok: true });
  });

  it("Confirm graduating someone whose status lets them change permissions takes someone who can, and graduating anyone else doesn't", async () => {
    // Steward graduates to Regular, and Regular to Graduate.
    const order = [w.steward, w.regular, w.graduate];
    for (const [at, id] of order.entries()) {
      await t.db
        .update(accountTypes)
        .set({ graduationPlace: at + 1 })
        .where(eq(accountTypes.id, id));
    }
    const sam = {
      id: await withStatus("Sam", w.steward),
      from: w.steward,
      to: w.regular,
    };
    const pat = {
      id: await withStatus("Pat", w.regular),
      from: w.regular,
      to: w.graduate,
    };
    const graduate = (by: { memberId: string }, them: (typeof sam)[]) =>
      graduateMembers(t.db, by, { termId: w.spring, members: them });
    const before = await decides();

    expect(await graduate(w.officer, [pat, sam])).toEqual(
      refused("Steward lets members change them"),
    );
    expect(await decides()).toEqual(before);
    expect(await graduate(w.officer, [pat])).toMatchObject({
      ok: true,
      data: { graduated: [pat.id] },
    });
    expect(await graduate(w.admin, [sam])).toMatchObject({
      ok: true,
      data: { graduated: [sam.id] },
    });
  });

  it("Confirm swapping a status, or adding a position, that changes permissions for someone who already can takes someone who can", async () => {
    // Each way of having it can end without the other.
    const [other] = await t.db
      .insert(accountTypes)
      .values({ name: "Warden", pluralName: "Wardens", sortOrder: 50 })
      .returning();
    await t.db.insert(grants).values([
      { roleId: w.giving, termId: w.spring, accountTypeId: other!.id },
      { roleId: w.giving, termId: w.spring, positionId: w.chair },
    ]);
    const sam = await withStatus("Sam", w.steward);
    const hana = await holding("Hana");
    const swap = (by: { memberId: string }) =>
      setMemberStatus(t.db, by, { memberId: sam, accountTypeId: other!.id });
    const second = (by: { memberId: string }) =>
      setMemberPositions(t.db, by, {
        memberId: hana,
        positionIds: [w.head, w.chair],
      });
    const before = await decides();

    expect(await swap(w.officer)).toEqual(
      refusedRow(
        "give or take away Steward and Warden, because they let members change them",
      ),
    );
    expect(await second(w.officer)).toEqual(
      refusedRow(
        "change who holds Service, because it lets its holders change them",
      ),
    );
    expect(await decides()).toEqual(before);
    expect(await swap(w.admin)).toMatchObject({ ok: true });
    expect(await second(w.admin)).toMatchObject({ ok: true });
  });

  it("Confirm changes that leave who can change permissions as it was go through for someone who can't", async () => {
    const hana = await holding("Hana");
    const sam = await withStatus("Sam", w.steward);

    // Another position for someone who already has it by one.
    expect(
      await setMemberPositions(t.db, w.officer, {
        memberId: hana,
        positionIds: [w.head, w.chair],
      }),
    ).toMatchObject({ ok: true });
    // An imported list that says the status they already have.
    const file = {
      columns: ["HQ ID", "Status"],
      rows: [[sam, "Steward"]],
    };
    expect(await previewMemberUpdate(t.db, w.officer, file)).toMatchObject({
      data: { skipped: [] },
    });
    expect(
      await updateMembers(t.db, w.officer, { id: randomUUID(), ...file }),
    ).toMatchObject({ ok: true });
  });
});

describe("Checking a corrected address before someone can change permissions", () => {
  const askFirst = { askFirst: true };
  const ways: [
    string,
    (memberId: string, options?: typeof askFirst) => Promise<unknown>,
  ][] = [
    [
      "assigning positions",
      (id, options) =>
        setPositionHolders(
          t.db,
          w.admin,
          {
            termId: w.spring,
            positions: [{ positionId: w.head, memberIds: [id] }],
          },
          options,
        ),
    ],
    [
      "setting a member's positions",
      (id, options) =>
        setMemberPositions(
          t.db,
          w.admin,
          { memberId: id, positionIds: [w.head] },
          options,
        ),
    ],
    [
      "setting a member's status",
      (id, options) =>
        setMemberStatus(
          t.db,
          w.admin,
          { memberId: id, accountTypeId: w.steward },
          options,
        ),
    ],
    [
      "adding an admin",
      (id, options) => addAdmin(t.db, w.admin, { memberId: id }, options),
    ],
  ];

  for (const [name, act] of ways) {
    it(`Confirm ${name} asks about the address first and saves nothing, then saves once it's checked`, async () => {
      const pat = await corrected("Pat");
      const before = await decides();

      expect(await act(pat.id, askFirst)).toMatchObject({
        ok: false,
        check: [pat.ask],
      });
      expect(await decides()).toEqual(before);

      expect(await act(pat.id)).toMatchObject({ ok: true });
      expect(await decides()).not.toEqual(before);
    });
  }

  it("Confirm several people with corrected addresses are all asked about at once", async () => {
    const pat = await corrected("Pat");
    const nia = await corrected("Nia");
    const result = await setPositionHolders(
      t.db,
      w.admin,
      {
        termId: w.spring,
        positions: [{ positionId: w.head, memberIds: [pat.id, nia.id] }],
      },
      askFirst,
    );
    expect(result).toMatchObject({ ok: false });
    const asked = (result as { check: { memberId: string }[] }).check;
    expect(asked).toHaveLength(2);
    expect(asked).toEqual(expect.arrayContaining([pat.ask, nia.ask]));
  });

  it("Confirm someone who already has an account is not asked about", async () => {
    const pat = await corrected("Pat");
    await t.db
      .insert(accounts)
      .values({ id: "user-pat", name: "Pat Lee", email: pat.ask.email });
    await t.db
      .update(members)
      .set({ accountId: "user-pat" })
      .where(eq(members.id, pat.id));
    expect(
      await addAdmin(t.db, w.admin, { memberId: pat.id }, askFirst),
    ).toMatchObject({ ok: true });
  });
});
