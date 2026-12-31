import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { NEEDS_EMAIL, test } from "./sending-account-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { asksBeforeLeaving } from "./sign-out-helpers";
import {
  bodyText,
  makeMember as makeRosterMember,
  makeOfficer,
} from "./roster-helpers";
import {
  INVITATIONS,
  invitationRow,
  makeInviter,
  makeMember,
  memberRow,
  shortDate,
  showOnly,
  tag,
} from "./invitations-helpers";
import { back, expectNoDialog } from "./discard-helpers";
import {
  atPath,
  expectLeaveQuestion,
  followLinkAway,
  keepEditing,
  leave,
} from "./leaving-helpers";
import {
  IMPORT,
  accountTypesOf,
  chooseFile,
  columnSelect,
  csv,
  csvFile,
  expectEmptyFirstStep,
  expectHydrated,
  expectSameDocument,
  expectStep,
  holdPageFetches,
  importThroughTheScreens,
  invitationCount,
  main,
  markDocument,
  matchColumn,
  memberWithName,
  next,
  openImport,
  pressAndAwaitReply,
  pressRenewingSession,
  previewRow,
  queuedKindsFor,
  settledLabel,
  tablesHolding,
  toPreview,
} from "./people-import-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// Importing a spreadsheet of people, screens: choosing the file, matching its
// columns, the preview with each row's result, the Done step, and what the
// invitation list then shows for people imported without an email (the "No
// email" status, "Imported <date>" and "Add email"). The rules and the emails
// are in people-import.test.ts; the switched-off server is in
// people-import.switches-off.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own officer and people and looks only at them. Seeded
// data is never changed. The preview counts only the file's own rows, so its
// numbers are exact.

needsDatabase();

const summary = (page: Page) =>
  main(page)
    .getByText(/\d+ ready/)
    .first();

async function expectRefused(page: Page, path: string) {
  const res = await page.goto(path);
  const text = (await bodyText(page)).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) || REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, `${path} refuses this member`).toBe(true);
  await expect(page.getByLabel("Choose a file")).toHaveCount(0);
}

test(
  "Confirm an officer chooses a CSV, sees a preview of every row's result before anything is saved, imports it, and HQ keeps nothing from the file",
  { tag: NEEDS_EMAIL },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const officer = await makeInviter(`Importer${t}`);
    const spare = `spare-${t}, ext 9`;
    const fileName = `people-${t}.csv`;
    const people = [1, 2, 3].map((i) => ({
      first: "Imp",
      last: `Row${i}${t}`,
      email: `imp-${i}-${t}@example.test`,
    }));
    const text = csv([
      ["Name", "Email", "Phone"],
      ...people.map((p) => [`${p.first} ${p.last}`, p.email, spare]),
    ]);

    await signIn(context, officer.email);
    await openImport(page);
    await expect(
      page.getByText(
        "A CSV file with a column of names and, if you have them, a column of emails.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "choose-a-file");
    await chooseFile(page, csvFile(text, fileName));
    await next(page, "Match columns");

    // The columns, one row each; the ones named like HQ's fields are matched already.
    await expectStep(page, 2, "Match columns");
    await settledLabel(columnSelect(page, "Name")).toBe("Name");
    await settledLabel(columnSelect(page, "Email")).toBe("Email");
    await matchColumn(page, "Phone", "Don't import");
    await shot(page, testInfo, "match-columns");
    await next(page, "Preview import");

    // The preview, with nothing saved yet.
    await expectStep(page, 3, "Check the preview");
    await expect(
      page.getByText(
        "Nothing is saved until you import, and the app doesn't keep the file.",
      ),
    ).toBeVisible();
    await expect(summary(page)).toContainText("3 ready");
    await expect(page.getByRole("tab", { name: /^All/ })).toContainText("3");
    await expect(page.getByRole("tab", { name: /^Ready/ })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: /^Won.t import/ }),
    ).toBeVisible();
    for (const p of people) {
      await expect(
        previewRow(page, `${p.first} ${p.last}`).getByText("Ready", {
          exact: true,
        }),
      ).toBeVisible();
      expect(
        await memberRow(p.email),
        `${p.email} isn't saved yet`,
      ).toHaveLength(0);
    }
    await shot(page, testInfo, "check-the-preview");

    await next(page, "Import 3 people");
    await expect(page.getByText("3 people imported")).toBeVisible();
    await expect(
      page.getByText(
        "They aren't invited yet. Send their invitations from Membership › Invitations.",
      ),
    ).toBeVisible();
    await expect(control(page, "See invitations").first()).toBeVisible();
    await shot(page, testInfo, "people-imported");

    // Each person is a member record with an account type and one invitation.
    for (const p of people) {
      const [made] = await memberRow(p.email);
      expect(made, `${p.email} was imported`).toBeTruthy();
      expect(await invitationCount(made!.id)).toBe(1);
      expect(await accountTypesOf(made!.id)).toHaveLength(1);
      expect(await queuedKindsFor(made!.id)).toEqual([]);
    }

    // The file's other columns, and the file itself, are kept nowhere.
    expect(await tablesHolding(`spare-${t}`)).toEqual([]);
    expect(await tablesHolding(fileName)).toEqual([]);

    // They are in the invitation list, held: nothing was sent.
    await click(control(page, "See invitations").first());
    await expect(page).toHaveURL(new RegExp(`${INVITATIONS}(\\?show=held)?$`));
    for (const p of people) {
      await expect(
        invitationRow(page, `${p.first} ${p.last}`).getByText(
          "Not invited yet",
          {
            exact: true,
          },
        ),
      ).toBeVisible();
    }
  },
);

