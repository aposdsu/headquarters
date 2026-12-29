import type { BrowserContext, Download, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import { members, rolePermissions, roles } from "../../server/db/schema.ts";
import { test, expect } from "../support/test";
import { arrangeFee } from "./dues-helpers";
import { execMemberId } from "./events-helpers";
import { back } from "./discard-helpers";
import { expectHydrated } from "./people-import-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  COOKIE_GONE,
  COPY_REFUSED_TEXT,
  DOWNLOAD_REFUSED_TEXT,
  ENDED_ON_SERVER,
  ENDINGS,
  PASSWORD,
  expectNotStored,
  expectSignedOut,
  expectStored,
  fillSignIn,
  goToSignIn,
  makeMember,
  saveRefusedThenSignIn,
  signedOutDialog,
  startSession,
  tag,
  useOwnClientAddress,
  type Member,
} from "./signed-out-helpers";
import { leave } from "./leaving-helpers";
import { driveFile, enterLink, openAddLink } from "./shared-files-helpers";
import {
  makeFormTask,
  makeOfficer,
  readSubmissions,
} from "./task-forms-helpers";
import { onePagePdf } from "./test-files";
import { asksBeforeLeaving, recordDialogs } from "./sign-out-helpers";

// A member whose session ends while a form is open: the save opens "You're
// signed out", signing in brings them back with what they typed, and they save
// again. Checked on a few forms that stand for the rest: Edit profile (text
// fields, selects, a visibility menu), New role (checkboxes), Change email and
// Change password (passwords), the Add file dialog (fields that only show once a
// link has been checked), and the typed-code page at /check-in. A task's form
// with a file question covers an upload, which doesn't save the form, and a
// chosen file, which comes back with what was typed.
//
// A file a button makes that is refused for the same reason opens the same
// window in other words, since nothing typed is waiting to be saved. Checked on
// Who owes what (the shared Download CSV button) and on the ledger, which has a
// button of its own. A refused copy button has words of its own too.
//
// Each test makes its own member, so parallel tests share nothing.
needsDatabase();

const NEW_PASSWORD = "another-long-made-up-password";

test.beforeEach(({ context }) => useOwnClientAddress(context));

// ---- Edit profile ------------------------------------------------------------

function profileForm(page: Page) {
  return {
    preferred: page.getByRole("textbox", { name: /^Preferred first name/ }),
    pronouns: page.getByRole("combobox", { name: /^Pronouns/ }),
    ownPronouns: page.getByRole("textbox", { name: "Your pronouns" }),
    visibility: page.getByRole("button", {
      name: /^Who can see your pronouns:/,
    }),
    phone: page.getByRole("textbox", { name: /^Phone/ }),
    month: page.getByRole("combobox", { name: /^Month/ }),
    day: page.getByRole("combobox", { name: /^Day/ }),
    save: page.getByRole("button", { name: "Save changes", exact: true }),
  };
}

function profileValues() {
  const t = tag();
  return {
    preferred: `Kept${t}`,
    pronouns: `ze-${t}`,
    phone: `+1 (415) 555-${String(Math.floor(Math.random() * 10_000)).padStart(4, "0")}`,
  };
}

async function fillProfile(
  page: Page,
  values: ReturnType<typeof profileValues>,
) {
  const form = profileForm(page);
  await form.preferred.fill(values.preferred);
  await form.pronouns.selectOption({ label: "Something else" });
  await form.ownPronouns.fill(values.pronouns);
  await click(form.visibility);
  await click(page.getByRole("menuitem", { name: "Only me" }));
  await form.phone.fill(values.phone);
  await form.month.selectOption({ label: "March" });
  await form.day.selectOption({ label: "14" });
}

