// A form on a phone has a bar of actions fixed over its foot. When saving puts
// focus on a wrong field, the field and why it's wrong both have to be clear of
// that bar. Each of these opens a form that is already signed in to, saves it
// wrong and measures where it ends up.
import type { Locator, Page } from "@playwright/test";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { execMemberId } from "./events-helpers";
import { makeAccountType, makeMember, tag } from "./roster-helpers";
import { click } from "./shell-helpers";

/** Called once the form has opened, to enlarge its text say. */
type Opened = (page: Page) => Promise<void>;

const asItIs: Opened = async () => {};

const sql = async <T = { id: string }>(text: string, values: unknown[] = []) =>
  (await getDb().$client.query(text, values)).rows as T[];

export async function requirement(name = `Kept ${tag()}`) {
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name, kind: "hours" },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id;
  return { id, name, path: `/requirements/${id}` };
}

/** Credit added by hand, so how it's counted can't change. */
export async function requirementWithCredit() {
  const made = await requirement();
  const member = await makeMember({ lastName: `Credit${tag()}` });
  await sql(
    `insert into credits (requirement_id, term_id, member_id, amount)
       select requirement_id, term_id, $2, 60 from requirement_terms
        where requirement_id = $1`,
    [made.id, member.id],
  );
  return made;
}

/** Picks from a native select, or from a button that opens a list. */
export async function chooseOption(field: Locator, option: string) {
  if ((await field.evaluate((el) => el.tagName)) === "SELECT") {
    await field.selectOption({ label: option });
    return;
  }
  await click(field);
  await field
    .page()
    .getByRole("option", { name: new RegExp(`^${option}`) })
    .click();
}

export const chooseKind = (page: Page, option: string) =>
  chooseOption(page.getByLabel("How it's counted", { exact: true }), option);

/** Where the highest bar fixed at the foot of the screen starts. */
const barTop = (page: Page) =>
  page.evaluate(() => {
    const tops = [...document.querySelectorAll("[data-bottom-bar], nav")]
      .filter((el) => getComputedStyle(el).position === "fixed")
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.height > 0 && box.top > window.innerHeight / 3)
      .map((box) => box.top);
    return Math.min(window.innerHeight, ...tops);
  });

const edges = (target: Locator) =>
  target.evaluate((el) => {
    const { top, bottom } = el.getBoundingClientRect();
    return { top, bottom };
  });

/**
 * Scrolls until the field ends right where the bar starts: all of it shows, so
 * focusing it scrolls nothing by itself, and whatever is under it is covered.
 * A field too near the top to be scrolled down that far gets a shorter window,
 * which brings the bar up to it.
 */
export async function putJustAboveBar(page: Page, field: Locator) {
  await expect(field).toBeVisible();
  const room = async () => (await barTop(page)) - (await edges(field)).bottom;
  await page.evaluate((y) => window.scrollBy(0, y), 1 - (await room()));
  const spare = await room();
  if (spare >= 3) {
    const { width, height } = page.viewportSize()!;
    await page.setViewportSize({
      width,
      height: height - Math.floor(spare - 1),
    });
    await page.evaluate((y) => window.scrollBy(0, y), 1 - (await room()));
  }
  const gap = await room();
  expect(gap, "set-up: the field ends right above the bar").toBeGreaterThan(-1);
  expect(gap, "set-up: the field ends right above the bar").toBeLessThan(3);
}

export const scrollToTheEnd = (page: Page) =>
  page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );

export async function expectClearOfBar(
  page: Page,
  field: Locator,
  error: Locator,
) {
  await expect(field).toBeFocused();
  await expect(error).toBeVisible();
  await expect(async () => {
    const top = await barTop(page);
    const appBar = await page.evaluate(() => {
      const bar = document.querySelector("[data-app-bar]");
      return Math.max(0, bar?.getBoundingClientRect().bottom ?? 0);
    });
    const at = await edges(field);
    expect(at.top, "the field is below the app bar").toBeGreaterThanOrEqual(
      appBar - 1,
    );
    expect(at.bottom, "the field is above the bar").toBeLessThanOrEqual(
      top + 1,
    );
    expect(
      (await edges(error)).bottom,
      "the field's error is above the bar",
    ).toBeLessThanOrEqual(top + 1);
  }).toPass({ timeout: 5000 });
}

