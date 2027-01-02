import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page, Route } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import { cancelEvent, createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import { eventGuests } from "../../server/db/schema.ts";
import { makeMember as makeCalendarMember } from "./calendar-helpers";
import { officer } from "./closing-helpers";
import { execMemberId } from "./events-helpers";
import { painted, reachByKeyboard } from "./focus-ring-helpers";
import { pickerRow, searchIn } from "./member-filters-helpers";
import { officerWith, query } from "./officer-table-helpers";
import { THIS_TERM, makeAccountType, makeMember } from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import {
  LIST as PROFILE_FIELDS,
  cleanUpFields,
  makeField,
} from "./profile-fields-helpers";
import {
  boxEntry,
  mainBox,
  makeOfficer,
  ownStars,
  searchFor,
  seedFile,
  starButton,
} from "./shared-files-helpers";
import {
  memberIdOf,
  removeSubscribed,
  seedSubscribed,
} from "./subscribed-calendar-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// The shared button, dialog and menu, checked on real screens: what a disabled
// button looks like under the pointer, where keyboard focus goes when a dialog or
// Search closes, what pressing a menu's button does while the menu is open or
// fading out, and that a button keeps keyboard focus while it's busy. Each test makes what it changes, with names no other run uses.

needsDatabase();

const tag = () => randomUUID().slice(0, 8);
const dialogNamed = (page: Page, name: string | RegExp) =>
  page.getByRole("dialog", { name });
const pageTitle = (page: Page) => page.getByRole("heading", { level: 1 });

/** A calendar with no events and nobody listed as an editor. */
async function makeCalendar() {
  const name = `Focus ${tag()}`;
  const made = await getDb().$client.query(
    "insert into calendars (name, color) values ($1, 'blue') returning id",
    [name],
  );
  return { name, url: `/settings/chapter/calendars/${made.rows[0].id}` };
}

// --- Disabled buttons under the pointer --------------------------------------

const NO_HOVER = "Phones have no pointer that rests on a button.";

const look = (button: Locator) =>
  button.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      background: style.backgroundColor,
      text: style.color,
      opacity: style.opacity,
    };
  });

/** How the button looks with the pointer elsewhere, then resting on it. */
async function restingAndHovered(page: Page, button: Locator) {
  await page.mouse.move(0, 0);
  const resting = await look(button);
  await button.hover();
  const hovered = await look(button);
  return { resting, hovered };
}

/** Holds every server action back, so a button stays busy until released. */
async function holdSaves(page: Page) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*", async (route: Route) => {
    if (route.request().headers()["next-action"]) await released;
    await route.continue();
  });
  return release;
}

/** The "Add editors" dialog of a new calendar, with a new member to choose. */
async function openAddEditors(page: Page) {
  const calendar = await makeCalendar();
  const lastName = `Editor${tag()}`;
  // The picker lists only members who have an account.
  await makeMember({ lastName, signIn: true });
  await page.goto(calendar.url);
  await click(page.getByRole("button", { name: "Add editors", exact: true }));
  const dialog = dialogNamed(page, "Add editors");
  return {
    dialog,
    add: dialog.getByRole("button", { name: /^(Add \d+ editors?|Adding…)$/ }),
    choose: async () => {
      await dialog.getByRole("combobox").fill(lastName);
      await click(dialog.getByRole("option", { name: new RegExp(lastName) }));
    },
  };
}

for (const scheme of ["light", "dark"] as const) {
  test(`Confirm a disabled green button keeps its background and text colour under the pointer in ${scheme} mode, also when it turns busy there`, async ({
    context,
    page,
  }, testInfo) => {
    test.skip(isPhone(page), NO_HOVER);
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(context, SEEDED.admin);
    const { dialog, add, choose } = await openAddEditors(page);

    await expect(add).toBeDisabled();
    const empty = await restingAndHovered(page, add);
    expect
      .soft(empty.hovered, "disabled, nothing chosen")
      .toEqual(empty.resting);

    // It turns busy with the pointer already on it.
    await choose();
    const release = await holdSaves(page);
    await click(add);
    await expect(add).toHaveAttribute("aria-busy", "true");
    const hovered = await look(add);
    await shot(page, testInfo, `busy-green-under-pointer-${scheme}`);
    await page.mouse.move(0, 0);
    expect.soft(hovered, "busy, under the pointer").toEqual(await look(add));
    release();
    await expect(dialog).toBeHidden();
  });

  test(`Confirm a disabled red button keeps its background and text colour under the pointer in ${scheme} mode`, async ({
    context,
    page,
  }, testInfo) => {
    test.skip(isPhone(page), NO_HOVER);
    await page.emulateMedia({ colorScheme: scheme });
    const target = await makeMember({ lastName: `Red${tag()}`, signIn: true });
    await signIn(context, SEEDED.admin);
    await page.goto(`/members/${target.id}`);
    await click(page.getByRole("button", { name: /^More (actions|for )/ }));
    await click(page.getByRole("menuitem", { name: "Delete account…" }));
    // Disabled until the member's name is typed.
    const remove = page
      .getByRole("dialog")
      .getByRole("button", { name: "Delete account", exact: true });
    await expect(remove).toBeDisabled();
    const { resting, hovered } = await restingAndHovered(page, remove);
    await shot(page, testInfo, `disabled-red-under-pointer-${scheme}`);
    expect(hovered).toEqual(resting);
  });

  test(`Confirm a disabled default button keeps its background and text colour under the pointer in ${scheme} mode`, async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), NO_HOVER);
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(context, SEEDED.admin);

    // "Cancel" is disabled while the editors are being saved.
    const { dialog, add, choose } = await openAddEditors(page);
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    const enabled = await restingAndHovered(page, cancel);
    expect(enabled.hovered.background).not.toBe(enabled.resting.background);
    await choose();
    const release = await holdSaves(page);
    await click(add);
    await expect(cancel).toBeDisabled();
    const disabled = await restingAndHovered(page, cancel);
    expect
      .soft(disabled.hovered, "disabled default button")
      .toEqual(disabled.resting);
    release();
    await expect(dialog).toBeHidden();
  });

  test(`Confirm a disabled invisible button keeps its background and text colour under the pointer in ${scheme} mode`, async ({
    context,
    page,
  }) => {
    test.skip(isPhone(page), NO_HOVER);
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(context, SEEDED.admin);

    // The first chosen report column can't move up.
    await page.goto("/reports/new");
    await click(page.getByRole("button", { name: /^Columns/ }));
    const panel = page.getByRole("dialog");
    // A new report starts with one column, so tick another to compare with.
    await click(panel.getByRole("checkbox", { name: "Email", exact: true }));
    const up = panel.getByRole("button", { name: /^Move .+ up$/ });
    await expect(up).toHaveCount(2);
    await expect(up.first()).toBeDisabled();
    const other = await restingAndHovered(page, up.nth(1));
    expect(other.hovered.background).not.toBe(other.resting.background);
    const first = await restingAndHovered(page, up.first());
    expect
      .soft(first.hovered, "disabled invisible button")
      .toEqual(first.resting);
  });
}

