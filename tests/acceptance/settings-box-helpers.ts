// A Settings group that is one box of rows: the page names it once, the box
// keeps that name for screen readers, and its add button is on the group's
// heading line, or under the box where that line isn't shown.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { control } from "./shell-helpers";

const main = (page: Page) => page.getByRole("main");

/** The group's box, found by its name, with no title or count of its own. */
export async function expectBoxTitledOnce(page: Page, name: string) {
  const box = main(page).getByRole("region", { name, exact: true });
  await expect(box).toBeVisible();
  // Once on the whole page: the group's heading beside the menu, or a phone's
  // title.
  await expect(
    main(page).getByRole("heading", { name, exact: true }),
  ).toHaveCount(1);
  await expect(
    box.getByRole("heading", { name: new RegExp(`^${name}`) }),
  ).toHaveCount(0);
  // It starts with its rows, not with a title or a count.
  await expect(box).not.toHaveText(new RegExp(`^\\s*(${name}|\\d)`), {
    useInnerText: true,
  });
  return box;
}

const shownButton = (page: Page, label: string) =>
  control(main(page), label).filter({ visible: true });

const rect = async (part: Locator) => (await part.boundingBox())!;

export async function expectAddOnHeadingLine(
  page: Page,
  box: Locator,
  group: string,
  label: string,
) {
  const heading = main(page).getByRole("heading", {
    name: group,
    exact: true,
    level: 2,
  });
  await expect(heading).toBeVisible();
  const add = shownButton(page, label);
  await expect(add).toHaveCount(1);
  await expect
    .poll(async () => {
      const [a, h, b] = [await rect(add), await rect(heading), await rect(box)];
      return {
        onTheHeadingLine: a.y < h.y + h.height && a.y + a.height > h.y,
        atItsRightEnd: Math.abs(a.x + a.width - (b.x + b.width)) <= 1,
        aboveTheBox: a.y + a.height <= b.y + 1,
      };
    })
    .toEqual({
      onTheHeadingLine: true,
      atItsRightEnd: true,
      aboveTheBox: true,
    });
}

export async function expectAddUnderBox(
  page: Page,
  box: Locator,
  group: string,
  label: string,
) {
  await expect(
    main(page).getByRole("heading", { name: group, exact: true, level: 2 }),
  ).toBeHidden();
  const add = shownButton(page, label);
  await expect(add).toHaveCount(1);
  await expect
    .poll(async () => {
      const [a, b] = [await rect(add), await rect(box)];
      return {
        underTheBox: a.y >= b.y + b.height - 1,
        fullWidth: Math.abs(a.x - b.x) <= 1 && Math.abs(a.width - b.width) <= 1,
      };
    })
    .toEqual({ underTheBox: true, fullWidth: true });
}