async function expectProfileFilled(
  page: Page,
  values: ReturnType<typeof profileValues>,
) {
  const form = profileForm(page);
  await expect(form.preferred).toHaveValue(values.preferred);
  await expect(form.pronouns.locator("option:checked")).toHaveText(
    "Something else",
  );
  await expect(form.ownPronouns).toHaveValue(values.pronouns);
  await expect(form.visibility).toContainText("Only me");
  await expect(form.phone).toHaveValue(values.phone);
  await expect(form.month.locator("option:checked")).toHaveText("March");
  await expect(form.day.locator("option:checked")).toHaveText("14");
}

async function savedProfile(member: Member) {
  const [row] = await getDb()
    .select()
    .from(members)
    .where(eq(members.id, member.id));
  return {
    preferred: row!.preferredFirstName,
    pronouns: row!.pronouns,
    phone: row!.phone,
  };
}
const NOTHING_SAVED = { preferred: null, pronouns: null, phone: null };

/** Signs a new member in and opens their own Edit profile. */
async function openProfile(context: BrowserContext, page: Page) {
  const member = await makeMember();
  await startSession(context, member);
  const path = `/members/${member.id}/edit`;
  await page.goto(path);
  await expect(profileForm(page).preferred).toBeVisible();
  return { member, path };
}

for (const ending of ENDINGS) {
  test(`Confirm a save after ${ending.how} opens You're signed out and saves nothing`, async ({
    context,
    page,
  }, testInfo) => {
    const { member, path } = await openProfile(context, page);
    const values = profileValues();
    await fillProfile(page, values);
    await ending.end(context, member);

    await click(profileForm(page).save);
    await expectSignedOut(page);
    await shot(page, testInfo, "signed-out-dialog");
    expect(new URL(page.url()).pathname).toBe(path);
    expect(await savedProfile(member)).toEqual(NOTHING_SAVED);
  });

  test(`Confirm signing in from You're signed out, after ${ending.how}, brings the form back filled in and Save saves it`, async ({
    context,
    page,
  }, testInfo) => {
    const { member, path } = await openProfile(context, page);
    const values = profileValues();
    await fillProfile(page, values);
    await ending.end(context, member);
    await click(profileForm(page).save);
    await expectSignedOut(page);

    await goToSignIn(page);
    await expectStored(page, values.preferred, values.pronouns, values.phone);
    await fillSignIn(page, member);

    await expect(page).toHaveURL((url) => url.pathname === path);
    await expectProfileFilled(page, values);
    await expectNotStored(page, PASSWORD);
    await shot(page, testInfo, "form-restored");
    // Signing in alone saves nothing: the member presses Save again.
    expect(await savedProfile(member)).toEqual(NOTHING_SAVED);

    await click(profileForm(page).save);
    await expect(page).toHaveURL(
      (url) => url.pathname === `/members/${member.id}`,
    );
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    expect(await savedProfile(member)).toEqual(values);
    await expectNotStored(
      page,
      values.preferred,
      values.pronouns,
      values.phone,
    );
  });

  test(`Confirm Not now, after ${ending.how}, leaves the form as it is, keeps nothing and the next save asks again`, async ({
    context,
    page,
  }, testInfo) => {
    const { member, path } = await openProfile(context, page);
    const values = profileValues();
    await fillProfile(page, values);
    await ending.end(context, member);
    await click(profileForm(page).save);
    const dialog = await expectSignedOut(page);

    await click(control(dialog, "Not now"));
    await expect(signedOutDialog(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(path);
    await expectProfileFilled(page, values);
    await expectNotStored(
      page,
      values.preferred,
      values.pronouns,
      values.phone,
    );
    await shot(page, testInfo, "after-not-now");

    await click(profileForm(page).save);
    await expectSignedOut(page);
    expect(await savedProfile(member)).toEqual(NOTHING_SAVED);
  });
}

test("Confirm cancelling a restored form clears the kept copy, and the form opens with the saved values", async ({
  context,
  page,
}) => {
  const { member, path } = await openProfile(context, page);
  const values = profileValues();
  await fillProfile(page, values);
  await COOKIE_GONE.end(context, member);
  await click(profileForm(page).save);
  await expectSignedOut(page);
  await goToSignIn(page);
  await fillSignIn(page, member);
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expectProfileFilled(page, values);

  await click(control(page, "Cancel"));
  await leave(page);
  await expect(page).toHaveURL(
    (url) => url.pathname === `/members/${member.id}`,
  );
  await expectNotStored(page, values.preferred, values.pronouns, values.phone);

  await page.goto(path);
  await expect(profileForm(page).preferred).toHaveValue("");
  await expect(profileForm(page).phone).toHaveValue("");
});

// ---- New role: checkboxes ----------------------------------------------------

test("Confirm a new role's name and ticked permissions come back after signing in again, and Create role saves them", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember("change-permissions");
  const name = `Kept role ${tag()}`;
  const made = () => getDb().select().from(roles).where(eq(roles.name, name));
  const dues = page.getByRole("checkbox", { name: /^Manage dues and fees/ });
  const ledger = page.getByRole("checkbox", { name: /^Manage the ledger/ });
  const create = page.getByRole("button", { name: "Create role" });
  try {
    await startSession(context, member);
    await page.goto("/permissions/roles/new");
    await page.getByLabel("Name", { exact: true }).fill(name);
    await dues.check();
    await ledger.check();
    await ENDED_ON_SERVER.end(context, member);

    await click(create);
    await expectSignedOut(page);
    expect(await made()).toHaveLength(0);
    await goToSignIn(page);
    await fillSignIn(page, member);

    await expect(page).toHaveURL(
      (url) => url.pathname === "/permissions/roles/new",
    );
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(name);
    await expect(dues).toBeChecked();
    await expect(ledger).toBeChecked();
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await shot(page, testInfo, "role-restored");

    await click(create);
    await expect(page.getByText("Role created.")).toBeVisible();
    const [role] = await made();
    expect(
      await getDb()
        .select()
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, role!.id)),
    ).toHaveLength(2);
    await expectNotStored(page, name);
  } finally {
    await getDb().delete(roles).where(eq(roles.name, name));
    await getDb().delete(roles).where(eq(roles.id, member.roleId!));
  }
});

