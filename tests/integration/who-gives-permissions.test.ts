import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { editAccountType } from "@/server/actions/account-types.ts";
import {
  addAdminAsSystemAdmin,
  removeAdminAsSystemAdmin,
} from "@/server/actions/admins.ts";
import type { ActionResult, Actor } from "@/server/actions/define.ts";
import {
  addHolders,
  deleteGroup,
  removeHolder,
  setPositionHolders,
} from "@/server/actions/groups.ts";
import { importPeople } from "@/server/actions/import-people.ts";
import { inviteMember } from "@/server/actions/invitations.ts";
import {
  previewMemberUpdate,
  updateMembers,
} from "@/server/actions/member-update.ts";
import {
  addMember,
  changeMemberEmail,
  deleteAccount,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import {
  saveMemberRows,
  setMemberPositions,
  setMemberStatus,
} from "@/server/actions/officer-table.ts";
import { disablePosition } from "@/server/actions/position-changes.ts";
import { grantRole } from "@/server/actions/roles.ts";
import { changeTermDates } from "@/server/actions/terms.ts";
import {
  completeTransition,
  tickOffTransition,
} from "@/server/actions/transitions.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  auditLog,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positionOverrides,
  positions,
  positionTransitions,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { can, loadAccess } from "@/server/permissions/check.ts";
import { giversOnly } from "@/server/permissions/givers.ts";
import { askAboutStatus } from "@/server/members/address-check.ts";
import { createTestDb } from "../support/db.ts";

// Only someone who can change permissions changes who else can: by a position,
// a status, a grant or the admin role, or by removing them.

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

async function member(firstName: string) {
  const [row] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Lee" })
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
 * This term and the next. This term a position and a status change
 * permissions; another position and status don't. An admin, and an officer with
 * every permission these actions need but that one.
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
  const group = async (name: string) =>
    (await db.insert(groups).values({ name }).returning())[0]!.id;
  const position = async (groupId: string, name: string) =>
    (await db.insert(positions).values({ groupId, name }).returning())[0]!.id;
  const board = await group("Board");
  const head = await position(board, "Head");
  const chair = await position(await group("Chairs"), "Service");
  const type = async (name: string, buildsOnId?: string) =>
    (
      await db
        .insert(accountTypes)
        .values({ name, pluralName: `${name}s`, buildsOnId, sortOrder: 50 })
        .returning()
    )[0]!.id;
  const steward = await type("Steward");
  const seniorSteward = await type("Senior steward", steward);
  const regular = await type("Regular");
  const plain = await type("Plain");

  const giving = await role("Gives permissions", ["change-permissions"]);
  await db.insert(grants).values([
    { roleId: giving, termId: spring, positionId: head },
    { roleId: giving, termId: spring, accountTypeId: steward },
  ]);

  const officer = await member("Olive");
  await db.insert(grants).values({
    roleId: await role("Runs the roster", [
      "change-a-members-status",
      "change-chapter-settings",
      "change-term-dates",
      "delete-an-account",
      "edit-member-details",
      "invite-and-import-members",
      "manage-groups-and-positions",
      "manage-the-roster",
      "remove-members",
    ]),
    termId: spring,
    memberId: officer,
  });
  const admin = await member("Ada");
  await db.insert(admins).values({ memberId: admin });
  const status = async (memberId: string, accountTypeId: string) => {
    await db
      .insert(memberAccountTypes)
      .values({ memberId, termId: spring, accountTypeId });
    return memberId;
  };
  const pat = await status(await member("Pat"), regular);
  const holder = await status(await member("Hana"), regular);
  await db
    .insert(positionHolders)
    .values({ positionId: head, memberId: holder, termId: spring });
  const sam = await status(await member("Sam"), seniorSteward);
  return {
    spring,
    fall,
    board,
    head,
    chair,
    giving,
    steward,
    seniorSteward,
    regular,
    plain,
    pat,
    holder,
    sam,
    officer: { memberId: officer },
    admin: { memberId: admin },
  };
}

const only = (what: string) =>
  `Only someone who can change permissions can ${what}`;
const refused = (why: string, ask = "Ask an admin to do it.") => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: {
    "": [`${only(`do this, because ${why}.`)}${ask && `\n${ask}`}`],
  },
});
const HEAD = "Head lets its holders change them";
const STEWARD = "Steward lets members change them";

