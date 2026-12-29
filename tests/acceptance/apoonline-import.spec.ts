import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  makeAccountType,
  makeInviter,
  makeMember,
  tag,
} from "./invitations-helpers";
import {
  accountTypesOf,
  chooseFile,
  columnSelect,
  csv,
  csvFile,
  expectStep,
  invitationCount,
  main,
  memberWithName,
  next,
  openImport,
  previewRow,
  settledLabel,
  tablesHolding,
} from "./people-import-helpers";
import { makeMember as makeRosterMember } from "./roster-helpers";
import { loseAnswer } from "./lost-answer-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// Importing APOonline's member export through the same import screens: the
// export's columns are recognised without matching by hand, each Account Type
// value in the file is matched to one of HQ's account types, the preview shows
// what each row will do, and the import makes the members. The rules for
// reading a row are in apoonline-import.test.ts; the switched-off server is in
// apoonline-import.switches-off.spec.ts.
//
// Assumed markup, on top of the plain import's: the second step has a heading
// "Account types" with one select per Account Type value in the file, named
// exactly after the value ("Alum", "Active", "System", ...; "No account type"
// for a blank one), offering HQ's account types and "Don't import". Every
// APOonline ID and name below is made up and unique to the test.

needsDatabase();

const HEADERS = [
  "APOonline ID",
  "Full Name",
  "First Name",
  "Preferred First Name",
  "Middle Name",
  "Last Name",
  "Suffix",
  "Maiden Name",
  "National ID Number",
  "Chapter ID Number",
  "Login Email",
  "Contact Email",
  "Phone Number",
  "Birthday",
  "Potential New Member Class",
  "Graduation Class",
  "Home Address Line 1",
  "Home Address Line 2",
  "Home Address City",
  "Home Address State",
  "Home Address Zip Code",
  "Home Address Country",
  "Campus Address Line 1",
  "Campus Address Line 2",
  "Campus Address City",
  "Campus Address State",
  "Campus Address Zip Code",
  "Campus Address Country",
  "Date Registered",
  "Date Last Logged In",
  "Account Type",
  "Nickname",
];

/** The export as APOonline writes it: UTF-8 with a byte-order mark. */
function exportFile(rows: Record<string, string>[]) {
  const text = csv([
    HEADERS,
    ...rows.map((r) => HEADERS.map((h) => r[h] ?? "")),
  ]);
  const file = csvFile(text);
  return {
    ...file,
    buffer: Buffer.concat([Buffer.from("\ufeff"), file.buffer]),
  };
}

const kindSelect = (page: Page, kind: string) =>
  main(page).getByRole("combobox", { name: kind, exact: true });

async function chooseKind(page: Page, kind: string, type: string) {
  const control = kindSelect(page, kind);
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    await control.selectOption({ label: type });
    return;
  }
  // Open it from the keyboard: a short page can't scroll the select clear of
  // the phone's fixed bottom button bar, which would catch a pointer click.
  await control.focus();
  await page.keyboard.press("Enter");
  await click(page.getByRole("option", { name: type, exact: true }));
}

/** The preview is read on the server, which can take a while the first time. */
const checked = (page: Page) =>
  expect(page.getByRole("button", { name: "Checking…" })).toHaveCount(0, {
    timeout: 30_000,
  });

const apoId = () => `ao-${randomBytes(4).toString("hex")}`;

async function apoonlineIdOf(memberId: string) {
  const { getDb } = await import("../../server/db/index.ts");
  const { rows } = await getDb().$client.query<{ apoonline_id: string | null }>(
    "select apoonline_id from members where id = $1",
    [memberId],
  );
  return rows[0]!.apoonline_id;
}

