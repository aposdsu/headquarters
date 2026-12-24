import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  MAIN,
  amountRow,
  chapter,
  choose,
  makeRequirement,
  requiredAmountsTab,
  save,
} from "./requirement-targets-helpers";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  requirementOverrides,
  requirements,
} from "../../server/db/schema.ts";
import {
  makeAccountType,
  makeMember,
  tag as memberTag,
  THIS_TERM,
} from "./roster-helpers";
import { seen, type Rect } from "./large-text-helpers";
import { lineCount } from "./layout-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { settle } from "./toast-still-helpers";
import { expectUnderlined } from "./link-underline-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";

// Required amounts by account type and adjusting one member, screens: the
// requirement form's "Required amount by account type", the "Save new required
// amounts?" confirmation, a requirement's "Required amounts" tab and the
// member's page for it. The rules are in requirement-targets.test.ts.
//
// SHARED STATE: every test makes its own account types, members and requirement
// with unique names and never changes the seeded ones. Each type's amount field
// is found by the account type's name as its label. Members are the seeded
// chapter's current term. The amounts form is also what makes a new
// requirement, so a confirmation may appear when a new requirement is saved
// with amounts: the helper accepts it when it does.
//
// Gap: no member-facing progress screen exists yet, so how a member sees the
// "Adjusted" marker is proven on the server (requirement-targets.test.ts); here
// the member only has to be refused the officer's pages and the reason.

needsDatabase();