/** Everything that decides who can change permissions, to see nothing moved. */
async function decides() {
  const all = await Promise.all([
    t.db.select().from(positionHolders),
    t.db.select().from(memberAccountTypes),
    t.db.select().from(grants),
    t.db.select().from(admins),
    t.db.select().from(accountTypes),
    t.db.select().from(positions),
    t.db.select().from(groups),
    t.db.select({ id: members.id, gone: members.removedAt }).from(members),
  ]);
  return all.map((rows) => rows.map((r) => JSON.stringify(r)).sort());
}

const row = (what: string) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { "": [only(what)] },
});

/** Each way of changing who can, by whoever's given, and why it's refused. */
const ways: [string, unknown, (a: Actor) => Promise<ActionResult<unknown>>][] =
  [
    [
      "adding someone to a position for next term",
      refused(HEAD),
      (a) =>
        addHolders(t.db, a, {
          positionId: w.head,
          termId: w.fall,
          memberIds: [w.pat],
        }),
    ],
    [
      "taking someone off a position",
      refused(HEAD),
      (a) =>
        removeHolder(t.db, a, {
          positionId: w.head,
          termId: w.spring,
          memberId: w.holder,
        }),
    ],
    [
      "assigning positions",
      refused(HEAD, "Leave Head as it was to save the rest, or ask an admin."),
      (a) =>
        setPositionHolders(t.db, a, {
          termId: w.spring,
          positions: [{ positionId: w.head, memberIds: [w.pat] }],
        }),
    ],
    [
      "a member's positions",
      row("change who holds Head, because it lets its holders change them."),
      (a) =>
        setMemberPositions(t.db, a, { memberId: w.pat, positionIds: [w.head] }),
    ],
    [
      "giving a status that builds on one that has it",
      row(
        "give or take away Senior steward, because it lets members change them.",
      ),
      (a) =>
        setMemberStatus(t.db, a, {
          memberId: w.pat,
          accountTypeId: w.seniorSteward,
        }),
    ],
    [
      "taking a status away",
      row(
        "give or take away Senior steward, because it lets members change them.",
      ),
      (a) =>
        setMemberStatus(t.db, a, { memberId: w.sam, accountTypeId: w.regular }),
    ],
    [
      "adding a member with a status",
      refused(STEWARD),
      (a) =>
        addMember(t.db, a, {
          firstName: "New",
          lastName: "Lee",
          email: null,
          accountTypeId: w.steward,
        }),
    ],
    [
      "inviting someone with a status",
      refused(STEWARD),
      (a) =>
        inviteMember(t.db, a, {
          firstName: "New",
          lastName: "Lee",
          email: "new@example.test",
          accountTypeId: w.steward,
        }),
    ],
    [
      "importing people with a status",
      refused(
        STEWARD,
        "Give those people another status, or ask an admin to import them.",
      ),
      (a) =>
        importPeople(t.db, a, {
          id: randomUUID(),
          accountTypeId: w.steward,
          rows: [{ id: randomUUID(), name: "New Person", email: "" }],
        }),
    ],
    [
      "what a status builds on",
      refused("Regular lets members change them"),
      (a) =>
        editAccountType(t.db, a, {
          id: w.regular,
          name: "Regular",
          pluralName: "Regulars",
          buildsOnId: w.steward,
        }),
    ],
    [
      "disabling a position",
      refused(HEAD),
      (a) =>
        disablePosition(t.db, a, {
          positionId: w.head,
          holderIds: [w.holder],
        }),
    ],
    [
      "deleting its group",
      refused(HEAD),
      (a) => deleteGroup(t.db, a, { groupId: w.board }),
    ],
    [
      "removing someone who can",
      refused("Hana Lee can change them"),
      (a) => removeMember(t.db, a, { memberId: w.holder }),
    ],
    [
      "deleting the account of someone who can",
      refused("Sam Lee can change them"),
      (a) => deleteAccount(t.db, a, { memberId: w.sam }),
    ],
  ];

for (const [name, why, act] of ways) {
  it(`takes someone who can change permissions: ${name}`, async () => {
    const before = await decides();
    expect(await act(w.officer)).toEqual(why);
    expect(await decides()).toEqual(before);
    expect(await t.db.select().from(auditLog)).toHaveLength(0);

    expect(await act(w.admin)).toMatchObject({ ok: true });
    expect(await decides()).not.toEqual(before);
  });
}

