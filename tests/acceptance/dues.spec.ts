import type { Locator, Page } from "@playwright/test";
import {
  addFee,
  changeDues,
  recordPayment,
  setDues,
} from "../../server/actions/dues.ts";
import { setMemberStatus } from "../../server/actions/officer-table.ts";
import { createStoreItem, placeOrder } from "../../server/actions/store.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { addDays, dayDate } from "../../lib/term-dates.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  THIS_TERM,
  arrangeDues,
  arrangeFee,
  duesTaskId,
  makeAccountType,
  makeMember,
  makeNamedType,
  makeTreasurer,
  tag,
} from "./dues-helpers";
import { grantOnly } from "./invitations-helpers";
import { arrowTo, expectHighlighted } from "./picker-helpers";
import { officerWith, query } from "./officer-table-helpers";
import {
  THIS_SLUG,
  auditedDownloads,
  copyWith,
  readCsv,
  slugOf,
  LAST_SLUG,
  LAST_TERM,
} from "./reports-helpers";
import { makeMany } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  answerDiscard,
  back,
  clickThenBack,
  discardQuestion,
  expectNoDialog,
  openMoneyByLinks,
} from "./discard-helpers";
import {
  expectFigureBeside,
  lineCount,
  overflowOfBoxes,
  sidewaysScroll,
} from "./layout-helpers";
import {
  enlarge,
  expectStackedBoxes,
  expectWholeWords,
  splitWords,
} from "./large-text-helpers";

// Dues, payments and one-off fees, in the browser at phone and desktop width.
// What each action does with the numbers is in dues.test.ts.
//
// Names the screens must carry: the member's page is /owe; the Treasurer's are
// /money (tabs "Who owes what" and "Dues and fees"), /money/members/{member id}
// (a member's account, where "Record payment" and "Add fee" open dialogs with
// the member filled in) and the dues form, reached from the Dues and fees tab
// by "Set dues" (or "Edit" once dues are set). Fields are found by their labels:
// "Due date" and one money field per account type, named by the type;
// "Purpose" (a select, shown when two or more charges have something left), "Amount" and
// "Date paid" in Record payment; "Description" and "Amount" in Add fee.
// A type that builds on another inherits its dues amount: the form shows it as
// the empty field's placeholder, with the reading under the field.

needsDatabase();

const main = (page: import("@playwright/test").Page) => page.getByRole("main");

/**
 * A member's line in Who owes what: a table row on tablets and desktops, a
 * list item on phones, where it is a list view instead of a table.
 */
const owesRow = (page: Page, name: string | RegExp) =>
  isPhone(page)
    ? main(page).getByRole("listitem").filter({ hasText: name })
    : main(page).getByRole("row", { name });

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
  await page.getByLabel("Due date", { exact: true }).fill("2099-03-19");
  await page.getByRole("textbox", { name: type.name }).fill("85");
  await click(page.getByRole("button", { name: "Save dues" }));
  await click(
    page
      .getByRole("dialog")
      .getByRole("button", { name: /^(Set|Change) dues$/ }),
  );
  await expect(page.getByRole("dialog")).toBeHidden();
  // Gone back to, the form isn't still asking or saving. One width is enough.
  if (!isPhone(page)) {
    await expect(page).not.toHaveURL(/\/money\/dues\//);
    await back(page);
    await expect(page).toHaveURL(/\/money\/dues\//);
    await expect(page.getByLabel("Due date", { exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Save dues", exact: true }),
    ).toBeEnabled();
  }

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
    dialog.getByText("Fall 2026 dues has $95.00 left. Enter $95.00 or less."),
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
  await dialog.getByLabel("Description").fill(feeName);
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

test("Confirm Add fee's Members results keep focus in the field when pressed anywhere, and close on Escape or when focus leaves the field, each chosen member is listed once, and Escape then asks before discarding what's typed, with the arrow keys keeping the highlighted row in view", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones choose members in a sheet instead.");
  const t = tag();
  const type = await makeAccountType(`Fee type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  // More than the results show at once, so they end in words to press.
  await makeMany(`Many${t}`, 51, type.id);
  const feeName = `Formal ticket ${t}`;

  await signIn(context, treasurer.email);
  await page.goto("/money?tab=dues-and-fees");
  await click(page.getByRole("button", { name: "Add fee" }).first());
  const dialog = page.getByRole("dialog", { name: "Add fee" });
  const name = dialog.getByLabel("Description");
  await name.fill(feeName);
  const field = dialog.getByRole("combobox", { name: "Members" });
  const options = dialog.getByRole("option", { name: new RegExp(`Many${t}`) });
  const chosen = dialog.getByRole("button", {
    name: new RegExp(`^Remove .*Many${t}`),
  });

  await field.fill(`Many${t}`);
  await expect(options.first()).toBeVisible();
  // Past the rows that show at once and back again.
  await expectHighlighted(page, field, 0);
  await arrowTo(page, field, 0, 15);
  await arrowTo(page, field, 15, 0);
  await arrowTo(page, field, 0, 15);
  // Another search starts again at the top.
  await field.fill(`Many${t}0`);
  await expectHighlighted(page, field, 0);
  await expect(options.first()).toBeInViewport({ ratio: 0.99 });
  await arrowTo(page, field, 0, 15);
  await arrowTo(page, field, 15, 12);
  const highlighted = await expectHighlighted(page, field, 12);
  const picked = (await highlighted.innerText()).match(
    new RegExp(`Pat Many${t}\\d{3}`),
  )![0];
  await page.keyboard.press("Enter");
  await expect(chosen).toHaveCount(1);
  await expect(chosen).toHaveAccessibleName(`Remove ${picked}`);
  // Still open for the next one.
  await expect(options.first()).toBeVisible();
  await click(dialog.getByText("Keep typing to narrow it down."));
  await expect(field).toBeFocused();
  await expect(options.first()).toBeVisible();
  await shot(page, testInfo, "add-fee-members-results");

  // Leaving the window or hiding a tablet's keyboard takes focus from the field
  // without giving it to anything else, which isn't moving on.
  const typed = await field.inputValue();
  await field.evaluate((el) =>
    el.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
    ),
  );
  await expect(field).toHaveValue(typed);
  await expect(options.first()).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(field).toBeFocused();

  await field.fill(`Many${t}`);
  await expect(options.first()).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(options).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(name).toHaveValue(feeName);
  await expect(chosen).toHaveCount(1);

  await name.focus();
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue(feeName);
  await expect(chosen).toHaveCount(1);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await click(page.getByRole("button", { name: "Add fee" }).first());
  await expect(name).toHaveValue("");
  await expect(chosen).toHaveCount(0);
});

test("Confirm on a phone Add fee's Choose members sheet keeps the row the arrow keys highlight in view, starts again at the top on a new search, and Enter chooses that row", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only phones choose members in a sheet.");
  const t = tag();
  const type = await makeAccountType(`Fee type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  // More than the sheet shows at once.
  await makeMany(`Many${t}`, 30, type.id);

  await signIn(context, treasurer.email);
  await page.goto("/money?tab=dues-and-fees");
  await click(page.getByRole("button", { name: "Add fee" }).first());
  const dialog = page.getByRole("dialog", { name: "Add fee" });
  await click(dialog.getByRole("combobox", { name: "Members" }));

  const sheet = page.getByRole("dialog", { name: "Choose members" });
  const search = sheet.getByRole("combobox", { name: "Members" });
  const options = sheet.getByRole("option", { name: new RegExp(`Many${t}`) });
  await expect(search).toBeFocused();
  await page.keyboard.type(`Many${t}`);
  await expect(options.first()).toBeVisible();
  await expectHighlighted(page, search, 0);
  await arrowTo(page, search, 0, 15);
  await arrowTo(page, search, 15, 0);
  await arrowTo(page, search, 0, 15);
  // Another search starts again at the top.
  await page.keyboard.type("0");
  await expectHighlighted(page, search, 0);
  await expect(options.first()).toBeInViewport({ ratio: 0.99 });
  await arrowTo(page, search, 0, 15);
  const highlighted = await expectHighlighted(page, search, 15);
  const picked = (await highlighted.innerText()).match(
    new RegExp(`Pat Many${t}\\d{3}`),
  )![0];
  await page.keyboard.press("Enter");
  await shot(page, testInfo, "choose-members-sheet");
  await click(sheet.getByRole("button", { name: "Done" }));
  await expect(
    dialog.getByRole("button", { name: `Remove ${picked}` }),
  ).toBeVisible();
});

test("Confirm the browser's Back asks like Escape before discarding what's typed in Add fee, closing an open Choose members sheet or Members results and asking in that one press, and leaves the page when nothing is typed or the dialog is already closing", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Fee type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  await makeMany(`Many${t}`, 3, type.id);
  await signIn(context, treasurer.email);
  await openMoneyByLinks(page, "Dues and fees");
  const address = page.url();

  const add = page.getByRole("button", { name: "Add fee" }).first();
  const dialog = page.getByRole("dialog", { name: "Add fee" });
  const name = dialog.getByLabel("Description");
  const members = dialog.getByRole("combobox", { name: "Members" });
  const keep = discardQuestion(page).getByRole("button", {
    name: "Keep editing",
  });

  await click(add);
  await name.fill("Formal ticket");
  await back(page);
  await expect(discardQuestion(page)).toBeVisible();
  await expect(page).toHaveURL(address);
  await shot(page, testInfo, "back asks before discarding");
  await answerDiscard(page, "Keep editing");
  await expect(name).toHaveValue("Formal ticket");

  // Typing again lets Back be stopped again.
  await name.press("End");
  await page.keyboard.type(" 2");
  await back(page);
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await expect(page).toHaveURL(address);

  // The page may stop only one Back for each click or key press, so with the
  // member picker open that one closes it and asks.
  await click(add);
  await name.fill("Formal ticket");
  await click(members);
  if (isPhone(page)) {
    const sheet = page.getByRole("dialog", { name: "Choose members" });
    await expect(
      sheet.getByRole("combobox", { name: "Members" }),
    ).toBeFocused();
    await back(page);
    await expect(sheet).toBeHidden();
  } else {
    await members.fill(`Many${t}`);
    await expect(dialog.getByRole("option").first()).toBeVisible();
    await back(page);
    await expect(
      page.getByRole("option", { name: new RegExp(`Many${t}`) }),
    ).toHaveCount(0);
  }
  await expect(discardQuestion(page)).toBeVisible();
  await expect(keep).toBeFocused();
  await expect(page).toHaveURL(address);
  await shot(page, testInfo, "back closes the picker and asks");
  await answerDiscard(page, "Keep editing");
  await expect(name).toHaveValue("Formal ticket");
  await back(page);
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await expect(page).toHaveURL(address);

  const expectLeft = async () => {
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await expectNoDialog(page);
  };

  // With nothing typed, Back leaves the page.
  await click(add);
  await expect(dialog).toBeVisible();
  await back(page);
  await expectLeft();

  // A dialog on its way out doesn't stop Back.
  await openMoneyByLinks(page, "Dues and fees");
  await click(add);
  await name.fill("Formal ticket");
  await clickThenBack(dialog.getByRole("button", { name: "Cancel" }));
  await expectLeft();

  await openMoneyByLinks(page, "Dues and fees");
  await click(add);
  await name.fill("Formal ticket");
  await page.keyboard.press("Escape");
  const discard = discardQuestion(page).getByRole("button", {
    name: "Discard",
  });
  await expect(discard).toBeVisible();
  await clickThenBack(discard);
  await expectLeft();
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
    {
      memberId: paidUp.id,
      charge: { kind: "dues", termId: THIS_TERM },
      amount: "85.00",
      paidOn: "2026-12-01",
    },
  );
  expect(paid.ok).toBe(true);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await page.getByRole("searchbox", { name: /Search members/ }).fill(t);
  const row = owesRow(page, new RegExp(`Owes${t}`));
  await expect(row).toContainText("$85.00");
  await expect(main(page).getByText(`Settled${t}`)).toHaveCount(0);
  await shot(page, testInfo, "who owes what");
});

test("Confirm every row in To pay for dues and fees carries its own due date, a late fee says it is overdue and which term's dues were not paid, and a store order has no date", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Row dates type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const owes = await makeMember({
    lastName: `Owes${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  // Part paid, so the row still has to say when the rest is due.
  await payFor(treasurer, owes.id, "20.00");
  await addFeeFor(treasurer, [owes.id], `Formal ${t}`, "15.00");
  const partPaid = await arrangeFee(treasurer, {
    name: `Retreat ${t}`,
    amount: "40.00",
    dueOn: "2099-04-02",
    memberIds: [owes.id],
  });
  const paid = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: owes.id,
      charge: { kind: "fee", feeId: partPaid },
      amount: "5.00",
      paidOn: "2026-12-01",
    },
  );
  expect(paid.ok, JSON.stringify(paid)).toBe(true);
  await arrangeFee(treasurer, {
    name: `Old ${t}`,
    amount: "5.00",
    dueOn: "2020-01-15",
    memberIds: [owes.id],
  });
  const { timeZone } = await getChapterSettings(getDb());
  const addedOn = chapterToday(timeZone);
  await arrangeFee(treasurer, {
    name: `Raffle ${t}`,
    amount: "6.00",
    memberIds: [owes.id],
  });
  const staleFee = await arrangeFee(treasurer, {
    name: `Stale ${t}`,
    amount: "4.00",
    memberIds: [owes.id],
  });
  // Noon on the chapter's Monday, November 9.
  await query(
    "update fees set created_at = '2026-11-09T20:00:00Z' where id = $1",
    [staleFee],
  );
  await query(
    "insert into late_fees (member_id, term_id, cents, due_on, unpaid_by) values ($1, $2, 1000, '2026-11-16', '2026-11-15')",
    [owes.id, THIS_TERM],
  );
  await orderUnpaid(owes.id, `Hoodie ${t}`);

  await signIn(context, owes.email);
  await page.goto("/owe");
  const toPay = boxHeaded(page, "To pay");
  const toPayRow = (name: string) =>
    toPay.getByRole("listitem").filter({ hasText: name });
  const due = (day: string) => `Due ${dayDate(day)}`;
  // Other tests set this term's one dues date, to one of two days.
  await expect(
    toPayRow(`${seedTerms.fall2026.name} dues`).first(),
  ).toBeVisible();
  await expect(
    toPayRow(`${seedTerms.fall2026.name} dues`).filter({ hasNotText: "Late" }),
  ).toContainText(new RegExp(`${due("2099-03-19")}|${due("2099-03-20")}`));
  await expect(toPayRow(`Formal ${t}`)).toContainText(due("2099-04-01"));
  await expect(toPayRow(`Retreat ${t}`)).toContainText(due("2099-04-02"));
  await expect(toPayRow(`Old ${t}`)).toContainText(due("2020-01-15"));
  await expect(toPayRow(`Stale ${t}`)).toContainText(due("2026-11-09"));
  // A fee with no date is due the day it's added, so a run that passes
  // midnight may already see it as that day's date.
  await expect(toPayRow(`Raffle ${t}`)).toContainText(
    chapterToday(timeZone) === addedOn
      ? "Due now"
      : new RegExp(`Due now|${due(addedOn)}`),
  );
  const late = toPayRow("Late fee");
  await expect(late).toContainText("Overdue");
  await expect(late).toContainText(
    `${seedTerms.fall2026.name} dues not paid by ${dayDate("2026-11-15")}`,
  );
  await expect(toPayRow(`Hoodie ${t}`)).toBeVisible();
  await expect(toPayRow(`Hoodie ${t}`)).not.toContainText(/Due |Overdue/);
  // The dues, five fees, the late fee and the order: no row left unchecked.
  await expect(toPay.getByRole("listitem")).toHaveCount(8);
  await shot(page, testInfo, "each row's due date on what I owe");
});

test("Confirm What I owe shows what is owed in dues and fees and how to pay it in one box with no separate Due dates box, above To pay on phones and tablets and beside it on desktop, and not when nothing is owed", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Pay type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const owes = await makeMember({
    lastName: `Owes${t}`,
    signIn: true,
    typeId: type.id,
  });
  const settled = await makeMember({
    lastName: `Settled${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  await payFor(treasurer, settled.id, "85.00");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(context, owes.email);
  await page.goto("/owe");

  const details = main(page).getByRole("complementary", {
    name: "Payment details",
  });
  const box = details.getByRole("region", { name: "Payment details" });
  const dates = details.getByRole("region", { name: "Due dates" });
  const toPay = main(page)
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "To pay", exact: true }),
    });
  const copy = box.getByRole("button", { name: "Copy Venmo account" });
  const sayWhat = "Say what each payment is for.";
  const recorded = "Payments show here once they're recorded.";
  const expectBox = async (amount: string, smallText: string) => {
    await expect(
      box.getByRole("heading", { name: "Payment details" }),
    ).toBeVisible();
    await expect(box.getByText("Dues and fees", { exact: true })).toBeVisible();
    await expect(box.getByText(amount, { exact: true })).toBeVisible();
    await expect(box.getByText("Pay to", { exact: true })).toBeVisible();
    await expect(box.getByText("Venmo", { exact: true })).toBeVisible();
    // The seeded chapter's account.
    await expect(
      box.getByRole("code").filter({ hasText: "@chapter-store" }),
    ).toBeVisible();
    await expect(copy).toBeVisible();
    await expect(box.getByText(smallText, { exact: true })).toBeVisible();
    await expect(main(page)).not.toContainText("Pay dues and fees to the");
  };
  const place = async (part: typeof box) => (await part.boundingBox())!;
  /**
   * Payment details is the only box: in the right column on desktop, and across
   * the whole width above To pay on narrower screens.
   */
  const expectPlace = async () => {
    const width = page.viewportSize()!.width;
    await expect(dates).toHaveCount(0);
    await expect(details.getByRole("region")).toHaveCount(1);
    await expect
      .poll(async () => {
        const how = await place(box);
        const list = await place(toPay);
        if (width >= 1024) return how.x >= list.x + list.width;
        return (
          how.y + how.height <= list.y &&
          Math.abs(how.x - list.x) < 2 &&
          Math.abs(how.width - list.width) < 2
        );
      })
      .toBe(true);
  };

  await expectBox("$85.00", `${sayWhat} ${recorded}`);
  await expectPlace();
  expect(await copyWith(page, copy)).toEqual(["@chapter-store"]);

  // More to pay: a fee long past due, one with no date added today and one
  // added on an earlier day, one due later, one already paid, a late fee and a
  // store order.
  await addFeeFor(treasurer, [owes.id], `Formal ${t}`, "15.00");
  await arrangeFee(treasurer, {
    name: `Old ${t}`,
    amount: "5.00",
    dueOn: "2020-01-15",
    memberIds: [owes.id],
  });
  const { timeZone } = await getChapterSettings(getDb());
  const addedOn = chapterToday(timeZone);
  await arrangeFee(treasurer, {
    name: `Raffle ${t}`,
    amount: "6.00",
    memberIds: [owes.id],
  });
  const staleFee = await arrangeFee(treasurer, {
    name: `Stale ${t}`,
    amount: "4.00",
    memberIds: [owes.id],
  });
  // Noon on the chapter's Monday, November 9.
  await query(
    "update fees set created_at = '2026-11-09T20:00:00Z' where id = $1",
    [staleFee],
  );
  const paidFee = await arrangeFee(treasurer, {
    name: `Shirt ${t}`,
    amount: "7.00",
    memberIds: [owes.id],
  });
  const paid = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: owes.id,
      charge: { kind: "fee", feeId: paidFee },
      amount: "7.00",
      paidOn: "2026-12-01",
    },
  );
  expect(paid.ok, JSON.stringify(paid)).toBe(true);
  await query(
    "insert into late_fees (member_id, term_id, cents, due_on, unpaid_by) values ($1, $2, 1000, '2026-11-16', '2026-11-15')",
    [owes.id, THIS_TERM],
  );
  const manager = await officerWith("manage-the-store");
  const item = await createStoreItem(
    getDb(),
    { memberId: manager.id },
    { name: `Hoodie ${t}`, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!item.ok) throw new Error(`createStoreItem: ${JSON.stringify(item)}`);
  const placed = await placeOrder(
    getDb(),
    { memberId: owes.id },
    { itemId: item.data.id, size: "M", quantity: 1 },
  );
  if (!placed.ok) throw new Error(`placeOrder: ${JSON.stringify(placed)}`);
  await page.reload();

  // The box has the dues and fees only; To pay's total has the order too.
  const everything = `${sayWhat} A late fee is paid on its own: paying the dues doesn't cover it. ${recorded} Pay for a store order from its own page.`;
  await expectBox("$125.00", everything);
  await expect(toPay.getByText("$160.00").first()).toBeVisible();
  const toPayRow = (name: string) =>
    toPay.getByRole("listitem").filter({ hasText: name });
  await expect(toPayRow(`Stale ${t}`)).toContainText("Overdue");
  await expect(toPayRow(`Stale ${t}`)).toContainText(
    `Due ${dayDate("2026-11-09")}`,
  );
  if (chapterToday(timeZone) === addedOn) {
    await expect(toPayRow(`Raffle ${t}`)).toContainText("Due soon");
    await expect(toPayRow(`Raffle ${t}`)).toContainText("Due now");
  }
  await expectPlace();
  await shot(page, testInfo, "how to pay on what I owe");

  // A tablet, between the phone and desktop widths the suite runs at.
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectBox("$125.00", everything);
  await expectPlace();

  await context.clearCookies();
  await signIn(context, settled.email);
  await page.goto("/owe");
  await expect(
    main(page).getByRole("heading", { name: "To pay", exact: true }),
  ).toBeVisible();
  await expect(
    main(page).getByRole("region", { name: "Payment details" }),
  ).toHaveCount(0);
  await expect(
    main(page).getByRole("region", { name: "Due dates" }),
  ).toHaveCount(0);

  // The Treasurer sees the fee with no date as overdue too.
  await context.clearCookies();
  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${owes.id}`);
  await expect(
    main(page)
      .getByRole("listitem")
      .filter({ hasText: `Stale ${t}` })
      .first(),
  ).toContainText("Overdue");
});

test("Confirm Who owes what's box has no header of its own, with Show right after Filter and Copy emails at the end of the search row", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Row layout type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const owes = await makeMember({ lastName: `Owes${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");

  await signIn(context, treasurer.email);
  await page.goto("/money");
  const box = whoOwesBox(page);
  await expect(owesRow(page, new RegExp(owes.lastName))).toBeVisible();
  await expect(box.getByRole("heading")).toHaveCount(0);
  await expect(main(page)).not.toContainText(/members? owes? \$/);
  // The tab still counts who owes.
  await expect(page.getByRole("tab", { name: /^Who owes what/ })).toHaveText(
    /^Who owes what\s*[\d,]+$/,
  );

  const show = main(page).getByRole("combobox", { name: "Show", exact: true });
  await expect(main(page).getByText("Show", { exact: true })).toHaveCount(0);
  await expect(show).toHaveText(/^\s*Owe\s*$/);
  await click(show);
  for (const choice of ["Owe", "Paid up", "Everyone"]) {
    await expect(
      page.getByRole("option", {
        name: new RegExp(`^${choice} \\([\\d,]+\\)$`),
      }),
    ).toBeVisible();
  }
  await page.keyboard.press("Escape");

  const copy = copyEmails(page);
  await expect(copy).toHaveCount(1);
  await expect(box.getByRole("button", { name: "Copy emails" })).toHaveCount(0);
  const at = async (part: typeof box) => (await part.boundingBox())!;
  const [search, filter, choice, button, list] = [
    await at(searchBox(page)),
    await at(main(page).getByRole("button", { name: /^Filter/ })),
    await at(show),
    await at(copy),
    await at(box),
  ];
  const sameLine = (a: typeof search, b: typeof search) =>
    a.y < b.y + b.height && b.y < a.y + a.height;
  // At the end of the row, and above the box.
  expect(
    Math.abs(button.x + button.width - (list.x + list.width)),
  ).toBeLessThanOrEqual(1);
  expect(button.y + button.height).toBeLessThanOrEqual(list.y + 1);
  expect(sameLine(choice, button)).toBe(true);
  expect(choice.x + choice.width).toBeLessThanOrEqual(button.x);
  if (isPhone(page)) {
    // Too narrow for one line, so the two wrap under the search.
    expect(choice.y).toBeGreaterThanOrEqual(search.y + search.height - 1);
  } else {
    expect(sameLine(search, choice)).toBe(true);
    expect(search.x + search.width).toBeLessThanOrEqual(filter.x);
    expect(choice.x).toBeGreaterThanOrEqual(filter.x + filter.width);
    // Next to it, with nothing between.
    expect(choice.x - (filter.x + filter.width)).toBeLessThanOrEqual(24);
  }
  await shot(page, testInfo, "who owes what search row");
});

