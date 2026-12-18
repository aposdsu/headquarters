import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  arrangeDues,
  makeAccountType,
  makeMember,
  makeNamedType,
  makeTreasurer,
  tag,
} from "./dues-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

// Dues, payments and one-off fees, in the browser at phone and desktop width.
// What each action does with the numbers is in dues.test.ts.
//
// Names the screens must carry: the member's page is /owe; the Treasurer's are
// /money (tabs "Who owes what" and "Dues and fees"), /money/members/{member id}
// (a member's account, where "Record payment" and "Add fee" open dialogs with
// the member filled in) and the dues form, reached from the Dues and fees tab
// by "Set dues" (or "Edit" once dues are set). Fields are found by their labels:
// "Due date" and one money field per account type, named by the type;
// "Amount" and "Date paid" in Record payment; "What it's for" and "Amount" in Add fee.
// A type that builds on another inherits its dues amount: the form shows it as
// the empty field's placeholder, with the reading under the field.

needsDatabase();

const main = (page: import("@playwright/test").Page) => page.getByRole("main");

/** The row (in the dues form or the Dues box) that holds this text. */
const row = (page: import("@playwright/test").Page, text: string) =>
  main(page).getByRole("listitem").filter({ hasText: text });

test("Confirm the Treasurer sets dues for an account type with a due date and a member of that type then sees them on What I owe", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Dues type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    lastName: `Dues${t}`,
    signIn: true,
    typeId: type.id,
  });

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await click(page.getByRole("tab", { name: "Dues and fees" }));
  await click(
    page
      .getByRole("button", { name: /^(Set dues|Edit)$/ })
      .or(page.getByRole("link", { name: /^(Set dues|Edit)$/ }))
      .first(),
  );
  await page.getByLabel("Due date").fill("2099-03-19");
  await page.getByRole("textbox", { name: type.name }).fill("85");
  await click(page.getByRole("button", { name: "Save dues" }));
  await click(
    page
      .getByRole("dialog")
      .getByRole("button", { name: /^(Set|Change) dues$/ }),
  );
  await expect(page.getByRole("dialog")).toBeHidden();

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(main(page).getByText("Fall 2026 dues").first()).toBeVisible();
  await expect(main(page).getByText("$85.00").first()).toBeVisible();
  await shot(page, testInfo, "member sees dues on what I owe");
});

test("Confirm recording a payment on a member's account lowers what they owe, and a payment over what they owe is refused in the dialog", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Pay type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Pays${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "95.00");

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  await click(page.getByRole("button", { name: "Record payment" }).first());
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Amount" }).fill("100.00");
  await click(dialog.getByRole("button", { name: "Record payment" }));
  await expect(
    dialog.getByText("Jordan owes $95.00. Enter $95.00 or less."),
  ).toBeVisible();
  await shot(page, testInfo, "payment over what is owed is refused");

  await dialog.getByRole("textbox", { name: "Amount" }).fill("30.00");
  await click(dialog.getByRole("button", { name: "Record payment" }));
  await expect(dialog).toBeHidden();
  await expect(main(page).getByText("$65.00").first()).toBeVisible();

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(main(page).getByText("$65.00").first()).toBeVisible();
  await expect(main(page).getByText("−$30.00").first()).toBeVisible();
});

