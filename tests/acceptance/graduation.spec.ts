import type { Locator, Page, TestInfo } from "@playwright/test";
import pg from "pg";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  auditFor,
  cell,
  main,
  officerWith,
  openTable,
  order,
  pick,
  query,
  row,
  saveButton,
  startEditing,
  statusNow,
  typeAt,
} from "./officer-table-helpers";
import {
  LAST_TERM,
  THIS_TERM,
  bodyText,
  makeMember,
  tag,
} from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";

// The graduation order on Settings > Chapter > Account types, the officer
// table's Status list, and Graduate…. The actions' rules (refusals, past
// terms, the one transaction, the switch) are in graduation.test.ts.
//
// Assumed markup:
// - on Account types, each type in the order has buttons named "Move <type>
//   up", "Move <type> down" and "Remove <type> from the graduation order";
//   "Add an account type" opens a menu of the types not in it; a select is
//   labelled "Graduating makes members"; the section saves with "Save changes";
// - the Graduate dialog has a select labelled "Term".
//
// SHARED STATE: the chapter has one graduation order, so every test here holds
// a database lock while it uses it, and puts back what it found.

needsDatabase();

const LIST = "/settings/chapter/account-types";

// By a built path, so type checking the app's build doesn't depend on the
// module a test reaches for.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (specifier: string): Promise<any> => import("../../" + specifier);

type Order = { accountTypeIds: string[]; graduatingTypeId: string | null };

async function savedOrder(): Promise<Order> {
  const { getGraduationOrder } = await load("server/graduation.ts");
  return getGraduationOrder(getDb());
}

/** Saves an order as the seeded system admin, without going through a screen. */
async function setOrder(order: Order) {
  const { setGraduationOrder } = await load("server/actions/graduation.ts");
  const [admin] = await query<{ id: string }>(
    "select id from members where email = $1",
    [SEEDED.admin],
  );
  // The servers get every switch on from their own environment; this call
  // runs in the test's process.
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    const result = await setGraduationOrder(
      getDb(),
      { memberId: admin!.id },
      order,
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
}

let release: (() => Promise<void>) | undefined;

async function holdOrder(testInfo: TestInfo) {
  // Waiting for the other holders counts against the test's time.
  testInfo.setTimeout(180_000);
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("select pg_advisory_lock(hashtext('graduation-order'))");
  release = () => client.end();
  const found = await savedOrder();
  release = async () => {
    try {
      await setOrder(found);
    } finally {
      await client.end();
    }
  };
}

test.afterEach(async () => {
  await release?.();
  release = undefined;
});

/** The order as the Graduation order box lists it. */
const listed = async (page: Page) =>
  (
    await main(page)
      .getByRole("button", { name: /from the graduation order$/ })
      .evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? ""))
  ).map((label) =>
    label.replace(/^Remove (.*) from the graduation order$/, "$1"),
  );

async function optionsOf(control: Locator) {
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    return control.locator("option").allTextContents();
  }
  await control.click();
  const options = await control.page().getByRole("option").allInnerTexts();
  await control.page().keyboard.press("Escape");
  return options;
}

/** Three account types of this test's own, in Account types order. */
async function threeTypes(t: string) {
  const place = 5000 + Math.floor(Math.random() * 100_000);
  return [
    await typeAt(`Pledge${t}`, place),
    await typeAt(`Brother${t}`, place + 1),
    await typeAt(`Grad${t}`, place + 2),
  ] as const;
}

test("Confirm an admin sets the graduation order and what graduating makes members, and the Account types table shows each type's place", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [], graduatingTypeId: null });
  await signIn(context, SEEDED.admin);
  await page.goto(LIST);
  await expect(
    page.getByRole("heading", { name: "Graduation order" }).first(),
  ).toBeVisible();

  for (const type of [brother, pledge, grad]) {
    await click(page.getByRole("button", { name: "Add an account type" }));
    await click(page.getByRole("menuitem", { name: type.name }));
  }
  await click(page.getByRole("button", { name: `Move ${brother.name} down` }));
  expect(await listed(page)).toEqual([pledge.name, brother.name, grad.name]);
  await click(
    page.getByRole("button", {
      name: `Remove ${grad.name} from the graduation order`,
    }),
  );
  await pick(
    page.getByRole("combobox", { name: "Graduating makes members" }),
    grad.name,
  );
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect.poll(savedOrder).toEqual({
    accountTypeIds: [pledge.id, brother.id],
    graduatingTypeId: grad.id,
  });

  await page.reload();
  await expect.poll(() => listed(page)).toEqual([pledge.name, brother.name]);
  // Phones list the types as rows, with no columns.
  if (!isPhone(page)) {
    for (const [type, place] of [
      [pledge, "1st"],
      [brother, "2nd"],
      [grad, "Not in it"],
    ] as const) {
      await expect(await cell(page, type.name, "Graduation order")).toHaveText(
        place,
      );
    }
  }
  await shot(page, testInfo, "graduation-order");
});

