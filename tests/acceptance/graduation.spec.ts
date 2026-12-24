import type { Locator, Page, TestInfo } from "@playwright/test";
import pg from "pg";
import { getDb } from "../../server/db/index.ts";
import { positionHolders, positions } from "../../server/db/schema.ts";
import { seedGroups, seedTerms } from "../../server/db/seed.ts";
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
  givePosition,
  makeMany,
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
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import { optionTexts } from "./select-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// The graduation order on Settings > Chapter > Account types, the officer
// table's Status list, and Graduate…. The actions' rules (refusals, past
// terms, the one transaction, the switch) are in graduation.test.ts.
//
// Assumed markup:
// - on Account types, each type in the order has buttons named "Move <type>
//   up", "Move <type> down" and "Remove <type> from the graduation order";
//   "Add an account type" opens a menu of the types not in it; the section
//   saves with "Save changes";
// - the Graduate dialog has a select labelled "Term", and each of its boxes is
//   a section named by its heading (level 3).
//
// SHARED STATE: the chapter has one graduation order, so every test here holds
// a database lock while it uses it, and puts back what it found.

needsDatabase();

const LIST = "/settings/chapter/account-types";

// By a built path, so type checking the app's build doesn't depend on the
// module a test reaches for.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (specifier: string): Promise<any> => import("../../" + specifier);

type Order = { accountTypeIds: string[] };

async function savedOrder(): Promise<Order> {
  const { getGraduationOrder } = await load("server/graduation.ts");
  return getGraduationOrder(getDb());
}

/** Runs actions in the test's own process with the switches on. */
async function withSwitchesOn<T>(run: () => Promise<T>) {
  // The servers get every switch on from their own environment; these calls
  // don't go through them.
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
}

/** Saves an order as the seeded system admin, without going through a screen. */
async function setOrder(order: Order) {
  const { setGraduationOrder } = await load("server/actions/graduation.ts");
  const [admin] = await query<{ id: string }>(
    "select id from members where email = $1",
    [SEEDED.admin],
  );
  const result = await withSwitchesOn<{ ok: boolean }>(() =>
    setGraduationOrder(getDb(), { memberId: admin!.id }, order),
  );
  expect(result.ok, JSON.stringify(result)).toBe(true);
}

type Step = { id: string; from: string; to: string };

/** Another officer graduating people from their own copy of the dialog. */
async function graduateAs(officerId: string, members: Step[]) {
  const { graduateMembers } = await load("server/actions/graduation.ts");
  const result = await graduateMembers(
    getDb(),
    { memberId: officerId },
    { termId: THIS_TERM, members },
  );
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return result.data.graduated as string[];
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
  return optionTexts(control);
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

test("Confirm an admin sets the graduation order with no choice of what graduating makes members, and the Account types table shows each type's place", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [] });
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
  await expect(
    page.getByRole("combobox", { name: "Graduating makes members" }),
  ).toHaveCount(0);
  await expect(page.getByText("Graduating makes members")).toHaveCount(0);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect.poll(savedOrder).toEqual({
    accountTypeIds: [pledge.id, brother.id],
  });

  await page.reload();
  await expect.poll(() => listed(page)).toEqual([pledge.name, brother.name]);
  await expect(page.getByText("Graduating makes members")).toHaveCount(0);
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
  await setOrder({ accountTypeIds: [grad.id, pledge.id] });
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
  await setOrder({ accountTypeIds: [pledge.id, grad.id] });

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

/** Sets a type's plural name; a type made without one has none. */
const plural = (typeId: string, name: string) =>
  query("update account_types set plural_name = $2 where id = $1", [
    typeId,
    name,
  ]);

/** A member of this test's own with a status this term, or none. */
const make = (lastName: string, typeId?: string) =>
  makeMember({ lastName, typeId });

/** Selects these people in the officer table and opens Graduate…. */
async function openGraduate(page: Page, people: { lastName: string }[]) {
  for (const who of people) {
    const box = row(page, `Pat ${who.lastName}`).getByRole("checkbox");
    await expect(box).toBeVisible();
    await click(box);
  }
  await click(page.getByRole("button", { name: "Graduate…" }));
  const dialog = page.getByRole("dialog", {
    name: `Graduate ${people.length} members`,
  });
  await expect(dialog).toBeVisible();
  return dialog;
}

const NEXT_TERM = seedTerms.spring2027.id;