test("Confirm columns whose header says name or email are matched for the officer, and any other column starts as Don't import", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Matcher${t}`);
  await signIn(context, officer.email);
  await openImport(page);
  const text = csv([
    ["Full name", "Email address", "Phone"],
    [`Auto Match${t}`, `auto-${t}@example.test`, "555-0100"],
  ]);
  await chooseFile(page, csvFile(text));
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");

  await settledLabel(columnSelect(page, "Full name")).toBe("Name");
  await settledLabel(columnSelect(page, "Email address")).toBe("Email");
  await settledLabel(columnSelect(page, "Phone")).toBe("Don't import");
  await next(page, "Preview import");
  await expectStep(page, 3, "Check the preview");
  await expect(
    previewRow(page, `Auto Match${t}`).getByText("Ready", { exact: true }),
  ).toBeVisible();
});

test("Confirm columns named differently from HQ's fields can be matched by hand, a missing match for Name says Match a column to Name, and the match decides what the preview shows", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Matcher${t}`);
  await signIn(context, officer.email);
  await openImport(page);
  const text = csv([
    ["Who", "Contact", "Notes"],
    [`Hand Match${t}`, `hand-${t}@example.test`, "likes dogs"],
  ]);
  await chooseFile(page, csvFile(text));
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");

  // Nothing is matched for the officer: no header says name or email.
  for (const column of ["Who", "Contact", "Notes"]) {
    await settledLabel(columnSelect(page, column), column).toBe("Don't import");
  }
  // Moving on without a Name is an error, and the step stays.
  await next(page, "Preview import");
  await expect(page.getByText("Match a column to Name.")).toBeVisible();
  await expectStep(page, 2, "Match columns");
  await shot(page, testInfo, "name-not-matched");

  await matchColumn(page, "Who", "Name");
  await matchColumn(page, "Contact", "Email");
  await settledLabel(columnSelect(page, "Notes")).toBe("Don't import");
  await next(page, "Preview import");
  await expectStep(page, 3, "Check the preview");
  const row = previewRow(page, `Hand Match${t}`);
  await expect(row.getByText("Ready", { exact: true })).toBeVisible();
  await expect(row).toContainText(`hand-${t}@example.test`);
  await expect(main(page)).not.toContainText("likes dogs");

  // Back goes to the columns, with the match kept.
  await next(page, "Back");
  await expectStep(page, 2, "Match columns");
  await settledLabel(columnSelect(page, "Who")).toBe("Name");
});

