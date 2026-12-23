// What people see when a change would alter who can change permissions: the
// refusal for someone who can't, and the question about a corrected address for
// someone who can. The actions' rules are in who-gives-permissions.test.ts.
//
// SHARED STATE: each test makes its own members, group, position, role and
// account type, and takes them out of the way afterwards. Each holds the admins
// lock, through whileChangingPermissions, while something it made can let
// someone change permissions.
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  admins,
  grants,
  groups,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  cell,
  officerWith,
  pick,
  saveButton,
  signInAndOpen,
  startEditing,
} from "./officer-table-helpers";
import { csv, csvFile, expectHydrated, next } from "./people-import-helpers";
import {
  THIS_TERM,
  main,
  makeAccountType,
  makeMember,
  tag,
} from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { whileChangingPermissions } from "./two-step-reset-helpers";

needsDatabase();

const ONLY_THEY_CAN =
  "Only someone who can change permissions can do this, because it changes who else can.";

const full = (m: { lastName: string }) => `Pat ${m.lastName}`;

/** A role with Change permissions, given this term to a position or a status. */
async function changingRole(to: {
  positionId?: string;
  accountTypeId?: string;
}) {
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Keys ${tag()}` })
    .returning({ id: roles.id, name: roles.name });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "change-permissions" });
  if (to.positionId || to.accountTypeId) {
    await db
      .insert(grants)
      .values({ roleId: role!.id, termId: THIS_TERM, ...to });
  }
  return {
    ...role!,
    drop: () => db.delete(roles).where(eq(roles.id, role!.id)),
  };
}

/** A position, in a group of its own, whose holders can change permissions. */
async function changingPosition() {
  const db = getDb();
  const t = tag();
  const [group] = await db
    .insert(groups)
    .values({ name: `Vault ${t}` })
    .returning({ id: groups.id });
  const name = `Keeper ${t}`;
  const [position] = await db
    .insert(positions)
    .values({ groupId: group!.id, name })
    .returning({ id: positions.id });
  const role = await changingRole({ positionId: position!.id });
  return {
    name,
    url: `/groups/${group!.id}/positions/${position!.id}`,
    holders: async () =>
      (
        await db
          .select()
          .from(positionHolders)
          .where(eq(positionHolders.positionId, position!.id))
      ).length,
    drop: async () => {
      await role.drop();
      await db
        .delete(positionHolders)
        .where(eq(positionHolders.positionId, position!.id));
      await db.delete(positions).where(eq(positions.id, position!.id));
      await db.delete(groups).where(eq(groups.id, group!.id));
    },
  };
}

/** Someone with no account whose address another member corrected. */
async function correctedMember(typeId?: string) {
  const t = tag();
  const corrector = await makeMember({ lastName: `Fixer${t}` });
  const person = await makeMember({ lastName: `Newt${t}`, typeId });
  await getDb()
    .update(members)
    .set({ emailCorrectedByMemberId: corrector.id })
    .where(eq(members.id, person.id));
  return { ...person, corrector };
}

async function choose(page: Page, lastName: string) {
  await page.keyboard.type(lastName);
  await click(page.getByRole("option", { name: new RegExp(lastName) }).first());
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  else await page.keyboard.press("Escape");
}

async function addHolder(page: Page, url: string, lastName: string) {
  await page.goto(url);
  // This term's holders come first; next term's follow.
  await click(page.getByRole("button", { name: "Add holders" }).first());
  const picker = page.getByRole("dialog").first();
  await picker.getByRole("combobox").fill(lastName);
  await click(picker.getByRole("option", { name: new RegExp(lastName) }));
  await click(picker.getByRole("button", { name: "Add 1 holder" }));
}

async function assign(page: Page, position: string, lastName: string) {
  await page.goto("/groups/assign");
  await click(page.getByRole("combobox", { name: new RegExp(position) }));
  await choose(page, lastName);
  await click(page.getByRole("button", { name: "Save positions" }));
}

type Corrected = Awaited<ReturnType<typeof correctedMember>>;

/** The question, with each person's address and who changed it. */
async function theQuestion(page: Page, ...people: Corrected[]) {
  const name =
    people.length === 1
      ? `Is this ${full(people[0]!)}'s email?`
      : "Are these their emails?";
  const question = page
    .getByRole("dialog")
    .filter({ has: page.getByRole("heading", { name }) });
  await expect(question).toBeVisible();
  for (const person of people) {
    const theirs = question
      .getByRole("listitem")
      .filter({ hasText: full(person) });
    await expect(theirs.getByText(person.email)).toBeVisible();
    await expect(
      theirs.getByText(`Changed by ${full(person.corrector)}`),
    ).toBeVisible();
  }
  return question;
}

