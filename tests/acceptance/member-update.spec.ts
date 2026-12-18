import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { importPeople } from "../../server/actions/import-people.ts";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { grantOnly, makeAccountType } from "./invitations-helpers";
import {
  csv,
  csvFile,
  memberWithName,
  queuedKindsFor,
} from "./people-import-helpers";
import { grantRoster, makeMember, tag } from "./roster-helpers";

// Updating members from HQ's own member list: the download carries each
// member's HQ ID, the page reads the file back, lists every change before
// saving and updates only when confirmed. The rules (matching, skipped rows,
// left-out columns, one audit entry, importing twice) are in
// member-update.test.ts; the switched-off server is in
// member-update.switches-off.spec.ts.
//
// Assumed markup: the page /members/update has the heading "Choose a file"
// (step 1), a button "Download member list", a file field labelled "Member
// list" and a button "Check changes". Step 2 has the tabs "Changes" and
// "Skipped", the summary "N members change", a button "Update N members" that
// opens a dialog titled "Update N members?" with a button of the same name.
// Step 3 says "N members updated" and has "Back to Membership". Membership's
// "Import" button opens a menu with "New people from a spreadsheet" and
// "Update members from HQ's list". The Members tab has "Download CSV" on tablet
// and desktop.

needsDatabase();

const UPDATE = "/members/update";
const main = (page: Page) => page.getByRole("main");

/** An officer who can manage the roster, download CSVs, edit details and force resets. */
async function makeUpdater(lastName: string) {
  const officer = await makeMember({ lastName, signIn: true });
  for (const permission of [
    "manage-the-roster",
    "download-csvs",
    "edit-member-details",
    "force-a-password-reset",
    "invite-and-import-members",
  ]) {
    if (permission === "manage-the-roster") await grantRoster(officer.id);
    else await grantOnly(officer.id, permission);
  }
  return officer;
}

/** A member imported without an email, so they have an invitation waiting for one. */
async function makeWithoutEmail(by: { id: string }, lastName: string) {
  const type = await makeAccountType(`Member ${tag()}`);
  const id = randomUUID();
  const r = await importPeople(
    getDb(),
    { memberId: by.id },
    {
      id: randomUUID(),
      rows: [{ id, name: `Nia ${lastName}`, email: "" }],
      accountTypeId: type.id,
    },
  );
  if (!r.ok) throw new Error(`Couldn't import: ${JSON.stringify(r)}`);
  return { id, name: `Nia ${lastName}` };
}

const emailOf = async (id: string) =>
  (
    await getDb().$client.query<{ email: string | null }>(
      "select email from members where id = $1",
      [id],
    )
  ).rows[0]!.email;

const checked = (page: Page) =>
  expect(page.getByRole("button", { name: "Checking…" })).toHaveCount(0, {
    timeout: 30_000,
  });

async function chooseList(page: Page, rows: string[][]) {
  await page
    .getByLabel("Member list")
    .setInputFiles(
      csvFile(csv([["HQ ID", "Name", "Email", "Phone", "Shoe size"], ...rows])),
    );
  await click(page.getByRole("button", { name: "Check changes" }));
  await checked(page);
}

