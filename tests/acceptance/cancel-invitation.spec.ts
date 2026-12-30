import { randomUUID } from "node:crypto";
import { importPeople } from "../../server/actions/import-people.ts";
import { getDb } from "../../server/db/index.ts";
import { fees, memberFees } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { askToCancel, NONE, ONE, recordsOf } from "./cancel-invitation-helpers";
import {
  invitationRow,
  makeAccountType,
  makeInviter,
  openInvitations,
  seedInvitation,
  tag,
} from "./invitations-helpers";
import { THIS_TERM } from "./roster-helpers";
import { test } from "./sending-account-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

// The other two things the "Cancel invitation?" dialog can say, and a page
// left open on an invitation someone else has cancelled. The officer's whole
// journey is in cancel-invitation.alone.spec.ts.

needsDatabase();
test.use({ everyTestNeedsEmail: true });

test(
  "Confirm cancelling someone imported without an email says the record is deleted with anything imported, and deletes it",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const type = await makeAccountType(`Invitee${t}`);
    const officer = await makeInviter(`Inviter${t}`);
    const memberId = randomUUID();
    const name = `Pat Noemail${t}`;
    const imported = await importPeople(
      getDb(),
      { memberId: officer.id },
      {
        id: randomUUID(),
        rows: [{ id: memberId, name, email: "" }],
        accountTypeId: type.id,
      },
    );
    expect(imported).toMatchObject({ ok: true, data: { imported: 1 } });
    await signIn(context, officer.email);
    await openInvitations(page);

    const row = invitationRow(page, name);
    await expect(row).toBeVisible();
    const dialog = await askToCancel(page, row, name);
    await expect(
      dialog.getByText(
        "The record made for them is deleted, with anything imported. You can invite them again later.",
        { exact: true },
      ),
    ).toBeVisible();
    await shot(page, testInfo, "cancel-without-email");
    await click(dialog.getByRole("button", { name: "Cancel invitation" }));
    await expect(page.getByText("Invitation cancelled.")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);
    expect(await recordsOf(memberId)).toEqual(NONE);
  },
);

test(
  "Confirm cancelling someone who has other records says so inside the dialog and deletes nothing",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const type = await makeAccountType(`Invitee${t}`);
    const officer = await makeInviter(`Inviter${t}`);
    const person = await seedInvitation(officer, {
      lastName: `Owes${t}`,
      typeId: type.id,
    });
    const feeId = randomUUID();
    await getDb()
      .insert(fees)
      .values({ id: feeId, termId: THIS_TERM, name: `Shirt ${t}` });
    await getDb()
      .insert(memberFees)
      .values({ feeId, memberId: person.memberId, cents: 100 });
    await signIn(context, officer.email);
    await openInvitations(page);

    const row = invitationRow(page, person.name);
    const dialog = await askToCancel(page, row, person.name);
    await click(dialog.getByRole("button", { name: "Cancel invitation" }));
    await expect(dialog.getByRole("alert")).toContainText(
      `${person.name} has other records in the app. Ask an admin to remove ${person.firstName} from the chapter.`,
    );
    await shot(page, testInfo, "cancel-refused");
    await click(dialog.getByRole("button", { name: "Keep invitation" }));
    await expect(dialog).toBeHidden();
    await expect(row).toBeVisible();
    expect(await recordsOf(person.memberId)).toEqual(ONE);
  },
);

test(
  "Confirm sending a new email for an invitation someone else cancelled closes the dialog, says it was removed and drops the row",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const type = await makeAccountType(`Invitee${t}`);
    const officer = await makeInviter(`Inviter${t}`);
    const person = await seedInvitation(officer, {
      lastName: `Gone${t}`,
      typeId: type.id,
    });
    await signIn(context, officer.email);
    await openInvitations(page);
    const row = invitationRow(page, person.name);
    await click(row.getByRole("button", { name: `More for ${person.name}` }));
    await click(page.getByRole("menuitem", { name: "Change email" }));
    const dialog = page.getByRole("dialog", {
      name: `Change the email for ${person.name}`,
    });
    await expect(dialog).toBeVisible();
    // Gone after a reload.
    await page.evaluate(() => Object.assign(window, { notReloaded: true }));

    // Another officer cancels it, which deletes the record.
    await getDb().$client.query("delete from members where id = $1", [
      person.memberId,
    ]);
    expect(await recordsOf(person.memberId)).toEqual(NONE);
    await click(dialog.getByRole("button", { name: "Send invitation" }));

    await expect(dialog).toBeHidden();
    await expect(
      page
        .locator("[data-sonner-toast]")
        .filter({ hasText: "This invitation was removed." }),
    ).toBeVisible();
    await expect(row).toHaveCount(0);
    await shot(page, testInfo, "change-email-after-cancel");
    expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);
  },
);