test("Confirm rows with a missing name, a malformed email or a duplicate are marked with the reason in the preview, the rest are imported when the officer presses Import once or twice, and the marked ones are not", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Importer${t}`);
  const existing = await makeMember({ lastName: `Existing${t}` });
  const good1 = { name: `Good One${t}`, email: `good1-${t}@example.test` };
  const good2 = { name: `Good Two${t}`, email: `good2-${t}@example.test` };
  const noName = { name: "", email: `noname-${t}@example.test` };
  const badMail = { name: `Bad Email${t}`, email: `not an email ${t}` };
  const dupInFile = {
    name: `Dup Second${t}`,
    email: good1.email.toUpperCase(),
  };
  const dupMember = {
    name: `Dup Existing${t}`,
    email: existing.email.toUpperCase(),
  };
  const all = [good1, noName, badMail, good2, dupInFile, dupMember];

  await signIn(context, officer.email);
  await openImport(page);
  await toPreview(
    page,
    csvFile(csv([["Name", "Email"], ...all.map((r) => [r.name, r.email])])),
  );

  await expect(summary(page)).toContainText("2 ready");
  await expect(main(page)).toContainText(/4 won.t import/);
  await expect(page.getByRole("tab", { name: /^All/ })).toContainText("6");
  await expect(page.getByRole("tab", { name: /^Won.t import/ })).toContainText(
    "4",
  );
  const resultOf = (text: string, label: string) =>
    expect(
      previewRow(page, text).getByText(label, { exact: true }),
    ).toBeVisible();
  await resultOf(good1.name, "Ready");
  await resultOf(good2.name, "Ready");
  await resultOf(noName.email, "Missing name");
  await resultOf(badMail.name, "Bad email");
  await resultOf(dupInFile.name, "Duplicate");
  await resultOf(dupMember.name, "Duplicate");
  await shot(page, testInfo, "rows-marked");

  // The tabs split them.
  await click(page.getByRole("tab", { name: /^Won.t import/ }));
  await expect(previewRow(page, badMail.name)).toBeVisible();
  await expect(previewRow(page, dupMember.name)).toBeVisible();
  await expect(previewRow(page, good1.name)).toHaveCount(0);
  await click(page.getByRole("tab", { name: /^Ready/ }));
  await expect(previewRow(page, good1.name)).toBeVisible();
  await expect(previewRow(page, good2.name)).toBeVisible();
  await expect(previewRow(page, badMail.name)).toHaveCount(0);

  // Pressing the button twice quickly imports once.
  const button = page.getByRole("button", { name: "Import 2 people" });
  await button.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  await button.dblclick();
  await expect(page.getByText("2 people imported")).toBeVisible();

  for (const [first, last] of [
    ["Good", `One${t}`],
    ["Good", `Two${t}`],
  ] as const) {
    expect(await memberWithName(first, last), last).toHaveLength(1);
  }
  expect(await memberRow(good1.email)).toHaveLength(1);
  expect(await memberRow(noName.email)).toHaveLength(0);
  expect(await memberRow(existing.email)).toHaveLength(1);
  expect(await memberWithName("Dup", `Existing${t}`)).toHaveLength(0);
  expect(await memberWithName("Dup", `Second${t}`)).toHaveLength(0);
  expect(await memberWithName("Bad", `Email${t}`)).toHaveLength(0);
});

test("Confirm a row without an email shows No email in the preview, is imported as a record nobody contacts, and the invitation list shows it as No email, Imported with the date, with an Add email button", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Importer${t}`);
  const nia = { name: `Nia Nobody${t}`, email: "" };
  const pat = { name: `Pat Waiting${t}`, email: `pat-${t}@example.test` };

  await signIn(context, officer.email);
  await openImport(page);
  await toPreview(
    page,
    csvFile(
      csv([
        ["Name", "Email"],
        [nia.name, nia.email],
        [pat.name, pat.email],
      ]),
    ),
  );
  // Both import, so both count as ready.
  await expect(summary(page)).toContainText("2 ready");
  await expect(
    previewRow(page, nia.name).getByText("No email", { exact: true }),
  ).toBeVisible();
  await expect(
    previewRow(page, pat.name).getByText("Ready", { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "no-email-in-preview");
  await next(page, "Import 2 people");
  await expect(page.getByText("2 people imported")).toBeVisible();

  // Nia has no email, and nothing is queued for her or for Pat.
  const [niaRow] = await memberWithName("Nia", `Nobody${t}`);
  expect(niaRow, "Nia was imported").toBeTruthy();
  expect(niaRow!.email).toBeNull();
  expect(await invitationCount(niaRow!.id)).toBe(1);
  expect(await queuedKindsFor(niaRow!.id)).toEqual([]);
  const [patRow] = await memberRow(pat.email);
  expect(await queuedKindsFor(patRow!.id)).toEqual([]);

  await click(control(page, "See invitations").first());
  await expect(page).toHaveURL(new RegExp(`${INVITATIONS}(\\?show=held)?$`));
  const row = invitationRow(page, nia.name);
  await expect(row).toBeVisible();
  await expect(row).toContainText("No email");
  await expect(row).toContainText(`Imported ${shortDate()}`);
  await expect(row.getByRole("button", { name: "Add email" })).toBeVisible();
  await expect(
    invitationRow(page, pat.name).getByRole("button", { name: "Add email" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "no-email-in-list");

  // One choice of the Show list is just these people.
  await showOnly(page, /^No email/);
  await expect(invitationRow(page, nia.name)).toBeVisible();
  await expect(invitationRow(page, pat.name)).toHaveCount(0);
});

test(
  "Confirm Add email on a person imported without one asks for an address in a dialog, sends the invitation from the Send invitation button, and queues one invite email",
  { tag: NEEDS_EMAIL },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const officer = await makeInviter(`Importer${t}`);
    const nia = { name: `Nia Nobody${t}`, email: "" };
    const address = `nia-${t}@example.test`;

    await signIn(context, officer.email);
    await importThroughTheScreens(page, [nia]);
    await click(control(page, "See invitations").first());
    await expect(page).toHaveURL(new RegExp(`${INVITATIONS}(\\?show=held)?$`));
    await click(
      invitationRow(page, nia.name).getByRole("button", { name: "Add email" }),
    );

    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: `Add an email for ${nia.name}` }),
    ).toBeVisible();
    const field = dialog.getByLabel("Email", { exact: true });
    await expect(field).toHaveValue("");
    await shot(page, testInfo, "add-email");

    // An empty address is refused and the dialog stays.
    await click(dialog.getByRole("button", { name: "Send invitation" }));
    await expect(
      dialog.getByText("Enter an email address, like name@example.com."),
    ).toBeVisible();

    await field.fill(address);
    await click(dialog.getByRole("button", { name: "Send invitation" }));
    await expect(dialog).toBeHidden();

    // Send invitation from the Invitations tab is a deliberate send, so the
    // row leaves the Not invited yet list.
    await expect(invitationRow(page, nia.name)).toHaveCount(0);
    await showOnly(page, /^All/);
    const row = invitationRow(page, nia.name);
    await expect(row).toContainText(address);
    await expect(row.getByText(/^(Going out|Waiting)$/)).toBeVisible();
    await expect(row.getByText("Not invited yet", { exact: true })).toHaveCount(
      0,
    );
    await expect(row.getByRole("button", { name: "Add email" })).toHaveCount(0);

    const [saved] = await memberRow(address);
    expect(saved, "the address was saved").toBeTruthy();
    const queued = await queuedKindsFor(saved!.id);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatch(/^invite-email/);
  },
);

