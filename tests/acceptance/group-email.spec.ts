import type { Locator, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  answers,
  closeAgain,
  openWithoutScripts,
} from "./first-drawing-helpers";
import { loseAnswer } from "./lost-answer-helpers";
import { officerWith, query } from "./officer-table-helpers";
import { pickerRow, searchIn } from "./member-filters-helpers";
import { makeAccountType, makeMember, tag, THIS_TERM } from "./roster-helpers";
import { click, isPhone, needsDatabase, openMenu, shot } from "./shell-helpers";
import {
  WAYS,
  expectGone,
  expectNotOnScreen,
  expectNothingLeft,
  signInHeading,
  signOut,
  storedInBrowser,
} from "./sign-out-helpers";
import {
  expectNewMessageEachFailure,
  holdAndFail,
} from "./failed-tries-helpers";
import { escapeRegExp } from "./shared-files-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// The Group email screens: the list of sent emails, writing a new one, the
// preview, the confirmation, and the email's own page. What is sent, to whom,
// and the retries are in group-email.test.ts, and the switched-off server is in
// group-email.switches-off.spec.ts. Nothing here reaches Gmail: pressing Send
// only queues the job, which no test delivers.
//
// What the screens must offer (everything is found by role and visible text):
// - "Group email" is a link in the menu for an officer with "Email a group";
//   its page has a level 1 heading "Group email" and a "New email" button or
//   link; "Sent" lists each email with its subject as a link;
// - New email (level 1 heading "New email") has a "To" combobox (a picker that
//   chooses several and offers account types by their plural names), a
//   "Subject" text field, a "Message" rich-text box that starts with
//   "Hi ", a first name merge tag (a "First name" chip) and ",", an "Insert first name" button, and "Send" and "Preview"
//   buttons;
// - Preview and Send open a dialog; the confirmation's green button is "Send
//   email" and it has a "Cancel";
// - the email's page has the subject as its level 1 heading.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own officer, account types and members, and looks only
// for its own subject.

needsDatabase();

const main = (page: Page) => page.getByRole("main");

/** An account type whose plural name is what the picker shows. */
async function makeType(name: string) {
  const type = await makeAccountType(name);
  await query("update account_types set plural_name = $2 where id = $1", [
    type.id,
    name,
  ]);
  return type;
}

/** An officer who may email a group, with a contact email of their own. */
async function makeSender(...also: string[]) {
  const officer = await officerWith("email-a-group", ...also);
  await query("update members set first_name = 'Priya' where id = $1", [
    officer.id,
  ]);
  return officer;
}

async function typeMembers(typeId: string, count: number, last: string) {
  const people = [];
  for (let i = 0; i < count; i++) {
    people.push(
      await makeMember({ lastName: `${last}${i}`, typeId, termId: THIS_TERM }),
    );
  }
  return people;
}

async function open(
  page: Page,
  officer: { email: string },
  path = "/group-email",
) {
  await signIn(page.context(), officer.email);
  await page.goto(path);
}

async function chooseTo(page: Page, name: string) {
  const to = page.getByRole("combobox", { name: /^To/ });
  await searchIn(page, to, name);
  await click(pickerRow(page, name));
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) await click(done);
  else await page.keyboard.press("Escape");
}

const subjectField = (page: Page) =>
  page.getByRole("textbox", { name: "Subject" });
const messageBox = (page: Page) =>
  page.getByRole("textbox", { name: "Message" });
/** The first name merge tags in a box, shown as chips: one piece each, read as "First name, filled in for each member". */
// Only the visible ones: after Send the New email page stays in the document,
// hidden, with its own editor's chip inside.
const nameTags = (scope: Page | Locator) =>
  scope
    .getByLabel("First name, filled in for each member")
    .filter({ visible: true });

async function startEmail(page: Page, officer: { email: string }) {
  await open(page, officer);
  await click(
    page
      .getByRole("button", { name: "New email" })
      .or(page.getByRole("link", { name: "New email" })),
  );
  await expect(
    page.getByRole("heading", { name: "New email", level: 1 }),
  ).toBeVisible();
}

