import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import { tablesHolding } from "./people-import-helpers";
import {
  MAIN,
  addButton,
  addIsOff,
  dayWord,
  driveFile,
  driveFileNow,
  enterLink,
  expectNotPassed,
  expectPassed,
  givePositionAccount,
  holdChapterDomain,
  makeAccountType,
  makeMember,
  makeOfficer,
  opener,
  openAddLink,
  otherBrowser,
  pickerLog,
  rowFor,
  runQueuedWorkUntil,
  searchBox,
  setPicker,
  tag,
} from "./shared-files-helpers";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  notifications,
  scheduledJob,
  sharedFiles,
} from "../../server/db/schema.ts";

// Adding a shared file by link: the Add file dialog's Link side, the check that
// anyone can open the file, Google's file picker for people who hold a position
// with its own chapter Google account, and the list every member reads. Drive,
// the picker and its sign-in are the fake Google's (fake-google-server.ts); web
// pages are the fake web's (link-test-pages.ts). Nothing here reaches Google.
// What the screens must show is in shared-files-helpers.ts.
//
// Every test makes its own officer, so HQ's per-member limit on reading links
// never runs out, and its own addresses (a ?t= tag), because results are cached
// by address.

needsDatabase();

const article = (t: string) => `http://news.test/article?t=${t}`;
const ARTICLE_TITLE = "Spring Food Drive Wrap-up";
const PICKER_TITLE = "Choose a file to share with the chapter";
const BLOCKED =
  "Your browser blocked Google's sign-in window. Allow pop-ups for this site, then try again.";

/** An officer who holds a position with its own chapter account, signed in. */
async function officerWithAccount(
  context: Parameters<typeof signIn>[0],
  t: string,
) {
  const officer = await makeOfficer(`Linker${t}`);
  const account = `vp-${t}@example.org`;
  await givePositionAccount(officer.id, `VP Service ${t}`, account);
  await signIn(context, officer.email);
  return { officer, account };
}

/** Adds the article link as a file named `name` and waits for the toast. */
async function addArticle(
  page: Parameters<typeof openAddLink>[0],
  name: string,
  t = tag(),
) {
  const dialog = await openAddLink(page);
  await enterLink(dialog, article(t));
  await expectPassed(dialog, ARTICLE_TITLE);
  const nameField = dialog.getByRole("textbox", { name: "Name in HQ" });
  await nameField.fill(name);
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added ${name}. Members will be notified.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
}

/**
 * Makes the wait after adding a file be over: the file was added half an hour ago
 * and its waiting job is due, then queued work runs until the line is there.
 */
async function tellAboutAddedFile(name: string) {
  const db = getDb();
  await db
    .update(sharedFiles)
    .set({ addedAt: new Date(Date.now() - 30 * 60_000) })
    .where(eq(sharedFiles.name, name));
  await runQueuedWorkUntil(async () => {
    // Again on each try: the job may be saved or moved a moment late.
    await db
      .update(scheduledJob)
      .set({ runAt: new Date(Date.now() - 1000) })
      .where(
        and(eq(scheduledJob.kind, "file-added"), isNull(scheduledJob.queuedAt)),
      );
    const rows = await db
      .select({ parts: notifications.parts })
      .from(notifications)
      .where(eq(notifications.kind, "file-added"));
    return rows.some((r) => JSON.stringify(r.parts).includes(name));
  });
}

test("Confirm a member with 'manage shared files' sees one Add file button on Manage shared files that opens the Add file dialog on Upload with Link beside it, with no Add from Google Drive button, and a member without the permission has no Add file button", async ({
  context,
  page,
}, testInfo) => {
  const officer = await makeOfficer(`Adder${tag()}`);
  await signIn(context, officer.email);
  await page.goto("/files/manage");
  const add = page.getByRole("button", { name: "Add file", exact: true });
  await expect(add).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Add from Google Drive" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Add from Google Drive" }),
  ).toHaveCount(0);
  await click(add);
  const dialog = page.getByRole("dialog", { name: "Add file" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(
    dialog.getByRole("radio", { name: "Upload", exact: true }),
  ).toBeChecked();
  await click(dialog.getByRole("radio", { name: "Link", exact: true }));
  await expect(dialog.getByRole("textbox", { name: "Link" })).toBeVisible();
  await expectNotPassed(dialog);
  await shot(page, testInfo, "add-file-dialog");

  // Shared files itself changes nothing, for officers too.
  await page.goto("/files");
  await expect(
    page.getByRole("button", { name: "Add file", exact: true }),
  ).toHaveCount(0);

  const member = await makeMember({ lastName: `Plain${tag()}`, signIn: true });
  const theirs = await otherBrowser(context, member.email);
  try {
    const mine = await theirs.newPage();
    for (const path of ["/files", "/files/manage"]) {
      await mine.goto(path);
      await expect(
        mine.getByRole("button", { name: "Add file", exact: true }),
        path,
      ).toHaveCount(0);
    }
  } finally {
    await theirs.close();
  }
});