test("Confirm someone who can change statuses but not manage the roster changes one in the officer table, from a list in graduation order", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  const officer = await officerWith("change-a-members-status");
  const people = [];
  for (const [i, type] of [pledge, brother, grad].entries()) {
    people.push(
      await makeMember({ lastName: `${"CBA"[i]}${t}`, typeId: type.id }),
    );
  }
  const names = people.map((p) => `Pat ${p.lastName}`);
  await holdOrder(testInfo);
  await setOrder({
    accountTypeIds: [grad.id, pledge.id],
    graduatingTypeId: grad.id,
  });
  await signIn(context, officer.email);
  await openTable(page, t);
  // The column still sorts in Account types order, not the graduation order.
  await expect.poll(() => order(page, names)).toEqual(names);

  const who = names[0]!;
  let status: Locator;
  if (isPhone(page)) {
    await expect(row(page, who).getByRole("checkbox")).toBeVisible();
    await click(row(page, who).getByRole("checkbox"));
    await click(page.getByRole("button", { name: "Edit…" }));
    const dialog = page.getByRole("dialog");
    await pick(dialog.getByRole("combobox", { name: "Field" }), "Status");
    status = dialog.getByRole("combobox", { name: "Status" });
  } else {
    await expect(
      page.getByRole("button", { name: "Edit table" }),
    ).toBeVisible();
    await startEditing(page);
    await expect(
      (await cell(page, who, "Email")).getByRole("textbox"),
    ).toHaveCount(0);
    status = (await cell(page, who, "Status")).getByRole("combobox");
  }
  const options = (await optionsOf(status)).map((o) => o.trim());
  expect(options.filter((o) => o.includes(t))).toEqual([
    grad.name,
    pledge.name,
    brother.name,
  ]);
  // Types outside the order come after every type in it. The blank "—" entry
  // is no type: it can't be chosen, since a status can't be taken away.
  expect(options.filter((o) => o !== "—").slice(0, 2)).toEqual([
    grad.name,
    pledge.name,
  ]);
  await pick(status, grad.name);
  await shot(page, testInfo, "status-in-graduation-order");
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "Edit 1 member" }));
    await expect(page.getByText("Updated 1 member.")).toBeVisible();
  } else {
    await click(saveButton(page));
    await expect(page.getByText("Saved.")).toBeVisible();
  }
  expect(await statusNow(people[0]!.id, THIS_TERM)).toBe(grad.id);
  expect(await auditFor(people[0]!.id, officer.id)).toHaveLength(1);
});