test("Confirm an officer downloads HQ's member list, fixes it in a spreadsheet and imports it back: every change is shown before anything is saved, a person who gains an email is invited, and importing the same file again finds nothing to change", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeUpdater(`Updater${t}`);
  const nia = await makeWithoutEmail(officer, `Nomail${t}`);
  const ben = await makeMember({
    lastName: `Carter${t}`,
    email: `ben-${t}@example.test`,
  });
  const ann = await makeMember({
    firstName: "Ann",
    lastName: `Archer${t}`,
    email: `ann-${t}@example.test`,
  });
  await signIn(context, officer.email);

  await page.goto(UPDATE);
  await expect(
    page.getByRole("heading", { name: "Choose a file", level: 1 }),
  ).toBeVisible();
  const downloading = page.waitForEvent("download");
  await click(page.getByRole("button", { name: "Download member list" }));
  const file = await downloading;
  const text = (await readFile((await file.path())!, "utf8")).replace(/^﻿/, "");
  const [header, ...lines] = text.split(/\r?\n/);
  expect(header!.split(",").slice(0, 2)).toEqual(["HQ ID", "Name"]);
  expect(text, "Ben's row is found by his HQ ID").toContain(ben.id);
  expect(lines.some((l) => l.startsWith(`${nia.id},`))).toBe(true);

  await chooseList(page, [
    [nia.id, nia.name, `nia-${t}@example.test`, "", "9"],
    [ben.id, `Ben Carter${t}`, `ben-${t}@example.test`, "555-0188", ""],
    [randomUUID(), "Nobody Known", "nobody@example.test", "", ""],
    [ann.id, `Pat Archer${t}`, "ann.carter@gmail", "", ""],
  ]);
  await expect(
    page.getByRole("heading", { name: "Check changes", level: 1 }),
  ).toBeVisible();
  await expect(
    main(page).getByText("Nothing is saved until you update", { exact: false }),
  ).toBeVisible();
  await expect(main(page).getByText(/2 members change/)).toBeVisible();
  await expect(main(page).getByText(/2 rows skipped/)).toBeVisible();
  const changes = main(page);
  await expect(changes.getByText(nia.name).first()).toBeVisible();
  await expect(
    changes.getByText(`nia-${t}@example.test`).first(),
  ).toBeVisible();
  await expect(changes.getByText("555-0188").first()).toBeVisible();
  expect(await emailOf(nia.id), "nothing is saved by the preview").toBeNull();
  await shot(page, testInfo, "member-update-changes");

  await click(page.getByRole("tab", { name: /Skipped/ }));
  await expect(main(page).getByText("Unknown HQ ID")).toBeVisible();
  await expect(main(page).getByText("Bad email")).toBeVisible();
  await expect(main(page).getByText("Shoe size")).toBeVisible();
  await expect(main(page).getByText("Columns left out")).toBeVisible();
  await shot(page, testInfo, "member-update-skipped");

  await click(page.getByRole("button", { name: "Update 2 members" }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Update 2 members?" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await emailOf(nia.id), "cancelling saves nothing").toBeNull();
  await click(page.getByRole("button", { name: "Update 2 members" }));
  await click(
    page.getByRole("dialog").getByRole("button", { name: "Update 2 members" }),
  );
  await expect(page.getByText("2 members updated")).toBeVisible({
    timeout: 20_000,
  });
  await shot(page, testInfo, "member-update-done");

  expect(await emailOf(nia.id)).toBe(`nia-${t}@example.test`);
  expect(await emailOf(ann.id), "a bad email changes nothing").toBe(
    `ann-${t}@example.test`,
  );
  expect(
    (await memberWithName("Pat", `Archer${t}`)).length,
    "the file's name is not used",
  ).toBe(0);
  expect(
    (await memberWithName("Ann", `Archer${t}`)).length,
    "Ann keeps her own name",
  ).toBe(1);
  expect(
    (await queuedKindsFor(nia.id)).length,
    "Nia's invitation is queued",
  ).toBeGreaterThan(0);
  await expect(
    page
      .getByRole("link", { name: "Back to Membership" })
      .or(page.getByRole("button", { name: "Back to Membership" })),
  ).toBeVisible();

  // The same file again matches what HQ has now.
  await page.goto(UPDATE);
  await chooseList(page, [
    [nia.id, nia.name, `nia-${t}@example.test`, "", "9"],
    [ben.id, `Ben Carter${t}`, `ben-${t}@example.test`, "555-0188", ""],
  ]);
  await expect(page.getByText("Nothing to change")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Update \d+ members?$/ }),
  ).toHaveCount(0);
});