/** A sent email put straight into the database, as it would be after the job. */
async function plantEmail(
  sentBy: string,
  subject: string,
  over: { typeId?: string; skipped?: number; recipients?: number } = {},
) {
  const id = randomUUID();
  await query(
    `insert into group_emails (id, sent_by_member_id, subject, body, recipient_count, skipped_bounced)
       values ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      sentBy,
      subject,
      "<p>Hi {first name}, dues are due.</p>",
      over.recipients ?? 2,
      over.skipped ?? 0,
    ],
  );
  if (over.typeId) {
    await query(
      "insert into group_email_audiences (group_email_id, account_type_id) values ($1, $2)",
      [id, over.typeId],
    );
  }
  return id;
}

test("Confirm an officer with Email a group has Group email in the menu and its page lists the emails sent by anyone, newest first", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const other = await makeMember({ lastName: `Other${t}`, signIn: true });
  const type = await makeType(`Mailed${t}`);
  await plantEmail(other.id, `Older news ${t}`, { typeId: type.id });
  await plantEmail(other.id, `Newer news ${t}`, {
    typeId: type.id,
    skipped: 1,
  });
  await query(
    "update group_emails set sent_at = now() - interval '2 days' where subject = $1",
    [`Older news ${t}`],
  );

  await open(page, sender, "/");
  const menu = await openMenu(page);
  await click(menu.getByRole("link", { name: "Group email", exact: true }));
  await expect(
    page.getByRole("heading", { name: "Group email", level: 1 }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: "New email" })
      .or(page.getByRole("link", { name: "New email" })),
  ).toBeVisible();

  const newer = main(page).getByText(`Newer news ${t}`).first();
  const older = main(page).getByText(`Older news ${t}`).first();
  await expect(newer).toBeVisible();
  await expect(older).toBeVisible();
  const [a, b] = await Promise.all([newer.boundingBox(), older.boundingBox()]);
  expect(a!.y, "newest first").toBeLessThan(b!.y);
  await expect(main(page)).toContainText("1 skipped");
  await expect(main(page)).toContainText(`Mailed${t}`);
  await shot(page, testInfo, "group-email-list");
});

test("Confirm a member without Email a group has no Group email in the menu and its page offers no way to write one", async ({
  page,
}, testInfo) => {
  const plain = await officerWith("manage-the-roster");
  await open(page, plain, "/");
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Group email", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.goto("/group-email");
  await expect(page.getByRole("button", { name: "New email" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New email" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Sent" })).toHaveCount(0);
  await shot(page, testInfo, "group-email-no-permission");
});

test("Confirm New email starts with a greeting, shows the From and Replies go to boxes, and Insert first name puts the first name merge tag in", async ({
  page,
}, testInfo) => {
  const sender = await makeSender();
  await startEmail(page, sender);
  await expect(messageBox(page)).toContainText("Hi");
  await expect(nameTags(messageBox(page))).toHaveCount(1);
  await expect(nameTags(messageBox(page))).toContainText("First name");
  await expect(messageBox(page)).not.toContainText("{first name}");
  await expect(main(page)).toContainText("notifications@");
  await expect(main(page)).toContainText("Replies go to you");
  await expect(main(page)).toContainText(sender.email);
  await expect(main(page)).toContainText(
    "Saved filters are counted again when you send.",
  );
  // The chip and its tooltip explain themselves, so no hint sits under the label.
  await expect(main(page)).not.toContainText(
    "becomes each member's first name",
  );
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview" })).toBeVisible();

  await click(messageBox(page));
  await page.keyboard.press("Control+End");
  await click(page.getByRole("button", { name: "Insert first name" }));
  await expect(nameTags(messageBox(page))).toHaveCount(2);
  await expect(messageBox(page)).not.toContainText("{first name}");
  await shot(page, testInfo, "group-email-new");
});

test("Confirm the first name merge tag, shown as a chip, explains itself with a tooltip when pointed at", async ({
  page,
}) => {
  const sender = await makeSender();
  await startEmail(page, sender);
  await nameTags(messageBox(page)).hover();
  await expect(
    page.getByRole("tooltip").filter({
      hasText: "Each member sees their own first name here.",
    }),
  ).toBeVisible();
});

test("Confirm the first name merge tag is one piece: Delete beside it removes all of it, and the toolbar button puts it back", async ({
  page,
}) => {
  const sender = await makeSender();
  await startEmail(page, sender);
  await click(messageBox(page));
  await page.keyboard.press("Control+Home");
  // "Hi " is three steps; the chip is next.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await expect(nameTags(messageBox(page))).toHaveCount(0);
  await expect(messageBox(page)).not.toContainText("First name");
  await expect(messageBox(page)).not.toContainText("{");

  await click(page.getByRole("button", { name: "Insert first name" }));
  await expect(nameTags(messageBox(page))).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await expect(nameTags(messageBox(page))).toHaveCount(0);
});

test("Confirm typing {first name} in any capitals, or pasting it, makes a first name merge tag", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const sender = await makeSender();
  await startEmail(page, sender);
  await click(messageBox(page));
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Dear {First Name}");
  await expect(nameTags(messageBox(page))).toHaveCount(2);
  await expect(messageBox(page)).not.toContainText("{");

  await page.evaluate(() =>
    navigator.clipboard.writeText(" and {FIRST NAME} and {first name}"),
  );
  await page.keyboard.press("Control+V");
  await expect(nameTags(messageBox(page))).toHaveCount(4);
  await expect(messageBox(page)).not.toContainText("{");
});

test("Confirm Insert first name inside a bulleted list item puts the chip in that item, and Preview shows a real name there", async ({
  page,
}) => {
  const sender = await makeSender();
  await startEmail(page, sender);
  await click(messageBox(page));
  await page.keyboard.press("Control+End");
  await click(page.getByRole("button", { name: "Bulleted list" }));
  await page.keyboard.type("Item one");
  await click(page.getByRole("button", { name: "Insert first name" }));

  const item = messageBox(page).locator("li").filter({ hasText: "Item one" });
  await expect(nameTags(item)).toHaveCount(1);
  await expect(nameTags(messageBox(page))).toHaveCount(2);

  await click(page.getByRole("button", { name: "Preview" }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.locator("li").filter({ hasText: "Item one" }),
  ).toContainText(/Item one\s*\S+/);
  await expect(dialog).not.toContainText("First name");
  await expect(dialog).not.toContainText("{first name}");
});

test("Confirm typing {First Name} after leaving a bulleted list with Enter twice keeps the chip on the same line as its text", async ({
  page,
}) => {
  const sender = await makeSender();
  await startEmail(page, sender);
  await click(messageBox(page));
  await page.keyboard.press("Control+End");
  await click(page.getByRole("button", { name: "Bulleted list" }));
  await page.keyboard.type("Item one");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Dear {First Name}");

  // Chrome nests the list and the new line inside the empty paragraph they
  // started in, so the outer paragraph holds "Dear" too: the line is the
  // innermost paragraph that does.
  const line = messageBox(page)
    .locator("p")
    .filter({ hasText: "Dear" })
    .filter({ hasNot: page.locator("p") });
  await expect(line).toHaveCount(1);
  await expect(nameTags(line)).toHaveCount(1);
  // Not left on a line of its own.
  await expect(
    messageBox(page)
      .locator("p")
      .filter({ hasNotText: /\S/ })
      .filter({
        has: nameTags(messageBox(page)),
      }),
  ).toHaveCount(0);
  await expect(messageBox(page)).not.toContainText("{");
});

test("Confirm choosing an audience shows how many members it covers and how many will be skipped because their email bounces", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Pledges${t}`);
  const people = await typeMembers(type.id, 3, `Pledge${t}`);
  await query("update members set email_bounced_at = now() where id = $1", [
    people[0]!.id,
  ]);

  await startEmail(page, sender);
  await chooseTo(page, `Pledges${t}`);
  await expect(main(page)).toContainText(`Pledges${t}`);
  await expect(main(page)).toContainText("Covers 3 members");
  await expect(main(page)).toContainText(
    "1 will be skipped because their email bounces.",
  );
  await shot(page, testInfo, "group-email-covers");
});