/** Picks someone in the open "Adjust a member" dialog. */
async function pickMember(page: Page, dialog: Locator, lastName: string) {
  // On phones the field opens a "Choose a member" sheet with its own search.
  await click(dialog.getByRole("combobox"));
  const option = page.getByRole("option", { name: new RegExp(lastName) });
  // The sheet isn't up when the click returns, and text typed before then
  // goes to the field underneath, so typing and looking for the result repeat
  // together until the sheet's own search has it (the field underneath is
  // hidden from the locator once the sheet is up).
  await expect(async () => {
    await page
      .getByRole("combobox", { name: "Member", exact: true })
      .last()
      .fill(lastName);
    await expect(option).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await click(option);
}

/**
 * How far the message's top is below the control's bottom edge, once the
 * message has stopped sliding in: while it's on its way it's lower than where
 * it rests, and would seem to clear a control it's about to cover.
 */
async function roomAboveMessage(control: Locator, message: Locator) {
  await settle(control.page(), message);
  const box = await message.boundingBox();
  const at = await control.boundingBox();
  return box && at ? box.y - (at.y + at.height) : -1000;
}

test("Confirm someone with 'set requirements' sets a required amount for each account type, and a type that builds on another shows and takes its amount", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const name = `Service ${w.t}`;
  await page.goto("/requirements/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await choose(page, "How it's counted", "Hours and minutes");

  await expect(
    page.getByText(
      "Required amounts come only from account types and adjustments for one member. Groups and positions don't add requirements.",
    ),
  ).toBeVisible();
  await expect(page.getByText(`Builds on ${w.base}`)).toBeVisible();

  // One duration field per type, reading what was typed.
  await page.getByLabel(w.base, { exact: true }).fill("15h 30m");
  await expect(page.getByText("15 hours 30 minutes")).toBeVisible();
  // The type that builds on it shows that amount until it has its own.
  await expect(page.getByLabel(w.child, { exact: true })).toHaveAttribute(
    "placeholder",
    "15h 30m",
  );
  await expect(page.getByText(`Same as ${w.base}`)).toBeVisible();
  await shot(page, testInfo, "requirement-form-required-amounts");
  await save(page, "Create requirement");

  await requiredAmountsTab(page);
  const box = MAIN(page);
  await expect(
    box.getByRole("heading", { name: "By account type" }),
  ).toBeVisible();
  await expect(
    box
      .locator("li, tr, div")
      .filter({ hasText: w.base })
      .filter({ hasText: "15h 30m" })
      .first(),
  ).toBeVisible();
  await expect(
    box
      .locator("li, tr, div")
      .filter({ hasText: w.child })
      .filter({ hasText: `15h 30m, from ${w.base}` })
      .first(),
  ).toBeVisible();
  await shot(page, testInfo, "required-amounts-tab");
});

test("Confirm hours that can't be read are refused, with the type named, and nothing is saved", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  await page.goto("/requirements/new");
  await page.getByLabel("Name", { exact: true }).fill(`Service ${w.t}`);
  await choose(page, "How it's counted", "Hours and minutes");
  await page.getByLabel(w.base, { exact: true }).fill("1:75");
  await click(page.getByRole("button", { name: "Create requirement" }));
  await expect(
    page.getByText(
      `Enter a length of time for ${w.base}, like 1:30 or 1h 30m.`,
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/requirements\/new$/);
});

test("Confirm a wrong amount for an account type shows its reason on one line with the error icon beside it, under its field and ending at the field's right edge", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  await page.goto("/requirements/new");
  await page.getByLabel("Name", { exact: true }).fill(`Meetings ${w.t}`);
  // A count's reason is short enough for one line on a phone too.
  await choose(page, "How it's counted", "A count");
  const field = page.getByLabel(w.base, { exact: true });
  await field.fill("x");
  await click(page.getByRole("button", { name: "Create requirement" }));

  const why = "Enter a whole number, like 6.";
  const reason = MAIN(page).locator("p").filter({ hasText: why });
  await expect(reason).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(/Enter a whole number/);
  const icon = reason.locator("svg.lucide-circle-alert");
  await expect(icon).toBeVisible();
  await shot(page, testInfo, "requirement-amount-error");

  expect(await lineCount(reason), "lines").toBe(1);
  const words: Rect = (await seen(reason, "text"))!;
  const mark = (await icon.boundingBox())!;
  const input = (await field.boundingBox())!;
  expect(
    mark.x + mark.width,
    "the icon is before the words",
  ).toBeLessThanOrEqual(words.left + 1);
  expect(
    words.left - (mark.x + mark.width),
    "the icon is beside the words",
  ).toBeLessThanOrEqual(8);
  expect(mark.y, "the icon is level with the words").toBeLessThan(words.bottom);
  expect(mark.y + mark.height).toBeGreaterThan(words.top);
  expect(words.top, "under the field").toBeGreaterThanOrEqual(
    input.y + input.height - 1,
  );
  expect(
    Math.abs(words.right - (input.x + input.width)),
    "the words end at the field's right edge",
  ).toBeLessThanOrEqual(1);
});

test("Confirm a change to required amounts shows how many members it affects and who before it saves, and Cancel saves nothing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const w = await chapter();
  const name = `Service ${w.t}`;
  const id = await makeRequirement(page, name, { [w.base]: "15" });

  await page.goto(`/requirements/${id}/edit`);
  await page.getByLabel(w.base, { exact: true }).fill("18");
  await click(page.getByRole("button", { name: "Save changes" }));

  const dialog = page.getByRole("dialog", {
    name: "Save new required amounts?",
  });
  await expect(dialog).toBeVisible();
  // Two members of the type, plus the one whose type builds on it.
  await expect(
    dialog.getByText(`This changes what 3 members owe for ${name} this term.`),
  ).toBeVisible();
  await expect(
    amountRow(dialog, `${w.base} 15h → 18h`).getByText("2 members", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    amountRow(dialog, `Types that build on ${w.base} 15h → 18h`).getByText(
      "1 member",
      { exact: true },
    ),
  ).toBeVisible();
  await click(dialog.getByRole("button", { name: "Show the 3 members" }));
  for (const m of [w.a, w.b, w.c]) {
    await expect(dialog.getByText(m.lastName)).toBeVisible();
  }
  await shot(page, testInfo, "save-new-required-amounts");

  await click(dialog.getByRole("button", { name: "Cancel" }));
  await page.goto(`/requirements/${id}`);
  await requiredAmountsTab(page);
  // A whole word, as the amount reads: a name's random tag ending in 18, next
  // to the word Hours, holds the letters 18h without showing the amount.
  await expect(
    MAIN(page)
      .getByText(/\b18h\b/)
      .filter({ visible: true }),
  ).toHaveCount(0);

  await page.goto(`/requirements/${id}/edit`);
  await page.getByLabel(w.base, { exact: true }).fill("18");
  await click(page.getByRole("button", { name: "Save changes" }));
  await click(page.getByRole("button", { name: "Save new amounts" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await requiredAmountsTab(page);
  await expect(
    MAIN(page)
      .getByText(/\b18h\b/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});

test("Confirm one member can be adjusted with a reason, the Required amounts tab lists who set it and why, and an adjusted member's dialog says what they'd owe without the adjustment, with nothing to fill in before someone is chosen", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  // Opens the dialog six times, picking members in it, then the member's page.
  test.slow();
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  const reason = `Studying abroad ${w.t}`;

  await requiredAmountsTab(page);
  await expect(
    MAIN(page).getByText(
      "Nobody is adjusted. Each member owes their account type's amount.",
    ),
  ).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Adjust a member" });
  const openAdjust = async () => {
    await click(page.getByRole("button", { name: "Adjust a member" }).first());
    await expect(dialog).toBeVisible();
  };
  const pick = (lastName: string) => pickMember(page, dialog, lastName);
  // Until someone is chosen there's nothing to fill in or save.
  const fields = [
    dialog.getByLabel("Required this term"),
    dialog.getByLabel("Reason"),
    dialog.getByRole("button", { name: "Save adjustment" }),
  ];
  await openAdjust();
  for (const field of fields) await expect(field).toBeDisabled();
  await expect(dialog.getByText(/Required now/)).toHaveCount(0);
  await expect(dialog.getByLabel("Reason")).toHaveAccessibleDescription(
    /The member doesn't\.$/,
  );
  await pick(w.a.lastName);
  for (const field of fields) await expect(field).toBeEnabled();
  await expect(
    dialog.getByText(`Required now: 15h, from ${w.base}.`, { exact: true }),
  ).toBeVisible();
  await dialog.getByLabel("Required this term").fill("1h 30m");
  await dialog.getByLabel("Reason").fill(reason);
  await shot(page, testInfo, "adjust-a-member");
  await click(dialog.getByRole("button", { name: "Save adjustment" }));
  const saved = page.getByText(
    new RegExp(`Saved\\. .*${w.a.lastName} owes 1h 30m\\.`),
  );
  await expect(saved).toBeVisible();
  // Their row is in the list, so the page has grown all it will.
  await expect(
    MAIN(page)
      .getByRole("listitem")
      .filter({ hasText: w.a.lastName })
      .filter({ hasText: "1h 30m" }),
  ).toBeVisible();
  // Focus is back on the button that opened the dialog, the one most likely to
  // be pressed next, and below desktop width the message isn't over it. This
  // first adjustment also makes the list above it taller after the message
  // shows, so the button has to stay clear through that.
  const opener = page
    .getByRole("button", { name: "Adjust a member" })
    .filter({ visible: true });
  await expect(opener).toBeFocused();
  if (page.viewportSize()!.width < 1024) {
    const message = page.locator("[data-sonner-toast]").filter({ has: saved });
    await expect
      .poll(() => roomAboveMessage(opener, message), { timeout: 3500 })
      .toBeGreaterThanOrEqual(7);
  }
  // The message stays while the pointer rests on it, which a finger doesn't,
  // and the pointer is still where "Save adjustment" was. Moved off, so the
  // message goes by itself and is out of the way of what follows.
  await page.mouse.move(0, 0);
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
    timeout: 10_000,
  });

  const row = MAIN(page)
    .getByText(reason)
    .locator("xpath=ancestor::*[self::li or self::tr or self::a][1]");
  await expect(row).toContainText(w.a.lastName);
  await expect(row).toContainText("1h 30m");
  await expect(row).toContainText("Set by");

  // Once they're adjusted, the type's amount isn't what they owe now.
  const without = `Without the adjustment: 15h, from ${w.base}.`;
  const expectAdjusted = async (box: Locator) => {
    await expect(box.getByText(without, { exact: true })).toBeVisible();
    await expect(box.getByText(/Required now/)).toHaveCount(0);
    await expect(box.getByLabel("Required this term")).toHaveValue("1h 30m");
    await expect(box.getByLabel("Reason")).toHaveValue(reason);
    await expect(
      box.getByRole("button", { name: "Remove adjustment" }),
    ).toBeVisible();
  };
  // From their row in the box.
  await click(MAIN(page).getByRole("button", { name: reason }));
  const theirs = page.getByRole("dialog", {
    name: new RegExp(`^Adjust .*${w.a.lastName}'s requirement$`),
  });
  await expectAdjusted(theirs);
  await shot(page, testInfo, "adjusted-member-from-the-box");
  await click(theirs.getByRole("button", { name: "Cancel" }));
  await expectNoDialog(page);
  // And picked again in "Adjust a member", after someone who isn't adjusted
  // and with nothing typed: the dialog brings up what they have.
  const clear = () => click(dialog.getByRole("button", { name: /^Clear / }));
  await openAdjust();
  await pick(w.b.lastName);
  await clear();
  await pick(w.a.lastName);
  await expectAdjusted(dialog);
  await shot(page, testInfo, "adjusted-member-picked-again");
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expectNoDialog(page);
  // Editing what an adjusted member has doesn't carry it to someone else: both
  // fields start empty, so nobody's amount or reason is saved on another member.
  await openAdjust();
  await pick(w.a.lastName);
  await expectAdjusted(dialog);
  await dialog.getByLabel("Reason").fill("Edited reason");
  await clear();
  await pick(w.b.lastName);
  await expect(
    dialog.getByText(`Required now: 15h, from ${w.base}.`, { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Required this term")).toHaveValue("");
  await expect(dialog.getByLabel("Reason")).toHaveValue("");
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expectNoDialog(page);
  // What's been typed into empty fields stays when the choice changes, to an
  // adjusted member and on to a third.
  await openAdjust();
  await pick(w.b.lastName);
  await dialog.getByLabel("Required this term").fill("2h");
  await dialog.getByLabel("Reason").fill("Typed first");
  await clear();
  await pick(w.a.lastName);
  await expect(dialog.getByText(without, { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Required this term")).toHaveValue("2h");
  await expect(dialog.getByLabel("Reason")).toHaveValue("Typed first");
  await clear();
  await pick(w.c.lastName);
  await expect(dialog.getByLabel("Required this term")).toHaveValue("2h");
  await expect(dialog.getByLabel("Reason")).toHaveValue("Typed first");
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expectNoDialog(page);

  // The member's own page for it shows the adjusted amount, and it can be removed.
  await page.goto(`/requirements/${id}/members/${w.a.id}`);
  await expect(
    page.getByText("Adjusted to").filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByText("1h 30m").filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(reason).filter({ visible: true })).toBeVisible();
  await click(control(page, "Change adjustment").first());
  const again = page.getByRole("dialog");
  await expectAdjusted(again);
  await click(again.getByRole("button", { name: "Remove adjustment" }));
  await expect(
    page.getByText(
      new RegExp(`Adjustment removed\\. .*${w.a.lastName} owes 15h again\\.`),
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Adjusted to").filter({ visible: true }),
  ).toHaveCount(0);
});

test('Confirm that on a phone, a saved adjustment\'s message that would cover "Adjust a member" leaves the button just above it, with reduced motion too', async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "The message comes up over the page on phones.");
  // A short phone, so the page is long enough to scroll the button down to
  // where the message comes up.
  await page.setViewportSize({ width: 390, height: 667 });
  await signIn(context, SEEDED.exec);
  test.slow();
  const w = await chapter();
  await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  await requiredAmountsTab(page);
  const dialog = page.getByRole("dialog", { name: "Adjust a member" });
  const opener = page
    .getByRole("button", { name: "Adjust a member" })
    .filter({ visible: true });
  const tabBar = page.getByRole("navigation", { name: "Main pages" });
  const toasts = page.locator("[data-sonner-toast]");
  const save = async (amount: string) => {
    await click(opener);
    await expect(dialog).toBeVisible();
    await pickMember(page, dialog, w.a.lastName);
    await dialog.getByLabel("Required this term").fill(amount);
    await dialog.getByLabel("Reason").fill("Studying abroad");
    await click(dialog.getByRole("button", { name: "Save adjustment" }));
    const saved = page.getByText(
      new RegExp(`Saved\\. .*${w.a.lastName} owes ${amount}\\.`),
    );
    await expect(saved).toBeVisible();
    return toasts.filter({ has: saved });
  };
  const gone = async () => {
    await page.mouse.move(0, 0);
    await expect(toasts).toHaveCount(0, { timeout: 10_000 });
  };
  // The first save puts them in the list. Saving them again leaves the list,
  // and so the button under it, where it was.
  await save("1h");
  await gone();

  for (const [amount, reducedMotion] of [
    ["2h", "no-preference"],
    ["3h", "reduce"],
  ] as const) {
    await page.emulateMedia({ reducedMotion });
    // The button goes just above the tab bar, where the message comes up: 8px
    // above it, since at the end of this page it sits 12px above and the page
    // can scroll no further, so anything lower is always within reach.
    const barTop = (await tabBar.boundingBox())!.y;
    const bottom = async () => {
      const at = (await opener.boundingBox())!;
      return at.y + at.height;
    };
    await opener.evaluate(
      (el, to) =>
        window.scrollBy({
          top: el.getBoundingClientRect().bottom - to,
          behavior: "instant",
        }),
      barTop - 8,
    );
    await expect
      .poll(async () => Math.abs((await bottom()) - (barTop - 8)))
      .toBeLessThanOrEqual(1);
    const start = (await opener.boundingBox())!;

    const message = await save(amount);
    await expect(opener).toBeFocused();
    await expect
      .poll(
        async () => {
          const room = await roomAboveMessage(opener, message);
          return room >= 7 && room <= 9 ? "8px above" : room;
        },
        { timeout: 3500 },
      )
      .toBe("8px above");
    // Where the button started, the message would have been over it.
    const box = (await message.boundingBox())!;
    expect(start.y + start.height).toBeGreaterThan(box.y);
    expect(start.y).toBeLessThan(box.y + box.height);
    await shot(page, testInfo, `adjust-button-above-message-${reducedMotion}`);
    await gone();
  }
});

test("Confirm a reason is required to adjust a member, and Escape over a typed amount asks before discarding it", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  await page.goto(`/requirements/${id}/members/${w.a.id}`);
  const open = () => click(control(page, "Adjust for this member").first());
  await open();
  const dialog = page.getByRole("dialog");
  const required = dialog.getByLabel("Required this term");

  await required.fill("8");
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(required).toBeFocused();
  await expect(required).toHaveValue(/^8/);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await open();
  await expect(required).toHaveValue("");

  await required.fill("8");
  await click(dialog.getByRole("button", { name: "Save adjustment" }));
  await expect(dialog.getByText(/Say why/)).toBeVisible();
  await expect(dialog).toBeVisible();
});

test("Confirm the member who was adjusted can't open the officer's pages and is never sent the reason", async ({
  browser,
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  const reason = `Private reason ${w.t}`;
  await page.goto(`/requirements/${id}/members/${w.a.id}`);
  await click(control(page, "Adjust for this member").first());
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Required this term").fill("8");
  await dialog.getByLabel("Reason").fill(reason);
  await click(dialog.getByRole("button", { name: "Save adjustment" }));
  await expect(page.getByText(/^Saved\./)).toBeVisible();

  const member = await makeMember({
    lastName: `Adjusted${memberTag()}`,
    signIn: true,
    typeId: w.baseId,
  });
  const other = await browser.newContext();
  await signIn(other, member.email);
  for (const path of [
    `/requirements/${id}`,
    `/requirements/${id}/members/${w.a.id}`,
    `/requirements/${id}/members/${member.id}`,
  ]) {
    const res = await other.request.get(path);
    expect([403, 404], path).toContain(res.status());
    expect(await res.text(), path).not.toContain(reason);
  }
  await other.close();
});

// The clock can't be pinned here, so the amounts read the same on almost any
// day of the term: nothing done is behind, 2h meets 1h, and 2h is far short of
// what 5000h asks by any day but the term's first minutes.
test("Confirm saving new required amounts says how many more or fewer will be behind, and nothing about it when that doesn't change", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const w = await chapter();
  const name = `Service ${w.t}`;
  const id = await makeRequirement(page, name, { [w.base]: "1" });
  await getDb().insert(credits).values({
    requirementId: id,
    termId: THIS_TERM,
    memberId: w.a.id,
    amount: 120,
  });
  const change = async (amount: string) => {
    await page.goto(`/requirements/${id}/edit`);
    await page.getByLabel(w.base, { exact: true }).fill(amount);
    await click(page.getByRole("button", { name: "Save changes" }));
    return page.getByRole("dialog", { name: "Save new required amounts?" });
  };
  const owe = `This changes what 3 members owe for ${name} this term.`;

  let dialog = await change("1h 30m");
  await expect(dialog.getByText(`${owe} Nobody is notified.`)).toBeVisible();

  dialog = await change("5000");
  await expect(
    dialog.getByText(`${owe} 1 more will be behind. Nobody is notified.`),
  ).toBeVisible();
  await shot(page, testInfo, "more-will-be-behind");
  await click(dialog.getByRole("button", { name: "Save new amounts" }));
  await expect(page.getByText("Saved.")).toBeVisible();

  dialog = await change("1");
  await expect(
    dialog.getByText(`${owe} 1 fewer will be behind. Nobody is notified.`),
  ).toBeVisible();
});

test("Confirm lowering the cap on outside credit asks first, saying whose counted credit changes and who'll be behind", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, {
    [w.base]: "5000",
  });
  const where = eq(requirements.id, id);
  await getDb().update(requirements).set({ outsideCap: 300_000 }).where(where);
  await getDb().insert(credits).values({
    requirementId: id,
    termId: THIS_TERM,
    memberId: w.a.id,
    amount: 300_000,
  });
  const lower = async () => {
    await page.goto(`/requirements/${id}/edit`);
    await page.getByLabel("Cap on outside credit").fill("2h");
    await click(page.getByRole("button", { name: "Save changes" }));
    return page.getByRole("dialog", { name: "Save the new cap?" });
  };
  const saved = async () =>
    (await getDb().select().from(requirements).where(where))[0]!.outsideCap;

  let dialog = await lower();
  await expect(
    dialog.getByText(
      /The cap goes from 5,?000h to 2h\. That changes what counts for 1 member\. 1 more will be behind\. Nobody is notified\./,
    ),
  ).toBeVisible();
  await shot(page, testInfo, "save-the-new-cap");
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toHaveCount(0);
  expect(await saved()).toBe(300_000);

  dialog = await lower();
  await click(dialog.getByRole("button", { name: "Save new cap" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  expect(await saved()).toBe(120);
});

test("Confirm the confirmation has a row for each changed type somebody has, then one for the types that build on it, and no row for a type nobody has", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const w = await chapter();
  const unused = await makeAccountType(`Unused ${w.t}`);
  const id = await makeRequirement(page, `Service ${w.t}`, {
    [w.base]: "15",
    [unused.name]: "15",
  });

  await page.goto(`/requirements/${id}/edit`);
  await page.getByLabel(w.base, { exact: true }).fill("18");
  await page.getByLabel(unused.name, { exact: true }).fill("20");
  await click(page.getByRole("button", { name: "Save changes" }));
  const dialog = page.getByRole("dialog", {
    name: "Save new required amounts?",
  });

  const rows = dialog.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(`${w.base} 15h → 18h`);
  await expect(rows.nth(0).getByText("2 members")).toBeVisible();
  await expect(rows.nth(1)).toContainText(
    `Types that build on ${w.base} 15h → 18h`,
  );
  await expect(rows.nth(1).getByText("1 member")).toBeVisible();
  await expect(dialog.getByText(unused.name)).toHaveCount(0);
  // Nobody is adjusted, so nothing is said about adjustments.
  await expect(dialog.getByText(/adjusted member/)).toHaveCount(0);
  await shot(page, testInfo, "a-row-for-each-type-and-its-followers");
});

test("Confirm a type changed to 0 reads as met, and lifting the 0 reads from 0 to the new amount", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  const change = async (amount: string) => {
    await page.goto(`/requirements/${id}/edit`);
    await page.getByLabel(w.base, { exact: true }).fill(amount);
    await click(page.getByRole("button", { name: "Save changes" }));
    return page.getByRole("dialog", { name: "Save new required amounts?" });
  };

  let dialog = await change("0");
  await expect(amountRow(dialog, `${w.base} 15h → 0, Met`)).toBeVisible();
  await expect(
    amountRow(dialog, `Types that build on ${w.base} 15h → 0, Met`),
  ).toBeVisible();
  await shot(page, testInfo, "changed-to-zero");
  await click(dialog.getByRole("button", { name: "Save new amounts" }));
  await expect(page.getByText("Saved.")).toBeVisible();

  dialog = await change("15");
  await expect(amountRow(dialog, `${w.base} 0 → 15h`)).toBeVisible();
  await expect(dialog.getByText(/, Met/)).toHaveCount(0);
});

test("Confirm adjusted members aren't counted in the confirmation, which says how many keep their own amount", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const w = await chapter();
  const name = `Service ${w.t}`;
  const id = await makeRequirement(page, name, { [w.base]: "15" });
  const adjust = (memberId: string) =>
    getDb().insert(requirementOverrides).values({
      requirementId: id,
      termId: THIS_TERM,
      memberId,
      amount: 480,
      reason: "Studying abroad",
    });
  const change = async () => {
    await page.goto(`/requirements/${id}/edit`);
    await page.getByLabel(w.base, { exact: true }).fill("18");
    await click(page.getByRole("button", { name: "Save changes" }));
    return page.getByRole("dialog", { name: "Save new required amounts?" });
  };

  await adjust(w.a.id);
  let dialog = await change();
  await expect(
    dialog.getByText(`This changes what 2 members owe for ${name} this term.`),
  ).toBeVisible();
  await expect(
    amountRow(dialog, `${w.base} 15h → 18h`).getByText("1 member", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dialog.getByText("1 adjusted member keeps their own amount."),
  ).toBeVisible();
  await shot(page, testInfo, "one-adjusted-member");

  // The second is in the type that builds on the changed one.
  await adjust(w.c.id);
  dialog = await change();
  await expect(
    dialog.getByText("2 adjusted members keep their own amount."),
  ).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
});

test("Confirm one member's amount for a requirement underlines the requirement's name in the line with its term", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  // Shorter than the term's name beside it, so axe compares the two.
  const name = `R${w.t.slice(0, 5)}`;
  const id = await makeRequirement(page, name, { [w.base]: "15" });
  await page.goto(`/requirements/${id}/members/${w.a.id}`);
  await expectUnderlined(
    page,
    MAIN(page).getByRole("link", { name, exact: true }),
  );
});

/** A requirement that has this cap and 5000h of credit added by hand for one member. */
async function handCredited(page: Page, outsideCap: number | null) {
  const w = await chapter();
  const name = `Service ${w.t}`;
  const id = await makeRequirement(page, name, { [w.base]: "5000" });
  await getDb()
    .update(requirements)
    .set({ outsideCap })
    .where(eq(requirements.id, id));
  await getDb()
    .insert(credits)
    .values({
      requirementId: id,
      termId: THIS_TERM,
      memberId: w.a.id,
      amount: 5000 * 60,
    });
  const change = async (cap: string, amount?: string) => {
    await page.goto(`/requirements/${id}/edit`);
    await page.getByLabel("Cap on outside credit").fill(cap);
    if (amount) await page.getByLabel(w.base, { exact: true }).fill(amount);
    await click(page.getByRole("button", { name: "Save changes" }));
  };
  return { ...w, name, id, change };
}

test("Confirm a first cap asks, saying that until now all credit added by hand counted", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const r = await handCredited(page, null);

  await r.change("2h");
  const dialog = page.getByRole("dialog", { name: "Save the new cap?" });
  await expect(
    dialog.getByText(
      "Credit added by hand will count up to 2h a member. Until now it all counted. That changes what counts for 1 member. 1 more will be behind. Nobody is notified.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "a-first-cap");
  await click(dialog.getByRole("button", { name: "Save new cap" }));
  await expect(page.getByText("Saved.")).toBeVisible();
});

test("Confirm removing the cap asks to save without one, saying that all credit added by hand will count", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const r = await handCredited(page, 120);

  await r.change("");
  const dialog = page.getByRole("dialog", { name: "Save without a cap?" });
  await expect(
    dialog.getByText(
      "All credit added by hand will count, not only the first 2h. That changes what counts for 1 member. 1 fewer will be behind. Nobody is notified.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "save-without-a-cap");
  await click(dialog.getByRole("button", { name: "Save without a cap" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  const [saved] = await getDb()
    .select({ cap: requirements.outsideCap })
    .from(requirements)
    .where(eq(requirements.id, r.id));
  expect(saved!.cap).toBeNull();
});

test("Confirm a cap changed along with required amounts is asked about with the amounts, after the first sentence", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const r = await handCredited(page, null);

  await r.change("2h", "4999");
  const dialog = page.getByRole("dialog", {
    name: "Save new required amounts?",
  });
  await expect(
    dialog.getByText(
      `This changes what 3 members owe for ${r.name} this term. Credit added by hand will count up to 2h a member. Until now it all counted. That changes what counts for 1 member. 1 more will be behind. Nobody is notified.`,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Save new amounts" }),
  ).toBeVisible();
  await shot(page, testInfo, "a-cap-with-new-amounts");
});

test("Confirm changing how a requirement is counted says which adjustments are removed and why", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  test.slow();
  const w = await chapter();
  const id = await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });
  for (const member of [w.a, w.b, w.c]) {
    await getDb().insert(requirementOverrides).values({
      requirementId: id,
      termId: THIS_TERM,
      memberId: member.id,
      amount: 480,
      reason: "Studying abroad",
    });
  }

  await page.goto(`/requirements/${id}/edit`);
  await choose(page, "How it's counted", "A count");
  await page.getByLabel(w.base, { exact: true }).fill("6");
  await click(page.getByRole("button", { name: "Save changes" }));
  const dialog = page.getByRole("dialog", {
    name: "Save new required amounts?",
  });
  await expect(
    dialog.getByText(
      "Adjustments for one member are removed, because they were in hours.",
    ),
  ).toBeVisible();
  await expect(
    amountRow(dialog, "Adjustments removed").getByText("3 members", {
      exact: true,
    }),
  ).toBeVisible();
  await shot(page, testInfo, "adjustments-removed");
});