/** Gives a member a position of this test's own in next term. */
async function holdsNextTerm(memberId: string, name: string) {
  const [position] = await getDb()
    .insert(positions)
    .values({ groupId: seedGroups.service.id, name })
    .returning({ id: positions.id });
  await getDb()
    .insert(positionHolders)
    .values({ positionId: position!.id, memberId, termId: NEXT_TERM });
}

/** A box in the dialog, by its heading. */
const box = (dialog: Locator, name: string) =>
  dialog.getByRole("region", { name, exact: true });

/** The dialog's box headings, top to bottom. */
const headings = (dialog: Locator) => dialog.getByRole("heading", { level: 3 });

/** The line under someone who already has another status in a later term. */
const already = (status: string) =>
  `Already set to ${status} for Spring 2027, which this doesn't change.`;

/** What happens to requirements and dues, and who keeps a position. */
const after = (term: string, keeps = "") =>
  `Their requirements and dues for ${term} change to match their new status.${keeps && ` ${keeps}`}`;

const HINT =
  "Each person moves to the next status in the graduation order for this term. Earlier terms don't change.";

/** The toast saying this. */
const toastSaying = (page: Page, message: string) =>
  page.getByRole("listitem").filter({ hasText: message });

/** Where each text first appears in the dialog, to check what comes first. */
async function placesOf(dialog: Locator, texts: string[]) {
  const all = await dialog.innerText();
  return texts.map((text) => {
    const at = all.indexOf(text);
    expect(at, `"${text}" in the dialog`).toBeGreaterThanOrEqual(0);
    return at;
  });
}

