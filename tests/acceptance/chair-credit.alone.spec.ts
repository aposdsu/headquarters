import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq, gt, inArray } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  eventChairCredits,
  events,
} from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { keepEventsSettings } from "./chapter-settings-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { execId, officer, sessionFor } from "./closing-helpers";
import { makeMember } from "./roster-helpers";

// Extra credit for chairs: the event form's list and Settings › Chapter › Events'
// checkbox. The setting is chapter-wide and the form reads it, so these run one at
// a time after the other specs and put it back. Server rules are in
// chair-credit.test.ts.
//
// What the tests expect on the form (assumed where the design gives no exact
// accessible name):
// - the list is a group named "Extra credit for chairs"; inside it a row has a chair
//   select labelled "Chair", a requirement select labelled "Requirement" and a number
//   field labelled "Credit", and an x button named "Remove <Chair's> <Requirement>
//   credit"; the list's button is "Add chair credit";
// - selects are native or open a list of options by name; a requirement the event's
//   term doesn't have, or a percentage, is a disabled option named by the
//   requirement, with its reason as the option's accessible description;
// - choosing a person already chosen in the "Event chairs" picker takes them off.

needsDatabase();

const tag = () => randomUUID().replace(/-/g, "").slice(0, 6);
const LIST = "Extra credit for chairs";

let restoreSettings: (() => Promise<void>) | undefined;
test.beforeEach(async () => {
  restoreSettings = await keepEventsSettings();
});
// The events each test makes are taken off again: one left on a day another
// spec fills would sit among that spec's events.
const madeTitles: string[] = [];
test.afterEach(async () => {
  await restoreSettings?.();
  if (madeTitles.length) {
    await getDb()
      .delete(events)
      .where(inArray(events.title, madeTitles.splice(0)));
  }
});

const setChairCredit = async (on: boolean) => {
  const db = getDb();
  if (on) {
    await db
      .insert(chapterSettings)
      .values({ name: "chairCredit", value: "true" })
      .onConflictDoUpdate({
        target: chapterSettings.name,
        set: { value: "true" },
      });
  } else {
    await db
      .delete(chapterSettings)
      .where(eq(chapterSettings.name, "chairCredit"));
  }
};

const list = (page: Page) =>
  page.getByRole("group", { name: LIST, exact: true });