export const saveButton = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).filter({ visible: true });

/** The app bar's height with one line in it at 200%, its border aside. */
const ONE_LINE_AT_200 = 112;

/** Fails unless the app bar holds more than one line, as with a name that wraps. */
async function expectTallAppBar(page: Page) {
  await expect(async () => {
    const { height, border } = await page
      .locator("[data-app-bar]")
      .first()
      .evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        border: parseFloat(getComputedStyle(el).borderBottomWidth),
      }));
    expect(
      height,
      "set-up: the app bar is taller than with one line",
    ).toBeGreaterThan(ONE_LINE_AT_200 + border + 1);
  }).toPass({ timeout: 5000 });
}

/**
 * A wrong required amount, which the form catches before it sends anything.
 * The requirement's name is long, so that with enlarged text the back link
 * wraps and the app bar is taller, whatever the computer's fonts.
 */
export async function expectWrongAmountClear(
  page: Page,
  opened: Opened = asItIs,
) {
  // Enough account types that the last one's row is well down the form.
  for (let i = 0; i < 4; i++) await makeAccountType(`Row ${tag()}`);
  const r = await requirement(
    `Hours with a name long enough to wrap the back link ${tag()}`,
  );
  await page.goto(`${r.path}/edit`);
  await opened(page);
  // Anything done on opening here is enlarging the text to 200%.
  if (opened !== asItIs) await expectTallAppBar(page);
  const amount = page.locator('input[id^="target-"]').last();
  await amount.fill("1:75");
  const id = await amount.getAttribute("id");
  await putJustAboveBar(page, amount);
  await click(saveButton(page, "Save changes"));

  await expectClearOfBar(page, amount, page.locator(`[id="${id}-error"]`));
}

/** A change of counting that the server refuses, saved from the form's end. */
export async function expectRefusedKindClear(
  page: Page,
  opened: Opened = asItIs,
) {
  const r = await requirementWithCredit();
  await page.goto(`${r.path}/edit`);
  await opened(page);
  await click(saveButton(page, "Add a part"));
  await page.getByLabel("Part 1", { exact: true }).fill("Campus");
  await chooseKind(page, "A count");
  await scrollToTheEnd(page);
  await click(saveButton(page, "Save changes"));

  const why = page.getByText(/how it's counted can't change/i);
  const ask = page.getByRole("dialog", { name: /Save new required amounts/ });
  await expect(ask.or(why).first()).toBeVisible();
  if (await ask.isVisible()) {
    await click(ask.getByRole("button", { name: /^Save/ }));
  }

  await expectClearOfBar(
    page,
    page.getByLabel("How it's counted", { exact: true }),
    why,
  );
}

/** A new store item whose last size has a price of nothing. */
export async function expectWrongPriceClear(
  page: Page,
  opened: Opened = asItIs,
) {
  await page.goto("/store/new");
  await opened(page);
  await page.getByLabel("Name", { exact: true }).fill(`Scarf ${tag()}`);
  const sizes = ["XS", "S", "M", "L", "XL", "XXL"];
  for (const [i, size] of sizes.entries()) {
    if (i > 0) await click(saveButton(page, "Add size"));
    await page.getByLabel("Size", { exact: true }).nth(i).fill(size);
    await page.getByLabel("Price", { exact: true }).nth(i).fill("10.00");
  }
  const last = sizes.length - 1;
  const price = page.getByLabel("Price", { exact: true }).nth(last);
  await price.fill("0");
  await putJustAboveBar(page, price);
  await click(saveButton(page, "Create item"));

  await expectClearOfBar(page, price, page.locator(`#size-${last}-error`));
}
