import { randomUUID } from "node:crypto";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventDrafts,
  events,
  grants,
  members,
  rolePermissions,
  roles,
  calendarEditors,
  calendars,
  storedFiles,
} from "../../server/db/schema.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { createEvent } from "../../server/actions/events.ts";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import { THIS_TERM, makeMember } from "./roster-helpers";

// Event drafts, screens: the new event form (/events/new, and
// /events/new?draft=<id> for a draft being continued), the Drafts button and
// drawer on /events, and what members who aren't the maker can see. The
// server rules are in event-drafts.test.ts (Vitest).
//
// What the tests expect on the screen (assumed where the design gives no exact
// accessible name):
// - the form's title field is labelled "Title"; the save line under it reads
//   "Draft", "Draft · Saved a moment ago", "Saving…", "Couldn't save. Trying
//   again." or "You're offline. It saves when you're back.";
// - Events has a button named "Drafts" (with a count after it, "Drafts 2");
//   it opens a dialog named "Drafts" whose rows each have buttons "Continue"
//   and "Discard <title> draft" (the row's own name is its title text);
// - the discard question is a dialog named "Discard this draft?" with the
//   buttons "Discard draft" and "Cancel";
// - a draft's form has the flash "This is a draft. Only you can see it.", the
//   green button "Create event" and the button "Discard draft…";
// - the form's Files field has the button "Add file", and the Add file dialog
//   has an <input type="file"> and a green "Add file" button.

needsDatabase();

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

const tag = () => randomUUID().slice(0, 8);
const MAIN = (page: Page) => page.getByRole("main");
const titleField = (page: Page) => page.getByLabel("Title");
const draftsButton = (page: Page) =>
  page.getByRole("button", { name: /^Drafts/ });
const drawer = (page: Page) => page.getByRole("dialog", { name: "Drafts" });
const addDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Add file" });

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`),
});

async function maker() {
  const t = tag();
  const member = await makeMember({ lastName: `Drafter${t}`, signIn: true });
  const db = getDb();
  const [role] = await db
    .insert(roles)
    .values({ name: `Drafts ${t}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "edit-all-calendars" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  return member;
}

async function requirementNamed(name: string) {
  const [exec] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  const r = await createRequirement(
    getDb(),
    { memberId: exec!.id },
    { name, kind: "hours" },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return { id: r.data.id, name };
}

async function draftsOf(memberId: string) {
  return getDb()
    .select()
    .from(eventDrafts)
    .where(eq(eventDrafts.memberId, memberId));
}
/** The title the form holds, wherever the form keeps it. */
function findTitle(value: unknown): unknown {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.title === "string") return record.title;
  for (const inner of Object.values(record)) {
    const found = findTitle(inner);
    if (found !== undefined) return found;
  }
  return undefined;
}
const titleOf = (d: { form: Record<string, unknown> }) => findTitle(d.form);

/** A draft made the way a person makes one: typing a title into a new event, as that member. */
async function seedDraft(browser: Browser, memberEmail: string, title: string) {
  const context = await browser.newContext();
  try {
    await signIn(context, memberEmail);
    const page = await context.newPage();
    await page.goto("/events/new");
    await titleField(page).fill(title);
    await expect(page.getByText(/Draft · Saved/)).toBeVisible({
      timeout: 15_000,
    });
    const [draft] = (await getDb().select().from(eventDrafts)).filter(
      (d) => titleOf(d) === title,
    );
    return draft!.id;
  } finally {
    await context.close();
  }
}

async function openDrawer(page: Page) {
  await click(draftsButton(page));
  await expect(drawer(page)).toBeVisible();
}

test("Confirm opening the new event form and changing nothing makes no draft", async ({
  context,
  page,
}) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto("/events/new");
  await expect(titleField(page)).toBeVisible();
  await expect(titleField(page)).toHaveValue("");
  await page.goto("/events");
  await expect(draftsButton(page)).toBeVisible();
  await expect(draftsButton(page)).not.toHaveAccessibleName(/\d/);
  expect(await draftsOf(me.id)).toHaveLength(0);
});