// --- Focus after a dialog closes ----------------------------------------------

/** Presses Enter on a control until what it opens is there (the page may still be loading). */
async function openWithKeyboard(control: Locator, opened: Locator) {
  await expect(control).toBeVisible();
  await control.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  // One that is still fading out would count as open, and Enter be skipped.
  await expect(opened).toHaveCount(0);
  await expect(async () => {
    if (!(await opened.isVisible())) await control.press("Enter");
    await expect(opened).toBeVisible({ timeout: 1000 });
  }).toPass();
}

test("Confirm closing a dialog with Escape, the X or Cancel puts focus back on the button that opened it", async ({
  context,
  page,
}, testInfo) => {
  const calendar = await makeCalendar();
  await signIn(context, SEEDED.admin);
  await page.goto(calendar.url);
  const opener = page.getByRole("button", { name: "Delete calendar…" });
  const dialog = dialogNamed(page, `Delete ${calendar.name}?`);

  for (const way of ["Escape", "Close", "Cancel"]) {
    await openWithKeyboard(opener, dialog);
    if (way === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: way }).press("Enter");
    await expect(dialog).toBeHidden();
    await expect(opener, `after closing with ${way}`).toBeFocused();
  }
  await shot(page, testInfo, "focus-back-on-delete-calendar");
});

test("Confirm a dialog stays closed when its button was pressed twice while its details were loading", async ({
  context,
  page,
}, testInfo) => {
  const calendar = await makeCalendar();
  await signIn(context, SEEDED.admin);
  await page.goto(calendar.url);
  const opener = page.getByRole("button", { name: "Delete calendar…" });
  const dialog = dialogNamed(page, `Delete ${calendar.name}?`);

  const calendarId = calendar.url.split("/").at(-1)!;
  // A slow connection: the first request waits for `answerFirst`, and every
  // later one for `answerRest`. The browser sends them one after the other, so
  // a second press's request only leaves once the first is answered.
  let answerFirst = () => {};
  let answerRest = () => {};
  const first = new Promise<void>((resolve) => (answerFirst = resolve));
  const rest = new Promise<void>((resolve) => (answerRest = resolve));
  let requests = 0;
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (
      request.headers()["next-action"] &&
      request.postData()?.includes(calendarId)
    ) {
      requests += 1;
      await (requests === 1 ? first : rest);
    }
    await route.continue();
  });

  // The page may still be loading, when a press does nothing.
  await expect(async () => {
    if (requests === 0) await opener.press("Enter");
    await expect.poll(() => requests, { timeout: 1000 }).toBeGreaterThan(0);
  }).toPass();
  // A short wait, because the page gives up on an answer after 15 seconds.
  await expect
    .soft(opener, "while the details load")
    .toHaveAttribute("aria-busy", "true", { timeout: 2000 });
  // On the keyboard, not the locator, so it's also fine on a disabled button.
  await page.keyboard.press("Enter");

  answerFirst();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.soft(opener, "after closing").toBeFocused();

  // Saving waits its turn behind any second answer, so once it's done that
  // answer has reached the page too.
  await click(
    page
      .getByRole("button", { name: "Save changes", exact: true })
      .filter({ visible: true }),
  );
  answerRest();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await shot(page, testInfo, "stays-closed-after-two-presses");
  await expect(dialog, "after every answer has arrived").toBeHidden();
});

test("Confirm a dialog whose field has focus from the start puts focus back on the button that opened it", async ({
  context,
  page,
}, testInfo) => {
  const calendar = await makeCalendar();
  await signIn(context, SEEDED.admin);
  await page.goto(calendar.url);
  const opener = page.getByRole("button", { name: "Add editors", exact: true });
  const dialog = dialogNamed(page, "Add editors");

  await openWithKeyboard(opener, dialog);
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await shot(page, testInfo, "focus-back-on-add-editors");
});