test("Confirm Graduate… shows a box for each move and why anyone stays, then moves each person one step and leaves earlier terms alone", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  const outside = await typeAt(`Affiliate${t}`, 200_000);
  await plural(pledge.id, `Pledges${t}`);
  await plural(brother.id, `Brothers${t}`);
  const officer = await officerWith("change-a-members-status");
  const moving = [
    await make(`A${t}`, brother.id),
    await make(`B${t}`, brother.id),
    await make(`C${t}`, pledge.id),
  ];
  const [first, second, newest] = moving;
  const last = await make(`D${t}`, grad.id);
  const apart = await make(`E${t}`, outside.id);
  const none = await make(`F${t}`);
  const staying = [last, apart, none];
  await query(
    "insert into member_account_types (member_id, term_id, account_type_id) values ($1, $2, $3), ($4, $5, $6), ($7, $5, $6)",
    [
      first!.id,
      LAST_TERM,
      pledge.id,
      // The status this one moves to in Fall, so there's nothing to say.
      newest!.id,
      NEXT_TERM,
      brother.id,
      // Not the status this one moves to in Fall.
      second!.id,
    ],
  );
  // Someone who stays holds one too, and isn't named for keeping it.
  await givePosition(first!.id, `Keeper1${t}`);
  await givePosition(last.id, `Keeper2${t}`);
  await holdsNextTerm(first!.id, `Keeper3${t}`);
  await holdsNextTerm(second!.id, `Keeper4${t}`);
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [pledge.id, brother.id, grad.id] });
  await signIn(context, officer.email);
  await openTable(page, t);
  const dialog = await openGraduate(page, [...moving, ...staying]);

  const term = dialog.getByRole("combobox", { name: "Term" });
  const terms = await optionsOf(term);
  expect(terms.join()).toContain("Fall 2026");
  expect(terms.join()).not.toContain("Spring 2026");
  await expect(dialog.getByText(HINT)).toBeVisible();

  // One box for each move, in graduation order, then who stays.
  const toBrother = `1 ${pledge.name} becomes ${brother.name}`;
  const toGrad = `2 Brothers${t} become ${grad.name}`;
  const stay = "3 people don't change";
  await expect(headings(dialog)).toHaveText([toBrother, toGrad, stay]);
  await expect(
    box(dialog, toBrother).getByText(`Pat ${newest!.lastName}`),
  ).toBeVisible();
  for (const who of [first!, second!]) {
    await expect(
      box(dialog, toGrad).getByText(`Pat ${who.lastName}`),
    ).toBeVisible();
  }
  for (const [who, reason] of [
    [last, `${grad.name}, the last status in the order`],
    [apart, `${outside.name}, not in the graduation order`],
    [none, "No status in Fall 2026"],
  ] as const) {
    await expect(
      box(dialog, stay).getByText(`Pat ${who.lastName}`),
    ).toBeVisible();
    await expect(box(dialog, stay).getByText(reason)).toBeVisible();
  }
  // Only the one with a different status later has a line, and comes first.
  const later = already(brother.name);
  await expect(box(dialog, toGrad).getByText(later)).toBeVisible();
  await expect(dialog.getByText(/^Already set to/)).toHaveCount(1);
  const [lined, unlined] = await placesOf(box(dialog, toGrad), [
    `Pat ${second!.lastName}`,
    `Pat ${first!.lastName}`,
  ]);
  expect(lined).toBeLessThan(unlined!);
  // Everyone who stays is listed after everyone who moves.
  const movers = await placesOf(
    dialog,
    moving.map((m) => `Pat ${m.lastName}`),
  );
  const stayers = await placesOf(
    dialog,
    staying.map((m) => `Pat ${m.lastName}`),
  );
  expect(Math.min(...stayers)).toBeGreaterThan(Math.max(...movers));
  await expect(
    dialog.getByText(after("Fall 2026", "Pat keeps their position."), {
      exact: true,
    }),
  ).toBeVisible();

  // Another term redraws the boxes from what each person has in it.
  await pick(term, "Spring 2027");
  const allToGrad = `3 Brothers${t} become ${grad.name}`;
  await expect(headings(dialog)).toHaveText([allToGrad, stay]);
  await expect(
    box(dialog, allToGrad).getByText(`Pat ${newest!.lastName}`),
  ).toBeVisible();
  await expect(
    box(dialog, stay).getByText("No status in Spring 2027"),
  ).toBeVisible();
  // Spring is the term chosen, so its status is where that one starts.
  await expect(dialog.getByText(/^Already set to/)).toHaveCount(0);
  await expect(
    dialog.getByText(
      after("Spring 2027", "Pat and Pat keep their positions."),
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await pick(term, "Fall 2026");
  await expect(headings(dialog)).toHaveText([toBrother, toGrad, stay]);
  // Nothing is saved by looking.
  expect(await statusNow(first!.id, THIS_TERM)).toBe(brother.id);
  await shot(page, testInfo, "graduate-who-changes");
  await click(dialog.getByRole("button", { name: "Graduate 3 members" }));

  await expect(page.getByText("Graduated 3 members.")).toBeVisible();
  // It goes away by itself, so it has nothing to close it with.
  await expect(
    toastSaying(page, "Graduated 3 members.").getByRole("button", {
      name: "Dismiss",
    }),
  ).toHaveCount(0);
  await expect(page.getByText("6 selected")).toHaveCount(0);
  for (const [person, from, to] of [
    [first!, brother, grad],
    [second!, brother, grad],
    [newest!, pledge, brother],
  ] as const) {
    expect(await statusNow(person.id, THIS_TERM)).toBe(to.id);
    expect(await auditFor(person.id, officer.id)).toEqual([
      { summary: `Graduated a member from ${from.name} to ${to.name}` },
    ]);
    await expect(
      await cell(page, `Pat ${person.lastName}`, "Status"),
    ).toContainText(to.name);
  }
  expect(await statusNow(first!.id, LAST_TERM)).toBe(pledge.id);
  expect(await statusNow(second!.id, NEXT_TERM)).toBe(brother.id);
  expect(await statusNow(last.id, THIS_TERM)).toBe(grad.id);
  expect(await statusNow(apart.id, THIS_TERM)).toBe(outside.id);
  expect(await statusNow(none.id, THIS_TERM)).toBeUndefined();
  for (const person of staying) {
    expect(await auditFor(person.id, officer.id)).toHaveLength(0);
  }

  await page.goto(`/members/${first!.id}`);
  await expect(main(page).getByText(grad.name).first()).toBeVisible();
  expect(await bodyText(page)).not.toMatch(/\bstage\b/i);
});