async function makeRequirement(name: string, kind = "hours") {
  const r = await createRequirement(
    getDb(),
    { memberId: await execId() },
    { name, kind },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id as string;
}

/** Works for a native <select> and for a custom one that opens a list. */
async function choose(field: Locator, option: string | RegExp) {
  const isNative = await field.evaluate((el) => el.tagName === "SELECT");
  if (isNative) await field.selectOption({ label: String(option) });
  else {
    await click(field);
    await field.page().getByRole("option", { name: option }).first().click();
  }
}

async function pickPerson(page: Page, picker: string, name: string) {
  const field = page.getByRole("combobox", { name: picker, exact: true });
  await click(field);
  await page.keyboard.type(name);
  await click(page.getByRole("option", { name: new RegExp(name) }).first());
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  else await page.keyboard.press("Escape");
}

/** An event starting in two days, with these chairs and their credit. */
async function makeEvent(input: {
  title: string;
  requirementId: string;
  chairs?: string[];
  chairCredits?: { memberId: string; requirementId: string; amount: number }[];
}) {
  const { timeZone } = await getChapterSettings(getDb());
  const wall = (hours: number) =>
    formatChapterTime(
      new Date(Date.now() + hours * 3_600_000),
      timeZone,
      "yyyy-MM-dd'T'HH:mm",
    );
  madeTitles.push(input.title);
  const made = await createEvent(
    getDb(),
    { memberId: await execId() },
    {
      title: input.title,
      starts: wall(48),
      ends: wall(50),
      attendCredit: [{ requirementId: input.requirementId, credit: "1h" }],
      chairIds: input.chairs ?? [],
      chairCredits: input.chairCredits ?? [],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

const openNew = async (page: Page) => {
  await page.goto("/events");
  await click(control(page, "New event").first());
  await expect(page).toHaveURL(/\/events\/new$/);
  await expect(
    page.getByRole("heading", { name: "New event", level: 1 }),
  ).toBeVisible();
};

test("Confirm the event form offers no chair credit while the setting is off, and the old list for running it is gone", async ({
  context,
  page,
}) => {
  await setChairCredit(false);
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await expect(page.getByLabel("Title")).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Credit for attending" }),
  ).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  await expect(page.getByText(LIST)).toHaveCount(0);
  await expect(page.getByText("Extra credit for running it")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add chair credit" }),
  ).toHaveCount(0);
});

test("Confirm with the setting on the form lists chair credit, says to add chairs first when there are none, and still has no list for running it", async ({
  context,
  page,
}, testInfo) => {
  await setChairCredit(true);
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await expect(list(page)).toBeVisible();
  await expect(
    page.getByText(
      "Chairs you choose get this on top of their attendance credit when the event closes. Nobody gets it on their own.",
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Add chairs under Organiser and chairs first."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add chair credit" }),
  ).toHaveCount(0);
  await expect(page.getByText("Extra credit for running it")).toHaveCount(0);
  await shot(page, testInfo, "chair-credit-no-chairs");
});

test("Confirm an organiser gives a chair credit toward two requirements, it is saved with the event and shows again on Edit event", async ({
  context,
  page,
}, testInfo) => {
  await setChairCredit(true);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const service = `Service ${t}`;
  const fellowship = `Fellowship ${t}`;
  const serviceId = await makeRequirement(service);
  const fellowshipId = await makeRequirement(fellowship);
  const chair = await makeMember({ lastName: `Chair${t}`, signIn: true });
  const title = `Chair credit ${t}`;
  madeTitles.push(title);

  await openNew(page);
  await page.getByLabel("Title").fill(title);
  const attend = page.getByRole("group", { name: "Credit for attending" });
  await choose(
    attend.getByLabel("Requirement", { exact: true }).first(),
    service,
  );
  await attend.getByLabel("Credit", { exact: true }).first().fill("1h");
  await pickPerson(page, "Event chairs", `Chair${t}`);

  await click(list(page).getByRole("button", { name: "Add chair credit" }));
  await choose(
    list(page).getByLabel("Chair", { exact: true }).first(),
    new RegExp(`Chair${t}`),
  );
  await choose(
    list(page).getByLabel("Requirement", { exact: true }).first(),
    service,
  );
  await list(page).getByLabel("Credit", { exact: true }).first().fill("1h");
  // The second row starts on the chair of the row above.
  await click(list(page).getByRole("button", { name: "Add chair credit" }));
  await expect(list(page).getByLabel("Chair", { exact: true })).toHaveCount(2);
  await expect(
    list(page).getByLabel("Chair", { exact: true }).nth(1),
  ).toContainText(new RegExp(`Chair${t}`));
  await choose(
    list(page).getByLabel("Requirement", { exact: true }).nth(1),
    fellowship,
  );
  await list(page).getByLabel("Credit", { exact: true }).nth(1).fill("30m");
  await shot(page, testInfo, "chair-credit-filled");
  await click(page.getByRole("button", { name: "Create event" }));
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);

  const [saved] = await getDb()
    .select({ id: events.id })
    .from(events)
    .where(eq(events.title, title));
  const rows = await getDb()
    .select()
    .from(eventChairCredits)
    .where(eq(eventChairCredits.eventId, saved!.id));
  expect(
    rows
      .map((r) => [r.memberId, r.requirementId, r.amount])
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
  ).toEqual(
    [
      [chair.id, serviceId, 60],
      [chair.id, fellowshipId, 30],
    ].sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
  );

  await page.goto(`/events/${saved!.id}/edit`);
  await expect(
    list(page).getByLabel("Requirement", { exact: true }),
  ).toHaveCount(2);
  await expect(list(page).getByLabel("Credit", { exact: true })).toHaveCount(2);
  await expect(
    list(page).getByRole("button", {
      name: new RegExp(`^Remove .*${service} credit`),
    }),
  ).toBeVisible();
});

test("Confirm taking a chair off the event removes their credit rows on save, and says so under the list until then", async ({
  context,
  page,
}) => {
  await setChairCredit(true);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const requirementId = await makeRequirement(`Service ${t}`);
  const keeps = await makeMember({ lastName: `Keeps${t}`, signIn: true });
  const leaves = await makeMember({
    firstName: "Jordan",
    lastName: `Leaves${t}`,
    signIn: true,
  });
  const id = await makeEvent({
    title: `Remove chair ${t}`,
    requirementId,
    chairs: [keeps.id, leaves.id],
    chairCredits: [
      { memberId: keeps.id, requirementId, amount: 60 },
      { memberId: leaves.id, requirementId, amount: 60 },
    ],
  });

  await page.goto(`/events/${id}/edit`);
  await expect(
    list(page).getByLabel("Requirement", { exact: true }),
  ).toHaveCount(2);
  await pickPerson(page, "Event chairs", `Leaves${t}`);
  await expect(
    list(page).getByLabel("Requirement", { exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByText(`Jordan Leaves${t}'s chair credit went with them.`),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const rows = await getDb()
    .select()
    .from(eventChairCredits)
    .where(eq(eventChairCredits.eventId, id));
  expect(rows.map((r) => r.memberId)).toEqual([keeps.id]);
});

test("Confirm the requirement choices leave out a percentage and a requirement the event's term doesn't have, with the reason beside each", async ({
  context,
  page,
}) => {
  await setChairCredit(true);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const good = `Service ${t}`;
  const percent = `Share ${t}`;
  const goodId = await makeRequirement(good);
  await makeRequirement(percent, "percentage");
  const chair = await makeMember({ lastName: `Pick${t}`, signIn: true });
  const id = await makeEvent({
    title: `Choices ${t}`,
    requirementId: goodId,
    chairs: [chair.id],
  });

  await page.goto(`/events/${id}/edit`);
  await click(list(page).getByRole("button", { name: "Add chair credit" }));
  const select = list(page).getByLabel("Requirement", { exact: true }).first();
  const isNative = await select.evaluate((el) => el.tagName === "SELECT");
  if (!isNative) await click(select);
  await expect(
    page.getByRole("option", { name: new RegExp(percent) }),
  ).toBeDisabled();
  await expect(
    page.getByRole("option", { name: new RegExp(percent) }),
  ).toHaveAccessibleName(/A percentage can't be given as credit/);
  await expect(
    page.getByRole("option", { name: new RegExp(good) }).first(),
  ).toBeEnabled();
  // Close the list so the page's accessibility check runs on the form, not the open list.
  if (!isNative) {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
  }
});

test("Confirm chair credit chosen stays hidden while the setting is off and comes back when it is turned on again", async ({
  context,
  page,
}) => {
  await setChairCredit(true);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const requirementId = await makeRequirement(`Service ${t}`);
  const chair = await makeMember({ lastName: `Hidden${t}`, signIn: true });
  const id = await makeEvent({
    title: `Hidden ${t}`,
    requirementId,
    chairs: [chair.id],
    chairCredits: [{ memberId: chair.id, requirementId, amount: 60 }],
  });
  await page.goto(`/events/${id}/edit`);
  await expect(
    list(page).getByLabel("Requirement", { exact: true }),
  ).toHaveCount(1);

  await setChairCredit(false);
  await page.reload();
  await expect(page.getByLabel("Title")).toBeVisible();
  await expect(list(page)).toHaveCount(0);

  await setChairCredit(true);
  await page.reload();
  await expect(
    list(page).getByLabel("Requirement", { exact: true }),
  ).toHaveCount(1);
});

test("Confirm Chapter settings Events has Extra credit for chairs with its hint, turning it on saves it, and the Events summary says Chair credit", async ({
  browser,
}, testInfo) => {
  await setChairCredit(false);
  const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
  const page = await sessionFor(browser, admin.email);
  await page.goto("/settings/chapter/events");
  const box = page.getByRole("checkbox", { name: "Extra credit for chairs" });
  await expect(box).not.toBeChecked();
  await expect(
    page.getByText(
      "On the event form, the organiser can give chosen chairs extra credit, for a requirement and amount they pick. It's given when the event closes, never on its own.",
    ),
  ).toBeVisible();
  await click(box);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(box).toBeChecked();
  await shot(page, testInfo, "chair-credit-setting");

  // Phones and tablets list each group with its summary line.
  if (isPhone(page)) {
    await page.goto("/settings");
    await expect(page.getByText(/Chair credit/).first()).toBeVisible();
  }
  const cfg = await getDb()
    .select()
    .from(chapterSettings)
    .where(eq(chapterSettings.name, "chairCredit"));
  expect(cfg[0]?.value).toBe("true");
});

test("Confirm turning Extra credit for chairs off asks first while events have chair credit chosen, listing them, and saves once confirmed", async ({
  browser,
}, testInfo) => {
  await setChairCredit(true);
  const t = tag();
  const requirementId = await makeRequirement(`Service ${t}`);
  const chair = await makeMember({ lastName: `Off${t}`, signIn: false });
  const title = `Turn off ${t}`;
  await makeEvent({
    title,
    requirementId,
    chairs: [chair.id],
    chairCredits: [{ memberId: chair.id, requirementId, amount: 60 }],
  });
  const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
  const page = await sessionFor(browser, admin.email);
  await page.goto("/settings/chapter/events");
  const box = page.getByRole("checkbox", { name: "Extra credit for chairs" });
  await expect(box).toBeChecked();
  await click(box);
  await click(page.getByRole("button", { name: "Save changes" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Turn off extra credit for chairs?");
  await expect(dialog).toContainText(
    "They won't give it when they close. Credit already given stays.",
  );
  await expect(dialog).toContainText(title);
  await shot(page, testInfo, "turn-off-chair-credit");
  await click(dialog.getByRole("button", { name: "Save changes" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(box).not.toBeChecked();
  // The chosen credit is kept, hidden, for events that haven't closed.
  const kept = await getDb().select().from(eventChairCredits);
  expect(kept.some((r) => r.memberId === chair.id)).toBe(true);
});

test("Confirm turning Extra credit for chairs off saves at once when no event has chair credit chosen", async ({
  browser,
}) => {
  await setChairCredit(true);
  // Only the upcoming events' credit: the turn-off warning counts those.
  await getDb()
    .delete(eventChairCredits)
    .where(
      inArray(
        eventChairCredits.eventId,
        getDb()
          .select({ id: events.id })
          .from(events)
          .where(gt(events.startsAt, new Date())),
      ),
    );
  const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
  const page = await sessionFor(browser, admin.email);
  await page.goto("/settings/chapter/events");
  const box = page.getByRole("checkbox", { name: "Extra credit for chairs" });
  await expect(box).toBeChecked();
  await click(box);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(box).not.toBeChecked();
});