test("Confirm an officer imports an APOonline export: its columns are recognised, each Account Type is matched to an HQ account type, System is left out, people without an email are records nobody contacts, and nothing is duplicated", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Importer${t}`);
  const alumType = await makeAccountType(`Alumni ${t}`);
  const activeType = await makeAccountType(`Importing ${t}`);
  const campus = `1 Campus Row ${t}`;
  const rows = {
    alum: {
      "APOonline ID": apoId(),
      "First Name": "Alma",
      "Last Name": `Alum${t}`,
      "Login Email": "Hidden",
      "Contact Email": "Hidden",
      Nickname: `Al${t}`,
      "Campus Address Line 1": campus,
      "Account Type": "Alum",
    },
    active: {
      "APOonline ID": apoId(),
      "First Name": "Avery",
      "Last Name": `Active${t}`,
      "Login Email": "Hidden",
      "Contact Email": `avery-${t}@example.test`,
      "Account Type": "Active",
    },
    system: {
      "APOonline ID": apoId(),
      "First Name": "System",
      "Last Name": `Account${t}`,
      "Login Email": `system-${t}@example.test`,
      "Account Type": "System",
    },
  };

  await signIn(context, officer.email);
  await openImport(page);
  await chooseFile(page, exportFile(Object.values(rows)));
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");

  // The columns HQ keeps are matched already; campus addresses are not kept.
  for (const column of [
    "APOonline ID",
    "First Name",
    "Last Name",
    "Login Email",
    "Contact Email",
    "Nickname",
    "Date Registered",
    "Date Last Logged In",
  ]) {
    await settledLabel(
      columnSelect(page, column),
      `${column} starts matched`,
    ).not.toMatch(/^(Don't import)?$/);
  }
  await settledLabel(columnSelect(page, "Campus Address Line 1")).toBe(
    "Don't import",
  );

  // One choice per Account Type value in the file.
  await expect(
    page.getByRole("heading", { name: "Account types" }),
  ).toBeVisible();
  for (const kind of ["Alum", "Active", "System"]) {
    await expect(kindSelect(page, kind)).toBeVisible();
  }
  await chooseKind(page, "Alum", alumType.name);
  await chooseKind(page, "Active", activeType.name);
  await shot(page, testInfo, "apoonline-match-columns");
  await next(page, "Preview import");
  await checked(page);

  await expectStep(page, 3, "Check the preview");
  await expect(
    previewRow(page, `Alma Alum${t}`).getByText("No email", { exact: true }),
  ).toBeVisible();
  await expect(
    previewRow(page, `Avery Active${t}`).getByText("Ready", { exact: true }),
  ).toBeVisible();
  await expect(
    previewRow(page, `System Account${t}`).getByText(/Won.t import/),
  ).toBeVisible();
  expect(
    await memberWithName("Alma", `Alum${t}`),
    "nothing saved yet",
  ).toHaveLength(0);
  await shot(page, testInfo, "apoonline-preview");

  await next(page, "Import 2 people");
  await expect(page.getByText("2 people imported")).toBeVisible({
    timeout: 20_000,
  });
  await shot(page, testInfo, "apoonline-imported");

  const [alum] = await memberWithName("Alma", `Alum${t}`);
  const [active] = await memberWithName("Avery", `Active${t}`);
  expect(alum!.email).toBeNull();
  expect(active!.email).toBe(`avery-${t}@example.test`);
  expect(await apoonlineIdOf(alum!.id)).toBe(rows.alum["APOonline ID"]);
  expect(
    (await accountTypesOf(alum!.id)).map((r) => r.account_type_id),
  ).toEqual([alumType.id]);
  expect(
    (await accountTypesOf(active!.id)).map((r) => r.account_type_id),
  ).toEqual([activeType.id]);
  expect(await invitationCount(alum!.id)).toBe(1);
  expect(await memberWithName("System", `Account${t}`)).toHaveLength(0);
  expect(await tablesHolding(campus), "campus addresses aren't kept").toEqual(
    [],
  );
});

test("Confirm importing again after the first import's answer was lost, with a match changed, says the first try went through, counts only what it will do and says whose change wasn't saved", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "An officer's import; one width shows it.");
  const t = tag();
  const officer = await makeInviter(`Retry${t}`);
  const first = await makeAccountType(`Importing ${t}`);
  const instead = await makeAccountType(`Alumni ${t}`);
  const row = (name: string, kind: string) => ({
    "APOonline ID": apoId(),
    "First Name": name,
    "Last Name": `Retry${t}`,
    "Login Email": `${name.toLowerCase()}-${t}@example.test`,
    "Account Type": kind,
  });
  const flash = main(page)
    .getByRole("status")
    .filter({ hasText: "Your first try did go through." });
  const expectFlash = () =>
    expect(flash).toContainText(
      "Your first try did go through. It added 2 people, and importing again won't change them.",
    );
  const green = page.getByRole("button", { name: /^(Import|Update) / });
  const match = async (associate: string, alumnus: string) => {
    await chooseKind(page, "Associate", associate);
    await chooseKind(page, "Alumnus", alumnus);
    await next(page, "Preview import");
    await checked(page);
    await expectStep(page, 3, "Check the preview");
  };
  const back = async () => {
    await click(page.getByRole("button", { name: "Back", exact: true }));
    await expectStep(page, 2, "Match columns");
  };

  await signIn(context, officer.email);
  await openImport(page);
  await chooseFile(
    page,
    exportFile([
      row("Ana", "Associate"),
      row("Ben", "Associate"),
      row("Cal", "Alumnus"),
    ]),
  );
  await next(page, "Match columns");
  await match(first.name, "Don't import");
  await expect(flash).toHaveCount(0);

  // HQ saves them, and the page never hears.
  const answer = await loseAnswer(page, `Retry${t}`);
  await next(page, "Import 2 people");
  await expect.poll(() => answer.lost).toBe(1);
  await expect(green).toBeEnabled();

  // Only what was already made is matched differently: nothing is left to do.
  await back();
  await match(instead.name, "Don't import");
  await expectFlash();
  for (const name of ["Ana", "Ben"]) {
    await expect(
      previewRow(page, `${name} Retry${t}`).getByText("Already in APO App", {
        exact: true,
      }),
    ).toBeVisible();
  }
  await expect(
    main(page).getByRole("link", { name: "See invitations" }),
  ).toBeVisible();
  await expect(green).toHaveCount(0);
  await expect(main(page).getByText(/is saved until you import/)).toHaveCount(
    0,
  );
  await shot(page, testInfo, "import-again-nothing-left");

  // One more person can come in now.
  await back();
  await match(instead.name, instead.name);
  await expectFlash();
  await expect(
    main(page).getByText(
      "Nothing else is saved until you import, and the app doesn't keep the file.",
    ),
  ).toBeVisible();
  await expect(green).toHaveText("Import 1 person");
  await shot(page, testInfo, "import-again-preview");
  await next(page, "Import 1 person");

  await expect(
    page.getByText(
      "Your first try did go through. What you changed after it for 2 people wasn't saved.",
    ),
  ).toBeVisible({ timeout: 20_000 });
  await expect(main(page).getByText("1 person imported")).toBeVisible();
  for (const [name, type] of [
    ["Ana", first],
    ["Ben", first],
    ["Cal", instead],
  ] as const) {
    const [made, again] = await memberWithName(name, `Retry${t}`);
    expect(again, `one ${name}`).toBeUndefined();
    expect(
      (await accountTypesOf(made!.id)).map((r) => r.account_type_id),
    ).toEqual([type.id]);
  }
});

test("Confirm a plain name and email file shows no Account types step, so the APOonline mapping only appears for an APOonline export", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Plain${t}`);
  await signIn(context, officer.email);
  await openImport(page);
  await chooseFile(
    page,
    csvFile(
      csv([
        ["Name", "Email"],
        [`Plain Person${t}`, `plain-${t}@example.test`],
      ]),
    ),
  );
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");
  await expect(
    page.getByRole("heading", { name: "Account types" }),
  ).toHaveCount(0);
});