test("Confirm the first change makes a draft that saves itself after a pause, shows the save line, and asks nothing when leaving", async ({
  context,
  page,
}, testInfo) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto("/events/new");
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  const title = `Autosaved ${tag()}`;
  await titleField(page).fill(title);

  await expect
    .poll(async () => (await draftsOf(me.id)).map(titleOf), { timeout: 15_000 })
    .toEqual([title]);
  await expect(page.getByText(/Draft · Saved/)).toBeVisible();
  await shot(page, testInfo, "draft-save-line");

  await titleField(page).fill(`${title} longer`);
  await click(page.getByRole("link", { name: "Events", exact: true }).first());
  await expect(page).toHaveURL(/\/events(\?|$)/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect
    .poll(async () => (await draftsOf(me.id)).map(titleOf), { timeout: 15_000 })
    .toEqual([`${title} longer`]);
});

test("Confirm leaving straight after typing keeps what was typed without waiting for the pause", async ({
  context,
  page,
}) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto("/events/new");
  await page.clock.install();
  const title = `Left quickly ${tag()}`;
  await titleField(page).fill(title);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await click(page.getByRole("link", { name: "Events", exact: true }).first());
  await expect
    .poll(
      async () => {
        await page.clock.runFor(50).catch(() => undefined);
        return (await draftsOf(me.id)).map(titleOf);
      },
      { intervals: [250], timeout: 10_000 },
    )
    .toEqual([title]);
  await page.clock.resume();
});

test("Confirm a save that fails is retried by itself, says so, and what was typed stays", async ({
  context,
  page,
}) => {
  const me = await maker();
  await signIn(context, me.email);
  let refuse = true;
  await page.route("**/api/events/draft", async (route) => {
    if (refuse) return route.fulfill({ status: 503, body: "" });
    return route.continue();
  });
  await page.goto("/events/new");
  const title = `Retried ${tag()}`;
  await titleField(page).fill(title);
  await expect(page.getByText("Couldn't save. Trying again.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(titleField(page)).toHaveValue(title);
  refuse = false;
  await expect
    .poll(async () => (await draftsOf(me.id)).map(titleOf), { timeout: 30_000 })
    .toEqual([title]);
  await expect(page.getByText(/Draft · Saved/)).toBeVisible();
});

test("Confirm losing the connection says it saves when back, and the draft is saved once back online", async ({
  context,
  page,
}) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto("/events/new");
  await context.setOffline(true);
  const title = `Offline ${tag()}`;
  await titleField(page).fill(title);
  await expect(
    page.getByText("You're offline. It saves when you're back."),
  ).toBeVisible({ timeout: 15_000 });
  expect(await draftsOf(me.id)).toHaveLength(0);
  await context.setOffline(false);
  await expect
    .poll(async () => (await draftsOf(me.id)).map(titleOf), { timeout: 30_000 })
    .toEqual([title]);
});

/** Adds a file in the Add file dialog and waits until the dialog closes. */
async function addFile(page: Page, name: string) {
  await click(page.getByRole("button", { name: "Add file" }).first());
  await expect(addDialog(page)).toBeVisible();
  await addDialog(page).locator('input[type="file"]').setInputFiles(pdf(name));
  const green = addDialog(page).getByRole("button", { name: "Add file" });
  await expect(green).toBeEnabled({ timeout: 15_000 });
  await click(green);
  await expect(addDialog(page)).toBeHidden();
}

test("Confirm a draft left by closing the page is there again with its title and its file", async ({
  context,
  page,
}, testInfo) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto("/events/new");
  const title = `Kept ${tag()}`;
  await titleField(page).fill(title);
  await addFile(page, "Waiver.pdf");
  await expect
    .poll(async () => (await draftsOf(me.id)).map(titleOf), { timeout: 15_000 })
    .toEqual([title]);
  const [draft] = await draftsOf(me.id);

  await page.goto("/events");
  await expect(draftsButton(page)).toHaveAccessibleName(/Drafts,? 1/);
  await openDrawer(page);
  await expect(drawer(page).getByText(title)).toBeVisible();
  await click(drawer(page).getByRole("button", { name: "Continue" }));
  await expect(page).toHaveURL(new RegExp(`draft=${draft!.id}`));
  await expect(
    page.getByText("This is a draft. Only you can see it."),
  ).toBeVisible();
  await expect(titleField(page)).toHaveValue(title);
  await expect(page.getByText("Waiver.pdf").first()).toBeVisible();
  await shot(page, testInfo, "draft-continued");

  const files = await getDb()
    .select()
    .from(storedFiles)
    .where(eq(storedFiles.belongsToId, draft!.id));
  expect(files).toHaveLength(1);
  expect(files[0]!.deletedAt).toBeNull();
});