test("Confirm pressing Send with nothing filled in shows what to fix and sends nothing", async ({
  page,
}, testInfo) => {
  const sender = await makeSender();
  await startEmail(page, sender);
  await click(messageBox(page));
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await click(page.getByRole("button", { name: "Send", exact: true }));
  await expect(page.getByText("Choose who gets this email.")).toBeVisible();
  await expect(page.getByText("Add a subject.")).toBeVisible();
  await expect(page.getByText("Write a message.")).toBeVisible();
  await expect(page.getByText("Fix 3 problems before sending.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await shot(page, testInfo, "group-email-errors");
});

test("Confirm a word in braces other than first name is refused before sending", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Brothers${t}`);
  await typeMembers(type.id, 1, `Brother${t}`);
  await startEmail(page, sender);
  await chooseTo(page, `Brothers${t}`);
  await subjectField(page).fill(`Hello ${t}`);
  await click(messageBox(page));
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Dear {name}");
  await click(page.getByRole("button", { name: "Send", exact: true }));
  await expect(
    page.getByText(
      "The app only fills in first names. Change or remove {name}.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await shot(page, testInfo, "group-email-bad-word");
});

test("Confirm Preview shows the email as a member will get it with the officer as the reply address, and sends nothing", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Mailed${t}`);
  await typeMembers(type.id, 2, `Active${t}`);
  await startEmail(page, sender);

  await subjectField(page).fill(`Spring kickoff ${t}`);
  await click(page.getByRole("button", { name: "Preview" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Nobody is chosen yet, so this shows your own name.",
  );
  await expect(dialog).toContainText("No recipients");
  await click(dialog.getByRole("button", { name: "Close" }));

  await chooseTo(page, `Mailed${t}`);
  await click(page.getByRole("button", { name: "Preview" }));
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Preview" })).toBeVisible();
  await expect(dialog).toContainText(/As .+ will get it\./);
  await expect(dialog.getByText("Show another member")).toBeVisible();
  // The From name is the app's name from settings (the chapter's saved name
  // plus " App"), which the shared test database doesn't set, so only the
  // "App" ending and the sending address are checked.
  await expect(dialog).toContainText(/App\s*<notifications@/);
  await expect(dialog).toContainText(`Reply to`);
  await expect(dialog).toContainText(sender.email);
  await expect(dialog).toContainText(`Spring kickoff ${t}`);
  await expect(dialog).not.toContainText("{first name}");
  // The merge tag is filled in with a real name, so it never reads "First name".
  await expect(dialog).toContainText(/Hi \S+,/);
  await expect(dialog).not.toContainText("Hi First name");
  await expect(dialog).not.toContainText(/unsubscribe/i);
  await shot(page, testInfo, "group-email-preview");
  await click(dialog.getByRole("button", { name: "Close" }));

  const queued = await query("select 1 from group_emails where subject = $1", [
    `Spring kickoff ${t}`,
  ]);
  expect(queued).toHaveLength(0);
});

test("Confirm Send asks first, names the audience and who replies, lists the skipped members, and Cancel sends nothing", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Mailed${t}`);
  const people = await typeMembers(type.id, 3, `Active${t}`);
  await query(
    "update members set email_bounced_at = now(), first_name = 'Grace', last_name = $2 where id = $1",
    [people[0]!.id, `Liu${t}`],
  );
  await startEmail(page, sender);
  await chooseTo(page, `Mailed${t}`);
  await subjectField(page).fill(`Dues reminder ${t}`);
  await click(page.getByRole("button", { name: "Send", exact: true }));

  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Send this email to 2 members?" }),
  ).toBeVisible();
  await expect(dialog).toContainText("Sent to each member separately.");
  await expect(dialog).toContainText(`Replies go to ${sender.email}.`);
  await expect(dialog).toContainText(`Mailed${t}`);
  await expect(dialog).toContainText("1 skipped");
  await expect(dialog).toContainText(`Their email bounces: Grace Liu${t}.`);
  await shot(page, testInfo, "group-email-confirm");
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toHaveCount(0);

  const saved = await query("select 1 from group_emails where subject = $1", [
    `Dues reminder ${t}`,
  ]);
  expect(saved).toHaveLength(0);
});

test("Confirm confirming Send queues the email once, opens its page as Sending with the audience and message as written, and lists it", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Mailed${t}`);
  const people = await typeMembers(type.id, 3, `Active${t}`);
  await query(
    "update members set email_bounced_at = now(), first_name = 'Noah', last_name = $2 where id = $1",
    [people[0]!.id, `Williams${t}`],
  );
  await startEmail(page, sender);
  await chooseTo(page, `Mailed${t}`);
  await subjectField(page).fill(`Chapter picnic ${t}`);
  await click(page.getByRole("button", { name: "Send", exact: true }));
  await click(
    page.getByRole("dialog").getByRole("button", { name: "Send email" }),
  );

  await expect(
    page.getByRole("heading", { name: `Chapter picnic ${t}`, level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("Sending to 2 members.")).toBeVisible();
  await expect(main(page)).toContainText(/Sending|Sent/);
  await expect(main(page)).toContainText(`Mailed${t}`);
  await expect(main(page)).toContainText(`Replies go to ${sender.email}`);
  // The email's page shows the merge tag as a chip, not a name and not braces.
  await expect(nameTags(main(page))).toHaveCount(1);
  await expect(main(page)).not.toContainText("{first name}");
  const skipped = main(page).getByRole("heading", { name: "Skipped" });
  await expect(skipped).toBeVisible();
  await expect(main(page)).toContainText(`Noah Williams${t}`);
  await expect(main(page)).toContainText("Email bounces");
  await expect(main(page)).toContainText(people[0]!.email);
  await shot(page, testInfo, "group-email-sent");

  const rows = await query<{ id: string; skipped_bounced: number }>(
    "select id, skipped_bounced from group_emails where subject = $1",
    [`Chapter picnic ${t}`],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]!.skipped_bounced).toBe(1);
  const jobs = await query("select 1 from outbox where key = $1", [
    `group-email:${rows[0]!.id}`,
  ]);
  expect(jobs).toHaveLength(1);

  await page.goto("/group-email");
  await expect(main(page)).toContainText(`Chapter picnic ${t}`);
});

test("Confirm another officer with Email a group opens an email someone else sent, and a member without it can't", async ({
  page,
  browser,
}, testInfo) => {
  const t = tag();
  const author = await makeMember({ lastName: `Author${t}`, signIn: true });
  const type = await makeType(`Graduates${t}`);
  const id = await plantEmail(author.id, `Homecoming ${t}`, {
    typeId: type.id,
  });
  const reader = await makeSender();
  await open(page, reader, `/group-email/${id}`);
  await expect(
    page.getByRole("heading", { name: `Homecoming ${t}`, level: 1 }),
  ).toBeVisible();
  await expect(main(page)).toContainText(`Author${t}`);
  await shot(page, testInfo, "group-email-someone-elses");

  const plain = await officerWith("manage-the-roster");
  const context = await browser.newContext();
  const other = await context.newPage();
  await signIn(context, plain.email);
  const response = await other.goto(`/group-email/${id}`);
  await expect(
    other.getByRole("heading", { name: `Homecoming ${t}`, level: 1 }),
  ).toHaveCount(0);
  expect(response!.status()).not.toBe(200);
  await context.close();
});

test("Confirm what is typed in New email is kept, and Discard draft empties it", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  await startEmail(page, sender);
  await subjectField(page).fill(`Half written ${t}`);
  await page.goto("/group-email");
  await click(
    page
      .getByRole("button", { name: "New email" })
      .or(page.getByRole("link", { name: "New email" })),
  );
  await expect(page.getByText("Draft restored.")).toBeVisible();
  await expect(subjectField(page)).toHaveValue(`Half written ${t}`);
  await click(page.getByRole("button", { name: "Discard draft" }));
  await expect(page.getByText("Draft discarded.")).toBeVisible();
  await expect(subjectField(page)).toHaveValue("");
  await shot(page, testInfo, "group-email-draft");
});