/** An event far in the future with one guest, made by the seeded executive board member. */
async function makeEventWithGuest(options: { cancelled?: boolean } = {}) {
  const t = tag();
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Focus ${t}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const title = `Focus guests ${t}`;
  const made = await createEvent(db, actor, {
    title,
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const guest = `Sam Rivera ${t}`;
  // No email address, so there is nobody for Google to tell.
  await db
    .insert(eventGuests)
    .values({ eventId: made.data.id as string, email: null, name: guest });
  if (options.cancelled) {
    // With a guest on it, it can only be deleted once it is cancelled.
    const done = await cancelEvent(db, actor, {
      id: made.data.id as string,
      message: "Called off",
    });
    if (!done.ok) throw new Error(JSON.stringify(done));
  }
  return { url: `/events/${made.data.id}`, title, guest };
}

test("Confirm a dialog opened from a row's menu puts focus back on the menu button, and on the page title once confirming has removed the row", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!switchOn("guests"), "Guests are switched off in this run.");
  const { url, guest } = await makeEventWithGuest();
  await signIn(context, SEEDED.exec);
  await page.goto(url);
  const row = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: guest })
    .filter({ visible: true });
  const opener = row.getByRole("button", { name: `Options for ${guest}` });
  const item = page.getByRole("menuitem", { name: "Remove guest…" });
  const dialog = dialogNamed(page, `Remove ${guest}?`);

  await openWithKeyboard(opener, page.getByRole("menu"));
  await item.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.soft(opener, "after Escape").toBeFocused();

  await openWithKeyboard(opener, page.getByRole("menu"));
  await item.press("Enter");
  await dialog.getByRole("button", { name: "Remove guest" }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
  await expect(pageTitle(page), "after the row is gone").toBeFocused();
  await shot(page, testInfo, "focus-on-title-after-removing-guest");
});

/** A members report saved through the action by a new officer. */
async function makeSavedReport() {
  const t = tag();
  const owner = await officer(`Focus${t}`, "view-reports");
  const name = `Focus report ${t}`;
  const actions: Record<string, unknown> = await import(
    /* @vite-ignore */ "../../server/actions/reports.ts"
  );
  const saveReport = actions.saveReport as (
    ...args: unknown[]
  ) => Promise<{ ok: boolean }>;
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    const saved = await saveReport(
      getDb(),
      { memberId: owner.id },
      {
        name,
        subject: "members",
        term: "current",
        columns: ["name"],
        filters: { rows: [] },
        view: "table",
        shared: false,
      },
    );
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
  return { owner, name };
}

test("Confirm a saved report's Rename dialog puts focus back on its menu button, and deleting the report puts focus on the page title", async ({
  context,
  page,
}, testInfo) => {
  const { owner, name } = await makeSavedReport();
  await signIn(context, owner.email);
  await page.goto("/reports/custom");
  const opener = page.getByRole("button", { name: `More for ${name}` });
  const rename = dialogNamed(page, "Rename report");

  await openWithKeyboard(opener, page.getByRole("menu"));
  await page.getByRole("menuitem", { name: "Rename…" }).press("Enter");
  await expect(rename.getByRole("textbox", { name: "Name" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rename).toBeHidden();
  await expect.soft(opener, "after Escape").toBeFocused();

  const confirm = dialogNamed(page, `Delete ${name}?`);
  await openWithKeyboard(opener, page.getByRole("menu"));
  await page.getByRole("menuitem", { name: "Delete…" }).press("Enter");
  await confirm.getByRole("button", { name: "Delete report" }).press("Enter");
  await expect(confirm).toBeHidden();
  await expect(opener).toHaveCount(0);
  await expect(pageTitle(page), "after the row is gone").toBeFocused();
  await shot(page, testInfo, "focus-on-title-after-deleting-report");
});

test("Confirm closing a dialog opened from inside a sheet that stays open puts focus back on the control in the sheet", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !isPhone(page),
    "Only phones keep the report's settings in a sheet.",
  );
  await signIn(context, SEEDED.admin);
  await page.goto("/reports/new");
  const sheet = dialogNamed(page, "Report settings");
  await openWithKeyboard(
    page.getByRole("button", { name: "Edit", exact: true }),
    sheet,
  );
  // With the columns changed, choosing another kind of report asks first.
  await click(sheet.getByRole("checkbox", { name: "Email", exact: true }));
  const opener = sheet.getByRole("combobox", { name: "Report on" });
  const confirm = dialogNamed(page, "Start over with Credit?");

  for (const way of ["Escape", "Cancel"]) {
    await openWithKeyboard(opener, page.getByRole("listbox"));
    // A choice made with Enter must leave the dialog open: the same key press
    // must not also press the dialog's first button.
    await page
      .getByRole("option", { name: "Credit", exact: true })
      .press("Enter");
    await expect(confirm).toBeVisible();
    if (way === "Escape") await page.keyboard.press("Escape");
    else await confirm.getByRole("button", { name: way }).press("Enter");
    await expect(confirm).toBeHidden();
    await expect(sheet).toBeVisible();
    await expect(opener, `after closing with ${way}`).toBeFocused();
  }
  await shot(page, testInfo, "focus-back-inside-the-sheet");
});