test("Confirm a second new role keeps a permission the first one also had, ticked, after signing in again", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "the same at both widths");
  const member = await makeMember("change-permissions");
  const t = tag();
  const [first, second] = [`First role ${t}`, `Second role ${t}`];
  const name = page.getByLabel("Name", { exact: true });
  const dues = page.getByRole("checkbox", { name: /^Manage dues and fees/ });
  const create = page.getByRole("button", { name: "Create role" });
  const created = page.getByText("Role created.");
  try {
    await startSession(context, member);
    // The list first, then on to the form, so that Back returns to it.
    await page.goto("/permissions");
    const newRole = control(page.getByRole("main"), "New role").first();
    await expectHydrated(newRole);
    await click(newRole);
    await name.fill(first);
    await dues.check();
    await click(create);
    await expect(created).toBeVisible();
    await expect(page).toHaveURL((url) => url.pathname === "/permissions");

    await back(page);
    await expect(name).toHaveValue("");
    await expect(dues).not.toBeChecked();
    await name.fill(second);
    await dues.check();
    await ENDED_ON_SERVER.end(context, member);

    await saveRefusedThenSignIn(page, member, create);
    await expect(name).toHaveValue(second);
    await expect(dues).toBeChecked();
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);

    await click(create);
    await expect
      .poll(() =>
        getDb()
          .select({ permission: rolePermissions.permission })
          .from(roles)
          .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
          .where(eq(roles.name, second)),
      )
      .toHaveLength(1);
  } finally {
    for (const made of [first, second]) {
      await getDb().delete(roles).where(eq(roles.name, made));
    }
    await getDb().delete(roles).where(eq(roles.id, member.roleId!));
  }
});

// ---- passwords ---------------------------------------------------------------