test("Confirm a person already in APO App with the same APOonline ID shows as Already in APO App in the preview and is not added a second time", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Again${t}`);
  const typeName = (await makeAccountType(`Importing ${t}`)).name;
  const id = apoId();
  const known = await makeMember({ firstName: "Avery", lastName: `Known${t}` });
  const { getDb } = await import("../../server/db/index.ts");
  await getDb().$client.query(
    "update members set apoonline_id = $2 where id = $1",
    [known.id, id],
  );

  await signIn(context, officer.email);
  await openImport(page);
  await chooseFile(
    page,
    exportFile([
      {
        "APOonline ID": id,
        "First Name": "Avery",
        "Last Name": `Known${t}`,
        "Login Email": "Hidden",
        "Account Type": "Active",
      },
    ]),
  );
  await next(page, "Match columns");
  await chooseKind(page, "Active", typeName);
  await next(page, "Preview import");
  await checked(page);
  await expectStep(page, 3, "Check the preview");
  await expect(
    previewRow(page, `Avery Known${t}`).getByText("Already in APO App", {
      exact: true,
    }),
  ).toBeVisible();
  expect(await memberWithName("Avery", `Known${t}`)).toHaveLength(1);
});

test("Confirm a PNM class that names no HQ term shows its warning in the preview, across the row's full width on a phone and in a PNM class column with a wide Result cell on a desktop", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Warned${t}`);
  const typeName = (await makeAccountType(`Importing ${t}`)).name;
  await signIn(context, officer.email);
  await openImport(page);
  await chooseFile(
    page,
    exportFile([
      {
        "APOonline ID": apoId(),
        "First Name": "Wren",
        "Last Name": `Warned${t}`,
        "Contact Email": `wren-${t}@example.test`,
        "Potential New Member Class": "Fall 1987",
        "Account Type": "Active",
      },
    ]),
  );
  await next(page, "Match columns");
  await chooseKind(page, "Active", typeName);
  await next(page, "Preview import");
  await checked(page);
  await expectStep(page, 3, "Check the preview");

  const row = previewRow(page, `Wren Warned${t}`);
  const warning = row.getByText(
    "PNM class \u201cFall 1987\u201d isn't one of the chapter's terms. It's kept as written.",
  );
  await expect(warning).toBeVisible();
  // The warning never changes the label.
  const label = row.getByText("Ready", { exact: true });
  await expect(label).toBeVisible();

  if (isPhone(page)) {
    // A list of rows in a box, so the warning isn't squeezed into a column.
    await expect(main(page).getByRole("table")).toHaveCount(0);
    await expect(row.getByText("Fall 1987 PNM class")).toBeVisible();
    const rowBox = (await row.boundingBox())!;
    const warningBox = (await warning.boundingBox())!;
    const labelBox = (await label.boundingBox())!;
    expect(warningBox.width).toBeGreaterThanOrEqual(rowBox.width * 0.9);
    expect(
      warningBox.y,
      "the warning sits under the Result label, not beside it",
    ).toBeGreaterThanOrEqual(labelBox.y + labelBox.height - 1);
  } else {
    const table = main(page).getByRole("table");
    await expect(
      table.getByRole("columnheader", { name: "PNM class", exact: true }),
    ).toBeVisible();
    await expect(
      row.getByRole("cell", { name: "Fall 1987", exact: true }),
    ).toBeVisible();
    // `has` resolves relative to each cell, so a row-scoped locator can't be
    // reused there; match the cell by the warning's text instead.
    const result = row
      .getByRole("cell")
      .filter({ hasText: "isn't one of the chapter's terms" });
    await expect(result).toHaveCount(1);
    const resultBox = (await result.boundingBox())!;
    expect(Math.round(resultBox.width)).toBeGreaterThanOrEqual(240);
  }
  await shot(page, testInfo, "apoonline-preview-pnm-warning");
});