test("Confirm a choice made with Enter outside any sheet leaves its dialog open, and closing it puts focus back on the select", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones keep this select in a sheet.");
  await signIn(context, SEEDED.admin);
  await page.goto("/reports/new");
  // With the columns changed, choosing another kind of report asks first.
  await click(page.getByRole("button", { name: /^Columns/ }));
  await click(
    page.getByRole("dialog").getByRole("checkbox", {
      name: "Email",
      exact: true,
    }),
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const opener = page.getByRole("combobox", { name: "Report on" });
  const confirm = dialogNamed(page, "Start over with Credit?");

  for (const way of ["Escape", "Cancel"]) {
    await openWithKeyboard(opener, page.getByRole("listbox"));
    // The same key press must not also press the dialog's first button.
    await page
      .getByRole("option", { name: "Credit", exact: true })
      .press("Enter");
    await expect(confirm).toBeVisible();
    if (way === "Escape") await page.keyboard.press("Escape");
    else await confirm.getByRole("button", { name: way }).press("Enter");
    await expect(confirm).toBeHidden();
    await expect(opener, `after closing with ${way}`).toBeFocused();
  }
  await shot(page, testInfo, "focus-back-on-report-on");
});

test("Confirm closing the phone's picker sheet, with Escape or by choosing, puts focus back on the button that opened it", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only phones show the picker as a sheet.");
  const here = await makeEventWithGuest();
  const other = await makeEventWithGuest();
  await signIn(context, SEEDED.exec);
  await page.goto(`${here.url}/edit`);
  const opener = page.getByRole("button", { name: "Add an event" });
  const sheet = dialogNamed(page, "Search events");
  const field = sheet.getByRole("combobox", { name: "Search events" });

  await openWithKeyboard(opener, sheet);
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(opener, "after Escape").toBeFocused();

  await openWithKeyboard(opener, sheet);
  await field.fill(other.title);
  await click(sheet.getByRole("option", { name: new RegExp(other.title) }));
  await expect(sheet).toBeHidden();
  await expect(opener, "after choosing").toBeFocused();
  await shot(page, testInfo, "focus-back-on-add-an-event");
});

test("Confirm closing a subscribed calendar event's sheet puts focus back on the event's row", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("subscribed-calendars"),
    "Subscribed calendars are switched off in this run.",
  );
  test.skip(!isPhone(page), "Only phones show the event as a sheet.");
  // Seeded straight into the database, so nothing is read from Google.
  const member = await makeCalendarMember();
  const calendar = await seedSubscribed(await memberIdOf(member.email));
  try {
    await signIn(context, member.email);
    await page.goto("/events?view=list");
    const opener = page.getByRole("button", {
      name: new RegExp(
        `^${calendar.name}, subscribed calendar:.*${calendar.title}`,
      ),
    });
    const sheet = dialogNamed(page, calendar.title);

    for (const way of ["Escape", "Close"]) {
      await openWithKeyboard(opener, sheet);
      if (way === "Escape") await page.keyboard.press("Escape");
      else await sheet.getByRole("button", { name: way }).press("Enter");
      await expect(sheet).toBeHidden();
      await expect(opener, `after closing with ${way}`).toBeFocused();
    }
    await shot(page, testInfo, "focus-back-on-subscribed-event");
  } finally {
    await removeSubscribed(calendar.id);
  }
});

test("Confirm closing Search with Escape puts focus back on the button that had it, whether Search was opened with that button or with the slash key", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    isPhone(page),
    "Phones have no slash key or sidebar Search button.",
  );
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  const field = page.getByRole("combobox", { name: "Search" });

  const searchButton = page
    .getByRole("navigation", { name: "Menu" })
    .getByRole("link", { name: "Search", exact: true });
  await openWithKeyboard(searchButton, field);
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  await expect.soft(searchButton, "opened with its button").toBeFocused();

  const today = page
    .getByRole("button", { name: "Today", exact: true })
    .filter({ visible: true });
  await today.focus();
  await expect(async () => {
    if (!(await field.isVisible())) await page.keyboard.press("/");
    await expect(field).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  await expect(today, "opened with /").toBeFocused();
  await shot(page, testInfo, "focus-back-after-search");
});

test("Confirm closing Search opened from the phone's menu puts focus back on the Open menu button", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only phones open Search from the menu drawer.");
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  const menuButton = page.getByRole("button", { name: "Open menu" });
  const drawer = page.getByRole("dialog").first();
  const field = page.getByRole("combobox", { name: "Search" });

  await openWithKeyboard(menuButton, drawer);
  // The drawer closes as Search opens, taking its Search button with it.
  await control(drawer, /^Search$/).press("Enter");
  await expect(field).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(field).toBeHidden();
  await expect(menuButton).toBeFocused();
  await shot(page, testInfo, "focus-back-on-open-menu");
});

/** An officer who may email a group, and an account type with one member to email. */
async function makeGroupEmail() {
  const t = tag();
  const officer = await officerWith("email-a-group");
  const name = `Focus type ${t}`;
  const type = await makeAccountType(name);
  // The picker offers account types by their plural names.
  await query("update account_types set plural_name = $2 where id = $1", [
    type.id,
    name,
  ]);
  await makeMember({
    lastName: `Mailed${t}`,
    typeId: type.id,
    termId: THIS_TERM,
  });
  return { officer, to: name };
}