test("Confirm Change email comes back with the new address and an empty password, and the password is never kept", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember();
  const newEmail = `kept-${tag()}@example.test`;
  const email = page.getByLabel("New email");
  const password = page.getByLabel("Password", { exact: true });
  const send = page.getByRole("button", { name: "Send link" });
  await startSession(context, member);
  await page.goto("/settings/account/email");
  await email.fill(newEmail);
  await password.fill(PASSWORD);
  await COOKIE_GONE.end(context, member);

  await click(send);
  await expectSignedOut(page);
  await expectNotStored(page, PASSWORD);
  await goToSignIn(page);
  await expectStored(page, newEmail);
  await expectNotStored(page, PASSWORD);
  await fillSignIn(page, member);

  await expect(page).toHaveURL(
    (url) => url.pathname === "/settings/account/email",
  );
  await expect(email).toHaveValue(newEmail);
  await expect(password).toHaveValue("");
  await expectNotStored(page, PASSWORD);
  await shot(page, testInfo, "email-restored-password-empty");

  await password.fill(PASSWORD);
  await click(send);
  await expect(page.getByText("Link sent.")).toBeVisible();
  await expectNotStored(page, newEmail, PASSWORD);
});

test("Confirm Change password, saved while signed out, asks to sign in and keeps none of the passwords", async ({
  context,
  page,
}) => {
  const member = await makeMember();
  const current = page.getByLabel("Current password");
  const next = page.getByLabel("New password", { exact: true });
  const confirm = page.getByLabel("Confirm new password");
  await startSession(context, member);
  await page.goto("/settings/account/password");
  await current.fill(PASSWORD);
  await next.fill(NEW_PASSWORD);
  await confirm.fill(NEW_PASSWORD);
  await ENDED_ON_SERVER.end(context, member);

  await click(page.getByRole("button", { name: "Change password" }));
  await expectSignedOut(page);
  await expectNotStored(page, PASSWORD, NEW_PASSWORD);
  await goToSignIn(page);
  await expectNotStored(page, PASSWORD, NEW_PASSWORD);
  await fillSignIn(page, member);

  await expect(page).toHaveURL(
    (url) => url.pathname === "/settings/account/password",
  );
  await expect(current).toHaveValue("");
  await expect(next).toHaveValue("");
  await expect(confirm).toHaveValue("");
  await expectNotStored(page, PASSWORD, NEW_PASSWORD);
});

// ---- a shared device ---------------------------------------------------------

test("Confirm a different member who signs in on the same tab sees none of what was typed, and the kept copy is gone", async ({
  context,
  page,
}, testInfo) => {
  const first = await makeMember();
  const second = await makeMember();
  const newEmail = `private-${tag()}@example.test`;
  const email = page.getByLabel("New email");
  await startSession(context, first);
  await page.goto("/settings/account/email");
  await email.fill(newEmail);
  await COOKIE_GONE.end(context, first);
  await click(page.getByRole("button", { name: "Send link" }));
  await expectSignedOut(page);
  await goToSignIn(page);
  await expectStored(page, newEmail);

  await fillSignIn(page, second);
  // Only a finished sign-in leaves the sign-in screen. The button is renamed
  // while the request is in flight, so its absence would not show that, and
  // opening another page then would cancel the sign-in.
  await expect(page).toHaveURL(
    (url) => url.pathname === "/settings/account/email",
  );
  // Checked where signing in lands, before a reload could clear what showed.
  await expectNotStored(page, newEmail);
  await expect(email).toHaveValue("");
  await page.goto("/settings/account/email");
  // The kept copy goes first, so an empty field isn't just one not filled yet.
  await expectNotStored(page, newEmail);
  await expect(email).toHaveValue("");
  await shot(page, testInfo, "other-member-empty-form");
});

// ---- the typed-code page -----------------------------------------------------