test("Confirm the preview counts the rows with a name to check and lists them on a To check tab, not rows with another warning, and shows neither when there is nothing to check", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Checker${t}`);
  const typeName = (await makeAccountType(`Active ${t}`)).name;
  await makeRosterMember({ firstName: "Kit", lastName: `Known${t}` });
  // A warning that isn't about a name, so nothing for the officer to check.
  const wren = {
    "APOonline ID": apoId(),
    "First Name": "Wren",
    "Last Name": `Old${t}`,
    "Potential New Member Class": "Fall 1987",
    "Account Type": "Active",
  };
  const kit = {
    "APOonline ID": apoId(),
    "First Name": "Kit",
    "Last Name": `Known${t}`,
    "Account Type": "Active",
  };
  const toPreviewOf = async (rows: Record<string, string>[]) => {
    await openImport(page);
    await chooseFile(page, exportFile(rows));
    await next(page, "Match columns");
    await chooseKind(page, "Active", typeName);
    await next(page, "Preview import");
    await checked(page);
    await expectStep(page, 3, "Check the preview");
  };
  const summary = main(page)
    .getByText(/\d+ ready/)
    .first();
  const tabs = page.getByRole("tab");
  const line = page.getByText(
    "These import too. To leave someone out, delete their row from the file and choose it again.",
  );
  const rowOfWren = previewRow(page, `Wren Old${t}`);
  const rowOfKit = previewRow(page, `Kit Known${t}`);

  await signIn(context, officer.email);
  await toPreviewOf([wren]);
  await expect(rowOfWren).toContainText("isn't one of the chapter's terms");
  await expect(summary).toContainText("1 ready");
  await expect(summary).not.toContainText("to check");
  await expect(tabs).toHaveText([/^All/, /^Ready/, /^Won.t import/]);
  await expect(line).toHaveCount(0);

  await toPreviewOf([wren, kit]);
  await expect(summary).toContainText("2 ready, 1 to check");
  await expect(tabs).toHaveText([
    /^All/,
    /^To check\s*1$/,
    /^Ready/,
    /^Won.t import/,
  ]);
  // It opens on All.
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(line).toHaveCount(0);
  await expect(rowOfKit).toBeVisible();

  await click(page.getByRole("tab", { name: /^To check/ }));
  await expect(line).toBeVisible();
  await expect(rowOfKit).toContainText(
    "Same name as someone who already has a profile. Check they aren't the same person.",
  );
  await expect(rowOfWren).toHaveCount(0);
  await shot(page, testInfo, "rows-to-check");

  await click(page.getByRole("tab", { name: /^Ready/ }));
  await expect(rowOfKit).toBeVisible();
  await expect(rowOfWren).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Import 2 people" }),
  ).toBeEnabled();
});