test("Confirm the Drafts drawer lists only my drafts, and a different member has none of mine", async ({
  context,
  page,
  browser,
}, testInfo) => {
  const me = await maker();
  const other = await maker();
  const mine = `Mine ${tag()}`;
  const theirs = `Theirs ${tag()}`;
  await seedDraft(browser, me.email, mine);
  await seedDraft(browser, other.email, theirs);
  await signIn(context, me.email);
  await page.goto("/events");
  await openDrawer(page);
  await expect(drawer(page).getByText(mine)).toBeVisible();
  await expect(drawer(page).getByText(theirs)).toHaveCount(0);
  await shot(page, testInfo, "drafts-drawer");

  const ctx2 = await browser.newContext();
  try {
    await signIn(ctx2, other.email);
    const page2 = await ctx2.newPage();
    await page2.goto("/events");
    await openDrawer(page2);
    await expect(drawer(page2).getByText(theirs)).toBeVisible();
    await expect(drawer(page2).getByText(mine)).toHaveCount(0);
  } finally {
    await ctx2.close();
  }
});

test("Confirm the Drafts drawer with none says so and offers New event", async ({
  context,
  page,
}) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto("/events");
  await openDrawer(page);
  await expect(drawer(page).getByText("No drafts.")).toBeVisible();
  await expect(
    drawer(page).getByText("A new event saves itself here as you fill it in."),
  ).toBeVisible();
  await expect(
    drawer(page)
      .getByRole("link", { name: "New event" })
      .or(drawer(page).getByRole("button", { name: "New event" })),
  ).toBeVisible();
});

test("Confirm discarding a draft asks first, keeps it on Cancel, and deletes it with its files on Discard draft", async ({
  context,
  page,
}, testInfo) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto("/events/new");
  const title = `Discarded ${tag()}`;
  await titleField(page).fill(title);
  await addFile(page, "Flyer.pdf");
  await expect
    .poll(async () => (await draftsOf(me.id)).map(titleOf), { timeout: 15_000 })
    .toEqual([title]);
  const [draft] = await draftsOf(me.id);

  await page.goto("/events");
  await openDrawer(page);
  await click(
    drawer(page).getByRole("button", { name: `Discard ${title} draft` }),
  );
  const question = page
    .getByRole("alertdialog", { name: "Discard this draft?" })
    .or(page.getByRole("dialog", { name: "Discard this draft?" }));
  await expect(question).toContainText(
    /The draft, and the 1 pictures? and files? added to it, are deleted\. This can't be undone\./,
  );
  await shot(page, testInfo, "discard-question");
  await click(question.getByRole("button", { name: "Cancel" }));
  await expect(question).toBeHidden();
  expect(await draftsOf(me.id)).toHaveLength(1);

  await click(
    drawer(page).getByRole("button", { name: `Discard ${title} draft` }),
  );
  await click(question.getByRole("button", { name: "Discard draft" }));
  await expect(page.getByText("Draft discarded.").first()).toBeVisible();
  await expect(drawer(page).getByText(title)).toHaveCount(0);
  expect(await draftsOf(me.id)).toHaveLength(0);
  await expect
    .poll(async () => {
      const files = await getDb()
        .select()
        .from(storedFiles)
        .where(eq(storedFiles.belongsToId, draft!.id));
      return files.every((f) => f.deletedAt !== null);
    })
    .toBe(true);
});