test("Confirm pasting a link checks it at once, showing Checking the link… and then the result, and editing the link checks it again", async ({
  context,
  page,
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const officer = await makeOfficer(`Paster${tag()}`);
  await signIn(context, officer.email);
  const dialog = await openAddLink(page);
  const field = dialog.getByRole("textbox", { name: "Link" });

  // A page that never answers stays "Checking" until HQ gives up.
  await enterLink(dialog, `http://news.test/slow?t=${tag()}`);
  await expect(dialog.getByText("Checking the link…")).toBeVisible();
  await expectNotPassed(dialog);
  await shot(page, testInfo, "checking-the-link");

  // A real paste replaces it, and its answer is the one that shows.
  await page.evaluate(
    (text) => navigator.clipboard.writeText(text),
    article(tag()),
  );
  await click(field);
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Control+V");
  await expectPassed(dialog, ARTICLE_TITLE);
  await expect(dialog.getByText("Checking the link…")).toHaveCount(0);

  // Editing a checked link checks it again, and nothing of the old answer stays.
  await field.fill(`http://news.test/status/404?t=${tag()}`);
  await field.blur();
  await expect(dialog.getByText("That page doesn't exist.")).toBeVisible();
  await expectNotPassed(dialog);
  await field.fill(article(tag()));
  await field.blur();
  await expectPassed(dialog, ARTICLE_TITLE);
});

test("Confirm a link anyone can open, from Drive or any other site, shows the file's row with its kind and site, Anyone can open it and the title in Name in HQ, and only then is Add file enabled, and closing asks only once a name is typed over that title", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Opener${t}`);
  await signIn(context, officer.email);
  const dialog = await openAddLink(page);
  await addIsOff(dialog);

  const drive = await driveFile({
    name: `Rush week schedule ${t}`,
    mimeType: "application/pdf",
  });
  const cases = [
    {
      link: drive.link,
      title: drive.name,
      row: "PDF · drive.google.com",
    },
    {
      link: article(t),
      title: ARTICLE_TITLE,
      row: "Web page · news.test",
    },
    {
      link: `http://files.test/Pledge%20handbook.pdf?t=${t}`,
      title: /Pledge handbook/,
      row: "PDF · files.test",
    },
  ];
  for (const [i, c] of cases.entries()) {
    await test.step(c.row, async () => {
      await enterLink(dialog, c.link);
      await expectPassed(dialog, c.title);
      await expect(dialog.getByText(c.row, { exact: true })).toBeVisible();
      if (typeof c.title === "string")
        await expect(
          dialog.getByText(c.title, { exact: true }).first(),
        ).toBeVisible();
      await expect(
        dialog.getByText("Only changes the name in HQ."),
      ).toBeVisible();
      await expect(
        dialog.getByText("Every member gets a notification."),
      ).toBeVisible();
      // A page that isn't in Drive has nothing to warn about.
      await expect(
        dialog.getByText("This file isn't in the chapter's Drive."),
      ).toHaveCount(0);
      await shot(page, testInfo, `link-passed-${i}`);
    });
  }

  // Nothing was added, so closing over a checked link loses nothing.
  await page.keyboard.press("Escape");
  await expectNoDialog(page);

  await openAddLink(page);
  await enterLink(dialog, article(t));
  await expectPassed(dialog, ARTICLE_TITLE);
  const nameField = dialog.getByRole("textbox", { name: "Name in HQ" });
  await nameField.fill(`Typed ${t}`);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(nameField).toBeFocused();
  await expect(nameField).toHaveValue(`Typed ${t}`);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
});

