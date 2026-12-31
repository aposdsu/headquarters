import type { Page } from "@playwright/test";
import type { PoolClient } from "pg";
import { getDb } from "../../server/db/index.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { PERMISSIONS } from "../../server/permissions/list.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import {
  LAST_TERM,
  THIS_TERM,
  main,
  makeAccountType,
  makeMember,
  tag,
} from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";

// Where someone's permissions come from: /members/{id}/permissions. Every test
// makes its own members, roles, groups and positions (named with a random tag)
// and removes the grants, roles, positions and groups at the end. Admin sources
// are read on the seeded admin's page, so no admin is ever added.
//
// Assumed from the design: each box is headed by HQ's permission heading (or
// "Taken away"), each permission is a list item holding its name and one line
// per source, the search field is named "Search permissions", and Look up a
// person on /permissions is a combobox whose results are options named by the
// member's name.

needsDatabase();

const NEXT_TERM = seedTerms.spring2027.id;
const TERM = "Fall 2026";

/** Rows for one test, and the way to remove them again. */
function world() {
  const t = tag();
  const db = () => getDb().$client;
  const made: Record<"roles" | "groups" | "positions", string[]> = {
    roles: [],
    groups: [],
    positions: [],
  };
  const insert = async (sql: string, values: unknown[]) =>
    (await db().query(`${sql} returning id`, values)).rows[0]?.id as string;

  return {
    t,
    async role(name: string, permissions: string[]) {
      const full = `${name} ${t}`;
      const id = await insert("insert into roles (name) values ($1)", [full]);
      made.roles.push(id);
      for (const p of permissions) {
        await db().query(
          "insert into role_permissions (role_id, permission) values ($1, $2)",
          [id, p],
        );
      }
      return { id, name: full };
    },
    async group(name: string) {
      const full = `${name} ${t}`;
      const id = await insert("insert into groups (name) values ($1)", [full]);
      made.groups.push(id);
      return { id, name: full };
    },
    async position(groupId: string, name: string) {
      const full = `${name} ${t}`;
      const id = await insert(
        "insert into positions (group_id, name) values ($1, $2)",
        [groupId, full],
      );
      made.positions.push(id);
      return { id, name: full };
    },
    async hold(positionId: string, memberId: string, termId = THIS_TERM) {
      await db().query(
        "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
        [positionId, memberId, termId],
      );
    },
    async grant(
      roleId: string,
      to: "group_id" | "position_id" | "account_type_id" | "member_id",
      id: string,
      termId = THIS_TERM,
    ) {
      await db().query(
        `insert into grants (role_id, term_id, ${to}) values ($1, $2, $3)`,
        [roleId, termId, id],
      );
    },
    async override(
      positionId: string,
      permission: string,
      effect: "add" | "take-away",
      setBy: string,
      setAt: string,
    ) {
      await db().query(
        `insert into position_overrides (position_id, permission, effect, set_by_member_id, set_at)
         values ($1, $2, $3, $4, $5)`,
        [positionId, permission, effect, setBy, setAt],
      );
    },
    async drop() {
      await db().query("delete from grants where role_id = any($1)", [
        made.roles,
      ]);
      await db().query("delete from roles where id = any($1)", [made.roles]);
      await db().query(
        "delete from position_holders where position_id = any($1)",
        [made.positions],
      );
      await db().query("delete from positions where id = any($1)", [
        made.positions,
      ]);
      await db().query("delete from groups where id = any($1)", [made.groups]);
    },
  };
}

const full = (m: { lastName: string }) => `Pat ${m.lastName}`;

/** The row of one permission: its name and its source lines. */
const row = (page: Page, label: string) =>
  main(page)
    .getByRole("listitem")
    .filter({ has: page.getByText(label, { exact: true }) });

const line = (page: Page, label: string, source: string) =>
  row(page, label).getByText(source, { exact: true });

const boxHeading = (page: Page, name: string) =>
  main(page).getByRole("heading", { name, exact: true });

const title = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true }).first();