test("Confirm Graduate… leaves alone anyone whose status or next step changed while it was open, and says what changed", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  const officer = await officerWith("change-a-members-status");
  const pledges = [
    await make(`A${t}`, pledge.id),
    await make(`B${t}`, pledge.id),
  ];
  const active = await make(`C${t}`, brother.id);
  const last = await make(`D${t}`, grad.id);
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [pledge.id, brother.id, grad.id] });
  await signIn(context, officer.email);
  // So the test can move time past when a passing toast would have gone.
  await page.clock.install();
  await openTable(page, t);
  const dialog = await openGraduate(page, [...pledges, active, last]);
  // A type with no plural name keeps its name for several people.
  await expect(headings(dialog)).toHaveText([
    `2 ${pledge.name} become ${brother.name}`,
    `1 ${brother.name} becomes ${grad.name}`,
    "1 person doesn't change",
  ]);
  // Nobody moving holds a position.
  await expect(
    dialog.getByText(after("Fall 2026"), { exact: true }),
  ).toBeVisible();

  const other = await officerWith("change-a-members-status");
  await withSwitchesOn(() =>
    graduateAs(other.id, [
      { id: pledges[0]!.id, from: pledge.id, to: brother.id },
    ]),
  );
  await click(dialog.getByRole("button", { name: "Graduate 3 members" }));
  const one =
    "Graduated 2 members. 1 person's status had already changed, so HQ left it alone.";
  await expect(page.getByText(one)).toBeVisible();
  await shot(page, testInfo, "graduate-one-already-changed");
  // It's still there later, until the officer closes it.
  await page.clock.runFor(30_000);
  await expect(page.getByText(one)).toBeVisible();
  await click(toastSaying(page, one).getByRole("button", { name: "Dismiss" }));
  await expect(page.getByText(one)).toHaveCount(0);
  // One step, not two, for the one the other officer had moved.
  expect(await statusNow(pledges[0]!.id, THIS_TERM)).toBe(brother.id);
  expect(await statusNow(pledges[1]!.id, THIS_TERM)).toBe(brother.id);
  expect(await statusNow(active.id, THIS_TERM)).toBe(grad.id);
  expect(await auditFor(pledges[0]!.id, officer.id)).toHaveLength(0);

  const full = [pledge.id, brother.id, grad.id];
  const joined = [
    await make(`E${t}`, pledge.id),
    await make(`F${t}`, pledge.id),
  ];
  const reopen = async (people: { lastName: string }[]) => {
    await setOrder({ accountTypeIds: full });
    await openTable(page, t);
    return openGraduate(page, people);
  };
  const stillPledges = async () => {
    for (const who of joined) {
      expect(await statusNow(who.id, THIS_TERM)).toBe(pledge.id);
    }
  };

  // The order loses a step some were about to take, and keeps the others'.
  let again = await reopen([...pledges, ...joined]);
  await setOrder({ accountTypeIds: [brother.id, grad.id] });
  await click(again.getByRole("button", { name: "Graduate 4 members" }));
  await expect(
    page.getByText(
      "Graduated 2 members. The graduation order has changed, so HQ left 2 people's statuses alone.",
    ),
  ).toBeVisible();
  for (const who of pledges) {
    expect(await statusNow(who.id, THIS_TERM)).toBe(grad.id);
  }
  await stillPledges();

  // Nobody's next step is the one shown.
  again = await reopen(joined);
  await setOrder({ accountTypeIds: [pledge.id, grad.id] });
  await click(again.getByRole("button", { name: "Graduate 2 members" }));
  await expect(
    page.getByText(
      "Nobody graduated. The graduation order has changed. Select them again to see who moves where.",
    ),
  ).toBeVisible();
  await stillPledges();

  // One status and, for the other, the order.
  again = await reopen(joined);
  await withSwitchesOn(() =>
    graduateAs(other.id, [
      { id: joined[0]!.id, from: pledge.id, to: brother.id },
    ]),
  );
  await setOrder({ accountTypeIds: [pledge.id, grad.id] });
  await click(again.getByRole("button", { name: "Graduate 2 members" }));
  await expect(
    page.getByText(
      "Nobody graduated. Their statuses or the graduation order had changed. Select them again to see who moves where.",
    ),
  ).toBeVisible();
  expect(await statusNow(joined[0]!.id, THIS_TERM)).toBe(brother.id);
  expect(await statusNow(joined[1]!.id, THIS_TERM)).toBe(pledge.id);

  // One moves, one is left for their status and one for the order.
  const mover = await make(`G${t}`, brother.id);
  const taken = await make(`H${t}`, pledge.id);
  again = await reopen([mover, taken, joined[1]!]);
  await withSwitchesOn(() =>
    graduateAs(other.id, [{ id: taken.id, from: pledge.id, to: brother.id }]),
  );
  await setOrder({ accountTypeIds: [brother.id, grad.id] });
  await click(again.getByRole("button", { name: "Graduate 3 members" }));
  await expect(
    page.getByText(
      "Graduated 1 member. 1 person's status had already changed, so HQ left it alone. The graduation order has changed, so HQ left 1 person's status alone.",
    ),
  ).toBeVisible();
  expect(await statusNow(mover.id, THIS_TERM)).toBe(grad.id);
  expect(await statusNow(taken.id, THIS_TERM)).toBe(brother.id);
  expect(await statusNow(joined[1]!.id, THIS_TERM)).toBe(pledge.id);
});