for (const way of WAYS) {
  test(`Confirm signing out from ${way} removes an officer's unsent group email draft from the browser, and Back doesn't bring it back`, async ({
    page,
  }, testInfo) => {
    test.skip(
      way === "the menu drawer" && !isPhone(page),
      "Only a phone has the menu drawer",
    );
    const t = tag();
    const sender = await makeSender();
    const typed = [`Private subject ${t}`, `Private message ${t}`];
    await startEmail(page, sender);
    await subjectField(page).fill(typed[0]!);
    await messageBox(page).fill(typed[1]!);
    // The draft really is kept before signing out.
    for (const text of typed) {
      await expect.poll(() => storedInBrowser(page)).toContain(text);
    }

    // Leave by the app's own menu, as a person would, without a reload.
    await click(page.getByRole("link", { name: "Home", exact: true }));
    await expect(page).toHaveURL(/\/$/);
    await signOut(page, way, sender.lastName);
    await shot(page, testInfo, "signed-out-with-email-draft");

    await expectNothingLeft(page, typed);
  });
}

test("Confirm signing out in one tab sends an open New email tab to the sign-in screen, with the unsent email neither stored nor on screen", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const typed = [`Private subject ${t}`, `Private message ${t}`];
  await startEmail(page, sender);
  await subjectField(page).fill(typed[0]!);
  await messageBox(page).fill(typed[1]!);
  for (const text of typed) {
    await expect.poll(() => storedInBrowser(page)).toContain(text);
  }

  const other = await context.newPage();
  await other.goto("/");
  await signOut(other, "the account menu", sender.lastName);

  // Nothing is done in the first tab: it has to leave on its own.
  await expect(signInHeading(page)).toBeVisible();
  await shot(page, testInfo, "other-tab-signed-out");
  await expectGone(page, typed);
  await expectNotOnScreen(page, typed);
});

const newEmail = (page: Page) =>
  page
    .getByRole("button", { name: "New email" })
    .or(page.getByRole("link", { name: "New email" }));

/** From an email's page to New email by the app's own links, with no reload. */
async function writeAnother(page: Page) {
  await click(
    page
      .getByRole("link", { name: /^(Back to )?Group email$/ })
      .filter({ visible: true })
      .first(),
  );
  await click(newEmail(page));
  await expect(
    page.getByRole("heading", { name: "New email", level: 1 }),
  ).toBeVisible();
}

const sendButton = (page: Page) =>
  page.getByRole("button", { name: "Send", exact: true });
const sendEmailButton = (page: Page) =>
  page.getByRole("dialog").getByRole("button", { name: "Send email" });
const emailHeading = (page: Page, subject: string) =>
  page.getByRole("heading", { name: subject, level: 1 });