test("Confirm an admin sees each of a member's permissions with where it comes from: a group, a position, the account type, the member's own grant or an override, with the term", async ({
  context,
  page,
}, testInfo) => {
  const w = world();
  const type = await makeAccountType(`Type ${w.t}`);
  const person = await makeMember({ lastName: `Src${w.t}`, typeId: type.id });
  const setter = await makeMember({ lastName: `Set${w.t}` });
  try {
    const g = await w.group("Committee");
    const chair = await w.position(g.id, "Secretary");
    await w.hold(chair.id, person.id);
    const byGroup = await w.role("Organiser", ["edit-all-calendars"]);
    const byPosition = await w.role("Money", ["manage-the-ledger"]);
    const byType = await w.role("Sharers", ["share-calendars"]);
    const byName = await w.role("Helper", ["email-a-group"]);
    await w.grant(byGroup.id, "group_id", g.id);
    await w.grant(byPosition.id, "position_id", chair.id);
    await w.grant(byType.id, "account_type_id", type.id);
    await w.grant(byName.id, "member_id", person.id);
    await w.override(
      chair.id,
      "close-events",
      "add",
      setter.id,
      "2026-10-02T19:00:00Z",
    );

    await signIn(context, SEEDED.admin);
    await page.goto(`/members/${person.id}/permissions`);
    await expect(title(page, `${full(person)}'s permissions`)).toBeVisible();
    const m = main(page);
    await expect(
      m.getByText(`What they can do in ${TERM}, and where each comes from.`),
    ).toBeVisible();
    await expect(m.getByText("Not an officer")).toBeVisible();
    await expect(m.getByText("Not an admin")).toBeVisible();
    await expect(m.getByText(`Account type · ${type.name}`)).toBeVisible();
    for (const h of ["Events", "Money", "Telling people things"]) {
      await expect(boxHeading(page, h)).toBeVisible();
    }
    // A heading with nothing under it has no box.
    await expect(boxHeading(page, "Chapter")).toHaveCount(0);

    await expect(
      line(
        page,
        "Edit all calendars",
        `${byGroup.name} · Group: ${g.name} · ${TERM}`,
      ),
    ).toBeVisible();
    await expect(
      line(
        page,
        "Manage the ledger",
        `${byPosition.name} · Position: ${chair.name} · ${TERM}`,
      ),
    ).toBeVisible();
    await expect(
      line(
        page,
        "Share calendars",
        `${byType.name} · Account type: ${type.name} · ${TERM}`,
      ),
    ).toBeVisible();
    await expect(
      line(
        page,
        "Email a group",
        `${byName.name} · Given to ${full(person)} · ${TERM}`,
      ),
    ).toBeVisible();
    await expect(
      line(
        page,
        "Close events",
        `Override on ${chair.name} · added by ${full(setter)}, Oct 2`,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "permission-sources");
  } finally {
    await w.drop();
  }
});

test("Confirm every permission an admin has is listed as coming from the admin role, with no term", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const { rows } = await getDb().$client.query(
    "select id from members where email = $1",
    [SEEDED.admin],
  );
  await page.goto(`/members/${rows[0].id}/permissions`);
  await expect(title(page, "Your permissions")).toBeVisible();
  await expect(main(page).getByText("Admin", { exact: true })).toBeVisible();
  for (const { name, label } of PERMISSIONS) {
    // Not listed while private messages are off, when it would do nothing.
    if (name === "manage-chapter-chats" && !switchOn("messages")) {
      await expect(row(page, label)).toHaveCount(0);
      continue;
    }
    await expect(line(page, label, "Admin role · no term")).toBeVisible();
  }
  await shot(page, testInfo, "permission-sources-admin");
});

