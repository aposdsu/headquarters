import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { askToCancel, NONE, ONE, recordsOf } from "./cancel-invitation-helpers";
import {
  grantOnly,
  invitationId,
  invitationRow,
  makeAccountType,
  makeInviter,
  openInvitations,
  seedInvitation,
  tag,
} from "./invitations-helpers";
import { test } from "./sending-account-helpers";
import { expectHydrated } from "./people-import-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

// An officer cancelling a waiting invitation, from the menu to the audit log.
// It runs alone because it reads the Invitations tab's count, which every
// other spec that invites someone changes.

needsDatabase();
test.use({ everyTestNeedsEmail: true });

// Both sizes: the invitations list and the audit log are laid out differently on
// a phone, and an audit entry opens in a dialog there and a side panel wider.
test(
  "Confirm an officer cancels a waiting invitation from its menu: Keep invitation leaves it, Cancel invitation removes the row and lowers the count, the link stops working and the audit log lists it",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const type = await makeAccountType(`Invitee${t}`);
    const officer = await makeInviter(`Inviter${t}`);
    await grantOnly(officer.id, "see-the-audit-log");
    const person = await seedInvitation(officer, {
      lastName: `Mistake${t}`,
      typeId: type.id,
    });
    const id = await invitationId(person.memberId);
    const { rows } = await getDb().$client.query<{ token: string }>(
      "select payload->>'token' as token from outbox where payload->>'invitationId' = $1",
      [id],
    );
    const token = rows[0]!.token;

    await signIn(context, officer.email);
    await openInvitations(page);
    const tab = page.getByRole("tab", { name: /^Invitations/ });
    const count = async () => Number(/\d+/.exec(await tab.innerText())![0]);
    const before = await count();
    const row = invitationRow(page, person.name);

    let dialog = await askToCancel(page, row, person.name);
    await expect(
      dialog.getByText(
        "Their link stops working, and the record made for them is deleted. You can invite them again later.",
        { exact: true },
      ),
    ).toBeVisible();
    await shot(page, testInfo, "cancel-invitation-dialog");
    await click(dialog.getByRole("button", { name: "Keep invitation" }));
    await expect(dialog).toBeHidden();
    await expect(row).toBeVisible();
    expect(await recordsOf(person.memberId)).toEqual(ONE);

    dialog = await askToCancel(page, row, person.name);
    await click(dialog.getByRole("button", { name: "Cancel invitation" }));
    await expect(page.getByText("Invitation cancelled.")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);
    await expect.poll(count).toBe(before - 1);
    await shot(page, testInfo, "invitation-cancelled");
    expect(await recordsOf(person.memberId)).toEqual(NONE);

    await page.goto(`/admin/audit?person=${officer.id}`);
    const main = page.getByRole("main");
    await expectHydrated(main.getByRole("searchbox", { name: "Search" }));
    // A phone reads a row each; a wider screen reads the table's columns.
    const title = `Deleted ${person.name}: Invitation`;
    let entry;
    if (isPhone(page)) {
      entry = main
        .getByRole("listitem")
        .filter({ hasText: `${person.name}: Invitation` });
      await expect(entry.getByText("Deleted", { exact: true })).toBeVisible();
    } else {
      const table = main.getByRole("table").first();
      entry = table
        .getByRole("row")
        .filter({ hasText: person.name })
        .filter({ hasText: "Deleted" });
      await expect(entry).toHaveCount(1);
      const heads = (await table.getByRole("columnheader").allInnerTexts()).map(
        (h) => h.trim(),
      );
      for (const [column, words] of [
        ["Action", "Deleted"],
        ["Record", person.name],
        ["Field", "Invitation"],
        ["Before", ""],
        ["After", ""],
      ] as const) {
        expect(heads, "the table's columns").toContain(column);
        await expect(
          entry.getByRole("cell").nth(heads.indexOf(column)),
          `the ${column} column`,
        ).toHaveText(words);
      }
    }
    await click(
      isPhone(page)
        ? entry.getByRole("button")
        : entry.getByRole("cell").first(),
    );
    const panel = page.getByRole(isPhone(page) ? "dialog" : "complementary", {
      name: title,
      exact: true,
    });
    await expect(
      panel.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByText(`${person.name} (deleted)`, { exact: true }),
    ).toBeVisible();
    await expect(panel.getByRole("link", { name: person.name })).toHaveCount(0);
    for (const label of ["Before", "After"]) {
      await expect(panel.getByText(label, { exact: true })).toHaveCount(0);
    }
    await shot(page, testInfo, "cancelled-in-audit-log");

    await context.clearCookies();
    await page.goto(`/invite/${token}`);
    await expect(
      page.getByRole("heading", { name: "This invitation has expired" }),
    ).toBeVisible();
  },
);