const subjectsSentBy = async (memberId: string) =>
  (
    await query<{ subject: string }>(
      "select subject from group_emails where sent_by_member_id = $1 order by sent_at",
      [memberId],
    )
  ).map((r) => r.subject);

test("Confirm New email pressed again in the same visit, right after sending one, opens empty with no dialog, and a second email sends", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Mailed${t}`);
  await typeMembers(type.id, 2, `Active${t}`);
  await startEmail(page, sender);
  await chooseTo(page, `Mailed${t}`);
  await subjectField(page).fill(`First note ${t}`);
  await click(sendButton(page));
  await click(sendEmailButton(page));
  await expect(emailHeading(page, `First note ${t}`)).toBeVisible();

  await writeAnother(page);
  await expect(subjectField(page)).toHaveValue("");
  await expect(nameTags(messageBox(page))).toHaveCount(1);
  // The first email's pages are still in the document, hidden.
  await expect(main(page)).not.toContainText(`Mailed${t}`, {
    useInnerText: true,
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText("Draft restored.").filter({ visible: true }),
  ).toHaveCount(0);
  await shot(page, testInfo, "group-email-new-again");

  await chooseTo(page, `Mailed${t}`);
  await subjectField(page).fill(`Second note ${t}`);
  await click(sendButton(page));
  await click(sendEmailButton(page));
  await expect(emailHeading(page, `Second note ${t}`)).toBeVisible();
  expect(await subjectsSentBy(sender.id)).toEqual([
    `First note ${t}`,
    `Second note ${t}`,
  ]);
});

test("Confirm a changed second try at an email that had already gone out opens the first one saying what changed wasn't sent, sends nothing twice and keeps the changes as a draft", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Mailed${t}`);
  await typeMembers(type.id, 2, `Active${t}`);
  const first = `Room is 204 ${t}`;
  const changed = `Room is 310 ${t}`;
  await startEmail(page, sender);
  await chooseTo(page, `Mailed${t}`);
  await subjectField(page).fill(first);
  await click(sendButton(page));
  await expect(sendEmailButton(page)).toBeVisible();
  const seen = await loseAnswer(page, first);
  await click(sendEmailButton(page));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Couldn't send. Try again.");
  expect(seen.lost, "the answer to the send was lost").toBe(1);
  await expect.poll(() => subjectsSentBy(sender.id)).toEqual([first]);

  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toHaveCount(0);
  await subjectField(page).fill(changed);
  await click(sendButton(page));
  await click(sendEmailButton(page));
  await expect(emailHeading(page, first)).toBeVisible();
  await expect(main(page)).toContainText("Your first try did go out.", {
    useInnerText: true,
  });
  await expect(main(page)).toContainText(
    "What you changed after it wasn't sent.",
    { useInnerText: true },
  );
  await shot(page, testInfo, "group-email-first-try-went-out");
  expect(await subjectsSentBy(sender.id)).toEqual([first]);

  await writeAnother(page);
  await expect(
    page.getByText("Draft restored.").filter({ visible: true }),
  ).toBeVisible();
  await expect(subjectField(page)).toHaveValue(changed);
});

test("Confirm members with no email are counted as skipped beside bouncing ones, and Send asks about only the members who get a copy", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Mailed${t}`);
  await typeMembers(type.id, 1, `Active${t}`);
  const bouncing = await makeMember({
    firstName: "Grace",
    lastName: `Liu${t}`,
    typeId: type.id,
  });
  await query("update members set email_bounced_at = now() where id = $1", [
    bouncing.id,
  ]);
  await makeMember({
    firstName: "Zoe",
    lastName: `Martinez${t}`,
    email: null,
    typeId: type.id,
  });

  await startEmail(page, sender);
  await chooseTo(page, `Mailed${t}`);
  await expect(main(page)).toContainText("Covers 3 members");
  await expect(main(page)).toContainText(
    "1 will be skipped because their email bounces.",
  );
  await expect(main(page)).toContainText(
    "1 member has no email, so they won't get it.",
  );
  await subjectField(page).fill(`Who gets this ${t}`);
  await click(sendButton(page));

  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Send this email to 1 member?" }),
  ).toBeVisible();
  await expect(dialog).toContainText("2 skipped");
  await expect(dialog).toContainText(`Their email bounces: Grace Liu${t}.`);
  await expect(dialog).toContainText(`No email: Zoe Martinez${t}.`);
  await expect(dialog).not.toContainText(
    "Members in more than one are emailed once.",
  );
  await shot(page, testInfo, "group-email-no-address");
});

test("Confirm an audience with nobody to write to says so under To, and Send asks nothing and saves nothing", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  await makeType(`Nobody${t}`);
  const nobody = "No recipients. Choose someone else.";
  await startEmail(page, sender);
  await chooseTo(page, `Nobody${t}`);
  await expect(
    page.getByText(nobody).filter({ visible: true }).first(),
  ).toBeVisible();

  await subjectField(page).fill(`Into the void ${t}`);
  await click(sendButton(page));
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByText(nobody).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await shot(page, testInfo, "group-email-nobody");
  expect(await subjectsSentBy(sender.id)).toEqual([]);
});

test("Confirm the email's page keeps listing who was skipped after their address is corrected, and leaves out a member whose email bounces after getting a copy", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Mailed${t}`);
  const reached = await makeMember({
    lastName: `Reached${t}`,
    typeId: type.id,
  });
  const missed = await makeMember({ lastName: `Missed${t}`, typeId: type.id });
  await query("update members set email_bounced_at = now() where id = $1", [
    missed.id,
  ]);
  await startEmail(page, sender);
  await chooseTo(page, `Mailed${t}`);
  await subjectField(page).fill(`Keep the list ${t}`);
  await click(sendButton(page));
  await click(sendEmailButton(page));
  await expect(emailHeading(page, `Keep the list ${t}`)).toBeVisible();
  await expect(main(page)).toContainText(`Missed${t}`, {
    useInnerText: true,
  });

  const corrected = `corrected-${t}@example.test`;
  await query(
    "update members set email = $2, email_bounced_at = null where id = $1",
    [missed.id, corrected],
  );
  await query("update members set email_bounced_at = now() where id = $1", [
    reached.id,
  ]);
  await page.reload();
  await expect(
    main(page).getByRole("heading", { name: "Skipped" }),
  ).toBeVisible();
  await expect(main(page)).toContainText(`Missed${t}`);
  await expect(main(page)).toContainText("Address corrected");
  await expect(main(page)).toContainText(corrected);
  await expect(main(page)).not.toContainText(`Reached${t}`);
  await shot(page, testInfo, "group-email-address-corrected");
});