for (const ending of ENDINGS) {
  test(`Confirm a code typed at /check-in is still there after signing in again, when ${ending.how}`, async ({
    context,
    page,
  }, testInfo) => {
    const member = await makeMember();
    // No event has this code, so checking in can only refuse it.
    const code = "Q7ZK4W";
    const field = page.getByRole("textbox", { name: "Code", exact: true });
    const send = page.getByRole("button", { name: "Check in", exact: true });
    await startSession(context, member);
    await page.goto("/check-in");
    await field.fill(code);
    await ending.end(context, member);

    await click(send);
    await expectSignedOut(page);
    await goToSignIn(page);
    await fillSignIn(page, member);

    await expect(page).toHaveURL((url) => url.pathname === "/check-in");
    await expect(field).toHaveValue(code);
    await shot(page, testInfo, "code-restored");

    await click(send);
    await expect(
      page.getByText(
        /That code has expired\.|No event has check-in open right now\./,
      ),
    ).toBeVisible();
    await expect(signedOutDialog(page)).toHaveCount(0);
  });
}

test("Confirm a task's form keeps a typed answer through a file upload and a reload, and signing in again brings back both the answer and the file to send", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember();
  // No sections: a form with sections keeps its own draft in the browser.
  const task = await makeFormTask({
    officer: await makeOfficer(),
    members: [member],
    questions: [
      { kind: "short", label: "Full name", required: true },
      { kind: "file", label: "Transcript" },
    ],
  });
  // A reload with unsent answers may ask first.
  page.on("dialog", (dialog) => void dialog.accept());
  const name = page.getByLabel("Full name");
  const typed = `Alex ${tag()}`;
  const uploaded = page.getByRole("button", { name: "Remove transcript.pdf" });
  const chooseFile = async () => {
    const chooser = page.waitForEvent("filechooser");
    await click(
      page
        .getByRole("button", { name: /^choose (a )?files?$/i })
        .filter({ visible: true }),
    );
    await (
      await chooser
    ).setFiles({
      name: "transcript.pdf",
      mimeType: "application/pdf",
      buffer: onePagePdf("Transcript"),
    });
    await expect(uploaded).toBeVisible();
  };
  try {
    await startSession(context, member);
    await page.goto(`/tasks/${task.id}/answer`);
    await name.fill(typed);
    await COOKIE_GONE.end(context, member);
    await click(page.getByRole("button", { name: "Send answers" }));
    await expectSignedOut(page);
    await goToSignIn(page);
    await fillSignIn(page, member);
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/answer$`));
    await expect(name).toHaveValue(typed);

    // Until something else happens, a reload brings the answer back.
    await page.reload();
    await expect(name).toHaveValue(typed);

    await chooseFile();
    await expect(name).toHaveValue(typed);
    await shot(page, testInfo, "restored form after an upload");

    // An uploaded file is kept with the answers, sent or not.
    await page.reload();
    await expect(name).toHaveValue(typed);
    await expect(uploaded).toBeVisible();

    // Signed out with a file chosen: it comes back too, so it isn't left off.
    await COOKIE_GONE.end(context, member);
    await click(page.getByRole("button", { name: "Send answers" }));
    await expectSignedOut(page);
    await goToSignIn(page);
    await fillSignIn(page, member);
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/answer$`));
    await expect(name).toHaveValue(typed);
    await expect(uploaded).toBeVisible();
    await shot(page, testInfo, "answer and file restored");
    expect(await readSubmissions(task.id)).toEqual([]);

    await click(page.getByRole("button", { name: "Send answers" }));
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
    const [fullName, transcript] = task.questions;
    await expect
      .poll(async () => (await readSubmissions(task.id))[0]?.answers)
      .toMatchObject({
        [fullName!.id]: typed,
        [transcript!.id]: { name: "transcript.pdf" },
      });
  } finally {
    // Upload records show on a page every test shares.
    await getDb().$client.query(
      "delete from stored_files where belongs_to_type = 'task-submission' and belongs_to_id like $1",
      [`${task.id}:%`],
    );
  }
});

// ---- a form that asks before it's left ----------------------------------------