test("Confirm Who owes what says how many members it lists only while a search or another Show choice is on, rows following the Show select, and Paid up and Everyone leave out members who were never charged", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Show type ${t}`);
  // No dues are ever set for this one.
  const noDues = await makeAccountType(`No dues type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = (lastName: string, typeId = type.id) =>
    makeMember({ lastName, typeId });
  const oneOwes = await member(`One${t}Owes`);
  const twoOwes = await member(`Two${t}Owes`);
  const onePaid = await member(`One${t}Paid`);
  const twoPaid = await member(`Two${t}Paid`);
  const never = await member(`One${t}Never`, noDues.id);
  await arrangeDues(treasurer, type.id, "85.00");
  await payFor(treasurer, onePaid.id, "85.00");
  await payFor(treasurer, twoPaid.id, "85.00");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  const show = main(page).getByRole("combobox", { name: "Show" });
  const choose = async (option: "Owe" | "Paid up" | "Everyone") => {
    await click(show);
    await click(
      page.getByRole("option", { name: new RegExp(`^${option} \\(`) }),
    );
  };
  // The box's own heading, there only while the list is narrowed or changed.
  const count = whoOwesBox(page).getByRole("heading", { name: /\bmembers?\b/ });
  const closed = (choice: string) =>
    expect(show).toHaveText(new RegExp(`^\\s*${choice}\\s*$`));

  await searchBox(page).fill(t);
  await expect(count).toHaveText("2 members");
  await closed("Owe");
  await searchBox(page).fill(`One${t}`);
  await expect(count).toHaveText("1 member");
  // Nothing listed: the empty text says so, with no "0 members" over it.
  await searchBox(page).fill(`Nobody${t}`);
  await expect(main(page).getByText(oneOwes.lastName)).toHaveCount(0);
  await expect(count).toHaveCount(0);
  await searchBox(page).fill(`One${t}`);

  await choose("Paid up");
  await expect(count).toHaveText("1 member");
  await closed("Paid up");
  await searchBox(page).fill(t);
  await expect(count).toHaveText("2 members");

  await choose("Everyone");
  await expect(count).toHaveText("4 members");
  await closed("Everyone");
  await expect(main(page).getByText(never.lastName)).toHaveCount(0);
  await shot(page, testInfo, "who owes what showing everyone");
  const copied = await copyWith(page, copyEmails(page).first());
  expect([...copied].sort()).toEqual(
    [oneOwes, twoOwes, onePaid, twoPaid].map((m) => m.email).sort(),
  );
  await searchBox(page).fill(`One${t}`);
  await expect(count).toHaveText("2 members");

  // With no search, another Show choice still says how many, the same number
  // its choice carries. Other tests add members, so it's read off the page.
  await searchBox(page).fill("");
  // Besides the members: the header row, and a Total row unless the view is
  // Paid up, where there is nothing to add.
  for (const [option, otherRows] of [
    ["Everyone", 2],
    ["Paid up", 1],
  ] as const) {
    await choose(option);
    await closed(option);
    await expect(count).toHaveText(/^\d+ members$/);
    const listed = Number.parseInt((await count.textContent())!, 10);
    await click(show);
    await expect(
      page.getByRole("option", { name: `${option} (${listed})`, exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    if (isPhone(page)) {
      // A list view: a line for each member, and a Total line unless Paid up.
      await expect(main(page).getByRole("listitem")).toHaveCount(
        listed + (option === "Paid up" ? 0 : 1),
      );
    } else {
      await expect(main(page).getByRole("row")).toHaveCount(listed + otherRows);
    }
    await expect(main(page).getByText(never.lastName)).toHaveCount(0);
  }
  await choose("Owe");
  await closed("Owe");
  await expect(count).toHaveCount(0);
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

test("Confirm Record payment with one charge left names it, with no choice to make", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`One charge ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Single${t}`,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  await click(page.getByRole("button", { name: "Record payment" }).first());
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText(/Fall 2026 dues · \$85\.00 left/),
  ).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Purpose" })).toHaveCount(
    0,
  );
  await shot(page, testInfo, "record payment with one charge");
});

test("Confirm a member with dues and a fee chooses which charge a payment is for, sees what's left on each, and the payment is saved against that one charge", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Two charges ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Pays${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  const feeName = `Retreat fee ${t}`;
  await arrangeFee(treasurer, {
    name: feeName,
    amount: "20.00",
    memberIds: [member.id],
  });

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  await click(page.getByRole("button", { name: "Record payment" }).first());
  const dialog = page.getByRole("dialog");
  const what = dialog.getByRole("combobox", { name: "Purpose" });
  await expect(what).toContainText("Choose what it's for");

  // Nothing is chosen to start, so a payment never lands on a charge by default.
  await dialog.getByRole("textbox", { name: "Amount" }).fill("5.00");
  await click(dialog.getByRole("button", { name: "Record payment" }));
  await expect(
    dialog.getByText("Choose what this payment is for."),
  ).toBeVisible();

  await click(what);
  await expect(
    page.getByRole("option", { name: /Fall 2026 dues/ }),
  ).toContainText("$85.00 left");
  await expect(
    page.getByRole("option", { name: new RegExp(feeName) }),
  ).toContainText("$20.00 left");
  await click(page.getByRole("option", { name: new RegExp(feeName) }));
  await expect(
    dialog.getByText(`Jordan owes $20.00 on ${feeName}.`),
  ).toBeVisible();
  await shot(page, testInfo, "record payment choosing a charge");

  // Over what's left on the fee is refused naming the fee, though $85 more is owed on the dues.
  await dialog.getByRole("textbox", { name: "Amount" }).fill("25.00");
  await click(dialog.getByRole("button", { name: "Record payment" }));
  await expect(
    dialog.getByText(`${feeName} has $20.00 left. Enter $20.00 or less.`),
  ).toBeVisible();

  await click(dialog.getByRole("button", { name: "Use $20.00" }));
  await expect(dialog.getByRole("textbox", { name: "Amount" })).toHaveValue(
    /^20(\.00)?$/,
  );
  await click(dialog.getByRole("button", { name: "Record payment" }));
  await expect(dialog).toBeHidden();
  await expect(main(page).getByText("$85.00").first()).toBeVisible();

  // The member sees the payment under the charge it was for, and the dues untouched.
  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(main(page).getByText("−$20.00").first()).toBeVisible();
  await expect(main(page).getByText(feeName).first()).toBeVisible();
  await expect(main(page).getByText("Fall 2026 dues").first()).toBeVisible();
  await expect(main(page).getByText("$85.00").first()).toBeVisible();
  await shot(page, testInfo, "member sees payment toward the fee");
});

test("Confirm Record payment from Who owes what asks for a member first, then what the payment is for", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Header type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Header${t}`,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  await arrangeFee(treasurer, {
    name: `Formal ${t}`,
    amount: "20.00",
    memberIds: [member.id],
  });

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await click(page.getByRole("button", { name: "Record payment" }).first());
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("combobox", { name: "Purpose" }),
  ).toBeDisabled();
  await expect(dialog.getByRole("combobox", { name: "Purpose" })).toContainText(
    "Choose a member first",
  );
  await shot(page, testInfo, "record payment before choosing a member");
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
      "Leave empty to use the amount of the type it builds on. Enter 0.00 for no dues.",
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
  await expect(owesRow(page, new RegExp(`Full${t}`))).toContainText("$95.00");
  await expect(main(page).getByText(`Free${t}`)).toHaveCount(0);
  await click(main(page).getByRole("combobox", { name: "Show" }));
  await click(page.getByRole("option", { name: /^Paid up/ }));
  await expect(owesRow(page, new RegExp(`Free${t}`))).toBeVisible();
  await expect(main(page).getByText(active.lastName)).toHaveCount(0);

  await context.clearCookies();
  await signIn(context, free.email);
  await page.goto("/owe");
  // Exact, so the home page box's "Nothing to pay." can't stand in for it.
  await expect(
    main(page).getByText("Nothing to pay", { exact: true }).first(),
  ).toBeVisible();
  await expect(main(page)).not.toContainText(
    "Dues, fees and store orders show",
  );
  await expect(main(page)).not.toContainText("$0.00");
  await expect(main(page)).not.toContainText("Fall 2026 dues");
  await shot(page, testInfo, "what I owe with dues of zero");
});

test("Confirm the dues confirmation leaves out types with no members, and a save that would list none saves without asking", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const parent = await makeNamedType(`Parent ${t}`, `Parents ${t}`);
  const empty = await makeNamedType(`Child ${t}`, `Children ${t}`, parent.id);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  await makeMember({ lastName: `First${t}`, typeId: parent.id });
  await makeMember({ lastName: `Second${t}`, typeId: parent.id });
  await arrangeDues(treasurer, parent.id, "95.00");

  const dialog = page.getByRole("dialog");
  const field = (name: string) =>
    page.getByRole("textbox", { name, exact: true });
  const openForm = async () => {
    await page.goto("/money");
    await click(page.getByRole("tab", { name: "Dues and fees" }));
    await click(page.getByRole("link", { name: "Edit", exact: true }));
  };
  const save = () => click(page.getByRole("button", { name: "Save dues" }));

  // The type with no members follows the new amount, but nobody in it owes it.
  await signIn(context, treasurer.email);
  await openForm();
  await field(parent.name).fill("90");
  await save();
  await expect(dialog).toContainText(
    `2 ${parent.plural.toLowerCase()} owe $90.00, not $95.00`,
  );
  await expect(dialog).not.toContainText(empty.plural.toLowerCase());
  await click(dialog.getByRole("button", { name: "Change dues" }));
  await expect(dialog).toBeHidden();

  // Only the type with no members changes: nothing to confirm.
  await openForm();
  await field(empty.name).fill("50");
  await save();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(row(page, empty.name)).toContainText("$50.00");
  await shot(page, testInfo, "saved without asking");

  // A save that changes no amounts, only the due date, still asks. Cancelled,
  // so the term's due date, which every test shares, stays as it was.
  await openForm();
  await page.getByLabel("Due date", { exact: true }).fill("2099-03-20");
  await save();
  await expect(dialog).toBeVisible();
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();
});

// ---------------------------------------------------------------------------
// Who owes what: download and copy
// ---------------------------------------------------------------------------
//
// "Download CSV" is a button on Who owes what (in the box of totals on
// tablets and desktops, above the list on phones), only for a Treasurer who
// also has "Download CSVs". "Copy emails" sits in the search row; there is
// no "Copy phones" here. Both act on every member the list shows with the search
// and the Filter panel's "Status" (a select) applied, not on a page of rows.

const NOTE = (t: string) => `Hardship request form ${t}`;
const NO_PERMISSION = "You don't have access.";

/** Adds a fee for these members, due on a day far ahead so it comes after the dues. */
async function addFeeFor(
  by: { id: string },
  memberIds: string[],
  name: string,
  amount: string,
) {
  const r = await addFee(
    getDb(),
    { memberId: by.id },
    { name, amount, dueOn: "2099-04-01", memberIds },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

/** A payment toward this term's dues. */
async function payFor(by: { id: string }, memberId: string, amount: string) {
  const r = await recordPayment(
    getDb(),
    { memberId: by.id },
    {
      memberId,
      charge: { kind: "dues", termId: THIS_TERM },
      amount,
      paidOn: "2026-12-01",
    },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

/** A Treasurer who may also download. */
async function makeDownloadingTreasurer(t: string) {
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  await grantOnly(treasurer.id, "download-csvs");
  return treasurer;
}

/** The Filter panel's "Status": opens it, chooses an account type and closes it. */
async function chooseStatus(page: Page, name: string) {
  await click(page.getByRole("button", { name: /^Filter/ }));
  const panel = page.getByRole("dialog");
  await expect(panel).toBeVisible();
  await click(panel.getByRole("combobox", { name: "Status" }));
  await click(page.getByRole("option", { name, exact: true }));
  const show = panel.getByRole("button", { name: /^Show \d[\d,]* members?$/ });
  if (await show.count()) await click(show);
  else await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
}

const copyEmails = (page: Page) =>
  page.getByRole("button", { name: "Copy emails", exact: true });
const downloadButton = (page: Page) =>
  page.getByRole("button", { name: "Download CSV", exact: true });
const searchBox = (page: Page) =>
  page.getByRole("searchbox", { name: /Search members/ });
/** The box of members, which has a name whether or not it has a heading. */
const whoOwesBox = (page: Page) =>
  main(page).getByRole("region", { name: "Who owes what", exact: true });

test("Confirm the Treasurer downloads Who owes what as a CSV of what the list shows, with each member's dues, fees, late fees, payments and changed dues but not the note on them, and each row still opens the member's account", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Owes type ${t}`);
  const treasurer = await makeDownloadingTreasurer(t);
  const owes = await makeMember({ lastName: `Owes${t}`, typeId: type.id });
  const changed = await makeMember({
    firstName: "Jordan",
    lastName: `Changed${t}`,
    typeId: type.id,
  });
  const settled = await makeMember({
    lastName: `Settled${t}`,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  await addFeeFor(treasurer, [owes.id], `Formal ${t}`, "15.00");
  await query(
    "insert into late_fees (member_id, term_id, cents, due_on, unpaid_by) values ($1, $2, 1000, '2099-04-10', '2099-04-09')",
    [owes.id, THIS_TERM],
  );
  // $30.00 of $110.00: the dues, which come first, are paid in part.
  await payFor(treasurer, owes.id, "30.00");
  await payFor(treasurer, settled.id, "85.00");
  const r = await changeDues(
    getDb(),
    { memberId: treasurer.id },
    { memberId: changed.id, termId: THIS_TERM, amount: "45.00", note: NOTE(t) },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  const row = (m: { lastName: string }) =>
    owesRow(page, new RegExp(m.lastName));
  await expect(row(owes)).toBeVisible();
  await expect(row(changed)).toBeVisible();
  await expect(main(page).getByText(`Settled${t}`)).toHaveCount(0);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  const fileName = `who-owes-${THIS_SLUG}.csv`;
  expect(download.suggestedFilename()).toBe(fileName);
  await expect(page.getByText(`Downloaded ${fileName}.`)).toBeVisible();
  await shot(page, testInfo, "who-owes-downloaded");

  const f = await readCsv(download);
  expect(f.header).toEqual([
    "Member",
    "Account type",
    "Balance due",
    "Next due",
    "Dues",
    "Fees",
    "Late fees",
    "Store",
    "Payments",
    "Changed dues",
  ]);
  // Only what the search left: two members, none paid up.
  expect(f.rows).toHaveLength(2);
  expect(f.row(owes.lastName)).toMatchObject({
    "Account type": type.name,
    "Balance due": "80.00",
    Dues: "55.00",
    Fees: "15.00",
    "Late fees": "10.00",
    Store: "0.00",
    "Changed dues": "",
  });
  expect(f.row(owes.lastName)!.Payments).toContain(
    `${seedTerms.fall2026.name} dues`,
  );
  expect(f.row(owes.lastName)!.Payments).toContain("30.00");
  const row2 = f.row(changed.lastName)!;
  expect(row2["Balance due"]).toBe("45.00");
  expect(row2["Changed dues"]).toBe("Yes");
  // The reason is private, and a file gets forwarded.
  expect(f.csv).not.toContain(NOTE(t));

  const audited = await auditedDownloads(
    "money.download-who-owes",
    treasurer.id,
  );
  expect(audited).toHaveLength(1);
  expect(audited[0]).not.toContain(t);
  expect(audited[0]).not.toContain(NOTE(t));

  // A row opens the member's account.
  await click(row(owes).getByRole("link").first());
  await expect(page).toHaveURL(new RegExp(`/money/members/${owes.id}$`));
});

test("Confirm a member who owes only an unpaid store order is in Who owes what, in its CSV under Store and in Copy emails", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeDownloadingTreasurer(t);
  const manager = await officerWith("manage-the-store");
  const shopper = await makeMember({ lastName: `Shopper${t}` });
  const item = await createStoreItem(
    getDb(),
    { memberId: manager.id },
    { name: `Hoodie ${t}`, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!item.ok) throw new Error(`createStoreItem: ${JSON.stringify(item)}`);
  const placed = await placeOrder(
    getDb(),
    { memberId: shopper.id },
    { itemId: item.data.id, size: "M", quantity: 1 },
  );
  if (!placed.ok) throw new Error(`placeOrder: ${JSON.stringify(placed)}`);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  const row = owesRow(page, new RegExp(shopper.lastName));
  await expect(row).toBeVisible();
  await expect(row).toContainText("$35.00");
  await shot(page, testInfo, "who-owes-store-order");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  const f = await readCsv(download);
  expect(f.header).toContain("Store");
  expect(f.rows).toHaveLength(1);
  expect(f.row(shopper.lastName)).toMatchObject({
    "Balance due": "35.00",
    Dues: "0.00",
    Store: "35.00",
  });

  expect(await copyWith(page, copyEmails(page).first())).toEqual([
    shopper.email,
  ]);
  await expect(page.getByText("Copied 1 email.")).toBeVisible();
});

test("Confirm a Treasurer without Download CSVs sees Who owes what with no Download CSV button, and a member who may download but not manage dues and fees can't open it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Plain type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const owes = await makeMember({ lastName: `Owes${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  const downloader = await officerWith("download-csvs");

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  await expect(owesRow(page, new RegExp(owes.lastName))).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
  await expect(copyEmails(page).first()).toBeVisible();
  await shot(page, testInfo, "who-owes-without-download");

  await context.clearCookies();
  await signIn(context, downloader.email);
  const res = await page.goto("/money");
  await expect(page.getByText(NO_PERMISSION)).toBeVisible();
  expect(await res!.text()).not.toContain(owes.email);
  await expect(downloadButton(page)).toHaveCount(0);
});

test("Confirm Copy emails on Who owes what copies every member the list shows, with the search and the Status filter applied, and the toast says how many", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const first = await makeAccountType(`First type ${t}`);
  const second = await makeAccountType(`Second type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const a1 = await makeMember({
    lastName: `Alpha${t}`,
    typeId: first.id,
    phone: `555-${t}-1`,
  });
  const a2 = await makeMember({ lastName: `Alpha${t}Two`, typeId: first.id });
  const b1 = await makeMember({ lastName: `Bravo${t}`, typeId: second.id });
  const settled = await makeMember({
    lastName: `Settled${t}`,
    typeId: first.id,
  });
  await arrangeDues(treasurer, first.id, "85.00");
  await arrangeDues(treasurer, second.id, "85.00");
  await payFor(treasurer, settled.id, "85.00");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  await expect(owesRow(page, new RegExp(b1.lastName))).toBeVisible();
  await expect(main(page).getByText(settled.lastName)).toHaveCount(0);

  // Who owes what is emails only.
  await expect(page.getByRole("button", { name: /^Copy phone/ })).toHaveCount(
    0,
  );
  const all = await copyWith(page, copyEmails(page).first());
  expect([...all].sort()).toEqual([a1.email, a2.email, b1.email].sort());
  await expect(page.getByText("Copied 3 emails.")).toBeVisible();
  await shot(page, testInfo, "who-owes-copied");

  await chooseStatus(page, first.name);
  await expect(owesRow(page, new RegExp(b1.lastName))).toHaveCount(0);
  const only = await copyWith(page, copyEmails(page).first());
  expect([...only].sort()).toEqual([a1.email, a2.email].sort());
  await expect(page.getByText("Copied 2 emails.")).toBeVisible();

  // The filter alone narrows the list, so the box says how many it found.
  // Only this test's members are of that type.
  await searchBox(page).fill("");
  await expect(
    whoOwesBox(page).getByRole("heading", { name: "2 members", exact: true }),
  ).toBeVisible();
});

test("Confirm Copy emails on Who owes what copies every member who owes past a page of the list", async ({
  context,
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Many type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const prefix = `Many${t}`;
  await makeMany(prefix, 60, type.id);
  await arrangeDues(treasurer, type.id, "85.00");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(prefix);
  await expect(owesRow(page, prefix)).toHaveCount(60);

  const copied = await copyWith(page, copyEmails(page).first());

  expect(new Set(copied).size).toBe(60);
  for (const email of copied) {
    expect(email).toMatch(new RegExp(`^${prefix.toLowerCase()}-\\d+@`));
  }
  await expect(page.getByText("Copied 60 emails.")).toBeVisible();
});

test("Confirm a member's account says they've paid more than they owe after a status change, and stops once the change is undone or the payment is changed", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const full = await makeAccountType(`Full type ${t}`);
  const half = await makeAccountType(`Half type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const officer = await officerWith("change-a-members-status");
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Over${t}`,
    typeId: full.id,
  });
  await arrangeDues(treasurer, full.id, "95.00");
  await arrangeDues(treasurer, half.id, "60.00");
  const paid = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: member.id,
      charge: { kind: "dues", termId: THIS_TERM },
      amount: "95.00",
      paidOn: "2026-09-01",
    },
  );
  if (!paid.ok) throw new Error(`Payment failed: ${JSON.stringify(paid)}`);
  const setType = async (accountTypeId: string) => {
    const r = await setMemberStatus(
      getDb(),
      { memberId: officer.id },
      { memberId: member.id, accountTypeId },
    );
    if (!r.ok) throw new Error(`Status change failed: ${JSON.stringify(r)}`);
  };
  const flash = main(page).getByText(
    `Jordan Over${t} has paid $35.00 more toward Fall 2026 dues than they owe. Give it back outside the app, then change their payments to match.`,
  );
  const openAccount = async () => {
    await page.goto(`/money/members/${member.id}`);
    await expect(
      page.getByRole("heading", { name: `Jordan Over${t}`, level: 1 }),
    ).toBeVisible();
  };

  await setType(half.id);
  await signIn(context, treasurer.email);
  await openAccount();
  await expect(flash).toBeVisible();
  await shot(page, testInfo, "account says they paid more than they owe");

  await setType(full.id);
  await openAccount();
  await expect(flash).toBeHidden();

  await setType(half.id);
  await openAccount();
  await expect(flash).toBeVisible();
  await click(
    page.getByRole("button", { name: "More for this payment" }).first(),
  );
  await click(page.getByRole("menuitem", { name: "Edit payment" }));
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Amount" }).fill("60.00");
  await click(dialog.getByRole("button", { name: "Save payment" }));
  await expect(dialog).toBeHidden();
  await expect(flash).toBeHidden();
});

const DUES_TASK = "Pay Fall 2026 dues";

/** Jordan, who owes $85.00 for this term, and the Treasurer who set it. */
async function jordanOwes(t: string) {
  const type = await makeAccountType(`Task dues ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Lee${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  return { treasurer, member, name: `Jordan Lee${t}` };
}

/** Records a payment in the dialog already open on a member's account. */
async function recordInDialog(page: Page, amount: string, chargeName?: string) {
  await click(page.getByRole("button", { name: "Record payment" }).first());
  const dialog = page.getByRole("dialog");
  if (chargeName) {
    await click(dialog.getByRole("combobox", { name: "Purpose" }));
    await click(
      page.getByRole("option", { name: new RegExp(chargeName) }).first(),
    );
  }
  await dialog.getByRole("textbox", { name: "Amount" }).fill(amount);
  await click(dialog.getByRole("button", { name: "Record payment" }));
  await expect(dialog).toBeHidden();
}

test("Confirm the toast says the dues task is done when a payment pays the dues in full, and not for a part payment or a fee, and Undo says the task is open again only after the payment that finished the dues", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member, name } = await jordanOwes(t);
  await arrangeFee(treasurer, {
    name: `Retreat fee ${t}`,
    amount: "20.00",
    memberIds: [member.id],
  });

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  await recordInDialog(page, "20.00", `Retreat fee ${t}`);
  await expect(
    page.getByText(`Recorded $20.00 toward Retreat fee ${t} from ${name}.`, {
      exact: true,
    }),
  ).toBeVisible();

  // With the fee paid, the dues are the one charge left.
  await page.reload();
  await recordInDialog(page, "30.00");
  await expect(
    page.getByText(`Recorded $30.00 toward Fall 2026 dues from ${name}.`, {
      exact: true,
    }),
  ).toBeVisible();

  await page.reload();
  await recordInDialog(page, "55.00");
  await expect(
    page.getByText(
      `Recorded $55.00 toward Fall 2026 dues from ${name}. Their dues task is done.`,
      { exact: true },
    ),
  ).toBeVisible();
  await shot(page, testInfo, "toast says the dues task is done");
  await click(page.getByRole("button", { name: "Undo" }));
  await expect(
    page.getByText("Removed. Their dues task is open again.", { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "undo says the dues task is open again");

  // A part payment never finished the dues, so undoing it moves nothing.
  await page.reload();
  await recordInDialog(page, "10.00");
  await click(page.getByRole("button", { name: "Undo" }));
  await expect(page.getByText("Removed.", { exact: true })).toBeVisible();
});

test("Confirm Remove payment says the dues task opens again for the payment that finished the dues, not for a part payment, and that nothing more will be owed when they've paid more than they owe", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const finished = await jordanOwes(t);
  await payFor(finished.treasurer, finished.member.id, "85.00");
  const part = await jordanOwes(tag());
  await payFor(part.treasurer, part.member.id, "30.00");
  // Paid $85.00, then moved to a type that pays $40.00: $45.00 more than they
  // owe, which is more than the whole $30.00 payment.
  const over = await jordanOwes(tag());
  await payFor(over.treasurer, over.member.id, "55.00");
  await payFor(over.treasurer, over.member.id, "30.00");
  const cheaper = await makeAccountType(`Task cheaper ${tag()}`);
  await arrangeDues(over.treasurer, cheaper.id, "40.00");
  const officer = await officerWith("change-a-members-status");
  const moved = await setMemberStatus(
    getDb(),
    { memberId: officer.id },
    { memberId: over.member.id, accountTypeId: cheaper.id },
  );
  expect(moved.ok, JSON.stringify(moved)).toBe(true);

  const openRemove = async (memberId: string, amount?: string) => {
    await page.goto(`/money/members/${memberId}`);
    const scope = amount
      ? page.getByRole("listitem", {
          name: new RegExp(
            `^Payment toward Fall 2026 dues, .*\\$${amount.replace(".", "\\.")}$`,
          ),
        })
      : page;
    await click(
      scope.getByRole("button", { name: "More for this payment" }).first(),
    );
    await click(page.getByRole("menuitem", { name: "Remove payment…" }));
    return page.getByRole("dialog");
  };

  await signIn(context, finished.treasurer.email);
  const dialog = await openRemove(finished.member.id);
  await expect(
    dialog.getByText(
      `${finished.name} will owe $85.00 more on Fall 2026 dues, and their dues task opens again. The audit log keeps a record.`,
      { exact: true },
    ),
  ).toBeVisible();
  await shot(page, testInfo, "remove payment says the dues task opens again");
  await click(dialog.getByRole("button", { name: "Remove payment" }));
  await expect(page.getByText("Removed.", { exact: true })).toBeVisible();

  const partDialog = await openRemove(part.member.id);
  await expect(
    partDialog.getByText(
      `${part.name} will owe $30.00 more on Fall 2026 dues. The audit log keeps a record.`,
      { exact: true },
    ),
  ).toBeVisible();

  const overDialog = await openRemove(over.member.id, "30.00");
  await expect(
    overDialog.getByText(
      `${over.name} won't owe any more on Fall 2026 dues, because they've paid more than they owe. The audit log keeps a record.`,
      { exact: true },
    ),
  ).toBeVisible();
  await expect(overDialog).not.toContainText("$0.00 more");
  await shot(page, testInfo, "remove payment on dues paid past what's owed");
});

test("Confirm Edit payment says when the new amount ticks off or opens the member's dues task, and says nothing when it doesn't move the task or the payment is toward a fee, and reopening it after a save starts from the saved amount", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await jordanOwes(t);
  const feeName = `Banquet fee ${t}`;
  const feeId = await arrangeFee(treasurer, {
    name: feeName,
    amount: "20.00",
    memberIds: [member.id],
  });
  await payFor(treasurer, member.id, "30.00");
  const feePaid = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: member.id,
      charge: { kind: "fee", feeId },
      amount: "10.00",
      paidOn: "2026-12-01",
    },
  );
  expect(feePaid.ok, JSON.stringify(feePaid)).toBe(true);

  // Opens a payment's dialog on the account page as it is now, unloaded.
  const reopenEdit = async (toward: string) => {
    const payment = page.getByRole("listitem", {
      name: new RegExp(`^Payment toward ${toward}, `),
    });
    await click(payment.getByRole("button", { name: "More for this payment" }));
    await click(page.getByRole("menuitem", { name: "Edit payment" }));
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    return dialog;
  };
  const openEdit = async (toward: string) => {
    await page.goto(`/money/members/${member.id}`);
    return reopenEdit(toward);
  };
  const save = async (dialog: ReturnType<Page["getByRole"]>) => {
    await click(dialog.getByRole("button", { name: "Save payment" }));
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  };
  const ticksOff = "This also ticks off Jordan's dues task.";
  const opens = "This also opens Jordan's dues task again.";

  await signIn(context, treasurer.email);
  let dialog = await openEdit("Fall 2026 dues");
  let amount = dialog.getByRole("textbox", { name: "Amount" });
  await expect(dialog.getByText(/dues task/)).toHaveCount(0);
  await amount.fill("50.00");
  await expect(dialog.getByText(/dues task/)).toHaveCount(0);
  await amount.fill("85.00");
  await expect(dialog.getByText(ticksOff, { exact: true })).toBeVisible();
  await shot(page, testInfo, "edit payment says it ticks off the dues task");
  await save(dialog);

  // Paid in full now, so the task is done. Reopened on the same page, the
  // dialog starts from what was just saved, or saving would undo it.
  await expect(
    page.getByRole("listitem", {
      name: /^Payment toward Fall 2026 dues, .*\$85\.00$/,
    }),
  ).toBeVisible();
  dialog = await reopenEdit("Fall 2026 dues");
  amount = dialog.getByRole("textbox", { name: "Amount" });
  await expect(amount).toHaveValue("85.00");
  await expect(dialog.getByText(/dues task/)).toHaveCount(0);
  await amount.fill("30.00");
  await expect(dialog.getByText(opens, { exact: true })).toBeVisible();
  await shot(page, testInfo, "edit payment says it opens the dues task");

  // Paying off a fee leaves the dues task alone.
  dialog = await openEdit(feeName);
  await dialog.getByRole("textbox", { name: "Amount" }).fill("20.00");
  await expect(dialog.getByText(/dues task/)).toHaveCount(0);
  await save(dialog);
});