async function goBack(page: Page, ...people: Corrected[]) {
  const question = await theQuestion(page, ...people);
  await click(question.getByRole("button", { name: "Go back" }));
  await expect(question).toBeHidden();
}

async function itsRight(page: Page, ...people: Corrected[]) {
  const question = await theQuestion(page, ...people);
  const name = people.length === 1 ? "It's right, save" : "They're right, save";
  await click(question.getByRole("button", { name }));
  await expect(question).toBeHidden();
}

for (const [where, give] of [
  [
    "on Assign positions",
    (page: Page, p: { name: string; url: string }, lastName: string) =>
      assign(page, p.name, lastName),
  ],
  [
    "on a position's page",
    (page: Page, p: { name: string; url: string }, lastName: string) =>
      addHolder(page, p.url, lastName),
  ],
] as const) {
  test(`Confirm ${where}, an officer who can't change permissions is told why they can't give a position that does, and nothing is saved`, async ({
    context,
    page,
  }, testInfo) => {
    await whileChangingPermissions([], async () => {
      const officer = await officerWith("manage-groups-and-positions");
      const person = await makeMember({ lastName: `Given${tag()}` });
      const position = await changingPosition();
      try {
        await signIn(context, officer.email);
        await give(page, position, person.lastName);
        await expect(page.getByText(ONLY_THEY_CAN)).toBeVisible();
        await shot(page, testInfo, "who-gives-refused");
        expect(await position.holders()).toBe(0);
      } finally {
        await position.drop();
      }
    });
  });

  test(`Confirm ${where}, giving a position that changes permissions to someone whose address was corrected asks first: Go back saves nothing and It's right, save saves`, async ({
    context,
    page,
  }, testInfo) => {
    await whileChangingPermissions([], async () => {
      const person = await correctedMember();
      const position = await changingPosition();
      try {
        await signIn(context, SEEDED.admin);
        await give(page, position, person.lastName);
        await theQuestion(page, person);
        await shot(page, testInfo, "who-gives-check-address");
        await goBack(page, person);
        expect(await position.holders()).toBe(0);

        await give(page, position, person.lastName);
        await itsRight(page, person);
        await expect.poll(position.holders).toBe(1);
      } finally {
        await position.drop();
      }
    });
  });
}

test("Confirm on Grant a role, granting Change permissions to someone whose address was corrected asks first: Go back saves nothing and It's right, save saves", async ({
  context,
  page,
}) => {
  await whileChangingPermissions([], async () => {
    const person = await correctedMember();
    const role = await changingRole({});
    const granted = async () =>
      (await getDb().select().from(grants).where(eq(grants.roleId, role.id)))
        .length;
    const grantIt = async () => {
      await page.goto("/permissions/grants/new");
      await page.getByLabel("Role").selectOption({ label: role.name });
      await click(page.getByRole("combobox", { name: /Give it to/ }));
      await choose(page, person.lastName);
      await click(page.getByRole("button", { name: "Grant role" }));
    };
    try {
      await signIn(context, SEEDED.admin);
      await grantIt();
      await goBack(page, person);
      expect(await granted()).toBe(0);

      await grantIt();
      await itsRight(page, person);
      await expect.poll(granted).toBe(1);
    } finally {
      await role.drop();
    }
  });
});

test("Confirm on Add an admin, choosing someone whose address was corrected asks first: Go back saves nothing and It's right, save makes them an admin", async ({
  context,
  page,
}) => {
  await whileChangingPermissions([], async () => {
    const person = await correctedMember();
    const theirs = eq(admins.memberId, person.id);
    const isAdmin = async () =>
      (await getDb().select().from(admins).where(theirs)).length;
    const addThem = async () => {
      await page.goto("/permissions?tab=admins");
      await click(main(page).getByRole("button", { name: "Add an admin" }));
      const add = page.getByRole("dialog").first();
      await click(add.getByRole("combobox").first());
      await page.keyboard.type(person.lastName);
      await click(
        page.getByRole("option", { name: new RegExp(person.lastName) }).first(),
      );
      const done = page.getByRole("button", { name: "Done" });
      if (isPhone(page) && (await done.isVisible())) await click(done);
      await click(add.getByRole("button", { name: "Make admin" }));
    };
    try {
      await signIn(context, SEEDED.admin);
      await addThem();
      await goBack(page, person);
      expect(await isAdmin()).toBe(0);

      await addThem();
      await itsRight(page, person);
      await expect.poll(isAdmin).toBe(1);
    } finally {
      await getDb().delete(admins).where(theirs);
    }
  });
});

