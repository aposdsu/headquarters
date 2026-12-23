// The invitation list's "Not sent" filter with nothing in it, or one row left.
// It runs alone, and first clears the unsent invitations other tests left.
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  invitationRow,
  invitationRows,
  makeAccountType,
  seedInvitation,
  makeInviter,
  openInvitations,
  showOnly,
  tag,
} from "./invitations-helpers";
import { needsDatabase } from "./shell-helpers";

needsDatabase();

test.beforeEach(async () => {
  if (!process.env.DATABASE_URL) return;
  // One that wasn't sent has a link that ended by the time it was due.
  await getDb().$client.query(
    "delete from invitations where expires_at <= sent_at",
  );
});

test("Confirm the Not sent filter with nothing in it says every invitation went out", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Inviter${t}`);
  // With no invitations at all the page has no list to filter, so one went out.
  const type = await makeAccountType(`Invitee${t}`);
  await seedInvitation(officer, { lastName: `Went${t}`, typeId: type.id });
  await signIn(context, officer.email);
  await openInvitations(page);
  await showOnly(page, /^Not sent \(0\)/);
  await expect(page.getByText("Every invitation went out.")).toBeVisible();
  await expect(invitationRows(page)).toHaveCount(0);
});

for (const [how, from] of [
  ["its Resend button", "button"],
  ["its menu", "menu"],
] as const) {
  test(`Confirm resending the last Not sent invitation by keyboard from ${how} moves focus to the Show select`, async ({
    context,
    page,
  }) => {
    const t = tag();
    const officer = await makeInviter(`Inviter${t}`);
    const type = await makeAccountType(`Invitee${t}`);
    const person = await seedInvitation(officer, {
      lastName: `Only${t}`,
      typeId: type.id,
    });
    await getDb().$client.query(
      "update invitations set expires_at = sent_at where member_id = $1",
      [person.memberId],
    );
    await signIn(context, officer.email);
    await openInvitations(page);
    await showOnly(page, /^Not sent \(1\)/);

    const row = invitationRow(page, person.name);
    if (from === "button") {
      await row.getByRole("button", { name: "Resend", exact: true }).focus();
    } else {
      await row
        .getByRole("button", { name: `More for ${person.name}` })
        .focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Resend invitation" }).focus();
    }
    await page.keyboard.press("Enter");

    await expect(row).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /^Show/ })).toBeFocused();
  });
}