test("Confirm the dues task is on Manage requirements for an officer who didn't set the dues, and its row opens Completion", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { name } = await jordanOwes(t);
  const officer = await officerWith("create-tasks");
  const id = await duesTaskId();

  await signIn(context, officer.email);
  await page.goto("/requirements?tab=tasks");
  const task = main(page).getByRole("listitem").filter({ hasText: DUES_TASK });
  await expect(task).toContainText(/\d+ of \d+ done/);
  await expect(task.locator("svg.lucide-zap")).toBeVisible();
  await expect(task.getByRole("checkbox")).toHaveCount(0);
  await shot(page, testInfo, "dues task on manage requirements");
  await click(task.getByRole("link"));
  await expect(page).toHaveURL(new RegExp(`/tasks/${id}/members$`));
  await expect(
    main(page).getByRole("heading", { name: DUES_TASK, level: 1 }),
  ).toBeVisible();
  await main(page).getByRole("searchbox", { name: "Search members" }).fill(t);
  await expect(
    main(page).getByRole("row", { name: new RegExp(name) }),
  ).toBeVisible();
});

const KEPT = "The app keeps this task in step with Fall 2026 dues.";
const editTaskControl = (page: Page) =>
  page
    .getByRole("link", { name: "Edit task" })
    .or(page.getByRole("button", { name: "Edit task" }));