test("Confirm a link that asks people to sign in, shows Request access, doesn't exist, can't be reached or isn't a link shows its failure row and leaves Add file disabled", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Failer${t}`);
  await signIn(context, officer.email);
  const dialog = await openAddLink(page);

  const askSignIn = [
    "It asks people to sign in.",
    "Share it so anyone with the link can view, then paste it again.",
  ];
  const missing = [
    "That page doesn't exist.",
    "Check the link, or ask whoever sent it for a new one.",
  ];
  const restricted = await driveFile({ name: `Private ${t}`, anyone: false });
  const requestAccess = await driveFile({
    name: `Needs access ${t}`,
    anyone: false,
    strangerSees: "request-access",
  });
  const trashed = await driveFile({ name: `Trashed ${t}`, trashed: true });
  const cases: [string, string, string[]][] = [
    ["a sign-in page", `http://news.test/to-login?t=${t}`, askSignIn],
    ["a Drive file only some people can open", restricted.link, askSignIn],
    ["Drive's Request access", requestAccess.link, askSignIn],
    ["a page that isn't there", `http://news.test/status/404?t=${t}`, missing],
    ["a Drive file in the trash", trashed.link, missing],
    [
      "a page that fails",
      `http://news.test/status/503?t=${t}`,
      ["HQ couldn't reach it.", "Check the link and try again."],
    ],
    [
      "text that isn't an address",
      "not a link at all",
      ["That isn't a link.", "Paste a whole address, starting with https://."],
    ],
  ];
  for (const [i, [what, link, [first, second]]] of cases.entries()) {
    await test.step(what, async () => {
      await enterLink(dialog, link);
      await expect(dialog.getByText(first, { exact: true })).toBeVisible();
      await expect(dialog.getByText(second, { exact: true })).toBeVisible();
      await expectNotPassed(dialog);
      await shot(page, testInfo, `link-failed-${i}`);
    });
  }
});

test("Confirm a Drive file owned outside the chapter's Google Workspace that anyone can open passes with a warning and Add file enabled, and a file in the chapter's Drive has no warning", async ({
  context,
  page,
}, testInfo) => {
  const release = await holdChapterDomain(testInfo);
  try {
    const t = tag();
    const officer = await makeOfficer(`Warned${t}`);
    await signIn(context, officer.email);
    const dialog = await openAddLink(page);

    const outside = await driveFile({
      name: `Outside ${t}`,
      owner: `marcus${t}@gmail.com`,
    });
    await enterLink(dialog, outside.link);
    await expectPassed(dialog, outside.name);
    await expect(
      dialog.getByText("This file isn't in the chapter's Drive."),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        "If its owner deletes it or stops sharing it, it stops opening.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "outside-the-chapters-drive");

    const inside = await driveFile({
      name: `Inside ${t}`,
      owner: `priya${t}@example.org`,
    });
    await enterLink(dialog, inside.link);
    await expectPassed(dialog, inside.name);
    await expect(
      dialog.getByText("This file isn't in the chapter's Drive."),
    ).toHaveCount(0);
  } finally {
    await release();
  }
});

test("Confirm adding a checked link closes the dialog with the toast, lists the file with its kind, site and who added it, and a link already in the list is refused with who added it", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeOfficer(`Lister${t}`);
  await signIn(context, officer.email);
  const name = `Rush week schedule ${t}`;
  await addArticle(page, name, t);

  await searchBox(page).fill(t);
  const row = rowFor(page, name);
  await expect(row).toBeVisible();
  await expect(row).toContainText("Web page");
  if (isPhone(page)) await expect(row).toContainText("news.test");
  await expect(row).toContainText(officer.lastName);
  await shot(page, testInfo, "file-added");

  // The same link again.
  const dialog = await openAddLink(page);
  await enterLink(dialog, article(t));
  await expect(dialog.getByText("It's already in shared files.")).toBeVisible();
  await expect(dialog.getByText(/Added by .+ on \w+ \d+\./)).toBeVisible();
  await expectNotPassed(dialog);
  await shot(page, testInfo, "link-already-added");
  await click(control(dialog, "Show it"));
  await expect(dialog).toBeHidden();
});