it("takes someone who can to restore or delete an admin who was removed", async () => {
  const removed = await member("Rey");
  await t.db.insert(admins).values({ memberId: removed });
  const input = { memberId: removed };
  const can = refused("Rey Lee can change them");
  expect(await removeMember(t.db, w.officer, input)).toEqual(can);
  expect(await removeMember(t.db, w.admin, input)).toMatchObject({ ok: true });
  expect(await restoreMember(t.db, w.officer, input)).toEqual(
    refused("Rey Lee could change them again"),
  );
  expect(await deleteAccount(t.db, w.officer, input)).toEqual(can);
  expect(await restoreMember(t.db, w.admin, input)).toMatchObject({ ok: true });
});

it("takes someone who can to give a position that takes the permission away", async () => {
  await t.db.insert(positionOverrides).values({
    positionId: w.chair,
    permission: "change-permissions",
    effect: "take-away",
  });
  const input = {
    positionId: w.chair,
    termId: w.spring,
    memberIds: [w.holder],
  };
  expect(await addHolders(t.db, w.officer, input)).toEqual(
    refused("it changes who else can"),
  );
  expect(await addHolders(t.db, w.admin, input)).toMatchObject({ ok: true });
});

it("leaves everything else to the officers who had it", async () => {
  const ok = { ok: true };
  expect(
    await addHolders(t.db, w.officer, {
      positionId: w.chair,
      termId: w.spring,
      memberIds: [w.pat, w.holder],
    }),
  ).toMatchObject(ok);
  // A position that has it, saved with the same holder, changes nothing.
  expect(
    await setPositionHolders(t.db, w.officer, {
      termId: w.spring,
      positions: [
        { positionId: w.head, memberIds: [w.holder] },
        { positionId: w.chair, memberIds: [w.pat] },
      ],
    }),
  ).toMatchObject(ok);
  expect(
    await setMemberStatus(t.db, w.officer, {
      memberId: w.holder,
      accountTypeId: w.plain,
    }),
  ).toMatchObject(ok);
  expect(
    await removeMember(t.db, w.officer, { memberId: w.pat }),
  ).toMatchObject(ok);
  // Dates decide when a position counts, not who has it.
  expect(
    await changeTermDates(t.db, w.officer, {
      termId: w.spring,
      startsOn: "2027-01-19",
      endsOn: "2027-05-21",
    }),
  ).toMatchObject(ok);
});

it("counts a position in an ended term by what it gave then", async () => {
  const [past] = await t.db
    .insert(terms)
    .values({
      name: "Fall 2026",
      startsOn: "2026-08-24",
      endsOn: "2026-12-14",
    })
    .returning();
  await t.db
    .update(grants)
    .set({ termId: past!.id })
    .where(eq(grants.positionId, w.head));
  const add = (termId: string, by = w.officer, positionId = w.head) =>
    addHolders(t.db, by, { positionId, termId, memberIds: [w.pat] });
  // It gives nothing this term, and gave it in that one.
  expect(await add(w.spring)).toMatchObject({ ok: true });
  expect(await add(past!.id, w.officer, w.chair)).toMatchObject({ ok: true });
  // Added once it's over, they're only on its record, which gives nothing.
  expect(await add(past!.id)).toMatchObject({ ok: true });
  // Held while it ran, it counts, and would again if its dates changed.
  await t.db
    .update(positionHolders)
    .set({ recordOnly: false })
    .where(eq(positionHolders.termId, past!.id));
  expect(
    await removeHolder(t.db, w.officer, {
      positionId: w.head,
      termId: past!.id,
      memberId: w.pat,
    }),
  ).toEqual(refused(HEAD));
  // Having held it then doesn't stop an officer removing or restoring them.
  const input = { memberId: w.pat };
  expect(await removeMember(t.db, w.officer, input)).toMatchObject({
    ok: true,
  });
  expect(await restoreMember(t.db, w.officer, input)).toMatchObject({
    ok: true,
  });
});

it("saves the rest of the Membership table and says why one row wasn't", async () => {
  const result = await saveMemberRows(t.db, w.officer, [
    { memberId: w.pat, status: w.steward },
    { memberId: w.holder, positionIds: [w.head, w.chair] },
  ]);
  expect(result).toMatchObject({
    saved: [w.holder],
    failed: [
      {
        memberId: w.pat,
        field: "status",
        message: only(
          "give or take away Steward, because it lets members change them.",
        ),
      },
    ],
  });
});