const duesAndFeesLink = (page: Page) =>
  main(page).getByRole("link", { name: "Dues and fees" });

test("Confirm an officer's dues task page has Completion and, instead of Edit task, says the app keeps it in step with the term's dues, with a Dues and fees link only for someone with Manage dues and fees", async ({
  context,
  page,
}, testInfo) => {
  await jordanOwes(tag());
  const id = await duesTaskId();
  const officer = await officerWith("create-tasks");
  const moneyOfficer = await officerWith(
    "create-tasks",
    "manage-dues-and-fees",
  );

  await signIn(context, officer.email);
  await page.goto(`/tasks/${id}`);
  await expect(main(page).getByText(KEPT, { exact: true })).toBeVisible();
  await expect(
    main(page).getByRole("link", { name: "Completion", exact: true }),
  ).toBeVisible();
  await expect(editTaskControl(page)).toHaveCount(0);
  await expect(duesAndFeesLink(page)).toHaveCount(0);

  await context.clearCookies();
  await signIn(context, moneyOfficer.email);
  await page.goto(`/tasks/${id}`);
  await expect(main(page).getByText(KEPT, { exact: true })).toBeVisible();
  await expect(editTaskControl(page)).toHaveCount(0);
  await shot(page, testInfo, "officer's dues task page");
  await click(duesAndFeesLink(page));
  await expect(page).toHaveURL(/\/money/);
  await expect(
    page.getByRole("tab", { name: /^Dues and fees/ }),
  ).toHaveAttribute("aria-selected", "true");
});