test("Confirm a graduation that didn't save says so and stays open, and saving again after another officer graduated the same people moves nobody, and closing over another term picked asks first", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  const officer = await officerWith("change-a-members-status");
  const newest = await make(`A${t}`, pledge.id);
  const active = await make(`B${t}`, brother.id);
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [pledge.id, brother.id, grad.id] });
  await signIn(context, officer.email);
  await openTable(page, t);
  const dialog = await openGraduate(page, [newest, active]);

  // The term is a choice like any other: closing asks only once it's changed.
  const term = dialog.getByRole("combobox", { name: "Term" });
  const opened = await term.inputValue();
  const reopen = () => click(page.getByRole("button", { name: "Graduate…" }));
  await page.keyboard.press("Escape");
  await expectNoDialog(page);
  await reopen();
  await term.focus();
  await term.selectOption(NEXT_TERM);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(term).toHaveValue(NEXT_TERM);
  await expect(term).toBeFocused();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await reopen();
  await expect(term).toHaveValue(opened);

  // The save never reaches the server.
  await page.route("**/*", (route) =>
    route.request().method() === "POST" &&
    route.request().headers()["next-action"]
      ? route.abort()
      : route.fallback(),
  );
  const save = dialog.getByRole("button", { name: "Graduate 2 members" });
  await click(save);
  const failed = "Nobody's status changed. Try again.";
  await expect(dialog.getByRole("alert")).toContainText(failed);
  const [error, field] = await placesOf(dialog, [failed, "Term"]);
  expect(error).toBeLessThan(field!);
  await expect(save).toBeEnabled();
  expect(await statusNow(newest.id, THIS_TERM)).toBe(pledge.id);
  expect(await statusNow(active.id, THIS_TERM)).toBe(brother.id);
  await shot(page, testInfo, "graduate-didnt-save");
  await page.unroute("**/*");

  // The dialog still sends the steps it opened with.
  const other = await officerWith("change-a-members-status");
  await withSwitchesOn(() =>
    graduateAs(other.id, [
      { id: newest.id, from: pledge.id, to: brother.id },
      { id: active.id, from: brother.id, to: grad.id },
    ]),
  );
  await click(save);
  const nobody = "Nobody graduated. Their statuses had already changed.";
  await expect(page.getByText(nobody)).toBeVisible();
  await expect(
    toastSaying(page, nobody).getByRole("button", { name: "Dismiss" }),
  ).toBeVisible();
  await shot(page, testInfo, "graduate-nobody");
  expect(await statusNow(newest.id, THIS_TERM)).toBe(brother.id);
  expect(await statusNow(active.id, THIS_TERM)).toBe(grad.id);
  for (const person of [newest, active]) {
    expect(await auditFor(person.id, officer.id)).toHaveLength(0);
  }
});

// Only a real Postgres runs the two transactions side by side.
test("Confirm two officers graduating the same people at the same moment move each of them one step, once", async ({}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  const officers = [
    await officerWith("change-a-members-status"),
    await officerWith("change-a-members-status"),
  ];
  const steps: Step[] = [];
  for (let i = 0; i < 10; i++) {
    const [from, to] = i % 2 ? [brother, grad] : [pledge, brother];
    const who = await make(`M${i}${t}`, from.id);
    steps.push({ id: who.id, from: from.id, to: to.id });
  }
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [pledge.id, brother.id, grad.id] });

  const moved = await withSwitchesOn(() =>
    Promise.all(officers.map((o) => graduateAs(o.id, steps))),
  );
  expect(moved.map((ids) => ids.length).sort((a, b) => a - b)).toEqual([0, 10]);
  for (const { id, to } of steps) {
    expect(await statusNow(id, THIS_TERM)).toBe(to);
    const entries = await query(
      "select 1 from audit_log where record_id = $1",
      [id],
    );
    expect(entries).toHaveLength(1);
  }
});

