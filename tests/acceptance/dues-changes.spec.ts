import { recordPayment } from "../../server/actions/dues.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  THIS_TERM,
  arrangeDues,
  makeAccountType,
  makeMember,
  makeTreasurer,
  tag,
} from "./dues-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

// Changing one member's dues, in the browser at phone and desktop width. What
// the action does with the numbers is in dues-changes.test.ts.
//
// Names the screens must carry: on a member's account (/money/members/{id}) a
// "Change dues…" button opens a dialog titled "Change Jordan Lee's dues" with
// the fields "New amount" and "Note" and the button "Change dues". In History,
// changed dues are a row "Dues changed" whose meta ends "$85.00 to
// $45.00", with the note under it next to an icon whose accessible text is
// "Note, seen only by money officers", and a "…" button in the row holding
// "Change dues again…" and "Reset to $85.00…". Resetting confirms with a
// red "Reset dues". What I owe (/owe) shows the same row with "−$40.00" and no note.

needsDatabase();

const main = (page: import("@playwright/test").Page) => page.getByRole("main");
const NOTE = (t: string) => `Hardship request form ${t}`;

// Loaded when used, so the file compiles before the action exists.
async function changeDues(...args: unknown[]) {
  const actions = await import("../../server/actions/dues.ts");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (actions as any).changeDues(...args);
}

async function scene(t: string) {
  const type = await makeAccountType(`Change type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Lee${t}`,
    signIn: true,
    typeId: type.id,
  });
  await arrangeDues(treasurer, type.id, "85.00");
  return { type, treasurer, member };
}

test("Confirm the Treasurer changes a member's dues in the dialog, is refused with the allowed range and a missing note, and the member then owes the new amount", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await scene(t);

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  await click(page.getByRole("button", { name: "Change dues…" }).first());
  const dialog = page.getByRole("dialog", {
    name: `Change Jordan Lee${t}'s dues`,
  });
  await expect(dialog).toBeVisible();

  const box = dialog.getByRole("textbox", { name: "Note" });
  // Every line shows, with nothing to scroll inside the box.
  await box.fill("One\nTwo\nThree");
  const heights = await box.evaluate(({ scrollHeight, clientHeight }) => ({
    scrollHeight,
    clientHeight,
  }));
  expect(
    heights.scrollHeight,
    `3 lines take ${heights.scrollHeight}px and the box shows ${heights.clientHeight}px`,
  ).toBeLessThanOrEqual(heights.clientHeight);

  await dialog.getByRole("textbox", { name: "New amount" }).fill("90.00");
  await dialog.getByRole("textbox", { name: "Note" }).fill(NOTE(t));
  await click(dialog.getByRole("button", { name: "Change dues" }));
  await expect(
    dialog.getByText(/Enter up to \$85\.00, what .* pay\./),
  ).toBeVisible();

  await dialog.getByRole("textbox", { name: "New amount" }).fill("45.00");
  await dialog.getByRole("textbox", { name: "Note" }).fill("");
  await click(dialog.getByRole("button", { name: "Change dues" }));
  await expect(dialog.getByText("Add a note saying why.")).toBeVisible();
  await shot(page, testInfo, "change dues refused");

  await dialog.getByRole("textbox", { name: "Note" }).fill(NOTE(t));
  await click(dialog.getByRole("button", { name: "Change dues" }));
  await expect(dialog).toBeHidden();
  await expect(main(page).getByText("$45.00").first()).toBeVisible();
  await expect(
    main(page).getByText("Dues changed", { exact: true }),
  ).toBeVisible();
  await expect(main(page).getByText(NOTE(t))).toBeVisible();
  await expect(
    main(page).getByLabel("Note, seen only by money officers").first(),
  ).toBeVisible();
  await shot(page, testInfo, "changed dues in history with the note");

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(main(page).getByText("$45.00").first()).toBeVisible();
});

test("Confirm What I owe tells the member their dues changed with the amounts and never shows the note, and no one without money permissions is sent it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await scene(t);
  const r = await changeDues(
    getDb(),
    { memberId: treasurer.id },
    { memberId: member.id, termId: THIS_TERM, amount: "45.00", note: NOTE(t) },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);

  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(
    main(page).getByText("Dues changed", { exact: true }),
  ).toBeVisible();
  await expect(main(page).getByText(/\$85\.00 to \$45\.00/)).toBeVisible();
  await expect(main(page).getByText("−$40.00").first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(NOTE(t));
  await shot(page, testInfo, "member sees dues changed without the note");

  // Not even in the page's data, or on the officers' account page.
  const html = await (await context.request.get("/owe")).text();
  expect(html).not.toContain(NOTE(t));
  const account = await context.request.get(`/money/members/${member.id}`);
  expect(await account.text()).not.toContain(NOTE(t));
});

test("Confirm putting changed dues back asks first, and after confirming the member owes the full amount again", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await scene(t);
  await changeDues(
    getDb(),
    { memberId: treasurer.id },
    { memberId: member.id, termId: THIS_TERM, amount: "45.00", note: NOTE(t) },
  );

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  const row = main(page)
    .getByText("Dues changed", { exact: true })
    .locator("xpath=ancestor::li[1]");
  await click(row.getByRole("button").first());
  await expect(
    page.getByRole("menuitem", { name: "Change dues again…" }),
  ).toBeVisible();
  await click(page.getByRole("menuitem", { name: "Reset to $85.00…" }));

  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText(`Reset Jordan Lee${t}'s dues to $85.00?`),
  ).toBeVisible();
  await expect(
    dialog.getByText(`Jordan Lee${t} will owe $40.00 more for Fall 2026 dues.`),
  ).toBeVisible();
  await shot(page, testInfo, "reset confirmation");
  await click(dialog.getByRole("button", { name: "Reset dues" }));
  await expect(dialog).toBeHidden();
  await expect(
    page.getByText(`Reset Jordan Lee${t}'s Fall 2026 dues to $85.00.`, {
      exact: true,
    }),
  ).toBeVisible();

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/owe");
  await expect(main(page).getByText("$85.00").first()).toBeVisible();
  await expect(
    main(page).getByText("Dues changed", { exact: true }),
  ).toHaveCount(0);
});