it("leaves only those rows out of an imported member list", async () => {
  const file = {
    columns: ["HQ ID", "Status"],
    rows: [
      [w.pat, "Steward"],
      [w.sam, "Regular"],
      [w.holder, "Plain"],
    ],
  };
  const reason = (status: string) =>
    only(`give or take away ${status}, because it lets members change them.`);
  expect(await previewMemberUpdate(t.db, w.officer, file)).toMatchObject({
    data: {
      members: [{ name: "Hana Lee" }],
      skipped: [
        { name: "Pat Lee", label: "Can't change", reason: reason("Steward") },
        {
          name: "Sam Lee",
          label: "Can't change",
          reason: reason("Senior steward"),
        },
      ],
    },
  });
  expect(
    await updateMembers(t.db, w.officer, { id: randomUUID(), ...file }),
  ).toMatchObject({ ok: true, data: { updated: 1 } });
  expect(await previewMemberUpdate(t.db, w.admin, file)).toMatchObject({
    data: { skipped: [], members: [{ name: "Pat Lee" }, { name: "Sam Lee" }] },
  });
});

it("hands a position over once someone who can names who's next, whoever finishes it", async () => {
  await t.db
    .update(groups)
    .set({ isExecutiveBoard: true })
    .where(eq(groups.id, w.board));
  const [second] = await t.db
    .insert(positions)
    .values({ groupId: w.board, name: "Second" })
    .returning();
  const onBoard = await member("Bea");
  await t.db
    .insert(positionHolders)
    .values({ positionId: second!.id, memberId: onBoard, termId: w.spring });
  const next = await member("Nia");
  expect(
    await addHolders(t.db, w.admin, {
      positionId: w.head,
      termId: w.fall,
      memberIds: [next],
    }),
  ).toMatchObject({ ok: true, data: { transition: true } });
  const [made] = await t.db.select().from(positionTransitions);
  const input = { transitionId: made!.id };
  const gives = async (id: string) =>
    can(await loadAccess(t.db, id), "change-permissions");

  expect(
    await tickOffTransition(t.db, { memberId: w.holder }, input),
  ).toMatchObject({ ok: true, data: { finished: false } });
  // Someone on the board finishes it for them without having it themselves.
  expect(await gives(onBoard)).toBe(false);
  expect(
    await completeTransition(t.db, { memberId: onBoard }, input),
  ).toMatchObject({ ok: true, data: { finished: true } });
  expect(await gives(next)).toBe(true);
  expect(await gives(w.holder)).toBe(false);
});

it("lets whoever has it by a position name who's next", async () => {
  await t.db.insert(grants).values({
    roleId: await role("Keeps positions", ["manage-groups-and-positions"]),
    termId: w.spring,
    positionId: w.head,
  });
  expect(
    await addHolders(
      t.db,
      { memberId: w.holder },
      { positionId: w.head, termId: w.fall, memberIds: [w.pat] },
    ),
  ).toMatchObject({ ok: true });
});

it("doesn't stop the system admin", async () => {
  const input = { memberId: w.pat };
  expect(await addAdminAsSystemAdmin(t.db, input)).toMatchObject({ ok: true });
  expect(await removeAdminAsSystemAdmin(t.db, input)).toMatchObject({
    ok: true,
  });
});

it("asks for an address to be checked before someone with no account can change permissions", async () => {
  const askFirst = { askFirst: true };
  const correct = (by: Actor, email: string) =>
    changeMemberEmail(t.db, by, { memberId: w.pat, email });
  const next = { positionId: w.head, termId: w.fall, memberIds: [w.pat] };
  const check = [
    {
      memberId: w.pat,
      name: "Pat Lee",
      firstName: "Pat",
      email: "pat@example.test",
      correctedBy: "Olive Lee",
    },
  ];
  expect(await correct(w.officer, "pat@example.test")).toMatchObject({
    ok: true,
  });

  const before = await decides();
  const asked = [
    await addHolders(t.db, w.admin, next, askFirst),
    await grantRole(
      t.db,
      w.admin,
      { roleId: w.giving, termId: w.fall, memberId: w.pat },
      askFirst,
    ),
    await addAdminAsSystemAdmin(t.db, { memberId: w.pat }, askFirst),
  ];
  for (const result of asked)
    expect(result).toMatchObject({ ok: false, check });
  expect(await decides()).toEqual(before);
  expect(
    await saveMemberRows(
      t.db,
      w.admin,
      [
        { memberId: w.pat, status: w.steward },
        { memberId: w.holder, status: w.plain },
      ],
      askFirst,
    ),
  ).toMatchObject({
    saved: [w.holder],
    failed: [{ memberId: w.pat, field: "status", check }],
  });

  // A position that doesn't let them: nothing to ask.
  expect(
    await addHolders(t.db, w.admin, { ...next, positionId: w.chair }, askFirst),
  ).toMatchObject({ ok: true });
  // Once it's checked, it's saved.
  expect(await addHolders(t.db, w.admin, next)).toMatchObject({ ok: true });
});