test("Confirm Graduate… can't be saved when nobody selected can move", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, , grad] = await threeTypes(t);
  const officer = await officerWith("change-a-members-status");
  const last = [];
  for (const letter of "ABCDEFG") {
    last.push(await make(`${letter}${t}`, grad.id));
  }
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [pledge.id, grad.id] });
  await signIn(context, officer.email);
  await openTable(page, t);
  const dialog = await openGraduate(page, last);

  await expect(headings(dialog)).toHaveText(["7 people don't change"]);
  // Five by name, then the rest in place when asked.
  const stay = box(dialog, "7 people don't change");
  const shown = stay
    .getByText(new RegExp(`^Pat [A-G]${t}$`))
    .filter({ visible: true });
  await expect(shown).toHaveText(
    last.slice(0, 5).map((m) => `Pat ${m.lastName}`),
  );
  await click(stay.getByRole("button", { name: "Show 2 more" }));
  await expect(shown).toHaveText(last.map((m) => `Pat ${m.lastName}`));
  await expect(dialog.getByText(/requirements and dues/)).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Graduate 0 members" }),
  ).toBeDisabled();
});

test("Confirm a box in Graduate… shows five people and the rest on request, and names two of those who keep their positions before counting the rest", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge, brother, grad] = await threeTypes(t);
  const officer = await officerWith("change-a-members-status");
  const prefix = `Many${t}`;
  const ids = await makeMany(prefix, 12, pledge.id);
  for (const [i, id] of ids.entries()) await givePosition(id, `Keeper${i}${t}`);
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [pledge.id, brother.id] });
  await signIn(context, officer.email);
  await openTable(page, t);
  const people = ids.map((_, i) => ({
    lastName: `${prefix}${String(i).padStart(3, "0")}`,
  }));
  const dialog = await openGraduate(page, people);

  const moves = box(
    page.getByRole("dialog"),
    `12 ${pledge.name} become ${brother.name}`,
  );
  const shown = moves
    .getByText(new RegExp(`^Pat ${prefix}\\d{3}$`))
    .filter({ visible: true });
  await expect(shown).toHaveCount(5);
  // Every first name here is Pat, so which two are named doesn't matter.
  await expect(
    dialog.getByText(
      after("Fall 2026", "Pat, Pat and 10 others keep their positions."),
      { exact: true },
    ),
  ).toBeVisible();
  await click(moves.getByRole("button", { name: "Show 7 more" }));
  await expect(shown).toHaveCount(12);
  await expect(moves.getByRole("button", { name: /^Show / })).toHaveCount(0);
  await shot(page, testInfo, "graduate-show-more");
  await expect(
    dialog.getByRole("button", { name: "Graduate 12 members" }),
  ).toBeEnabled();

  // The last six by name get another status for a later term.
  for (const id of ids.slice(6)) {
    await query(
      "insert into member_account_types (member_id, term_id, account_type_id) values ($1, $2, $3)",
      [id, NEXT_TERM, grad.id],
    );
  }
  await openTable(page, t);
  await openGraduate(page, people);
  // All of them show, though that's more than five, and nobody else yet.
  await expect(shown).toHaveCount(6);
  for (const who of people.slice(6)) {
    await expect(moves.getByText(`Pat ${who.lastName}`)).toBeVisible();
  }
  await expect(moves.getByText(already(grad.name))).toHaveCount(6);
  await click(moves.getByRole("button", { name: "Show 6 more" }));
  await expect(shown).toHaveCount(12);
});

test("Confirm Graduate… with no graduation order says to set one, linking Account types only for those who can", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [pledge] = await threeTypes(t);
  const admin = await officerWith(
    "change-a-members-status",
    "change-chapter-settings",
  );
  const officer = await officerWith("change-a-members-status");
  const people = [
    await make(`A${t}`, pledge.id),
    await make(`B${t}`, pledge.id),
  ];
  await holdOrder(testInfo);
  await setOrder({ accountTypeIds: [] });

  for (const [who, next] of [
    [admin, "Set the graduation order in Account types first."],
    [officer, "Ask an admin to set the graduation order."],
  ] as const) {
    await context.clearCookies();
    await signIn(context, who.email);
    await openTable(page, t);
    const dialog = await openGraduate(page, people);
    await expect(
      dialog.getByText(`HQ doesn't know which status comes next. ${next}`),
    ).toBeVisible();
    await expect(headings(dialog)).toHaveCount(0);
    await expect(dialog.getByText(/requirements and dues/)).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: /^Graduate \d+ members?$/ }),
    ).toBeDisabled();
    const link = dialog.getByRole("link", { name: "Account types" });
    if (who === admin) await expect(link).toHaveAttribute("href", LIST);
    else await expect(link).toHaveCount(0);
  }
  await shot(page, testInfo, "graduate-no-order");
});