const ticked = (row: Locator) =>
  row.evaluate(
    (el) =>
      el.getAttribute("aria-selected") === "true" ||
      el.getAttribute("aria-checked") === "true" ||
      el.querySelector("input:checked") !== null,
  );

test("Confirm the picker says one saved filter at a time, and choosing a second saved filter unticks the first", async ({
  page,
}, testInfo) => {
  const t = tag();
  // Saved filters are offered only to someone who can save them.
  const sender = await makeSender("manage-the-roster");
  const type = await makeType(`Mailed${t}`);
  await typeMembers(type.id, 1, `Active${t}`);
  const filter = JSON.stringify({
    status: [type.id],
    position: [],
    pnmClass: [],
    signedIn: "",
    bounces: false,
    twoStepOff: false,
    rows: [],
  });
  for (const name of [`Early ${t}`, `Late ${t}`]) {
    await query(
      "insert into saved_filters (member_id, name, filter) values ($1, $2, $3::jsonb)",
      [sender.id, name, filter],
    );
  }
  await startEmail(page, sender);
  await searchIn(page, page.getByRole("combobox", { name: /^To/ }), t);
  await expect(page.getByText("Your saved filters")).toBeVisible();
  await expect(page.getByText("One saved filter at a time.")).toBeVisible();
  const early = page.getByRole("option", { name: new RegExp(`^Early ${t}`) });
  const late = page.getByRole("option", { name: new RegExp(`^Late ${t}`) });

  await click(early);
  await expect.poll(() => ticked(early)).toBe(true);
  await click(late);
  await expect.poll(() => ticked(late)).toBe(true);
  await expect.poll(() => ticked(early)).toBe(false);
  await shot(page, testInfo, "group-email-one-saved-filter");
});

/** A type with two members, and another that builds on it with one. */
async function makeBuiltOnTypes(t: string) {
  const base = await makeType(`Stem${t}`);
  const built = await makeType(`Branch${t}`);
  await query("update account_types set builds_on_id = $2 where id = $1", [
    built.id,
    base.id,
  ]);
  await typeMembers(base.id, 2, `Stem${t}`);
  await typeMembers(built.id, 1, `Branch${t}`);
  return { base, built };
}

test("Confirm choosing an account type for an email includes the types that build on it, and says so in the picker, the question before sending, the preview, the email's page and the list", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const { base, built } = await makeBuiltOnTypes(t);
  const names = `${base.name}, ${built.name}`;
  const subject = `Both kinds ${t}`;

  await startEmail(page, sender);
  await chooseTo(page, base.name);
  await expect(
    page.getByText(new RegExp(`^Includes ${built.name}$`)),
  ).toBeVisible();
  await expect(main(page)).toContainText(
    "To leave a type out, choose groups or positions instead.",
  );

  await searchIn(page, page.getByRole("combobox", { name: /^To/ }), built.name);
  const included = page.getByRole("option", {
    name: new RegExp(`^${built.name}`),
  });
  await expect(included).toBeDisabled();
  await expect(included).toContainText(`Included with ${base.name}`);
  await expect.poll(() => ticked(included)).toBe(true);
  await shot(page, testInfo, "group-email-included-type");
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) await click(done);
  else await page.keyboard.press("Escape");
  await expect(included).toHaveCount(0);

  await subjectField(page).fill(subject);
  await click(page.getByRole("button", { name: "Preview" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`sent this to ${names} through`);
  await click(dialog.getByRole("button", { name: "Close" }));
  await expect(dialog).toHaveCount(0);

  await click(sendButton(page));
  await expect(dialog).toContainText(
    `${base.name} · 3 members · includes ${built.name}`,
  );
  await click(sendEmailButton(page));
  await expect(emailHeading(page, subject)).toBeVisible();
  await expect(main(page)).toContainText(`To ${names}`, { useInnerText: true });

  await page.goto("/group-email");
  await expect(main(page)).toContainText(subject);
  await expect(main(page)).toContainText(names);
  await shot(page, testInfo, "group-email-list-included-types");
});