test("Confirm Sign in from You're signed out on New event with an unsaved title asks no Leave site question, and the title comes back", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeMember("edit-all-calendars");
  const requirement = `Service ${tag()}`;
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: requirement, kind: "hours" },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const title = `Kept event ${tag()}`;
  const titleField = page.getByLabel("Title");
  const attending = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  await startSession(context, member);
  await page.goto("/events/new");
  // Real clicks and key presses: without them the browser never asks.
  await click(titleField);
  await titleField.pressSequentially(title);
  // The rest of what a save needs, so it gets as far as the server.
  const picker = attending.getByLabel("Requirement");
  if ((await picker.evaluate((el) => el.tagName)) === "SELECT") {
    await picker.selectOption({ label: requirement });
  } else {
    await click(picker);
    await click(page.getByRole("option", { name: requirement }));
  }
  await attending.getByLabel("Credit", { exact: true }).fill("1h");
  await expect.poll(() => asksBeforeLeaving(page)).toBe(true);
  await COOKIE_GONE.end(context, member);
  await click(page.getByRole("button", { name: "Create event" }));
  await expectSignedOut(page);

  const asked = recordDialogs(page);
  await goToSignIn(page);
  expect(asked, "the browser asked before leaving").toEqual([]);
  await fillSignIn(page, member);

  await expect(page).toHaveURL((url) => url.pathname === "/events/new");
  await expect(titleField).toHaveValue(title);
  await shot(page, testInfo, "new-event-title-restored");
});

// ---- Downloads ---------------------------------------------------------------

const downloadButton = (page: Page) =>
  page.getByRole("button", { name: "Download CSV", exact: true });

/** Every file the page hands the browser from here on. */
function recordDownloads(page: Page) {
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  return downloads;
}

/** A Treasurer who may download, owing a fee so that Who owes what lists someone. */
async function makeDownloadingTreasurer() {
  const treasurer = await makeMember("manage-dues-and-fees", "download-csvs");
  await arrangeFee(treasurer, {
    name: `Signed out ${tag()}`,
    amount: "5",
    memberIds: [treasurer.id],
  });
  return treasurer;
}

test("Confirm a refused Download CSV says the file didn't download, and after signing in the button has to be pressed again", async ({
  context,
  page,
}, testInfo) => {
  const treasurer = await makeDownloadingTreasurer();
  await startSession(context, treasurer);
  await page.goto("/money");
  await expect(downloadButton(page)).toBeVisible();
  const address = page.url();
  const downloads = recordDownloads(page);
  await ENDED_ON_SERVER.end(context, treasurer);

  await click(downloadButton(page));
  await expectSignedOut(page, DOWNLOAD_REFUSED_TEXT);
  expect(downloads).toHaveLength(0);
  await shot(page, testInfo, "signed out on a download");

  await goToSignIn(page);
  await fillSignIn(page, treasurer);
  await expect(page).toHaveURL(address);
  await expect(downloadButton(page)).toBeVisible();
  await expect(signedOutDialog(page)).toBeHidden();
  expect(downloads, "nothing downloads by itself").toHaveLength(0);

  const [file] = await Promise.all([
    page.waitForEvent("download"),
    click(downloadButton(page)),
  ]);
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  expect(downloads).toHaveLength(1);
});

test("Confirm a refused ledger download says the file didn't download, and gives no file", async ({
  context,
  page,
}) => {
  const keeper = await makeMember("manage-the-ledger", "download-csvs");
  await startSession(context, keeper);
  await page.goto("/money?tab=ledger");
  await expect(downloadButton(page)).toBeVisible();
  const downloads = recordDownloads(page);
  await COOKIE_GONE.end(context, keeper);

  await click(downloadButton(page));
  await expectSignedOut(page, DOWNLOAD_REFUSED_TEXT);
  expect(downloads).toHaveLength(0);
});