test("Confirm any member opens the shared file list and sees each file as something they can open, with no way to change it, and every member is notified when a file is added", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const type = await makeAccountType(`Sharing readers ${t}`);
  const reader = await makeMember({
    lastName: `Reader${t}`,
    signIn: true,
    typeId: type.id,
  });
  const officer = await makeOfficer(`Sharer${t}`);
  await signIn(context, officer.email);
  const name = `Rush week schedule ${t}`;
  await addArticle(page, name, t);

  const theirs = await otherBrowser(context, reader.email);
  try {
    const mine = await theirs.newPage();
    await mine.goto("/files");
    await searchBox(mine).fill(t);
    await expect(rowFor(mine, name)).toBeVisible();
    // Opening it shows a preview over the list; nothing in the list opens a new tab.
    await expect(opener(mine, name)).toBeVisible();
    await expect(
      MAIN(mine).locator(`a[target="_blank"]`),
      "nothing in the list opens a new tab",
    ).toHaveCount(0);
    await expect(
      mine.getByRole("button", { name: "Add file", exact: true }),
    ).toHaveCount(0);
    await expect(
      mine.getByRole("button", { name: `More for ${name}` }),
    ).toHaveCount(0);
    await shot(mine, testInfo, "shared-files-for-a-member");

    // Members are told a few minutes after the file is added.
    await tellAboutAddedFile(name);
    await mine.goto("/notifications");
    await expect(
      MAIN(mine).getByText(new RegExp(`added\\s+${name}\\s+to shared files`)),
    ).toBeVisible();
  } finally {
    await theirs.close();
  }
});

test("Confirm Choose from Google Drive shows for a holder of a position account only, opens the picker signed in as that account, fills the link and checks it at once, and closing the picker or a blocked window changes nothing", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { account } = await officerWithAccount(context, t);
  const file = await driveFile({ name: `Picked ${t}`, resourceKey: `0-${t}` });
  const dialog = await openAddLink(page);
  const choose = dialog.getByRole("button", {
    name: "Choose from Google Drive",
  });
  const field = dialog.getByRole("textbox", { name: "Link" });
  await expect(choose).toBeVisible();

  // Closing Google's picker without choosing leaves everything as it was.
  await setPicker(page, { pick: null });
  await click(choose);
  await expect.poll(async () => (await pickerLog(page)).pickers.length).toBe(1);
  await expect(field).toHaveValue("");
  await expectNotPassed(dialog);

  // The browser blocks Google's sign-in window.
  await setPicker(page, { blocked: true });
  await click(choose);
  await expect(page.getByText(BLOCKED)).toBeVisible();
  await expect(field).toHaveValue("");

  // Choosing a file fills the link and checks it with no further step.
  await setPicker(page, { pick: file.picked });
  await click(choose);
  await expectPassed(dialog, file.name);
  await expect(field).toHaveValue(new RegExp(`/file/d/${file.id}`));
  const log = await pickerLog(page);
  expect(log.pickers.at(-1)?.title).toBe(PICKER_TITLE);
  const asked = log.tokenRequests.at(-1)!;
  expect(
    asked.account,
    "the picker is signed in as the position's account",
  ).toBe(account);
  expect(asked.scope).toContain("https://www.googleapis.com/auth/drive.file");
  await shot(page, testInfo, "picked-from-google-drive");
});

test("Confirm an officer who holds no position account sees no Choose from Google Drive button and no line asking for one", async ({
  context,
  page,
}) => {
  const officer = await makeOfficer(`Bare${tag()}`);
  await signIn(context, officer.email);
  const dialog = await openAddLink(page);
  await expect(
    dialog.getByRole("button", { name: /Google Drive/ }),
  ).toHaveCount(0);
  await expect(dialog.getByText(/position account|Google Drive/i)).toHaveCount(
    0,
  );
});

test("Confirm a member who holds two position accounts first chooses one from a menu, and the picker is signed in as the one they choose", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { officer } = await officerWithAccount(context, t);
  const second = `treasurer-${t}@example.org`;
  await givePositionAccount(officer.id, `Second keys ${t}`, second);
  const file = await driveFile({ name: `Two accounts ${t}` });
  const dialog = await openAddLink(page);
  await setPicker(page, { pick: file.picked });

  await click(dialog.getByRole("button", { name: "Choose from Google Drive" }));
  const menu = page.getByRole("menu");
  await expect(menu.getByText(`VP Service ${t}`)).toBeVisible();
  await expect(menu.getByText(`vp-${t}@example.org`)).toBeVisible();
  await expect(menu.getByText(`Second keys ${t}`)).toBeVisible();
  await expect(menu.getByText(second)).toBeVisible();
  expect((await pickerLog(page)).pickers).toHaveLength(0);
  await shot(page, testInfo, "position-accounts-menu");

  await click(
    menu.getByRole("menuitem", { name: new RegExp(`Second keys ${t}`) }),
  );
  await expectPassed(dialog, file.name);
  expect((await pickerLog(page)).tokenRequests.at(-1)?.account).toBe(second);
});