test("Confirm a changed sign-in email for a member who has already signed in is flagged in the preview with the address they sign in with, and the email stays until they open the link", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeUpdater(`Flagger${t}`);
  const jordan = await makeMember({
    firstName: "Jordan",
    lastName: `Lee${t}`,
    signIn: true,
  });
  await signIn(context, officer.email);
  await page.goto(UPDATE);
  await chooseList(page, [
    [jordan.id, `Jordan Lee${t}`, `jordan-new-${t}@example.test`, "", ""],
  ]);
  await expect(main(page).getByText("Signs in with this")).toBeVisible();
  await expect(
    main(page).getByText(
      new RegExp(`signs in with ${jordan.email.replace(/[.]/g, "\\.")}`, "i"),
    ),
  ).toBeVisible();
  await shot(page, testInfo, "member-update-flag");

  await click(page.getByRole("button", { name: "Update 1 member" }));
  await click(
    page.getByRole("dialog").getByRole("button", { name: "Update 1 member" }),
  );
  await expect(page.getByText("1 member updated")).toBeVisible({
    timeout: 20_000,
  });
  expect(await emailOf(jordan.id)).toBe(jordan.email);
});

test("Confirm a file with no HQ ID column is refused with a message that says to download the member list again", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeUpdater(`Noid${t}`);
  await signIn(context, officer.email);
  await page.goto(UPDATE);
  await page.getByLabel("Member list").setInputFiles(
    csvFile(
      csv([
        ["Name", "Email"],
        ["Someone", "someone@example.test"],
      ]),
    ),
  );
  await click(page.getByRole("button", { name: "Check changes" }));
  await expect(
    page.getByText(
      "This file has no HQ ID column. Download the member list and change that file.",
    ),
  ).toBeVisible();
});

test("Confirm someone without Manage the roster sees the no permission state on the update page, and nothing to download or upload", async ({
  context,
  page,
}) => {
  const t = tag();
  const member = await makeMember({ lastName: `Plain${t}`, signIn: true });
  await grantOnly(member.id, "download-csvs");
  await signIn(context, member.email);
  await page.goto(UPDATE);
  await expect(
    page.getByText(/don.t have permission|No permission/i).first(),
  ).toBeVisible();
  await expect(page.getByLabel("Member list")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Download member list" }),
  ).toHaveCount(0);
});

test("Confirm Membership's Import button is a menu with New people from a spreadsheet and Update members from HQ's list, and the second opens the update page", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeUpdater(`Menu${t}`);
  await signIn(context, officer.email);
  await page.goto("/members/manage");
  await click(page.getByRole("button", { name: "Import" }));
  const item = (name: string) =>
    page
      .getByRole("menuitem", { name })
      .or(page.getByRole("link", { name }))
      .or(page.getByRole("button", { name }))
      .first();
  await expect(item("New people from a spreadsheet")).toBeVisible();
  await expect(item("Update members from HQ's list")).toBeVisible();
  await shot(page, testInfo, "member-update-import-menu");
  await click(item("Update members from HQ's list"));
  await expect(page).toHaveURL(/\/members\/update$/);
  await expect(
    page.getByRole("heading", { name: "Choose a file", level: 1 }),
  ).toBeVisible();
});

test("Confirm the Members tab's Download CSV gives the file HQ ID first on tablet and desktop, and isn't on a phone", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeUpdater(`Table${t}`);
  const ben = await makeMember({
    lastName: `Csv${t}`,
    email: `csv-${t}@example.test`,
  });
  await signIn(context, officer.email);
  await page.goto("/members/manage");
  const button = page.getByRole("button", { name: "Download CSV" });
  if (isPhone(page)) {
    await expect(button).toHaveCount(0);
    return;
  }
  const downloading = page.waitForEvent("download");
  await click(button);
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^members-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = (await readFile((await file.path())!, "utf8")).replace(/^﻿/, "");
  expect(text.split(/\r?\n/)[0]!.split(",")[0]).toBe("HQ ID");
  expect(text).toContain(ben.id);
});