test("Confirm the Invitations page's Import button opens an import that asks before a menu link, Back or Cancel leaves a chosen file, never between its steps and not once imported", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "An officer's import; one width shows it.");
  test.slow();
  const t = tag();
  const officer = await makeInviter(`Importer${t}`);
  const fileName = `leaving-${t}.csv`;
  const file = csvFile(
    csv([
      ["Name", "Email"],
      [`Back Forth${t}`, ""],
    ]),
    fileName,
  );
  const openByLink = async () => {
    await click(control(page, /^Import$/).first());
    await expect(page).toHaveURL(new RegExp(`${IMPORT}$`));
    await expectStep(page, 1, "Choose a file");
  };
  const expectAt = async (step: number, title: string) => {
    await expectStep(page, step, title);
    await expectNoDialog(page);
  };
  await signIn(context, officer.email);
  await page.goto(INVITATIONS);
  await openByLink();
  expect(await asksBeforeLeaving(page)).toBe(false);

  await chooseFile(page, file);
  await expect(main(page).getByText(fileName)).toBeVisible();
  await followLinkAway(page);
  await keepEditing(page);
  await atPath(page, IMPORT);
  await back(page);
  await expectLeaveQuestion(page);
  await shot(page, testInfo, "leave-an-import-by-back");
  await keepEditing(page);
  await atPath(page, IMPORT);

  await next(page, "Match columns");
  await expectAt(2, "Match columns");
  await next(page, "Back");
  await expectAt(1, "Choose a file");
  await next(page, "Match columns");
  await expectAt(2, "Match columns");
  await back(page);
  await expectAt(1, "Choose a file");
  await expect(main(page).getByText(fileName)).toBeVisible();

  await click(control(page, /^Cancel$/).first());
  await leave(page);
  await expect(page).toHaveURL(new RegExp(`${INVITATIONS}$`));

  await openByLink();
  await expect(main(page).getByText(fileName)).toHaveCount(0);
  await chooseFile(page, file);
  await next(page, "Match columns");
  await expectAt(2, "Match columns");
  await next(page, "Preview import");
  await expectAt(3, "Check the preview");
  await next(page, "Import 1 person");
  await expect(page.getByText("1 person imported")).toBeVisible();
  expect(await asksBeforeLeaving(page)).toBe(false);
  const target = await followLinkAway(page);
  await atPath(page, target);
  await expectNoDialog(page);
});

