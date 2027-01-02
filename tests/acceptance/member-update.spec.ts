// Updating members from HQ's own member list, screens: downloading the list,
// the three steps, who gets in, and the Members tab's download. The rules for
// reading a file are in member-update.test.ts. Every test makes its own officer
// and members, so nothing seeded is changed.
//
// Assumed markup (everything is found by role and visible text):
// - /members/update has the step indicator ("Step 1 of 3") and the step's name
//   as its title, a file input on the first step, "Check changes", then tabs
//   "Changes" and "Skipped", "Update N member(s)" and a confirmation dialog;
// - on Membership, "Import" is a button or link, a menu when there are two
//   places to go.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import { openTable, TABLE } from "./officer-table-helpers";
import {
  csv,
  chooseFile,
  csvFile,
  expectEmptyFirstStep,
  expectHydrated,
  expectSameDocument,
  holdPageFetches,
  main,
  markDocument,
  next,
  pressAndAwaitReply,
  pressRenewingSession,
  queuedKindsFor,
} from "./people-import-helpers";
import { makeMember, tag } from "./roster-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const UPDATE = "/members/update";
const NEW_PEOPLE = "New people from a spreadsheet";
const FROM_LIST = "Update members from the member list";
// The whole name, so members called "Importer" something are never matched.
const IMPORT = /^Import$/;

async function officerWith(...permissions: string[]) {
  const officer = await makeMember({
    lastName: `Updater${tag()}`,
    signIn: true,
  });
  for (const p of permissions) await grantOnly(officer.id, p);
  return officer;
}

async function expectStep(page: Page, step: number, title: string) {
  await expect(page.getByText(`Step ${step} of 3`)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: title, level: 1 }),
  ).toBeVisible();
}

async function phoneOf(memberId: string) {
  const { getDb } = await import("../../server/db/index.ts");
  const { rows } = await getDb().$client.query<{ phone: string | null }>(
    "select phone from members where id = $1",
    [memberId],
  );
  return rows[0]!.phone;
}

async function downloadFrom(page: Page, button: string) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(control(main(page), button)),
  ]);
  expect(download.suggestedFilename()).toMatch(
    /^members-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const text = await readFile(await download.path(), "utf8");
  const Papa = (await import("papaparse")).default;
  return Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    skipEmptyLines: true,
  }).data;
}

test("Confirm an officer downloads the member list, imports it changed, sees every change before saving, and the members are updated once they confirm", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const member = await makeMember({ lastName: `Edited${tag()}` });
  const officer = await officerWith("manage-the-roster", "download-csvs");
  await signIn(context, officer.email);

  await page.goto(UPDATE);
  await expectStep(page, 1, "Choose a file");
  const [headings, ...rows] = await downloadFrom(page, "Download member list");
  expect(headings![0]).toBe("App ID");
  const at = (name: string) => headings!.indexOf(name);
  const mine = rows.find((r) => r[at("Name")] === `Pat ${member.lastName}`)!;
  expect(mine, "the member is in the list").toBeTruthy();

  // Only this member's row, so tests running beside this one can't move it.
  const changed = [...mine];
  changed[at("Phone")] = "+1 (619) 555-0142";
  const unknown = mine.map(() => "");
  unknown[at("App ID")] = "00000000-0000-4000-8000-000000000000";
  await page
    .locator('input[type="file"]')
    .setInputFiles(csvFile(csv([headings!, changed, unknown])));
  await next(page, "Check changes");

  await expectStep(page, 2, "Check changes");
  await expect(
    main(page).getByText(
      "Nothing is saved until you update, and the app doesn't keep the file.",
    ),
  ).toBeVisible();
  await expect(main(page).getByText(/1 members? changes?/)).toBeVisible();
  await expect(main(page)).toContainText(`Pat ${member.lastName}`);
  await expect(main(page)).toContainText("+1 (619) 555-0142");
  await shot(page, testInfo, "update members changes");
  await click(page.getByRole("tab", { name: /^Skipped/ }));
  await expect(main(page).getByText("Unknown App ID")).toBeVisible();
  expect(await phoneOf(member.id)).toBeNull();

  await next(page, "Update 1 member");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Update 1 member?");
  expect(await phoneOf(member.id)).toBeNull();
  await click(dialog.getByRole("button", { name: "Update 1 member" }));

  await expect(main(page).getByText("1 member updated")).toBeVisible();
  await expect(control(main(page), "Back to Membership")).toBeVisible();
  await shot(page, testInfo, "update members done");
  expect(await phoneOf(member.id)).toBe("+1 (619) 555-0142");
});