test("Confirm the dues task's edit address takes someone with Create tasks to the task page, and shows anyone else the No permission state", async ({
  context,
  page,
}) => {
  const { member } = await jordanOwes(tag());
  const id = await duesTaskId();
  const officer = await officerWith("create-tasks");

  await signIn(context, officer.email);
  await page.goto(`/tasks/${id}/edit`);
  await expect(page).toHaveURL(new RegExp(`/tasks/${id}$`));
  await expect(main(page).getByText(KEPT, { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("no longer available");

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto(`/tasks/${id}/edit`);
  await expect(main(page).getByText(NO_PERMISSION)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/tasks/${id}/edit$`));
  await expect(page.locator("body")).not.toContainText("no longer available");
});

test("Confirm a member's dues task says it is completed automatically once the dues are paid in full, with a link to What I owe", async ({
  context,
  page,
}, testInfo) => {
  const { member } = await jordanOwes(tag());
  const id = await duesTaskId();

  await signIn(context, member.email);
  await page.goto(`/tasks/${id}`);
  await expect(
    main(page).getByText(
      "Completed automatically when your dues are paid in full.",
    ),
  ).toBeVisible();
  await expect(
    main(page).getByRole("link", { name: "What I owe" }),
  ).toBeVisible();
  await expect(main(page).getByText(KEPT)).toHaveCount(0);
  await shot(page, testInfo, "member's dues task");
});

/** A store order for this member that isn't paid. */
async function orderUnpaid(memberId: string, name: string) {
  const manager = await officerWith("manage-the-store");
  const item = await createStoreItem(
    getDb(),
    { memberId: manager.id },
    { name, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!item.ok) throw new Error(`createStoreItem: ${JSON.stringify(item)}`);
  const placed = await placeOrder(
    getDb(),
    { memberId },
    { itemId: item.data.id, size: "M", quantity: 1 },
  );
  if (!placed.ok) throw new Error(`placeOrder: ${JSON.stringify(placed)}`);
}

/** A fee that belongs to last term, still to pay unless paid afterwards. */
async function arrangeEarlierFee(
  by: { id: string },
  memberId: string,
  name: string,
  amount: string,
) {
  const id = await arrangeFee(by, {
    name,
    amount,
    dueOn: "2099-04-01",
    memberIds: [memberId],
  });
  await query("update fees set term_id = $2 where id = $1", [id, LAST_TERM]);
  return id;
}

/** A late fee on this term's dues, dated far ahead. */
async function arrangeLateFee(memberId: string) {
  await query(
    "insert into late_fees (member_id, term_id, cents, due_on, unpaid_by) values ($1, $2, 1000, '2099-04-10', '2099-04-09')",
    [memberId, THIS_TERM],
  );
}

/** The box on this page that has this heading. */
const boxHeaded = (page: Page, name: string) =>
  main(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name, exact: true }) })
    .last();

test("Confirm To pay has its total in its header and no Total row, on What I owe and on a member's account, while Home's What I owe box keeps its Total row", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Sum type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    lastName: `Sum${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  await addFeeFor(treasurer, [member.id], `Formal ${t}`, "15.00");

  const expectNoTotalRow = async () => {
    const toPay = boxHeaded(page, "To pay");
    await expect(toPay.getByRole("listitem")).toHaveCount(2);
    // Once, in the header.
    await expect(toPay.getByText("$100.00", { exact: true })).toHaveCount(1);
    await expect(toPay.getByText("Total", { exact: true })).toHaveCount(0);
  };

  await signIn(context, member.email);
  await page.goto("/owe");
  await expectNoTotalRow();
  await shot(page, testInfo, "to pay without a total row");

  await page.goto("/");
  const home = boxHeaded(page, "What I owe");
  await expect(home.getByText("Total", { exact: true })).toBeVisible();
  await expect(home.getByText("$100.00", { exact: true })).toBeVisible();

  await context.clearCookies();
  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  await expectNoTotalRow();
});

test("Confirm a late fee reads Overdue whatever date it has, on What I owe, Home, the member's account and Who owes what", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Late${t}`, signIn: true });
  const later = await makeMember({ lastName: `Ahead${t}` });
  await arrangeLateFee(member.id);
  await addFeeFor(treasurer, [later.id], `Formal ${t}`, "15.00");
  const lateRow = (box: ReturnType<typeof boxHeaded>) =>
    box.getByRole("listitem").filter({ hasText: "Late fee" });

  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(lateRow(boxHeaded(page, "To pay"))).toContainText("Overdue");
  await expect(lateRow(boxHeaded(page, "To pay"))).toContainText(
    `${seedTerms.fall2026.name} dues not paid by ${dayDate("2099-04-09")}`,
  );
  await expect(
    main(page).getByRole("region", { name: "Due dates" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "late fee overdue on what I owe");

  await page.goto("/");
  await expect(lateRow(boxHeaded(page, "What I owe"))).toContainText("Overdue");

  await context.clearCookies();
  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  await expect(lateRow(boxHeaded(page, "To pay"))).toContainText("Overdue");
  // The label under the name, and the one on the row.
  await expect(main(page).getByText("Overdue", { exact: true })).toHaveCount(2);

  await page.goto("/money");
  await searchBox(page).fill(t);
  const row = (m: { lastName: string }) =>
    owesRow(page, new RegExp(m.lastName));
  await expect(row(member)).toContainText("Overdue");
  await expect(row(later)).not.toContainText("Overdue");
  await click(page.getByRole("button", { name: /^Filter/ }));
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: "Overdue only" })
    .check();
  await page.keyboard.press("Escape");
  await expect(row(later)).toHaveCount(0);
  await expect(row(member)).toBeVisible();
});

test("Confirm Who owes what for an earlier term lists only what is still owed from it, while this term counts everything and Record payment offers every charge", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeDownloadingTreasurer(t);
  const one = await makeMember({ lastName: `One${t}Old` });
  const two = await makeMember({ lastName: `Two${t}Old` });
  const paidUp = await makeMember({ lastName: `Settled${t}` });
  const newer = await makeMember({ lastName: `New${t}` });
  await arrangeEarlierFee(treasurer, one.id, `Old formal ${t}`, "95.00");
  await arrangeEarlierFee(treasurer, two.id, `Old retreat ${t}`, "80.00");
  const settledFee = await arrangeEarlierFee(
    treasurer,
    paidUp.id,
    `Old shirt ${t}`,
    "20.00",
  );
  const paid = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: paidUp.id,
      charge: { kind: "fee", feeId: settledFee },
      amount: "20.00",
      paidOn: "2026-12-01",
    },
  );
  expect(paid.ok, JSON.stringify(paid)).toBe(true);
  await addFeeFor(treasurer, [one.id, newer.id], `Now formal ${t}`, "15.00");
  await orderUnpaid(one.id, `Hoodie ${t}`);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(context, treasurer.email);
  // This term counts everything owed, whatever term it's from.
  await page.goto("/money");
  await searchBox(page).fill(`One${t}`);
  const heading = (name: string) =>
    whoOwesBox(page).getByRole("heading", { name, exact: true });
  await expect(heading("1 member")).toBeVisible();
  await expect(owesRow(page, new RegExp(one.lastName))).toContainText(
    "$145.00",
  );

  await page.goto(`/money?term=${LAST_SLUG}`);
  const from = seedTerms.spring2026.name;
  const row = (m: { lastName: string }) =>
    owesRow(page, new RegExp(m.lastName));
  await searchBox(page).fill(t);
  await expect(heading("2 members")).toBeVisible();
  await expect(row(one)).toContainText("$95.00");
  await expect(row(one)).not.toContainText("$145.00");
  await expect(row(newer)).toHaveCount(0);
  await expect(
    main(page).getByRole("columnheader", { name: "Store" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "who owes what for an earlier term");

  expect((await copyWith(page, copyEmails(page).first())).sort()).toEqual(
    [one.email, two.email].sort(),
  );
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  const f = await readCsv(download);
  expect(f.header).not.toContain("Store");
  expect(f.rows).toHaveLength(2);
  expect(f.row(one.lastName)).toMatchObject({
    "Balance due": "95.00",
    Fees: "95.00",
  });

  await searchBox(page).fill(`One${t}`);
  await expect(heading("1 member")).toBeVisible();

  const show = main(page).getByRole("combobox", { name: "Show" });
  const choose = async (option: "Owe" | "Paid up" | "Everyone") => {
    await click(show);
    await click(
      page.getByRole("option", { name: new RegExp(`^${option} \\(`) }),
    );
  };
  await searchBox(page).fill(t);
  await choose("Paid up");
  await expect(heading("1 member")).toBeVisible();
  await choose("Everyone");
  await expect(heading("3 members")).toBeVisible();

  // The counts in Show and on the tab are of this term's debts too. Other
  // tests add members, so the number is read off the page.
  await choose("Owe");
  await searchBox(page).fill("");
  await click(show);
  const owing = page.getByRole("option", { name: /^Owe \(/ });
  const count = /\(([\d,]+)\)/.exec((await owing.textContent())!)![1]!;
  await page.keyboard.press("Escape");
  await expect(show).toHaveText(/^\s*Owe\s*$/);
  await expect(page.getByRole("tab", { name: /^Who owes what/ })).toHaveText(
    new RegExp(`^Who owes what\\s*${count}$`),
  );

  // Paying is not limited to the term on screen.
  await click(page.getByRole("button", { name: "Record payment" }).first());
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("combobox", { name: "Member", exact: true })
    .fill(one.lastName);
  await click(page.getByRole("option", { name: new RegExp(one.lastName) }));
  await click(dialog.getByRole("combobox", { name: "Purpose" }));
  for (const name of [`Old formal ${t}`, `Now formal ${t}`]) {
    await expect(
      page.getByRole("option", { name: new RegExp(name) }),
    ).toBeVisible();
  }
});

/** The amount after this label in a box's text, in cents. */
async function figure(box: ReturnType<typeof boxHeaded>, label: string) {
  const text = (await box.textContent())!;
  const found = new RegExp(`${label}\\s*\\$([\\d,]+\\.\\d\\d)`).exec(text);
  expect(found, `${label} in "${text}"`).not.toBeNull();
  return Math.round(Number(found![1]!.replaceAll(",", "")) * 100);
}

/** What the Total row of Who owes what says, in cents. */
async function tableTotal(page: Page) {
  const total = owesRow(page, /^Total/).last();
  const text = (await total.textContent())!;
  return Math.round(
    Number(/\$([\d,]+\.\d\d)/.exec(text)![1]!.replaceAll(",", "")) * 100,
  );
}

test("Confirm Who owes what has totals, due dates and overdue boxes beside the list on desktop, above it on tablets and below it on phones, with Download CSV in the term's box", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Box type ${t}`);
  const treasurer = await makeDownloadingTreasurer(t);
  const member = await makeMember({ lastName: `Box${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  await payFor(treasurer, member.id, "30.00");
  const feeName = `Boxed formal ${t}`;
  await addFeeFor(treasurer, [member.id], feeName, "15.00");
  await arrangeFee(treasurer, {
    name: `Past fee ${t}`,
    amount: "12.00",
    dueOn: "2020-01-15",
    memberIds: [member.id],
  });
  await arrangeEarlierFee(treasurer, member.id, `Old fee ${t}`, "20.00");
  await orderUnpaid(member.id, `Hoodie ${t}`);

  await signIn(context, treasurer.email);
  await page.goto("/money");

  const totals = main(page).getByRole("complementary", {
    name: "Totals",
    exact: true,
  });
  const region = (name: string) =>
    totals.getByRole("region", { name, exact: true });
  const term = region(seedTerms.fall2026.name);
  const dates = region("Due dates");
  const overdue = region("Overdue");

  // Other tests add charges, so the figures are checked against each other.
  await expect(term).toContainText("Owed in all");
  const stillOwed = await figure(term, "Still owed");
  expect(await figure(term, "Billed")).toBe(
    (await figure(term, "Paid")) + stillOwed,
  );
  const earlier = await figure(term, "Earlier terms");
  const store = await figure(term, "Store orders");
  const later = (await term.textContent())!.includes("Later terms")
    ? await figure(term, "Later terms")
    : 0;
  const inAll = await figure(term, "Owed in all");
  expect(earlier).toBeGreaterThanOrEqual(2000);
  expect(store).toBeGreaterThanOrEqual(3500);
  expect(inAll).toBe(stillOwed + earlier + later + store);
  expect(inAll).toBe(await tableTotal(page));

  await expect(dates.getByText("Dues", { exact: true })).toBeVisible();
  await expect(dates).toContainText(
    new RegExp(`${feeName}\\s*${dayDate("2099-04-01")}`),
  );
  await expect(overdue).toContainText(/Members\s*[1-9]/);
  const pastDue = await figure(overdue, "Owed");
  expect(pastDue).toBeGreaterThanOrEqual(1200);
  // Only what is past due: the fee due later isn't in it.
  expect(pastDue).toBeLessThanOrEqual(inAll - 1500);

  await expect(
    term.getByRole("button", { name: "Download CSV", exact: true }),
  ).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(1);

  const place = async (part: typeof term) => (await part.boundingBox())!;
  const expectPlace = async () => {
    const width = page.viewportSize()!.width;
    await expect
      .poll(async () => {
        const aside = await place(totals);
        const first = await place(term);
        const second = await place(dates);
        if (width >= 1024) {
          const table = await place(
            main(page)
              .locator("section")
              .filter({ has: page.getByRole("table") })
              .last(),
          );
          return (
            aside.x >= table.x + table.width &&
            first.y + first.height <= second.y
          );
        }
        if (width >= 768) {
          const search = await place(searchBox(page));
          return (
            aside.y + aside.height <= search.y &&
            first.x + first.width <= second.x &&
            Math.abs(first.y - second.y) < 2
          );
        }
        // On phones the list comes first and the totals follow it.
        const listed = await place(
          owesRow(page, new RegExp(`Box${t}`)).first(),
        );
        return (
          listed.y + listed.height <= aside.y &&
          first.y + first.height <= second.y
        );
      })
      .toBe(true);
  };
  await expectPlace();
  await shot(page, testInfo, "who owes what totals");
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectPlace();

  // An earlier term's box has its own three figures and nothing more.
  await page.goto(`/money?term=${LAST_SLUG}`);
  const last = region(seedTerms.spring2026.name);
  await expect(last).toContainText("Still owed");
  const lastOwed = await figure(last, "Still owed");
  expect(await figure(last, "Billed")).toBe(
    (await figure(last, "Paid")) + lastOwed,
  );
  expect(lastOwed).toBe(await tableTotal(page));
  for (const label of [
    "Earlier terms",
    "Later terms",
    "Store orders",
    "Owed in all",
  ]) {
    await expect(totals).not.toContainText(label);
  }
});

/** The Totals column of the Money tab on screen. */
const totalsColumn = (page: Page) =>
  main(page).getByRole("complementary", { name: "Totals", exact: true });
const hideTotals = (page: Page) =>
  page.getByRole("button", { name: "Hide totals", exact: true });
const showTotals = (page: Page) =>
  page.getByRole("button", { name: "Show totals", exact: true });

/** Clicks Hide or Show totals and waits for the choice to reach the server. */
async function chooseTotals(page: Page, button: ReturnType<typeof hideTotals>) {
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.ok()),
    click(button),
  ]);
}

test("Confirm Hide totals hides the boxes on tablets and desktop, is remembered after a reload and keeps Download CSV in reach, and isn't offered on phones", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeDownloadingTreasurer(t);
  const member = await makeMember({ lastName: `Hide${t}` });
  const other = await makeMember({ lastName: `Other${t}` });
  await addFeeFor(treasurer, [member.id, other.id], `Formal ${t}`, "15.00");
  const totals = totalsColumn(page);
  const hide = hideTotals(page);
  const show = showTotals(page);
  const table = main(page).getByRole("table");
  /** The one Download CSV button is at the bottom of the term's box. */
  const expectDownloadInTotals = async () => {
    await expect(
      totals
        .getByRole("region", { name: seedTerms.fall2026.name, exact: true })
        .getByRole("button", { name: "Download CSV", exact: true }),
    ).toBeVisible();
    await expect(downloadButton(page)).toHaveCount(1);
  };
  /** The one Download CSV button is in the search row, above the table. */
  const expectDownloadInSearchRow = async () => {
    const download = downloadButton(page);
    await expect(download).toHaveCount(1);
    await expect(whoOwesBox(page)).toBeVisible();
    await expect(
      whoOwesBox(page).getByRole("button", { name: "Download CSV" }),
    ).toHaveCount(0);
    const button = (await download.boundingBox())!;
    const list = (await whoOwesBox(page).boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(list.y + 1);
    // With room for one line, it follows Copy emails at the row's end.
    if (page.viewportSize()!.width >= 1024) {
      const copy = (await copyEmails(page).boundingBox())!;
      const middle = (part: typeof button) => part.y + part.height / 2;
      expect(Math.abs(middle(button) - middle(copy))).toBeLessThanOrEqual(1);
      expect(button.x).toBeGreaterThanOrEqual(copy.x + copy.width);
      expect(
        Math.abs(button.x + button.width - (list.x + list.width)),
      ).toBeLessThanOrEqual(1);
    }
  };

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await expect(totals).toBeVisible();
  await expectDownloadInTotals();
  const phone = isPhone(page);
  const own = page.viewportSize()!;
  if (phone) {
    await expect(hide).toHaveCount(0);
    await page.setViewportSize({ width: 768, height: 1024 });
  }

  await chooseTotals(page, hide);
  await expect(totals).toBeHidden();
  await expect(show).toBeVisible();
  await expectDownloadInSearchRow();
  await searchBox(page).fill(member.lastName);
  await expect(table.getByRole("link")).toHaveCount(1);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  const f = await readCsv(download);
  expect(f.rows).toHaveLength(1);
  expect(f.row(member.lastName)).toMatchObject({ "Balance due": "15.00" });
  await shot(page, testInfo, "totals hidden");

  // Kept for the member, not only in this browser.
  await context.clearCookies();
  await page.evaluate(() => localStorage.clear());
  await signIn(context, treasurer.email);
  await page.reload();
  await expect(show).toBeVisible();
  await expect(totals).toBeHidden();

  // A phone has no button to bring them back, so it shows the boxes anyway.
  const wider = page.viewportSize()!;
  await page.setViewportSize(phone ? own : { width: 390, height: 844 });
  await page.reload();
  await expect(totals).toBeVisible();
  await expect(hide).toHaveCount(0);
  await expect(show).toHaveCount(0);
  await expectDownloadInTotals();

  await page.setViewportSize(wider);
  await chooseTotals(page, show);
  await expect(totals).toBeVisible();
  await expect(hide).toBeVisible();
  await expectDownloadInTotals();
});

test("Confirm Dues and fees has its own totals of what was billed and who has paid in full, with the due dates, beside the boxes on desktop and above them on tablets and phones", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Billed type ${t}`);
  const treasurer = await makeDownloadingTreasurer(t);
  const settled = await makeMember({
    lastName: `Settled${t}`,
    typeId: type.id,
  });
  const owes = await makeMember({ lastName: `Owes${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  await payFor(treasurer, settled.id, "85.00");
  const feeName = `Billed formal ${t}`;
  await addFeeFor(treasurer, [owes.id], feeName, "15.00");
  await arrangeLateFee(owes.id);

  await signIn(context, treasurer.email);
  const totals = totalsColumn(page);
  const region = (name: string) =>
    totals.getByRole("region", { name, exact: true });
  const term = region(seedTerms.fall2026.name);
  const dates = region("Due dates");
  const billedOnWhoOwes = async () => {
    await page.goto("/money");
    await expect(term).toContainText("Billed");
    return figure(term, "Billed");
  };
  // Other tests charge and uncharge members between one page load and the
  // next, so the tab's figures must fall between two readings of Who owes what.
  await expect(async () => {
    const before = await billedOnWhoOwes();
    await page.goto("/money?tab=dues-and-fees");
    await expect(term).toContainText("Fees billed");
    const here =
      (await figure(term, "Dues billed")) + (await figure(term, "Fees billed"));
    const after = await billedOnWhoOwes();
    expect(here).toBeGreaterThanOrEqual(before);
    expect(here).toBeLessThanOrEqual(after);
  }).toPass({ timeout: 45_000 });

  await page.goto("/money?tab=dues-and-fees");
  await expect(term).toContainText(/Paid in full\s*[\d,]+ of [\d,]+/);
  const [, paid, of] = /Paid in full\s*([\d,]+) of ([\d,]+)/
    .exec((await term.textContent())!)!
    .map((n) => Number(n.replaceAll(",", "")));
  // At least this test's one member who has paid, and its one who hasn't.
  expect(paid).toBeGreaterThanOrEqual(1);
  expect(of! - paid!).toBeGreaterThanOrEqual(1);
  expect(await figure(term, "Fees billed")).toBeGreaterThanOrEqual(2500);

  await expect(dates.getByText("Dues", { exact: true })).toBeVisible();
  await expect(dates).toContainText(
    new RegExp(`${feeName}\\s*${dayDate("2099-04-01")}`),
  );
  await expect(
    totals.getByRole("button", { name: "Download CSV" }),
  ).toHaveCount(0);
  await expect(region("Overdue")).toHaveCount(0);

  const duesBox = boxHeaded(page, `${seedTerms.fall2026.name} dues`);
  const place = async (part: typeof term) => (await part.boundingBox())!;
  const expectPlace = async () => {
    const width = page.viewportSize()!.width;
    await expect
      .poll(async () => {
        const aside = await place(totals);
        const first = await place(term);
        const second = await place(dates);
        const boxes = await place(duesBox);
        if (width >= 1024) {
          return (
            aside.x >= boxes.x + boxes.width &&
            first.y + first.height <= second.y
          );
        }
        const above = aside.y + aside.height <= boxes.y;
        return width >= 768
          ? above &&
              first.x + first.width <= second.x &&
              Math.abs(first.y - second.y) < 2
          : above && first.y + first.height <= second.y;
      })
      .toBe(true);
  };
  await expectPlace();
  await shot(page, testInfo, "dues and fees totals");
  await page.setViewportSize({ width: 768, height: 1024 });
  await expectPlace();
});

test("Confirm Hide totals on Dues and fees and on Who owes what are separate choices", async ({
  context,
  page,
}) => {
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Apart${t}` });
  await addFeeFor(treasurer, [member.id], `Formal ${t}`, "15.00");
  const totals = totalsColumn(page);
  const open = async (tab: "who-owes" | "dues-and-fees", shown: boolean) => {
    await page.goto(tab === "who-owes" ? "/money" : `/money?tab=${tab}`);
    await expect(shown ? hideTotals(page) : showTotals(page)).toBeVisible();
    await expect(totals).toBeVisible({ visible: shown });
  };

  await signIn(context, treasurer.email);
  // Phones have no Hide button.
  if (isPhone(page)) {
    await page.setViewportSize({ width: 768, height: 1024 });
  }

  await open("dues-and-fees", true);
  await chooseTotals(page, hideTotals(page));
  await expect(totals).toBeHidden();
  await open("who-owes", true);

  await chooseTotals(page, hideTotals(page));
  await expect(totals).toBeHidden();
  await open("dues-and-fees", false);
  await chooseTotals(page, showTotals(page));
  await expect(totals).toBeVisible();
  await open("who-owes", false);
});

test("Confirm editing for everyone a fee added before today says an empty due date meant the day it was added, while Add fee says it is due now, and Edit fee still asks before discarding a new amount after its confirmation is cancelled, or on the browser's Back over that confirmation, saving nothing", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Hint${t}` });
  const name = `Old raffle ${t}`;
  const id = await arrangeFee(treasurer, {
    name,
    amount: "6.00",
    memberIds: [member.id],
  });
  await query(
    "update fees set created_at = '2026-11-09T20:00:00Z' where id = $1",
    [id],
  );
  const addHint = "Without one, it's due today.";

  await signIn(context, treasurer.email);
  await openMoneyByLinks(page, "Dues and fees");
  const address = page.url();
  await click(page.getByRole("button", { name: "Add fee" }).first());
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(addHint)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await click(page.getByRole("button", { name: `More for ${name}` }));
  await click(page.getByRole("menuitem", { name: "Edit fee" }));
  await expect(
    dialog.getByText("Without one, it's overdue now."),
  ).toBeVisible();
  await expect(dialog.getByText(addHint)).toHaveCount(0);
  await shot(page, testInfo, "edit fee due date hint");

  const amount = dialog.getByRole("textbox", { name: "Amount" });
  const question = page.getByText(`Change ${name} to $7.00?`);
  const save = dialog.getByRole("button", { name: "Save fee" });
  await amount.fill("7.00");
  await click(save);
  await expect(question).toBeVisible();
  await back(page);
  await expect(discardQuestion(page)).toBeVisible();
  await expect(page).toHaveURL(address);
  await answerDiscard(page, "Keep editing");
  await expect(question).toBeVisible();
  await back(page);
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await expect(page).toHaveURL(address);
  expect(
    await query("select cents from member_fees where fee_id = $1", [id]),
  ).toEqual([{ cents: 600 }]);

  await click(page.getByRole("button", { name: `More for ${name}` }));
  await click(page.getByRole("menuitem", { name: "Edit fee" }));
  await amount.fill("7.00");
  await click(save);
  await expect(question).toBeVisible();
  // Escape there goes back to the form without asking.
  await page.keyboard.press("Escape");
  await expect(amount).toHaveValue("7.00");
  await expect(discardQuestion(page)).toHaveCount(0);
  await click(save);
  await expect(question).toBeVisible();
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(amount).toHaveValue("7.00");
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(amount).toHaveValue("7.00");
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
});

test("Confirm Remove fee… on a fee with money paid toward it only says why, on a member's account and for everyone who has it, and a fee nobody has paid toward is still removed", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const jordan = await makeMember({ firstName: "Jordan", lastName: `Lee${t}` });
  const hannah = await makeMember({
    firstName: "Hannah",
    lastName: `Park${t}`,
  });
  const unpaid = await makeMember({ lastName: `Unpaid${t}` });
  const retreat = `Retreat fee ${t}`;
  const photo = `Chapter photo ${t}`;
  const retreatId = await arrangeFee(treasurer, {
    name: retreat,
    amount: "50.00",
    memberIds: [jordan.id, hannah.id, unpaid.id],
  });
  const photoId = await arrangeFee(treasurer, {
    name: photo,
    amount: "6.00",
    memberIds: [jordan.id],
  });
  const pay = async (memberId: string, amount: string, feeId = retreatId) => {
    const r = await recordPayment(
      getDb(),
      { memberId: treasurer.id },
      {
        memberId,
        charge: { kind: "fee", feeId },
        amount,
        paidOn: "2026-09-01",
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const holders = async (feeId: string) =>
    (await query("select cents from member_fees where fee_id = $1", [feeId]))
      .length;

  // A fee whose only payer has since been removed from the chapter.
  const riley = await makeMember({ firstName: "Riley", lastName: `Gone${t}` });
  const banner = `Banner fee ${t}`;
  const bannerId = await arrangeFee(treasurer, {
    name: banner,
    amount: "30.00",
    memberIds: [riley.id, unpaid.id],
  });

  // On a member's account a part-paid fee has its own menu in "To pay" and in
  // "History", so there the menu is opened from the "To pay" row.
  const openRemove = async (fee: string, scope: Page | Locator = page) => {
    await click(scope.getByRole("button", { name: `More for ${fee}` }));
    await click(page.getByRole("menuitem", { name: "Remove fee…" }));
  };
  /** The dialog that can't remove it: the reason, and "Close" alone. */
  const expectRefusal = async (
    why: string,
    name: string,
    fee = retreat,
    scope: Page | Locator = page,
  ) => {
    await openRemove(fee, scope);
    const refusal = page.getByRole("dialog", {
      name: `${fee} can't be removed`,
    });
    await expect(refusal.getByText(why, { exact: true })).toBeVisible();
    await expect(refusal.getByText(/won['’]t owe it/)).toHaveCount(0);
    await expect(refusal.getByRole("button")).toHaveCount(1);
    await shot(page, testInfo, name);
    await click(refusal.getByRole("button", { name: "Close", exact: true }));
    await expectNoDialog(page);
  };

  await pay(hannah.id, "40.00");
  await pay(riley.id, "10.00", bannerId);
  await query("update members set removed_at = now() where id = $1", [
    riley.id,
  ]);
  await signIn(context, treasurer.email);
  await openMoneyByLinks(page, "Dues and fees");
  await expectRefusal(
    `Hannah Park${t} has paid $40.00 toward it. Remove that payment first.`,
    "fee one member paid toward",
  );
  await expectRefusal(
    `Riley Gone${t} has paid $10.00 toward it. Remove that payment first.`,
    "fee a removed member paid toward",
    banner,
  );

  await pay(jordan.id, "20.00");
  // On one member's account only that member's payment counts.
  await page.goto(`/money/members/${jordan.id}`);
  await expectRefusal(
    `Jordan Lee${t} has paid $20.00 toward it. Remove that payment first.`,
    "fee this member paid toward",
    retreat,
    boxHeaded(page, "To pay"),
  );
  await openMoneyByLinks(page, "Dues and fees");
  await expectRefusal(
    `2 members have paid $60.00 toward it. Remove those payments first.`,
    "fee two members paid toward",
  );
  expect(await holders(retreatId)).toBe(3);

  // A member who paid nothing can still be let off the same fee.
  await page.goto(`/money/members/${unpaid.id}`);
  await openRemove(retreat, boxHeaded(page, "To pay"));
  const ask = page.getByRole("dialog", { name: `Remove ${retreat}?` });
  await expect(ask.getByRole("button", { name: "Remove fee" })).toBeVisible();
  await click(ask.getByRole("button", { name: "Cancel" }));
  await expectNoDialog(page);

  await page.goto(`/money/members/${jordan.id}`);
  await openRemove(photo, boxHeaded(page, "To pay"));
  const remove = page.getByRole("dialog", { name: `Remove ${photo}?` });
  await expect(remove.getByText(`Jordan Lee${t} won't owe it.`)).toBeVisible();
  await click(remove.getByRole("button", { name: "Remove fee" }));
  await expect(page.getByText("Fee removed.")).toBeVisible();
  expect(await holders(photoId)).toBe(0);
});

test("Confirm clicking anywhere on a member's row in Who owes what opens their account, with one link on the row and column headers that still sort", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "A phone's list view is tapped in its own test.");
  const t = tag();
  const type = await makeAccountType(`Row type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const able = await makeMember({ lastName: `Able${t}`, typeId: type.id });
  const baker = await makeMember({ lastName: `Baker${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  await addFeeFor(treasurer, [able.id], `Formal ${t}`, "15.00");
  await signIn(context, treasurer.email);

  const table = main(page).getByRole("table");
  const row = table.getByRole("row", { name: new RegExp(able.lastName) });
  const open = async () => {
    await page.goto("/money");
    await searchBox(page).fill(t);
    await expect(table.getByRole("link")).toHaveCount(2);
  };

  await open();
  await expect(row.getByRole("link")).toHaveCount(1);
  await expect(row.getByRole("link")).toContainText(able.lastName);

  // The Owes figure, and the last column, which says their status.
  for (const column of ["Balance due", "Status"] as const) {
    await open();
    const cell =
      column === "Balance due"
        ? row.getByRole("cell").nth(1)
        : row.getByRole("cell").last();
    await expect(cell).toContainText(
      column === "Balance due" ? "$100.00" : type.name,
    );
    // By position, as a person clicks: whatever is on top there takes it.
    await cell.evaluate((el) => {
      el.scrollIntoView({ block: "center", inline: "center" });
      (el as HTMLElement).style.outline = "3px solid #e5484d";
    });
    const at = (await cell.boundingBox())!;
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await expect(page).toHaveURL(new RegExp(`/money/members/${able.id}$`));
  }

  // A middle click on an amount opens the account in a new tab, and the list
  // stays where it was. A phone has no middle button.
  if (!isPhone(page)) {
    await open();
    const amount = row.getByRole("cell").nth(1);
    await amount.scrollIntoViewIfNeeded();
    const at = (await amount.boundingBox())!;
    const [tab] = await Promise.all([
      context.waitForEvent("page"),
      page.mouse.click(at.x + at.width / 2, at.y + at.height / 2, {
        button: "middle",
      }),
    ]);
    await expect(tab).toHaveURL(new RegExp(`/money/members/${able.id}$`));
    await expect(page).toHaveURL(/\/money$/);
    await expect(searchBox(page)).toHaveValue(t);
    await tab.close();
  }

  // Largest balance first to start with.
  await open();
  const links = table.getByRole("link");
  await expect(links).toContainText([able.lastName, baker.lastName]);
  const owes = table.getByRole("columnheader", { name: "Balance due" });
  await click(owes.getByRole("button"));
  await expect(owes).toHaveAttribute("aria-sort", "ascending");
  await expect(links).toContainText([baker.lastName, able.lastName]);
  const name = table.getByRole("columnheader", { name: "Member" });
  await click(name.getByRole("button"));
  await expect(name).toHaveAttribute("aria-sort", "ascending");
  await expect(links).toContainText([able.lastName, baker.lastName]);
  await expect(page).toHaveURL(/\/money$/);
  await shot(page, testInfo, "who owes what rows and sorting");
});

test("Confirm Dues and fees for a later term whose dues are set before anyone has a status in it lists the due date and leaves out Paid in full", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Later type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  // Nobody is given a status in the later term.
  const set = await setDues(
    getDb(),
    { memberId: treasurer.id },
    {
      termId: seedTerms.spring2027.id,
      dueOn: "2099-09-20",
      amounts: [{ accountTypeId: type.id, amount: "85.00" }],
    },
  );
  expect(set.ok, JSON.stringify(set)).toBe(true);

  await signIn(context, treasurer.email);
  await page.goto(
    `/money?tab=dues-and-fees&term=${slugOf(seedTerms.spring2027.name)}`,
  );
  const totals = totalsColumn(page);
  const term = totals.getByRole("region", {
    name: seedTerms.spring2027.name,
    exact: true,
  });
  await expect(term).toContainText("Dues billed");
  await expect(
    totals.getByRole("region", { name: "Due dates", exact: true }),
  ).toContainText(new RegExp(`Dues\\s*${dayDate("2099-09-20")}`));
  await expect(totals).not.toContainText("Paid in full");
  await expect(totals).not.toContainText("0 of 0");
  await shot(page, testInfo, "later term with nobody in it yet");
});

test("Confirm Who owes what says No balances due from the term when nobody owes from an earlier term, and not No balances due at all", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  // A term before every seeded one, so it counts as earlier and nobody has
  // been charged in it.
  const name = `Winter 2001 ${t}`;
  const [{ id: termId }] = await query<{ id: string }>(
    "insert into terms (name, starts_on, ends_on) values ($1, '2001-01-10', '2001-05-10') returning id",
    [name],
  );
  try {
    await signIn(context, treasurer.email);
    await page.goto(`/money?term=${slugOf(name)}`);
    const show = main(page).getByRole("combobox", { name: "Show" });
    await expect(show).toBeVisible();
    if (!/^Owe\b/.test((await show.textContent())!.trim())) {
      await click(show);
      await click(page.getByRole("option", { name: /^Owe \(/ }));
    }
    await expect(searchBox(page)).toHaveValue("");

    await expect(
      main(page).getByText(`No balances due from ${name}.`, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      main(page).getByText("No balances due.", { exact: true }),
    ).toHaveCount(0);
    await shot(page, testInfo, "no balances due from an earlier term");
  } finally {
    await query("delete from terms where id = $1", [termId]);
  }
});

test("Confirm a member's account has no Owes fact, and says what is owed in dues and fees only while a store order is owed too", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Officers read members' accounts on a desktop.");
  const t = tag();
  const type = await makeAccountType(`Fact type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = (lastName: string) =>
    makeMember({ lastName: `${lastName}${t}`, typeId: type.id });
  const duesOnly = await member("Duesonly");
  const both = await member("Both");
  const orderOnly = await member("Orderonly");
  const settled = await member("Settled");
  await arrangeDues(treasurer, type.id, "85.00");
  await payFor(treasurer, orderOnly.id, "85.00");
  await payFor(treasurer, settled.id, "85.00");
  await orderUnpaid(both.id, `Hoodie ${t}`);
  await orderUnpaid(orderOnly.id, `Scarf ${t}`);

  await signIn(context, treasurer.email);
  const fact = (label: string) =>
    main(page)
      .getByRole("term")
      .filter({ hasText: new RegExp(`^${label}$`) });
  for (const [who, amount] of [
    [duesOnly, null],
    [both, "$85.00"],
    [orderOnly, null],
    [settled, null],
  ] as const) {
    await page.goto(`/money/members/${who.id}`);
    await expect(fact("Status").locator("..")).toContainText(type.name);
    await expect(fact("Email").locator("..")).toContainText(who.email);
    await expect(fact("Owes"), who.lastName).toHaveCount(0);
    if (amount) {
      await expect(fact("Dues and fees").locator("..")).toHaveText(
        new RegExp(`^Dues and fees\\s*\\${amount.replace(".", "\\.")}$`),
      );
      await shot(page, testInfo, "dues and fees beside a store order");
    } else {
      await expect(fact("Dues and fees"), who.lastName).toHaveCount(0);
    }
  }
});

/** A fee in a term long before last term, with one payment toward it. Returns what a test needs to find and remove them. */
async function arrangeFeeFromLongAgo(
  by: { id: string },
  memberId: string,
  feeName: string,
) {
  const [{ id: termId }] = await query<{ id: string }>(
    // A day of its own far in the past: terms can't overlap, and the desktop
    // and phone runs of a test arrange theirs at the same time.
    "insert into terms (name, starts_on, ends_on) select $1, d, d + 1 from (select date '1900-01-01' + floor(random() * 17900)::int as d) x returning id",
    [`Earlier term ${feeName}`],
  );
  const feeId = await arrangeFee(by, {
    name: feeName,
    amount: "20.00",
    dueOn: "2099-04-01",
    memberIds: [memberId],
  });
  await query("update fees set term_id = $2 where id = $1", [feeId, termId]);
  const paid = await recordPayment(
    getDb(),
    { memberId: by.id },
    {
      memberId,
      charge: { kind: "fee", feeId },
      amount: "10.00",
      paidOn: "2025-09-02",
    },
  );
  expect(paid.ok, JSON.stringify(paid)).toBe(true);
  return async () => {
    await query("delete from dues_payments where fee_id = $1", [feeId]);
    await query("delete from fees where id = $1", [feeId]);
    await query("delete from terms where id = $1", [termId]);
  };
}

test("Confirm History's last row is a Show earlier button that adds the terms before last term in place, with no chevron and the address unchanged, a date in another year carries its year, and the button goes once none are left", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Earlier type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    lastName: `Earlier${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  const feeName = `Old retreat ${t}`;
  const remove = await arrangeFeeFromLongAgo(treasurer, member.id, feeName);
  try {
    await signIn(context, member.email);
    await page.goto("/owe");
    const history = boxHeaded(page, "History");
    await expect(history).toBeVisible();
    const showEarlier = history.getByRole("button", {
      name: "Show earlier",
      exact: true,
    });
    await expect(showEarlier).toBeVisible();
    // Not yet: the fee belongs to a term before last term.
    // (Its rows are in the page for visitors without scripts, but hidden.)
    await expect(history.getByText(feeName).first()).toBeHidden();
    // The box's last row, spanning the box, with no icon on it.
    const buttonBox = (await showEarlier.boundingBox())!;
    const boxBox = (await history.boundingBox())!;
    const charge = (await history
      .getByText("Fall 2026 dues")
      .first()
      .boundingBox())!;
    expect(buttonBox.y).toBeGreaterThan(charge.y);
    expect(buttonBox.width).toBeGreaterThanOrEqual(boxBox.width - 34);
    await expect(showEarlier.locator("svg")).toHaveCount(0);
    await shot(page, testInfo, "history-show-earlier");

    const address = page.url();
    // One click adds a term's worth, so keep going while the button is there
    // and the older entry isn't.
    while (
      (await showEarlier.count()) > 0 &&
      !(await history.getByText(feeName).first().isVisible())
    ) {
      await click(showEarlier);
      await expect(history).toBeVisible();
    }
    await expect(history.getByText(feeName).first()).toBeVisible();
    expect(page.url()).toBe(address);
    // Its payment, in another year than today's, carries the year.
    await expect(
      history.getByRole("listitem", {
        name: `Payment toward ${feeName}, Tue, Sep 2, 2025, −$10.00`,
      }),
    ).toBeVisible();
    await shot(page, testInfo, "history-earlier-shown");

    // Once none are left, the button is gone.
    while ((await showEarlier.count()) > 0) {
      await click(showEarlier);
      await expect(history).toBeVisible();
    }
    await expect(showEarlier).toHaveCount(0);
    await expect(history.getByText(feeName).first()).toBeVisible();
    expect(page.url()).toBe(address);
  } finally {
    await remove();
  }
});

test("Confirm History has no Show earlier button when nothing is older than last term", async ({
  context,
  page,
}) => {
  const t = tag();
  const type = await makeAccountType(`Nothing earlier type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    lastName: `Recent${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  await arrangeEarlierFee(treasurer, member.id, `Last term fee ${t}`, "20.00");

  await signIn(context, member.email);
  await page.goto("/owe");
  const history = boxHeaded(page, "History");
  await expect(history.getByText(`Last term fee ${t}`)).toBeVisible();
  await expect(history.getByText(`Fall 2026 dues`).first()).toBeVisible();
  await expect(
    history.getByRole("button", { name: "Show earlier" }),
  ).toHaveCount(0);
});

test("Confirm Who owes what with its totals hidden never scrolls sideways on a tablet with text at twice its size", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeDownloadingTreasurer(t);
  const member = await makeMember({ lastName: `Wide${t}` });
  await addFeeFor(treasurer, [member.id], `Formal ${t}`, "15.00");

  await signIn(context, treasurer.email);
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/money");
  await chooseTotals(page, hideTotals(page));
  await expect(totalsColumn(page)).toBeHidden();
  await enlarge(page, "page");

  await expect(copyEmails(page)).toBeVisible();
  await expect(downloadButton(page)).toBeVisible();
  await expect.poll(() => sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await shot(page, testInfo, "who owes what at large text");
});

for (const [tabName, address, others] of [
  ["Who owes what", "/money", ["Due dates", "Overdue"]],
  ["Dues and fees", "/money?tab=dues-and-fees", ["Due dates"]],
] as const) {
  test(`Confirm with the page's text at 200% a tablet's ${tabName} totals go one box under another with no word split and nothing scrolling sideways, and are two across at normal size`, async ({
    context,
    page,
  }, testInfo) => {
    const t = tag();
    const type = await makeAccountType(`Wide box type ${t}`);
    const treasurer = await makeDownloadingTreasurer(t);
    const member = await makeMember({
      lastName: `Widebox${t}`,
      typeId: type.id,
    });
    await arrangeDues(treasurer, type.id, "85.00");
    // A chapter's totals run to five figures, and a box has to hold them.
    await addFeeFor(treasurer, [member.id], `Retreat ${t}`, "9500.00");
    await arrangeFee(treasurer, {
      name: `Late banquet ${t}`,
      amount: "12.00",
      dueOn: "2020-01-15",
      memberIds: [member.id],
    });

    await signIn(context, treasurer.email);
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto(address);
    const column = totalsColumn(page);
    const names = [seedTerms.fall2026.name, ...others];
    const boxes = names.map(
      (name) =>
        [name, column.getByRole("region", { name, exact: true })] as [
          string,
          import("@playwright/test").Locator,
        ],
    );
    for (const [, box] of boxes) await expect(box).toBeVisible();

    // At normal size the first two boxes share a line.
    await expect
      .poll(async () => {
        const first = (await boxes[0]![1].boundingBox())!;
        const second = (await boxes[1]![1].boundingBox())!;
        return (
          first.x + first.width <= second.x && Math.abs(first.y - second.y) < 2
        );
      })
      .toBe(true);

    await enlarge(page, "page");
    await shot(page, testInfo, `large-text-totals-${tabName}`);
    await expectStackedBoxes(page, column, boxes);
  });
}

test("Confirm with the page's text at 200% the totals beside the list on a desktop keep every word of a due date's name whole", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const t = tag();
  const treasurer = await makeDownloadingTreasurer(t);
  const member = await makeMember({ lastName: `Sidebox${t}` });
  await addFeeFor(treasurer, [member.id], `Retreat banquet ${t}`, "95.00");

  await signIn(context, treasurer.email);
  // The narrowest desktop layout, where the column has the least room.
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto("/money");
  const due = totalsColumn(page).getByRole("region", {
    name: "Due dates",
    exact: true,
  });
  await expect(due).toContainText(`Retreat banquet ${t}`);

  await enlarge(page, "page");
  await shot(page, testInfo, "large-text-desktop-due-dates");
  await expectWholeWords(page, [["Due dates", due]]);
});

test("Confirm a long fee name in Due dates wraps between words with its date still beside it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeDownloadingTreasurer(t);
  const member = await makeMember({ lastName: `Longfee${t}` });
  const fee = `Spring formal banquet, awards night and alumni reception ${t}`;
  await addFeeFor(treasurer, [member.id], fee, "95.00");

  await signIn(context, treasurer.email);
  await page.goto("/money");
  const due = totalsColumn(page).getByRole("region", {
    name: "Due dates",
    exact: true,
  });
  await expectFigureBeside(due, fee);
  const name = due.getByRole("term").filter({ hasText: fee });
  expect(await lineCount(name), "lines the name takes").toBeGreaterThan(1);
  expect(await splitWords(name), "words split between lines").toEqual([]);
  await shot(page, testInfo, "long-fee-name-due-dates");
});

test(
  "Confirm with JavaScript off, History shows the earlier term's charge and has no Show earlier button",
  // The page is what the server sends, so it reads the same at both widths.
  { tag: "@both" },
  async ({ browser, baseURL }) => {
    const t = tag();
    const type = await makeAccountType(`No script type ${t}`);
    const treasurer = await makeTreasurer(`Treasurer${t}`);
    const member = await makeMember({
      lastName: `NoScript${t}`,
      signIn: true,
      typeId: type.id,
    });
    await arrangeDues(treasurer, type.id, "85.00");
    const feeName = `Old retreat ${t}`;
    const remove = await arrangeFeeFromLongAgo(treasurer, member.id, feeName);
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
    });
    try {
      await signIn(context, member.email);
      const page = await context.newPage();
      await page.goto("/owe");
      // Without scripts the streamed content sits outside <main> in the
      // DOM, so find the box by its heading alone.
      const history = page
        .locator("section")
        .filter({
          has: page.getByRole("heading", { name: "History", exact: true }),
        })
        .last();
      await expect(history.getByText(feeName).first()).toBeVisible();
      await expect(
        history.getByRole("button", { name: "Show earlier" }),
      ).toHaveCount(0);
    } finally {
      await context.close();
      await remove();
    }
  },
);

// ---------------------------------------------------------------------------
// Who owes what: a Description column, Balance due, and a list view on phones
// ---------------------------------------------------------------------------
//
// On a phone (under 768px) Who owes what is a list view, not a table: one
// list item for each member, the member's name on the first line, the next
// due date with its "Overdue" or "Due soon" label and what is owed under it,
// and the amount on the right, with a "Total" item last. The whole item opens
// the member's account. The totals sit under the list. On tablets and
// computers one "Description" column replaces Dues, Fees and Store, and the
// amount's column is "Balance due".

/** A day this many days from the chapter's today. */
async function daysFromToday(days: number) {
  const { timeZone } = await getChapterSettings(getDb());
  return addDays(chapterToday(timeZone), days);
}

test("Confirm on a phone Who owes what lists the members first and the totals under the list", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "The order is for a phone.");
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Order${t}` });
  await addFeeFor(treasurer, [member.id], `Formal ${t}`, "15.00");

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  const first = owesRow(page, new RegExp(member.lastName));
  await expect(first).toBeVisible();
  const total = owesRow(page, /^Total/).last();
  const totals = totalsColumn(page);
  await expect(totals).toBeVisible();

  const item = (await first.boundingBox())!;
  const last = (await total.boundingBox())!;
  const boxes = (await totals.boundingBox())!;
  expect(item.y, "the list comes first").toBeLessThan(boxes.y);
  expect(
    last.y + last.height,
    "the totals sit under the list",
  ).toBeLessThanOrEqual(boxes.y + 1);
  await shot(page, testInfo, "who owes what list first");
});

test("Confirm on a phone Who owes what is a list view with each member's name on one line, the next due date and its Overdue or Due soon label under it, the amount on the right and the total as the last row, and tapping a row opens the member's account", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "The list view is for a phone.");
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const late = await makeMember({
    firstName: "Alexandria",
    lastName: `Overdue-Montgomery${t}`,
  });
  const soon = await makeMember({
    firstName: "Sam",
    lastName: `Soon${t}`,
  });
  const soonDay = await daysFromToday(3);
  await arrangeFee(treasurer, {
    name: `Old fee ${t}`,
    amount: "15.00",
    dueOn: "2020-01-15",
    memberIds: [late.id],
  });
  await arrangeFee(treasurer, {
    name: `Soon fee ${t}`,
    amount: "22.00",
    dueOn: soonDay,
    memberIds: [soon.id],
  });

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  const lateRow = owesRow(page, new RegExp(late.lastName));
  const soonRow = owesRow(page, new RegExp(soon.lastName));
  await expect(lateRow).toBeVisible();
  await expect(soonRow).toBeVisible();

  // A list, not a table that scrolls sideways.
  await expect(main(page).getByRole("table")).toHaveCount(0);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);

  for (const [row, who, label, day, amount] of [
    [lateRow, late, "Overdue", "2020-01-15", "$15.00"],
    [soonRow, soon, "Due soon", soonDay, "$22.00"],
  ] as const) {
    await expect(row).toContainText(label);
    await expect(row).toContainText(dayDate(day));
    const name = row.getByText(who.lastName).first();
    expect(await lineCount(name), "the name wraps").toBe(1);
    const nameBox = (await name.boundingBox())!;
    const labelBox = (await row
      .getByText(label, { exact: true })
      .first()
      .boundingBox())!;
    const dateBox = (await row.getByText(dayDate(day)).first().boundingBox())!;
    const amountBox = (await row
      .getByText(amount, { exact: true })
      .first()
      .boundingBox())!;
    const rowBox = (await row.boundingBox())!;
    expect(labelBox.y, `${label} is under the name`).toBeGreaterThan(
      nameBox.y + nameBox.height - 2,
    );
    expect(dateBox.y, "the date is under the name").toBeGreaterThan(
      nameBox.y + nameBox.height - 2,
    );
    expect(amountBox.x, "the amount is on the right").toBeGreaterThan(
      rowBox.x + rowBox.width / 2,
    );
    // Nothing is cut off.
    expect(amountBox.x + amountBox.width).toBeLessThanOrEqual(
      rowBox.x + rowBox.width + 1,
    );
    expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(
      rowBox.x + rowBox.width + 1,
    );
  }

  // The total stays as the last row of the list.
  const list = lateRow.locator("xpath=ancestor::ul[1]");
  await expect(list.getByRole("listitem").last()).toContainText(/^Total/);
  await shot(page, testInfo, "who owes what list view");

  // Tapping the row, not only the name, opens the member's account.
  await click(lateRow);
  await expect(page).toHaveURL(new RegExp(`/money/members/${late.id}$`));
});

test("Confirm on a tablet or computer Who owes what has one Description column naming each thing owed with its amount, in place of Dues, Fees and Store, a Balance due column instead of Owes, and the table fits beside the totals without scrolling sideways", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The table is for a tablet or computer.");
  const t = tag();
  const type = await makeAccountType(`Describe type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    firstName: "Alexandria",
    lastName: `Describe-Montgomery${t}`,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  await arrangeFee(treasurer, {
    name: `Spring formal ticket ${t}`,
    amount: "15.00",
    dueOn: "2099-04-01",
    memberIds: [member.id],
  });
  await arrangeFee(treasurer, {
    name: `Retreat bus fee ${t}`,
    amount: "40.00",
    dueOn: "2099-04-02",
    memberIds: [member.id],
  });
  await arrangeLateFee(member.id);
  await orderUnpaid(member.id, `Hoodie ${t}`);
  const single = await makeMember({ lastName: `Single${t}` });
  await arrangeFee(treasurer, {
    name: `Raffle ticket ${t}`,
    amount: "6.00",
    dueOn: "2099-04-01",
    memberIds: [single.id],
  });

  await signIn(context, treasurer.email);
  const columnHeader = (name: string) =>
    main(page).getByRole("columnheader", { name, exact: true });
  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/money");
    await searchBox(page).fill(t);
    const table = main(page).getByRole("table");
    await expect(table.getByRole("link")).toHaveCount(2);

    await expect(columnHeader("Description")).toBeVisible();
    await expect(columnHeader("Balance due")).toBeVisible();
    for (const gone of ["Dues", "Fees", "Store", "Owes"]) {
      await expect(columnHeader(gone), `${gone} at ${width}`).toHaveCount(0);
    }

    const row = owesRow(page, new RegExp(member.lastName));
    for (const thing of [
      `${seedTerms.fall2026.name} dues`,
      `Spring formal ticket ${t}`,
      `Retreat bus fee ${t}`,
      `Late fee for ${seedTerms.fall2026.name} dues`,
      "Store order",
      `Hoodie ${t}`,
    ]) {
      await expect(row, thing).toContainText(thing);
    }
    // More than one thing, so each comes with its amount.
    for (const amount of ["$85.00", "$15.00", "$40.00", "$10.00", "$35.00"]) {
      await expect(row).toContainText(amount);
    }
    await expect(row).toContainText("$185.00");
    await expect(owesRow(page, new RegExp(single.lastName))).toContainText(
      `Raffle ticket ${t}`,
    );

    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
    expect(
      await overflowOfBoxes(table),
      `the table at ${width}`,
    ).toBeLessThanOrEqual(0);
    if (width >= 1024) {
      const at = (await table.boundingBox())!;
      const aside = (await totalsColumn(page).boundingBox())!;
      expect(aside.x, "the totals are beside the table").toBeGreaterThanOrEqual(
        at.x + at.width - 1,
      );
    }
    await shot(page, testInfo, `who owes what description ${width}`);
  }
});