test("Confirm Back from the preview returns to the columns with the match kept, even when the columns' history entry has lost the page's own data", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Returner${t}`);
  await signIn(context, officer.email);
  await openImport(page);
  await chooseFile(
    page,
    csvFile(
      csv([
        ["Who", "Contact"],
        [`Return Step${t}`, `return-${t}@example.test`],
      ]),
    ),
  );
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");
  await matchColumn(page, "Who", "Name");
  await matchColumn(page, "Contact", "Email");

  // Next's router rewrites a history entry's data when it finishes a
  // navigation, keeping only its own keys. Do the same to the columns' entry
  // (leaving its address as it was) before moving on, so Back has only the
  // address to say which step it returns to.
  await page.evaluate(() => {
    const own = Object.fromEntries(
      Object.entries(window.history.state ?? {}).filter(([key]) =>
        key.startsWith("__"),
      ),
    );
    window.history.replaceState(own, "");
  });

  await next(page, "Preview import");
  await expectStep(page, 3, "Check the preview");
  await expect(
    previewRow(page, `Return Step${t}`).getByText("Ready", { exact: true }),
  ).toBeVisible();
  await next(page, "Back");
  await expectStep(page, 2, "Match columns");
  await expect(page).toHaveURL(new RegExp(`${IMPORT}#step-2$`));
  await settledLabel(columnSelect(page, "Who")).toBe("Name");
  await settledLabel(columnSelect(page, "Contact")).toBe("Email");
});