test("Confirm closing a dialog whose button was busy before it opened puts focus back on that button", async ({
  context,
  page,
}, testInfo) => {
  const { officer: sender, to } = await makeGroupEmail();
  await signIn(context, sender.email);
  await page.goto("/group-email/new");

  await searchIn(page, page.getByRole("combobox", { name: /^To/ }), to);
  await click(pickerRow(page, to));
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) await click(done);
  else await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText("Covers 1 member", { exact: true }),
  ).toBeVisible();

  // Preview is disabled while it counts who the email covers, and only then
  // opens its dialog. Holding the count makes sure the button was disabled.
  const preview = page.getByRole("button", { name: "Preview", exact: true });
  const dialog = dialogNamed(page, "Preview");
  const release = await holdSaves(page);
  await preview.press("Enter");
  await expect(preview).toBeDisabled();
  release();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(preview).toBeFocused();
  await shot(page, testInfo, "focus-back-on-preview");

  // Looking at the preview sends nothing.
  const sent = await query(
    "select 1 from group_emails where sent_by_member_id = $1",
    [sender.id],
  );
  expect(sent).toHaveLength(0);
});

// --- Pressing a menu's button again ------------------------------------------

/**
 * Two menus on Shared files, because the shared menu comes in two kinds: one that
 * leaves the page around it usable while it's open, and one that blocks it.
 */
const MENUS = ["star", "Sort"] as const;

/** Shared files searched down to one file, with one of its menus and two choices in it. */
async function menuOnFiles(
  context: BrowserContext,
  page: Page,
  which: (typeof MENUS)[number],
) {
  const mark = tag();
  const member = await makeOfficer(`Officer${mark}`);
  await signIn(context, member.email);
  const file = await seedFile({ name: `Handbook ${mark}`, addedBy: member.id });
  await page.goto("/files");
  await searchFor(page, mark);
  const row = boxEntry(mainBox(page), file.name);
  await expect(row).toHaveCount(1);

  if (which === "star") {
    const button = starButton(row, file.name);
    const starred = async (on: boolean) => {
      await expect
        .poll(() => ownStars(member.id), "the choice is saved")
        .toEqual(on ? [file.id] : []);
      await expect(button).toHaveAttribute("aria-pressed", String(on));
    };
    return {
      button,
      choices: [
        { name: "Star for you", worked: () => starred(true) },
        { name: "Unstar for you", worked: () => starred(false) },
      ],
    };
  }
  const sorted = (by: string) =>
    expect(page, "the list is sorted by the choice").toHaveURL(
      (url) => url.searchParams.get("sort") === by,
    );
  return {
    // While its menu is there, role queries skip the rest of the page.
    button: page.getByRole("button", {
      name: "Sort",
      exact: true,
      includeHidden: true,
    }),
    choices: [
      { name: "Name", worked: () => sorted("name") },
      { name: "Last updated", worked: () => sorted("updated") },
    ],
  };
}

const menuItem = (page: Page, name: string) =>
  page
    .getByRole("menuitem", { name, exact: true })
    .or(page.getByRole("menuitemradio", { name, exact: true }));

/** A tap on a phone and a click on a desktop: a menu handles the two differently. */
const press = (target: Locator, options?: { force: boolean }) =>
  isPhone(target.page()) ? target.tap(options) : target.click(options);

/** Lets the page draw what the last press changed. */
const drawn = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        let frames = 5;
        const next = () =>
          frames-- > 0 ? requestAnimationFrame(next) : done();
        next();
      }),
  );