test("Confirm on a phone each row names what is owed under the member's name, the first two when there are more than two with how many more, and a late fee and a store order read by name", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "The row's line is for a phone.");
  const t = tag();
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const fees = async (who: { id: string }, names: string[]) => {
    for (const [i, name] of names.entries()) {
      await arrangeFee(treasurer, {
        name: `${name} ${t}`,
        amount: "10.00",
        dueOn: `2099-04-0${i + 1}`,
        memberIds: [who.id],
      });
    }
  };
  const two = await makeMember({ lastName: `Two${t}` });
  const four = await makeMember({ lastName: `Four${t}` });
  const lateOnly = await makeMember({ lastName: `Latefee${t}` });
  const ordered = await makeMember({ lastName: `Ordered${t}` });
  await fees(two, ["Alpha fee", "Bravo fee"]);
  await fees(four, ["Charlie fee", "Delta fee", "Echo fee", "Foxtrot fee"]);
  await arrangeLateFee(lateOnly.id);
  await orderUnpaid(ordered.id, `Hoodie ${t}`);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  const rowOf = (m: { lastName: string }) =>
    owesRow(page, new RegExp(m.lastName));
  await expect(rowOf(four)).toBeVisible();

  await expect(rowOf(two)).toContainText(`Alpha fee ${t}`);
  await expect(rowOf(two)).toContainText(`Bravo fee ${t}`);
  await expect(rowOf(two)).not.toContainText(/\bmore\b/);

  await expect(rowOf(four)).toContainText(`Charlie fee ${t}`);
  await expect(rowOf(four)).toContainText(`Delta fee ${t}`);
  await expect(rowOf(four)).toContainText(/\b2 more/);
  await expect(rowOf(four)).not.toContainText(`Echo fee ${t}`);
  await expect(rowOf(four)).not.toContainText(`Foxtrot fee ${t}`);

  await expect(rowOf(lateOnly)).toContainText(
    `Late fee for ${seedTerms.fall2026.name} dues`,
  );
  await expect(rowOf(ordered)).toContainText("Store order");
  await expect(rowOf(ordered)).toContainText(`Hoodie ${t}`);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await shot(page, testInfo, "who owes what row descriptions");
});