test("Confirm Back pressed on the preview while HQ is fetching the page again returns to the columns with the match kept and the file still there", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Returner${t}`);
  const fileName = `people-${t}.csv`;
  await signIn(context, officer.email);
  await openImport(page);
  await chooseFile(
    page,
    csvFile(
      csv([
        ["Who", "Contact"],
        [`Quick Back${t}`, `quick-${t}@example.test`],
      ]),
      fileName,
    ),
  );
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");
  await matchColumn(page, "Who", "Name");
  await matchColumn(page, "Contact", "Email");

  await markDocument(page);
  const release = await holdPageFetches(page, IMPORT);
  await pressRenewingSession(page, IMPORT, "Preview import");
  await expectStep(page, 3, "Check the preview");
  await next(page, "Back");
  await release();

  await expectStep(page, 2, "Match columns");
  await settledLabel(columnSelect(page, "Who")).toBe("Name");
  await settledLabel(columnSelect(page, "Contact")).toBe("Email");
  // The page can still go wrong just after the held fetch is answered, so go
  // round to the server once more: a reloaded page has no columns to send.
  await pressAndAwaitReply(page, IMPORT, "Preview import");
  await expectStep(page, 3, "Check the preview");
  await expect(
    previewRow(page, `Quick Back${t}`).getByText("Ready", { exact: true }),
  ).toBeVisible();
  await expectSameDocument(page);
  await shot(page, testInfo, "preview-after-quick-back");

  await next(page, "Back");
  await expectStep(page, 2, "Match columns");
  await next(page, "Back");
  await expectStep(page, 1, "Choose a file");
  await expect(main(page).getByText(fileName)).toBeVisible();
});

test("Confirm Back after an import shows an empty first step, and a second file imported in the same visit emails its people too", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const t = tag();
  const officer = await makeInviter(`Importer${t}`);
  const fileFor = (which: string) => {
    const email = `${which}-${t}@example.test`;
    const name = `${which}-${t}.csv`;
    const text = csv([
      ["Name", "Email"],
      [`${which} Person${t}`, email],
    ]);
    return { name, email, file: csvFile(text, name) };
  };
  const first = fileFor("First");
  const second = fileFor("Second");
  const importChosen = async (file: ReturnType<typeof csvFile>) => {
    await chooseFile(page, file);
    await next(page, "Match columns");
    await expectStep(page, 2, "Match columns");
    await next(page, "Preview import");
    await expectStep(page, 3, "Check the preview");
    await next(page, "Import 1 person");
    await expect(page.getByText("1 person imported")).toBeVisible();
  };
  const expectEmailed = async (email: string) => {
    const [made] = await memberRow(email);
    expect(made, `${email} was imported`).toBeTruthy();
    expect(
      await queuedKindsFor(made!.id),
      `${email}'s invitation is held, so nothing is queued`,
    ).toEqual([]);
  };

  await signIn(context, officer.email);
  await openImport(page);
  await importChosen(first.file);
  await expectEmailed(first.email);

  const empty = {
    path: IMPORT,
    steps: 4,
    submit: "Match columns",
    oldFile: first.name,
  };
  await page.goBack();
  await expectEmptyFirstStep(page, empty);
  await shot(page, testInfo, "back-after-import");
  await page.goBack();
  await expectEmptyFirstStep(page, empty);

  // A page still showing an old step has no file field; one more Back reaches
  // it, so the check of the second file's emails still runs.
  if ((await page.getByLabel("Choose a file").count()) === 0) {
    await page.goBack();
  }
  await importChosen(second.file);
  await expectEmailed(second.email);
});

test("Confirm Back or Forward to a later step of an import after a refresh shows the first step, ready for a file", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const t = tag();
  const officer = await makeInviter(`Returner${t}`);
  const fileName = `people-${t}.csv`;
  const file = csvFile(
    csv([
      ["Name", "Email"],
      [`After Refresh${t}`, `refresh-${t}@example.test`],
    ]),
    fileName,
  );
  const empty = {
    path: IMPORT,
    steps: 4,
    submit: "Match columns",
    oldFile: fileName,
  };
  const refresh = async () => {
    await page.reload();
    await expectStep(page, 1, "Choose a file");
    await expect(page).toHaveURL(new RegExp(`${IMPORT}$`));
    await expectHydrated(page.getByRole("button", { name: "Match columns" }));
  };
  await signIn(context, officer.email);

  // On the preview: refresh, then Back.
  await openImport(page);
  await toPreview(page, file);
  await refresh();
  await page.goBack();
  await expectEmptyFirstStep(page, empty);
  await shot(page, testInfo, "back-after-refresh");

  // On the preview: Back, refresh, then Forward.
  await openImport(page);
  await toPreview(page, file);
  await next(page, "Back");
  await expectStep(page, 2, "Match columns");
  await refresh();
  await page.goForward();
  await expectEmptyFirstStep(page, empty);
});