/** Everything someone other than the maker could look at for a draft. */
async function expectDraftHidden(
  context: BrowserContext,
  page: Page,
  draftId: string,
  title: string,
) {
  const res = await page.goto(`/events/${draftId}`);
  expect(res?.status()).toBe(404);
  await expect(page.getByText(title)).toHaveCount(0);
  for (const rest of ["/calendar.ics", "/edit"]) {
    const r = await context.request.get(`/events/${draftId}${rest}`);
    expect(r.status(), rest).toBe(404);
  }
  for (const view of ["list", "day", "week", "month"]) {
    await page.goto(`/events?view=${view}`);
    await expect(MAIN(page)).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
  }
  await page.goto("/");
  await expect(page.getByText(title)).toHaveCount(0);
  await page.goto("/notifications");
  await expect(page.getByText(title)).toHaveCount(0);
}

test("Confirm a draft shows to no other member: not on Events, in any calendar view, on Home or in notifications, and its address is not found", async ({
  context,
  page,
  browser,
}) => {
  const me = await maker();
  const title = `Hidden draft ${tag()}`;
  const id = await seedDraft(browser, me.email, title);
  const plain = await makeMember({ lastName: `Plain${tag()}`, signIn: true });
  await signIn(context, plain.email);
  await expectDraftHidden(context, page, id, title);
  expect(
    await getDb().select().from(events).where(eq(events.id, id)),
  ).toHaveLength(0);
});

test("Confirm a draft shows to no co-organiser or calendar editor either, and they cannot open or discard it", async ({
  context,
  page,
  browser,
}) => {
  const me = await maker();
  const title = `Hidden from editors ${tag()}`;
  const id = await seedDraft(browser, me.email, title);
  // Someone who edits every calendar, and someone who edits one calendar.
  const editor = await maker();
  const oneCalendar = await makeMember({
    lastName: `Cal${tag()}`,
    signIn: true,
  });
  const [calendar] = await getDb()
    .insert(calendars)
    .values({ name: `Calendar ${tag()}`, color: "purple" })
    .returning({ id: calendars.id });
  await getDb()
    .insert(calendarEditors)
    .values({ calendarId: calendar!.id, memberId: oneCalendar.id });

  for (const who of [editor, oneCalendar]) {
    await signIn(context, who.email);
    await expectDraftHidden(context, page, id, title);
    await page.goto(`/events/new?draft=${id}`);
    await expect(page.getByText("This draft isn't available.")).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    await page.goto("/events");
    await openDrawer(page);
    await expect(drawer(page).getByText(title)).toHaveCount(0);
  }
  expect(await draftsOf(me.id)).toHaveLength(1);
});

test("Confirm a draft that is gone, or someone else's, says it isn't available with a way back to Events", async ({
  context,
  page,
}, testInfo) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto(`/events/new?draft=${randomUUID()}`);
  await expect(page.getByText("This draft isn't available.")).toBeVisible();
  await expect(page.getByText("It was created or discarded.")).toBeVisible();
  await shot(page, testInfo, "draft-not-available");
  await click(page.getByRole("link", { name: "Back to Events" }));
  await expect(page).toHaveURL(/\/events(\?|$)/);
});