test("Confirm the Membership table saves the other rows and says why it can't give one member a status that changes permissions", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The table is edited in place on desktop only.");
  await whileChangingPermissions([], async () => {
    const t = tag();
    const from = await makeAccountType(`Usual${t}`);
    const to = await makeAccountType(`Trusted${t}`);
    const role = await changingRole({ accountTypeId: to.id });
    try {
      const officer = await officerWith(
        "manage-the-roster",
        "change-a-members-status",
        "edit-member-details",
      );
      const held = await makeMember({ lastName: `Held${t}`, typeId: from.id });
      const other = await makeMember({
        lastName: `Other${t}`,
        typeId: from.id,
      });
      await signInAndOpen(page, officer, t);
      await startEditing(page);
      await pick(
        (await cell(page, full(held), "Status")).getByRole("combobox"),
        to.name,
      );
      await (
        await cell(page, full(other), "Phone")
      )
        .getByRole("textbox")
        .fill("619-555-0188");
      await page.keyboard.press("Tab");
      await click(saveButton(page));

      await expect(main(page).getByText(ONLY_THEY_CAN)).toBeVisible();
      await shot(page, testInfo, "who-gives-table-row");
      const phone = async () =>
        (
          await getDb()
            .select({ phone: members.phone })
            .from(members)
            .where(eq(members.id, other.id))
        )[0]!.phone;
      await expect.poll(async () => (await phone()) ?? "").toContain("0188");
      const { rows } = await getDb().$client.query(
        "select account_type_id from member_account_types where member_id = $1 and term_id = $2",
        [held.id, THIS_TERM],
      );
      expect(rows).toEqual([{ account_type_id: from.id }]);
    } finally {
      await role.drop();
    }
  });
});

/** Two people with corrected addresses, and a status that changes permissions. */
async function twoWaiting() {
  const t = tag();
  const from = await makeAccountType(`Plain${t}`);
  const to = await makeAccountType(`Sworn${t}`);
  const people = [
    await correctedMember(from.id),
    await correctedMember(from.id),
  ] as const;
  const role = await changingRole({ accountTypeId: to.id });
  return { from, to, people, drop: role.drop };
}

test("Confirm updating members from a list asks once about everyone it lets change permissions: Go back saves nothing and They're right, save saves", async ({
  context,
  page,
}) => {
  test.slow();
  await whileChangingPermissions([], async () => {
    const { from, to, people, drop } = await twoWaiting();
    const statuses = async () =>
      (
        await getDb().$client.query<{ account_type_id: string }>(
          "select account_type_id from member_account_types where member_id = any($1) and term_id = $2",
          [people.map((p) => p.id), THIS_TERM],
        )
      ).rows.map((r) => r.account_type_id);
    const file = csv([
      ["HQ ID", "Status"],
      ...people.map((p) => [p.id, to.name]),
    ]);
    const update = async () => {
      await page.goto("/members/update");
      await expectHydrated(page.getByRole("button", { name: "Check changes" }));
      await page.locator('input[type="file"]').setInputFiles(csvFile(file));
      await next(page, "Check changes");
      await next(page, "Update 2 members");
      await click(
        page
          .getByRole("dialog")
          .getByRole("button", { name: "Update 2 members" }),
      );
    };
    try {
      await signIn(context, SEEDED.admin);
      await update();
      await goBack(page, ...people);
      expect(await statuses()).toEqual([from.id, from.id]);

      await update();
      await itsRight(page, ...people);
      await expect.poll(statuses).toEqual([to.id, to.id]);
    } finally {
      await drop();
    }
  });
});

test("Confirm saving what an account type builds on asks once about everyone it lets change permissions: Go back saves nothing and They're right, save saves", async ({
  context,
  page,
}) => {
  await whileChangingPermissions([], async () => {
    const { from, to, people, drop } = await twoWaiting();
    const buildsOn = async () =>
      (
        await getDb().$client.query<{ builds_on_id: string | null }>(
          "select builds_on_id from account_types where id = $1",
          [from.id],
        )
      ).rows[0]!.builds_on_id;
    const save = async () => {
      await page.goto(`/settings/chapter/account-types/${from.id}`);
      await page.getByLabel("Builds on").selectOption({ label: to.name });
      await click(page.getByRole("button", { name: "Save changes" }).first());
      // It first says what the change gives the type's members.
      const gives = page.getByRole("dialog").filter({
        has: page.getByRole("heading", {
          name: `Change what ${from.name} builds on?`,
        }),
      });
      await click(gives.getByRole("button", { name: "Save changes" }));
    };
    try {
      await signIn(context, SEEDED.admin);
      await save();
      await goBack(page, ...people);
      expect(await buildsOn()).toBeNull();

      await save();
      await itsRight(page, ...people);
      await expect.poll(buildsOn).toBe(to.id);
    } finally {
      // Left building on it, the two would keep it with another role.
      await getDb().$client.query(
        "update account_types set builds_on_id = null where id = $1",
        [from.id],
      );
      await drop();
    }
  });
});