test("Confirm Forward to a preview that a changed column match has made out of date stays on the columns with the file and matches kept", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Returner${t}`);
  await signIn(context, officer.email);
  await openImport(page);
  await toPreview(
    page,
    csvFile(
      csv([
        ["Name", "Email"],
        [`Changed Match${t}`, `changed-${t}@example.test`],
      ]),
    ),
  );
  await next(page, "Back");
  await expectStep(page, 2, "Match columns");
  await matchColumn(page, "Email", "Don't import");

  await page.goForward();
  await expectStep(page, 2, "Match columns");
  await expect(page).toHaveURL(new RegExp(`${IMPORT}#step-2$`));
  await settledLabel(columnSelect(page, "Name")).toBe("Name");
  await settledLabel(columnSelect(page, "Email")).toBe("Don't import");
  await shot(page, testInfo, "forward-to-old-preview");

  // The file is still held: it can be previewed again with the new match.
  await next(page, "Preview import");
  await expectStep(page, 3, "Check the preview");
  await expect(
    previewRow(page, `Changed Match${t}`).getByText("No email", {
      exact: true,
    }),
  ).toBeVisible();
});

test("Confirm importing after the members changed since the preview saves nothing, says so on the reloaded preview with the rows to look through, and imports them when the officer presses Import again", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const t = tag();
  const officer = await makeInviter(`Importer${t}`);
  const nia = { first: "Nia", last: `Late${t}` };
  const pat = { name: `Pat Late${t}`, email: `pat-late-${t}@example.test` };
  const flash = main(page)
    .getByRole("status")
    .filter({ hasText: "Nothing was imported." });
  const expectFlash = async (secondLine: string) => {
    await expect(flash).toContainText(
      "Nothing was imported. The members changed after you opened this preview.",
    );
    await expect(flash).toContainText(secondLine);
    await expect(flash).toBeInViewport();
    // Focus is on the flash, or on something that holds only it.
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.textContent))
      .toMatch(/^\s*Nothing was imported\./);
    await expect(
      page.getByText(
        "Nothing is saved until you import, and the app doesn't keep the file.",
      ),
    ).toHaveCount(0);
  };
  const tab = (name: RegExp) => page.getByRole("tab", { name });

  await signIn(context, officer.email);
  await openImport(page);
  await toPreview(
    page,
    csvFile(
      csv([
        ["Name", "Email"],
        [`${nia.first} ${nia.last}`, ""],
        [pat.name, pat.email],
      ]),
    ),
  );
  await expect(summary(page)).toContainText("2 ready");
  await expect(tab(/^To check/)).toHaveCount(0);

  // Someone else adds a person with the first row's name meanwhile.
  await makeRosterMember({
    firstName: nia.first,
    lastName: nia.last,
    email: null,
  });
  await next(page, "Import 2 people");

  await expectFlash("Look through To check, then import again.");
  await expect(summary(page)).toContainText("2 ready, 1 to check");
  await expect(tab(/^To check/)).toHaveAttribute("aria-selected", "true");
  await expect(tab(/^To check/)).toContainText("1");
  await expect(
    previewRow(page, `${nia.first} ${nia.last}`).getByText(
      "Same name as someone who already has a profile. Check they aren't the same person.",
    ),
  ).toBeVisible();
  await expect(previewRow(page, pat.name)).toHaveCount(0);
  expect(await memberRow(pat.email), "nothing was saved").toHaveLength(0);
  expect(await memberWithName(nia.first, nia.last)).toHaveLength(1);
  await shot(page, testInfo, "nothing-imported-to-check");

  // Now that it has been shown, pressing again adds them.
  await next(page, "Import 2 people");
  await expect(page.getByText("2 people imported")).toBeVisible();
  expect(await memberRow(pat.email)).toHaveLength(1);
  expect(await memberWithName(nia.first, nia.last)).toHaveLength(2);

  // With nothing left to import: the only row's address is taken meanwhile.
  const quin = { last: `Taken${t}`, email: `quin-${t}@example.test` };
  await openImport(page);
  await toPreview(
    page,
    csvFile(
      csv([
        ["Name", "Email"],
        [`Quin ${quin.last}`, quin.email],
      ]),
    ),
  );
  await makeRosterMember({
    firstName: "Other",
    lastName: quin.last,
    email: quin.email,
  });
  await next(page, "Import 1 person");

  await expectFlash(
    "Everyone in this file is already in APO App or can't be imported.",
  );
  await expect(tab(/^Won.t import/)).toHaveAttribute("aria-selected", "true");
  await expect(
    previewRow(page, `Quin ${quin.last}`).getByText("Duplicate", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: /^Import [1-9]/ })
      .and(page.locator(":enabled")),
  ).toHaveCount(0);
  expect(await memberWithName("Quin", quin.last)).toHaveLength(0);
  await shot(page, testInfo, "nothing-left-to-import");

  // A row the preview said wouldn't import now would: its address is freed.
  const dee = { name: `Dee Freed${t}`, email: `dee-${t}@example.test` };
  const eli = { name: `Eli New${t}`, email: `eli-${t}@example.test` };
  const holder = await makeRosterMember({
    lastName: `Holder${t}`,
    email: dee.email,
  });
  await openImport(page);
  await toPreview(
    page,
    csvFile(
      csv([
        ["Name", "Email"],
        [dee.name, dee.email],
        [eli.name, eli.email],
      ]),
    ),
  );
  const deeSays = (label: string) =>
    expect(
      previewRow(page, dee.name).getByText(label, { exact: true }),
    ).toBeVisible();
  await deeSays("Duplicate");
  await getDb().$client.query("update members set email = $2 where id = $1", [
    holder.id,
    `moved-${t}@example.test`,
  ]);
  await next(page, "Import 1 person");

  await expectFlash("Look through Ready, then import again.");
  await expect(tab(/^Ready/)).toHaveAttribute("aria-selected", "true");
  await expect(summary(page)).toContainText("2 ready");
  await deeSays("Ready");
  expect(await memberRow(eli.email), "nothing was saved").toHaveLength(0);
  expect(await memberRow(dee.email), "nothing was saved").toHaveLength(0);

  await next(page, "Import 2 people");
  await expect(page.getByText("2 people imported")).toBeVisible();
  expect(await memberRow(dee.email)).toHaveLength(1);
});

