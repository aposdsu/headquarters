import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { eventWaitlist } from "../../server/db/schema.ts";
import { eq } from "drizzle-orm";
import { createEvent, signUpForEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { keepEventsSettings } from "./chapter-settings-helpers";
import { execMemberId } from "./events-helpers";
import { makeMember } from "./roster-helpers";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";
import { REFUSED_PAGE } from "./refused-page";

// The waiting list's chapter setting ("Members can choose Ask me first") and
// what it adds to the joining dialog. These tests change chapter-wide rows, so
// they run alone, one at a time after the rest. Saving the setting's page writes
// every row on it, not only the waiting list's, so every one is put back as it
// was found.
//
// What the tests expect that the design gives no exact accessible name for:
// - the setting is a checkbox named `Members can choose "Ask me first"` on
//   /settings/chapter/events, with its hint under it, saved by "Save changes";
// - the dialog's choice is a radio group named "When a spot opens" with the
//   radios "Sign me up automatically" and "Ask me first", each with its sentence.

needsDatabase();

let restoreSettings: (() => Promise<void>) | undefined;
test.beforeEach(async () => {
  restoreSettings = await keepEventsSettings();
});
test.afterEach(async () => {
  await restoreSettings?.();
});

const NAMES = [
  "waitlistAskFirst",
  "waitlistHoldHours",
  "wakingHoursStart",
  "wakingHoursEnd",
];
const SETTING = /^Members can choose .Ask me first.$/;
const visible = (l: Locator) => l.filter({ visible: true }).first();
const MAIN = (page: Page) => page.getByRole("main");

async function readRows() {
  const { rows } = await getDb().$client.query(
    "select name, value from chapter_settings where name = any($1)",
    [NAMES],
  );
  return rows as { name: string; value: string }[];
}
async function putBack(kept: { name: string; value: string }[]) {
  const { $client } = getDb();
  await $client.query("delete from chapter_settings where name = any($1)", [
    NAMES,
  ]);
  for (const row of kept) {
    await $client.query(
      "insert into chapter_settings (name, value) values ($1, $2)",
      [row.name, row.value],
    );
  }
}
async function setRows(values: Record<string, string>) {
  const { $client } = getDb();
  for (const [name, value] of Object.entries(values)) {
    await $client.query(
      "insert into chapter_settings (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value",
      [name, value],
    );
  }
}

async function fullEventWith() {
  const t = randomUUID().replace(/-/g, "").slice(0, 8);
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${t}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const made = await createEvent(db, actor, {
    title: `Asking ${t}`,
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    attendanceLimit: 1,
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const holder = await makeMember({ lastName: `Holder${t}` });
  const r = await signUpForEvent(
    db,
    { memberId: holder.id },
    { id: made.data.id },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return { id: made.data.id as string, t };
}

test("Confirm an admin turns on Members can choose Ask me first from Chapter settings, Events, it is saved and shown on reload, and a member without Change chapter settings gets the no-permission state", async ({
  context,
  page,
}, testInfo) => {
  const kept = await readRows();
  try {
    await putBack(kept.filter((r) => r.name !== "waitlistAskFirst"));
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/events");
    const box = MAIN(page).getByRole("checkbox", { name: SETTING });
    await expect(box).not.toBeChecked();
    await expect(
      MAIN(page).getByText(
        /^On: members can choose to be asked before taking a spot\. Off: the next person gets it automatically\./,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "events-settings-off");

    await box.check();
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Saved.").first()).toBeVisible();
    await page.reload();
    await expect(
      MAIN(page).getByRole("checkbox", { name: SETTING }),
    ).toBeChecked();
    await expect(
      MAIN(page).getByText(
        "Spots are offered, and the hold counts, only between these hours in the chapter’s time zone.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "events-settings-on");

    const other = await context.browser()!.newContext();
    try {
      await signIn(other, SEEDED.plain);
      const p = await other.newPage();
      await p.goto("/settings/chapter/events");
      await expect(p.getByText(REFUSED_PAGE).first()).toBeVisible();
      await expect(p.getByRole("checkbox", { name: SETTING })).toHaveCount(0);
    } finally {
      await other.close();
    }
  } finally {
    await putBack(kept);
  }
});

test("Confirm while the setting is on the joining dialog asks when a spot opens, starts on Sign me up automatically, and a member who picks Ask me first is saved as asking first and told how a spot comes", async ({
  browser,
}, testInfo) => {
  const kept = await readRows();
  const ev = await fullEventWith();
  const me = await makeMember({ lastName: `Asker${ev.t}`, signIn: true });
  const context = await browser.newContext();
  try {
    await setRows({
      waitlistAskFirst: "true",
      waitlistHoldHours: "3",
      wakingHoursStart: "08:00",
      wakingHoursEnd: "22:00",
    });
    await signIn(context, me.email);
    const page = await context.newPage();
    await page.goto(`/events/${ev.id}`);
    await click(visible(control(page, "Join waiting list")));
    const d = page.getByRole("dialog", { name: "Join waiting list" });
    await expect(d.getByText("You'd be 1st in line.")).toBeVisible();
    const group = d.getByRole("radiogroup", { name: "When a spot opens" });
    await expect(
      group.getByRole("radio", { name: /Sign me up automatically/ }),
    ).toBeChecked();
    await expect(
      group.getByText("You get the spot and a notification."),
    ).toBeVisible();
    await expect(
      group.getByText(
        "The app holds the spot for you for 3 hours, counting only 8 AM to 10 PM. In the last 3 hours before sign-ups lock, you're moved in at once.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "join-dialog-with-choice");

    await group.getByRole("radio", { name: /^Ask me first/ }).check();
    await click(d.getByRole("button", { name: "Join waiting list" }));
    await expect(page.getByText("You're 1st in line.").first()).toBeVisible();
    await expect(
      visible(page.getByText("You're asked first when a spot opens.")),
    ).toBeVisible();
    const [row] = await getDb()
      .select()
      .from(eventWaitlist)
      .where(eq(eventWaitlist.eventId, ev.id));
    expect(row).toMatchObject({ memberId: me.id, askFirst: true });
  } finally {
    await context.close();
    await putBack(kept);
  }
});

test("Confirm a hold length and waking hours an admin changed show in the dialog's words for the next member who joins", async ({
  browser,
}) => {
  const kept = await readRows();
  const ev = await fullEventWith();
  const me = await makeMember({ lastName: `Hours${ev.t}`, signIn: true });
  const context = await browser.newContext();
  try {
    await setRows({
      waitlistAskFirst: "true",
      waitlistHoldHours: "2",
      wakingHoursStart: "09:00",
      wakingHoursEnd: "17:00",
    });
    await signIn(context, me.email);
    const page = await context.newPage();
    await page.goto(`/events/${ev.id}`);
    await click(visible(control(page, "Join waiting list")));
    await expect(
      page
        .getByRole("dialog", { name: "Join waiting list" })
        .getByText(
          /The app holds the spot for you for 2 hours, counting only 9 AM to 5 PM\./,
        ),
    ).toBeVisible();
  } finally {
    await context.close();
    await putBack(kept);
  }
});

test("Confirm a hold length of 1.5 hours is written in the dialog as 1 hour 30 minutes", async ({
  browser,
}) => {
  const kept = await readRows();
  const ev = await fullEventWith();
  const me = await makeMember({ lastName: `Half${ev.t}`, signIn: true });
  const context = await browser.newContext();
  try {
    await setRows({
      waitlistAskFirst: "true",
      waitlistHoldHours: "1.5",
      wakingHoursStart: "09:00",
      wakingHoursEnd: "17:00",
    });
    await signIn(context, me.email);
    const page = await context.newPage();
    await page.goto(`/events/${ev.id}`);
    await click(visible(control(page, "Join waiting list")));
    await expect(
      page
        .getByRole("dialog", { name: "Join waiting list" })
        .getByText(
          /The app holds the spot for you for 1 hour 30 minutes, counting only 9 AM to 5 PM\./,
        ),
    ).toBeVisible();
  } finally {
    await context.close();
    await putBack(kept);
  }
});

const HOLD = /^Hold a spot for$/;
const holdField = (page: Page) =>
  MAIN(page).getByRole("textbox", { name: HOLD });
const wakingGroup = (page: Page) =>
  MAIN(page).getByRole("group", { name: "Waking hours" });
const startPicker = (page: Page) =>
  MAIN(page).getByRole("combobox", { name: "Waking hours start" });
const endPicker = (page: Page) =>
  MAIN(page).getByRole("combobox", { name: "Waking hours end" });
async function pick(page: Page, picker: Locator, time: string) {
  await picker.click();
  await page.getByRole("option", { name: time, exact: true }).click();
}
async function openSettings(
  context: Parameters<typeof signIn>[0],
  page: Page,
  rows: Record<string, string> | null,
) {
  await putBack(
    rows ? Object.entries(rows).map(([name, value]) => ({ name, value })) : [],
  );
  await signIn(context, SEEDED.admin);
  await page.goto("/settings/chapter/events");
}

test("Confirm the hold length and waking hours fields show only while Members can choose Ask me first is ticked, starting at 3h and 8:00 AM to 10:00 PM", async ({
  context,
  page,
}) => {
  const kept = await readRows();
  try {
    await openSettings(context, page, null);
    const box = MAIN(page).getByRole("checkbox", { name: SETTING });
    await expect(box).not.toBeChecked();
    await expect(holdField(page)).toHaveCount(0);
    await expect(wakingGroup(page)).toHaveCount(0);

    await box.check();
    await expect(holdField(page)).toHaveValue("3h");
    await expect(
      MAIN(page).getByText("3 hours", { exact: true }),
    ).toBeVisible();
    await expect(wakingGroup(page)).toBeVisible();
    await expect(startPicker(page)).toHaveValue("8:00 AM");
    await expect(endPicker(page)).toHaveValue("10:00 PM");
  } finally {
    await putBack(kept);
  }
});

test("Confirm an admin ticks Ask me first, sets a hold of 1h 30m and waking hours of 9:00 AM to 5:00 PM, saves, sees them on reload, and the settings are saved as 1.5, 09:00 and 17:00", async ({
  context,
  page,
}) => {
  const kept = await readRows();
  try {
    await openSettings(context, page, null);
    await MAIN(page).getByRole("checkbox", { name: SETTING }).check();
    await holdField(page).fill("1h 30m");
    await pick(page, startPicker(page), "9:00 AM");
    await pick(page, endPicker(page), "5:00 PM");
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Saved.").first()).toBeVisible();

    await page.reload();
    await expect(holdField(page)).toHaveValue("1h 30m");
    await expect(startPicker(page)).toHaveValue("9:00 AM");
    await expect(endPicker(page)).toHaveValue("5:00 PM");
    const saved = Object.fromEntries(
      (await readRows()).map((r) => [r.name, r.value]),
    );
    expect(saved).toMatchObject({
      waitlistAskFirst: "true",
      waitlistHoldHours: "1.5",
      wakingHoursStart: "09:00",
      wakingHoursEnd: "17:00",
    });
  } finally {
    await putBack(kept);
  }
});

test("Confirm saving a hold of 49, an end time at or before the start, or a hold that can't be read shows the field's message and saves nothing", async ({
  context,
  page,
}) => {
  const kept = await readRows();
  try {
    await openSettings(context, page, null);
    await MAIN(page).getByRole("checkbox", { name: SETTING }).check();
    const save = page.getByRole("button", { name: "Save changes" });

    await holdField(page).fill("49");
    await click(save);
    await expect(
      MAIN(page).getByText("Enter a hold from 1 to 48 hours."),
    ).toBeVisible();

    await holdField(page).fill("abc");
    await click(save);
    await expect(
      MAIN(page).getByText("Enter a length of time, like 1:30 or 1h 30m."),
    ).toBeVisible();

    await holdField(page).fill("3h");
    await pick(page, startPicker(page), "10:00 AM");
    await pick(page, endPicker(page), "9:00 AM");
    await click(save);
    await expect(
      MAIN(page).getByText("Enter an end time after the start time."),
    ).toBeVisible();

    await pick(page, endPicker(page), "10:00 AM");
    await click(save);
    await expect(
      MAIN(page).getByText("Enter an end time after the start time."),
    ).toBeVisible();

    expect(await readRows()).toEqual([]);
  } finally {
    await putBack(kept);
  }
});

test("Confirm unticking Ask me first hides the hold length and waking hours and keeps what they hold, so ticking it again brings back 2h", async ({
  context,
  page,
}) => {
  const kept = await readRows();
  try {
    await openSettings(context, page, null);
    const box = MAIN(page).getByRole("checkbox", { name: SETTING });
    await box.check();
    await holdField(page).fill("2h");
    await box.uncheck();
    await expect(holdField(page)).toHaveCount(0);
    await expect(wakingGroup(page)).toHaveCount(0);
    await box.check();
    await expect(holdField(page)).toHaveValue("2h");
  } finally {
    await putBack(kept);
  }
});

test("Confirm the Ask me first row is off by default for a chapter that never saved it", async ({
  context,
  page,
}) => {
  const kept = await readRows();
  try {
    await putBack([]);
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/events");
    await expect(
      MAIN(page).getByRole("checkbox", { name: SETTING }),
    ).not.toBeChecked();
  } finally {
    await putBack(kept);
  }
});
