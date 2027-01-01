// Money › Balances while it loads. Runs apart from the other specs: it holds a
// table that Money reads, so any other test opening Money would hang with it.
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  arrangeDues,
  makeAccountType,
  makeTreasurer,
  tag,
} from "./dues-helpers";
import { lockTable } from "./held-navigation-helpers";
import { needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const main = (page: Page) => page.getByRole("main");

test("Confirm on a phone Balances' loading shape is five list rows with no column header, at the top of the page with the totals under them", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Balance type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  await arrangeDues(treasurer, type.id, "85.00");
  await signIn(context, treasurer.email);
  // Late fees are read for the list and by nothing around it, so the page stays
  // loading while the table is held.
  const held = await lockTable("late_fees");
  try {
    await page.goto("/money", { waitUntil: "commit" });
    const busy = main(page).locator("[aria-busy]").filter({ visible: true });
    await expect(busy).toHaveCount(1);
    // Each row's avatar is a 40px circle.
    const circles = () =>
      busy.evaluate((el) =>
        [...el.querySelectorAll("*")]
          .filter((part) => {
            const box = part.getBoundingClientRect();
            return (
              Math.round(box.width) === 40 &&
              Math.round(box.height) === 40 &&
              parseFloat(getComputedStyle(part).borderTopLeftRadius) >= 20
            );
          })
          .map((part) => part.getBoundingClientRect().top),
      );
    await expect.poll(async () => (await circles()).length).toBe(5);
    const top = (await busy.boundingBox())!.y;
    expect(
      (await circles())[0]! - top,
      "no header above the rows",
    ).toBeLessThan(24);
    const title = (await main(page)
      .getByRole("heading", { level: 1 })
      .boundingBox())!;
    expect(
      top - (title.y + title.height),
      "nothing between the title and the rows",
    ).toBeLessThan(48);
    await shot(page, testInfo, "balances loading on a phone");
  } finally {
    await held.release();
  }
});