test("Confirm the preview says nobody chosen can get the email, shows the officer only as the reply address and names no audience in its footer", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Unreachable${t}`);
  const [only] = await typeMembers(type.id, 1, `Gone${t}`);
  await query("update members set email_bounced_at = now() where id = $1", [
    only!.id,
  ]);

  await startEmail(page, sender);
  await chooseTo(page, type.name);
  await click(page.getByRole("button", { name: "Preview" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Nobody chosen can get this email, so this shows your own name.",
  );
  await expect(dialog).toContainText("(nobody)");
  await expect(dialog).not.toContainText("will get it");
  await expect(dialog).toContainText("sent this through");
  await expect(dialog).not.toContainText("sent this to");
  await expect(dialog).not.toContainText(type.name);
  // Once, beside Reply to: a second time would be in the To row.
  await expect
    .poll(async () => (await dialog.innerText()).split(sender.email).length - 1)
    .toBe(1);
  await shot(page, testInfo, "group-email-preview-nobody");
});

test("Confirm a skipped member who has since left the chapter is no longer listed under Skipped, the number skipped when it was sent stays, and the list says one more has left", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Mailed${t}`);
  await typeMembers(type.id, 1, `Reached${t}`);
  const stays = await makeMember({ lastName: `Stays${t}`, typeId: type.id });
  const leaves = await makeMember({ lastName: `Leaves${t}`, typeId: type.id });
  await query(
    "update members set email_bounced_at = now() where id in ($1, $2)",
    [stays.id, leaves.id],
  );
  await startEmail(page, sender);
  await chooseTo(page, `Mailed${t}`);
  await subjectField(page).fill(`Who is left ${t}`);
  await click(sendButton(page));
  await click(sendEmailButton(page));
  await expect(emailHeading(page, `Who is left ${t}`)).toBeVisible();

  await query("update members set removed_at = now() where id = $1", [
    leaves.id,
  ]);
  await page.reload();
  await expect(
    main(page).getByRole("heading", { name: "Skipped" }),
  ).toBeVisible();
  await expect(main(page)).toContainText(`Stays${t}`);
  await expect(main(page)).not.toContainText(`Leaves${t}`);
  await expect(main(page)).toContainText("2 skipped");
  await expect(main(page)).toContainText(
    "1 more was skipped, and has left the chapter since.",
  );
  await shot(page, testInfo, "group-email-skipped-member-left");
});

test("Confirm the error from a count that failed on Send or Preview goes once a later count works", async ({
  page,
}) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Counted${t}`);
  await typeMembers(type.id, 1, `Counted${t}`);
  await startEmail(page, sender);
  await chooseTo(page, `Counted${t}`);
  await subjectField(page).fill(`Count ${t}`);
  await click(messageBox(page));
  await page.keyboard.type("Hello");
  await expect(
    page.getByText("Covers 1 member", { exact: true }),
  ).toBeVisible();

  const countFails = () =>
    page.route("**/*", async (route) => {
      const request = route.request();
      if (
        request.headers()["next-action"] &&
        request.postData()?.includes(type.id)
      ) {
        await route.abort("failed");
      } else {
        await route.fallback();
      }
    });
  const notCounted = page.getByText(
    "Couldn't count who it goes to. Check your connection and try again.",
  );
  const preview = page.getByRole("button", { name: "Preview", exact: true });
  const dialog = page.getByRole("dialog");

  // Pressed with the keyboard: the error can lie over the buttons on a phone.
  await countFails();
  await sendButton(page).press("Enter");
  await expect(notCounted).toBeVisible();
  await page.unroute("**/*");
  await preview.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(notCounted).toHaveCount(0);
  await click(dialog.getByRole("button", { name: "Close" }));
  await expect(dialog).toHaveCount(0);

  await countFails();
  await preview.press("Enter");
  await expect(notCounted).toBeVisible();
  await page.unroute("**/*");
  await sendButton(page).press("Enter");
  await expect(dialog).toBeVisible();
  await expect(notCounted).toHaveCount(0);
});

test("Confirm two positions with one name are told apart by their group in the picker, on their chosen rows and in the Send dialog, and one chosen alone is still written with its group in Preview, the Sent list and the email's page", async ({
  page,
}, testInfo) => {
  const t = tag();
  const sender = await makeSender();
  const position = `Warden ${t}`;
  const houses = [
    { group: `East House ${t}`, holders: 1, size: "1 member" },
    { group: `West House ${t}`, holders: 2, size: "2 members" },
  ];
  for (const house of houses) {
    const [group] = await query<{ id: string }>(
      "insert into groups (name) values ($1) returning id",
      [house.group],
    );
    const [made] = await query<{ id: string }>(
      "insert into positions (group_id, name) values ($1, $2) returning id",
      [group!.id, position],
    );
    for (let i = 0; i < house.holders; i++) {
      const holder = await makeMember({ lastName: `Warden${t}${i}` });
      await query(
        "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
        [made!.id, holder.id, THIS_TERM],
      );
    }
  }
  const line = (house: (typeof houses)[number]) =>
    `Position · ${house.group} · ${house.size}`;

  await startEmail(page, sender);
  await searchIn(page, page.getByRole("combobox", { name: /^To/ }), position);
  for (const house of houses) {
    const row = page.getByRole("option", {
      name: `${position} ${line(house)}`,
      exact: true,
    });
    await expect(row).toContainText(line(house));
    await click(row);
  }
  await shot(page, testInfo, "group-email-positions-by-group");
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) await click(done);
  else await page.keyboard.press("Escape");

  const removes = page.getByRole("button", { name: `Remove ${position}` });
  await expect(removes).toHaveCount(2);
  for (const [i, house] of houses.entries()) {
    await expect(page.getByText(line(house), { exact: true })).toBeVisible();
    await expect(removes.nth(i)).toHaveAccessibleDescription(line(house));
  }

  await subjectField(page).fill(`Wardens ${t}`);
  await click(messageBox(page));
  await page.keyboard.type("Hello");
  // Where the email says who it went to, each is written with its group.
  const [east, west] = houses.map((h) => `${position} (${h.group})`);
  // The server keeps no order for the two.
  const both = `(${escapeRegExp(`${east}, ${west}`)}|${escapeRegExp(`${west}, ${east}`)})`;
  const dialog = page.getByRole("dialog");
  await click(page.getByRole("button", { name: "Preview", exact: true }));
  await expect(dialog).toContainText(
    new RegExp(`sent this to ${both} through`),
  );
  await click(dialog.getByRole("button", { name: "Close" }));
  await expect(dialog).toHaveCount(0);

  await click(sendButton(page));
  for (const house of houses) {
    await expect(
      dialog.getByText(`${position} · ${house.group} · ${house.size}`, {
        exact: true,
      }),
    ).toBeVisible();
  }

  await click(sendEmailButton(page));
  await expect(emailHeading(page, `Wardens ${t}`)).toBeVisible();
  await expect(main(page)).toContainText(new RegExp(`To ${both}`), {
    useInnerText: true,
  });
  await page.goto("/group-email");
  await expect(main(page)).toContainText(new RegExp(both));

  // One chosen alone: a reader still can't tell which it is by its name.
  await startEmail(page, sender);
  await searchIn(page, page.getByRole("combobox", { name: /^To/ }), position);
  await click(
    page.getByRole("option", {
      name: `${position} ${line(houses[0]!)}`,
      exact: true,
    }),
  );
  if (await done.isVisible()) await click(done);
  else await page.keyboard.press("Escape");
  await subjectField(page).fill(`One warden ${t}`);
  await click(messageBox(page));
  await page.keyboard.type("Hello");
  await click(page.getByRole("button", { name: "Preview", exact: true }));
  await expect(dialog).toContainText(`sent this to ${east} through`);
  await click(dialog.getByRole("button", { name: "Close" }));
  await expect(dialog).toHaveCount(0);

  await click(sendButton(page));
  await click(sendEmailButton(page));
  await expect(emailHeading(page, `One warden ${t}`)).toBeVisible();
  await expect(main(page)).toContainText(`To ${east}`, { useInnerText: true });
  await page.goto("/group-email");
  await expect(
    main(page)
      .getByRole(isPhone(page) ? "link" : "row")
      .filter({ hasText: `One warden ${t}` }),
  ).toContainText(east!);
  await shot(page, testInfo, "group-email-one-of-two-positions");
});

test("Confirm a second failed count takes the first error away and raises a new one", async ({
  page,
}) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Uncounted${t}`);
  await typeMembers(type.id, 1, `Uncounted${t}`);
  await startEmail(page, sender);
  await chooseTo(page, `Uncounted${t}`);
  await subjectField(page).fill(`Uncounted ${t}`);
  await click(messageBox(page));
  await page.keyboard.type("Hello");
  await expect(
    page.getByText("Covers 1 member", { exact: true }),
  ).toBeVisible();

  // Pressed with the keyboard: the error can lie over the button on a phone.
  await expectNewMessageEachFailure(
    page,
    type.id,
    page.getByText(
      "Couldn't count who it goes to. Check your connection and try again.",
    ),
    () => sendButton(page).press("Enter"),
  );
});