for (const which of MENUS) {
  test(`Confirm pressing the ${which} menu's button again while the menu is still fading out after a choice opens it to stay, its items work, and Escape closes it with focus back on its button`, async ({
    context,
    page,
  }, testInfo) => {
    const { button, choices } = await menuOnFiles(context, page, which);
    const menu = page.getByRole("menu", { includeHidden: true });
    // Holds a closing menu at the start of its fade, so the next press always
    // lands during it, however slow the run.
    const hold = await page.addStyleTag({
      content:
        "[role=menu][data-state=closed] { animation-play-state: paused !important; }",
    });

    await press(button);
    for (const { name, worked } of choices) {
      await press(menuItem(page, name));
      await worked();
      await expect(menu, "the menu is closing").toHaveAttribute(
        "data-state",
        "closed",
      );
      expect(
        await menu.evaluate((el) =>
          el.getAnimations().map((fade) => fade.playState),
        ),
        "the menu is still fading out",
      ).toEqual(["paused"]);

      await press(button);
      await drawn(page);
      // Every fade ends, and a menu that is closing goes.
      await menu.evaluateAll((menus) => {
        for (const el of menus)
          for (const fade of el.getAnimations()) fade.finish();
      });
      await drawn(page);
      await expect(
        menu,
        "the menu is still open once the fade is done",
      ).toHaveAttribute("data-state", "open");
      await expect(menu).toBeVisible();
      await expect(button).toHaveAttribute("aria-expanded", "true");
    }
    await shot(page, testInfo, `${which.toLowerCase()}-menu-open-again`);

    await hold.evaluate((style) => (style as HTMLStyleElement).remove());
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test(`Confirm pressing the ${which} menu's button while the menu is open closes it, and it stays closed`, async ({
    context,
    page,
  }, testInfo) => {
    const { button, choices } = await menuOnFiles(context, page, which);
    const menu = page.getByRole("menu", { includeHidden: true });
    await press(button);
    await expect(menuItem(page, choices[0]!.name)).toBeVisible();

    // Forced, because an open menu that blocks the page takes the press itself.
    await press(button, { force: true });
    await expect(menu).toHaveCount(0);
    await drawn(page);
    await expect(menu, "the menu stays closed").toHaveCount(0);
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await shot(page, testInfo, `${which.toLowerCase()}-menu-closed`);
  });
}

/** Holds every closing menu at the start of its fade until the returned function is called. */
async function holdFades(page: Page) {
  const style = await page.addStyleTag({
    content:
      "[role=menu][data-state=closed] { animation-play-state: paused !important; }",
  });
  return () => style.evaluate((el) => (el as HTMLStyleElement).remove());
}

/** The menu is closed, and its fade is held. */
async function expectFading(menu: Locator) {
  await expect(menu, "the menu is closing").toHaveAttribute(
    "data-state",
    "closed",
  );
  expect(
    await menu.evaluate((el) =>
      el.getAnimations().map((fade) => fade.playState),
    ),
    "the menu is still fading out",
  ).toEqual(["paused"]);
}

// The rows of these lists give their menu's button an id of their own. The
// menus are only opened and closed, because the whole chapter shares what they
// change.

test("Confirm a row's menu on the Menu settings page, closed with Escape, opens to stay from its button while it's still fading out", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/settings/chapter/menu");
  // A page that can't move has its button disabled.
  const name = await page
    .getByRole("main")
    .getByRole("button", { name: /^More for /, disabled: false })
    .first()
    .getAttribute("aria-label");
  // While the menu is there, role queries skip the rest of the page.
  const button = page.getByRole("button", {
    name: name!,
    exact: true,
    includeHidden: true,
  });
  const menu = page.getByRole("menu", { includeHidden: true });
  const letFade = await holdFades(page);

  await press(button);
  await expect(menu).toHaveAttribute("data-state", "open");
  await page.keyboard.press("Escape");
  await expectFading(menu);

  await press(button);
  await drawn(page);
  await letFade();
  await menu.evaluateAll((menus) => {
    for (const el of menus)
      for (const fade of el.getAnimations()) fade.finish();
  });
  await drawn(page);
  await expect(
    menu,
    "the menu is still open once the fade is done",
  ).toHaveAttribute("data-state", "open");
  await expect(menu).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await shot(page, testInfo, "settings-menu-open-again");

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

test.describe("menus on the Chapter settings lists", () => {
  test.afterAll(cleanUpFields);

  test("Confirm a row's menu on the Menu, Account types, Blog and Profile fields settings takes its name from its button", async ({
    context,
    page,
  }, testInfo) => {
    // The chapter starts with no fields of its own, and only those have a menu.
    const field = await makeField("Menu name");
    await signIn(context, SEEDED.admin);
    for (const [path, row] of [
      ["/settings/chapter/menu", null],
      ["/settings/chapter/account-types", "Active"],
      // The blog's settings are only there while the blog is.
      ...(switchOn("blog")
        ? [["/settings/chapter/blog", "Recap"] as const]
        : []),
      [PROFILE_FIELDS, field.name],
    ] as const) {
      await page.goto(path);
      const button = page
        .getByRole("main")
        .getByRole("button", {
          name: row ? `More for ${row}` : /^More for /,
          exact: true,
          disabled: false,
        })
        .first();
      const name = await button.getAttribute("aria-label");
      await press(button);
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      // Soft, so one list's menu without a name doesn't hide the others.
      await expect
        .soft(menu, `the menu on ${path} has its button's name`)
        .toHaveAccessibleName(name!);
      if (path === PROFILE_FIELDS)
        await shot(page, testInfo, "settings-menu-named");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu", { includeHidden: true })).toHaveCount(
        0,
      );
      await expect(button).toBeFocused();
    }
  });
});

test("Confirm on desktop a star menu closed and opened again from its button during its fade puts focus back on the star when Escape closes it with an item pointed at", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), NO_HOVER);
  const { button, choices } = await menuOnFiles(context, page, "star");
  const menu = page.getByRole("menu", { includeHidden: true });
  const letFade = await holdFades(page);

  await click(button);
  await expect(menu).toHaveAttribute("data-state", "open");
  await click(button);
  await expectFading(menu);
  await click(button);
  await drawn(page);
  await expect(menu, "the menu is open again").toHaveAttribute(
    "data-state",
    "open",
  );
  await letFade();

  const item = menuItem(page, choices[0]!.name);
  await item.hover();
  await expect(item, "pointing at an item moves focus to it").toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await drawn(page);
  await expect(button, "focus is back on the star").toBeFocused();
  await shot(page, testInfo, "focus-back-on-star");
});

// --- Busy buttons ------------------------------------------------------------

/**
 * Holds the first server action that carries `text` until `fail` breaks its
 * connection, and lets later ones through. The browser sends actions one after
 * the other, so a second press's request only leaves once the first has failed.
 */
async function holdFirst(page: Page, text: string) {
  let sent = 0;
  let fail = () => {};
  const failed = new Promise<void>((resolve) => (fail = resolve));
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (
      !request.headers()["next-action"] ||
      !request.postData()?.includes(text)
    )
      return route.continue();
    sent += 1;
    if (sent > 1) return route.continue();
    await failed;
    await route.abort();
  });
  return { sent: () => sent, fail };
}

/** The button is busy and has had time to lose focus, which happens a frame later. */
async function expectBusy(button: Locator) {
  await expect(button).toHaveAttribute("aria-busy", "true");
  await drawn(button.page());
}