test("Confirm adding a one-off fee to a member's account adds it to what they owe and shows it on their What I owe", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Fee type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    lastName: `Fee${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  const feeName = `Formal ticket ${t}`;

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  await click(page.getByRole("button", { name: "Add fee" }).first());
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What it's for").fill(feeName);
  await dialog.getByRole("textbox", { name: "Amount" }).fill("40");
  await click(dialog.getByRole("button", { name: "Add fee" }));
  await expect(dialog).toBeHidden();
  await expect(main(page).getByText("$125.00").first()).toBeVisible();

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(main(page).getByText(feeName).first()).toBeVisible();
  await expect(main(page).getByText("$125.00").first()).toBeVisible();
  await shot(page, testInfo, "fee shows on what I owe");
});

test("Confirm Who owes what lists every member with a balance and the amount, and not a member who is paid up", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`List type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const owes = await makeMember({ lastName: `Owes${t}`, typeId: type.id });
  const paidUp = await makeMember({ lastName: `Settled${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  const { recordPayment } = await import("../../server/actions/dues.ts");
  const { getDb } = await import("../../server/db/index.ts");
  const paid = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    { memberId: paidUp.id, amount: "85.00", paidOn: "2026-12-01" },
  );
  expect(paid.ok).toBe(true);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await page.getByRole("searchbox", { name: /Search members/ }).fill(t);
  const row = main(page).getByRole("row", { name: new RegExp(`Owes${t}`) });
  await expect(row).toContainText("$85.00");
  await expect(main(page).getByText(`Settled${t}`)).toHaveCount(0);
  await shot(page, testInfo, "who owes what");
});

test("Confirm What I owe shows a member their own dues, fees and payments and nobody else's", async ({
  context,
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Own type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const me = await makeMember({
    lastName: `Mine${t}`,
    signIn: true,
    typeId: type.id,
  });
  const other = await makeMember({ lastName: `Theirs${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  const { addFee } = await import("../../server/actions/dues.ts");
  const { getDb } = await import("../../server/db/index.ts");
  const secret = `Their private fee ${t}`;
  await addFee(
    getDb(),
    { memberId: treasurer.id },
    { name: secret, amount: "33.00", memberIds: [other.id] },
  );

  await signIn(context, me.email);
  await page.goto("/owe");
  await expect(main(page).getByText("$85.00").first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(secret);
  await expect(page.locator("body")).not.toContainText(`Theirs${t}`);
  await expect(page.locator("body")).not.toContainText("$118.00");
});

test("Confirm the dues form shows an empty field's inherited amount as its placeholder, and saving a parent's new amount charges the types that build on it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const parent = await makeNamedType(`Parent ${t}`, `Parents ${t}`);
  const child = await makeNamedType(`Child ${t}`, `Children ${t}`, parent.id);
  const lone = await makeNamedType(`Lone ${t}`, `Loners ${t}`);
  const heir = await makeNamedType(`Heir ${t}`, `Heirs ${t}`, lone.id);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    lastName: `Heir${t}`,
    signIn: true,
    typeId: child.id,
  });
  await makeMember({ lastName: `Second${t}`, typeId: child.id });
  await arrangeDues(treasurer, parent.id, "95.00");

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await click(page.getByRole("tab", { name: "Dues and fees" }));
  await expect(row(page, child.name)).toContainText("$95.00");
  await expect(row(page, child.name)).toContainText(`from ${parent.plural}`);
  await expect(row(page, heir.name)).toContainText("No dues");

  await click(page.getByRole("link", { name: "Edit", exact: true }));
  await expect(
    main(page).getByText(
      "Leave one empty to use the account type it builds on. A type that builds on nothing and has no amount doesn't pay dues. Enter 0.00 for dues of $0.",
    ),
  ).toBeVisible();
  const field = (name: string) =>
    page.getByRole("textbox", { name, exact: true });
  const formRow = (name: string) =>
    main(page)
      .getByRole("listitem")
      .filter({ has: field(name) });

  await expect(field(child.name)).toHaveValue("");
  await expect(field(child.name)).toHaveAttribute("placeholder", "$95.00");
  await expect(formRow(child.name)).toContainText(`Same as ${parent.name}`);
  await expect(formRow(child.name)).toContainText(
    `2 members · Builds on ${parent.name}`,
  );
  await expect(field(lone.name)).toHaveAttribute("placeholder", "No dues");
  await expect(formRow(lone.name)).not.toContainText("Same as");
  await expect(field(heir.name)).toHaveAttribute("placeholder", "No dues");
  await expect(formRow(heir.name)).toContainText(`Same as ${lone.name}`);
  await shot(page, testInfo, "inherited dues amount in the empty field");

  await field(child.name).fill("50");
  await field(child.name).blur();
  await expect(formRow(child.name)).toContainText("· overrides its $95.00");
  await expect(formRow(child.name)).not.toContainText("Same as");
  await field(child.name).fill("0");
  await field(child.name).blur();
  await expect(field(child.name)).toHaveValue(/^\$?0\.00$/);
  await expect(formRow(child.name)).toContainText("Dues of $0");
  await field(child.name).fill("");
  await field(child.name).blur();
  await expect(formRow(child.name)).toContainText(`Same as ${parent.name}`);

  await field(parent.name).fill("90");
  await expect(field(child.name)).toHaveAttribute("placeholder", "$90.00");
  await click(page.getByRole("button", { name: "Save dues" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    `2 ${child.plural.toLowerCase()} owe $90.00, not $95.00, as ${parent.plural}`,
  );
  await shot(page, testInfo, "confirm lists the types that follow");
  await click(dialog.getByRole("button", { name: "Change dues" }));
  await expect(dialog).toBeHidden();

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(main(page).getByText("$90.00").first()).toBeVisible();
});

test("Confirm saving dues of 0.00 keeps the type's dues at $0, with its members paid in full and nothing on their What I owe", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const parent = await makeNamedType(`Parent ${t}`, `Parents ${t}`);
  const child = await makeNamedType(`Child ${t}`, `Children ${t}`, parent.id);
  const lone = await makeNamedType(`Lone ${t}`, `Loners ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const active = await makeMember({ lastName: `Full${t}`, typeId: parent.id });
  const free = await makeMember({
    lastName: `Free${t}`,
    signIn: true,
    typeId: child.id,
  });
  await makeMember({ lastName: `Second${t}`, typeId: child.id });
  await makeMember({ lastName: `Third${t}`, typeId: lone.id });
  await makeMember({ lastName: `Fourth${t}`, typeId: lone.id });
  await arrangeDues(treasurer, parent.id, "95.00");

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await click(page.getByRole("tab", { name: "Dues and fees" }));
  await click(page.getByRole("link", { name: "Edit", exact: true }));
  await page.getByRole("textbox", { name: child.name, exact: true }).fill("0");
  await page
    .getByRole("textbox", { name: lone.name, exact: true })
    .fill("0.00");
  await click(page.getByRole("button", { name: "Save dues" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    `2 ${child.plural.toLowerCase()} owe $0.00, not $95.00`,
  );
  await expect(dialog).toContainText(
    `2 ${lone.plural.toLowerCase()} owe $0.00, so they're paid in full`,
  );
  await click(dialog.getByRole("button", { name: /^(Set|Change) dues$/ }));
  await expect(dialog).toBeHidden();

  await expect(row(page, child.name)).toContainText("$0.00");
  await expect(row(page, child.name)).toContainText(
    "2 members · 2 paid in full",
  );
  await shot(page, testInfo, "dues box with dues of zero");

  await click(page.getByRole("tab", { name: "Who owes what" }));
  await page.getByRole("searchbox", { name: /Search members/ }).fill(t);
  await expect(
    main(page).getByRole("row", { name: new RegExp(`Full${t}`) }),
  ).toContainText("$95.00");
  await expect(main(page).getByText(`Free${t}`)).toHaveCount(0);
  await click(main(page).getByRole("combobox", { name: "Show" }));
  await click(page.getByRole("option", { name: /^Paid up/ }));
  await expect(
    main(page).getByRole("row", { name: new RegExp(`Free${t}`) }),
  ).toBeVisible();
  await expect(main(page).getByText(active.lastName)).toHaveCount(0);

  await context.clearCookies();
  await signIn(context, free.email);
  await page.goto("/owe");
  await expect(
    main(page).getByText("You don't owe anything").first(),
  ).toBeVisible();
  await expect(main(page)).not.toContainText("$0.00");
  await expect(main(page)).not.toContainText("Fall 2026 dues");
  await shot(page, testInfo, "what I owe with dues of zero");
});