test("Confirm a file picked while Google is signed in to an account that isn't a position account the member holds is refused, naming the account to use, and the same link pasted by hand is still accepted", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { account } = await officerWithAccount(context, t);
  const file = await driveFile({ name: `Wrong account ${t}` });
  const dialog = await openAddLink(page);
  const field = dialog.getByRole("textbox", { name: "Link" });

  await setPicker(page, {
    account: `somebody-else-${t}@example.org`,
    pick: file.picked,
  });
  await click(dialog.getByRole("button", { name: "Choose from Google Drive" }));
  await expect(page.getByText(account)).toBeVisible();
  await expect(field).toHaveValue("");
  await expectNotPassed(dialog);
  await shot(page, testInfo, "picker-wrong-account");

  // The account check is for the picker only: a link anyone can open is welcome.
  await enterLink(dialog, file.link);
  await expectPassed(dialog, file.name);
});

test("Confirm a Drive file the officer picked that isn't open to anyone offers Turn on link sharing, which sets it and passes the check, and shows It asks people to sign in when Google refuses", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await officerWithAccount(context, t);
  const closed = await driveFile({ name: `Closed ${t}`, anyone: false });
  const dialog = await openAddLink(page);
  const choose = dialog.getByRole("button", {
    name: "Choose from Google Drive",
  });
  const turnOn = dialog.getByRole("button", { name: "Turn on link sharing" });

  await setPicker(page, { pick: closed.picked });
  await click(choose);
  await expect(
    dialog.getByText("Only people given access can open it."),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      "HQ can turn on link sharing for you, or you can do it in Google Drive.",
    ),
  ).toBeVisible();
  await expect(turnOn).toBeVisible();
  await addIsOff(dialog);
  await shot(page, testInfo, "turn-on-link-sharing");

  await click(turnOn);
  await expect(dialog.getByText("Turned on by HQ.")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Name in HQ" })).toHaveValue(
    closed.name,
  );
  await expect(addButton(dialog)).toBeEnabled();
  expect((await driveFileNow(closed.id))?.anyone).toBe(true);

  // Google says no.
  const refused = await driveFile({
    name: `Refused ${t}`,
    anyone: false,
    shareable: false,
  });
  await setPicker(page, { pick: refused.picked });
  await click(choose);
  await click(turnOn);
  await expect(
    dialog.getByText("It asks people to sign in.", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      "Share it so anyone with the link can view, then paste it again.",
    ),
  ).toBeVisible();
  await expectNotPassed(dialog);
  expect((await driveFileNow(refused.id))?.anyone).toBe(false);
  await shot(page, testInfo, "link-sharing-refused");
});

test("Confirm a saved Drive file keeps its id, resource key, name and dates, a saved page its address, title, kind and site, and no Google token is kept anywhere", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await officerWithAccount(context, t);
  const modifiedTime = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const file = await driveFile({
    name: `Rush week schedule ${t}`,
    mimeType: "application/vnd.google-apps.document",
    resourceKey: `0-key${t}`,
    modifiedTime,
  });
  const dialog = await openAddLink(page);
  await setPicker(page, { pick: file.picked });
  await click(dialog.getByRole("button", { name: "Choose from Google Drive" }));
  await expectPassed(dialog, file.name);
  const { tokens } = await pickerLog(page);
  expect(tokens.length).toBeGreaterThan(0);
  await click(addButton(dialog));
  await expect(
    page.getByText(`Added ${file.name}. Members will be notified.`),
  ).toBeVisible();

  const row = rowFor(page, file.name);
  await expect(row).toBeVisible();
  await expect(row).toContainText("Google Doc");
  await expect(row).toContainText(dayWord(modifiedTime));
  await shot(page, testInfo, "drive-file-in-the-list");

  expect(await tablesHolding(file.id), "its id").not.toEqual([]);
  expect(await tablesHolding(`0-key${t}`), "its resource key").not.toEqual([]);
  for (const token of tokens)
    expect(await tablesHolding(token), "a Google token").toEqual([]);

  // Another site's page: its address, title, kind and site.
  const title = `A page ${t}`;
  await addArticle(page, title, t);
  const pageRow = rowFor(page, title);
  await expect(pageRow).toContainText("Web page");
  if (isPhone(page)) await expect(pageRow).toContainText("news.test");
  expect(await tablesHolding(`t=${t}`), "its address").not.toEqual([]);
});

test("Confirm the Shared files and Manage shared files pages open while the shared files switch is on", async ({
  context,
}) => {
  const officer = await makeOfficer(`Opened${tag()}`);
  await signIn(context, officer.email);
  for (const path of ["/files", "/files/manage"]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(200);
  }
});