it("doesn't ask about an address someone who can change permissions corrected", async () => {
  for (const by of [w.officer, w.admin]) {
    const email = `pat.${by.memberId}@example.test`;
    expect(
      await changeMemberEmail(t.db, by, { memberId: w.pat, email }),
    ).toMatchObject({ ok: true });
  }
  expect(
    await addHolders(
      t.db,
      w.admin,
      { positionId: w.head, termId: w.fall, memberIds: [w.pat] },
      { askFirst: true },
    ),
  ).toMatchObject({ ok: true });
});

it("asks about everyone at once when a list or what a status builds on lets several people", async () => {
  const lou = await member("Lou");
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: lou, termId: w.spring, accountTypeId: w.regular });
  for (const [id, email] of [
    [w.pat, "pat@example.test"],
    [lou, "lou@example.test"],
  ] as const) {
    await changeMemberEmail(t.db, w.officer, { memberId: id, email });
  }
  const askFirst = { askFirst: true };
  const both = expect.arrayContaining([
    expect.objectContaining({ email: "pat@example.test" }),
    expect.objectContaining({ email: "lou@example.test" }),
  ]);
  const file = {
    id: randomUUID(),
    columns: ["HQ ID", "Status"],
    rows: [
      [w.pat, "Steward"],
      [lou, "Steward"],
    ],
  };
  const type = {
    id: w.regular,
    name: "Regular",
    pluralName: "Regulars",
    buildsOnId: w.steward,
  };
  const before = await decides();
  expect(await updateMembers(t.db, w.admin, file, askFirst)).toMatchObject({
    ok: false,
    check: both,
  });
  expect(await editAccountType(t.db, w.admin, type, askFirst)).toMatchObject({
    ok: false,
    check: both,
  });
  expect(await decides()).toEqual(before);
  expect(await updateMembers(t.db, w.admin, file)).toMatchObject({
    ok: true,
    data: { updated: 2 },
  });
});

it("names several, and names none to someone who may not see them", async () => {
  await t.db
    .insert(grants)
    .values({ roleId: w.giving, termId: w.spring, positionId: w.chair });
  expect(
    await setPositionHolders(t.db, w.officer, {
      termId: w.spring,
      positions: [w.head, w.chair].map((positionId) => ({
        positionId,
        memberIds: [w.pat],
      })),
    }),
  ).toEqual(
    refused(
      "Head and Service let their holders change them",
      "Leave Head and Service as they were to save the rest, or ask an admin.",
    ),
  );
  const access = await loadAccess(t.db, w.pat);
  const nothing = { people: [], back: false, positions: [], statuses: [] };
  for (const causes of [
    { ...nothing, people: [w.holder] },
    { ...nothing, positions: [w.head] },
    { ...nothing, statuses: [w.steward] },
  ]) {
    expect(await giversOnly(t.db, access, causes, "save")).toBe(
      refused("it changes who else can").fieldErrors[""][0],
    );
  }
});

it("asks about an address on restoring only when the status chosen lets them change permissions", async () => {
  await changeMemberEmail(t.db, w.officer, {
    memberId: w.pat,
    email: "pat@example.test",
  });
  await removeMember(t.db, w.admin, { memberId: w.pat });
  await t.db
    .update(accountTypes)
    .set({ deletedAt: new Date("2027-02-10T20:00:00Z") })
    .where(eq(accountTypes.id, w.regular));
  const restore = async (accountTypeId: string, checked: unknown = []) =>
    restoreMember(
      t.db,
      w.admin,
      { memberId: w.pat, accountTypeId },
      await askAboutStatus(t.db, accountTypeId, checked),
    );
  expect(await restore(w.steward)).toMatchObject({
    ok: false,
    check: [{ email: "pat@example.test" }],
  });
  const checked = [{ memberId: w.pat, email: "pat@example.test" }];
  expect(await restore(w.steward, checked)).toMatchObject({ ok: true });

  expect(await askAboutStatus(t.db, w.plain, [])).toBeUndefined();
  expect(await askAboutStatus(t.db, undefined, [])).toBeUndefined();
});