test("Confirm a busy button keeps keyboard focus while a dialog's details load and after loading them fails, and then works again", async ({
  context,
  page,
}, testInfo) => {
  const calendar = await makeCalendar();
  await signIn(context, SEEDED.admin);
  await page.goto(calendar.url);
  const opener = page.getByRole("button", { name: "Delete calendar…" });
  const dialog = dialogNamed(page, `Delete ${calendar.name}?`);
  const details = await holdFirst(page, calendar.url.split("/").at(-1)!);

  // The page may still be loading, when a press does nothing.
  await expect(async () => {
    if (details.sent() === 0) await opener.press("Enter");
    await expect.poll(details.sent, { timeout: 1000 }).toBe(1);
  }).toPass();
  await expectBusy(opener);
  await expect.soft(opener, "focus while the details load").toBeFocused();

  details.fail();
  await expect(
    page.getByText(
      "Couldn't check what deleting this calendar changes. Check your connection and try again.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(opener).not.toHaveAttribute("aria-busy", "true");
  await drawn(page);
  await shot(page, testInfo, "focus-stays-after-failed-load");
  await expect(dialog).toHaveCount(0);
  await expect(opener, "focus after loading failed").toBeFocused();

  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("Confirm a form saves once however its busy save button is pressed again, and the button still has keyboard focus when the save fails", async ({
  context,
  page,
}, testInfo) => {
  // This form leaves it to its button to stop a second save.
  const family = `Focus ${tag()}`;
  await signIn(context, SEEDED.admin);
  await page.goto("/members/family-tree/families/new");
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill(family);
  const save = page.getByRole("button", { name: /^(Save|Saving…)$/ });
  const saves = await holdFirst(page, family);

  await save.press("Enter");
  await expect.poll(saves.sent).toBe(1);
  await expectBusy(save);
  await expect.soft(save, "focus while saving").toBeFocused();

  await name.press("Enter");
  // Forced, because a click waits for a busy button to be ready again.
  await press(save, { force: true });
  await page.keyboard.press("Enter");
  await expectBusy(save);

  saves.fail();
  await expect(
    page.getByText(
      "Couldn't save the change. Someone may have changed the tree since you opened it. Reload the page and try again.",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await expect(save).not.toHaveAttribute("aria-busy", "true");
  await drawn(page);
  await shot(page, testInfo, "focus-stays-after-failed-save");
  await expect(save, "focus after the save failed").toBeFocused();

  // Any save the extra presses had asked for would leave before this one.
  await page.keyboard.press("Enter");
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(saves.sent(), "the failed save and this one").toBe(2);
});

for (const scheme of ["light", "dark"] as const)
  test(`Confirm a busy button looks as it does when disabled, just as faded, with the same cursor and no hover colour, in ${scheme} mode`, async ({
    context,
    page,
  }, testInfo) => {
    test.skip(isPhone(page), NO_HOVER);
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(context, SEEDED.admin);
    const cursor = (button: Locator) =>
      button.evaluate((el) => getComputedStyle(el).cursor);

    // An outlined button.
    const calendar = await makeCalendar();
    await page.goto(calendar.url);
    const opener = page.getByRole("button", { name: "Delete calendar…" });
    const ready = await restingAndHovered(page, opener);
    expect(ready.hovered.background).not.toBe(ready.resting.background);
    const openDialog = await holdSaves(page);
    await click(opener);
    await expect(opener).toHaveAttribute("aria-busy", "true");
    const outlined = await restingAndHovered(page, opener);
    const faded = { ...ready.resting, opacity: "0.5" };
    expect.soft(outlined, "the busy outlined button").toEqual({
      resting: faded,
      hovered: faded,
    });
    expect.soft(await cursor(opener)).toBe("not-allowed");
    openDialog();
    const dialog = dialogNamed(page, `Delete ${calendar.name}?`);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // A green one, which is disabled until someone is chosen.
    const { dialog: editors, add, choose } = await openAddEditors(page);
    await expect(add).toBeDisabled();
    const disabled = await restingAndHovered(page, add);
    const disabledCursor = await cursor(add);
    await choose();
    const finishSave = await holdSaves(page);
    await click(add);
    await expect(add).toHaveAttribute("aria-busy", "true");
    expect
      .soft(await restingAndHovered(page, add), "the busy green button")
      .toEqual(disabled);
    expect.soft(await cursor(add)).toBe(disabledCursor);
    await shot(page, testInfo, `busy-looks-disabled-${scheme}`);
    finishSave();
    await expect(editors).toBeHidden();
  });

test("Confirm a button that is disabled as well as busy keeps keyboard focus while it's busy", async ({
  context,
  page,
}, testInfo) => {
  const { officer: sender, to } = await makeGroupEmail();
  await signIn(context, sender.email);
  await page.goto("/group-email/new");
  await searchIn(page, page.getByRole("combobox", { name: /^To/ }), to);
  await click(pickerRow(page, to));
  const done = page.getByRole("button", { name: "Done", exact: true });
  if (await done.isVisible()) await click(done);
  else await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText("Covers 1 member", { exact: true }),
  ).toBeVisible();

  // While it counts who the email covers, Preview is busy, and it and Send are
  // disabled.
  const preview = page.getByRole("button", { name: "Preview", exact: true });
  const dialog = dialogNamed(page, "Preview");
  const release = await holdSaves(page);
  await preview.press("Enter");
  await expectBusy(preview);
  await shot(page, testInfo, "busy-preview-keeps-focus");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
    "a button that is only disabled",
  ).toBeDisabled();
  await expect(preview, "focus while it counts").toBeFocused();

  release();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(preview).toBeFocused();
});

test("Confirm a menu's button that is busy opens no menu when pressed by pointer or keyboard, keeps focus and has no hover colour", async ({
  context,
  page,
}, testInfo) => {
  const { url } = await makeEventWithGuest({ cancelled: true });
  await signIn(context, SEEDED.exec);
  await page.goto(url);
  const button = page
    .getByRole("button", { name: "More actions", exact: true })
    .filter({ visible: true });
  const menu = page.getByRole("menu", { includeHidden: true });
  const dialog = dialogNamed(page, "Delete this event?");
  if (!isPhone(page)) {
    const ready = await restingAndHovered(page, button);
    expect(ready.hovered.background).not.toBe(ready.resting.background);
  }

  // The button is busy while what deleting would do is read.
  await openWithKeyboard(button, menu);
  const release = await holdSaves(page);
  await menuItem(page, "Delete event…").press("Enter");
  await expectBusy(button);
  await expect(menu).toHaveCount(0);
  await expect(button, "focus once the menu has closed").toBeFocused();

  const pressed = async (how: string) => {
    await drawn(page);
    await expect(menu, `no menu after ${how}`).toHaveCount(0);
    await expect(button, `focus after ${how}`).toBeFocused();
  };
  // Forced, because a click waits for a busy button to be ready again.
  await press(button, { force: true });
  await pressed("a click or tap");
  // A menu opens as one of these keys goes down, before any click.
  for (const key of ["Enter", "Space", "ArrowDown"]) {
    await page.keyboard.press(key);
    await pressed(key);
  }
  if (!isPhone(page)) {
    const busy = await restingAndHovered(page, button);
    expect(busy.hovered, "busy, under the pointer").toEqual(busy.resting);
  }
  await shot(page, testInfo, "busy-menu-button-stays-closed");
  await expect(button, "still busy after every press").toHaveAttribute(
    "aria-busy",
    "true",
  );

  release();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

/** The ring is 2px. Less than this is a part of it, give or take a rounded edge. */
const WHOLE_RING = 1.5;

for (const scheme of ["light", "dark"] as const)
  test(`Confirm a busy button's focus ring has at least 3:1 contrast with the page around it while the button stays faded, in ${scheme} mode`, async ({
    context,
    page,
  }, testInfo) => {
    // Still, so the spinner is the same in every picture.
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const family = `Ring ${tag()}`;
    await signIn(context, SEEDED.admin);
    await page.goto("/members/family-tree/families/new");
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await name.fill(family);
    const save = page.getByRole("button", { name: /^(Save|Saving…)$/ });
    const ready = await painted(page, save);
    await reachByKeyboard(page, save);
    expect(
      (await painted(page, save)).ring,
      "the ring before it's busy",
    ).toBeGreaterThanOrEqual(3);

    const saves = await holdFirst(page, family);
    await page.keyboard.press("Enter");
    await expect.poll(saves.sent).toBe(1);
    await expectBusy(save);
    await name.focus();
    const faded = await painted(page, save);
    await reachByKeyboard(page, save);
    const focused = await painted(page, save);
    await shot(page, testInfo, `busy-focus-ring-${scheme}`);
    await expectBusy(save);

    /** The furthest any of red, green and blue is from what it should be. */
    const off = (color: number[], from: number[]) =>
      Math.max(...color.map((v, i) => Math.abs(v - from[i]!)));
    const halfway = ready.fill.map((v, i) => (v + ready.around[i]!) / 2);
    expect
      .soft(off(faded.fill, halfway), "without focus it's half faded")
      .toBeLessThanOrEqual(4);
    expect
      .soft(off(focused.fill, halfway), "with focus it's as faded")
      .toBeLessThanOrEqual(4);
    expect
      .soft(off(focused.average, faded.average), "its words are as faded too")
      .toBeLessThanOrEqual(6);
    expect
      .soft(focused.ring, "the ring while it's busy")
      .toBeGreaterThanOrEqual(3);
    expect
      .soft(focused.clear, "how thick the ring is at that contrast")
      .toBeGreaterThanOrEqual(WHOLE_RING);

    saves.fail();
    await expect(
      page.getByText(
        "Couldn't save the change. Someone may have changed the tree since you opened it. Reload the page and try again.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
  });

for (const scheme of ["light", "dark"] as const)
  test(`Confirm a borderless busy button's whole focus ring has at least 3:1 contrast with the page around it, in ${scheme} mode`, async ({
    context,
    page,
  }, testInfo) => {
    test.skip(isPhone(page), "Only a desktop's More actions has no border.");
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    const { url } = await makeEventWithGuest({ cancelled: true });
    await signIn(context, SEEDED.exec);
    await page.goto(url);
    const button = page
      .getByRole("button", { name: "More actions", exact: true })
      .filter({ visible: true });
    const menu = page.getByRole("menu", { includeHidden: true });
    await expect(button).toHaveCSS("border-top-width", "0px");
    await reachByKeyboard(page, button);
    const ready = await painted(page, button);
    expect(ready.clear, "the whole ring before it's busy").toBeGreaterThan(
      WHOLE_RING,
    );

    // Busy while what deleting would do is read.
    await openWithKeyboard(button, menu);
    const release = await holdSaves(page);
    await menuItem(page, "Delete event…").press("Enter");
    await expectBusy(button);
    await expect(menu).toHaveCount(0);
    // An outline that marks the step would hide the ring.
    await button.evaluate((el) =>
      (el as HTMLElement).style.removeProperty("outline"),
    );
    await reachByKeyboard(page, button);
    const busy = await painted(page, button);
    await shot(page, testInfo, `borderless-busy-focus-ring-${scheme}`);
    await expectBusy(button);
    expect
      .soft(busy.ring, "the ring while it's busy")
      .toBeGreaterThanOrEqual(3);
    expect
      .soft(busy.clear, "how thick the ring is at that contrast")
      .toBeGreaterThanOrEqual(WHOLE_RING);

    release();
    const dialog = dialogNamed(page, "Delete this event?");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