test("Confirm Back pressed on the changes while HQ is fetching the page again returns to choosing a file with the chosen file still there", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember({ lastName: `Returned${tag()}` });
  const officer = await officerWith("manage-the-roster");
  const fileName = `members-${tag()}.csv`;
  await signIn(context, officer.email);
  await page.goto(UPDATE);
  await expectStep(page, 1, "Choose a file");
  await page.locator('input[type="file"]').setInputFiles(
    csvFile(
      csv([
        ["App ID", "Phone"],
        [member.id, "+1 (619) 555-0143"],
      ]),
      fileName,
    ),
  );
  await expect(main(page).getByText(fileName)).toBeVisible();

  await markDocument(page);
  const release = await holdPageFetches(page, UPDATE);
  await pressRenewingSession(page, UPDATE, "Check changes");
  await expectStep(page, 2, "Check changes");
  await next(page, "Back");
  await release();

  await expectStep(page, 1, "Choose a file");
  // The page can still go wrong just after the held fetch is answered, so go
  // round to the server once more: a reloaded page has no file to send.
  await pressAndAwaitReply(page, UPDATE, "Check changes");
  await expectStep(page, 2, "Check changes");
  await expect(main(page)).toContainText("+1 (619) 555-0143");
  await expectSameDocument(page);
  await next(page, "Back");
  await expectStep(page, 1, "Choose a file");
  await expect(main(page).getByText(fileName)).toBeVisible();
  await shot(page, testInfo, "update members file kept");
  expect(await phoneOf(member.id)).toBeNull();
});

test("Confirm Back after an update shows an empty first step, and a second file updated in the same visit sends its invitation too", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  // One member for each file, neither with an email yet, so each new address
  // sets off an invitation.
  const fileFor = async (which: string) => {
    const member = await makeMember({
      lastName: `${which}${tag()}`,
      email: null,
    });
    const name = `${which}-${tag()}.csv`;
    const text = csv([
      ["App ID", "Email"],
      [member.id, `${which}-${tag()}@example.test`],
    ]);
    return { id: member.id, name, file: csvFile(text, name) };
  };
  const first = await fileFor("first");
  const second = await fileFor("second");
  const officer = await officerWith("manage-the-roster", "edit-member-details");
  const updateFrom = async (file: ReturnType<typeof csvFile>) => {
    await chooseFile(page, file);
    await next(page, "Check changes");
    await expectStep(page, 2, "Check changes");
    await next(page, "Update 1 member");
    await click(
      page.getByRole("dialog").getByRole("button", { name: "Update 1 member" }),
    );
    await expect(main(page).getByText("1 member updated")).toBeVisible();
  };
  const expectEmailed = async (id: string) =>
    expect(
      await queuedKindsFor(id),
      "the member's invitation is held, so nothing is queued",
    ).toEqual([]);

  await signIn(context, officer.email);
  await page.goto(UPDATE);
  await expectStep(page, 1, "Choose a file");
  await updateFrom(first.file);
  await expectEmailed(first.id);

  const empty = {
    path: UPDATE,
    steps: 3,
    submit: "Check changes",
    oldFile: first.name,
  };
  await page.goBack();
  await expectEmptyFirstStep(page, empty);
  await shot(page, testInfo, "update members back after done");
  await page.goBack();
  await expectEmptyFirstStep(page, empty);

  await updateFrom(second.file);
  await expectEmailed(second.id);
});

test("Confirm Forward to the changes of an update after a refresh shows the first step, ready for a file", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember({ lastName: `Refreshed${tag()}` });
  const officer = await officerWith("manage-the-roster");
  const fileName = `members-${tag()}.csv`;
  await signIn(context, officer.email);
  await page.goto(UPDATE);
  await expectStep(page, 1, "Choose a file");
  await chooseFile(
    page,
    csvFile(
      csv([
        ["App ID", "Phone"],
        [member.id, "+1 (619) 555-0144"],
      ]),
      fileName,
    ),
  );
  await next(page, "Check changes");
  await expectStep(page, 2, "Check changes");
  await next(page, "Back");
  await expectStep(page, 1, "Choose a file");

  await page.reload();
  await expectStep(page, 1, "Choose a file");
  await expectHydrated(page.getByRole("button", { name: "Check changes" }));
  await page.goForward();
  await expectEmptyFirstStep(page, {
    path: UPDATE,
    steps: 3,
    submit: "Check changes",
    oldFile: fileName,
  });
  await shot(page, testInfo, "update members forward after refresh");
});

test("Confirm Membership's Import asks which kind for someone who may do both", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith(
    "manage-the-roster",
    "invite-and-import-members",
  );
  await signIn(context, officer.email);
  await page.goto(TABLE);

  await click(control(main(page), IMPORT));
  const choice = (name: string) =>
    page
      .getByRole("menuitem", { name })
      .or(page.getByRole("dialog").getByRole("link", { name }))
      .or(page.getByRole("dialog").getByRole("button", { name }));
  await expect(choice(NEW_PEOPLE)).toBeVisible();
  await expect(choice(FROM_LIST)).toBeVisible();
  await shot(page, testInfo, "import menu");
  await click(choice(FROM_LIST));
  await expect(page).toHaveURL(new RegExp(`${UPDATE}$`));
  await expectStep(page, 1, "Choose a file");
});