test("Confirm a permission from two sources shows both", async ({
  context,
  page,
}, testInfo) => {
  const w = world();
  const person = await makeMember({ lastName: `Two${w.t}` });
  try {
    const g = await w.group("Committee");
    const chair = await w.position(g.id, "Historian");
    await w.hold(chair.id, person.id);
    const byGroup = await w.role("Organiser", ["edit-all-calendars"]);
    const byName = await w.role("Helper", ["edit-all-calendars"]);
    await w.grant(byGroup.id, "group_id", g.id);
    await w.grant(byName.id, "member_id", person.id);

    await signIn(context, SEEDED.admin);
    await page.goto(`/members/${person.id}/permissions`);
    await expect(row(page, "Edit all calendars")).toHaveCount(1);
    await expect(
      line(
        page,
        "Edit all calendars",
        `${byGroup.name} · Group: ${g.name} · ${TERM}`,
      ),
    ).toBeVisible();
    await expect(
      line(
        page,
        "Edit all calendars",
        `${byName.name} · Given to ${full(person)} · ${TERM}`,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "permission-two-sources");
  } finally {
    await w.drop();
  }
});

test("Confirm a permission that ended last term, or starts next term, isn't listed as current", async ({
  context,
  page,
}, testInfo) => {
  const w = world();
  const person = await makeMember({ lastName: `Old${w.t}` });
  try {
    const g = await w.group("Committee");
    const past = await w.position(g.id, "Past chair");
    const next = await w.position(g.id, "Next chair");
    await w.hold(past.id, person.id, LAST_TERM);
    await w.hold(next.id, person.id, NEXT_TERM);
    const now = await w.role("Current", ["edit-all-calendars"]);
    const ended = await w.role("Ended", ["share-calendars"]);
    const heldThen = await w.role("Held then", ["close-events"]);
    const later = await w.role("Later", ["email-a-group"]);
    await w.grant(now.id, "member_id", person.id);
    await w.grant(ended.id, "member_id", person.id, LAST_TERM);
    await w.grant(heldThen.id, "position_id", past.id, LAST_TERM);
    await w.grant(later.id, "position_id", next.id, NEXT_TERM);

    await signIn(context, SEEDED.admin);
    await page.goto(`/members/${person.id}/permissions`);
    await expect(row(page, "Edit all calendars")).toBeVisible();
    for (const label of ["Share calendars", "Close events", "Email a group"]) {
      await expect(row(page, label)).toHaveCount(0);
    }
    for (const role of [ended, heldThen, later]) {
      await expect(main(page).getByText(role.name)).toHaveCount(0);
    }
    await shot(page, testInfo, "permission-ended");
  } finally {
    await w.drop();
  }
});

test("Confirm a permission an override takes away is listed only under Taken away, naming the position and who set it", async ({
  context,
  page,
}, testInfo) => {
  const w = world();
  const person = await makeMember({ lastName: `Took${w.t}` });
  const setter = await makeMember({ lastName: `Set${w.t}` });
  try {
    const g = await w.group("Committee");
    const chair = await w.position(g.id, "Secretary");
    await w.hold(chair.id, person.id);
    const organiser = await w.role("Organiser", ["edit-all-calendars"]);
    await w.grant(organiser.id, "group_id", g.id);
    await w.override(
      chair.id,
      "edit-all-calendars",
      "take-away",
      setter.id,
      "2026-03-02T20:00:00Z",
    );

    await signIn(context, SEEDED.admin);
    await page.goto(`/members/${person.id}/permissions`);
    await expect(boxHeading(page, "Taken away")).toBeVisible();
    await expect(row(page, "Edit all calendars")).toHaveCount(1);
    await expect(
      line(
        page,
        "Edit all calendars",
        `Override on ${chair.name} · set by ${full(setter)}, Mar 2`,
      ),
    ).toBeVisible();
    await expect(boxHeading(page, "Events")).toHaveCount(0);
    await shot(page, testInfo, "permission-taken-away");
  } finally {
    await w.drop();
  }
});

test("Confirm a member with no officer permissions opens Your permissions from their profile, not the account menu or the menu page, and sees where each permission comes from", async ({
  context,
  page,
}, testInfo) => {
  const w = world();
  const person = await makeMember({ lastName: `Own${w.t}`, signIn: true });
  try {
    await signIn(context, person.email);
    await page.goto("/");
    const name = isPhone(page)
      ? new RegExp(`account|${person.lastName}`, "i")
      : new RegExp(person.lastName);
    await click(control(page, name).first());
    const menu = page.getByRole("menu");
    await expect(
      menu.getByRole("menuitem", { name: "Your profile" }),
    ).toBeVisible();
    await expect(menu.getByText("Your permissions")).toHaveCount(0);

    await page.goto("/menu");
    await expect(
      main(page).getByRole("link", { name: /^Search/ }),
    ).toBeVisible();
    await expect(page.getByText("Your permissions")).toHaveCount(0);

    await page.goto("/");
    await click(control(page, name).first());
    await click(page.getByRole("menuitem", { name: "Your profile" }));
    await click(
      main(page).getByRole("link", { name: "Permissions", exact: true }),
    );
    await expect(page).toHaveURL(
      new RegExp(`/members/${person.id}/permissions`),
    );
    await expect(title(page, "Your permissions")).toBeVisible();

    const helper = await w.role("Helper", ["edit-all-calendars"]);
    await w.grant(helper.id, "member_id", person.id);
    await page.reload();
    await expect(
      main(page).getByText(
        `What you can do in ${TERM}, and where each comes from.`,
      ),
    ).toBeVisible();
    await expect(
      line(
        page,
        "Edit all calendars",
        `${helper.name} · Given to ${full(person)} · ${TERM}`,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "your-permissions");
  } finally {
    await w.drop();
  }
});

test("Confirm an admin reaches a person's permissions from Look up a person on Permissions and from their profile", async ({
  context,
  page,
}, testInfo) => {
  const person = await makeMember({ lastName: `Look${tag()}` });
  await signIn(context, SEEDED.admin);
  await page.goto("/permissions");
  await click(
    page.getByRole("combobox", {
      name: /See where someone.s permissions come from/,
    }),
  );
  await page.keyboard.type(person.lastName);
  await click(
    page.getByRole("option", { name: new RegExp(person.lastName) }).first(),
  );
  await expect(page).toHaveURL(new RegExp(`/members/${person.id}/permissions`));
  await expect(title(page, `${full(person)}'s permissions`)).toBeVisible();
  await shot(page, testInfo, "look-up-a-person");

  await page.goto(`/members/${person.id}`);
  await click(
    main(page).getByRole("link", { name: "Permissions", exact: true }),
  );
  await expect(page).toHaveURL(new RegExp(`/members/${person.id}/permissions`));
});

test("Confirm someone with nothing beyond every member sees that said, and a search with no match can be cleared", async ({
  context,
  page,
}, testInfo) => {
  const w = world();
  const nobody = await makeMember({ lastName: `None${w.t}`, signIn: true });
  const person = await makeMember({ lastName: `Find${w.t}` });
  try {
    const role = await w.role("Helper", [
      "edit-all-calendars",
      "share-calendars",
    ]);
    await w.grant(role.id, "member_id", person.id);

    await signIn(context, nobody.email);
    await page.goto(`/members/${nobody.id}/permissions`);
    await expect(
      main(page).getByText("Nothing beyond every member"),
    ).toBeVisible();
    await expect(
      main(page).getByText(
        "You have no permissions beyond what every member can do.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "permissions-empty");

    await context.clearCookies();
    await signIn(context, SEEDED.admin);
    await page.goto(`/members/${person.id}/permissions`);
    const search = main(page).getByLabel("Search permissions");
    await search.fill("share");
    await expect(row(page, "Share calendars")).toBeVisible();
    await expect(row(page, "Edit all calendars")).toHaveCount(0);
    await search.fill("zzzz");
    await expect(
      main(page).getByText(/No permissions match .zzzz.\./),
    ).toBeVisible();
    await click(control(main(page), "Clear search"));
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(row(page, "Edit all calendars")).toBeVisible();
  } finally {
    await w.drop();
  }
});

test("Confirm only people with Change permissions can open someone else's permissions, while anyone can open their own", async ({
  context,
  page,
}) => {
  // The admin role tests expect the seeded admin to be the only person who can
  // change permissions, so this holds their lock while someone else can too.
  const lock: PoolClient = await getDb().$client.connect();
  await lock.query("select pg_advisory_lock($1)", [40_000_078]);
  const w = world();
  try {
    const person = await makeMember({ lastName: `Seen${w.t}` });
    const nosy = await makeMember({ lastName: `Nosy${w.t}`, signIn: true });
    const keeper = await makeMember({ lastName: `Keys${w.t}`, signIn: true });
    const secret = await w.role("Secret", ["edit-all-calendars"]);
    const keys = await w.role("Keys", ["change-permissions"]);
    await w.grant(secret.id, "member_id", person.id);
    await w.grant(keys.id, "member_id", keeper.id);

    await signIn(context, nosy.email);
    await page.goto(`/members/${nosy.id}/permissions`);
    await expect(title(page, "Your permissions")).toBeVisible();
    await page.goto(`/members/${person.id}/permissions`);
    await expect(page.getByText(secret.name)).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: `${full(person)}'s permissions` }),
    ).toHaveCount(0);

    await context.clearCookies();
    await signIn(context, keeper.email);
    await page.goto(`/members/${person.id}/permissions`);
    await expect(title(page, `${full(person)}'s permissions`)).toBeVisible();
    await expect(page.getByText(secret.name)).toBeVisible();
  } finally {
    await w.drop();
    await lock.query("select pg_advisory_unlock($1)", [40_000_078]);
    lock.release();
  }
});