test("Confirm typing what a member has already paid as their new dues says it also ticks off their dues task", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await scene(t);
  const also = "This also ticks off Jordan's dues task.";
  const openDialog = async () => {
    await page.goto(`/money/members/${member.id}`);
    await click(page.getByRole("button", { name: "Change dues…" }).first());
    return page.getByRole("dialog", { name: `Change Jordan Lee${t}'s dues` });
  };

  // Nothing paid yet: 0.00 is what's paid.
  await signIn(context, treasurer.email);
  let dialog = await openDialog();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(also)).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "New amount" }).fill("0.00");
  await expect(dialog.getByText(also, { exact: true })).toBeVisible();

  const paid = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: member.id,
      charge: { kind: "dues", termId: THIS_TERM },
      amount: "30.00",
      paidOn: "2026-12-01",
    },
  );
  expect(paid.ok, JSON.stringify(paid)).toBe(true);
  dialog = await openDialog();
  const amount = dialog.getByRole("textbox", { name: "New amount" });
  await amount.fill("45.00");
  await expect(dialog.getByText(also)).toHaveCount(0);
  // The task is still open, so more than what's paid doesn't open it.
  await expect(dialog.getByText(/opens Jordan's dues task/)).toHaveCount(0);
  await amount.fill("30");
  await expect(dialog.getByText(also, { exact: true })).toBeVisible();
  await shot(page, testInfo, "change dues says it ticks off the dues task");
});

test("Confirm that with the dues task done, Change dues again to more than what's paid says it opens the task again, and Reset says so too", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await scene(t);
  const paid = await recordPayment(
    getDb(),
    { memberId: treasurer.id },
    {
      memberId: member.id,
      charge: { kind: "dues", termId: THIS_TERM },
      amount: "45.00",
      paidOn: "2026-12-01",
    },
  );
  expect(paid.ok, JSON.stringify(paid)).toBe(true);
  // Lowered to what's paid, which finishes the dues and ticks off the task.
  const lowered = await changeDues(
    getDb(),
    { memberId: treasurer.id },
    { memberId: member.id, termId: THIS_TERM, amount: "45.00", note: NOTE(t) },
  );
  expect(lowered.ok, JSON.stringify(lowered)).toBe(true);

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${member.id}`);
  const openMenu = () =>
    click(
      main(page)
        .getByText("Dues changed", { exact: true })
        .locator("xpath=ancestor::li[1]")
        .getByRole("button")
        .first(),
    );

  await openMenu();
  await click(page.getByRole("menuitem", { name: "Change dues again…" }));
  const change = page.getByRole("dialog", {
    name: `Change Jordan Lee${t}'s dues`,
  });
  await expect(change).toBeVisible();
  const amount = change.getByRole("textbox", { name: "New amount" });
  const opens = "This also opens Jordan's dues task again.";
  await amount.fill("60.00");
  await expect(change.getByText(opens, { exact: true })).toBeVisible();
  await shot(page, testInfo, "change dues says it opens the dues task");
  await amount.fill("45.00");
  await expect(change.getByText(/dues task/)).toHaveCount(0);
  // The most the type pays.
  await amount.fill("85.00");
  await expect(change.getByText(opens, { exact: true })).toBeVisible();
  // More than that is refused, so it opens nothing.
  await amount.fill("90.00");
  await expect(change.getByText(/dues task/)).toHaveCount(0);
  await click(change.getByRole("button", { name: "Cancel" }));
  await expect(change).toBeHidden();

  await openMenu();
  await click(page.getByRole("menuitem", { name: "Reset to $85.00…" }));
  await expect(
    page
      .getByRole("dialog")
      .getByText(
        `Jordan Lee${t} will owe $40.00 more for Fall 2026 dues, and their dues task opens again.`,
        { exact: true },
      ),
  ).toBeVisible();
  await shot(page, testInfo, "reset says the dues task opens again");
});

test.describe("A reset that doesn't get through", () => {
  // The service worker would send the save itself, past the failure.
  test.use({ serviceWorkers: "block" });

  test("Confirm a reset of changed dues that fails says the dues couldn't be reset and leaves them changed", async ({
    context,
    page,
  }, testInfo) => {
    const t = tag();
    const { treasurer, member } = await scene(t);
    await changeDues(
      getDb(),
      { memberId: treasurer.id },
      {
        memberId: member.id,
        termId: THIS_TERM,
        amount: "45.00",
        note: NOTE(t),
      },
    );
    await signIn(context, treasurer.email);
    await page.goto(`/money/members/${member.id}`);
    const row = main(page)
      .getByText("Dues changed", { exact: true })
      .locator("xpath=ancestor::li[1]");
    await click(row.getByRole("button").first());
    await click(page.getByRole("menuitem", { name: "Reset to $85.00…" }));
    await page.route("**/*", (route) =>
      route.request().method() === "POST" ? route.abort() : route.fallback(),
    );
    await click(
      page.getByRole("dialog").getByRole("button", { name: "Reset dues" }),
    );
    await expect(page.getByText(/Couldn.t reset the dues\./)).toBeVisible();
    await shot(page, testInfo, "reset failed");
    await page.unroute("**/*");
    await page.reload();
    await expect(
      main(page).getByText("Dues changed", { exact: true }),
    ).toBeVisible();
  });
});