test("Confirm someone without Manage the roster is refused Update members from the member list", async ({
  context,
  page,
}, testInfo) => {
  const inviter = await officerWith("invite-and-import-members");
  await signIn(context, inviter.email);

  await page.goto(UPDATE);
  await expect(page.getByText("You don't have access.")).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await shot(page, testInfo, "update members refused");

  // With only the other kind of import, the button goes straight there.
  await page.goto(TABLE);
  await click(control(main(page), IMPORT));
  await expect(page).toHaveURL(/\/members\/import$/);
});

test("Confirm the Members tab downloads the members the search shows on tablet and desktop, and phones have no Download CSV there", async ({
  context,
  page,
}, testInfo) => {
  const last = `Listed${tag()}`;
  await makeMember({ lastName: last });
  const officer = await officerWith("manage-the-roster", "download-csvs");
  await signIn(context, officer.email);
  await openTable(page, last);
  await expect(
    main(page).getByRole("link", { name: `Pat ${last}` }),
  ).toBeVisible();

  if (isPhone(page)) {
    await expect(control(main(page), "Download CSV")).toHaveCount(0);
    // There it's on the first step of updating from the member list.
    await page.goto(UPDATE);
    await expect(control(main(page), "Download member list")).toBeVisible();
    return;
  }
  const [headings, ...rows] = await downloadFrom(page, "Download CSV");
  expect(headings!.slice(0, 2)).toEqual(["App ID", "Name"]);
  expect(rows.map((r) => r[1])).toEqual([`Pat ${last}`]);
  await expect(page.getByText(/^Downloaded members-.*\.csv\.$/)).toBeVisible();
  await shot(page, testInfo, "members downloaded");
});

// Its own browser context: the shared page is checked with axe, which can't run
// where scripts are off. Only the two import pages are visited, because the
// Membership page never gets past its loading screen without scripts.
test("Confirm without JavaScript both import pages say importing needs JavaScript", async ({
  browser,
}, testInfo) => {
  const officer = await officerWith(
    "manage-the-roster",
    "invite-and-import-members",
  );
  const context = await browser.newContext({ javaScriptEnabled: false });
  await signIn(context, officer.email);
  const page = await context.newPage();

  for (const path of [UPDATE, "/members/import"]) {
    await page.goto(path);
    // Found by tag: text locators skip everything inside <noscript>.
    // Every signed-in page also carries a note for content that never arrives.
    // It stays off a page that did arrive, so the member reads only one.
    await expect(page.locator("noscript p[data-never-arrived]")).toHaveCSS(
      "display",
      "none",
    );
    const note = page.locator("noscript p").filter({ visible: true });
    await expect(note, "one note").toHaveCount(1);
    await expect(note).toContainText("Importing needs JavaScript.");
  }
  await shot(page, testInfo, "import needs javascript");
  await context.close();
});

async function previewOfNewEmail(
  page: Page,
  member: { id: string },
  tab?: RegExp,
) {
  await page.goto(UPDATE);
  await expectStep(page, 1, "Choose a file");
  await page.locator('input[type="file"]').setInputFiles(
    csvFile(
      csv([
        ["App ID", "Email"],
        [member.id, `new-${tag()}@example.test`],
      ]),
    ),
  );
  await next(page, "Check changes");
  await expectStep(page, 2, "Check changes");
  if (tab) await click(page.getByRole("tab", { name: tab }));
}

test("Confirm the preview of a new sign-in email says Mary Ann signs in with her address when her first name has two words", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember({
    firstName: "Mary Ann",
    lastName: `Twowords${tag()}`,
    signIn: true,
  });
  const officer = await officerWith(
    "manage-the-roster",
    "edit-member-details",
    "force-a-password-reset",
  );
  await signIn(context, officer.email);
  await previewOfNewEmail(page, member);
  // The change list holds each note twice, one per layout, and only one shows.
  await expect(
    main(page)
      .getByText(/Mary Ann signs in with /)
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(
    main(page)
      .getByText(/the email changes once Mary Ann opens it/)
      .filter({ visible: true }),
  ).toBeVisible();
  await shot(page, testInfo, "update members two-word first name");
});

test("Confirm a refusal to change a sign-in email names Mary Ann when her first name has two words", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember({
    firstName: "Mary Ann",
    lastName: `Refused${tag()}`,
    signIn: true,
  });
  const officer = await officerWith("manage-the-roster", "edit-member-details");
  await signIn(context, officer.email);
  await previewOfNewEmail(page, member, /^Skipped/);
  await expect(
    main(page).getByText(
      "Changing Mary Ann's sign-in email needs the permission to force a password reset.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "update members two-word refusal");
});