test("Confirm after a refused download and Not now, a refused Copy emails says nothing was copied", async ({
  context,
  page,
}) => {
  const treasurer = await makeDownloadingTreasurer();
  await startSession(context, treasurer);
  await page.goto("/money");
  const copy = page.getByRole("button", { name: "Copy emails", exact: true });
  await expect(downloadButton(page)).toBeVisible();
  await expect(copy).toBeVisible();
  await ENDED_ON_SERVER.end(context, treasurer);

  await click(downloadButton(page));
  const dialog = await expectSignedOut(page, DOWNLOAD_REFUSED_TEXT);
  await click(control(dialog, "Not now"));
  await expect(dialog).toBeHidden();

  await click(copy);
  await expectSignedOut(page, COPY_REFUSED_TEXT);
});

// ---- Add file: a dialog whose fields come with the link's check ----------------

/**
 * Names a checked link in Add file, is signed out pressing "Add file", and signs
 * in again, which lands on Manage shared files with the dialog closed.
 */
async function signedOutNamingLink(context: BrowserContext, page: Page) {
  const member = await makeMember("manage-shared-files");
  const file = await driveFile({ name: `Rush plan ${tag()}`, anyone: true });
  const typed = `Kept name ${tag()}`;
  const dialog = page.getByRole("dialog", { name: "Add file" });
  const fields = {
    dialog,
    link: dialog.getByRole("textbox", { name: "Link" }),
    name: dialog.getByRole("textbox", { name: "Name in APO App" }),
    add: dialog.getByRole("button", { name: "Add file", exact: true }),
  };
  await startSession(context, member);
  await openAddLink(page);
  await enterLink(dialog, file.link);
  await expect(fields.name).toHaveValue(file.name);
  await fields.name.fill(typed);
  await COOKIE_GONE.end(context, member);

  await click(fields.add);
  await expectSignedOut(page);
  await goToSignIn(page);
  await expectStored(page, file.link, typed);
  await fillSignIn(page, member);
  await expect(page).toHaveURL((url) => url.pathname === "/files/manage");
  return { file, typed, ...fields };
}

test("Confirm a link and name typed in Add file come back after signing in again, are still there after a reload, and go once the file is added", async ({
  context,
  page,
}, testInfo) => {
  const { file, typed, dialog, link, name, add } = await signedOutNamingLink(
    context,
    page,
  );

  // The dialog is closed after signing in; opening it again brings both back.
  const reopen = async () => {
    await click(page.getByRole("button", { name: "Add file", exact: true }));
    await expect(
      dialog.getByRole("radio", { name: "Link", exact: true }),
    ).toBeChecked();
    await expect(link).toHaveValue(file.link);
    // Leaving the link field checks it, which is what shows the name.
    await link.focus();
    await link.blur();
    await expect(dialog.getByText("Anyone can open it")).toBeVisible();
    await expect(name).toHaveValue(typed);
  };
  await reopen();
  await shot(page, testInfo, "add-file-restored");

  // Nothing is saved yet, so the copy is still needed.
  await page.reload();
  await reopen();

  await click(add);
  await expect(
    page.getByText(`Added ${typed}. Members will be notified.`),
  ).toBeVisible();
  await expectNotStored(page, file.link, typed);
});

test("Confirm a different link put in place of the restored one in Add file shows its own title, not the name typed for the old one", async ({
  context,
  page,
}) => {
  const { file, typed, dialog, link, name, add } = await signedOutNamingLink(
    context,
    page,
  );
  const other = await driveFile({ name: `Budget ${tag()}`, anyone: true });
  await click(page.getByRole("button", { name: "Add file", exact: true }));
  await expect(link).toHaveValue(file.link);

  await enterLink(dialog, other.link);
  await expect(dialog.getByText("Anyone can open it")).toBeVisible();
  await expect(name).toHaveValue(other.name);
  // What's added is what the dialog still holds by then.
  await click(add);
  await expect(
    page.getByText(`Added ${other.name}. Members will be notified.`),
  ).toBeVisible();
  await expect(page.getByText(typed)).toHaveCount(0);
});
