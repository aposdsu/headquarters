import { randomUUID } from "node:crypto";
import type { BrowserContext, Download, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createAccount } from "../../server/accounts.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  members,
  rolePermissions,
  roles,
  sessions,
} from "../../server/db/schema.ts";
import { sessionCookies } from "../support/auth";
import { test, expect } from "../support/test";
import { arrangeFee } from "./dues-helpers";
import { execMemberId } from "./events-helpers";
import { THIS_TERM } from "./roster-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { asksBeforeLeaving, recordDialogs } from "./sign-out-helpers";

// A member whose session ends while a form is open: the save opens "You're
// signed out", signing in brings them back with what they typed, and they save
// again. Checked on a few forms that stand for the rest: Edit profile (text
// fields, selects, a visibility menu), New role (checkboxes), Change email and
// Change password (passwords), and the typed-code page at /check-in.
//
// A file a button makes that is refused for the same reason opens the same
// window in other words, since nothing typed is waiting to be saved. Checked on
// Who owes what (the shared Download CSV button) and on the ledger, which has a
// button of its own.
//
// Each test makes its own member, so parallel tests share nothing.
needsDatabase();

const PASSWORD = "a-long-made-up-password-for-tests";
const NEW_PASSWORD = "another-long-made-up-password";
const SIGNED_OUT = "You're signed out";
const SIGNED_OUT_TEXT =
  "Your session ended, so this wasn't saved. Sign in again and HQ brings you back here with what you typed.";
const DOWNLOAD_REFUSED_TEXT =
  "Your session ended, so the file didn't download. Sign in again and HQ brings you back here to download it.";

const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);

// Sign-in attempts are limited per client address, so each test has its own.
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
});

/** A member who signs in with PASSWORD, with these permissions this term. */
async function makeMember(...permissions: string[]) {
  const db = getDb();
  const t = tag();
  const email = `signed-out-${t}@example.test`;
  const { id: accountId } = await createAccount(db, {
    email,
    password: PASSWORD,
    name: `Pat ${t}`,
  });
  const [member] = await db
    .insert(members)
    .values({ firstName: "Pat", lastName: t, email, accountId })
    .returning({ id: members.id });
  let roleId: string | undefined;
  if (permissions.length) {
    const [role] = await db
      .insert(roles)
      .values({ name: `Signed out ${t}` })
      .returning({ id: roles.id });
    roleId = role!.id;
    await db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role!.id, permission })),
      );
    await db
      .insert(grants)
      .values({ roleId, termId: THIS_TERM, memberId: member!.id });
  }
  return { id: member!.id, accountId, email, roleId };
}

type Member = Awaited<ReturnType<typeof makeMember>>;

/** Signs in without the form. The 5-minute cached session cookie is left out. */
async function startSession(context: BrowserContext, member: Member) {
  const cookies = await sessionCookies(getDb(), member.email);
  await context.addCookies(cookies.filter((c) => !/session_data/.test(c.name)));
}

// The two ways a session ends under an open page.
type Ending = {
  how: string;
  end: (context: BrowserContext, member: Member) => Promise<void>;
};
const ENDINGS: Ending[] = [
  {
    how: "the session cookie is gone from the browser",
    end: async (context: BrowserContext) => {
      await context.clearCookies();
    },
  },
  {
    how: "the session was ended on the server",
    end: async (context: BrowserContext, member: Member) => {
      // The cached copy would otherwise answer for 5 more minutes.
      await context.clearCookies({ name: /session_data/ });
      await getDb()
        .delete(sessions)
        .where(eq(sessions.userId, member.accountId));
    },
  },
];
const [COOKIE_GONE, ENDED_ON_SERVER] = ENDINGS as [Ending, Ending];

const signedOutDialog = (page: Page) =>
  page
    .getByRole("dialog", { name: SIGNED_OUT })
    .or(page.getByRole("alertdialog", { name: SIGNED_OUT }));

/** The dialog, with its words and both buttons; a sheet along the bottom on phones. */
async function expectSignedOut(
  page: Page,
  text = SIGNED_OUT_TEXT,
): Promise<Locator> {
  const dialog = signedOutDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(text);
  await expect(control(dialog, "Sign in")).toBeVisible();
  await expect(control(dialog, "Not now")).toBeVisible();
  if (isPhone(page)) {
    const { width, height } = page.viewportSize()!;
    await expect
      .poll(async () => {
        const box = (await dialog.boundingBox())!;
        return [Math.round(box.width), Math.round(box.y + box.height)];
      })
      .toEqual([width, height]);
  }
  return dialog;
}

/** Everything sessionStorage holds, names and values, as one piece of text. */
const stored = (page: Page) =>
  page.evaluate(() => Object.entries(sessionStorage).flat().join("\n"));

async function expectStored(page: Page, ...values: string[]) {
  for (const value of values) {
    await expect
      .poll(() => stored(page), { message: `"${value}" is kept` })
      .toContain(value);
  }
}

async function expectNotStored(page: Page, ...values: string[]) {
  for (const value of values) {
    await expect
      .poll(() => stored(page), { message: `"${value}" is not kept` })
      .not.toContain(value);
  }
}

async function fillSignIn(page: Page, member: Member) {
  await page.getByLabel("Email").fill(member.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
}

/** From the dialog to the sign-in screen. */
async function goToSignIn(page: Page) {
  await click(control(signedOutDialog(page), "Sign in"));
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
}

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
    phone: `415 555 ${String(Math.floor(Math.random() * 10_000)).padStart(4, "0")}`,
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

test("Confirm after a refused download and Not now, a refused Copy emails says nothing was saved", async ({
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
  await expectSignedOut(page);
});