test("Confirm Download CSV names the amount column Balance due and keeps its separate Dues, Fees, Late fees and Store columns", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeDownloadingTreasurer(t);
  const member = await makeMember({ lastName: `Csv${t}` });
  await addFeeFor(treasurer, [member.id], `Formal ${t}`, "15.00");

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  await expect(owesRow(page, new RegExp(member.lastName))).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  const f = await readCsv(download);
  expect(f.header).toContain("Balance due");
  expect(f.header).not.toContain("Owes");
  for (const column of ["Dues", "Fees", "Late fees", "Store"]) {
    expect(f.header).toContain(column);
  }
  expect(f.header).not.toContain("Description");
  expect(f.row(member.lastName)).toMatchObject({
    "Balance due": "15.00",
    Fees: "15.00",
  });
  await shot(page, testInfo, "csv balance due");
});

test("Confirm Who owes what's filter chips each have a remove target of at least 24 by 24 pixels, and pressing one clears just that filter", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Chip type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Chip${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  await arrangeLateFee(member.id);

  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchBox(page).fill(t);
  await chooseStatus(page, type.name);
  await click(page.getByRole("button", { name: /^Filter/ }));
  await page
    .getByRole("dialog")
    .getByRole("checkbox", { name: "Overdue only" })
    .check();
  await page.keyboard.press("Escape");

  const status = main(page).getByRole("button", {
    name: new RegExp(`^Remove filter: Status ${type.name}`),
  });
  const overdue = main(page).getByRole("button", {
    name: /^Remove filter: Show Overdue only/,
  });
  for (const chip of [status, overdue]) {
    await expect(chip).toBeVisible();
    const box = (await chip.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
  await shot(page, testInfo, "who owes what filter chips");

  await click(overdue);
  await expect(overdue).toHaveCount(0);
  await expect(status).toBeVisible();
  await click(status);
  await expect(status).toHaveCount(0);
});
