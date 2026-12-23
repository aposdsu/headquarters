import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { keepRows } from "./chapter-settings-helpers";
import { expectNoDialog } from "./discard-helpers";
import { atPath, followLinkAway, textbox, typeInto } from "./leaving-helpers";
import { tag } from "./roster-helpers";
import { SEEDED, click, needsDatabase } from "./shell-helpers";
import { asksBeforeLeaving } from "./sign-out-helpers";

// Leaving a form after saving a setting the whole chapter shares, which is why
// these run apart and put it back.

needsDatabase();

test("Confirm Money settings don't ask after a save, and ask again only for a change from what was saved", async ({
  context,
  page,
}) => {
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

    const target = await followLinkAway(page);
    await atPath(page, target);
    await expectNoDialog(page);
  } finally {
    await restore();
  }
});