test("Confirm a file over 1,000 rows, a file that isn't a CSV and an empty file each show an error on the first step and don't move on", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeInviter(`Importer${t}`);
  await signIn(context, officer.email);

  const tooMany = csv([
    ["Name", "Email"],
    ...Array.from({ length: 1001 }, (_, i) => [
      `Many Row${i}${t}`,
      `many-${i}-${t}@example.test`,
    ]),
  ]);
  const bad = [
    ["too many rows", csvFile(tooMany)],
    [
      "not a CSV",
      {
        name: `photo-${t}.png`,
        mimeType: "image/png",
        buffer: Buffer.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2,
        ]),
      },
    ],
    ["empty", csvFile("")],
  ] as const;
  for (const [what, file] of bad) {
    await openImport(page);
    await chooseFile(page, file);
    await expect(
      page.getByRole("alert").filter({ hasText: /\S/ }).first(),
      what,
    ).toBeVisible();
    await expectStep(page, 1, "Choose a file");
    await shot(page, testInfo, `error-${what.replace(/ /g, "-")}`);
    // Nothing was read into the next step.
    await expect(
      page.getByRole("heading", { name: "Match columns" }),
    ).toHaveCount(0);
  }
  expect(await memberWithName("Many", `Row0${t}`)).toHaveLength(0);
});

test("Confirm a file of exactly 1,000 rows goes through to the preview and offers to import all 1,000", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeInviter(`Importer${t}`);
  await signIn(context, officer.email);
  await openImport(page);
  const text = csv([
    ["Name", "Email"],
    ...Array.from({ length: 1000 }, (_, i) => [
      `Big Row${i}${t}`,
      `big-${i}-${t}@example.test`,
    ]),
  ]);
  await toPreview(page, csvFile(text));
  await expect(summary(page)).toContainText(/1,?000 ready/);
  await expect(
    page.getByRole("button", { name: /^Import 1,?000 people$/ }),
  ).toBeVisible();
  // Nothing is saved by looking at it.
  expect(await memberWithName("Big", `Row0${t}`)).toHaveLength(0);
});

test("Confirm a member without the permission to invite and import, and an officer who can only manage the roster, are refused the import page", async ({
  context,
  page,
}) => {
  const t = tag();
  await signIn(context, SEEDED.plain);
  await expectRefused(page, IMPORT);

  await context.clearCookies();
  const officer = await makeOfficer(`Roster${t}`);
  await signIn(context, officer.email);
  await expectRefused(page, IMPORT);
});