test("Confirm the error from a failed count stays through leaving and picking the draft up again, and goes on Preview", async ({
  page,
}) => {
  const t = tag();
  const sender = await makeSender();
  const type = await makeType(`Kept${t}`);
  await typeMembers(type.id, 1, `Kept${t}`);
  await startEmail(page, sender);
  await chooseTo(page, `Kept${t}`);
  await subjectField(page).fill(`Kept ${t}`);
  await click(messageBox(page));
  await page.keyboard.type("Hello");
  await expect(
    page.getByText("Covers 1 member", { exact: true }),
  ).toBeVisible();

  const notCounted = page.getByText(
    "Couldn't count who it goes to. Check your connection and try again.",
  );
  const tries = await holdAndFail(page, type.id);
  await sendButton(page).press("Enter");
  await tries.underWay();
  tries.fail();
  await expect(notCounted).toBeVisible();
  await page.unroute("**/*");

  // By the app's own links: loading a page afresh would drop the message
  // anyway. Pressed with the keyboard, since it can lie over them on a phone.
  await page
    .getByRole("link", { name: /^(Cancel|(Back to )?Group email)$/ })
    .filter({ visible: true })
    .first()
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Group email", level: 1 }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "New email" })
    .or(page.getByRole("link", { name: "New email" }))
    .filter({ visible: true })
    .press("Enter");
  await expect(page.getByText("Draft restored.")).toBeVisible();
  await expect(notCounted).toBeVisible();

  await page
    .getByRole("button", { name: "Preview", exact: true })
    .press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(notCounted).toHaveCount(0);
});

test("Confirm on a computer a page further into the sent list, opened from its address, stays on that page", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Phones and tablets have rows, not pages.");
  const t = tag();
  const sender = await makeSender();
  // More than a page of 50, sent long ago, so they sit after every other
  // test's email and never push one off the first page.
  await query(
    `insert into group_emails (id, sent_by_member_id, subject, body, recipient_count, skipped_bounced, sent_at)
       select gen_random_uuid(), $1, $2 || n, '<p>Hi</p>', 1, 0, timestamptz '2000-01-01' - n * interval '1 minute'
       from generate_series(1, 55) as n`,
    [sender.id, `Old news ${t} `],
  );
  try {
    await signIn(context, sender.email);
    const { tab, runScripts } = await openWithoutScripts(
      context,
      "/group-email?page=2",
    );
    // Every address the running page asks for that would show the list from
    // its start instead.
    const rewrites: string[] = [];
    tab.on("request", (request) => {
      const url = new URL(request.url());
      if (url.searchParams.has("show")) rewrites.push(url.search);
    });
    const place = main(tab).getByText(/^51\u2013\d+ of \d+$/);
    await expect(place).toBeVisible();

    runScripts();
    // Once the page runs, only the table is left, and its controls answer.
    await expect(main(tab).locator("[data-sent-email]")).toHaveCount(0);
    const menu = tab.getByRole("menu");
    await answers(tab.getByRole("button", { name: /^Priya Officer/ }), menu);
    await closeAgain(tab, menu);

    expect(rewrites, "the page asks for the list from its start").toEqual([]);
    expect(new URL(tab.url()).search).toBe("?page=2");
    await expect(place).toBeVisible();
  } finally {
    await query("delete from group_emails where sent_by_member_id = $1", [
      sender.id,
    ]);
  }
});