test("Confirm creating the event from a draft makes an ordinary event, removes the draft and keeps its file", async ({
  context,
  page,
}, testInfo) => {
  const me = await maker();
  const requirement = await requirementNamed(`Service ${tag()}`);
  await signIn(context, me.email);
  await page.goto("/events/new");
  const title = `From a draft ${tag()}`;
  await titleField(page).fill(title);
  const rows = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  const select = rows.getByLabel("Requirement").first();
  if (await select.evaluate((el) => el.tagName === "SELECT")) {
    await select.selectOption({ label: requirement.name });
  } else {
    await click(select);
    await page.getByRole("option", { name: requirement.name }).first().click();
  }
  await rows.getByLabel("Credit", { exact: true }).first().fill("1h");
  await addFile(page, "Waiver.pdf");
  await expect
    .poll(async () => (await draftsOf(me.id)).map(titleOf), { timeout: 15_000 })
    .toEqual([title]);
  const [draft] = await draftsOf(me.id);

  await click(
    page
      .getByRole("button", { name: "Create event" })
      .filter({ visible: true })
      .first(),
  );
  await expect(
    page.getByText("Event created.").filter({ visible: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/events/${draft!.id}`));
  await expect(
    page.getByRole("heading", { name: title, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /Waiver\.pdf/ })).toBeVisible();
  await shot(page, testInfo, "event-created-from-draft");

  expect(await draftsOf(me.id)).toHaveLength(0);
  const [made] = await getDb()
    .select()
    .from(events)
    .where(eq(events.id, draft!.id));
  expect(made?.title).toBe(title);
});

test("Confirm a draft's Discard draft button on its own page deletes it and goes back to Events", async ({
  context,
  page,
  browser,
}) => {
  const me = await maker();
  const title = `Own page ${tag()}`;
  const id = await seedDraft(browser, me.email, title);
  await signIn(context, me.email);
  await page.goto(`/events/new?draft=${id}`);
  await expect(titleField(page)).toHaveValue(title);
  await click(page.getByRole("button", { name: "Discard draft…" }));
  await click(
    page
      .getByRole("alertdialog", { name: "Discard this draft?" })
      .or(page.getByRole("dialog", { name: "Discard this draft?" }))
      .getByRole("button", { name: "Discard draft" }),
  );
  await expect(page).toHaveURL(/\/events(\?|$)/);
  await expect(page.getByText("Draft discarded.").first()).toBeVisible();
  expect(await draftsOf(me.id)).toHaveLength(0);
});

test("Confirm editing an existing event changes nothing and makes no draft until Save changes", async ({
  context,
  page,
}) => {
  const me = await maker();
  const requirement = await requirementNamed(`Service ${tag()}`);
  const original = `Existing ${tag()}`;
  const made = await createEvent(
    getDb(),
    { memberId: me.id },
    {
      title: original,
      starts: "2030-03-02T14:00",
      ends: "2030-03-02T16:00",
      attendCredit: [{ requirementId: requirement.id, credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  await signIn(context, me.email);
  await page.clock.install();
  await page.goto(`/events/${made.data.id}/edit`);
  await expect(titleField(page)).toHaveValue(original);
  await titleField(page).fill(`${original} renamed`);
  await page.clock.runFor(10_000);

  const [row] = await getDb()
    .select()
    .from(events)
    .where(eq(events.id, made.data.id));
  expect(row?.title).toBe(original);
  expect(await draftsOf(me.id)).toHaveLength(0);

  await click(
    page
      .getByRole("button", { name: "Save changes" })
      .filter({ visible: true })
      .first(),
  );
  await expect
    .poll(async () => {
      const [r] = await getDb()
        .select()
        .from(events)
        .where(eq(events.id, made.data.id));
      return r?.title;
    })
    .toBe(`${original} renamed`);
});

const leaveQuestion = (page: Page) =>
  page
    .getByRole("alertdialog", { name: "Leave without saving?" })
    .or(page.getByRole("dialog", { name: "Leave without saving?" }));
const cancelButton = (page: Page) =>
  MAIN(page)
    .getByRole("button", { name: "Cancel", exact: true })
    .filter({ visible: true })
    .first();

test("Confirm Cancel asks Leave without saving while the draft can't be saved, and leaves with no question once it is saved", async ({
  context,
  page,
}) => {
  const me = await maker();
  await signIn(context, me.email);
  let refuse = true;
  await page.route("**/api/events/draft", async (route) => {
    if (refuse) return route.abort();
    return route.continue();
  });
  await page.goto("/events/new");
  const title = `Unsaved ${tag()}`;
  await titleField(page).fill(title);
  await expect(
    page
      .getByText("Couldn't save. Trying again.")
      .or(page.getByText("You're offline. It saves when you're back.")),
  ).toBeVisible({ timeout: 15_000 });

  await click(cancelButton(page));
  const question = leaveQuestion(page);
  await expect(question).toBeVisible();
  await expect(question).toContainText("Your changes won't be saved.");
  await click(question.getByRole("button", { name: "Keep editing" }));
  await expect(question).toBeHidden();
  await expect(page).toHaveURL(/\/events\/new/);
  await expect(titleField(page)).toHaveValue(title);

  refuse = false;
  await expect(page.getByText(/Draft · Saved/)).toBeVisible({
    timeout: 30_000,
  });
  await click(cancelButton(page));
  await expect(page).toHaveURL(/\/events(\?|$)/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Confirm Leave on the Leave without saving question leaves the form", async ({
  context,
  page,
}) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.route("**/api/events/draft", (route) => route.abort());
  await page.goto("/events/new");
  await titleField(page).fill(`Unsaved ${tag()}`);
  await expect(
    page
      .getByText("Couldn't save. Trying again.")
      .or(page.getByText("You're offline. It saves when you're back.")),
  ).toBeVisible({ timeout: 15_000 });
  await click(cancelButton(page));
  await click(leaveQuestion(page).getByRole("button", { name: "Leave" }));
  await expect(page).toHaveURL(/\/events(\?|$)/);
});

test("Confirm discarding a draft right after typing, with a save in flight, leaves no draft and goes to Events", async ({
  context,
  page,
  browser,
}) => {
  const me = await maker();
  const id = await seedDraft(browser, me.email, `Before ${tag()}`);
  await signIn(context, me.email);
  await page.goto(`/events/new?draft=${id}`);
  await expect(titleField(page)).toBeVisible();

  // Hold the save back until Discard has been pressed.
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/events/draft", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await released;
    return route.continue();
  });
  await titleField(page).fill(`Typed then discarded ${tag()}`);
  await expect(page.getByText("Saving…")).toBeVisible({ timeout: 15_000 });
  await click(page.getByRole("button", { name: "Discard draft…" }));
  await click(
    page
      .getByRole("alertdialog", { name: "Discard this draft?" })
      .or(page.getByRole("dialog", { name: "Discard this draft?" }))
      .getByRole("button", { name: "Discard draft" }),
  );
  release();
  await expect(page).toHaveURL(/\/events(\?|$)/);
  await expect
    .poll(async () => (await draftsOf(me.id)).length, { timeout: 15_000 })
    .toBe(0);
  // The held save has now finished; the draft must not come back.
  await expect(async () => {
    expect(await draftsOf(me.id)).toHaveLength(0);
  }).toPass({ timeout: 5_000 });
});

test("Confirm Cancel straight after typing while offline asks Leave without saving, before any save was tried", async ({
  context,
  page,
}) => {
  const me = await maker();
  await signIn(context, me.email);
  await page.goto("/events/new");
  await expect(titleField(page)).toBeVisible();
  await context.setOffline(true);
  await titleField(page).fill(`Offline leave ${tag()}`);
  await click(cancelButton(page));
  const question = leaveQuestion(page);
  await expect(question).toBeVisible();
  await expect(question).toContainText("Your changes won't be saved.");
  await click(question.getByRole("button", { name: "Keep editing" }));
  await expect(page).toHaveURL(/\/events\/new/);
  await context.setOffline(false);
});

test("Confirm the new event form stays filled in until the event opens", async ({
  context,
  page,
}) => {
  const me = await maker();
  const requirement = await requirementNamed(`Service ${tag()}`);
  await signIn(context, me.email);
  await page.goto("/events/new");
  const title = `Stays filled ${tag()}`;
  await titleField(page).fill(title);
  const rows = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  const select = rows.getByLabel("Requirement").first();
  if (await select.evaluate((el) => el.tagName === "SELECT")) {
    await select.selectOption({ label: requirement.name });
  } else {
    await click(select);
    await page.getByRole("option", { name: requirement.name }).first().click();
  }
  await rows.getByLabel("Credit", { exact: true }).first().fill("1h");
  await expect
    .poll(async () => (await draftsOf(me.id)).map(titleOf), { timeout: 15_000 })
    .toEqual([title]);
  const [draft] = await draftsOf(me.id);

  // The event page (document or in-app fetch) takes about 3 s to come.
  await page.route(
    (url) => url.pathname === `/events/${draft!.id}`,
    async (route) => {
      await new Promise((r) => setTimeout(r, 3_000));
      await route.continue();
    },
  );
  await click(
    page
      .getByRole("button", { name: "Create event" })
      .filter({ visible: true })
      .first(),
  );
  await expect(page).toHaveURL(/\/events\/new/);
  await expect(titleField(page)).toHaveValue(title);

  await expect(page).toHaveURL(new RegExp(`/events/${draft!.id}`), {
    timeout: 20_000,
  });
  await expect(
    page.getByRole("heading", { name: title, level: 1 }),
  ).toBeVisible();
});

/** Puts a saved draft on a calendar the way the form keeps it (or takes it off one). */
async function setDraftCalendar(draftId: string, calendarId: string | null) {
  const [draft] = await getDb()
    .select()
    .from(eventDrafts)
    .where(eq(eventDrafts.id, draftId));
  const form = draft!.form as { values: Record<string, unknown> };
  const values = { ...form.values };
  if (calendarId) values.calendar = calendarId;
  else delete values.calendar;
  await getDb()
    .update(eventDrafts)
    .set({ form: { ...form, values } })
    .where(eq(eventDrafts.id, draftId));
}

test(
  "Confirm a Drafts drawer row shows its calendar as a small colored dot and the name, and no line without one",
  { tag: "@both" },
  async ({ context, page, browser }, testInfo) => {
    const me = await maker();
    const t = tag();
    const [calendar] = await getDb()
      .insert(calendars)
      .values({ name: `Service ${t}`, color: "blue" })
      .returning();
    const on = `On calendar ${t}`;
    const off = `No calendar ${t}`;
    const onId = await seedDraft(browser, me.email, on);
    await seedDraft(browser, me.email, off);
    await setDraftCalendar(onId, calendar!.id);

    await signIn(context, me.email);
    await page.goto("/events");
    await openDrawer(page);
    const rows = drawer(page).getByRole("listitem");
    const onRow = rows.filter({ hasText: on });
    const offRow = rows.filter({ hasText: off });
    await expect(onRow.getByText(`Service ${t}`)).toBeVisible();
    const dotBox = await onRow
      .locator("span[aria-hidden='true']")
      .first()
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          w: r.width,
          h: r.height,
          bg: getComputedStyle(el).backgroundColor,
        };
      });
    expect(dotBox.w).toBe(8);
    expect(dotBox.h).toBe(8);
    expect(dotBox.bg).not.toBe("rgba(0, 0, 0, 0)");
    await expect(offRow).toBeVisible();
    await expect(offRow.getByText(/Service/)).toHaveCount(0);
    await shot(page, testInfo, "drafts-drawer-calendar");
  },
);

test(
  "Confirm a Drafts drawer row for a draft on the main requirement's calendar shows that calendar's name and dot",
  { tag: "@both" },
  async ({ context, page, browser }) => {
    const me = await maker();
    const t = tag();
    const requirement = await requirementNamed(`Hours ${t}`);
    const title = `On main ${t}`;
    const id = await seedDraft(browser, me.email, title);
    const [draft] = await getDb()
      .select()
      .from(eventDrafts)
      .where(eq(eventDrafts.id, id));
    const form = draft!.form as { values: Record<string, unknown> };
    await getDb()
      .update(eventDrafts)
      .set({
        form: {
          ...form,
          values: {
            ...form.values,
            calendar: "main",
            attendCredit: [{ requirementId: requirement.id }],
          },
        },
      })
      .where(eq(eventDrafts.id, id));

    await signIn(context, me.email);
    await page.goto("/events");
    await openDrawer(page);
    const row = drawer(page).getByRole("listitem").filter({ hasText: title });
    await expect(row.getByText(requirement.name)).toBeVisible();
    const dot = await row
      .locator("span[aria-hidden='true']")
      .first()
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          w: r.width,
          h: r.height,
          bg: getComputedStyle(el).backgroundColor,
        };
      });
    expect(dot.w).toBe(8);
    expect(dot.h).toBe(8);
    expect(dot.bg).not.toBe("rgba(0, 0, 0, 0)");
  },
);

test(
  "Confirm a continued draft's page title is Edit draft and a new event's stays New event",
  { tag: "@both" },
  async ({ context, page, browser }, testInfo) => {
    const me = await maker();
    const title = `Spring picnic ${tag()}`;
    const id = await seedDraft(browser, me.email, title);
    await signIn(context, me.email);

    await page.goto("/events/new");
    await expect(titleField(page)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "New event" }).first(),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Edit draft" })).toHaveCount(
      0,
    );

    await page.goto("/events");
    await openDrawer(page);
    await click(
      drawer(page)
        .getByRole("listitem")
        .filter({ hasText: title })
        .getByRole("button", { name: "Continue" }),
    );
    await expect(page).toHaveURL(new RegExp(`draft=${id}`));
    await expect(titleField(page)).toHaveValue(title);
    await expect(
      page.getByRole("heading", { name: "Edit draft" }).first(),
    ).toBeVisible();
    await shot(page, testInfo, "draft-edit-title");
  },
);

test(
  "Confirm tabbing through every field of New event with no typing makes no draft: no save is sent, there's no Discard draft…, and Drafts says No drafts",
  { tag: "@both" },
  async ({ context, page }) => {
    const me = await maker();
    await signIn(context, me.email);
    let saves = 0;
    await page.route("**/api/events/draft", async (route) => {
      saves += 1;
      await route.continue();
    });
    await page.goto("/events/new");
    await page.clock.install();
    const description = page.getByRole("textbox", { name: "Description" });
    await expect(description).toBeVisible();
    await expect(
      page
        .getByRole("button", { name: "Create event" })
        .filter({ visible: true })
        .first(),
    ).toBeVisible();

    // Focusing the empty Description editor directly must not start a draft.
    await description.focus();
    expect(
      await description.evaluate((el) => el === document.activeElement),
    ).toBe(true);

    // Then start again from the top of the page and Tab through every field,
    // which reaches the editor by keyboard, until focus comes round.
    await page.evaluate(() => {
      const start = document.createElement("span");
      start.tabIndex = -1;
      document.body.prepend(start);
      start.focus();
    });
    let editorFocused = false;
    await page.evaluate(() => {
      (window as unknown as { __seen: Set<Element> }).__seen = new Set();
    });
    for (let presses = 0; presses < 300; presses++) {
      await page.keyboard.press("Tab");
      if (await description.evaluate((el) => el === document.activeElement)) {
        editorFocused = true;
      }
      const seenBefore = await page.evaluate(() => {
        const seen = (window as unknown as { __seen: Set<Element> }).__seen;
        const el = document.activeElement;
        if (!el || el === document.body) return true;
        if (seen.has(el)) return true;
        seen.add(el);
        return false;
      });
      if (seenBefore) break;
    }
    expect(editorFocused).toBe(true);

    // Run past the 2 s pause, and keep going until nothing more could fire.
    await expect
      .poll(
        async () => {
          await page.clock.runFor(1_000);
          return saves;
        },
        { intervals: [100], timeout: 5_000 },
      )
      .toBe(0);
    await page.clock.runFor(10_000);

    expect(saves).toBe(0);
    await expect(
      page.getByRole("button", { name: "Discard draft…" }),
    ).toHaveCount(0);
    await expect(page.getByText(/^Draft/).first()).toBeVisible();
    await expect(page.getByText(/^Draft\s*·/)).toHaveCount(0);
    await expect(page.getByText(/^Saving/)).toHaveCount(0);
    expect(await draftsOf(me.id)).toHaveLength(0);

    await page.goto("/events");
    await expect(draftsButton(page)).not.toHaveAccessibleName(/\d/);
    await openDrawer(page);
    await expect(drawer(page).getByText("No drafts")).toBeVisible();
    await expect(drawer(page).getByRole("listitem")).toHaveCount(0);
  },
);
