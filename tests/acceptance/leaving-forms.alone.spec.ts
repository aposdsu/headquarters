import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { keepRows } from "./chapter-settings-helpers";
import { back, expectNoDialog } from "./discard-helpers";
import {
  atPath,
  followLinkAway,
  leave,
  textbox,
  typeInto,
} from "./leaving-helpers";
import { tag } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase } from "./shell-helpers";
import { asksBeforeLeaving } from "./sign-out-helpers";

// Leaving a form after saving a setting the whole chapter shares, which is why
// these run apart and put it back.

needsDatabase();

test("Confirm Money settings ask only for a change from what was saved, and once left, their link shows what was saved while Back finds the change", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "An officer's form; one width shows it.");
  const restore = await keepRows(["venmoAccount"]);
  try {
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/money");
    const account = textbox(page, "Venmo account");
    const saved = `@saved-${tag()}`;
    await typeInto(account, saved);
    expect(await asksBeforeLeaving(page)).toBe(true);
    await click(
      page
        .getByRole("button", { name: "Save changes", exact: true })
        .filter({ visible: true }),
    );
    await expect(
      page.getByText("Saved.", { exact: true }).first(),
    ).toBeVisible();
    await expect.poll(() => asksBeforeLeaving(page)).toBe(false);

    await typeInto(account, `${saved}-more`);
    expect(await asksBeforeLeaving(page)).toBe(true);
    await account.fill(saved);
    expect(await asksBeforeLeaving(page)).toBe(false);

    const money = "/settings/chapter/money";
    const leaveByLink = async () => {
      await followLinkAway(page, "Settings");
      await leave(page);
      await atPath(page, "/settings");
    };
    await typeInto(account, `${saved}-left`);
    await leaveByLink();
    await back(page);
    await atPath(page, money);
    await expect(account).toHaveValue(`${saved}-left`);

    await leaveByLink();
    await click(
      page.locator(`a[href="${money}"]`).filter({ visible: true }).first(),
    );
    await atPath(page, money);
    await expect(account).toHaveValue(saved);
    expect(await asksBeforeLeaving(page)).toBe(false);
    await followLinkAway(page, "Settings");
    await atPath(page, "/settings");
    await expectNoDialog(page);
  } finally {
    await restore();
  }
});