test("Confirm an officer whose only Membership permission is Change a member's status opens Membership on the Members tab, with Status and Graduate… and nothing that needs another permission", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, , grad] = await threeTypes(t);
  const officer = await officerWith("change-a-members-status");
  const pat = await makeMember({ lastName: `Only${t}`, typeId: pledge.id });
  const name = `Pat ${pat.lastName}`;
  await holdOrder(testInfo);
  await setOrder({
    accountTypeIds: [pledge.id, grad.id],
    graduatingTypeId: grad.id,
  });

  await signIn(context, officer.email);
  await page.goto("/");
  await click(
    (await openMenu(page)).getByRole("link", {
      name: "Membership",
      exact: true,
    }),
  );
  await expect(page).toHaveURL(/\/members\/manage$/);
  await expect(page.getByRole("tab", { name: /^Members/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  for (const tab of [/^Invitations/, /^Removed/]) {
    await expect(page.getByRole("tab", { name: tab })).toHaveCount(0);
  }
  // A link when someone may do one kind of import, a button opening a menu when
  // they may do both. The whole name, so a member called "Importer" never is.
  await expect(control(main(page), /^Import$/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Invite someone" }),
  ).toHaveCount(0);

  await openTable(page, t);
  await click(
    row(page, name).getByRole("button", { name: `More for ${name}` }),
  );
  await expect(page.getByRole("menuitem")).toHaveText(
    isPhone(page) ? ["View profile", "Edit details"] : ["View profile"],
  );
  if (isPhone(page)) {
    await click(page.getByRole("menuitem", { name: "Edit details" }));
    await expect(page.getByRole("combobox", { name: "Status" })).toBeVisible();
    await expect(main(page).getByRole("textbox")).toHaveCount(0);
    await expect(main(page).getByRole("combobox")).toHaveCount(1);
    await openTable(page, t);
  } else {
    await page.keyboard.press("Escape");
    await startEditing(page);
    await expect(
      (await cell(page, name, "Status")).getByRole("combobox"),
    ).toBeVisible();
    await expect(
      main(page).getByRole("table").getByRole("combobox"),
    ).toHaveCount(1);
    await expect(
      main(page).getByRole("table").getByRole("textbox"),
    ).toHaveCount(0);
    await click(page.getByRole("button", { name: "Done" }));
  }

  await click(row(page, name).getByRole("checkbox"));
  await expect(page.getByRole("button", { name: "Graduate…" })).toBeVisible();
  await shot(page, testInfo, "status-only-bulk-bar");
  await click(page.getByRole("button", { name: "Edit…" }));
  const fields = await optionsOf(
    page.getByRole("dialog").getByRole("combobox", { name: "Field" }),
  );
  expect(fields.filter((f) => f !== "Choose a field")).toEqual(["Status"]);

  for (const address of [
    "/members/invitations",
    "/members/removed",
    "/members/import",
  ]) {
    await page.goto(address);
    await expect(
      page.getByText("You don't have permission to see this."),
      address,
    ).toBeVisible();
  }
});

test("Confirm Graduate… shows who will change before saving, then graduates them and leaves earlier terms alone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  const officer = await officerWith("change-a-members-status");
  const make = (n: string, typeId: string) =>
    makeMember({ lastName: `${n}${t}`, typeId });
  const changing = [
    await make("A", brother.id),
    await make("B", brother.id),
    await make("C", pledge.id),
  ];
  const already = await make("D", grad.id);
  await query(
    "insert into member_account_types (member_id, term_id, account_type_id) values ($1, $2, $3)",
    [changing[0]!.id, LAST_TERM, pledge.id],
  );
  await holdOrder(testInfo);
  await setOrder({
    accountTypeIds: [pledge.id, brother.id, grad.id],
    graduatingTypeId: grad.id,
  });
  await signIn(context, officer.email);
  await openTable(page, t);
  for (const who of [...changing, already]) {
    await expect(
      row(page, `Pat ${who.lastName}`).getByRole("checkbox"),
    ).toBeVisible();
    await click(row(page, `Pat ${who.lastName}`).getByRole("checkbox"));
  }
  await click(page.getByRole("button", { name: "Graduate…" }));

  const dialog = page.getByRole("dialog", { name: "Graduate 4 members" });
  await expect(dialog).toBeVisible();
  const terms = await optionsOf(dialog.getByRole("combobox", { name: "Term" }));
  expect(terms.join()).toContain("Fall 2026");
  expect(terms.join()).not.toContain("Spring 2026");
  await expect(
    dialog.getByText(
      `Their status for this term becomes ${grad.name}. Earlier terms don't change.`,
    ),
  ).toBeVisible();
  await expect(dialog.getByText("Who changes")).toBeVisible();
  await expect(
    dialog.getByText(`${brother.name}, then ${grad.name}`),
  ).toHaveCount(2);
  await expect(
    dialog.getByText(`${pledge.name}, then ${grad.name}`),
  ).toBeVisible();
  await expect(dialog.getByText(`Already ${grad.name}`)).toBeVisible();
  await expect(dialog.getByText("No change")).toHaveCount(1);
  // Nothing is saved by looking.
  expect(await statusNow(changing[0]!.id, THIS_TERM)).toBe(brother.id);
  await shot(page, testInfo, "graduate-who-changes");
  await click(dialog.getByRole("button", { name: "Graduate 3 members" }));

  await expect(page.getByText("Graduated 3 members.")).toBeVisible();
  await expect(page.getByText("4 selected")).toHaveCount(0);
  for (const who of changing) {
    expect(await statusNow(who.id, THIS_TERM)).toBe(grad.id);
    expect(await auditFor(who.id, officer.id)).toHaveLength(1);
    await expect(
      await cell(page, `Pat ${who.lastName}`, "Status"),
    ).toContainText(grad.name);
  }
  expect(await statusNow(changing[0]!.id, LAST_TERM)).toBe(pledge.id);
  expect(await auditFor(already.id, officer.id)).toHaveLength(0);

  await page.goto(`/members/${changing[0]!.id}`);
  await expect(main(page).getByText(grad.name).first()).toBeVisible();
  expect(await bodyText(page)).not.toMatch(/\bstage\b/i);
});
